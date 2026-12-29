# Architecture

## Overview

Lamsid is a Progressive Web App backed by a JSON API, a PostgreSQL database, S3-compatible
object storage and an SMTP server; it can sign users in with an OpenID Connect provider. The browser loads the static web app from nginx, which also forwards `/api/` to
the API; the API is the only component that talks to the database. The whole stack runs from
[docker-compose.yaml](docker-compose.yaml), and the two images on Kubernetes from the Helm chart in
[charts/lamsid/](charts/lamsid/); the commands are in the [README](README.md#getting-started).

```mermaid
flowchart LR
    browser["Browser<br/>(phone)"]
    subgraph web["lamsid-web image"]
        nginx["nginx<br/>static files + reverse proxy"]
    end
    subgraph api["lamsid-api image"]
        server["lamsid-api<br/>axum"]
    end
    postgres[("PostgreSQL")]
    seaweedfs[("SeaweedFS<br/>S3")]
    smtp["SMTP server<br/>(Mailpit in the stack)"]
    oidc["OpenID Connect provider<br/>(optional)"]

    browser -->|"HTTP: /, /assets/, service worker"| nginx
    browser -->|"HTTP: /api/…"| nginx
    nginx -->|"HTTP: /… (prefix stripped)"| server
    server -->|"sqlx"| postgres
    server -->|"S3 over HTTP"| seaweedfs
    server -->|"SMTP: verification codes"| smtp
    browser -->|"HTTP: signs in"| oidc
    server -->|"HTTP: discovery, keys, code exchange"| oidc
```

## Components

### `lamsid-api`

The Rust HTTP server in [lamsid-api/](lamsid-api/), built on `axum`, with `aide` generating the
OpenAPI document from the router. It owns the database schema and applies its migrations
([lamsid-api/migrations/](lamsid-api/migrations/)), embedded in the binary, on start-up, before it
listens. It serves:

- `/v1/…`, the product API, described under [API](#api);
- `/openapi.json`, the generated OpenAPI document;
- `/docs`, the Scalar reference rendering it;
- `/healthz`, which answers `200` while the database answers a query and `503` otherwise.

The last two stay out of the OpenAPI document: they are pages and probes, not operations. The
configuration ([lamsid-api/src/config.rs](lamsid-api/src/config.rs)) is read once at start-up, from
flags or environment variables. On `SIGTERM` or `SIGINT` the server stops accepting connections,
lets in-flight requests finish, closes the database pool and exits.

Before it listens, the server also creates the audio bucket if it does not exist, and, when the
configuration names one, makes that account the `super_admin`: it creates it, or promotes it and
resets its password and marks its email verified, and whoever held the role before becomes an
`admin`. It tries the SMTP server too, and logs a warning when it does not answer: the stack starts
without it, and only sign-ups and new codes fail until it is back. The OpenID Connect provider, when
there is one, gets the same treatment.

### `lamsid-web`

The React and TypeScript client in [lamsid-web/](lamsid-web/), served as static files by nginx
([lamsid-web/nginx/](lamsid-web/nginx/)). Every string it shows comes from the French catalog,
[lamsid-web/src/i18n/fr.ts](lamsid-web/src/i18n/fr.ts), through `i18next`, and the web app
manifest takes its name and description from the same catalog. It is an installable Progressive
Web App: the manifest and a Workbox service worker are generated at build time
([lamsid-web/pwa.config.ts](lamsid-web/pwa.config.ts)), and the favicon and PNG icons are rendered
from [lamsid-web/public/logo.svg](lamsid-web/public/logo.svg) during the same build.

Inside [lamsid-web/src/](lamsid-web/src/):

- [api/](lamsid-web/src/api/) is the typed client: `openapi-fetch` over `schema.d.ts`, which is
  generated from `openapi.json`, the API's OpenAPI document as the web app last read it. Every
  request and response type comes from there.
- [session/](lamsid-web/src/session/) holds the signed-in user and the route guards: a signed-out
  visitor is sent to `/sign-in`, an account whose email is not verified to `/verify-email` and
  nowhere else, `/admin` opens from the `admin` role up, and `/admin/users` for
  the `super_admin` alone. The last user is kept in `localStorage`, so the app opens offline on
  that account.
- [learning/](lamsid-web/src/learning/) is the pure logic of the
  [learning rules](#learning-rules) as the device applies them: unlocking, shuffling, scoring, and
  the XP, streak and badges pending attempts earn.
- [offline/](lamsid-web/src/offline/) owns the IndexedDB database: downloaded packages and their
  audios, the queue of attempts, and the last API answers, which the pages fall back on offline.
- [data/](lamsid-web/src/data/) is what the pages read: the API first, then the downloaded
  package or the last answer when the network is out.
- [admin/](lamsid-web/src/admin/) is the authoring side's logic: the write operations of the
  contract, the forms' drafts and their checks against the contract's limits, the choice editor,
  the French wording of every problem `code`, and the microphone recorder (`MediaRecorder`). A
  recording is heard before it is sent; a picked file is sent as soon as it passes the checks, then
  plays from the element's player like any stored audio, so a file from the page never becomes the
  `src` of an `<audio>`, which code scanning reports as DOM text reinterpreted as HTML. The
  admin screens, in [pages/admin/](lamsid-web/src/pages/admin/), call the API directly and keep
  nothing on the device.
- [pages/](lamsid-web/src/pages/) and [components/](lamsid-web/src/components/) are the screens,
  laid out from [styles/tokens.css](lamsid-web/src/styles/tokens.css). The Nunito, Amiri and Amiri
  Quran fonts are bundled from `@fontsource` packages, so Arabic text renders with its harakat
  offline too.

### PostgreSQL

The store of the API's data, owned by `lamsid-api` through its migrations. The API reaches it through
`sqlx`, with TLS as the connection string asks. That TLS is the one of the S3, SMTP and OpenID
Connect clients, `rustls` over `aws-lc-rs` with the system's roots, so the binary carries a single
cryptographic library and a private CA is trusted in one place for all four.

### SeaweedFS

The S3-compatible object store of the stack, where audio files live: they are large, immutable
once recorded, and served as they are, which an object store does better than a database. Only the
API reads and writes it, through `object_store`
([lamsid-api/src/storage.rs](lamsid-api/src/storage.rs)): each audio is the object
`audios/{audioId}` of one bucket, stored with its content type. The API deletes an object once the
row naming it is gone — a replaced audio, a deleted element, lesson, section or course — and logs a
failure to delete rather than failing the request, since an orphan object breaks nothing. The
stack's SeaweedFS runs without credentials, so the API sends unsigned requests unless it is given
keys.

### SMTP server

Where the API hands the emails it sends, which are the verification codes of new accounts. The API
speaks SMTP through `lettre` ([lamsid-api/src/mail.rs](lamsid-api/src/mail.rs)) to the server
`SMTP_URL` names, with TLS verified against the system's roots unless the URL asks for plain text.
In the stack, Mailpit is that server: it delivers nothing and shows every email in its inbox. The
text of the emails, in French, lives in
[lamsid-api/src/mail/fr.rs](lamsid-api/src/mail/fr.rs).

### OpenID Connect provider

An optional external system that signs users in, beside the passwords. The API finds its endpoints
and its keys from the issuer the configuration names, through the `openidconnect` crate
([lamsid-api/src/oidc.rs](lamsid-api/src/oidc.rs)). The browser and the API reach it at that one
URL, which every ID token must name. [keycloak/](keycloak/) adds one to the stack.

## API

The routes live in [lamsid-api/src/api/](lamsid-api/src/api/), one module per resource, and the
OpenAPI document generated from them is the reference: every operation carries an `operationId`,
one of seven tags (authentication, user management, course authoring, catalogue, offline,
progress, gamification), and the least role it requires as `x-required-role`.

- **Versioned paths.** Every operation sits under `/v1`. Within a version only additive changes
  land; clients ignore fields they do not know.
- **Resources, not actions.** Content is addressed flat — `/v1/courses/{courseId}`,
  `/v1/sections/{sectionId}`, `/v1/lessons/{lessonId}`, `/v1/elements/{elementId}`,
  `/v1/questions/{questionId}` — and created under its parent (`POST
  /v1/lessons/{lessonId}/elements`). The order of children is a resource of its own
  (`PUT /v1/lessons/{lessonId}/element-order`), so a reorder is one idempotent request; the
  courses, which have no parent, have theirs at `PUT /v1/course-order`. The caller's own data
  hangs under `/v1/users/me`.
- **Whole documents for reading.** A course comes with its outline, a section with its lessons
  and its quiz, a lesson with its elements: a screen is one request. The size of these documents
  is bounded by what an admin writes, so they are not paginated; the lists of courses, users and
  enrollments are, with `page` and `perPage`.
- **A cookie session.** Signing up or in sets the `lamsid_session` cookie (`HttpOnly`,
  `SameSite=Lax`), which lasts 30 days from the last request that used it: a middleware resolves
  the cookie of every request, pushes the session's expiry 30 days ahead and sends the cookie again
  with a fresh `Max-Age`. It is `Secure`, like the state cookie of an OpenID Connect sign-in, unless
  `INSECURE_COOKIES` says the server is reached over plain HTTP: TLS ends in front of nginx, so the
  API cannot tell by itself, and a forgotten setting leaves the cookies protected. The token is 32
  bytes from the OS random generator, and the database stores only its SHA-256 digest; passwords are
  stored as Argon2id hashes, rehashed at sign-in when the cost parameters change. An unknown email
  takes as long to refuse as a wrong password. Roles are ordered: `admin` can do what `user` can,
  `super_admin` what `admin` can.
- **A verified email first.** Signing up emails a 6-digit code, valid 30 minutes for 5 attempts,
  and opens the session at once; until `PUT /v1/users/me/email-verification` receives that code,
  the account can read itself, ask for a new code (`POST
  /v1/users/me/email-verification-codes`, at most one a minute, which replaces the previous one)
  and sign out, and every other operation answers `403` `email_not_verified`. The database keeps
  the SHA-256 digest of the user id and the code, never the code. When the mail server refuses the
  code, the sign-up fails and creates nothing.
- **The same session from an OpenID Connect provider.** `POST /v1/oidc-sign-ins` returns the page to
  send the browser to, and `POST /v1/oidc-sessions` turns the code it comes back with into the
  session any password opens; [Data flow](#data-flow) has the steps. `GET /v1/sign-in-options` tells
  the client whether there is a provider, and its name.
- **One error shape.** Every failure is an RFC 9457 `application/problem+json` body whose `code`
  (`validation_failed`, `element_in_use`, …) is what clients branch on; a validation failure lists
  the offending fields by their path in the request.
- **Audio through the API.** An admin's file and a recording made in the browser reach the same
  route, `PUT /v1/elements/{elementId}/audio`, as a `multipart/form-data` part of at most
  10 MiB, stored and served with the type it was sent with. Each upload is a new audio with a new
  id, so `GET /v1/audios/{audioId}` is immutable and cached as such.
  nginx takes bodies above its 1 MiB default on that route alone, up to the API's limit on the
  request; the web app words any `413` as a file too large, with or without the API's problem body.

## State and persistence

PostgreSQL holds everything but the audio bytes, which belong in the S3 bucket under each audio's
`storage_key`.

```mermaid
erDiagram
    users ||--o{ sessions : "signs in with"
    users ||--o{ oidc_identities : "is known to a provider as"
    users ||--o| email_verification_codes : "verifies its email with"
    users ||--o{ enrollments : "enrolls in"
    users ||--o{ user_badges : "earns"
    courses ||--o{ sections : "holds, in order"
    sections ||--o{ lessons : "holds, in order"
    lessons ||--o{ elements : "holds, in order"
    elements ||--o| audios : "has"
    sections ||--o{ questions : "quiz, in order"
    questions ||--|{ choices : "offers"
    elements ||--o{ questions : "is the source of"
    elements ||--o{ choices : "is the audio of"
    courses ||--o{ enrollments : "has"
    users ||--o{ quiz_attempts : "makes"
    enrollments |o--o{ quiz_attempts : "records"
    sections |o--o{ quiz_attempts : "is attempted in"
    users ||--o{ daily_quiz_attempts : "makes"
```

- **A course** is `arabic`, with a `variant` (`literary` or `darija`), or `islam`, without one.
  It is a `draft` or `published`; users see published courses only. There is no review step.
  The courses have one order, drafts and kinds together, which admins set one category at a time
  and the catalogue follows; a new course comes last.
  Deleting a course deletes its content, its audios and its enrollments, progress included; the
  XP and the badges earned in it stay with their users.
- **A section** holds lessons then a quiz; **a lesson** is a page of **elements**, each of one
  kind: a `letter` (its four forms and one audio, `arabic` courses only), a `phrase` (Arabic,
  translation, optional transliteration, one audio), a `verse` (surah and verse numbers, Warsh
  text, translation, one audio, `islam` courses only) or a `text` (a French paragraph, never in a
  quiz).
- **A question** of a quiz names a source element (`letter`, `phrase` or `verse`) and a kind:
  `audio_to_text`, `text_to_audio`, `text_to_translation`, `audio_to_translation`,
  `translation_to_audio` or `translation_to_text`; the last two never ask about a `letter`. Its
  choices are written by hand, exactly one correct; a `text_to_audio` or `translation_to_audio`
  choice is the audio of an element of the same course, any other choice a text. A `text_to_audio`
  question on a letter shows its character, or its initial, medial or final form when it names one.
  A `list` question has no source: it shows a prompt, and its choices, all correct, are the answers
  the learner types in any order, each with the other wordings it takes. The client forgives case,
  accents, articles and small typos, and counts the question only when no answer is missing.
- **An enrollment** ties a user to a course; **a quiz attempt** belongs to its user, and to
  their enrollment in the course for as long as the course exists. **A daily quiz attempt** belongs
  to its user and names a category, not a course: its questions come from several.
- **`courses.content_version`** is the version of the offline package: triggers bump it on any
  change to the course's content, so a client holding a package with another version knows an
  update exists.

The migrations ([lamsid-api/migrations/](lamsid-api/migrations/)) encode the rules SQL can carry:

- tables below a course repeat its `course_id`, and those whose rules depend on a kind repeat it,
  so that composite foreign keys enforce "an element of the same course" and "a `letter` only in
  an `arabic` course" — the kinds follow a change upstream through `ON UPDATE CASCADE`, which
  makes a course's kind change fail while it holds an element the new kind forbids;
- each element kind fills its own columns and leaves the others null, checked per kind;
- a question has at least two choices and exactly one correct, or all of them for a `list`,
  checked at commit by a deferred constraint trigger, since a question and its choices are written
  together;
- positions are unique per parent, and among all courses, deferred so that a reorder rewrites them
  in one transaction;
- there is one `super_admin`, and emails are stored lower-cased, unique;
- an identity, the issuer and subject of a provider's user, belongs to one user, who has at most one
  per issuer; an account created from one has no password;
- a user has at most one verification code, and its `email_verified_at` stays null until the email
  is verified;
- an enrollment's `completed_at`, once set, never changes;
- an attempt's `passed` is computed from its score, and the 50 XP of a first pass can be awarded
  once per user and section, the 10 XP of a daily quiz once per user, category and `local_date`;
- an attempt outlives its section and its course: their deletion clears its `section_id` and its
  `course_id`, and keeps the attempt and its XP.

## Learning rules

- **Passing.** An attempt passes at 80 % of the quiz's questions; attempts are unlimited, and the
  client shuffles questions and choices for each. A section is passed from its first passing
  attempt.
- **The client scores.** The quiz, correct answers included, is part of what the client
  downloads, and the server records the score it is sent. Nothing is at stake that would make
  cheating worth preventing, and scoring on the device is what lets a quiz run offline.
- **Unlocking.** A section is unlocked when it is the first of its course, when the previous one
  is passed, or when any later one is passed. Nothing ever locks again. Reading a lesson is not
  tracked: only quizzes move a user forward. Courses have no prerequisites.
- **Completion.** A course is completed when all its sections are passed; `completed_at` is set
  then, to the moment the last of them was first passed, and kept, even if sections are added
  afterwards.
- **Daily quiz.** Each category of the catalogue (literary Arabic, darija, Islam) has one, open once
  the learner has passed a section in it. It asks up to 35 questions drawn at random from the quizzes
  of every section passed in the category, and each launch draws anew. The API draws, so that the
  client does not fetch every course; offline, the client draws from the downloaded ones. It passes
  no section and completes no course.
- **XP.** The first pass of a section earns 50 XP, every later pass of it 10, and the first pass of
  a category's daily quiz on a given day 10. The XP is stored on
  the attempt that earned it, so it survives the deletion of the section or of the whole course,
  whose attempts only lose their `section_id` and `course_id`.
- **Streak.** The number of consecutive days, as the device's calendar counts them
  (`local_date`), with at least one finished attempt, at a section's quiz or a daily one. The server reports the latest run and its
  last day; whether it is still alive depends on the client's today.
- **Badges.** A fixed list in the code, awarded once and kept: first section passed, first
  course completed, ten sections passed, a 7-day streak, a 30-day streak. Each batch of attempts
  checks them all: sections passed count the first passes, deleted sections and courses included,
  and the streak badges look at the longest run of days ever, so attempts sent late still count.
  There is no leaderboard and no lives.
- **Offline.** "Download this course" fetches the course's package and every audio it lists.
  Attempts made offline are queued with an id the client generates, and sent in batches of at
  most 100 when the network returns; an id already recorded is not recorded again, so a batch can
  be resent after a lost response. An attempt enrolls its user in the course if they were not.
  The admin side works online only.

## Data flow

A page load: nginx serves `index.html` and the content-hashed assets; the service worker then
precaches the app shell, so a later visit opens with no network. Every navigation the app handles
is answered with the cached `index.html`, except `/api/…` and `/healthz`, which always go to the
network, and the service worker caches no runtime request.

An API call from the browser goes to `/api/…` on the page's own origin; nginx strips the prefix and
forwards it to `lamsid-api`.

A sign-in with the OpenID Connect provider:

```mermaid
sequenceDiagram
    participant app as lamsid-web
    participant api as lamsid-api
    participant idp as OpenID Connect provider

    app->>api: POST /v1/oidc-sign-ins
    api->>idp: discovery
    Note over api: stores the nonce, the PKCE verifier<br/>and the digest of the state, for 10 minutes
    api-->>app: authorization URL, state cookie
    app->>idp: the browser leaves for the authorization URL
    idp-->>app: back to /oidc/callback, with a code and the state
    app->>api: POST /v1/oidc-sessions, code and state
    Note over api: state matches the cookie,<br/>its row is deleted
    api->>idp: discovery and keys, then code, PKCE verifier and client secret
    idp-->>api: ID token
    Note over api: validates the ID token,<br/>finds or creates the user
    api-->>app: session cookie
```

The state cookie ties the sign-in to the browser that started it, and the row serves once. The ID
token is checked for its signature, with asymmetric algorithms only, its issuer, audience,
authorized party, expiry, issue time and nonce. The page the user was headed to waits in
`sessionStorage` and is followed only if it is a path of the app; no redirect target ever travels
through the provider or the API. The callback is a page of the web app, so that every failure ends on
the sign-in page with its message. Its query holds the code, so nginx keeps it out of its access log
and has browsers send no `Referer`.

A quiz: the client draws a new order of questions and choices, scores the answers, and writes the
attempt, with an id it generates, to its IndexedDB queue before sending anything. The end screen
computes the XP, the badges and the unlocked sections from the queue and the last known progress,
since the API answers a batch with each attempt's outcome only. The queue is sent whenever the app
starts, the network returns or an attempt is added; an attempt leaves it once the API reports it
`recorded`, or `section_not_found` when its section or its whole course was deleted, and a batch
the API rejects as invalid is dropped, so that it cannot block the ones behind it. Until then,
every progress the app shows counts the queued attempts.

Downloading a course stores its package and the audios it lists, fetching only those not already
stored and deleting those it no longer lists. A course whose `packageVersion` differs from the
stored package's `version` shows that an update is available; lessons and quizzes read the stored
package whenever the API cannot be reached, and audios play from it. Whenever the app starts or
the network returns, it compares the downloaded courses with those the API lists, and removes from
the device, audios and last answers included, every course the list no longer holds: deleted, or,
for a user, back to draft.

## Design decisions

- **One origin for the web app and the API.** nginx serves both, so the browser makes no
  cross-origin request and the API needs no CORS policy. The `/api` prefix is what the service
  worker and nginx route on; the API itself serves its routes without it. The Vite dev server
  reproduces the same proxy.
- **Migrations run inside the API, at start-up.** The schema and the code that reads it ship in
  one binary, so they cannot drift apart; the cost is that every start checks the migration table.
- **The health check goes through the binary.** The API image is distroless, with no shell and no
  HTTP client: `lamsid-api healthcheck` probes `/healthz` on the local port, and the image's
  `HEALTHCHECK` runs it.
- **A statically linked API.** The binary is built against musl, so the runtime image is
  `distroless/static`: no libc and no package to patch.
- **French only, through i18n.** The interface has one language, yet no string is written in a
  component: the catalog's shape types every key (`i18next.d.ts`), so a second language is a second
  catalog of the same shape. The emails are written by the API, which has no catalog of its own:
  their words sit together in one French module, the counterpart of the web app's catalog.
- **A code to type, not a link to follow.** A link in an email opens in the phone's browser, not
  in the installed app, which would stay signed in and unverified; a code is typed where the user
  already is, and the subject carries it, so the notification alone shows it. Six digits are
  guessable only by luck: five attempts per code, and one new code a minute.
- **An identity joins an account only through an email verified on both sides.** An email the provider
  did not verify may be anybody's, and an account whose email is not verified here may have been
  opened by somebody else, whose password would then open the owner's account. Anything short of both
  is refused as `email_taken`. Once tied, the identity is found by its issuer and subject, so an email
  changed at the provider changes nothing here.
- **The provider authenticates, and nothing else.** Its tokens are dropped once the ID token is read,
  and the session is Lamsid's own: the browser holds no token, and the rest of the API does not know
  how a session was opened. Roles stay in Lamsid, since every provider shapes its claims its own way
  and the `super_admin` promotes users from the app. In return, an account disabled at the provider
  keeps its Lamsid session until it expires.
- **The provider is trusted with accounts.** One that marks as verified an email its user does not own
  gives them the Lamsid account with that email, an admin's included.
- **A provider that does not verify emails still works.** Its new users verify theirs with the code
  every sign-up gets.
- **The provider's metadata is read at each sign-in.** Sign-ins are rare, since a session slides for
  30 days, and a cache would outlive a rotated key.
- **Keycloak answers at `keycloak.localhost`.** Browsers resolve `*.localhost` to the machine itself,
  and a network alias gives the API container the same name, on the same port: one issuer URL for
  both, with no entry in `/etc/hosts`.
- **The mailer is an SMTP client, configured by a URL.** Any provider speaks SMTP, so none is
  wired in, and the stack swaps it for Mailpit. The integration tests use `lettre`'s in-memory
  transport, from which they read the codes sent.
- **The Helm chart deploys the two images, and no store.** The database and the audio files outlive any
  release of the app, and a cluster has its own way to run and back them up, so the chart takes a
  connection to each. Every credential can come from a Secret the chart did not create.
- **On Kubernetes, only readiness follows the database.** `/healthz` fails with it, which takes the
  API's pods out of their Service; the liveness probe asks for `/docs`, since restarting the pods would
  not bring the database back.
- **The logo is the source of every icon.** The SVG is the logo's only file; the favicon and the
  PNG icons, maskable and Apple touch icons included, are rendered from it at build time, so no
  raster is committed and none can drift from it.
- **The audio store is a trait object.** Handlers reach the bucket through `object_store`'s
  `ObjectStore` trait, so the integration tests swap S3 for its in-memory store and need only
  PostgreSQL; the price is that the S3 client itself runs only against a real store.
- **Offline data lives in IndexedDB, not in the service worker.** The app reads a downloaded
  package itself, so it knows what is on the device, how large it is and whether it is outdated,
  and the service worker keeps routing nothing but the app shell. Signing out clears the database;
  it needs the network, since the session cookie would otherwise outlive the local sign-out.
- **The web app's API types are generated, never written.** A contract change reaches the client
  through a regenerated `schema.d.ts`, and the type checker then points at every place it breaks.
  The generator needs the TypeScript 5 compiler API, which the native TypeScript compiler of the
  app does not provide, so it lives in a package of its own,
  [lamsid-web/tools/openapi/](lamsid-web/tools/openapi/).
- **Locking is a client concern.** The API serves every section, and the package holds the whole
  course; the client hides what the [unlocking rule](#learning-rules) keeps closed.
- **Admins and users read the same resources.** A course, a section or a lesson has one
  representation, correct answers included, since the client needs them to score; the role only
  decides which courses are visible. Authoring adds write operations, never a second model.

## Invariants and constraints

- Content and progress rules hold in the schema itself, as
  [State and persistence](#state-and-persistence) lists, whatever code writes to it.
- The server never computes a quiz score: it trusts the client's.
- Only `lamsid-api` connects to PostgreSQL, and only its migrations change the schema.
- No string shown to a user is written outside [lamsid-web/src/i18n/](lamsid-web/src/i18n/), but
  the emails, in [lamsid-api/src/mail/fr.rs](lamsid-api/src/mail/fr.rs).
- An ID token never leaves [lamsid-api/src/oidc.rs](lamsid-api/src/oidc.rs), and neither the client
  secret nor a code is ever logged.
- Until its email is verified, an account reaches nothing but itself, its verification and
  signing out.
- The service worker never answers `/api/…` or `/healthz`.
- An attempt is in the client's queue before it is sent, and leaves it only once the API has
  answered for it.
- Both images run as the non-root user 65532.

## Limitations

- The interface exists in French only.
- There is no password reset, and an account's email never changes.
- There is one OpenID Connect provider at most. It must put the email in the ID token: the UserInfo
  endpoint is not read. Signing out of Lamsid leaves the provider's session open.
