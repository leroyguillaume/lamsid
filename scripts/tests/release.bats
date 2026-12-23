#!/usr/bin/env bats

load helpers

setup_file() {
	create_template
}

setup() {
	sandbox
}

@test "app: bumps every file that carries the version, in one tagged commit" {
	run scripts/release.sh app 1.2.3

	[ "$status" -eq 0 ]
	[ -z "$(git status --porcelain)" ]
	[ "$(git describe --exact-match)" = v1.2.3 ]
	[ "$(git log -1 --format=%s)" = "release 1.2.3" ]
	grep -qx 'version = "1.2.3"' Cargo.toml
	grep -A 1 '^name = "lamsid-api"' Cargo.lock | grep -qx 'version = "1.2.3"'
	[ "$(jq -r '.version' lamsid-web/package.json)" = 1.2.3 ]
	[ "$(jq -r '.version + " " + .packages[""].version' lamsid-web/package-lock.json)" = "1.2.3 1.2.3" ]
	[ "$(jq -r '.info.version' lamsid-web/src/api/openapi.json)" = 1.2.3 ]
}

@test "app: changes nothing but version lines" {
	run scripts/release.sh app 1.2.3

	[ "$status" -eq 0 ]
	[ "$(git diff HEAD~1 --numstat | awk '{ added += $1; removed += $2 } END { print added, removed, NR }')" = "6 6 5" ]
}

@test "app: tags the commit in place when the files already hold the version" {
	before="$(git rev-parse HEAD)"
	version="$(jq -r .version lamsid-web/package.json)"

	run scripts/release.sh app "$version"

	[ "$status" -eq 0 ]
	[ "$(git rev-parse "v${version}^{commit}")" = "$before" ]
}

@test "bump flags increment the committed version and reset the lower parts" {
	scripts/release.sh app 1.2.3
	git push --quiet origin main

	for bump in "--major 2.0.0" "--minor 1.3.0" "--patch 1.2.4"; do
		run scripts/release.sh app "${bump% *}" --dry-run
		[[ "$output" == *"1.2.3 -> ${bump#* }"* ]] || { echo "$bump: $output"; false; }
	done
}

@test "a bump flag is refused on a prerelease" {
	scripts/release.sh app 1.0.0-rc1
	git push --quiet origin main

	run scripts/release.sh app --patch

	[ "$status" -eq 1 ]
	[[ "$output" == *"give the version"* ]]
}

@test "dry run changes nothing" {
	run scripts/release.sh app 1.2.3 --dry-run

	[ "$status" -eq 0 ]
	[ -z "$(git status --porcelain)$(git tag)" ]
}

@test "without a terminal, never pushes and prints the command" {
	run scripts/release.sh app 1.2.3 </dev/null

	[ "$status" -eq 0 ]
	[[ "$output" == *"git push --atomic origin main v1.2.3"* ]]
	[ -z "$(git ls-remote --tags origin)" ]
}

@test "in a terminal, pushes the commit and the tag on yes" {
	run answer y scripts/release.sh app 1.2.3

	[ "$status" -eq 0 ]
	[ "$(git ls-remote origin refs/heads/main | cut -f 1)" = "$(git rev-parse HEAD)" ]
	[ -n "$(git ls-remote origin refs/tags/v1.2.3)" ]
}

@test "in a terminal, a bare Enter declines" {
	run answer '' scripts/release.sh app 1.2.3

	[ "$status" -eq 0 ]
	[ -z "$(git ls-remote --tags origin)" ]
}

@test "chart: defaults to the latest stable application release" {
	release_app_on_origin 1.9.0
	release_app_on_origin 1.10.0
	release_app_on_origin 2.0.0-rc1

	run scripts/release.sh chart 3.0.0

	[ "$status" -eq 0 ]
	[ "$(git describe --exact-match)" = chart-3.0.0 ]
	[ "$(chart_field version) $(chart_field appVersion)" = "3.0.0 1.10.0" ]
	grep -q 'Version-3.0.0-' charts/lamsid/README.md
	grep -q 'AppVersion-1.10.0-' charts/lamsid/README.md
	grep -q '/charts/lamsid --version 3.0.0 ' README.md
	grep -q '/charts/lamsid:3.0.0 ' README.md
	grep -q '/lamsid-api:1.10.0 ' README.md
	grep -q '/lamsid-web:1.10.0 ' README.md
}

@test "chart: a prerelease leaves the documented install command alone" {
	release_app_on_origin 1.0.0-rc1

	run scripts/release.sh chart 3.0.0-rc1 --app-version 1.0.0-rc1

	[ "$status" -eq 0 ]
	[ "$(chart_field version) $(chart_field appVersion)" = "3.0.0-rc1 1.0.0-rc1" ]
	git diff --quiet HEAD~1 -- README.md
}

@test "chart: refuses to deploy an application release origin lacks" {
	git tag --annotate v1.0.0 --message 'not pushed'

	run scripts/release.sh chart 3.0.0 --app-version 1.0.0

	[ "$status" -eq 1 ]
	[[ "$output" == *"v1.0.0 is not on origin"* ]]
}

@test "refuses a dirty tree" {
	echo change >>README.md

	run scripts/release.sh app 1.2.3

	[ "$status" -eq 1 ]
	[[ "$output" == *"not clean"* ]]
}

@test "refuses another branch than main" {
	git switch --quiet --create feature

	run scripts/release.sh app 1.2.3

	[ "$status" -eq 1 ]
	[[ "$output" == *"cut from main"* ]]
}

@test "refuses a branch behind origin" {
	git commit --quiet --allow-empty --message newer
	git push --quiet origin main
	git reset --quiet --hard HEAD~1

	run scripts/release.sh app 1.2.3

	[ "$status" -eq 1 ]
	[[ "$output" == *"behind origin"* ]]
}

@test "refuses commits that never reached origin" {
	git commit --quiet --allow-empty --message unreviewed

	run scripts/release.sh app 1.2.3

	[ "$status" -eq 1 ]
	[[ "$output" == *"unreviewed"* ]]
}

@test "refuses an existing tag" {
	release_app_on_origin 1.2.3

	run scripts/release.sh app 1.2.3

	[ "$status" -eq 1 ]
	[[ "$output" == *"already exists"* ]]
}

@test "refuses an ambiguous command line" {
	for arguments in "" "web 1.0.0" "app" "app v1.0.0" "app 1.0" "app 1.0.0 --minor" "app 1.0.0 --app-version 1.0.0" "app --push"; do
		read -ra words <<<"$arguments"
		run scripts/release.sh "${words[@]}"
		[ "$status" -eq 1 ] || { echo "accepted: $arguments"; false; }
	done
	[ -z "$(git tag)" ]
}

@test "puts the files back when a step fails" {
	printf '#!/bin/sh\nexit 1\n' >.git/hooks/pre-commit
	chmod +x .git/hooks/pre-commit

	run scripts/release.sh app 1.2.3

	[ "$status" -ne 0 ]
	[ -z "$(git status --porcelain)$(git tag)" ]
}
