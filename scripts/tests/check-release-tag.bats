#!/usr/bin/env bats

bats_require_minimum_version 1.5.0
load helpers

setup_file() {
	create_template
}

setup() {
	sandbox
}

@test "accepts an application tag the release script cut" {
	scripts/release.sh app 1.2.3
	git push --quiet origin main v1.2.3

	run --separate-stderr scripts/check-release-tag.sh v1.2.3

	[ "$status" -eq 0 ]
	[ "$output" = 1.2.3 ]
}

@test "accepts a chart tag the release script cut" {
	release_app_on_origin 1.2.3
	scripts/release.sh chart 3.0.0
	git push --quiet origin main chart-3.0.0

	run --separate-stderr scripts/check-release-tag.sh chart-3.0.0

	[ "$status" -eq 0 ]
	[ "$output" = 3.0.0 ]
}

@test "refuses a hand-made application tag" {
	git tag v9.9.9

	run scripts/check-release-tag.sh v9.9.9

	[ "$status" -eq 1 ]
	[[ "$output" == *"Cargo.toml says"* ]]
}

@test "refuses a hand-made chart tag" {
	git tag chart-9.9.9

	run scripts/check-release-tag.sh chart-9.9.9

	[ "$status" -eq 1 ]
	[[ "$output" == *"Chart.yaml says"* ]]
}

@test "refuses a chart whose application release does not exist" {
	version="$(chart_field version)"
	git tag "chart-$version"

	run scripts/check-release-tag.sh "chart-$version"

	[ "$status" -eq 1 ]
	[[ "$output" == *"which is not a release"* ]]
}

@test "refuses a stable chart the README does not install" {
	release_app_on_origin "$(chart_field appVersion)"
	version="$(chart_field version)"
	sed "s|/charts/lamsid --version [^ ]*|/charts/lamsid --version 9.9.9|" README.md >"$BATS_TEST_TMPDIR/readme"
	cp "$BATS_TEST_TMPDIR/readme" README.md
	git commit --quiet --all --message drift
	git push --quiet origin main
	git tag "chart-$version"

	run scripts/check-release-tag.sh "chart-$version"

	[ "$status" -eq 1 ]
	[[ "$output" == *"install command"* ]]
}

@test "refuses a tag outside main" {
	git switch --quiet --create feature
	version="$(jq -r .version lamsid-web/package.json)"
	git commit --quiet --allow-empty --message unmerged
	git tag "v$version"

	run scripts/check-release-tag.sh "v$version"

	[ "$status" -eq 1 ]
	[[ "$output" == *"not on main"* ]]
}
