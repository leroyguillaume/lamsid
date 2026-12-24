# Contributing

Bug reports and feature requests go to the
[issue tracker](https://github.com/leroyguillaume/lamsid/issues); a vulnerability is reported
privately, as [SECURITY.md](SECURITY.md) describes. Pull requests are welcome: install the hooks,
keep `pre-commit` and the tests green, and update the docs in the same pull request as the code.

## Development setup

The repository holds two projects, the Rust API in [lamsid-api/](lamsid-api/) and the React web
app in [lamsid-web/](lamsid-web/), and the Helm chart that deploys them, in
[charts/lamsid/](charts/lamsid/). See [README.md](README.md#getting-started) for running the whole
stack with Docker.

[mise](https://mise.jdx.dev) installs every tool at the version pinned in [mise.toml](mise.toml):
the Rust toolchain, Node.js, [Task](https://taskfile.dev), pre-commit,
[pollen](https://github.com/groupbees/pollen), and the binaries the hooks and the tests call.
Install mise from its [getting-started page](https://mise.jdx.dev/getting-started.html) and
activate it in your shell. You also need Git, and Docker with Compose v2 for PostgreSQL.

From a fresh clone:

```sh
mise trust
```

```sh
mise install
```

```sh
task setup
```

`task setup` deploys the agent skills that [pollen.yaml](pollen.yaml) declares into
`.claude/skills/` and `.agents/skills/`, installs the web dependencies and the git hooks. With mise
activated, entering the repository runs it again, so a pull that changes the lockfile, the hooks or
the skills needs no manual step. A skill is added to `pollen.yaml`, never written into the deployed
directories. `task --list` shows every task.

The setup works when the hooks pass on the whole repository:

```sh
task lint
```

Then start PostgreSQL, SeaweedFS and Mailpit:

```sh
docker compose up -d postgres seaweedfs mailpit
```

Run the API:

```sh
cargo run -p lamsid-api -- serve
```

Then, in a second terminal, run the web app as [its README](lamsid-web/README.md#usage)
describes.

[.cargo/config.toml](.cargo/config.toml) gives `cargo run` and `cargo test` the database URL, the
S3 endpoint, the SMTP server, a `super_admin` account and the listen address of this local stack; a
variable set in your environment takes precedence. The verification codes of the accounts you sign
up land in Mailpit, at <http://localhost:8025>.

The `postgres_data` volume is tied to the PostgreSQL major version: after a major bump, recreate it
with `docker compose down -v`.

## Running the tests

The API tests need the Compose PostgreSQL running (`docker compose up -d postgres`): each
integration test gets a fresh database, with the migrations applied, through `#[sqlx::test]`, an
in-memory audio store in place of S3, an in-memory mailer in place of SMTP, and an OpenID Connect
provider of its own on a local port.

```sh
task test
```

`task test:api`, `task test:postgres-tls`, `task test:web`, `task test:chart` and `task test:e2e` run one suite each, and pass
what follows `--` to the test runner:

```sh
task test:api -- --test api serves_the_openapi_document
```

```sh
task test:web -- quiz
```

```sh
task test:e2e -- offline
```

`task test:e2e` needs Docker: it builds the images, starts them as a Compose project of the
checkout's own, `lamsid-e2e-<hash of its path>`, with no published port but those of the web app,
Mailpit, where the tests read the verification codes, and Keycloak, where they sign in, and storage
that goes with the containers, and removes it once the tests end. All three are free ports, which
the script prints (`LAMSID_E2E_PORT`, `LAMSID_E2E_MAILPIT_PORT` and `LAMSID_KEYCLOAK_PORT` fix
them), so a run goes beside the development stack and beside runs from other worktrees.
`LAMSID_E2E_API_IMAGE` and `LAMSID_E2E_WEB_IMAGE`, set together, name images already built to test
instead.
[lamsid-web/e2e/docker-compose.yaml](lamsid-web/e2e/docker-compose.yaml) holds those differences,
and [lamsid-web/scripts/e2e.sh](lamsid-web/scripts/e2e.sh) draws a new super admin password for each
run. A failed test keeps its trace in `lamsid-web/test-results/`: `npx playwright show-trace` opens
it.

- **API integration tests** in [lamsid-api/tests/](lamsid-api/tests/) drive the HTTP router
  against PostgreSQL: [api.rs](lamsid-api/tests/api.rs) by resource, as a user, an admin or the
  super admin, and [schema.rs](lamsid-api/tests/schema.rs) the rules the schema enforces on its
  own.
- **Database TLS tests** in [postgres_tls.rs](lamsid-api/tests/postgres_tls.rs) connect to a
  PostgreSQL that refuses unencrypted connections, with its right CA, another one and a wrong host
  name. `cargo test` alone ignores them: `task test:postgres-tls` needs Docker, and starts that
  server beside the Compose one, with certificates made for the run, then removes it.
- **Web tests** (Vitest and Testing Library) live in
  [lamsid-web/src/\_\_tests\_\_/](lamsid-web/src/__tests__/) and run in jsdom;
  [lamsid-web/pwa.test.ts](lamsid-web/pwa.test.ts) checks the web app manifest, the icons rendered
  from the logo and the service worker's routing rules.
- **Chart tests** ([helm-unittest](https://github.com/helm-unittest/helm-unittest)) in
  [charts/lamsid/tests/](charts/lamsid/tests/) check the manifests the chart renders; they need no
  cluster.
- **End-to-end tests** (Playwright) in [lamsid-web/e2e/](lamsid-web/e2e/) drive Chromium, sized as a
  phone, through the whole stack built from the sources: a sign-up verified with the code emailed to
  it, the authoring of a course by the super admin, a learner's quizzes, unlocks, XP, streak and
  badges, a quiz taken offline and synced, a course going back to draft, a course deleted, the
  promotion of an admin, and sign-ins through [Keycloak](keycloak/): first access, return, joined
  account, refusals.
  `rules.spec.ts` checks the domain rules no journey walks through against the same API.

A new behaviour comes with tests, and a fix with a test that fails without it.

### Coverage

```sh
task coverage
```

It needs the same PostgreSQL as `task test`, and leaves the end-to-end tests out: they exercise the
images, where nothing counts lines. `task coverage:api` and `task coverage:web` measure one
side each, and `task coverage:summary` prints the figures of the last run again. The HTML reports
land in `target/llvm-cov/html/` and `lamsid-web/coverage/`.

### API types in the web app

The web app's request and response types,
[lamsid-web/src/api/schema.d.ts](lamsid-web/src/api/schema.d.ts), are generated from
[lamsid-web/src/api/openapi.json](lamsid-web/src/api/openapi.json), the API's OpenAPI document,
and never edited by hand. After a change to the API contract, with that API running locally:

```sh
task api:types
```

It fetches the document from `http://localhost:3200/openapi.json` (`OPENAPI_URL` to read another),
then regenerates the types; `task api:types -- --offline` only regenerates them from the committed
document. The generator, with the TypeScript 5 it needs, is installed in
[lamsid-web/tools/openapi/](lamsid-web/tools/openapi/) on its first run. Commit both files.

The web tests answer through [MSW](https://mswjs.io/), with an in-memory API typed from the same
schema: [lamsid-web/src/test/fakeApi.ts](lamsid-web/src/test/fakeApi.ts) for the learner's routes,
[lamsid-web/src/test/fakeAuthoring.ts](lamsid-web/src/test/fakeAuthoring.ts) for the admin's. A
contract change that breaks them fails `tsc`. The tests run with Node's `Blob`, `File`,
`FormData` and `Request` in place of jsdom's
([lamsid-web/vitest.node-globals.ts](lamsid-web/vitest.node-globals.ts)), so that an uploaded
audio reaches the fake API whole; [lamsid-web/src/test/media.ts](lamsid-web/src/test/media.ts)
stands in for the microphone and `MediaRecorder`, which jsdom lacks.

## Pre-commit hooks

The hooks in [.pre-commit-config.yaml](.pre-commit-config.yaml) must pass before a commit is pushed.

```sh
task lint
```

```sh
pre-commit run cargo-clippy --all-files
```

Most hooks either fix the file, to be staged again, or name what to fix. These need more:

| Hook | When it fails |
| --- | --- |
| `renovate-config-validator` | it names the faulty key of [renovate.json](renovate.json); `npx --package renovate -- renovate-config-validator --migrate` rewrites a renamed option |
| `biome-check`, `tsc` | they run the versions installed in the web app: run `task setup` if they are missing. Biome fixes what it can |
| `sqlfluff-lint` | it reports without fixing, rule by rule, against [.sqlfluff](.sqlfluff): reformat the migration as it says |
| `trivy-dockerfile-api`, `trivy-dockerfile-web` | fix the Dockerfile: a finding is never ignored |
| `helm-docs` | it rewrites the chart's README from [values.yaml](charts/lamsid/values.yaml) and `README.md.gotmpl`: stage the result |
| `helm-lint`, `trivy-chart` | they render the chart with [values-lint.yaml](charts/lamsid/values-lint.yaml): a value the chart comes to require goes there too, since Trivy skips a chart that does not render |
| `no-co-authors` | it checks the commit message, so `task lint` does not run it: remove the co-author or "generated with" line |

`--no-verify` and `SKIP=` are not the fix: a red hook is a real finding. If a rule is wrong for this
repository, change its configuration in the same pull request and say why. CI runs the same hooks.

## Continuous integration

| Workflow | Purpose | Reproduce locally |
| --- | --- | --- |
| [quality](.github/workflows/quality.yaml) | the hooks and the tests, end-to-end included; a failed end-to-end run uploads the Playwright report and traces | `task lint`, then `task test` |
| [coverage](.github/workflows/coverage.yaml) | reports test coverage | `task coverage` |
| [build](.github/workflows/build.yaml) | builds and scans both images on amd64 and arm64, on pull requests that touch their inputs; pushes nothing, and has no token that could | `docker build --file lamsid-api/Dockerfile --tag lamsid-api .`, then `trivy image lamsid-api`; `docker build --tag lamsid-web lamsid-web`, then `trivy image lamsid-web` |
| [security](.github/workflows/security.yaml) | scans the lockfiles and the tree for vulnerabilities and secrets, daily as well, with the images of the latest release, so a new CVE fails it with no change of yours | `trivy fs --scanners vuln,secret .` |
| [release](.github/workflows/release.yaml) | publishes the images and the release page, from a `vX.Y.Z` tag | — |
| [chart](.github/workflows/chart.yaml) | publishes the Helm chart, from a `chart-X.Y.Z` tag | — |
| [scorecard](.github/workflows/scorecard.yaml) | publishes the OpenSSF Scorecard results, never on a pull request | — |
| [renovate](.github/workflows/renovate.yaml) | opens the dependency update pull requests | `npx --package renovate -- renovate --platform=local --dry-run=lookup` |

Merging requires every job of `quality` and the `filesystem` job of `security`; `build` and
`coverage` are informational. CodeQL runs from the repository's default setup, with no workflow file
and no local equivalent, and is not required. The `renovate` workflow needs the `RENOVATE_TOKEN`
secret: a pull request opened with `GITHUB_TOKEN` would trigger no CI.

A version that no manager of [renovate.json](renovate.json) knows about takes a
`# renovate: datasource=<datasource> depName=<name>` comment on the line above it, as in the
[web Dockerfile](lamsid-web/Dockerfile); check that a dry run lists it under
`packageFiles with updates`.

The runner of a job matrix is a `runner: ubuntu-<version>` key in a workflow, which the `github-actions`
manager does not read: a dedicated manager of [renovate.json](renovate.json) follows it and groups it
with the `runs-on` updates, so write it as a literal `runner:` value, never composed.

The `overrides` of the [web package](lamsid-web/package.json) lift a transitive dependency out of a
vulnerable range its parent still requires: `workbox-build`, which builds the service worker, asks
for `glob` 11, whose versions and their `minimatch` carry known advisories. Drop an override once
the parent's own range reaches a fixed version.

Only runs on `main` save the build caches. The end-to-end job saves none: it builds its images from
the layers `build` cached.

[.bestpractices.json](.bestpractices.json) proposes the answers of the
[OpenSSF Best Practices](https://www.bestpractices.dev/en/criteria/0) form: a change that makes one
of them false updates it in the same pull request.

## Submitting a change

- Commit subjects are short, imperative and lowercase, with an optional `area:` prefix (`api:`,
  `web:`, `chart:`, `ci:`, `docker:`); follow `git log --oneline`.
- A pull request is green on CI, updates the documentation it affects, and carries one of the
  labels listed in [.github/release.yaml](.github/release.yaml) so it lands in the right section of
  the release notes.

## Releasing

[scripts/release.sh](scripts/release.sh) is the only supported way to cut a release, for a maintainer
who can push to `main`. The application and the chart have versions of their own. It takes a version,
or `--major`, `--minor` or `--patch`, and `--dry-run` reports without changing anything.

```sh
task release -- app --minor
```

bumps the API and the web app, commits, tags `vX.Y.Z` and asks before pushing. Nothing is published
until the push: the `release` workflow then builds and scans the images, publishes them on GHCR and
creates the release page, its notes drawn from the labels of the pull requests. An image that fails
its scan holds both back.

```sh
task release -- chart --patch
```

does the same for the chart, tagged `chart-X.Y.Z`, which deploys the latest stable application release
unless `--app-version` names another. The `chart` workflow publishes it, once the images of that
release are on GHCR.

A prerelease is cut with its full version, such as `app 1.0.0-rc1`: it publishes the images with no
release page. A failed run is started again from its page, with no new tag.
