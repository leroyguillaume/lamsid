#!/usr/bin/env bats

bats_require_minimum_version 1.5.0
load helpers

setup() {
	cd "$BATS_TEST_DIRNAME/../.." || return
	# crane would otherwise read the credentials of whoever runs the tests.
	export DOCKER_CONFIG="$BATS_TEST_TMPDIR/docker"
	crane registry serve --address 127.0.0.1:0 >"$BATS_TEST_TMPDIR/registry.log" 2>&1 3>&- &
	registry_pid=$!
	for _ in $(seq 100); do
		port="$(sed -nE 's/.*serving on port ([0-9]+).*/\1/p' "$BATS_TEST_TMPDIR/registry.log")"
		[ -z "$port" ] || break
		sleep 0.1
	done
	[ -n "$port" ]
	registry="localhost:${port}/lamsid-test"
}

teardown() {
	kill "$registry_pid"
	wait "$registry_pid" 2>/dev/null || true
}

# An OCI layout of one image, as the build exports it.
layout() {
	local arch="$1" content="$BATS_TEST_TMPDIR/content-$1" staging="${registry%/*}/staging:$1"
	mkdir "$content"
	echo "$arch" >"$content/arch"
	tar -cf "$content.tar" -C "$content" arch
	crane append --new_layer "$content.tar" --new_tag "$staging" --oci-empty-base >&2
	crane mutate "$staging" --set-platform "linux/$arch" --tag "$staging" >&2
	crane pull "$staging" "$BATS_TEST_TMPDIR/$arch" --format oci >&2
	echo "$BATS_TEST_TMPDIR/$arch"
}

publish_image() {
	scripts/publish-image.sh "$registry/$1" "$2" "$(layout amd64)" "$(layout arm64)"
}

@test "publishes the exported layouts as one multi-arch image" {
	amd64="$(layout amd64)"
	arm64="$(layout arm64)"

	run --separate-stderr scripts/publish-image.sh "$registry/lamsid-api" 1.2.3 "$amd64" "$arm64"

	[ "$status" -eq 0 ]
	index="$(crane manifest "$registry/lamsid-api:1.2.3")"
	[ "$output" = "$(crane digest "$registry/lamsid-api:1.2.3")" ]
	[ "$(jq -r '[.manifests[].platform | .os + "/" + .architecture] | join(" ")' <<<"$index")" = "linux/amd64 linux/arm64" ]
	[ "$(jq -r '.manifests[].digest' <<<"$index")" = "$(jq -r '.manifests[].digest' "$amd64/index.json" "$arm64/index.json")" ]
}

@test "publishes the same digest again when a run is repeated" {
	first="$(publish_image lamsid-api 1.2.3)"

	second="$(scripts/publish-image.sh "$registry/lamsid-api" 1.2.3 "$BATS_TEST_TMPDIR/amd64" "$BATS_TEST_TMPDIR/arm64")"

	[ "$second" = "$first" ]
}

@test "tags nothing when an architecture is missing" {
	run scripts/publish-image.sh "$registry/lamsid-api" 1.2.3 "$(layout amd64)" "$BATS_TEST_TMPDIR/missing"

	[ "$status" -ne 0 ]
	run crane manifest "$registry/lamsid-api:1.2.3"
	[ "$status" -ne 0 ]
}

@test "publishes the chart once its images are there" {
	version="$(chart_field version)"
	app_version="$(chart_field appVersion)"
	publish_image lamsid-api "$app_version"
	scripts/publish-image.sh "$registry/lamsid-web" "$app_version" "$BATS_TEST_TMPDIR/amd64" "$BATS_TEST_TMPDIR/arm64"

	run --separate-stderr scripts/publish-chart.sh "$registry" --plain-http

	[ "$status" -eq 0 ]
	[ "$output" = "$(crane digest "$registry/charts/lamsid:$version")" ]
	helm show chart "oci://$registry/charts/lamsid" --version "$version" --plain-http | grep -qx "appVersion: $app_version"
}

@test "refuses a chart whose images are not published" {
	run scripts/publish-chart.sh "$registry" --plain-http

	[ "$status" -ne 0 ]
	[[ "$output" == *"is not published"* ]]
	run crane manifest "$registry/charts/lamsid:$(chart_field version)"
	[ "$status" -ne 0 ]
}
