<p align="center">
  <img src="lamsid-web/public/logo.svg" alt="Lamsid logo: a wooden louh writing tablet and its reed pen on a green background" width="200">
</p>

# Lamsid

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/leroyguillaume/lamsid/badge)](https://scorecard.dev/viewer/?uri=github.com/leroyguillaume/lamsid)

Learn Arabic and Islam, course by course: a web app that installs on a phone and works offline.

## Description

Lamsid (المسيد, the Quranic school of the Maghreb) teaches Arabic, both literary and Algerian
darija, and Islam as taught in Algeria: Sunni, of the Maliki school, with the Quran recited in the
Warsh reading. Its interface is in French.

It is a Progressive Web App backed by a JSON API: the web app is served as static files, the API
keeps its data in PostgreSQL, and the stack includes S3-compatible object storage for audio and an
SMTP server for the emails that verify new accounts.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and the reasoning behind it.

## Getting started

### Prerequisites

- Docker with Compose v2

### Installation

```sh
git clone https://github.com/leroyguillaume/lamsid.git
```

```sh
cd lamsid
```

### Configuration

[docker-compose.yaml](docker-compose.yaml) sets everything the local stack needs. The API reads
these environment variables:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | — | PostgreSQL connection string; in production, [with TLS](#tls-to-postgresql) |
| `BIND_ADDR` | no | `0.0.0.0:3000` | Address the HTTP server listens on |
| `INSECURE_COOKIES` | no | `false` | `true` sets the cookies without `Secure`, for a server browsers reach over plain HTTP; with HTTPS, leave it unset |
| `DB_MAX_CONNECTIONS` | no | `10` | Maximum number of connections in the database pool |
| `LOG_FILTER` | no | `info` | [`tracing` filter directive](https://docs.rs/tracing-subscriber/latest/tracing_subscriber/filter/struct.EnvFilter.html#directives), e.g. `info,lamsid_api=debug` |
| `LOG_FORMAT` | no | `text` | Log format: `text` or `json` |
| `S3_BUCKET` | no | `lamsid-audio` | Bucket of the audio files, created on start-up if missing |
| `AWS_REGION` | no | `us-east-1` | Region of the bucket |
| `AWS_ENDPOINT_URL` | no | AWS | S3 endpoint of another store, such as `http://seaweedfs:8333`; an `http://` URL allows plain HTTP |
| `AWS_ACCESS_KEY_ID` | no | — | Access key id; without it, the S3 requests are unsigned |
| `AWS_SECRET_ACCESS_KEY` | with the key id | — | Secret access key |
| `SMTP_URL` | yes | — | SMTP server sending the verification codes: `smtps://user:password@host:465`, `smtp://user:password@host:587?tls=required` for STARTTLS, or `smtp://host:1025` in plain text for a local server |
| `MAIL_FROM` | yes | — | Sender of the emails, such as `Lamsid <no-reply@example.org>` |
| `LAMSID_SUPER_ADMIN_EMAIL` | no | — | Email of the `super_admin`, created or promoted on start-up; whoever held the role becomes an `admin` |
| `LAMSID_SUPER_ADMIN_PASSWORD` | with the email | — | Password of the `super_admin`, at least 8 characters, reset on each start |
| `OIDC_ISSUER_URL` | no | — | Issuer of an OpenID Connect provider users can also sign in with, exactly as its discovery document writes it; the browser and the API must both reach it at this URL |
| `OIDC_CLIENT_ID` | with the issuer | — | Client id registered at the provider |
| `OIDC_CLIENT_SECRET` | with the issuer | — | Client secret registered at the provider |
| `OIDC_REDIRECT_URL` | with the issuer | — | `/oidc/callback` on the web app's origin, such as `https://lamsid.example.org/oidc/callback`; register the same URL at the provider |
| `OIDC_PROVIDER_NAME` | with the issuer | — | Name of the provider on the sign-in button |

The provider's client is confidential, with the authorization code flow. The provider is trusted
with accounts: an email it says is verified opens the Lamsid account with that email, so connect only
one that really verifies emails.

The web image reads one:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `API_HOST` | no | `api:3000` | `host:port` of the API, to which nginx forwards `/api/` |

#### TLS to PostgreSQL

In production, end `DATABASE_URL` with `?sslmode=verify-full`: the connection is encrypted, and the
API refuses a server whose certificate is not signed by a trusted CA or names another host.

```text
postgres://user:password@db.example.org:5432/lamsid?sslmode=verify-full&sslrootcert=/etc/lamsid/postgres-ca.crt
```

`sslrootcert` is the PEM file of a private CA, trusted on top of the system's roots; leave it out
when a public CA signed the certificate. Without `sslmode`, the default is `prefer`, which never
checks the certificate and falls back to an unencrypted connection when the server offers no TLS:
keep it for a local server. `PGSSLMODE` and `PGSSLROOTCERT` set the same parameters for a URL that
does not carry them.

### Usage

The stack starts with a `super_admin` for local use, `admin@lamsid.local` with the password
`lamsid-admin`, whose email counts as verified. Every email the stack sends lands in Mailpit, where
the code that verifies a new account can be read. `LAMSID_SUPER_ADMIN_EMAIL` and `LAMSID_SUPER_ADMIN_PASSWORD`, from your shell or
from a `.env` file next to [docker-compose.yaml](docker-compose.yaml), replace them.

```sh
docker compose up -d --build
```

| URL | What |
| --- | --- |
| <http://localhost:8200> | the web app |
| <http://localhost:8200/api/docs> | the API reference, rendered by Scalar from `/api/openapi.json` |
| <http://localhost:3200/healthz> | the API health probe, which answers `200` while the database is reachable |
| <http://localhost:8333> | the SeaweedFS S3 endpoint |
| <http://localhost:8025> | the Mailpit inbox, holding every email sent |

```sh
docker compose down
```

stops the stack; `docker compose down -v` also deletes the database and the stored objects.

To sign in through an OpenID Connect provider, add the Keycloak of
[keycloak/docker-compose.yaml](keycloak/docker-compose.yaml) to the stack:

```sh
docker compose -f docker-compose.yaml -f keycloak/docker-compose.yaml up -d --build
```

The sign-in page then offers "Continuer avec Keycloak". The users are those of
[keycloak/lamsid-realm.json](keycloak/lamsid-realm.json), such as `yasmine`, all with the password
`lamsid`; the Keycloak console is at <http://keycloak.localhost:8180>, for `admin` with the password
`lamsid-admin`.

### Deployment on Kubernetes

The Helm chart in [charts/lamsid/](charts/lamsid/) runs the API and the web app. It is published on
GHCR, as are the images of both, for amd64 and arm64. You provide the rest:

- PostgreSQL 18 or later, [with TLS](#tls-to-postgresql); `api.caCerts` takes its CA when it is
  private;
- an S3 store;
- an SMTP server.

Put the credentials in a Secret of the release's namespace, here `lamsid`, with the entries
`DATABASE_URL`, `SMTP_URL`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and
`LAMSID_SUPER_ADMIN_PASSWORD`, then write a `values.yaml`:

```yaml
api:
  database:
    existingSecret:
      name: lamsid
  s3:
    endpointUrl: https://s3.example.org
    existingSecret:
      name: lamsid
  mail:
    from: Lamsid <no-reply@example.org>
    existingSecret:
      name: lamsid
  superAdmin:
    email: admin@example.org
    existingSecret:
      name: lamsid
ingress:
  enabled: true
  hosts:
    - lamsid.example.org
  tls:
    - secretName: lamsid-tls
      hosts:
        - lamsid.example.org
```

```sh
helm upgrade --install lamsid oci://ghcr.io/leroyguillaume/charts/lamsid --version 0.2.0 --namespace lamsid --values values.yaml
```

The chart deploys the images of the application release it was made for, its `appVersion`.

The chart and the images are attested: [`gh`](https://cli.github.com) checks that this repository's
CI built them, and from which commit.

```sh
gh attestation verify oci://ghcr.io/leroyguillaume/charts/lamsid:0.2.0 --repo leroyguillaume/lamsid
```

```sh
gh attestation verify oci://ghcr.io/leroyguillaume/lamsid-api:0.1.1 --repo leroyguillaume/lamsid
```

```sh
gh attestation verify oci://ghcr.io/leroyguillaume/lamsid-web:0.1.1 --repo leroyguillaume/lamsid
```

Each [release](https://github.com/leroyguillaume/lamsid/releases) also carries, for each image, the
list of what it contains (`.cdx.json`, a CycloneDX SBOM) and its attestation (`.sigstore.json`),
which `gh attestation verify` reads with `--bundle` in place of GitHub's API.

Browsers must reach the web app over HTTPS: the API sets its cookies `Secure`, and browsers drop them
over plain HTTP, unless `api.insecureCookies` is `true`.

A Gateway API HTTPRoute can take the place of the Ingress. The [chart's README](charts/lamsid/README.md)
lists every value, the OpenID Connect provider's included.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0 — see [LICENSE](LICENSE).
