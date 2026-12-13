use aide::axum::{ApiRouter, routing::get_with, routing::put_with};
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{
    AppState, TAG_USERS,
    error::AppError,
    extract::{ApiPath, ListQuery, Session, SuperAdminRole, ValidJson},
    not_implemented,
    pagination::Page,
    respond::OperationDocs,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    User,
    Admin,
    SuperAdmin,
}

/// The roles the `super_admin` hands out: there is one `super_admin`, set by
/// the server's configuration.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AssignableRole {
    User,
    Admin,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserResponse {
    pub id: Uuid,
    pub email: String,
    pub role: Role,
    pub created_at: DateTime<Utc>,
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

async fn list_users(
    _session: Session<SuperAdminRole>,
    _query: ListQuery<UserListQuery>,
) -> Result<axum::Json<Page<UserResponse>>, AppError> {
    not_implemented().await
}

async fn update_user_role(
    _session: Session<SuperAdminRole>,
    ApiPath(_path): ApiPath<UserPath>,
    ValidJson(_body): ValidJson<UpdateUserRoleRequest>,
) -> Result<axum::Json<UserResponse>, AppError> {
    not_implemented().await
}
