#!/usr/bin/env bash
# Rules for the optional corporate CA input, shared by install-toolchain.sh (build) and test-guards.sh (checks).
# Source it; it runs nothing.

# Largest .crt file accepted, in bytes. A certificate is a few KiB.
EXTRA_CA_MAX_BYTES=65536

_extra_ca_reject() { # <destination dir> <message>
  echo "ERROR: $2" >&2
  rm -f "$1"/lab-extra-*.crt
  return 1
}

# canonicalize_extra_ca <source dir> <destination dir>
#
# Validates the CA input and writes only openssl's own re-encoding of each public certificate to the destination
# as lab-extra-N.crt. Nothing else from the source is ever copied, and nothing is written on failure. Accepts
# only regular, non-symlink, top-level *.crt files (and the README.md that documents the folder), one PEM
# certificate each, and rejects anything holding a private key. Sets EXTRA_CA_COUNT to the number of certificates.
# A missing source directory counts as no certificates. Returns 1 with the reason on stderr when the input is bad.
canonicalize_extra_ca() {
  local src="$1" dest="$2" entry name count=0 size begins certs
  EXTRA_CA_COUNT=0
  [ -d "$src" ] || return 0
  mkdir -p "$dest"
  while IFS= read -r -d '' entry; do
    name="${entry##*/}"
    if [ -L "$entry" ]; then
      _extra_ca_reject "$dest" "extra-ca/$name is a symbolic link. Only regular files are accepted." || return 1
    fi
    if [ "$name" = README.md ] && [ -f "$entry" ]; then
      continue
    fi
    if [ ! -f "$entry" ]; then
      _extra_ca_reject "$dest" "extra-ca/$name is not a regular file. Nested folders and special files are not accepted." || return 1
    fi
    if [[ ! "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*\.crt$ ]]; then
      _extra_ca_reject "$dest" "extra-ca/$name is not accepted. Only files named *.crt (public certificates in PEM format) belong in extra-ca." || return 1
    fi
    size="$(wc -c <"$entry")"
    if [ "$size" -gt "$EXTRA_CA_MAX_BYTES" ]; then
      _extra_ca_reject "$dest" "extra-ca/$name is larger than $EXTRA_CA_MAX_BYTES bytes, so it is not a single certificate." || return 1
    fi
    if grep -aq 'PRIVATE KEY' "$entry"; then
      _extra_ca_reject "$dest" "extra-ca/$name contains a private key. Only public certificates belong in extra-ca." || return 1
    fi
    begins="$(grep -ac '^-----BEGIN ' "$entry" || true)"
    certs="$(grep -ac '^-----BEGIN CERTIFICATE-----' "$entry" || true)"
    if [ "$begins" != 1 ] || [ "$certs" != 1 ]; then
      _extra_ca_reject "$dest" "extra-ca/$name must hold exactly one PEM certificate (one certificate per .crt file) and nothing else." || return 1
    fi
    command -v openssl >/dev/null || _extra_ca_reject "$dest" "openssl is missing, so extra-ca certificates cannot be validated." || return 1
    count=$((count + 1))
    if ! openssl x509 -inform PEM -in "$entry" -noout 2>/dev/null; then
      _extra_ca_reject "$dest" "extra-ca/$name is not a valid X.509 certificate." || return 1
    fi
    if ! openssl x509 -inform PEM -in "$entry" -outform PEM -out "$dest/lab-extra-$count.crt" 2>/dev/null; then
      _extra_ca_reject "$dest" "extra-ca/$name could not be re-encoded as a certificate." || return 1
    fi
  done < <(find "$src" -mindepth 1 -maxdepth 1 -print0 | LC_ALL=C sort -z)
  # shellcheck disable=SC2034 # read by the scripts that source this file
  EXTRA_CA_COUNT="$count"
}
