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
        AudioScope, Child, Parent, audio_keys_below, load_section_questions, lock_for_append,
        reorder, visible_course_of,
    },
    courses::CoursePath,
    error::{AppError, ProblemCode, violated_constraint},
    extract::{AdminRole, ApiPath, Session, ValidJson},
    lessons::LessonOutlineResponse,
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
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<CoursePath>,
    ValidJson(body): ValidJson<CreateSectionRequest>,
) -> Result<Created<SectionResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let (course_id, position) = lock_for_append(&mut tx, Child::Section, path.course_id).await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO sections (course_id, position, title) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(course_id)
    .bind(position)
    .bind(&body.title)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    tracing::debug!(section_id = %id, %course_id, "section created");
    Ok(Created {
        location: format!("/v1/sections/{id}"),
        body: SectionResponse {
            id,
            course_id,
            title: body.title,
            lessons: Vec::new(),
            questions: Vec::new(),
        },
    })
}

async fn get_section(
    State(state): State<AppState>,
    session: Session,
    ApiPath(path): ApiPath<SectionPath>,
) -> Result<Json<SectionResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    visible_course_of(&mut tx, Parent::Section, path.section_id, session.role)
        .await?
        .ok_or_else(AppError::not_found)?;
    let section = load_section(&mut tx, path.section_id).await?;
    tx.commit().await?;
    Ok(Json(section))
}

async fn load_section(
    conn: &mut sqlx::PgConnection,
    section_id: Uuid,
) -> Result<SectionResponse, AppError> {
    let section: Option<(Uuid, String)> =
        sqlx::query_as("SELECT course_id, title FROM sections WHERE id = $1")
            .bind(section_id)
            .fetch_optional(&mut *conn)
            .await?;
    let (course_id, title) = section.ok_or_else(AppError::not_found)?;
    let lessons: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT id, title FROM lessons WHERE section_id = $1 ORDER BY position")
            .bind(section_id)
            .fetch_all(&mut *conn)
            .await?;
    let questions = load_section_questions(conn, &[section_id])
        .await?
        .remove(&section_id)
        .unwrap_or_default();
    Ok(SectionResponse {
        id: section_id,
        course_id,
        title,
        lessons: lessons
            .into_iter()
            .map(|(id, title)| LessonOutlineResponse { id, title })
            .collect(),
        questions,
    })
}

async fn update_section(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<SectionPath>,
    ValidJson(body): ValidJson<UpdateSectionRequest>,
) -> Result<Json<SectionResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query("UPDATE sections SET title = $2 WHERE id = $1")
        .bind(path.section_id)
        .bind(&body.title)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if updated == 0 {
        return Err(AppError::not_found());
    }
    let section = load_section(&mut tx, path.section_id).await?;
    tx.commit().await?;
    Ok(Json(section))
}

async fn delete_section(
    State(state): State<AppState>,
    session: Session<AdminRole>,
    ApiPath(path): ApiPath<SectionPath>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    let audio_keys = audio_keys_below(&mut tx, AudioScope::Section, path.section_id).await?;
    let deleted = sqlx::query("DELETE FROM sections WHERE id = $1")
        .bind(path.section_id)
        .execute(&mut *tx)
        .await
        .map_err(element_in_use)?
        .rows_affected();
    tx.commit().await.map_err(element_in_use)?;
    if deleted > 0 {
        tracing::info!(section_id = %path.section_id, user_id = %session.user_id, "section deleted");
        state.audio.delete_quietly(&audio_keys).await;
    }
    Ok(NoContent)
}

/// Maps the failure to delete an element a question still uses.
#[must_use]
pub fn element_in_use(error: sqlx::Error) -> AppError {
    match violated_constraint(&error) {
        Some("questions_source_element_fkey" | "choices_element_fkey") => {
            AppError::new(ProblemCode::ElementInUse)
        }
        _ => AppError::from(error),
    }
}

async fn update_lesson_order(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<SectionPath>,
    ValidJson(body): ValidJson<UpdateLessonOrderRequest>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    reorder(
        &mut tx,
        Child::Lesson,
        path.section_id,
        &body.lesson_ids,
        "lessonIds",
    )
    .await?;
    tx.commit().await?;
    Ok(NoContent)
}

async fn update_question_order(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<SectionPath>,
    ValidJson(body): ValidJson<UpdateQuestionOrderRequest>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    reorder(
        &mut tx,
        Child::Question,
        path.section_id,
        &body.question_ids,
        "questionIds",
    )
    .await?;
    tx.commit().await?;
    Ok(NoContent)
}
