#!/usr/bin/env bash
set -euo pipefail

tag=${1:?Expected a release tag}
output=${2:?Expected an output directory}
if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || [[ "$(git rev-parse "refs/tags/$tag^{commit}")" != "$(git rev-parse HEAD)" ]]; then
  echo "Expected the checked-out commit to match a stable release tag ($tag)." >&2
  exit 1
fi

previous=$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude "$tag" HEAD 2>/dev/null || true)
if [[ -n "$previous" ]]; then
  node "$(dirname "$0")/check-plugin-version.mjs" "$previous" >&2
fi
version=$(git show HEAD:koreader-plugin/bookorbit.koplugin/main.lua | sed -nE 's/^local PLUGIN_VERSION = "([0-9]+\.[0-9]+\.[0-9]+)"$/\1/p')
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Expected a numeric KOReader plugin version." >&2
  exit 1
fi

archive="$output/bookorbit-koreader-$version.zip"
git archive --format=zip --output="$archive" HEAD:koreader-plugin bookorbit.koplugin
unzip -tq "$archive" >&2
printf '%s\n' "$archive"
