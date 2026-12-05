#!/usr/bin/env bash
set -euo pipefail

refresh=false
if [[ "${1:-}" == --refresh ]]; then
  refresh=true
  shift
fi
if (( $# != 0 )); then
  printf 'Usage: %s [--refresh]\n' "$0" >&2
  exit 2
fi

cd "$(dirname "$0")/.."
effect=$(bun -e 'console.log(require("./package.json").devDependencies.effect)')
alchemy=$(bun -e 'console.log(require("./apps/subq/package.json").dependencies.alchemy)')
semver='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
if [[ ! "$effect" =~ $semver || ! "$alchemy" =~ $semver ]]; then
  printf 'Set exact Effect and Alchemy versions in the package manifests.\n' >&2
  exit 1
fi

mirror() (
  local slug=$1 ref=$2
  local destination=".agent_sources/github.com/$slug"
  local url="https://github.com/$slug.git"

  if [[ ! -e "$destination" ]]; then
    mkdir -p "$(dirname "$destination")"
    local temp
    temp=$(mktemp -d "${destination}.XXXXXX")
    trap 'rm -rf -- "$temp"' EXIT
    git -c advice.detachedHead=false clone --depth 1 --single-branch --branch "${ref#refs/*/}" "$url" "$temp"
    git -C "$temp" switch --quiet --detach
    mv -- "$temp" "$destination"
    return
  fi

  if [[ ! -d "$destination/.git" || "$(git -C "$destination" remote get-url origin)" != "$url" ]]; then
    printf 'Move the existing path before cloning %s.\n' "$destination" >&2
    exit 1
  fi
  if ! "$refresh" && [[ "$(git -C "$destination" rev-parse HEAD)" == "$(git -C "$destination" rev-parse --verify --quiet "$ref^{commit}" || true)" ]]; then
    return
  fi
  if [[ -n "$(git -C "$destination" status --porcelain)" ]]; then
    printf 'Commit or move local changes before refreshing %s.\n' "$destination" >&2
    exit 1
  fi

  git -C "$destination" fetch --depth 1 origin "+$ref:$ref"
  git -C "$destination" switch --quiet --detach "$ref"
)

mirror Effect-TS/effect "refs/tags/effect@$effect"
mirror alchemy-run/alchemy "refs/tags/v$alchemy"
mirror kitlangton/effect-solutions refs/heads/main
