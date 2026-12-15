#!/usr/bin/env bash
# Fails when git tracks anything under .devcontainer/extra-ca/ other than its README.md. The folder is for local,
# untracked CA certificates (see .gitignore), so a tracked file there means a forced add.
#
#   bash .devcontainer/check-extra-ca-untracked.sh [repository root]
#
# Meant to be called from CI as well as by test-guards.sh. Without an argument it uses the repository that holds
# this script.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="${1:-$(git -C "$here" rev-parse --show-toplevel)}"

status=0
while IFS= read -r -d '' path; do
  if [ "$path" != .devcontainer/extra-ca/README.md ]; then
    echo "ERROR: $path is tracked by git. Only .devcontainer/extra-ca/README.md may be tracked there; remove the file from the index (git rm --cached) and keep the certificate local." >&2
    status=1
  fi
done < <(git -C "$root" ls-files -z -- .devcontainer/extra-ca)
exit "$status"
