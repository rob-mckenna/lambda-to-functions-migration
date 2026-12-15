#!/usr/bin/env bash
# Checks the dev container's supply-chain guards without building the image. Needs only bash, grep and git (and
# openssl for the extra-ca cases, which are skipped without it):
#
#   bash .devcontainer/test-guards.sh
#
# 1. Feed URLs: http:// is accepted only for APT_MIRROR_URL; credentials, query strings and metacharacters are
#    rejected everywhere; install-toolchain.sh refuses a bad feed before it installs anything.
# 2. Base image: the Dockerfile always appends the committed digest, and no build argument can replace it.
# 3. Extra CA input: the Dockerfile mounts extra-ca/ instead of copying it, and every rule of extra-ca-guards.sh
#    is exercised with certificates generated on the fly (needs openssl; skipped without it).
# 4. extra-ca/ never holds a tracked file other than its README (check-extra-ca-untracked.sh) and is gitignored.
# 5. verify-toolchain.sh compares versions exactly (2.94.10 is not 2.94.1).
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=feed-guards.sh
. "$here/feed-guards.sh"
# shellcheck source=extra-ca-guards.sh
. "$here/extra-ca-guards.sh"
# shellcheck source=toolchain.env
. "$here/toolchain.env"

failures=0
pass() { printf 'ok    %s\n' "$1"; }
fail() {
  printf 'FAIL  %s\n' "$1"
  failures=$((failures + 1))
}

# expect_accept|expect_reject <feed variable> <value>
expect_accept() {
  local value="$2"
  if (
    export "$1=$value"
    check_feed_url "$1" 2>/dev/null
  ); then pass "$1 accepts '$value'"; else fail "$1 should accept '$value'"; fi
}
expect_reject() {
  local value="$2"
  if (
    export "$1=$value"
    check_feed_url "$1" 2>/dev/null
  ); then fail "$1 should reject '$value'"; else pass "$1 rejects '$value'"; fi
}

echo "== Feed URLs"
expect_accept APT_MIRROR_URL 'http://apt.example.com/ubuntu'
expect_accept APT_MIRROR_URL 'https://apt.example.com/ubuntu'
expect_accept NPM_REGISTRY_URL ''
for feed in "${FEED_URL_VARS[@]}"; do
  expect_accept "$feed" 'https://pkgs.example.com/feed'
  expect_reject "$feed" 'https://user:secret@pkgs.example.com/feed'
  expect_reject "$feed" 'https://pkgs.example.com/feed?token=abc'
  expect_reject "$feed" 'https://pkgs.example.com/feed|x'
  expect_reject "$feed" 'ftp://pkgs.example.com/feed'
  if [ "$feed" != APT_MIRROR_URL ]; then
    expect_reject "$feed" 'http://pkgs.example.com/feed'
    expect_reject "$feed" 'HTTP://pkgs.example.com/feed'
  fi
done

# The installer must stop on a bad feed before it touches the system (it fails here, before the architecture check).
# The subcommand is deliberately unknown: if the guard ever regressed, the run would end at the usage error instead
# of downloading and installing a tool on the machine that runs this test.
for feed in NPM_REGISTRY_URL PIP_INDEX_URL; do
  if output="$(env "$feed=http://pkgs.example.com/feed" bash "$here/install-toolchain.sh" __guard-check__ 2>&1)"; then
    fail "install-toolchain.sh should refuse http:// for $feed"
  elif [[ "$output" == *"$feed must use https://"* ]]; then
    pass "install-toolchain.sh refuses http:// for $feed with a clear message"
  else
    fail "install-toolchain.sh failed for $feed without the expected message: $output"
  fi
done

# Every feed ARG in the Dockerfile must be validated.
while read -r arg; do
  if [[ " ${FEED_URL_VARS[*]} " == *" $arg "* ]]; then
    pass "Dockerfile ARG $arg is validated"
  else
    fail "Dockerfile ARG $arg is missing from FEED_URL_VARS in feed-guards.sh"
  fi
done < <(sed -n 's/^ARG \([A-Z_]*_URL\)$/\1/p' "$here/Dockerfile")

echo "== Base image"
from_lines="$(grep -c '^FROM ' "$here/Dockerfile")"
if [ "$from_lines" -eq 1 ]; then pass "Dockerfile has a single FROM"; else fail "Dockerfile has $from_lines FROM lines"; fi
if grep -Eq '^FROM \$\{BASE_IMAGE_REPOSITORY:-[a-z0-9./-]+\}:[a-z0-9.-]+@sha256:[0-9a-f]{64}$' "$here/Dockerfile"; then
  pass "FROM appends a committed sha256 digest to the (overridable) repository"
else
  fail "FROM must be '\${BASE_IMAGE_REPOSITORY:-repository}:tag@sha256:<64 hex>' so an override cannot drop the digest"
fi
if grep -Eq 'BASE_IMAGE[^_]|BASE_IMAGE$|BASE_IMAGE_DIGEST' "$here/devcontainer.json"; then
  fail "devcontainer.json must pass only BASE_IMAGE_REPOSITORY, never a whole image reference"
else
  pass "devcontainer.json passes only the base image repository"
fi

echo "== Extra CA certificates"
scratch=""
trap 'rm -rf "${scratch:-}" "${stubs:-}"' EXIT
# The folder must reach the build only through a read-only bind mount, never as a COPY into an image layer.
if grep -Eq '^(COPY|ADD) .* extra-ca(/| |$)' "$here/Dockerfile"; then
  fail "Dockerfile must not COPY or ADD extra-ca/ (it would end up in an image layer)"
else
  pass "Dockerfile does not COPY or ADD extra-ca/"
fi
if grep -Eq '^RUN --mount=type=bind,source=extra-ca,target=/mnt/extra-ca,readonly( |\\|$)' "$here/Dockerfile"; then
  pass "Dockerfile mounts extra-ca/ read-only at /mnt/extra-ca"
else
  fail "Dockerfile must mount extra-ca/ with RUN --mount=type=bind,source=extra-ca,target=/mnt/extra-ca,readonly"
fi
if grep -Fq 'canonicalize_extra_ca /mnt/extra-ca ' "$here/install-toolchain.sh"; then
  pass "install-toolchain.sh validates the mounted folder with canonicalize_extra_ca"
else
  fail "install-toolchain.sh must pass /mnt/extra-ca through canonicalize_extra_ca"
fi
if [ "$(grep -v '^#' "$here/.dockerignore" | grep -v '^$' | head -n 1)" = '*' ] && grep -Fxq '!extra-ca/*.crt' "$here/.dockerignore"; then
  pass ".dockerignore excludes everything except the files the build uses and extra-ca/*.crt"
else
  fail ".dockerignore must start with '*' and re-include only the build inputs and extra-ca/*.crt"
fi
for var in NODE_EXTRA_CA_CERTS REQUESTS_CA_BUNDLE; do
  if grep -Fq "\"$var\": \"/etc/ssl/certs/ca-certificates.crt\"" "$here/devcontainer.json"; then
    pass "devcontainer.json points $var at the system bundle"
  else
    fail "devcontainer.json must set $var to /etc/ssl/certs/ca-certificates.crt"
  fi
done

if command -v openssl >/dev/null; then
  scratch="$(mktemp -d)"
  # Test certificates are generated here, never committed.
  make_cert() { # <cert name> <key name> <common name>, created in $scratch (relative names keep Git Bash path conversion out of the way)
    (cd "$scratch" && MSYS_NO_PATHCONV=1 openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
      -keyout "$2" -out "$1" -subj "/CN=$3" -days 2 2>/dev/null)
  }
  make_cert a.pem a.key lab-test-a || fail "openssl could not generate a test certificate"
  make_cert b.pem b.key lab-test-b || fail "openssl could not generate a test certificate"

  case_src="" case_out=""
  new_case() { # <name>: empty source folder in $case_src, output folder in $case_out
    case_src="$scratch/$1/src"
    case_out="$scratch/$1/out"
    mkdir -p "$case_src"
  }
  out_count() { find "$case_out" -type f 2>/dev/null | wc -l | tr -d ' '; }
  expect_ca_accept() { # <name> <expected certificate count>
    # Runs in this shell, not a subshell, because it reads EXTRA_CA_COUNT.
    if canonicalize_extra_ca "$case_src" "$case_out" 2>"$scratch/err" && [ "$EXTRA_CA_COUNT" = "$2" ] && [ "$(out_count)" = "$2" ]; then
      pass "extra-ca accepts $1 ($2 certificate(s))"
    else
      fail "extra-ca should accept $1 with $2 certificate(s): $(cat "$scratch/err")"
    fi
  }
  expect_ca_reject() { # <name> <text the message must contain>
    local err
    if err="$(canonicalize_extra_ca "$case_src" "$case_out" 2>&1)"; then
      fail "extra-ca should reject $1"
    elif [[ "$err" != *"$2"* ]]; then
      fail "extra-ca rejected $1 without the expected message ('$2'): $err"
    elif [ "$(out_count)" != 0 ]; then
      fail "extra-ca wrote output for rejected input: $1"
    else
      pass "extra-ca rejects $1"
    fi
  }

  new_case empty
  expect_ca_accept "an empty folder" 0
  new_case readme
  echo '# notes' >"$case_src/README.md"
  expect_ca_accept "a folder with only the README" 0
  case_src="$scratch/does-not-exist"
  case_out="$scratch/missing/out"
  expect_ca_accept "a missing folder" 0

  new_case valid
  { echo 'SENTINEL-TEXT-OUTSIDE-THE-CERTIFICATE'; cat "$scratch/a.pem"; } >"$case_src/corp-root.crt"
  cp "$scratch/b.pem" "$case_src/second.crt"
  echo '# notes' >"$case_src/README.md"
  expect_ca_accept "two public certificates and the README" 2
  if [ "$(find "$case_out" -type f -name 'lab-extra-*.crt' | wc -l | tr -d ' ')" = 2 ] && ! grep -rq 'SENTINEL' "$case_out" &&
    ! grep -rq 'PRIVATE KEY' "$case_out" && [ "$(openssl x509 -in "$case_out/lab-extra-1.crt" -noout -subject)" = "$(openssl x509 -in "$scratch/a.pem" -noout -subject)" ]; then
    pass "extra-ca writes only the re-encoded certificates under neutral names"
  else
    fail "extra-ca output must be only the re-encoded certificates (lab-extra-N.crt)"
  fi

  new_case cert-and-key
  cat "$scratch/a.pem" "$scratch/a.key" >"$case_src/bundle.crt"
  expect_ca_reject "a .crt file that also holds a private key" "private key"
  new_case key-named-crt
  cp "$scratch/a.key" "$case_src/server.crt"
  expect_ca_reject "a private key named .crt" "private key"
  new_case key-file
  cp "$scratch/a.pem" "$case_src/a.crt"
  cp "$scratch/a.key" "$case_src/server.key"
  expect_ca_reject "a stray .key next to a valid certificate" "server.key is not accepted"
  new_case pem-file
  cp "$scratch/a.pem" "$case_src/root.pem"
  expect_ca_reject "a .pem file" "root.pem is not accepted"
  new_case dotfile
  cp "$scratch/a.pem" "$case_src/.hidden.crt"
  expect_ca_reject "a dotfile" ".hidden.crt is not accepted"
  new_case nested
  mkdir "$case_src/sub"
  cp "$scratch/a.pem" "$case_src/sub/a.crt"
  expect_ca_reject "a nested folder" "not a regular file"
  new_case two-certs
  cat "$scratch/a.pem" "$scratch/b.pem" >"$case_src/bundle.crt"
  expect_ca_reject "two certificates in one file" "one certificate per .crt file"
  new_case not-x509
  printf -- '-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n' >"$case_src/fake.crt"
  expect_ca_reject "a PEM block that is not an X.509 certificate" "not a valid X.509 certificate"
  new_case text-only
  echo 'just text' >"$case_src/notes.crt"
  expect_ca_reject "a .crt file with no certificate" "exactly one PEM certificate"
  new_case oversized
  head -c 70000 /dev/zero | tr '\0' 'A' >"$case_src/big.crt"
  expect_ca_reject "an oversized .crt file" "larger than"
  new_case all-or-nothing
  cp "$scratch/a.pem" "$case_src/a.crt"
  echo 'secret' >"$case_src/z-notes.txt"
  expect_ca_reject "a valid certificate next to a stray file (nothing is installed)" "z-notes.txt is not accepted"
  new_case symlink
  cp "$scratch/a.pem" "$scratch/target.pem"
  ln -s "$scratch/target.pem" "$case_src/link.crt" 2>/dev/null
  if [ -L "$case_src/link.crt" ]; then
    expect_ca_reject "a symbolic link named .crt" "symbolic link"
  else
    echo "skip  symbolic link case (this shell cannot create symlinks)"
  fi
  rm -rf "$scratch"
else
  echo "skip  extra-ca validation cases (openssl not found)"
fi

echo "== extra-ca/ is never tracked"
if bash "$here/check-extra-ca-untracked.sh" 2>/dev/null; then
  pass "no file other than the README is tracked under .devcontainer/extra-ca/"
elif git -C "$here" rev-parse --show-toplevel >/dev/null 2>&1; then
  fail "a file other than the README is tracked under .devcontainer/extra-ca/"
else
  echo "skip  tracked-file check on this checkout (not a git repository)"
fi
if command -v git >/dev/null; then
  scratch="$(mktemp -d)"
  git init -q "$scratch/repo"
  mkdir -p "$scratch/repo/.devcontainer/extra-ca/sub"
  echo '# notes' >"$scratch/repo/.devcontainer/extra-ca/README.md"
  git -C "$scratch/repo" add .devcontainer/extra-ca/README.md 2>/dev/null
  if bash "$here/check-extra-ca-untracked.sh" "$scratch/repo" 2>/dev/null; then
    pass "the tracked-file check accepts a tracked README"
  else
    fail "the tracked-file check should accept a tracked README"
  fi
  for forced in corp.crt .hidden sub/README.md; do
    echo x >"$scratch/repo/.devcontainer/extra-ca/$forced"
    git -C "$scratch/repo" add -f ".devcontainer/extra-ca/$forced" 2>/dev/null
    if err="$(bash "$here/check-extra-ca-untracked.sh" "$scratch/repo" 2>&1)"; then
      fail "the tracked-file check should reject a forced add of extra-ca/$forced"
    elif [[ "$err" == *".devcontainer/extra-ca/$forced is tracked"* ]]; then
      pass "the tracked-file check rejects a forced add of extra-ca/$forced"
    else
      fail "the tracked-file check rejected extra-ca/$forced without the expected message: $err"
    fi
    git -C "$scratch/repo" rm -q --cached -f ".devcontainer/extra-ca/$forced"
  done
  rm -rf "$scratch"
  if git -C "$here" rev-parse --show-toplevel >/dev/null 2>&1; then
    root="$(git -C "$here" rev-parse --show-toplevel)"
    for ignored in corp.crt .hidden.crt private.key root.pem sub/nested.crt; do
      if git -C "$root" check-ignore -q ".devcontainer/extra-ca/$ignored"; then
        pass ".gitignore ignores .devcontainer/extra-ca/$ignored"
      else
        fail ".gitignore must ignore .devcontainer/extra-ca/$ignored"
      fi
    done
    if git -C "$root" check-ignore -q .devcontainer/extra-ca/README.md; then
      fail ".gitignore must not ignore .devcontainer/extra-ca/README.md"
    else
      pass ".gitignore keeps .devcontainer/extra-ca/README.md"
    fi
  fi
fi

echo "== Exact version matching"
stubs="$(mktemp -d "$here/.stubs.XXXXXX")"
write_stubs() { # optional: tool name (az or npm) and the version string it should print instead of its pin
  # shellcheck disable=SC2153
  local az_version="$AZURE_CLI_VERSION" npm_version="$NPM_VERSION"
  [ "${1:-}" = az ] && az_version="$2"
  [ "${1:-}" = npm ] && npm_version="$2"
  printf '#!/usr/bin/env bash\necho v%s\n' "$NODE_VERSION" >"$stubs/node"
  printf '#!/usr/bin/env bash\necho %s\n' "$npm_version" >"$stubs/npm"
  printf '#!/usr/bin/env bash\necho "openjdk version \\"%s\\" 2026-01-20" >&2\n' "$JDK_VERSION" >"$stubs/java"
  printf '#!/usr/bin/env bash\necho "Apache Maven %s (abcdef)"\n' "$MAVEN_VERSION" >"$stubs/mvn"
  printf '#!/usr/bin/env bash\necho "Terraform v%s"\necho "on linux_amd64"\n' "$TERRAFORM_VERSION" >"$stubs/terraform"
  printf '#!/usr/bin/env bash\necho "TFLint version %s"\n' "$TFLINT_VERSION" >"$stubs/tflint"
  printf '#!/usr/bin/env bash\necho %s\n' "$CHECKOV_VERSION" >"$stubs/checkov"
  printf '#!/usr/bin/env bash\necho %s\n' "$az_version" >"$stubs/az"
  printf '#!/usr/bin/env bash\necho "azd version %s (commit abc)"\n' "$AZD_VERSION" >"$stubs/azd"
  printf '#!/usr/bin/env bash\necho %s\n' "$FUNC_VERSION" >"$stubs/func"
  chmod +x "$stubs"/*
}
write_stubs
if PATH="$stubs:$PATH" bash "$here/verify-toolchain.sh" >/dev/null; then
  pass "verify-toolchain.sh passes when every version equals its pin"
else
  fail "verify-toolchain.sh should pass when every version equals its pin"
fi
write_stubs az "${AZURE_CLI_VERSION}0"
if PATH="$stubs:$PATH" bash "$here/verify-toolchain.sh" >/dev/null; then
  fail "az ${AZURE_CLI_VERSION}0 must not pass for ${AZURE_CLI_VERSION}"
else
  pass "az ${AZURE_CLI_VERSION}0 does not pass for ${AZURE_CLI_VERSION}"
fi
write_stubs npm "${NPM_VERSION}0"
if PATH="$stubs:$PATH" bash "$here/verify-toolchain.sh" >/dev/null; then
  fail "npm ${NPM_VERSION}0 must not pass for ${NPM_VERSION}"
else
  pass "npm ${NPM_VERSION}0 does not pass for ${NPM_VERSION}"
fi

echo
if [ "$failures" -eq 0 ]; then
  echo "All guard checks passed."
else
  echo "$failures guard check(s) failed."
  exit 1
fi
