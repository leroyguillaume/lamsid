#!/usr/bin/env bash
# Refuses a release tag the repository's files disagree with, and prints its
# version. The workflows that publish from a tag run it first.
set -euo pipefail

die() {
	printf 'error: %s\ncut releases with scripts/release.sh, which keeps the two in step\n' "$1" >&2
	exit 1
}

expect() {
	[ "$2" = "$3" ] || die "$1 says ${2:-nothing} but the tag says $3"
}

[ $# -eq 1 ] || {
	echo 'usage: scripts/check-release-tag.sh <tag>' >&2
	exit 1
}
tag="$1"

cd "$(git rev-parse --show-toplevel)"

git merge-base --is-ancestor "refs/tags/${tag}" origin/main || die "$tag is not on main"

case "$tag" in
	v*)
		version="${tag#v}"
		expect Cargo.toml "$(sed -n 's/^version = "\(.*\)"$/\1/p' Cargo.toml)" "$version"
		expect lamsid-web/package.json "$(jq -r .version lamsid-web/package.json)" "$version"
		;;
	chart-*)
		version="${tag#chart-}"
		app_version="$(sed -n 's/^appVersion: "\(.*\)"$/\1/p' charts/lamsid/Chart.yaml)"
		expect charts/lamsid/Chart.yaml "$(sed -n 's/^version: //p' charts/lamsid/Chart.yaml)" "$version"
		git rev-parse --quiet --verify "refs/tags/v${app_version}" >/dev/null ||
			die "the chart deploys v${app_version}, which is not a release"
		if [[ "$version" != *-* ]]; then
			expect 'the install command of README.md' \
				"$(sed -n 's|.*/charts/lamsid --version \([^ ]*\).*|\1|p' README.md)" "$version"
		fi
		;;
	*) die "$tag is not a release tag" ;;
esac

printf '%s\n' "$version"
