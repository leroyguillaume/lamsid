use aide::axum::{ApiRouter, routing::get_with, routing::put_with};
use axum::extract::State;
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sqlx::AssertSqlSafe;
use uuid::Uuid;
use validator::Validate;

use super::{
    AppState, TAG_USERS,
    error::AppError,
    error::ProblemCode,
    extract::{ApiPath, ListQuery, Session, SuperAdminRole, ValidJson},
    pagination::Page,
    respond::OperationDocs,
};

// The declaration order is the order of privilege: `Session` compares roles
// with `<`.
#[derive(
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    JsonSchema,
    sqlx::Type,
)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum Role {
    User,
    Admin,
    SuperAdmin,
}

/// The roles the `super_admin` hands out: there is one `super_admin`, set by
/// the server's configuration.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum AssignableRole {
    User,
    Admin,
}

#[derive(Debug, Serialize, JsonSchema, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct UserResponse {
    pub id: Uuid,
    pub email: String,
    pub role: Role,
    pub created_at: DateTime<Utc>,
    /// When the user proved they read this email; null until then, and the
    /// account can do nothing else than verify it.
    pub email_verified_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UserListQuery {
    /// Only users with this role.
    pub role: Option<Role>,
    /// Only users whose email contains this text, ignoring case.
    #[validate(length(min = 1, max = 254))]
    pub q: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserPath {
    pub user_id: Uuid,
}

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateUserRoleRequest {
    pub role: AssignableRole,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/users",
            get_with(list_users, |op| {
                op.id("listUsers")
                    .tag(TAG_USERS)
                    .summary("List the users")
                    .description("Sorted by email.")
            }),
        )
        .api_route(
            "/v1/users/{userId}/role",
            put_with(update_user_role, |op| {
                op.id("updateUserRole")
                    .tag(TAG_USERS)
                    .summary("Promote or demote a user")
                    .description("Sets the role of a user to `admin` or `user`.")
                    .problem(
                        409,
                        "The user is the `super_admin`, whose role never changes \
                         (`super_admin_locked`).",
                    )
            }),
        )
}

pub const USER_COLUMNS: &str = "id, email, role, created_at, email_verified_at";

/// # Errors
///
/// `not_found` when the user does not exist.
pub async fn load_user(
    conn: &mut sqlx::PgConnection,
    user_id: Uuid,
) -> Result<UserResponse, AppError> {
    let user: Option<UserResponse> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {USER_COLUMNS} FROM users WHERE id = $1"
    )))
    .bind(user_id)
    .fetch_optional(&mut *conn)
    .await?;
    user.ok_or_else(AppError::not_found)
}

async fn list_users(
    State(state): State<AppState>,
    _session: Session<SuperAdminRole>,
    query: ListQuery<UserListQuery>,
) -> Result<axum::Json<Page<UserResponse>>, AppError> {
    const FILTER: &str = "($1::text IS NULL OR role = $1) \
         AND ($2::text IS NULL OR strpos(email, lower($2)) > 0)";
    let mut conn = state.pool.acquire().await?;
    let role = query.filter.role;
    let text = query.filter.q.as_deref();
    let total: i64 = sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT count(*) FROM users WHERE {FILTER}"
    )))
    .bind(role)
    .bind(text)
    .fetch_one(&mut *conn)
    .await?;
    let users: Vec<UserResponse> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {USER_COLUMNS} FROM users WHERE {FILTER} ORDER BY email LIMIT $3 OFFSET $4"
    )))
    .bind(role)
    .bind(text)
    .bind(query.page.limit())
    .bind(query.page.offset())
    .fetch_all(&mut *conn)
    .await?;
    Ok(axum::Json(Page::new(users, &query.page, total)))
}

async fn update_user_role(
    State(state): State<AppState>,
    _session: Session<SuperAdminRole>,
    ApiPath(path): ApiPath<UserPath>,
    ValidJson(body): ValidJson<UpdateUserRoleRequest>,
) -> Result<axum::Json<UserResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let current: Option<Role> =
        sqlx::query_scalar("SELECT role FROM users WHERE id = $1 FOR UPDATE")
            .bind(path.user_id)
            .fetch_optional(&mut *tx)
            .await?;
    match current {
        None => return Err(AppError::not_found()),
        Some(Role::SuperAdmin) => return Err(AppError::new(ProblemCode::SuperAdminLocked)),
        Some(_) => {}
    }
    let user: UserResponse = sqlx::query_as(AssertSqlSafe(format!(
        "UPDATE users SET role = $2 WHERE id = $1 RETURNING {USER_COLUMNS}"
    )))
    .bind(path.user_id)
    .bind(body.role)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    tracing::info!(user_id = %user.id, role = ?user.role, "role changed");
    Ok(axum::Json(user))
}
