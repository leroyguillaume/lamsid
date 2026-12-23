use aide::{
    OperationOutput,
    generate::GenContext,
    openapi::{MediaType, Operation, Response, SchemaObject, StatusCode as ApiStatusCode},
};
use axum::{
    Json,
    extract::rejection::{JsonRejection, PathRejection, QueryRejection},
    http::{HeaderValue, StatusCode, header},
    response::IntoResponse,
};
use schemars::JsonSchema;
use serde::Serialize;
use validator::{ValidationErrors, ValidationErrorsKind};

/// Stable, machine-readable identifier of a problem. Clients branch on it,
/// never on `title` or `detail`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ProblemCode {
    MalformedRequest,
    NotAuthenticated,
    InvalidCredentials,
    Forbidden,
    EmailNotVerified,
    NotFound,
    EmailTaken,
    EmailAlreadyVerified,
    SuperAdminLocked,
    KindNotAllowed,
    ElementInUse,
    PayloadTooLarge,
    UnsupportedMediaType,
    ValidationFailed,
    VerificationCodeInvalid,
    VerificationCodeExpired,
    OidcSignInExpired,
    OidcEmailMissing,
    TooManyRequests,
    InternalError,
    NotImplemented,
    EmailDeliveryFailed,
    OidcProviderFailed,
}

impl ProblemCode {
    #[must_use]
    pub fn status(self) -> StatusCode {
        match self {
            Self::MalformedRequest => StatusCode::BAD_REQUEST,
            Self::NotAuthenticated | Self::InvalidCredentials => StatusCode::UNAUTHORIZED,
            Self::Forbidden | Self::EmailNotVerified => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::EmailTaken
            | Self::EmailAlreadyVerified
            | Self::SuperAdminLocked
            | Self::KindNotAllowed
            | Self::ElementInUse => StatusCode::CONFLICT,
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::UnsupportedMediaType => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::ValidationFailed
            | Self::VerificationCodeInvalid
            | Self::VerificationCodeExpired
            | Self::OidcSignInExpired
            | Self::OidcEmailMissing => StatusCode::UNPROCESSABLE_ENTITY,
            Self::TooManyRequests => StatusCode::TOO_MANY_REQUESTS,
            Self::InternalError => StatusCode::INTERNAL_SERVER_ERROR,
            Self::NotImplemented => StatusCode::NOT_IMPLEMENTED,
            Self::EmailDeliveryFailed | Self::OidcProviderFailed => StatusCode::BAD_GATEWAY,
        }
    }
}

/// An error, as RFC 9457 `application/problem+json`. `type` is always
/// omitted, which RFC 9457 reads as `about:blank`: `code` identifies the
/// problem.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[schemars(extend("example" = serde_json::json!({
    "title": "Unprocessable Entity",
    "status": 422,
    "code": "validation_failed",
    "errors": [{ "field": "choices[1].text", "code": "length" }],
})))]
pub struct Problem {
    /// The reason phrase of `status`.
    pub title: String,
    pub status: u16,
    pub code: ProblemCode,
    /// A human-readable explanation of this occurrence, in English.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// The fields that failed validation, for `validation_failed`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub errors: Vec<FieldError>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FieldError {
    /// Path of the field in the request, as sent: `title`, `choices[1].text`.
    pub field: String,
    /// The rule the value breaks: `length`, `range`, `email`, …
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// The error every handler and extractor returns; it renders as a [`Problem`].
#[derive(Debug)]
pub struct AppError {
    code: ProblemCode,
    detail: Option<String>,
    errors: Vec<FieldError>,
    retry_after_seconds: Option<u64>,
}

impl AppError {
    #[must_use]
    pub fn new(code: ProblemCode) -> Self {
        Self {
            code,
            detail: None,
            errors: Vec::new(),
            retry_after_seconds: None,
        }
    }

    /// Sends `Retry-After`, the seconds to wait before trying again.
    #[must_use]
    pub fn with_retry_after(mut self, seconds: u64) -> Self {
        self.retry_after_seconds = Some(seconds);
        self
    }

    #[must_use]
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    #[must_use]
    pub fn not_found() -> Self {
        Self::new(ProblemCode::NotFound)
    }

    /// A `validation_failed` problem about one field of the request.
    #[must_use]
    pub fn invalid_field(field: impl Into<String>, code: &str) -> Self {
        Self {
            errors: vec![FieldError {
                field: field.into(),
                code: code.to_owned(),
                message: None,
            }],
            ..Self::new(ProblemCode::ValidationFailed)
        }
    }

    /// An `internal_error`, logged here with its cause, which the client
    /// never sees.
    #[must_use]
    pub fn internal(error: &(dyn std::error::Error + 'static)) -> Self {
        tracing::error!(error = %ErrorChain(error), "request failed");
        Self::new(ProblemCode::InternalError)
    }

    #[must_use]
    pub fn code(&self) -> ProblemCode {
        self.code
    }
}

/// Renders an error with its causes, as `anyhow`'s `{:#}` does.
struct ErrorChain<'a>(&'a (dyn std::error::Error + 'static));

impl std::fmt::Display for ErrorChain<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)?;
        let mut source = self.0.source();
        while let Some(error) = source {
            write!(f, ": {error}")?;
            source = error.source();
        }
        Ok(())
    }
}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        Self::internal(&error)
    }
}

impl From<anyhow::Error> for AppError {
    fn from(error: anyhow::Error) -> Self {
        Self::internal(error.as_ref())
    }
}

/// The name of the constraint a database error violates, if it is one.
#[must_use]
pub fn violated_constraint(error: &sqlx::Error) -> Option<&str> {
    error
        .as_database_error()
        .and_then(|error| error.constraint())
}

impl IntoResponse for AppError {
    fn into_response(self) -> axum::response::Response {
        let status = self.code.status();
        let problem = Problem {
            title: status.canonical_reason().unwrap_or_default().to_owned(),
            status: status.as_u16(),
            code: self.code,
            detail: self.detail,
            errors: self.errors,
        };
        let mut response = (
            status,
            [(header::CONTENT_TYPE, PROBLEM_CONTENT_TYPE)],
            Json(problem),
        )
            .into_response();
        if let Some(seconds) = self.retry_after_seconds {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from(seconds));
        }
        response
    }
}

pub const PROBLEM_CONTENT_TYPE: &str = "application/problem+json";

/// The documentation of a problem response.
pub fn problem_response(ctx: &mut GenContext, description: &str) -> Response {
    Response {
        description: description.to_owned(),
        content: [(
            PROBLEM_CONTENT_TYPE.to_owned(),
            MediaType {
                schema: Some(SchemaObject {
                    json_schema: ctx.schema.subschema_for::<Problem>(),
                    example: None,
                    external_docs: None,
                }),
                ..MediaType::default()
            },
        )]
        .into_iter()
        .collect(),
        ..Response::default()
    }
}

impl OperationOutput for AppError {
    type Inner = Problem;

    fn operation_response(ctx: &mut GenContext, _operation: &mut Operation) -> Option<Response> {
        Some(problem_response(ctx, "A problem."))
    }

    fn inferred_responses(
        ctx: &mut GenContext,
        _operation: &mut Operation,
    ) -> Vec<(Option<ApiStatusCode>, Response)> {
        vec![(
            None,
            problem_response(ctx, "Any other failure, `internal_error` among them."),
        )]
    }
}

impl From<ValidationErrors> for AppError {
    fn from(errors: ValidationErrors) -> Self {
        let mut fields = Vec::new();
        collect_field_errors(&errors, "", &mut fields);
        Self {
            errors: fields,
            ..Self::new(ProblemCode::ValidationFailed)
        }
    }
}

fn collect_field_errors(errors: &ValidationErrors, prefix: &str, out: &mut Vec<FieldError>) {
    for (field, kind) in errors.errors() {
        let path = if field == "__all__" {
            prefix.to_owned()
        } else if prefix.is_empty() {
            to_camel_case(field)
        } else {
            format!("{prefix}.{}", to_camel_case(field))
        };
        match kind {
            ValidationErrorsKind::Field(field_errors) => {
                out.extend(field_errors.iter().map(|error| FieldError {
                    field: path.clone(),
                    code: error.code.to_string(),
                    message: error.message.as_ref().map(ToString::to_string),
                }));
            }
            ValidationErrorsKind::Struct(nested) => collect_field_errors(nested, &path, out),
            ValidationErrorsKind::List(items) => {
                for (index, nested) in items {
                    collect_field_errors(nested, &format!("{path}[{index}]"), out);
                }
            }
        }
    }
}

fn to_camel_case(snake: &str) -> String {
    let mut camel = String::with_capacity(snake.len());
    let mut upper = false;
    for c in snake.chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            camel.extend(c.to_uppercase());
            upper = false;
        } else {
            camel.push(c);
        }
    }
    camel
}

impl From<JsonRejection> for AppError {
    fn from(rejection: JsonRejection) -> Self {
        let code = match rejection {
            JsonRejection::JsonDataError(_) => ProblemCode::ValidationFailed,
            JsonRejection::MissingJsonContentType(_) => ProblemCode::UnsupportedMediaType,
            _ => ProblemCode::MalformedRequest,
        };
        Self::new(code).with_detail(rejection.body_text())
    }
}

impl From<QueryRejection> for AppError {
    fn from(rejection: QueryRejection) -> Self {
        Self::new(ProblemCode::MalformedRequest).with_detail(rejection.body_text())
    }
}

/// An identifier that does not parse names no resource.
impl From<PathRejection> for AppError {
    fn from(_: PathRejection) -> Self {
        Self::new(ProblemCode::NotFound)
    }
}

#[cfg(test)]
mod tests {
    use validator::Validate;

    use super::*;

    #[derive(Validate)]
    struct Inner {
        #[validate(length(min = 1))]
        display_text: String,
    }

    #[derive(Validate)]
    struct Outer {
        #[validate(nested)]
        choices: Vec<Inner>,
    }

    #[test]
    fn reports_nested_fields_with_their_wire_path() {
        let outer = Outer {
            choices: vec![
                Inner {
                    display_text: "a".to_owned(),
                },
                Inner {
                    display_text: String::new(),
                },
            ],
        };
        let error = AppError::from(outer.validate().unwrap_err());
        assert_eq!(error.code, ProblemCode::ValidationFailed);
        assert_eq!(error.errors.len(), 1);
        assert_eq!(error.errors[0].field, "choices[1].displayText");
        assert_eq!(error.errors[0].code, "length");
    }
}
