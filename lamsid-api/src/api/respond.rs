//! Response types and documentation helpers shared by the route modules.

use aide::{
    OperationOutput,
    generate::{GenContext, in_context},
    openapi::{
        Header, MediaType, Operation, ParameterSchemaOrContent, ReferenceOr, Response,
        SchemaObject, StatusCode,
    },
    transform::TransformOperation,
};
use axum::{
    Json,
    body::Bytes,
    http::{HeaderValue, StatusCode as HttpStatusCode, header},
    response::IntoResponse,
};
use schemars::{JsonSchema, json_schema};
use serde::Serialize;

use super::{error::problem_response, extract::SESSION_COOKIE};

/// `201 Created`, with the path of the new resource in `Location` and its
/// representation in the body.
pub struct Created<T> {
    pub location: String,
    pub body: T,
}

impl<T: Serialize> IntoResponse for Created<T> {
    fn into_response(self) -> axum::response::Response {
        (
            HttpStatusCode::CREATED,
            [(header::LOCATION, self.location)],
            Json(self.body),
        )
            .into_response()
    }
}

impl<T: JsonSchema> OperationOutput for Created<T> {
    type Inner = T;

    fn operation_response(ctx: &mut GenContext, operation: &mut Operation) -> Option<Response> {
        let mut response = Json::<T>::operation_response(ctx, operation)?;
        "Created.".clone_into(&mut response.description);
        response.headers.insert(
            "Location".to_owned(),
            ReferenceOr::Item(string_header(
                "Path of the new resource under the API root, such as `/v1/courses/{courseId}`.",
            )),
        );
        Some(response)
    }

    fn inferred_responses(
        ctx: &mut GenContext,
        operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        Self::operation_response(ctx, operation)
            .into_iter()
            .map(|response| (Some(StatusCode::Code(201)), response))
            .collect()
    }
}

/// The bytes of an audio file, served with the type it was uploaded with.
pub struct AudioFile {
    pub content_type: String,
    pub bytes: Bytes,
}

impl IntoResponse for AudioFile {
    fn into_response(self) -> axum::response::Response {
        let content_type = HeaderValue::from_str(&self.content_type)
            .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
        (
            [
                (header::CONTENT_TYPE, content_type),
                (
                    header::CACHE_CONTROL,
                    HeaderValue::from_static(AUDIO_CACHE_CONTROL),
                ),
            ],
            self.bytes,
        )
            .into_response()
    }
}

/// An audio is never modified: replacing it gives it a new id.
const AUDIO_CACHE_CONTROL: &str = "private, max-age=31536000, immutable";

impl OperationOutput for AudioFile {
    type Inner = Self;

    fn operation_response(_ctx: &mut GenContext, _operation: &mut Operation) -> Option<Response> {
        Some(Response {
            description: "The audio, with the `Content-Type` it was uploaded with.".to_owned(),
            headers: [(
                "Cache-Control".to_owned(),
                ReferenceOr::Item(string_header(
                    "`private, max-age=31536000, immutable`: an audio never changes.",
                )),
            )]
            .into_iter()
            .collect(),
            content: [(
                "audio/*".to_owned(),
                MediaType {
                    schema: Some(SchemaObject {
                        json_schema: json_schema!({ "type": "string", "format": "binary" }),
                        example: None,
                        external_docs: None,
                    }),
                    ..MediaType::default()
                },
            )]
            .into_iter()
            .collect(),
            ..Response::default()
        })
    }

    fn inferred_responses(
        ctx: &mut GenContext,
        operation: &mut Operation,
    ) -> Vec<(Option<StatusCode>, Response)> {
        Self::operation_response(ctx, operation)
            .into_iter()
            .map(|response| (Some(StatusCode::Code(200)), response))
            .collect()
    }
}

fn string_header(description: &str) -> Header {
    Header {
        description: Some(description.to_owned()),
        style: aide::openapi::HeaderStyle::Simple,
        required: true,
        deprecated: None,
        format: ParameterSchemaOrContent::Schema(SchemaObject {
            json_schema: json_schema!({ "type": "string" }),
            example: None,
            external_docs: None,
        }),
        example: None,
        examples: [].into_iter().collect(),
        extensions: [].into_iter().collect(),
    }
}

/// Documentation additions the route modules chain on an operation.
pub trait OperationDocs {
    /// Documents a problem the handler itself may answer, besides those its
    /// extractors already document.
    #[must_use]
    fn problem(self, status: u16, description: &str) -> Self;

    /// Documents the `Set-Cookie` header of the response with `status`.
    #[must_use]
    fn sets_session_cookie(self, status: u16, description: &str) -> Self;
}

impl OperationDocs for TransformOperation<'_> {
    fn problem(mut self, status: u16, description: &str) -> Self {
        let response = in_context(|ctx| problem_response(ctx, description));
        self.inner_mut()
            .responses
            .get_or_insert_default()
            .responses
            .insert(StatusCode::Code(status), ReferenceOr::Item(response));
        self
    }

    fn sets_session_cookie(mut self, status: u16, description: &str) -> Self {
        let description = format!("`{SESSION_COOKIE}`: {description}");
        if let Some(ReferenceOr::Item(response)) = self
            .inner_mut()
            .responses
            .get_or_insert_default()
            .responses
            .get_mut(&StatusCode::Code(status))
        {
            response.headers.insert(
                "Set-Cookie".to_owned(),
                ReferenceOr::Item(string_header(&description)),
            );
        }
        self
    }
}
