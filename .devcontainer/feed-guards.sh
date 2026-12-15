#!/usr/bin/env bash
# Feed URL rules shared by install-toolchain.sh (build) and test-guards.sh (checks). Source it; it runs nothing.

# Every feed override the Dockerfile accepts. test-guards.sh checks this list against the Dockerfile ARGs.
FEED_URL_VARS=(APT_MIRROR_URL NODE_DIST_URL JDK_DOWNLOAD_URL MAVEN_MIRROR_URL HASHICORP_RELEASES_URL
  GITHUB_URL MS_PACKAGES_URL NPM_REGISTRY_URL PIP_INDEX_URL)

# Feed URLs end up in image metadata (build args show in `docker history`), in shell commands and in the npm and
# pip configuration, so accept only plain URLs with no user info, query string or shell and XML metacharacters.
# HTTPS is required for every feed except the apt mirror: apt verifies package signatures itself, while npm and
# pip send credentials and install whatever the registry returns.
# Prints the reason to stderr and returns 1 when the value is not acceptable. An empty value is fine (public default).
check_feed_url() {
  local name="$1" value="${!1:-}"
  local https_only='^https://[A-Za-z0-9._~:/%+-]+$' http_or_https='^https?://[A-Za-z0-9._~:/%+-]+$'
  [ -z "$value" ] && return 0
  if [ "$name" = APT_MIRROR_URL ]; then
    [[ "$value" =~ $http_or_https ]] && return 0
    echo "ERROR: $name must be a plain http(s) URL without credentials, query string or special characters. Pass credentials through the environment at run time, never in a feed URL." >&2
    return 1
  fi
  if [[ "$value" =~ ^http:// ]]; then
    echo "ERROR: $name must use https://. Only APT_MIRROR_URL may use http://, because apt verifies package signatures; every other feed carries credentials or unsigned content." >&2
    return 1
  fi
  [[ "$value" =~ $https_only ]] && return 0
  echo "ERROR: $name must be a plain https URL without credentials, query string or special characters. Pass credentials through the environment at run time, never in a feed URL." >&2
  return 1
}

check_all_feed_urls() {
  local feed status=0
  for feed in "${FEED_URL_VARS[@]}"; do
    check_feed_url "$feed" || status=1
  done
  return "$status"
}
