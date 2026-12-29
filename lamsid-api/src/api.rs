//! The HTTP surface: the product API under `/v1`, its `OpenAPI` document and
//! reference, and the health probe.

pub mod auth;
pub mod content;
pub mod courses;
pub mod daily_quizzes;
pub mod elements;
pub mod email_verification;
pub mod error;
pub mod extract;
pub mod gamification;
pub mod lessons;
pub mod oidc;
pub mod package;
pub mod pagination;
pub mod progress;
pub mod questions;
pub mod respond;
pub mod sections;
pub mod session;
pub mod users;

use std::sync::Arc;

use aide::{
    axum::ApiRouter,
    openapi::{ApiKeyLocation, Info, OpenApi, SecurityScheme, Tag},
    transform::TransformOpenApi,
};
use axum::{
    Extension, Json, Router,
    extract::{MatchedPath, Request, State},
    http::StatusCode,
    middleware,
    response::{Html, IntoResponse},
    routing::get,
};
use session::Cookies;
use sqlx::PgPool;
use tower_http::trace::TraceLayer;
use tracing::Span;

use crate::{mail::Mailer, oidc::OidcProvider, storage::AudioStore};

/// Shared state handed to every handler.
#[derive(Clone)]
pub struct AppState {
    pool: PgPool,
    audio: AudioStore,
    mailer: Mailer,
    oidc: Option<OidcProvider>,
    cookies: Cookies,
}

impl AppState {
    #[must_use]
    pub fn new(pool: PgPool, audio: AudioStore, mailer: Mailer) -> Self {
        Self {
            pool,
            audio,
            mailer,
            oidc: None,
            cookies: Cookies::SECURE,
        }
    }

    /// Lets users sign in with `provider`, beside their password.
    #[must_use]
    pub fn with_oidc(mut self, provider: OidcProvider) -> Self {
        self.oidc = Some(provider);
        self
    }

    /// Sets the cookies without `Secure`, for a server reached over plain
    /// HTTP.
    #[must_use]
    pub fn with_insecure_cookies(mut self) -> Self {
        self.cookies = Cookies::INSECURE;
        self
    }
}

pub const TAG_AUTHENTICATION: &str = "Authentication";
pub const TAG_USERS: &str = "User management";
pub const TAG_AUTHORING: &str = "Course authoring";
pub const TAG_CATALOGUE: &str = "Catalogue";
pub const TAG_OFFLINE: &str = "Offline";
pub const TAG_PROGRESS: &str = "Progress";
pub const TAG_GAMIFICATION: &str = "Gamification";

const TAGS: [(&str, &str); 7] = [
    (
        TAG_AUTHENTICATION,
        "Sign up, verify the email, sign in and out, with a password or with the \
         OpenID Connect provider when the server is configured with one. The session is the `lamsid_session` \
         cookie: `HttpOnly`, `SameSite=Lax`, `Secure` unless the server is configured for plain \
         HTTP, valid 30 days from the last request that used it. \
         Until its email is verified, an account can only read itself, verify its email and \
         sign out: every other operation answers `403` `email_not_verified`.",
    ),
    (
        TAG_USERS,
        "The `super_admin` lists the users and promotes them to `admin` or back.",
    ),
    (
        TAG_AUTHORING,
        "Admins write the courses: sections, lessons, elements, their audio, and the quizzes. \
         Every admin edits every course.",
    ),
    (
        TAG_CATALOGUE,
        "Courses and their content, as users read them: users see `published` courses only, \
         admins see every course.",
    ),
    (
        TAG_OFFLINE,
        "A course as one versioned document, to download with its audio and use offline.",
    ),
    (
        TAG_PROGRESS,
        "Enrollments, quiz attempts, daily quizzes, passed and unlocked sections.",
    ),
    (TAG_GAMIFICATION, "XP, streak and badges."),
];

/// Builds the HTTP application: the product API under `/v1`, the `OpenAPI`
/// document at `/openapi.json`, the Scalar reference at `/docs` and the
/// `/healthz` probe.
pub fn app(state: AppState) -> Router {
    aide::generate::on_error(|error| tracing::warn!(%error, "OpenAPI generation error"));
    aide::generate::extract_schemas(true);

    let mut api = OpenApi {
        info: Info {
            title: "Lamsid API".to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
            description: Some(
                "Courses to learn Arabic and Islam. Every error is an RFC 9457 \
                 `application/problem+json` body whose `code` says what went wrong. Lists are \
                 paginated with `page` and `perPage`. Clients must ignore unknown fields."
                    .to_owned(),
            ),
            ..Info::default()
        },
        ..OpenApi::default()
    };

    ApiRouter::new()
        .merge(auth::routes())
        .merge(oidc::routes())
        .merge(email_verification::routes())
        .merge(users::routes())
        .merge(courses::routes())
        .merge(sections::routes())
        .merge(lessons::routes())
        .merge(elements::routes())
        .merge(questions::routes())
        .merge(package::routes())
        .merge(progress::routes())
        .merge(daily_quizzes::routes())
        .merge(gamification::routes())
        .finish_api_with(&mut api, document)
        .route("/openapi.json", get(openapi))
        .route("/docs", get(docs))
        .route("/healthz", get(healthz))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            session::resolve,
        ))
        .with_state(state)
        .layer(Extension(Arc::new(api)))
        .layer(TraceLayer::new_for_http().make_span_with(request_span))
}

fn document(api: TransformOpenApi<'_>) -> TransformOpenApi<'_> {
    TAGS.iter()
        .fold(api, |api, (name, description)| {
            api.tag(Tag {
                name: (*name).to_owned(),
                description: Some((*description).to_owned()),
                ..Tag::default()
            })
        })
        .security_scheme(
            extract::SESSION_SCHEME,
            SecurityScheme::ApiKey {
                location: ApiKeyLocation::Cookie,
                name: extract::SESSION_COOKIE.to_owned(),
                description: Some(
                    "Set by `createUser`, `createSession` and `createOidcSession`, cleared by \
                     `deleteCurrentSession`."
                        .to_owned(),
                ),
                extensions: [].into_iter().collect(),
            },
        )
}

/// Names a request by its route, never by its URI, whose query may carry
/// values that do not belong in the logs.
fn request_span(request: &Request) -> Span {
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(MatchedPath::as_str);
    tracing::debug_span!(
        "request",
        method = %request.method(),
        route,
        version = ?request.version(),
    )
}

async fn openapi(Extension(api): Extension<Arc<OpenApi>>) -> impl IntoResponse {
    Json(api)
}

async fn docs() -> Html<&'static str> {
    Html(include_str!("api/docs.html"))
}

async fn healthz(State(state): State<AppState>) -> (StatusCode, &'static str) {
    match sqlx::query("SELECT 1").execute(&state.pool).await {
        Ok(_) => (StatusCode::OK, "ok"),
        Err(error) => {
            tracing::warn!(%error, "database unreachable");
            (StatusCode::SERVICE_UNAVAILABLE, "database unreachable")
        }
    }
}
