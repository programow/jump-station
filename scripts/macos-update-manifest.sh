#!/usr/bin/env bash
set -euo pipefail

version=${1:?Pass the bundle version}
archive=${2:?Pass the updater asset name}
signature="release-output/$archive.sig"
test -s "$signature"
test -s "release-output/$archive"
repo=${GITHUB_REPOSITORY:-programow/jump-station}
jq -n \
  --arg version "$version" \
  --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg release "https://github.com/$repo/releases" \
  --arg archive "$archive" --rawfile signature "$signature" '
  {signature: ($signature | rtrimstr("\n")), url: ($release + "/download/v" + $version + "/" + ($archive | @uri))} as $mac |
  {version: $version, pub_date: $date, notes: ($release + "/tag/v" + $version),
   platforms: {"darwin-aarch64": $mac, "darwin-x86_64": $mac, "darwin-universal": $mac}}'
