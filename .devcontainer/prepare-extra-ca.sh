#!/usr/bin/env bash
# Host-side step for the optional corporate CA: validates the files in .devcontainer/extra-ca/ and writes ONE bundle
# of canonical public certificates to a file outside the repository. The bundle is then given to the image build as
# a BuildKit secret (docker build --secret id=extra_ca_bundle,src=<bundle>), so the raw files in extra-ca/ are never
# part of the build context and never reach a builder's cache.
#
#   bash .devcontainer/prepare-extra-ca.sh [-s <source folder>] [-o <output file>]
#
# Prints the bundle path on stdout (the only stdout output). Without -o it creates a private temporary folder; with
# -o the folder of the output file must exist and must be outside this repository. Delete the bundle after the build.
# Exit 1 on bad input or when there is no certificate; nothing is written then.
#
# Rules are in extra-ca-guards.sh: regular, non-symlink, top-level *.crt files, exactly one X.509 certificate each,
# no private key. Only openssl's re-encoding of each certificate goes into the bundle.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=extra-ca-guards.sh
. "$here/extra-ca-guards.sh"

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

src="$here/extra-ca"
out=""
while getopts 's:o:' opt; do
  case "$opt" in
    s) src="$OPTARG" ;;
    o) out="$OPTARG" ;;
    *) fail "Usage: prepare-extra-ca.sh [-s <source folder>] [-o <output file>]" ;;
  esac
done

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

[ -d "$src" ] || fail "Source folder not found: $src"
canonicalize_extra_ca "$src" "$work/staged" || exit 1
[ "$EXTRA_CA_COUNT" -gt 0 ] || fail "No *.crt file in $src, so there is nothing to install. Build without the secret."

: >"$work/bundle.pem"
for ((i = 1; i <= EXTRA_CA_COUNT; i++)); do
  cat "$work/staged/lab-extra-$i.crt" >>"$work/bundle.pem"
done

# Prove that the build-side check accepts exactly what this step wrote.
canonicalize_extra_ca_bundle "$work/bundle.pem" "$work/verify" || exit 1
[ "$EXTRA_CA_COUNT" -gt 0 ] || fail "The bundle did not pass the build-side check."

# Decide where the bundle goes only after the input is known to be good, so a failure leaves nothing behind.
made_dir=""
if [ -z "$out" ]; then
  out_dir="$(mktemp -d)"
  made_dir="$out_dir"
  out="$out_dir/extra-ca-bundle.pem"
else
  out_dir="$(dirname "$out")"
  [ -d "$out_dir" ] || fail "The folder for the output file does not exist: $out_dir"
  if [ -L "$out" ] || { [ -e "$out" ] && [ ! -f "$out" ]; }; then
    fail "The output path must be a new or regular file: $out"
  fi
fi

# The bundle must stay out of the repository (and so out of any build context).
repo_root="$(cd "$here/.." && pwd -P)"
out_dir="$(cd "$out_dir" && pwd -P)"
case "$out_dir/" in
  "$repo_root"/*)
    [ -z "$made_dir" ] || rmdir "$made_dir"
    fail "The output file must be outside the repository ($repo_root)."
    ;;
esac
out="$out_dir/${out##*/}"

cp "$work/bundle.pem" "$out"
echo "Wrote $EXTRA_CA_COUNT public certificate(s) to the bundle." >&2

# Docker on Windows needs a Windows path when this runs in Git Bash.
if command -v cygpath >/dev/null; then
  cygpath -m "$out"
else
  printf '%s\n' "$out"
fi
