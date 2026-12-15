#!/usr/bin/env bash
# Rules for the optional corporate CA input. Two stages use them:
#   - on the host, before the build: prepare-extra-ca.sh calls canonicalize_extra_ca on .devcontainer/extra-ca/ and
#     writes the canonical public certificates as one bundle outside the repository;
#   - in the build: install-toolchain.sh calls canonicalize_extra_ca_bundle on the BuildKit secret that carries that
#     bundle, so it never trusts the host step.
# test-guards.sh exercises both. Source this file; it runs nothing.

# Largest .crt file accepted, in bytes. A certificate is a few KiB.
EXTRA_CA_MAX_BYTES=65536
# Largest bundle accepted, in bytes.
EXTRA_CA_BUNDLE_MAX_BYTES=1048576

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

# canonicalize_extra_ca_bundle <bundle file> <destination dir>
#
# Defensive re-validation of the bundle that prepare-extra-ca.sh wrote. The bundle must be a regular, non-empty file
# that holds nothing but PEM CERTIFICATE blocks (blank lines allowed). Each block is parsed and re-encoded by openssl
# and written to the destination as lab-extra-N.crt; nothing else from the bundle is copied, and nothing is written
# on failure. Sets EXTRA_CA_COUNT. A missing bundle counts as no certificates (the optional secret was not passed).
# Returns 1 with the reason on stderr when the bundle is bad.
canonicalize_extra_ca_bundle() {
  local bundle="$1" dest="$2" line size block="" state=outside count=0
  EXTRA_CA_COUNT=0
  if [ ! -e "$bundle" ] && [ ! -L "$bundle" ]; then
    return 0
  fi
  if [ -L "$bundle" ] || [ ! -f "$bundle" ]; then
    _extra_ca_reject "$dest" "The extra CA bundle is not a regular file." || return 1
  fi
  size="$(wc -c <"$bundle")"
  if [ "$size" -eq 0 ]; then
    _extra_ca_reject "$dest" "The extra CA bundle is empty. Do not pass the secret when there is no certificate." || return 1
  fi
  if [ "$size" -gt "$EXTRA_CA_BUNDLE_MAX_BYTES" ]; then
    _extra_ca_reject "$dest" "The extra CA bundle is larger than $EXTRA_CA_BUNDLE_MAX_BYTES bytes." || return 1
  fi
  if grep -aq 'PRIVATE KEY' "$bundle"; then
    _extra_ca_reject "$dest" "The extra CA bundle contains a private key. Only public certificates are accepted." || return 1
  fi
  command -v openssl >/dev/null || _extra_ca_reject "$dest" "openssl is missing, so the extra CA bundle cannot be validated." || return 1
  mkdir -p "$dest"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [ "$state" = outside ]; then
      [ -z "$line" ] && continue
      if [ "$line" != '-----BEGIN CERTIFICATE-----' ]; then
        _extra_ca_reject "$dest" "The extra CA bundle must hold only PEM certificates; found other content." || return 1
      fi
      state=inside
      block="$line"$'\n'
    elif [ "$line" = '-----END CERTIFICATE-----' ]; then
      count=$((count + 1))
      block+="$line"$'\n'
      if ! printf '%s' "$block" | openssl x509 -inform PEM -outform PEM -out "$dest/lab-extra-$count.crt" 2>/dev/null; then
        _extra_ca_reject "$dest" "Certificate $count of the extra CA bundle is not a valid X.509 certificate." || return 1
      fi
      state=outside
    elif [[ "$line" =~ ^[A-Za-z0-9+/=]+$ ]]; then
      block+="$line"$'\n'
    else
      _extra_ca_reject "$dest" "The extra CA bundle has a malformed certificate block." || return 1
    fi
  done <"$bundle"
  if [ "$state" != outside ]; then
    _extra_ca_reject "$dest" "The extra CA bundle ends inside a certificate block." || return 1
  fi
  if [ "$count" -eq 0 ]; then
    _extra_ca_reject "$dest" "The extra CA bundle holds no certificate." || return 1
  fi
  # A NUL byte is dropped by read, so compare sizes to be sure the text that was checked is the whole file.
  if [ "$(LC_ALL=C tr -d '\0' <"$bundle" | wc -c)" != "$size" ]; then
    _extra_ca_reject "$dest" "The extra CA bundle contains binary data." || return 1
  fi
  # shellcheck disable=SC2034 # read by the scripts that source this file
  EXTRA_CA_COUNT="$count"
}
