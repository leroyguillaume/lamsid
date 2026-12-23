#!/usr/bin/env bash
# Runs in the PostgreSQL container when it creates its database: gives the
# server a certificate for `localhost`, signed by a CA made on the spot, and
# refuses unencrypted connections. `other-ca.crt` signed nothing.
set -euo pipefail

cd "$PGDATA"

new_cert() {
	local name="$1"
	shift
	openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 \
		-keyout "$name.key" -out "$name.crt" "$@"
}

new_cert ca -subj "/CN=Lamsid test CA"
new_cert other-ca -subj "/CN=Another test CA"
new_cert server -subj "/CN=localhost" -CA ca.crt -CAkey ca.key \
	-addext "basicConstraints=critical,CA:FALSE" \
	-addext "subjectAltName=DNS:localhost"

echo "ssl = on" >>postgresql.conf
cat >pg_hba.conf <<'EOF'
local   all all     trust
hostssl all all all scram-sha-256
EOF
