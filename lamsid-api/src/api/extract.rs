//! Request extractors that answer every rejection with a `Problem` and
//! document themselves in the `OpenAPI` document.

use std::marker::PhantomData;

use aide::{
    OperationInput,
    generate::GenContext,
    openapi::{MediaType, Operation, RequestBody, Response, SchemaObject, StatusCode},
    operation::set_body,
};
use axum::{
    Json,
    body::Bytes,
    extract::{
        FromRequest, FromRequestParts, Multipart, Path, Query, Request, multipart::MultipartError,
    },
    http::request::Parts,
};
use schemars::{JsonSchema, json_schema};
use serde::{Deserialize, de::DeserializeOwned};
use uuid::Uuid;
use validator::Validate;

use super::{
    error::{AppError, ProblemCode, problem_response},
    pagination::PageQuery,
    session::CurrentUser,
    users::Role,
};

/// The name of the session cookie.
pub const SESSION_COOKIE: &str = "lamsid_session";
/// The security scheme of the session cookie in the `OpenAPI` document.
pub const SESSION_SCHEME: &str = "sessionCookie";

fn early(ctx: &mut GenContext, status: u16, description: &str) -> (Option<StatusCode>, Response) {
    (
        Some(StatusCode::Code(status)),
        problem_response(ctx, description),
    )
}

/// A JSON body, deserialised then validated.
pub struct ValidJson<T>(pub T);

impl<T, S> FromRequest<S> for ValidJson<T>
where
    T: DeserializeOwned + Validate,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let Json(value) = Json::<T>::from_request(req, state).await?;
        value.validate()?;
        Ok(Self(value))
    }
}

impl<T: JsonSchema> OperationInput for ValidJson<T> {
    fn operation_input(ctx: &mut GenContext, operation: &mut Operation) {
        Json::<T>::operation_input(ctx, operation);
    }

    fn inferred_early_responses(
        ctx: &mut GenContext,
        _operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        vec![
            early(ctx, 400, "The body is not JSON (`malformed_request`)."),
            early(
                ctx,
                415,
                "The body is not `application/json` (`unsupported_media_type`).",
            ),
            early(
                ctx,
                422,
                "The body does not match the schema or breaks a rule (`validation_failed`).",
            ),
        ]
    }
}

/// Path parameters. An identifier that does not parse is a `404`, like one
/// that names nothing.
pub struct ApiPath<T>(pub T);

impl<T, S> FromRequestParts<S> for ApiPath<T>
where
    T: DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Path(value) = Path::<T>::from_request_parts(parts, state).await?;
        Ok(Self(value))
    }
}

impl<T: JsonSchema> OperationInput for ApiPath<T> {
    fn operation_input(ctx: &mut GenContext, operation: &mut Operation) {
        Path::<T>::operation_input(ctx, operation);
    }

    fn inferred_early_responses(
        ctx: &mut GenContext,
        _operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        vec![early(
            ctx,
            404,
            "No such resource, or one the caller may not see (`not_found`).",
        )]
    }
}

/// The query of a list: `page` and `perPage`, then the list's own filters,
/// all deserialised from the one query string and validated.
pub struct ListQuery<F> {
    pub page: PageQuery,
    pub filter: F,
}

/// The filters of a list that has none.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
pub struct NoFilter {}

impl<F, S> FromRequestParts<S> for ListQuery<F>
where
    F: DeserializeOwned + Validate,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Query(page) = Query::<PageQuery>::from_request_parts(parts, state).await?;
        let Query(filter) = Query::<F>::from_request_parts(parts, state).await?;
        page.validate()?;
        filter.validate()?;
        Ok(Self { page, filter })
    }
}

impl<F: JsonSchema> OperationInput for ListQuery<F> {
    fn operation_input(ctx: &mut GenContext, operation: &mut Operation) {
        Query::<PageQuery>::operation_input(ctx, operation);
        Query::<F>::operation_input(ctx, operation);
    }

    fn inferred_early_responses(
        ctx: &mut GenContext,
        _operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        vec![
            early(
                ctx,
                400,
                "A parameter has the wrong type (`malformed_request`).",
            ),
            early(
                ctx,
                422,
                "A parameter is out of range (`validation_failed`).",
            ),
        ]
    }
}

/// The least role an operation requires, and whether it requires a verified
/// email.
pub trait Access {
    const REQUIRED: Option<Role>;
    const UNVERIFIED_EMAIL_ALLOWED: bool = false;
}

/// Any signed-in user, email verified or not: what an account needs to
/// verify its email.
pub struct AnyAccount;
/// Any signed-in user with a verified email.
pub struct AnyRole;
/// An `admin` or the `super_admin`.
pub struct AdminRole;
/// The `super_admin` only.
pub struct SuperAdminRole;

impl Access for AnyAccount {
    const REQUIRED: Option<Role> = None;
    const UNVERIFIED_EMAIL_ALLOWED: bool = true;
}

impl Access for AnyRole {
    const REQUIRED: Option<Role> = None;
}

impl Access for AdminRole {
    const REQUIRED: Option<Role> = Some(Role::Admin);
}

impl Access for SuperAdminRole {
    const REQUIRED: Option<Role> = Some(Role::SuperAdmin);
}

/// The caller's session, read from the session cookie, with at least the
/// role `A` requires and, unless `A` allows otherwise, a verified email.
pub struct Session<A: Access = AnyRole> {
    pub user_id: Uuid,
    pub role: Role,
    access: PhantomData<fn() -> A>,
}

impl<A: Access> Session<A> {
    #[must_use]
    pub fn new(user_id: Uuid, role: Role) -> Self {
        Self {
            user_id,
            role,
            access: PhantomData,
        }
    }
}

impl<A, S> FromRequestParts<S> for Session<A>
where
    A: Access,
    S: Send + Sync,
{
    type Rejection = AppError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        std::future::ready(Self::from_extensions(parts))
    }
}

impl<A: Access> Session<A> {
    fn from_extensions(parts: &Parts) -> Result<Self, AppError> {
        let user = parts
            .extensions
            .get::<CurrentUser>()
            .ok_or_else(|| AppError::new(ProblemCode::NotAuthenticated))?;
        if A::REQUIRED.is_some_and(|required| user.role < required) {
            tracing::debug!(user_id = %user.user_id, role = ?user.role, "role too low");
            return Err(AppError::new(ProblemCode::Forbidden));
        }
        if !user.email_verified && !A::UNVERIFIED_EMAIL_ALLOWED {
            tracing::debug!(user_id = %user.user_id, "email not verified");
            return Err(AppError::new(ProblemCode::EmailNotVerified));
        }
        Ok(Self::new(user.user_id, user.role))
    }
}

impl<A: Access> OperationInput for Session<A> {
    fn operation_input(_ctx: &mut GenContext, operation: &mut Operation) {
        operation.security.push(
            [(SESSION_SCHEME.to_owned(), Vec::new())]
                .into_iter()
                .collect(),
        );
        if let Some(role) = A::REQUIRED {
            operation.extensions.insert(
                "x-required-role".to_owned(),
                serde_json::to_value(role).unwrap_or_default(),
            );
        }
    }

    fn inferred_early_responses(
        ctx: &mut GenContext,
        _operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        const UNVERIFIED: &str = "The caller's email is not verified (`email_not_verified`).";
        let mut responses = vec![early(
            ctx,
            401,
            "No valid session cookie (`not_authenticated`).",
        )];
        let role = match A::REQUIRED {
            Some(Role::Admin) => Some("Requires the `admin` role or above (`forbidden`)."),
            Some(Role::SuperAdmin) => Some("Requires the `super_admin` role (`forbidden`)."),
            Some(Role::User) | None => None,
        };
        let forbidden = match (role, A::UNVERIFIED_EMAIL_ALLOWED) {
            (Some(role), false) => Some(format!("{role} {UNVERIFIED}")),
            (Some(role), true) => Some(role.to_owned()),
            (None, false) => Some(UNVERIFIED.to_owned()),
            (None, true) => None,
        };
        if let Some(description) = forbidden {
            responses.push(early(ctx, 403, &description));
        }
        responses
    }
}

fn multipart_error(error: &MultipartError) -> AppError {
    let code = if error.status() == axum::http::StatusCode::PAYLOAD_TOO_LARGE {
        ProblemCode::PayloadTooLarge
    } else {
        ProblemCode::MalformedRequest
    };
    AppError::new(code).with_detail(error.body_text())
}

/// An `audio/*` media type that is also a valid header value, since it is
/// served back as the `Content-Type` of the file.
fn is_audio_type(content_type: &str) -> bool {
    content_type.len() <= 255
        && content_type
            .strip_prefix("audio/")
            .is_some_and(|rest| !rest.is_empty())
        && axum::http::HeaderValue::from_str(content_type).is_ok()
}

/// The largest audio file accepted, in bytes.
pub const AUDIO_MAX_BYTES: usize = 10 * 1024 * 1024;

/// An audio file sent as the `file` part of a `multipart/form-data` body:
/// a file picked on the device or a recording from the microphone, with the
/// part's own `Content-Type`.
pub struct AudioUpload {
    pub content_type: String,
    pub bytes: Bytes,
}

impl<S> FromRequest<S> for AudioUpload
where
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let mut multipart = Multipart::from_request(req, state)
            .await
            .map_err(|rejection| {
                AppError::new(ProblemCode::UnsupportedMediaType).with_detail(rejection.body_text())
            })?;
        while let Some(mut field) = multipart
            .next_field()
            .await
            .map_err(|error| multipart_error(&error))?
        {
            if field.name() != Some("file") {
                continue;
            }
            let content_type = field
                .content_type()
                .filter(|content_type| is_audio_type(content_type))
                .ok_or_else(|| {
                    AppError::new(ProblemCode::UnsupportedMediaType)
                        .with_detail("the file is not audio/*")
                })?
                .to_owned();
            let mut bytes = Vec::new();
            while let Some(chunk) = field
                .chunk()
                .await
                .map_err(|error| multipart_error(&error))?
            {
                if bytes.len() + chunk.len() > AUDIO_MAX_BYTES {
                    return Err(AppError::new(ProblemCode::PayloadTooLarge));
                }
                bytes.extend_from_slice(&chunk);
            }
            if bytes.is_empty() {
                return Err(AppError::invalid_field("file", "length"));
            }
            return Ok(Self {
                content_type,
                bytes: Bytes::from(bytes),
            });
        }
        Err(AppError::invalid_field("file", "required"))
    }
}

impl OperationInput for AudioUpload {
    fn operation_input(ctx: &mut GenContext, operation: &mut Operation) {
        let schema = json_schema!({
            "type": "object",
            "required": ["file"],
            "properties": {
                "file": {
                    "type": "string",
                    "format": "binary",
                    "description": "The audio, any `audio/*` type, stored and served as sent.",
                },
            },
        });
        set_body(
            ctx,
            operation,
            RequestBody {
                description: Some(
                    "The audio file, uploaded or recorded in the browser, as the `file` part."
                        .to_owned(),
                ),
                content: [(
                    "multipart/form-data".to_owned(),
                    MediaType {
                        schema: Some(SchemaObject {
                            json_schema: schema,
                            example: None,
                            external_docs: None,
                        }),
                        ..MediaType::default()
                    },
                )]
                .into_iter()
                .collect(),
                required: true,
                extensions: [].into_iter().collect(),
            },
        );
    }

    fn inferred_early_responses(
        ctx: &mut GenContext,
        _operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        vec![
            early(
                ctx,
                413,
                "The file is larger than 10 MiB (`payload_too_large`).",
            ),
            early(
                ctx,
                415,
                "The body is not `multipart/form-data`, or the file is not `audio/*` \
                 (`unsupported_media_type`).",
            ),
            early(ctx, 422, "No `file` part (`validation_failed`)."),
        ]
    }
}
