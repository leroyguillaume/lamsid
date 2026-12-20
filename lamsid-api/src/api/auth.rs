use aide::axum::{
    ApiRouter,
    routing::{delete_with, get_with, post_with},
};
use axum::{Json, extract::State, http::HeaderMap, response::NoContent};
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use validator::{Validate, ValidationError};

use sqlx::AssertSqlSafe;

use super::{
    AppState, TAG_AUTHENTICATION,
    email_verification::send_new_code,
    error::{AppError, ProblemCode, violated_constraint},
    extract::{AnyAccount, Session, ValidJson},
    respond::{Created, OperationDocs, WithCookie},
    session::{cleared_cookie, close_session, open_session, session_cookie, session_token},
    users::{USER_COLUMNS, UserResponse, load_user},
};
use crate::{
    accounts::{PasswordCheck, check_password, hash_password, normalize_email},
    mail::is_deliverable,
};

/// Sign-up: the email is the login.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[schemars(extend("example" = serde_json::json!({
    "email": "amine@example.org",
    "password": "correct horse battery staple",
})))]
pub struct CreateUserRequest {
    /// Compared and stored lower-cased.
    #[validate(length(max = 254), custom(function = deliverable))]
    pub email: String,
    #[validate(length(min = 8, max = 128))]
    pub password: String,
}

/// An address the verification code can be sent to: SMTP's rules, not
/// `validator`'s `email`, which disagree on edge cases.
fn deliverable(email: &str) -> Result<(), ValidationError> {
    if is_deliverable(email) {
        Ok(())
    } else {
        Err(ValidationError::new("email"))
    }
}

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionRequest {
    #[validate(length(min = 1, max = 254))]
    pub email: String,
    #[validate(length(min = 1, max = 128))]
    pub password: String,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SessionResponse {
    pub user: UserResponse,
    /// The session lasts 30 days from the last request that used it.
    pub expires_at: DateTime<Utc>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/users",
            post_with(create_user, |op| {
                op.id("createUser")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Sign up")
                    .description(
                        "Creates a `user` account, emails it a verification code, and opens \
                         its session: the response sets the session cookie. The account can do \
                         nothing else than verify its email until it enters the code with \
                         `verifyEmail`. `Location` is `/v1/users/me`.",
                    )
                    .sets_session_cookie(201, "the new session")
                    .problem(409, "The email is already registered (`email_taken`).")
                    .problem(
                        502,
                        "The mail server did not take the email (`email_delivery_failed`): no \
                         account was created.",
                    )
            }),
        )
        .api_route(
            "/v1/users/me",
            get_with(get_current_user, |op| {
                op.id("getCurrentUser")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Get the signed-in user")
                    .description(
                        "Also how a client learns whether it holds a valid session, and \
                         whether its email is verified.",
                    )
            }),
        )
        .api_route(
            "/v1/sessions",
            post_with(create_session, |op| {
                op.id("createSession")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Sign in")
                    .description(
                        "Opens a session: the response sets the session cookie. `Location` is \
                         `/v1/sessions/current`.",
                    )
                    .sets_session_cookie(201, "the new session")
                    .problem(
                        401,
                        "Unknown email, wrong password, or an account that signs in with \
                         Google only, without telling which (`invalid_credentials`).",
                    )
            }),
        )
        .api_route(
            "/v1/sessions/current",
            delete_with(delete_current_session, |op| {
                op.id("deleteCurrentSession")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Sign out")
                    .description(
                        "Ends the session the cookie names, if any, and clears the cookie. \
                         Answers `204` without a session too.",
                    )
                    .sets_session_cookie(204, "cleared")
            }),
        )
}

async fn create_user(
    State(state): State<AppState>,
    ValidJson(body): ValidJson<CreateUserRequest>,
) -> Result<WithCookie<Created<UserResponse>>, AppError> {
    let email = normalize_email(&body.email);
    let password_hash = hash_password(body.password).await?;
    let mut tx = state.pool.begin().await?;
    let user: UserResponse = sqlx::query_as(AssertSqlSafe(format!(
        "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING {USER_COLUMNS}"
    )))
    .bind(&email)
    .bind(&password_hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| match violated_constraint(&error) {
        Some("users_email_key") => AppError::new(ProblemCode::EmailTaken),
        _ => AppError::from(error),
    })?;
    let (token, _) = open_session(&mut tx, user.id).await?;
    send_new_code(&mut tx, &state.mailer, user.id, &email).await?;
    tx.commit().await?;
    tracing::info!(user_id = %user.id, "user signed up");
    Ok(WithCookie(
        session_cookie(&token),
        Created {
            location: "/v1/users/me".to_owned(),
            body: user,
        },
    ))
}

async fn get_current_user(
    State(state): State<AppState>,
    session: Session<AnyAccount>,
) -> Result<Json<UserResponse>, AppError> {
    let mut conn = state.pool.acquire().await?;
    Ok(Json(load_user(&mut conn, session.user_id).await?))
}

async fn create_session(
    State(state): State<AppState>,
    ValidJson(body): ValidJson<CreateSessionRequest>,
) -> Result<WithCookie<Created<SessionResponse>>, AppError> {
    let email = normalize_email(&body.email);
    let mut tx = state.pool.begin().await?;
    let account: Option<(uuid::Uuid, Option<String>)> =
        sqlx::query_as("SELECT id, password_hash FROM users WHERE email = $1")
            .bind(&email)
            .fetch_optional(&mut *tx)
            .await?;
    let (user_id, stored) = account.map_or((None, None), |(id, hash)| (Some(id), hash));
    let check = check_password(body.password.clone(), stored).await?;
    let Some(user_id) = user_id.filter(|_| check != PasswordCheck::Wrong) else {
        tracing::debug!("sign-in refused");
        return Err(AppError::new(ProblemCode::InvalidCredentials));
    };
    if check == PasswordCheck::RightButOutdated {
        sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1")
            .bind(user_id)
            .bind(hash_password(body.password).await?)
            .execute(&mut *tx)
            .await?;
        tracing::debug!(%user_id, "password rehashed with the current parameters");
    }
    let (token, expires_at) = open_session(&mut tx, user_id).await?;
    let user = load_user(&mut tx, user_id).await?;
    tx.commit().await?;
    tracing::debug!(%user_id, "user signed in");
    Ok(WithCookie(
        session_cookie(&token),
        Created {
            location: "/v1/sessions/current".to_owned(),
            body: SessionResponse { user, expires_at },
        },
    ))
}

async fn delete_current_session(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<WithCookie<NoContent>, AppError> {
    if let Some(token) = session_token(&headers) {
        close_session(&state.pool, token).await?;
    }
    Ok(WithCookie(cleared_cookie(), NoContent))
}
