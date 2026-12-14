#!/usr/bin/env bash
# Prints the version of every tool in the dev container and fails if one differs from the pin in
# toolchain.env. Offline and read-only: it never signs in to Azure or contacts a package feed.
#
#   bash .devcontainer/verify-toolchain.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=toolchain.env
. "$here/toolchain.env"

status=0

check() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$actual" == *"$expected"* ]]; then
    printf 'ok    %-10s %s\n' "$name" "$actual"
  else
    printf 'FAIL  %-10s expected %s, got: %s\n' "$name" "$expected" "$actual"
    status=1
  fi
}

check node "v${NODE_VERSION}" "$(node --version 2>&1)"
check npm "." "$(npm --version 2>&1)"
check java "\"${JDK_VERSION}\"" "$(java -version 2>&1 | head -n 1)"
check mvn "Apache Maven ${MAVEN_VERSION}" "$(mvn --version 2>&1 | head -n 1)"
check terraform "Terraform v${TERRAFORM_VERSION}" "$(terraform version 2>&1 | head -n 1)"
check tflint "version ${TFLINT_VERSION}" "$(tflint --version 2>&1 | head -n 1)"
check checkov "${CHECKOV_VERSION}" "$(checkov --version 2>&1 | tail -n 1)"
check az "${AZURE_CLI_VERSION}" "$(az --version 2>&1 | head -n 1)"
check azd "azd version ${AZD_VERSION}" "$(azd version 2>&1 | head -n 1)"
check func "${FUNC_VERSION}" "$(func --version 2>&1 | tail -n 1)"

exit "$status"
