#!/usr/bin/env bash
# Packages the chart and pushes it under <registry>/charts, then prints its
# digest. The options after the registry go to `helm push`.
set -euo pipefail

[ $# -ge 1 ] || {
	echo 'usage: scripts/publish-chart.sh <registry> [helm push option]...' >&2
	exit 1
}
registry="$1"
shift

cd "$(git rev-parse --show-toplevel)"

version="$(sed -n 's/^version: //p' charts/lamsid/Chart.yaml)"
app_version="$(sed -n 's/^appVersion: "\(.*\)"$/\1/p' charts/lamsid/Chart.yaml)"

for image in lamsid-api lamsid-web; do
	crane manifest "${registry}/${image}:${app_version}" >/dev/null || {
		echo "error: ${registry}/${image}:${app_version}, which the chart deploys, is not published" >&2
		exit 1
	}
done

package="$(mktemp -d)"
trap 'rm -r "$package"' EXIT
helm package charts/lamsid --destination "$package" >&2
output="$(helm push "${package}/lamsid-${version}.tgz" "oci://${registry}/charts" "$@" 2>&1)" || {
	printf '%s\n' "$output" >&2
	exit 1
}
printf '%s\n' "$output" >&2
printf '%s\n' "$output" | sed -n 's/^Digest: //p' | grep .
