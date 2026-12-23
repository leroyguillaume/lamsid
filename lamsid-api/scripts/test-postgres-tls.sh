#!/usr/bin/env bash
# Starts a throwaway PostgreSQL that requires TLS, runs the tests of
# tests/postgres_tls.rs against it, then removes it. Arguments go to
# `cargo test`.
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# One project per checkout, so that runs from several worktrees never stop or
# reach each other's server.
checkout="$(printf '%s' "$root_dir" | cksum | cut -d' ' -f1)"
compose=(
	docker compose
	--project-name "lamsid-postgres-tls-$checkout"
	--file "$root_dir/docker-compose.yaml"
	--file "$root_dir/lamsid-api/tests/postgres_tls/docker-compose.yaml"
)

certs_dir="$(mktemp -d)"
trap '"${compose[@]}" down --volumes; rm -rf "$certs_dir"' EXIT
"${compose[@]}" up --force-recreate --detach --wait postgres
for cert in ca.crt other-ca.crt; do
	# shellcheck disable=SC2016 # PGDATA is the container's.
	"${compose[@]}" exec -T postgres sh -c 'cat "$PGDATA/$1"' sh "$cert" >"$certs_dir/$cert"
done

LAMSID_TEST_TLS_CERTS_DIR="$certs_dir"
export LAMSID_TEST_TLS_CERTS_DIR
LAMSID_TEST_TLS_PORT="$("${compose[@]}" port postgres 5432 | cut -d: -f2)"
export LAMSID_TEST_TLS_PORT

cd "$root_dir"
cargo test --locked --test postgres_tls "$@" -- --ignored
