#!/usr/bin/env bash
# Starts a throwaway Compose stack, runs the Playwright journeys against it,
# then removes it. Arguments go to `playwright test`.
set -euo pipefail

web_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root_dir="$(cd "$web_dir/.." && pwd)"

export LAMSID_E2E_PORT="${LAMSID_E2E_PORT:-8280}"
export LAMSID_E2E_MAILPIT_PORT="${LAMSID_E2E_MAILPIT_PORT:-8281}"
export LAMSID_SUPER_ADMIN_EMAIL="root@e2e.localhost"
LAMSID_SUPER_ADMIN_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
export LAMSID_SUPER_ADMIN_PASSWORD

compose=(
	docker compose
	--project-name lamsid-e2e
	--file "$root_dir/docker-compose.yaml"
	--file "$web_dir/e2e/docker-compose.yaml"
)

trap '"${compose[@]}" down --volumes --remove-orphans' EXIT
"${compose[@]}" up --build --force-recreate --detach --wait

cd "$web_dir"
npx playwright install chromium
npx playwright test "$@"
