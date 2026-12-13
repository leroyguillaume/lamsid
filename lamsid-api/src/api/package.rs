use aide::axum::{ApiRouter, routing::get_with};
use axum::{Json, extract::State};
use schemars::JsonSchema;
use serde::Serialize;
use uuid::Uuid;

use super::{
    AppState, TAG_OFFLINE,
    content::{load_lesson_elements, load_section_questions, visible_course},
    courses::{CoursePath, CourseResponse},
    elements::AudioResponse,
    error::AppError,
    extract::{ApiPath, Session},
    lessons::LessonResponse,
    questions::QuestionResponse,
};

/// Everything a course holds, to store on the device and use offline.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CoursePackageResponse {
    /// Equal to the course's `packageVersion` when the package was built.
    pub version: i64,
    pub course: CourseResponse,
    pub sections: Vec<PackageSectionResponse>,
    /// Every audio the package refers to, to download alongside it.
    pub audios: Vec<AudioResponse>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PackageSectionResponse {
    pub id: Uuid,
    pub title: String,
    pub lessons: Vec<LessonResponse>,
    /// The quiz, with its correct answers.
    pub questions: Vec<QuestionResponse>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new().api_route(
        "/v1/courses/{courseId}/package",
        get_with(get_course_package, |op| {
            op.id("getCoursePackage")
                .tag(TAG_OFFLINE)
                .summary("Download a course for offline use")
                .description(
                    "The whole course in one document, correct answers included; the audio files \
                     it lists are fetched from `/v1/audios/{audioId}`. A user gets a `404` for a \
                     course that is not `published`.",
                )
        }),
    )
}

async fn get_course_package(
    State(state): State<AppState>,
    session: Session,
    ApiPath(path): ApiPath<CoursePath>,
) -> Result<Json<CoursePackageResponse>, AppError> {
    // One snapshot, so that the version matches the content read after it.
    let mut tx = state.pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    let course = visible_course(&mut tx, path.course_id, session.role)
        .await?
        .ok_or_else(AppError::not_found)?;
    let sections: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT id, title FROM sections WHERE course_id = $1 ORDER BY position")
            .bind(course.id)
            .fetch_all(&mut *tx)
            .await?;
    let lessons: Vec<(Uuid, Uuid, String)> = sqlx::query_as(
        "SELECT section_id, id, title FROM lessons WHERE course_id = $1 \
         ORDER BY section_id, position",
    )
    .bind(course.id)
    .fetch_all(&mut *tx)
    .await?;
    let lesson_ids: Vec<Uuid> = lessons.iter().map(|(_, id, _)| *id).collect();
    let section_ids: Vec<Uuid> = sections.iter().map(|(id, _)| *id).collect();
    let mut elements = load_lesson_elements(&mut tx, &lesson_ids).await?;
    let mut questions = load_section_questions(&mut tx, &section_ids).await?;
    let audios: Vec<(Uuid, String, i64)> = sqlx::query_as(
        "SELECT id, content_type, byte_size FROM audios WHERE course_id = $1 ORDER BY id",
    )
    .bind(course.id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;

    let course_id = course.id;
    let version = course.content_version;
    let sections = sections
        .into_iter()
        .map(|(section_id, title)| PackageSectionResponse {
            id: section_id,
            title,
            lessons: lessons
                .iter()
                .filter(|(parent, _, _)| *parent == section_id)
                .map(|(_, lesson_id, title)| LessonResponse {
                    id: *lesson_id,
                    section_id,
                    course_id,
                    title: title.clone(),
                    elements: elements.remove(lesson_id).unwrap_or_default(),
                })
                .collect(),
            questions: questions.remove(&section_id).unwrap_or_default(),
        })
        .collect();
    tracing::debug!(%course_id, version, "package built");
    Ok(Json(CoursePackageResponse {
        version,
        course: course.into(),
        sections,
        audios: audios
            .into_iter()
            .map(|(id, content_type, byte_size)| AudioResponse {
                id,
                content_type,
                byte_size: u64::try_from(byte_size).unwrap_or_default(),
            })
            .collect(),
    }))
}
