#!/usr/bin/env bash
# Installs one tool of the lab toolchain at the pinned version, from a configurable feed, and verifies it.
# Used by the Dockerfile; run as root during the image build. See .devcontainer/README.md.
#
#   install-toolchain.sh ca-certs | apt-base | azure-cli | node | jdk | maven | terraform | tflint | azd | func | checkov
#
# Feed overrides arrive as environment variables (the Dockerfile ARGs of the same name). Each one is a base
# URL without credentials, validated by feed-guards.sh. Unset or empty means the public default.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=toolchain.env
. "$here/toolchain.env"
# shellcheck source=feed-guards.sh
. "$here/feed-guards.sh"
# shellcheck source=extra-ca-guards.sh
. "$here/extra-ca-guards.sh"

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

check_all_feed_urls || exit 1

arch="$(dpkg --print-architecture)"
case "$arch" in
  amd64 | arm64) ;;
  *) fail "Unsupported architecture: $arch (supported: amd64, arm64)" ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Extra CA certificates (public certificates only) added with install_ca_certs.
extra_ca_dir=/usr/local/share/ca-certificates/lab-extra
ca_bundle=/etc/ssl/certs/ca-certificates.crt

has_extra_ca() {
  compgen -G "$extra_ca_dir/*.crt" >/dev/null
}

# Downloads use HTTPS only, including after redirects.
download() {
  curl --fail --silent --show-error --location --retry 5 --retry-delay 2 \
    --proto '=https' --proto-redir '=https' --tlsv1.2 --output "$2" "$1"
}

verify_sha256() {
  echo "$2  $1" | sha256sum --check --strict --status || fail "SHA-256 mismatch for $(basename "$1"). Refusing to install."
}

verify_sha512() {
  echo "$2  $1" | sha512sum --check --strict --status || fail "SHA-512 mismatch for $(basename "$1"). Refusing to install."
}

# Value of a per-architecture pin from toolchain.env, for example pin NODE_SHA256.
pin() {
  local var="${1}_${arch}"
  printf '%s' "${!var:?no checksum pinned for $1 on $arch in toolchain.env}"
}

strip_slash() {
  printf '%s' "${1%/}"
}

apt_install() {
  DEBIAN_FRONTEND=noninteractive apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install --yes --no-install-recommends "$@"
  rm -rf /var/lib/apt/lists/*
}

# Optional: trust the corporate CA certificates for the build and the container. They arrive as the BuildKit secret
# extra_ca_bundle (mounted at /run/secrets/extra_ca_bundle): one bundle of public certificates that
# prepare-extra-ca.sh made on the host from .devcontainer/extra-ca/. The bundle is validated again here and only
# openssl's re-encoded certificates reach the trust stores (extra-ca-guards.sh). Does nothing when the secret is
# not passed.
install_ca_certs() {
  local staged="$work/extra-ca"
  canonicalize_extra_ca_bundle /run/secrets/extra_ca_bundle "$staged" || exit 1
  if [ "$EXTRA_CA_COUNT" -eq 0 ]; then
    return 0
  fi
  command -v update-ca-certificates >/dev/null || fail "update-ca-certificates is missing from the base image, so extra-ca certificates cannot be installed."
  mkdir -p "$extra_ca_dir"
  cp "$staged"/lab-extra-*.crt "$extra_ca_dir/"
  update-ca-certificates
  echo "Installed $EXTRA_CA_COUNT extra CA certificate(s)."
}

install_apt_base() {
  if [ -n "${APT_MIRROR_URL:-}" ]; then
    sed -i "s|^URIs:.*|URIs: $(strip_slash "$APT_MIRROR_URL")|" /etc/apt/sources.list.d/ubuntu.sources
  fi
  # libicu is required by the self-contained Functions Core Tools; python3-venv hosts Checkov.
  apt_install ca-certificates curl gnupg libicu74 python3 python3-venv unzip xz-utils
}

install_azure_cli() {
  local base codename
  base="$(strip_slash "${MS_PACKAGES_URL:-https://packages.microsoft.com}")"
  codename="$(. /etc/os-release && echo "$VERSION_CODENAME")"

  download "$base/keys/microsoft.asc" "$work/microsoft.asc"
  # Trust only the key with the pinned fingerprint, not everything the file happens to contain.
  export GNUPGHOME="$work/gnupg"
  mkdir -m 700 "$GNUPGHOME"
  gpg --batch --quiet --import "$work/microsoft.asc"
  gpg --batch --with-colons --fingerprint | grep -q "^fpr:::::::::${MICROSOFT_APT_KEY_FINGERPRINT}:" ||
    fail "The Microsoft package signing key does not have the pinned fingerprint ${MICROSOFT_APT_KEY_FINGERPRINT}."
  gpg --batch --export "$MICROSOFT_APT_KEY_FINGERPRINT" >/usr/share/keyrings/microsoft-prod.gpg
  unset GNUPGHOME

  cat >/etc/apt/sources.list.d/microsoft-azure-cli.sources <<EOF
Types: deb
URIs: $base/repos/azure-cli/
Suites: $codename
Components: main
Architectures: $arch
Signed-By: /usr/share/keyrings/microsoft-prod.gpg
EOF
  apt_install "azure-cli=${AZURE_CLI_VERSION}-1~${codename}"
}

install_node() {
  local narch file base
  case "$arch" in amd64) narch=x64 ;; arm64) narch=arm64 ;; esac
  file="node-v${NODE_VERSION}-linux-${narch}.tar.xz"
  base="$(strip_slash "${NODE_DIST_URL:-https://nodejs.org/dist}")"
  download "$base/v${NODE_VERSION}/$file" "$work/$file"
  verify_sha256 "$work/$file" "$(pin NODE_SHA256)"
  tar --extract --xz --file "$work/$file" --directory /usr/local --strip-components=1 --no-same-owner \
    --exclude='*/CHANGELOG.md' --exclude='*/LICENSE' --exclude='*/README.md'
  mkdir -p /usr/local/etc
  if [ -n "${NPM_REGISTRY_URL:-}" ]; then
    printf 'registry=%s/\n' "$(strip_slash "$NPM_REGISTRY_URL")" >>/usr/local/etc/npmrc
  fi
  if has_extra_ca; then
    printf 'cafile=%s\n' "$ca_bundle" >>/usr/local/etc/npmrc
  fi
}

install_jdk() {
  local narch file base dest
  case "$arch" in amd64) narch=x64 ;; arm64) narch=aarch64 ;; esac
  file="microsoft-jdk-${JDK_VERSION}-${JDK_PACKAGE_REVISION}-linux-${narch}.tar.gz"
  base="$(strip_slash "${JDK_DOWNLOAD_URL:-https://aka.ms/download-jdk}")"
  dest=/usr/lib/jvm/msopenjdk-21
  download "$base/$file" "$work/$file"
  verify_sha256 "$work/$file" "$(pin JDK_SHA256)"
  mkdir -p "$dest"
  tar --extract --gzip --file "$work/$file" --directory "$dest" --strip-components=1 --no-same-owner
  # Login shells reset PATH, so link the binaries instead of relying on an ENV PATH entry.
  for tool in "$dest"/bin/*; do
    ln -sf "$tool" "/usr/local/bin/$(basename "$tool")"
  done
  if has_extra_ca; then
    local cert i=0
    for cert in "$extra_ca_dir"/*.crt; do
      i=$((i + 1))
      # "changeit" is the JDK's documented default password for its public trust store, not a secret.
      "$dest/bin/keytool" -importcert -noprompt -cacerts -storepass changeit -alias "lab-extra-$i" -file "$cert"
    done
  fi
}

install_maven() {
  local base file
  base="$(strip_slash "${MAVEN_MIRROR_URL:-https://repo.maven.apache.org/maven2}")"
  file="apache-maven-${MAVEN_VERSION}-bin.tar.gz"
  download "$base/org/apache/maven/apache-maven/${MAVEN_VERSION}/$file" "$work/$file"
  verify_sha512 "$work/$file" "$MAVEN_SHA512"
  mkdir -p /opt/maven
  tar --extract --gzip --file "$work/$file" --directory /opt/maven --strip-components=1 --no-same-owner
  ln -sf /opt/maven/bin/mvn /usr/local/bin/mvn
  if [ -n "${MAVEN_MIRROR_URL:-}" ]; then
    # Same mirror id as maven-settings.example.xml, so a user-level settings.xml copied from that file adds credentials to it.
    cat >/opt/maven/conf/settings.xml <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
          xsi:schemaLocation="http://maven.apache.org/SETTINGS/1.2.0 https://maven.apache.org/xsd/settings-1.2.0.xsd">
  <mirrors>
    <mirror>
      <id>org-feed</id>
      <name>Organisation package feed</name>
      <url>$base/</url>
      <mirrorOf>*</mirrorOf>
    </mirror>
  </mirrors>
</settings>
EOF
  fi
}

install_terraform() {
  local file base
  file="terraform_${TERRAFORM_VERSION}_linux_${arch}.zip"
  base="$(strip_slash "${HASHICORP_RELEASES_URL:-https://releases.hashicorp.com}")"
  download "$base/terraform/${TERRAFORM_VERSION}/$file" "$work/$file"
  verify_sha256 "$work/$file" "$(pin TERRAFORM_SHA256)"
  unzip -q -o "$work/$file" terraform -d /usr/local/bin
}

install_tflint() {
  local file base
  file="tflint_linux_${arch}.zip"
  base="$(strip_slash "${GITHUB_URL:-https://github.com}")"
  download "$base/terraform-linters/tflint/releases/download/v${TFLINT_VERSION}/$file" "$work/$file"
  verify_sha256 "$work/$file" "$(pin TFLINT_SHA256)"
  unzip -q -o "$work/$file" tflint -d /usr/local/bin
}

install_azd() {
  local file base
  file="azd-linux-${arch}.tar.gz"
  base="$(strip_slash "${GITHUB_URL:-https://github.com}")"
  download "$base/Azure/azure-dev/releases/download/azure-dev-cli_${AZD_VERSION}/$file" "$work/$file"
  verify_sha256 "$work/$file" "$(pin AZD_SHA256)"
  mkdir "$work/azd"
  tar --extract --gzip --file "$work/$file" --directory "$work/azd" --no-same-owner
  install -m 0755 "$work/azd/azd-linux-${arch}" /usr/local/bin/azd
}

install_func() {
  local narch file base dest
  case "$arch" in amd64) narch=x64 ;; arm64) narch=arm64 ;; esac
  file="Azure.Functions.Cli.linux-${narch}.${FUNC_VERSION}.zip"
  base="$(strip_slash "${GITHUB_URL:-https://github.com}")"
  dest=/opt/azure-functions-core-tools
  download "$base/Azure/azure-functions-core-tools/releases/download/${FUNC_VERSION}/$file" "$work/$file"
  verify_sha256 "$work/$file" "$(pin FUNC_SHA256)"
  mkdir -p "$dest"
  unzip -q -o "$work/$file" -d "$dest"
  # Zip files do not keep the executable bit.
  chmod +x "$dest/func" "$dest/createdump"
  ln -sf "$dest/func" /usr/local/bin/func
}

install_checkov() {
  python3 -m venv /opt/checkov
  # pip ships its own CA bundle, so point it at the system store when extra CA certificates were installed.
  if has_extra_ca; then
    export PIP_CERT="$ca_bundle"
  fi
  # Every dependency is pinned with hashes, and only prebuilt wheels are accepted, so nothing runs at install time.
  /opt/checkov/bin/pip install --no-cache-dir --require-hashes --only-binary=:all: --no-deps \
    --index-url "${PIP_INDEX_URL:-https://pypi.org/simple}" -r "$here/checkov-requirements.txt"
  ln -sf /opt/checkov/bin/checkov /usr/local/bin/checkov
  if [ -n "${PIP_INDEX_URL:-}" ]; then
    printf '[global]\nindex-url = %s\n' "$PIP_INDEX_URL" >/etc/pip.conf
  fi
  if has_extra_ca; then
    if [ ! -f /etc/pip.conf ]; then
      echo '[global]' >/etc/pip.conf
    fi
    printf 'cert = %s\n' "$ca_bundle" >>/etc/pip.conf
  fi
}

case "${1:-}" in
  ca-certs) install_ca_certs ;;
  apt-base) install_apt_base ;;
  azure-cli) install_azure_cli ;;
  node) install_node ;;
  jdk) install_jdk ;;
  maven) install_maven ;;
  terraform) install_terraform ;;
  tflint) install_tflint ;;
  azd) install_azd ;;
  func) install_func ;;
  checkov) install_checkov ;;
  *) fail "Usage: install-toolchain.sh ca-certs|apt-base|azure-cli|node|jdk|maven|terraform|tflint|azd|func|checkov" ;;
esac
