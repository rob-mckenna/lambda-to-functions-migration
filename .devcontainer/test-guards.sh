#!/usr/bin/env bash
# Checks the dev container's supply-chain guards without building the image. Needs only bash and grep:
#
#   bash .devcontainer/test-guards.sh
#
# 1. Feed URLs: http:// is accepted only for APT_MIRROR_URL; credentials, query strings and metacharacters are
#    rejected everywhere; install-toolchain.sh refuses a bad feed before it installs anything.
# 2. Base image: the Dockerfile always appends the committed digest, and no build argument can replace it.
# 3. verify-toolchain.sh compares versions exactly (2.94.10 is not 2.94.1).
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=feed-guards.sh
. "$here/feed-guards.sh"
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
for feed in NPM_REGISTRY_URL PIP_INDEX_URL; do
  if output="$(env "$feed=http://pkgs.example.com/feed" bash "$here/install-toolchain.sh" node 2>&1)"; then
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

echo "== Exact version matching"
stubs="$(mktemp -d "$here/.stubs.XXXXXX")"
trap 'rm -rf "$stubs"' EXIT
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
