#!/usr/bin/env bash
# Pushes the OCI layouts the build exported, one per architecture, as one
# multi-arch image, and prints its digest. It pushes the scanned bytes: nothing
# is rebuilt here.
set -euo pipefail

[ $# -ge 3 ] || {
	echo 'usage: scripts/publish-image.sh <repository> <version> <layout>...' >&2
	exit 1
}
repository="$1"
version="$2"
shift 2

manifests=()
for layout in "$@"; do
	digest="$(jq -er 'if (.manifests | length) == 1 then .manifests[0].digest else empty end' "$layout/index.json")" || {
		echo "error: $layout does not hold exactly one image" >&2
		exit 1
	}
	crane push "$layout" "${repository}@${digest}" >&2
	manifests+=(--manifest "${repository}@${digest}")
done

crane index append "${manifests[@]}" --tag "${repository}:${version}" >&2
crane digest "${repository}:${version}"
