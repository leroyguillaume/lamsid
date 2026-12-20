#!/usr/bin/env bash
# Starts a throwaway Compose stack, runs the Playwright journeys against it,
# then removes it. Arguments go to `playwright test`.
set -euo pipefail

web_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root_dir="$(cd "$web_dir/.." && pwd)"

# One project and free ports per checkout, so that runs from several worktrees
# never stop or reach each other's stack.
checkout="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex").slice(0, 8))' "$root_dir")"
export LAMSID_E2E_PORT="${LAMSID_E2E_PORT:-}"
export LAMSID_E2E_MAILPIT_PORT="${LAMSID_E2E_MAILPIT_PORT:-}"
export LAMSID_SUPER_ADMIN_EMAIL="root@e2e.localhost"
LAMSID_SUPER_ADMIN_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
export LAMSID_SUPER_ADMIN_PASSWORD

compose=(
	docker compose
	--project-name "lamsid-e2e-$checkout"
	--file "$root_dir/docker-compose.yaml"
	--file "$web_dir/e2e/docker-compose.yaml"
)

trap '"${compose[@]}" down --volumes --remove-orphans' EXIT
"${compose[@]}" up --build --force-recreate --detach --wait
LAMSID_E2E_PORT="$("${compose[@]}" port web 8080 | cut -d: -f2)"
LAMSID_E2E_MAILPIT_PORT="$("${compose[@]}" port mailpit 8025 | cut -d: -f2)"
echo "end-to-end stack lamsid-e2e-$checkout: web on 127.0.0.1:$LAMSID_E2E_PORT, Mailpit on 127.0.0.1:$LAMSID_E2E_MAILPIT_PORT"

cd "$web_dir"
npx playwright install chromium
npx playwright test "$@"
