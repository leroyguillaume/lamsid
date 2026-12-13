#!/usr/bin/env bash
# Refreshes src/api/openapi.json from a running API, then regenerates
# src/api/schema.d.ts from it.
set -euo pipefail

web_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
openapi_url="${OPENAPI_URL:-http://localhost:3200/openapi.json}"

if [[ "${1:-}" != "--offline" ]]; then
	curl --fail --silent --show-error "$openapi_url" |
		node -e 'let s="";process.stdin.on("data",(c)=>s+=c).on("end",()=>process.stdout.write(`${JSON.stringify(JSON.parse(s),null,"\t")}\n`))' \
			>"$web_dir/src/api/openapi.json"
fi

npm ci --prefix "$web_dir/tools/openapi" --no-audit --no-fund --silent
"$web_dir/tools/openapi/node_modules/.bin/openapi-typescript" \
	"$web_dir/src/api/openapi.json" \
	--output "$web_dir/src/api/schema.d.ts"
