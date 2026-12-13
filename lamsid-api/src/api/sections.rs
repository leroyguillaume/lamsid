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
    courses::CoursePath,
    error::AppError,
    extract::{AdminRole, ApiPath, Session, ValidJson},
    lessons::LessonOutlineResponse,
    not_implemented,
    questions::QuestionResponse,
    respond::{Created, OperationDocs},
};

/// A new section goes after the course's last one.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CreateSectionRequest {
    #[validate(length(min = 1, max = 200))]
    pub title: String,
}

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSectionRequest {
    #[validate(length(min = 1, max = 200))]
    pub title: String,
}

/// A section: its lessons, in order, then its quiz.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SectionResponse {
    pub id: Uuid,
    pub course_id: Uuid,
    pub title: String,
    pub lessons: Vec<LessonOutlineResponse>,
    /// The quiz, in the order the admin set; clients shuffle the questions
    /// and their choices at each attempt.
    pub questions: Vec<QuestionResponse>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SectionPath {
    pub section_id: Uuid,
}

/// Every lesson of the section, each once, in the new order.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLessonOrderRequest {
    #[validate(length(min = 1))]
    pub lesson_ids: Vec<Uuid>,
}

/// Every question of the section's quiz, each once, in the new order.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateQuestionOrderRequest {
    #[validate(length(min = 1))]
    pub question_ids: Vec<Uuid>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/courses/{courseId}/sections",
            post_with(create_section, |op| {
                op.id("createSection")
                    .tag(TAG_AUTHORING)
                    .summary("Add a section to a course")
            }),
        )
        .api_route(
            "/v1/sections/{sectionId}",
            get_with(get_section, |op| {
                op.id("getSection")
                    .tag(TAG_CATALOGUE)
                    .summary("Get a section, its lessons and its quiz")
                    .description(
                        "The quiz comes with its correct answers: the client scores an attempt \
                         itself, online or offline.",
                    )
            })
            .put_with(update_section, |op| {
                op.id("updateSection")
                    .tag(TAG_AUTHORING)
                    .summary("Rename a section")
            })
            .delete_with(delete_section, |op| {
                op.id("deleteSection")
                    .tag(TAG_AUTHORING)
                    .summary("Delete a section")
                    .description(
                        "Deletes its lessons and its quiz too. Answers `204` when the section \
                         is already gone. Attempts at its quiz are kept, with the XP they earned.",
                    )
                    .problem(404, "The identifier is malformed (`not_found`).")
                    .problem(
                        409,
                        "An element of the section is the source or a choice of a question in \
                         another section (`element_in_use`).",
                    )
            }),
        )
        .api_route(
            "/v1/sections/{sectionId}/lesson-order",
            put_with(update_lesson_order, |op| {
                op.id("updateLessonOrder")
                    .tag(TAG_AUTHORING)
                    .summary("Reorder the lessons of a section")
                    .description(
                        "`lessonIds` must list every lesson of the section exactly once, or the \
                         request fails with `422`.",
                    )
            }),
        )
        .api_route(
            "/v1/sections/{sectionId}/question-order",
            put_with(update_question_order, |op| {
                op.id("updateQuestionOrder")
                    .tag(TAG_AUTHORING)
                    .summary("Reorder the questions of a section's quiz")
                    .description(
                        "`questionIds` must list every question of the quiz exactly once, or \
                         the request fails with `422`.",
                    )
            }),
        )
}

async fn create_section(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<CoursePath>,
    ValidJson(_body): ValidJson<CreateSectionRequest>,
) -> Result<Created<SectionResponse>, AppError> {
    not_implemented().await
}

async fn get_section(
    _session: Session,
    ApiPath(_path): ApiPath<SectionPath>,
) -> Result<Json<SectionResponse>, AppError> {
    not_implemented().await
}

async fn update_section(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<SectionPath>,
    ValidJson(_body): ValidJson<UpdateSectionRequest>,
) -> Result<Json<SectionResponse>, AppError> {
    not_implemented().await
}

async fn delete_section(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<SectionPath>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}

async fn update_lesson_order(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<SectionPath>,
    ValidJson(_body): ValidJson<UpdateLessonOrderRequest>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}

async fn update_question_order(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<SectionPath>,
    ValidJson(_body): ValidJson<UpdateQuestionOrderRequest>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}
