#!/usr/bin/env bash
set -euo pipefail

usage() {
	cat <<'USAGE'
Bump, commit and tag a release, then ask before pushing. CI publishes from the tag.

Usage:
  scripts/release.sh app   (<version> | --major | --minor | --patch) [--dry-run]
  scripts/release.sh chart (<version> | --major | --minor | --patch)
                           [--app-version <version>] [--dry-run]

  app    the API and web images, tagged vX.Y.Z
  chart  the Helm chart, tagged chart-X.Y.Z

Options:
  --app-version <version>  application release the chart deploys
                           (default: the latest stable one)
  --dry-run                report what would be done, change nothing
  -h, --help               print this help

Examples:
  scripts/release.sh app 0.1.0
  scripts/release.sh app --minor --dry-run
  scripts/release.sh chart --patch
  scripts/release.sh chart 1.0.0-rc1 --app-version 1.0.0-rc1
USAGE
}

die() {
	printf 'error: %s\n' "$1" >&2
	exit 1
}

usage_error() {
	printf 'error: %s\n\n' "$1" >&2
	usage >&2
	exit 1
}

# In-place editing takes different `sed` flags on macOS and Linux.
substitute() {
	local file="$1" expression="$2" edited
	edited="$(mktemp)"
	sed -E "$expression" "$file" >"$edited"
	cat "$edited" >"$file"
	rm "$edited"
}

released_app_tags() {
	git ls-remote --tags --refs --sort=-version:refname origin 'v*' | sed 's|.*refs/tags/||'
}

readonly branch=main
readonly number='(0|[1-9][0-9]*)'
readonly stable="${number}\.${number}\.${number}"
readonly semver="${stable}(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?"

cd "$(git rev-parse --show-toplevel)"

artifact=
target=
app_version=
dry_run=false

case "${1:-}" in
	-h | --help)
		usage
		exit 0
		;;
	app | chart) artifact="$1" ;;
	'') usage_error 'name what to release: app or chart' ;;
	*) usage_error "unknown artifact: $1 (app or chart)" ;;
esac
shift

while [ $# -gt 0 ]; do
	case "$1" in
		-h | --help)
			usage
			exit 0
			;;
		--dry-run) dry_run=true ;;
		--app-version)
			[ "$artifact" = chart ] || usage_error '--app-version only applies to chart'
			[ $# -ge 2 ] || usage_error '--app-version takes a version'
			app_version="$2"
			[[ "$app_version" =~ ^${semver}$ ]] || usage_error "not a semver version: $app_version"
			shift
			;;
		--major | --minor | --patch)
			[ -z "$target" ] || usage_error 'give one version or one bump flag'
			target="$1"
			;;
		-*) usage_error "unknown option: $1" ;;
		*)
			[ -z "$target" ] || usage_error 'give one version or one bump flag'
			[[ "$1" =~ ^${semver}$ ]] || usage_error "not a semver version: $1"
			target="$1"
			;;
	esac
	shift
done
[ -n "$target" ] || usage_error 'give a version or a bump flag'

if [ "$artifact" = app ]; then
	current="$(sed -n 's/^version = "\(.*\)"$/\1/p' Cargo.toml)"
	tag_prefix=v
else
	current="$(sed -n 's/^version: //p' charts/lamsid/Chart.yaml)"
	tag_prefix=chart-
fi

case "$target" in
	--*)
		[[ "$current" =~ ^${stable}$ ]] ||
			die "$target from the prerelease $current is ambiguous: give the version"
		IFS=. read -r major minor patch <<<"$current"
		case "$target" in
			--major) version="$((major + 1)).0.0" ;;
			--minor) version="${major}.$((minor + 1)).0" ;;
			--patch) version="${major}.${minor}.$((patch + 1))" ;;
		esac
		;;
	*) version="$target" ;;
esac
tag="${tag_prefix}${version}"

[ -z "$(git status --porcelain)" ] || die 'the working tree is not clean: commit or stash first'
[ "$(git branch --show-current)" = "$branch" ] || die "releases are cut from $branch: switch to it"
git fetch --quiet --tags origin "+refs/heads/${branch}:refs/remotes/origin/${branch}"
[ "$(git rev-list --count "HEAD..origin/${branch}")" -eq 0 ] ||
	die "$branch is behind origin: run git pull --ff-only"
[ "$(git rev-list --count "origin/${branch}..HEAD")" -eq 0 ] ||
	die "$branch has commits origin lacks: a release would push them unreviewed"
! git rev-parse --quiet --verify "refs/tags/${tag}" >/dev/null || die "the tag $tag already exists"

if [ "$artifact" = chart ]; then
	app_tags="$(released_app_tags)"
	if [ -z "$app_version" ]; then
		app_version="$(sed -nE "s/^v(${stable})$/\1/p" <<<"$app_tags" | sed -n 1p)"
		[ -n "$app_version" ] || die 'no stable application release on origin: cut one first, or pass --app-version'
	fi
	grep -Fqx "v${app_version}" <<<"$app_tags" ||
		die "the application release v${app_version} is not on origin: cut and push it first"
	subject="chart: release ${version}"
else
	subject="release ${version}"
fi

printf '%s: %s -> %s\n' "$artifact" "$current" "$version"
[ "$artifact" = app ] || printf 'appVersion: %s\n' "$app_version"
printf 'commit: %s\ntag: %s\n' "$subject" "$tag"
if [ "$dry_run" = true ]; then
	exit 0
fi

# The tree was clean: everything modified from here on is the script's own.
trap 'git restore --staged --worktree . && echo "nothing was released: the files are back as they were" >&2' ERR

if [ "$artifact" = app ]; then
	substitute Cargo.toml "s/^version = \".*\"$/version = \"${version}\"/"
	cargo update --quiet --workspace --offline
	(cd lamsid-web && npm version "$version" --no-git-tag-version --allow-same-version --ignore-scripts >/dev/null)
	# The committed OpenAPI document carries the version of the API it came from.
	document="$(jq --tab --arg version "$version" '.info.version = $version' lamsid-web/src/api/openapi.json)"
	printf '%s\n' "$document" >lamsid-web/src/api/openapi.json
else
	substitute charts/lamsid/Chart.yaml \
		"s/^version: .*$/version: ${version}/; s/^appVersion: .*$/appVersion: \"${app_version}\"/"
	helm-docs --chart-search-root charts --log-level warning
	if [[ "$version" =~ ^${stable}$ ]]; then
		substitute README.md "s#(/charts/lamsid( --version |:))[^ ]+#\1${version}#; s#(/lamsid-(api|web):)[^ ]+#\1${app_version}#"
	fi
fi

# A first release can carry the version the manifests already hold.
if ! git diff --quiet; then
	git commit --quiet --all --message "$subject"
fi
trap - ERR
git tag --annotate "$tag" --message "$subject"

push="git push --atomic origin $branch $tag"
if [ -t 0 ]; then
	printf 'push %s and %s to origin? this publishes the release. [y/N] ' "$branch" "$tag"
	read -r reply || reply=
	case "$reply" in
		y | Y | yes)
			git push --atomic origin "$branch" "$tag"
			exit 0
			;;
	esac
fi
printf 'not pushed; to publish it later:\n  %s\n' "$push"
