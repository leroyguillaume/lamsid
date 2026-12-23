//! Signing in with the `OpenID` Connect provider: the browser goes to it and
//! comes back to the web app with a code, which opens a session like any
//! other here.

use aide::axum::{
    ApiRouter,
    routing::{get_with, post_with},
};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, HeaderValue},
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use uuid::Uuid;
use validator::Validate;

use super::{
    AppState, TAG_AUTHENTICATION,
    auth::SessionResponse,
    email_verification::send_new_code,
    error::{AppError, ProblemCode, violated_constraint},
    extract::ValidJson,
    respond::{Created, OperationDocs, WithCookie},
    session::{cookie_value, open_session, session_cookie},
    users::load_user,
};
use crate::{
    accounts::{normalize_email, token_digest},
    mail::{Mailer, is_deliverable},
    oidc::{ExchangeError, Identity, OidcProvider},
};

/// Ties a sign-in to the browser that started it, so that nobody can have
/// someone else's browser finish theirs.
const STATE_COOKIE: &str = "lamsid_oidc_state";
const SIGN_IN_VALID_MINUTES: i32 = 10;
const MAX_EMAIL_LENGTH: usize = 254;

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SignInOptionsResponse {
    /// The `OpenID` Connect provider; null when there is none.
    pub oidc: Option<OidcOptionResponse>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct OidcOptionResponse {
    /// What to call the provider on a sign-in button.
    pub provider_name: String,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct OidcSignInResponse {
    /// Where to send the browser.
    pub authorization_url: String,
}

#[derive(Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CreateOidcSessionRequest {
    /// The `code` parameter the provider added to the redirect URL.
    #[validate(length(min = 1, max = 4096))]
    pub code: String,
    /// The `state` parameter the provider added to the redirect URL.
    #[validate(length(min = 1, max = 256))]
    pub state: String,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/sign-in-options",
            get_with(get_sign_in_options, |op| {
                op.id("getSignInOptions")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Get the ways to sign in")
                    .description("What the server offers beside an email and a password.")
            }),
        )
        .api_route(
            "/v1/oidc-sign-ins",
            post_with(create_oidc_sign_in, |op| {
                op.id("createOidcSignIn")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Start a sign-in with the OpenID Connect provider")
                    .description(
                        "Returns the provider's page to send the browser to, valid 10 minutes, \
                         and sets the `lamsid_oidc_state` cookie, which `createOidcSession` \
                         needs. The provider sends the browser back to `/oidc/callback` on the \
                         web app.",
                    )
                    .problem(404, "The server has no provider (`not_found`).")
                    .problem(
                        502,
                        "The provider does not answer (`oidc_provider_failed`).",
                    )
            }),
        )
        .api_route(
            "/v1/oidc-sessions",
            post_with(create_oidc_session, |op| {
                op.id("createOidcSession")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Sign in with the OpenID Connect provider")
                    .description(
                        "Opens a session from what the provider answered: the response sets the \
                         session cookie. The first time, it creates a `user` account, or joins \
                         the one with the same email when both the provider and Lamsid verified \
                         that email. An account created from an email the provider did not \
                         verify is sent a verification code. `Location` is \
                         `/v1/sessions/current`.",
                    )
                    .sets_session_cookie(201, "the new session")
                    .problem(404, "The server has no provider (`not_found`).")
                    .problem(
                        409,
                        "An account has this email and cannot be joined (`email_taken`): one \
                         side did not verify it, or the account is already tied to another \
                         identity of the provider.",
                    )
                    .problem(
                        422,
                        "The sign-in is unknown to this browser, expired or already used \
                         (`oidc_sign_in_expired`); or it is the first one and the provider \
                         gave no usable email (`oidc_email_missing`). A malformed body is \
                         `validation_failed`.",
                    )
                    .problem(
                        502,
                        "The provider does not answer, or not with a valid ID token \
                         (`oidc_provider_failed`); or the mail server did not take the \
                         verification code (`email_delivery_failed`).",
                    )
            }),
        )
}

async fn get_sign_in_options(State(state): State<AppState>) -> Json<SignInOptionsResponse> {
    Json(SignInOptionsResponse {
        oidc: state.oidc.as_ref().map(|provider| OidcOptionResponse {
            provider_name: provider.name().to_owned(),
        }),
    })
}

async fn create_oidc_sign_in(
    State(state): State<AppState>,
) -> Result<WithCookie<Json<OidcSignInResponse>>, AppError> {
    let provider = configured_provider(&state)?;
    let request = provider
        .start()
        .await
        .map_err(|error| provider_failed(&error))?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM oidc_sign_ins WHERE expires_at <= now()")
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO oidc_sign_ins (state_hash, nonce, code_verifier, expires_at) \
         VALUES ($1, $2, $3, now() + make_interval(mins => $4))",
    )
    .bind(token_digest(&request.state))
    .bind(&request.nonce)
    .bind(&request.code_verifier)
    .bind(SIGN_IN_VALID_MINUTES)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    tracing::debug!("OIDC sign-in started");
    Ok(WithCookie(
        state_cookie(&request.state),
        Json(OidcSignInResponse {
            authorization_url: request.authorization_url,
        }),
    ))
}

async fn create_oidc_session(
    State(state): State<AppState>,
    headers: HeaderMap,
    ValidJson(body): ValidJson<CreateOidcSessionRequest>,
) -> Result<WithCookie<Created<SessionResponse>>, AppError> {
    let provider = configured_provider(&state)?;
    let state_hash = token_digest(&body.state);
    if cookie_value(&headers, STATE_COOKIE).map(token_digest) != Some(state_hash.clone()) {
        tracing::debug!("OIDC sign-in started by another browser");
        return Err(AppError::new(ProblemCode::OidcSignInExpired));
    }
    // Committed at once: whatever the exchange gives, the row served.
    let pending: Option<(String, String)> = sqlx::query_as(
        "DELETE FROM oidc_sign_ins WHERE state_hash = $1 AND expires_at > now() \
         RETURNING nonce, code_verifier",
    )
    .bind(state_hash)
    .fetch_optional(&state.pool)
    .await?;
    let Some((nonce, code_verifier)) = pending else {
        tracing::debug!("OIDC sign-in unknown, expired or already used");
        return Err(AppError::new(ProblemCode::OidcSignInExpired));
    };
    let identity = provider
        .exchange(body.code, code_verifier, nonce)
        .await
        .map_err(|error| match error {
            ExchangeError::CodeRefused => {
                tracing::debug!("OIDC code refused");
                AppError::new(ProblemCode::OidcSignInExpired)
            }
            ExchangeError::Provider(error) => provider_failed(&error),
        })?;

    let mut tx = state.pool.begin().await?;
    let user_id = match find_user(&mut tx, &identity).await? {
        Some(user_id) => user_id,
        None => add_identity(&mut tx, &state.mailer, &identity).await?,
    };
    let (token, expires_at) = open_session(&mut tx, user_id).await?;
    let user = load_user(&mut tx, user_id).await?;
    tx.commit().await?;
    tracing::debug!(%user_id, "user signed in with OIDC");
    Ok(WithCookie(
        session_cookie(&token),
        Created {
            location: "/v1/sessions/current".to_owned(),
            body: SessionResponse { user, expires_at },
        },
    ))
}

fn configured_provider(state: &AppState) -> Result<&OidcProvider, AppError> {
    state.oidc.as_ref().ok_or_else(AppError::not_found)
}

fn provider_failed(error: &anyhow::Error) -> AppError {
    tracing::error!(error = format!("{error:#}"), "OIDC provider failed");
    AppError::new(ProblemCode::OidcProviderFailed)
}

fn state_cookie(state: &str) -> HeaderValue {
    HeaderValue::from_str(&format!(
        "{STATE_COOKIE}={state}; Path=/; Max-Age={}; HttpOnly; SameSite=Lax",
        SIGN_IN_VALID_MINUTES * 60
    ))
    .expect("a base64url token is a valid header value")
}

/// The user this identity already belongs to, whatever its email is now.
async fn find_user(conn: &mut PgConnection, identity: &Identity) -> Result<Option<Uuid>, AppError> {
    Ok(
        sqlx::query_scalar(
            "SELECT user_id FROM oidc_identities WHERE issuer = $1 AND subject = $2",
        )
        .bind(&identity.issuer)
        .bind(&identity.subject)
        .fetch_optional(conn)
        .await?,
    )
}

/// Ties an identity seen for the first time to the account with its email, or
/// to a new one. Joining an existing account takes an email verified on both
/// sides: otherwise, whoever typed someone else's address in either place
/// would share their account.
async fn add_identity(
    conn: &mut PgConnection,
    mailer: &Mailer,
    identity: &Identity,
) -> Result<Uuid, AppError> {
    let email = identity
        .email
        .as_deref()
        .map(normalize_email)
        .filter(|email| email.len() <= MAX_EMAIL_LENGTH && is_deliverable(email))
        .ok_or_else(|| {
            tracing::warn!("the OIDC provider gave no usable email");
            AppError::new(ProblemCode::OidcEmailMissing)
        })?;
    let existing: Option<(Uuid, bool)> = sqlx::query_as(
        "SELECT id, email_verified_at IS NOT NULL FROM users WHERE email = $1 FOR UPDATE",
    )
    .bind(&email)
    .fetch_optional(&mut *conn)
    .await?;
    let user_id = match existing {
        Some((user_id, verified)) if verified && identity.email_verified => user_id,
        Some((user_id, verified)) => {
            tracing::info!(
                %user_id,
                verified,
                verified_by_provider = identity.email_verified,
                "OIDC identity not joined to the account with its email"
            );
            return Err(AppError::new(ProblemCode::EmailTaken));
        }
        None => create_user(conn, &email, identity.email_verified).await?,
    };
    sqlx::query("INSERT INTO oidc_identities (issuer, subject, user_id) VALUES ($1, $2, $3)")
        .bind(&identity.issuer)
        .bind(&identity.subject)
        .bind(user_id)
        .execute(&mut *conn)
        .await
        .map_err(email_taken_on("oidc_identities_user_id_issuer_key"))?;
    tracing::info!(%user_id, created = existing.is_none(), "OIDC identity added");
    if existing.is_none() && !identity.email_verified {
        send_new_code(conn, mailer, user_id, &email).await?;
    }
    Ok(user_id)
}

async fn create_user(
    conn: &mut PgConnection,
    email: &str,
    email_verified: bool,
) -> Result<Uuid, AppError> {
    sqlx::query_scalar(
        "INSERT INTO users (email, email_verified_at) \
         VALUES ($1, CASE WHEN $2 THEN now() END) RETURNING id",
    )
    .bind(email)
    .bind(email_verified)
    .fetch_one(conn)
    .await
    .map_err(email_taken_on("users_email_key"))
}

fn email_taken_on(constraint: &'static str) -> impl Fn(sqlx::Error) -> AppError {
    move |error| match violated_constraint(&error) {
        Some(name) if name == constraint => AppError::new(ProblemCode::EmailTaken),
        _ => AppError::from(error),
    }
}
