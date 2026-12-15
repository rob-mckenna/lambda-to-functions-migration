#!/usr/bin/env bash
# Prints the version of every tool in the dev container and fails unless each one equals, exactly, the pin in
# toolchain.env (2.94.10 does not pass for 2.94.1). Read-only: it never signs in to Azure and changes nothing.
# It does not promise to be network-free: terraform and azd are told not to check for updates, but this script
# does not control what every other tool does.
#
#   bash .devcontainer/verify-toolchain.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=toolchain.env
. "$here/toolchain.env"

export CHECKPOINT_DISABLE=1 AZD_SKIP_UPDATE_CHECK=true

status=0

check() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$actual" == "$expected" ]]; then
    printf 'ok    %-10s %s\n' "$name" "$actual"
  else
    printf 'FAIL  %-10s expected %s, got: %s\n' "$name" "$expected" "$actual"
    status=1
  fi
}

check node "v${NODE_VERSION}" "$(node --version 2>&1)"
check npm "${NPM_VERSION}" "$(npm --version 2>&1)"
check java "${JDK_VERSION}" "$(java -version 2>&1 | sed -n '1s/.*version "\([^"]*\)".*/\1/p')"
check mvn "${MAVEN_VERSION}" "$(mvn --version 2>&1 | sed -n '1s/^Apache Maven \([^ ]*\).*/\1/p')"
check terraform "${TERRAFORM_VERSION}" "$(terraform version 2>&1 | sed -n '1s/^Terraform v//p')"
check tflint "${TFLINT_VERSION}" "$(tflint --version 2>&1 | sed -n '1s/^TFLint version //p')"
check checkov "${CHECKOV_VERSION}" "$(checkov --version 2>&1 | tail -n 1)"
check az "${AZURE_CLI_VERSION}" "$(az version --query '"azure-cli"' --output tsv 2>&1)"
check azd "${AZD_VERSION}" "$(azd version 2>&1 | sed -n '1s/^azd version \([^ ]*\).*/\1/p')"
check func "${FUNC_VERSION}" "$(func --version 2>&1 | tail -n 1)"

exit "$status"
