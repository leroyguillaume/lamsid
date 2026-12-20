//! Signing in with Google, and how a client learns whether it is offered.

use aide::axum::{ApiRouter, routing::get_with};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, HeaderValue},
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    AppState, TAG_AUTHENTICATION,
    error::AppError,
    respond::{OperationDocs, SeeOther},
    session::{cookie, open_session, session_cookie},
};
use crate::{
    accounts::normalize_email,
    google::{GoogleIdentity, PendingSignIn},
};

/// Holds the sign-in in progress between the redirect to Google and the
/// callback.
const PENDING_COOKIE: &str = "lamsid_google_sign_in";
const PENDING_MAX_AGE_SECONDS: u32 = 10 * 60;

const SIGNED_IN: &str = "/";
const SIGN_IN_PAGE: &str = "/sign-in";
const SIGN_IN_FAILED: &str = "/sign-in?error=google";

/// The ways to sign in besides email and password.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SignInMethodsResponse {
    /// Whether the server is configured to sign in with Google.
    pub google: bool,
}

/// What Google appends to the redirect URI.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GoogleCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    /// Set instead of `code` when the user declined, such as
    /// `access_denied`.
    pub error: Option<String>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/auth/methods",
            get_with(get_sign_in_methods, |op| {
                op.id("getSignInMethods")
                    .tag(TAG_AUTHENTICATION)
                    .summary("List the sign-in methods")
                    .description("Tells which buttons the sign-in page shows.")
            }),
        )
        .api_route(
            "/v1/auth/google",
            get_with(start_google_sign_in, |op| {
                op.id("startGoogleSignIn")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Sign in with Google")
                    .description(
                        "A page the browser navigates to, not a call: it redirects to Google's \
                         consent screen and sets the `lamsid_google_sign_in` cookie, which holds \
                         the sign-in in progress for 10 minutes; or, when Google cannot be \
                         reached, to `/sign-in?error=google`.",
                    )
                    .problem(404, "Google sign-in is not configured (`not_found`).")
            }),
        )
        .api_route(
            "/v1/auth/google/callback",
            get_with(finish_google_sign_in, |op| {
                op.id("finishGoogleSignIn")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Come back from Google")
                    .description(
                        "Where Google sends the browser back. With a verified Google identity, \
                         opens a session for its account and redirects to `/`: the account \
                         Google already signed in, else the account with the same email, else a \
                         new `user`, its email verified; an account taken over whose email was \
                         not verified loses its password and its other sessions. Otherwise \
                         redirects to `/sign-in?error=google`, or to `/sign-in` when the user \
                         declined.",
                    )
                    .sets_session_cookie(303, "the new session, once signed in")
            }),
        )
}

async fn get_sign_in_methods(State(state): State<AppState>) -> Json<SignInMethodsResponse> {
    Json(SignInMethodsResponse {
        google: state.google.is_some(),
    })
}

async fn start_google_sign_in(State(state): State<AppState>) -> Result<SeeOther, AppError> {
    let google = state.google.as_ref().ok_or_else(AppError::not_found)?;
    match google.start().await {
        Ok((url, pending)) => {
            tracing::debug!("redirecting to Google");
            Ok(SeeOther {
                location: url,
                cookies: vec![pending_cookie(
                    &pending.to_cookie(),
                    PENDING_MAX_AGE_SECONDS,
                )],
            })
        }
        Err(error) => {
            tracing::warn!(
                error = format!("{error:#}"),
                "Google sign-in failed to start"
            );
            Ok(SeeOther {
                location: SIGN_IN_FAILED.to_owned(),
                cookies: Vec::new(),
            })
        }
    }
}

async fn finish_google_sign_in(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<GoogleCallbackQuery>,
) -> SeeOther {
    let cleared = pending_cookie("", 0);
    if let Some(error) = &query.error {
        tracing::debug!(%error, "Google sign-in declined");
        return SeeOther {
            location: SIGN_IN_PAGE.to_owned(),
            cookies: vec![cleared],
        };
    }
    match sign_in(&state, &headers, query).await {
        Ok(token) => SeeOther {
            location: SIGNED_IN.to_owned(),
            cookies: vec![cleared, session_cookie(&token)],
        },
        Err(error) => {
            tracing::warn!(error = format!("{error:#}"), "Google sign-in failed");
            SeeOther {
                location: SIGN_IN_FAILED.to_owned(),
                cookies: vec![cleared],
            }
        }
    }
}

/// Verifies the Google identity the callback brings and opens a session for
/// its account; returns the session token.
async fn sign_in(
    state: &AppState,
    headers: &HeaderMap,
    query: GoogleCallbackQuery,
) -> anyhow::Result<String> {
    let google = state
        .google
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Google sign-in is not configured"))?;
    let pending = cookie(headers, PENDING_COOKIE)
        .and_then(PendingSignIn::from_cookie)
        .ok_or_else(|| anyhow::anyhow!("no sign-in in progress"))?;
    let (Some(state_param), Some(code)) = (query.state, query.code) else {
        anyhow::bail!("the callback carries no state or no code");
    };
    let identity = google.finish(pending, &state_param, code).await?;
    let mut tx = state.pool.begin().await?;
    let user_id = google_account(&mut tx, &identity).await?;
    let (token, _) = open_session(&mut tx, user_id)
        .await
        .map_err(|error| anyhow::anyhow!("failed to open a session: {error:?}"))?;
    tx.commit().await?;
    tracing::debug!(%user_id, "user signed in with Google");
    Ok(token)
}

/// The account of a Google identity: the one it signed in before, else the
/// one with its email, linked to it, else a new one, its email verified.
async fn google_account(
    tx: &mut sqlx::PgConnection,
    identity: &GoogleIdentity,
) -> anyhow::Result<Uuid> {
    let known: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE google_subject = $1")
        .bind(&identity.subject)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(user_id) = known {
        return Ok(user_id);
    }
    let email = normalize_email(&identity.email);
    let same_email: Option<(Uuid, bool)> = sqlx::query_as(
        "SELECT id, email_verified_at IS NOT NULL FROM users \
         WHERE email = $1 AND google_subject IS NULL FOR UPDATE",
    )
    .bind(&email)
    .fetch_optional(&mut *tx)
    .await?;
    match same_email {
        Some((user_id, true)) => {
            sqlx::query("UPDATE users SET google_subject = $2 WHERE id = $1")
                .bind(user_id)
                .bind(&identity.subject)
                .execute(&mut *tx)
                .await?;
            tracing::info!(%user_id, "account linked to Google");
            Ok(user_id)
        }
        Some((user_id, false)) => {
            take_over_unverified(tx, user_id, &identity.subject).await?;
            Ok(user_id)
        }
        None => {
            let user_id = sqlx::query_scalar(
                "INSERT INTO users (email, google_subject, email_verified_at) \
                 VALUES ($1, $2, now()) RETURNING id",
            )
            .bind(&email)
            .bind(&identity.subject)
            .fetch_one(&mut *tx)
            .await?;
            tracing::info!(%user_id, "user signed up with Google");
            Ok(user_id)
        }
    }
}

/// Links an account whose email nobody verified to Google: whoever chose its
/// password may not own the mailbox Google vouches for, so the password, its
/// sessions and its pending verification code go.
async fn take_over_unverified(
    tx: &mut sqlx::PgConnection,
    user_id: Uuid,
    subject: &str,
) -> anyhow::Result<()> {
    sqlx::query(
        "UPDATE users SET google_subject = $2, password_hash = NULL, email_verified_at = now() \
         WHERE id = $1",
    )
    .bind(user_id)
    .bind(subject)
    .execute(&mut *tx)
    .await?;
    let closed = sqlx::query("DELETE FROM sessions WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    sqlx::query("DELETE FROM email_verification_codes WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    tracing::info!(%user_id, closed, "unverified account taken over with Google");
    Ok(())
}

fn pending_cookie(value: &str, max_age: u32) -> HeaderValue {
    HeaderValue::from_str(&format!(
        "{PENDING_COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax"
    ))
    .expect("base64url tokens are a valid header value")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_sign_in_in_progress_ten_minutes_out_of_scripts() {
        let cookie = pending_cookie("a.b.c", PENDING_MAX_AGE_SECONDS);
        let cookie = cookie.to_str().unwrap();
        assert!(cookie.starts_with("lamsid_google_sign_in=a.b.c;"));
        assert!(cookie.contains("Max-Age=600"));
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("SameSite=Lax"));
    }
}
