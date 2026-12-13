use aide::axum::{
    ApiRouter,
    routing::{get_with, post_with, put_with},
};
use axum::{Json, extract::State, response::NoContent};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{
    AppState, TAG_AUTHORING, TAG_CATALOGUE,
    content::{
        AudioScope, Child, Parent, audio_keys_below, load_lesson_elements, lock_for_append,
        reorder, visible_course_of,
    },
    elements::ElementResponse,
    error::AppError,
    extract::{AdminRole, ApiPath, Session, ValidJson},
    respond::{Created, OperationDocs},
    sections::{SectionPath, element_in_use},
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
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<SectionPath>,
    ValidJson(body): ValidJson<CreateLessonRequest>,
) -> Result<Created<LessonResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let (course_id, position) = lock_for_append(&mut tx, Child::Lesson, path.section_id).await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO lessons (section_id, course_id, position, title) \
         VALUES ($1, $2, $3, $4) RETURNING id",
    )
    .bind(path.section_id)
    .bind(course_id)
    .bind(position)
    .bind(&body.title)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    tracing::debug!(lesson_id = %id, section_id = %path.section_id, "lesson created");
    Ok(Created {
        location: format!("/v1/lessons/{id}"),
        body: LessonResponse {
            id,
            section_id: path.section_id,
            course_id,
            title: body.title,
            elements: Vec::new(),
        },
    })
}

async fn get_lesson(
    State(state): State<AppState>,
    session: Session,
    ApiPath(path): ApiPath<LessonPath>,
) -> Result<Json<LessonResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    visible_course_of(&mut tx, Parent::Lesson, path.lesson_id, session.role)
        .await?
        .ok_or_else(AppError::not_found)?;
    let lesson = load_lesson(&mut tx, path.lesson_id).await?;
    tx.commit().await?;
    Ok(Json(lesson))
}

async fn load_lesson(
    conn: &mut sqlx::PgConnection,
    lesson_id: Uuid,
) -> Result<LessonResponse, AppError> {
    let lesson: Option<(Uuid, Uuid, String)> =
        sqlx::query_as("SELECT section_id, course_id, title FROM lessons WHERE id = $1")
            .bind(lesson_id)
            .fetch_optional(&mut *conn)
            .await?;
    let (section_id, course_id, title) = lesson.ok_or_else(AppError::not_found)?;
    let elements = load_lesson_elements(conn, &[lesson_id])
        .await?
        .remove(&lesson_id)
        .unwrap_or_default();
    Ok(LessonResponse {
        id: lesson_id,
        section_id,
        course_id,
        title,
        elements,
    })
}

async fn update_lesson(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<LessonPath>,
    ValidJson(body): ValidJson<UpdateLessonRequest>,
) -> Result<Json<LessonResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query("UPDATE lessons SET title = $2 WHERE id = $1")
        .bind(path.lesson_id)
        .bind(&body.title)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if updated == 0 {
        return Err(AppError::not_found());
    }
    let lesson = load_lesson(&mut tx, path.lesson_id).await?;
    tx.commit().await?;
    Ok(Json(lesson))
}

async fn delete_lesson(
    State(state): State<AppState>,
    session: Session<AdminRole>,
    ApiPath(path): ApiPath<LessonPath>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    let audio_keys = audio_keys_below(&mut tx, AudioScope::Lesson, path.lesson_id).await?;
    let deleted = sqlx::query("DELETE FROM lessons WHERE id = $1")
        .bind(path.lesson_id)
        .execute(&mut *tx)
        .await
        .map_err(element_in_use)?
        .rows_affected();
    tx.commit().await.map_err(element_in_use)?;
    if deleted > 0 {
        tracing::info!(lesson_id = %path.lesson_id, user_id = %session.user_id, "lesson deleted");
        state.audio.delete_quietly(&audio_keys).await;
    }
    Ok(NoContent)
}

async fn update_element_order(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<LessonPath>,
    ValidJson(body): ValidJson<UpdateElementOrderRequest>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    reorder(
        &mut tx,
        Child::Element,
        path.lesson_id,
        &body.element_ids,
        "elementIds",
    )
    .await?;
    tx.commit().await?;
    Ok(NoContent)
}
