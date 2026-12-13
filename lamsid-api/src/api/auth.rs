use aide::axum::{
    ApiRouter,
    routing::{delete_with, get_with, post_with},
};
use axum::{Json, response::NoContent};
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use validator::Validate;

use super::{
    AppState, TAG_AUTHENTICATION,
    error::AppError,
    extract::{Session, ValidJson},
    not_implemented,
    respond::{Created, OperationDocs},
    users::UserResponse,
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
    #[validate(email, length(max = 254))]
    pub email: String,
    #[validate(length(min = 8, max = 128))]
    pub password: String,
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
                        "Creates a `user` account and opens its session: the response sets the \
                         session cookie. `Location` is `/v1/users/me`.",
                    )
                    .sets_session_cookie(201, "the new session")
                    .problem(409, "The email is already registered (`email_taken`).")
            }),
        )
        .api_route(
            "/v1/users/me",
            get_with(get_current_user, |op| {
                op.id("getCurrentUser")
                    .tag(TAG_AUTHENTICATION)
                    .summary("Get the signed-in user")
                    .description("Also how a client learns whether it holds a valid session.")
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
                        "Unknown email or wrong password, without telling which \
                         (`invalid_credentials`).",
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
    ValidJson(_body): ValidJson<CreateUserRequest>,
) -> Result<Created<UserResponse>, AppError> {
    not_implemented().await
}

async fn get_current_user(_session: Session) -> Result<Json<UserResponse>, AppError> {
    not_implemented().await
}

async fn create_session(
    ValidJson(_body): ValidJson<CreateSessionRequest>,
) -> Result<Created<SessionResponse>, AppError> {
    not_implemented().await
}

async fn delete_current_session() -> Result<NoContent, AppError> {
    not_implemented().await
}
