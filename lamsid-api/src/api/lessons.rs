use aide::axum::{
    ApiRouter,
    routing::{get_with, post_with, put_with},
};
use axum::{Json, response::NoContent};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{
    AppState, TAG_AUTHORING, TAG_CATALOGUE,
    elements::ElementResponse,
    error::AppError,
    extract::{AdminRole, ApiPath, Session, ValidJson},
    not_implemented,
    respond::{Created, OperationDocs},
    sections::SectionPath,
};

/// A new lesson goes after the section's last one.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CreateLessonRequest {
    #[validate(length(min = 1, max = 200))]
    pub title: String,
}

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLessonRequest {
    #[validate(length(min = 1, max = 200))]
    pub title: String,
}

/// A lesson: a page of elements, in order.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LessonResponse {
    pub id: Uuid,
    pub section_id: Uuid,
    pub course_id: Uuid,
    pub title: String,
    pub elements: Vec<ElementResponse>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LessonOutlineResponse {
    pub id: Uuid,
    pub title: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LessonPath {
    pub lesson_id: Uuid,
}

/// Every element of the lesson, each once, in the new order.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateElementOrderRequest {
    #[validate(length(min = 1))]
    pub element_ids: Vec<Uuid>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/sections/{sectionId}/lessons",
            post_with(create_lesson, |op| {
                op.id("createLesson")
                    .tag(TAG_AUTHORING)
                    .summary("Add a lesson to a section")
            }),
        )
        .api_route(
            "/v1/lessons/{lessonId}",
            get_with(get_lesson, |op| {
                op.id("getLesson")
                    .tag(TAG_CATALOGUE)
                    .summary("Get a lesson and its elements")
            })
            .put_with(update_lesson, |op| {
                op.id("updateLesson")
                    .tag(TAG_AUTHORING)
                    .summary("Rename a lesson")
            })
            .delete_with(delete_lesson, |op| {
                op.id("deleteLesson")
                    .tag(TAG_AUTHORING)
                    .summary("Delete a lesson")
                    .description(
                        "Deletes its elements and their audio too. Answers `204` when the lesson \
                         is already gone.",
                    )
                    .problem(404, "The identifier is malformed (`not_found`).")
                    .problem(
                        409,
                        "An element of the lesson is the source or a choice of a question \
                         (`element_in_use`).",
                    )
            }),
        )
        .api_route(
            "/v1/lessons/{lessonId}/element-order",
            put_with(update_element_order, |op| {
                op.id("updateElementOrder")
                    .tag(TAG_AUTHORING)
                    .summary("Reorder the elements of a lesson")
                    .description(
                        "`elementIds` must list every element of the lesson exactly once, or the \
                         request fails with `422`.",
                    )
            }),
        )
}

async fn create_lesson(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<SectionPath>,
    ValidJson(_body): ValidJson<CreateLessonRequest>,
) -> Result<Created<LessonResponse>, AppError> {
    not_implemented().await
}

async fn get_lesson(
    _session: Session,
    ApiPath(_path): ApiPath<LessonPath>,
) -> Result<Json<LessonResponse>, AppError> {
    not_implemented().await
}

async fn update_lesson(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<LessonPath>,
    ValidJson(_body): ValidJson<UpdateLessonRequest>,
) -> Result<Json<LessonResponse>, AppError> {
    not_implemented().await
}

async fn delete_lesson(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<LessonPath>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}

async fn update_element_order(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<LessonPath>,
    ValidJson(_body): ValidJson<UpdateElementOrderRequest>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}
