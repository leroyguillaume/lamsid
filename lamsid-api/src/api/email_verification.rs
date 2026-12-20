//! Verifying a user's email with a 6-digit code sent to it: sign-up sends the
//! first, the user can ask for another.

use aide::axum::{
    ApiRouter,
    routing::{post_with, put_with},
};
use axum::{Json, extract::State, response::NoContent};
use schemars::JsonSchema;
use serde::Deserialize;
use sqlx::{AssertSqlSafe, PgConnection};
use uuid::Uuid;
use validator::{Validate, ValidationError};

use super::{
    AppState, TAG_AUTHENTICATION,
    error::{AppError, ProblemCode},
    extract::{AnyAccount, Session, ValidJson},
    respond::OperationDocs,
    users::{USER_COLUMNS, UserResponse},
};
use crate::{
    accounts::{new_verification_code, verification_code_digest},
    mail::Mailer,
};

const CODE_VALID_MINUTES: i64 = 30;
const CODE_ATTEMPTS: i32 = 5;
const RESEND_AFTER_SECONDS: i64 = 60;

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[schemars(extend("example" = serde_json::json!({ "code": "042318" })))]
pub struct VerifyEmailRequest {
    /// The 6 digits of the latest code sent to the email.
    #[validate(custom(function = six_digits))]
    pub code: String,
}

fn six_digits(code: &str) -> Result<(), ValidationError> {
    if code.len() == 6 && code.bytes().all(|byte| byte.is_ascii_digit()) {
        Ok(())
    } else {
        Err(ValidationError::new("pattern"))
    }
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/users/me/email-verification-codes",
            post_with(create_email_verification_code, |op| {
                op.id("createEmailVerificationCode")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Send a new email verification code")
                    .description(
                        "Emails the signed-in user a new code, valid 30 minutes for 5 attempts, \
                         which replaces the previous one. Sign-up sends the first. The code is \
                         never readable through the API: the response has no body.",
                    )
                    .problem(
                        409,
                        "The email is already verified (`email_already_verified`).",
                    )
                    .problem(
                        429,
                        "A code was sent less than a minute ago (`too_many_requests`); \
                         `Retry-After` says how many seconds to wait.",
                    )
                    .problem(
                        502,
                        "The mail server did not take the email (`email_delivery_failed`).",
                    )
            }),
        )
        .api_route(
            "/v1/users/me/email-verification",
            put_with(verify_email, |op| {
                op.id("verifyEmail")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Verify the email")
                    .description(
                        "Marks the signed-in user's email verified when `code` is the latest \
                         code sent to it, and returns the user. Once the email is verified, \
                         answers with the user whatever the code.",
                    )
                    .problem(
                        422,
                        "Not the code sent (`verification_code_invalid`); or no code is \
                         valid any more, expired or out of attempts, and a new one must be \
                         sent (`verification_code_expired`). A malformed code is \
                         `validation_failed`.",
                    )
            }),
        )
}

/// Draws a new code for `user_id`, replacing any previous one, and emails it
/// to `email`. Run it last in its transaction: a refused email rolls it back.
///
/// # Errors
///
/// `email_delivery_failed` when the mail server does not take the email.
pub async fn send_new_code(
    conn: &mut PgConnection,
    mailer: &Mailer,
    user_id: Uuid,
    email: &str,
) -> Result<(), AppError> {
    let code = new_verification_code()?;
    sqlx::query(
        "INSERT INTO email_verification_codes (user_id, code_hash, expires_at, attempts_left) \
         VALUES ($1, $2, now() + make_interval(mins => $3), $4) \
         ON CONFLICT (user_id) DO UPDATE \
         SET code_hash = excluded.code_hash, sent_at = excluded.sent_at, \
             expires_at = excluded.expires_at, attempts_left = excluded.attempts_left",
    )
    .bind(user_id)
    .bind(verification_code_digest(user_id, &code))
    .bind(i32::try_from(CODE_VALID_MINUTES).unwrap_or(i32::MAX))
    .bind(CODE_ATTEMPTS)
    .execute(&mut *conn)
    .await?;
    mailer
        .send_verification_code(email, &code, CODE_VALID_MINUTES)
        .await
        .map_err(|error| {
            tracing::error!(%user_id, error = format!("{error:#}"), "verification code not sent");
            AppError::new(ProblemCode::EmailDeliveryFailed)
        })?;
    tracing::info!(%user_id, "email verification code sent");
    Ok(())
}

async fn create_email_verification_code(
    State(state): State<AppState>,
    session: Session<AnyAccount>,
) -> Result<NoContent, AppError> {
    let user_id = session.user_id;
    let mut tx = state.pool.begin().await?;
    let (email, verified): (String, bool) = sqlx::query_as(
        "SELECT email, email_verified_at IS NOT NULL FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;
    if verified {
        return Err(AppError::new(ProblemCode::EmailAlreadyVerified));
    }
    let wait: Option<i64> = sqlx::query_scalar(
        "SELECT ceil(extract(epoch FROM sent_at + make_interval(secs => $2) - now()))::bigint \
         FROM email_verification_codes \
         WHERE user_id = $1 AND sent_at + make_interval(secs => $2) > now()",
    )
    .bind(user_id)
    .bind(f64::from(
        i32::try_from(RESEND_AFTER_SECONDS).unwrap_or(i32::MAX),
    ))
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(wait) = wait {
        tracing::debug!(%user_id, wait, "verification code asked for too soon");
        return Err(AppError::new(ProblemCode::TooManyRequests)
            .with_retry_after(u64::try_from(wait).unwrap_or(0).max(1)));
    }
    send_new_code(&mut tx, &state.mailer, user_id, &email).await?;
    tx.commit().await?;
    Ok(NoContent)
}

async fn verify_email(
    State(state): State<AppState>,
    session: Session<AnyAccount>,
    ValidJson(body): ValidJson<VerifyEmailRequest>,
) -> Result<Json<UserResponse>, AppError> {
    let user_id = session.user_id;
    let mut tx = state.pool.begin().await?;
    let verified: bool = sqlx::query_scalar(
        "SELECT email_verified_at IS NOT NULL FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;
    if !verified {
        let stored: Option<Vec<u8>> = sqlx::query_scalar(
            "SELECT code_hash FROM email_verification_codes \
             WHERE user_id = $1 AND expires_at > now() AND attempts_left > 0",
        )
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(stored) = stored else {
            tracing::debug!(%user_id, "no valid verification code");
            return Err(AppError::new(ProblemCode::VerificationCodeExpired));
        };
        if stored != verification_code_digest(user_id, &body.code) {
            sqlx::query(
                "UPDATE email_verification_codes SET attempts_left = attempts_left - 1 \
                 WHERE user_id = $1",
            )
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            tracing::debug!(%user_id, "wrong verification code");
            return Err(AppError::new(ProblemCode::VerificationCodeInvalid));
        }
        sqlx::query("DELETE FROM email_verification_codes WHERE user_id = $1")
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
    }
    let user: UserResponse = sqlx::query_as(AssertSqlSafe(format!(
        "UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) \
         WHERE id = $1 RETURNING {USER_COLUMNS}"
    )))
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    if !verified {
        tracing::info!(%user_id, "email verified");
    }
    Ok(Json(user))
}
