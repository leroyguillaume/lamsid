use aide::axum::{
    ApiRouter,
    routing::{get_with, put_with},
};
use axum::{Json, extract::State, response::NoContent};
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sqlx::AssertSqlSafe;
use uuid::Uuid;
use validator::{Validate, ValidationError};

use super::{
    AppState, TAG_AUTHORING, TAG_CATALOGUE,
    content::{
        AudioScope, COURSE_COLUMNS, Child, CourseRow, audio_keys_below, lock_course_order, reorder,
        reorder_courses, sees_drafts, visible_course,
    },
    error::{AppError, ProblemCode, violated_constraint},
    extract::{AdminRole, ApiPath, ListQuery, Session, ValidJson},
    lessons::LessonOutlineResponse,
    pagination::Page,
    respond::{Created, OperationDocs},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum CourseKind {
    Arabic,
    Islam,
}

/// The kind of Arabic an `arabic` course teaches.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum ArabicVariant {
    Literary,
    Darija,
}

/// Users see `published` courses only.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum CourseStatus {
    Draft,
    Published,
}

/// A new course starts as a `draft`.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_create_variant))]
#[schemars(extend("example" = serde_json::json!({
    "kind": "arabic",
    "variant": "darija",
    "title": "La darija du quotidien",
    "description": "Les phrases de tous les jours, à l'oral.",
})))]
pub struct CreateCourseRequest {
    pub kind: CourseKind,
    /// Required for an `arabic` course, absent for an `islam` one.
    pub variant: Option<ArabicVariant>,
    #[validate(length(min = 1, max = 200))]
    pub title: String,
    #[validate(length(max = 2000))]
    pub description: String,
}

/// The whole course, `status` included. Changing `kind` fails while the
/// course holds an element the new kind does not allow.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_update_variant))]
pub struct UpdateCourseRequest {
    pub kind: CourseKind,
    /// Required for an `arabic` course, absent for an `islam` one.
    pub variant: Option<ArabicVariant>,
    #[validate(length(min = 1, max = 200))]
    pub title: String,
    #[validate(length(max = 2000))]
    pub description: String,
    pub status: CourseStatus,
}

fn check_variant(kind: CourseKind, variant: Option<ArabicVariant>) -> Result<(), ValidationError> {
    match (kind, variant) {
        (CourseKind::Arabic, Some(_)) | (CourseKind::Islam, None) => Ok(()),
        (CourseKind::Arabic, None) => Err(ValidationError::new("variant_required")),
        (CourseKind::Islam, Some(_)) => Err(ValidationError::new("variant_not_allowed")),
    }
}

fn check_create_variant(request: &CreateCourseRequest) -> Result<(), ValidationError> {
    check_variant(request.kind, request.variant)
}

fn check_update_variant(request: &UpdateCourseRequest) -> Result<(), ValidationError> {
    check_variant(request.kind, request.variant)
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CourseResponse {
    pub id: Uuid,
    pub kind: CourseKind,
    pub variant: Option<ArabicVariant>,
    pub title: String,
    pub description: String,
    pub status: CourseStatus,
    /// The version of the offline package: it changes whenever the content
    /// changes. A downloaded package with another version is out of date.
    pub package_version: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// A course and its outline: its sections, in order, with their lessons.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CourseDetailResponse {
    #[serde(flatten)]
    pub course: CourseResponse,
    pub sections: Vec<SectionOutlineResponse>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SectionOutlineResponse {
    pub id: Uuid,
    pub title: String,
    pub lessons: Vec<LessonOutlineResponse>,
    /// The number of questions in the section's quiz.
    pub question_count: u32,
}

#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CourseListQuery {
    pub kind: Option<CourseKind>,
    pub variant: Option<ArabicVariant>,
    /// Ignored for users, who see `published` courses only.
    pub status: Option<CourseStatus>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CoursePath {
    pub course_id: Uuid,
}

/// Every section of the course, each once, in the new order.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSectionOrderRequest {
    #[validate(length(min = 1))]
    pub section_ids: Vec<Uuid>,
}

/// Every course, drafts included, each once, in the new order.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCourseOrderRequest {
    #[validate(length(min = 1))]
    pub course_ids: Vec<Uuid>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/courses",
            get_with(list_courses, |op| {
                op.id("listCourses")
                    .tag(TAG_CATALOGUE)
                    .summary("List the courses")
                    .description(
                        "Users see the `published` courses; admins see every course and may \
                         filter on `status`. In the order the admins gave them.",
                    )
            })
            .post_with(create_course, |op| {
                op.id("createCourse")
                    .tag(TAG_AUTHORING)
                    .summary("Create a course")
                    .description("The new course comes last.")
            }),
        )
        .api_route(
            "/v1/course-order",
            put_with(update_course_order, |op| {
                op.id("updateCourseOrder")
                    .tag(TAG_AUTHORING)
                    .summary("Reorder the courses")
                    .description(
                        "`courseIds` must list every course, drafts included, exactly once, or \
                         the request fails with `422`.",
                    )
            }),
        )
        .api_route(
            "/v1/courses/{courseId}",
            get_with(get_course, |op| {
                op.id("getCourse")
                    .tag(TAG_CATALOGUE)
                    .summary("Get a course and its outline")
                    .description("A user gets a `404` for a course that is not `published`.")
            })
            .put_with(update_course, |op| {
                op.id("updateCourse")
                    .tag(TAG_AUTHORING)
                    .summary("Update a course")
                    .description(
                        "Replaces the course's fields, `status` included: publishing is setting \
                         it to `published`.",
                    )
                    .problem(
                        409,
                        "The new `kind` does not allow an element the course holds: a `letter` \
                         in an `islam` course, a `verse` in an `arabic` one (`kind_not_allowed`).",
                    )
            })
            .delete_with(delete_course, |op| {
                op.id("deleteCourse")
                    .tag(TAG_AUTHORING)
                    .summary("Delete a course")
                    .description(
                        "Deletes its sections, lessons, elements, audios and quizzes, and every \
                         enrollment in it, progress included. The XP earned in the course and \
                         the badges stay with their users. Answers `204` when the course is \
                         already gone.",
                    )
                    .problem(404, "The identifier is malformed (`not_found`).")
            }),
        )
        .api_route(
            "/v1/courses/{courseId}/section-order",
            put_with(update_section_order, |op| {
                op.id("updateSectionOrder")
                    .tag(TAG_AUTHORING)
                    .summary("Reorder the sections of a course")
                    .description(
                        "`sectionIds` must list every section of the course exactly once, or \
                         the request fails with `422`.",
                    )
            }),
        )
}

async fn list_courses(
    State(state): State<AppState>,
    session: Session,
    query: ListQuery<CourseListQuery>,
) -> Result<Json<Page<CourseResponse>>, AppError> {
    const FILTER: &str = "($1::text IS NULL OR kind = $1) \
         AND ($2::text IS NULL OR variant = $2) AND ($3::text IS NULL OR status = $3)";
    let status = if sees_drafts(session.role) {
        query.filter.status
    } else {
        Some(CourseStatus::Published)
    };
    let mut conn = state.pool.acquire().await?;
    let total: i64 = sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT count(*) FROM courses WHERE {FILTER}"
    )))
    .bind(query.filter.kind)
    .bind(query.filter.variant)
    .bind(status)
    .fetch_one(&mut *conn)
    .await?;
    let courses: Vec<CourseRow> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {COURSE_COLUMNS} FROM courses WHERE {FILTER} \
         ORDER BY position LIMIT $4 OFFSET $5"
    )))
    .bind(query.filter.kind)
    .bind(query.filter.variant)
    .bind(status)
    .bind(query.page.limit())
    .bind(query.page.offset())
    .fetch_all(&mut *conn)
    .await?;
    let courses = courses.into_iter().map(CourseResponse::from).collect();
    Ok(Json(Page::new(courses, &query.page, total)))
}

async fn create_course(
    State(state): State<AppState>,
    session: Session<AdminRole>,
    ValidJson(body): ValidJson<CreateCourseRequest>,
) -> Result<Created<CourseResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let position = lock_course_order(&mut tx).await?;
    let course: CourseRow = sqlx::query_as(AssertSqlSafe(format!(
        "INSERT INTO courses (kind, variant, title, description, position) \
         VALUES ($1, $2, $3, $4, $5) RETURNING {COURSE_COLUMNS}"
    )))
    .bind(body.kind)
    .bind(body.variant)
    .bind(&body.title)
    .bind(&body.description)
    .bind(position)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    tracing::info!(course_id = %course.id, user_id = %session.user_id, "course created");
    Ok(Created {
        location: format!("/v1/courses/{}", course.id),
        body: course.into(),
    })
}

async fn get_course(
    State(state): State<AppState>,
    session: Session,
    ApiPath(path): ApiPath<CoursePath>,
) -> Result<Json<CourseDetailResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let course = visible_course(&mut tx, path.course_id, session.role)
        .await?
        .ok_or_else(AppError::not_found)?;
    let sections = load_outline(&mut tx, course.id).await?;
    tx.commit().await?;
    Ok(Json(CourseDetailResponse {
        course: course.into(),
        sections,
    }))
}

/// The sections of a course, in order, with their lessons and the size of
/// their quiz.
async fn load_outline(
    conn: &mut sqlx::PgConnection,
    course_id: Uuid,
) -> Result<Vec<SectionOutlineResponse>, AppError> {
    let sections: Vec<(Uuid, String, i64)> = sqlx::query_as(
        "SELECT id, title, (SELECT count(*) FROM questions WHERE section_id = sections.id) \
         FROM sections WHERE course_id = $1 ORDER BY position",
    )
    .bind(course_id)
    .fetch_all(&mut *conn)
    .await?;
    let lessons: Vec<(Uuid, Uuid, String)> = sqlx::query_as(
        "SELECT section_id, id, title FROM lessons WHERE course_id = $1 \
         ORDER BY section_id, position",
    )
    .bind(course_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(sections
        .into_iter()
        .map(|(id, title, question_count)| SectionOutlineResponse {
            id,
            title,
            lessons: lessons
                .iter()
                .filter(|(section_id, _, _)| *section_id == id)
                .map(|(_, id, title)| LessonOutlineResponse {
                    id: *id,
                    title: title.clone(),
                })
                .collect(),
            question_count: u32::try_from(question_count).unwrap_or(u32::MAX),
        })
        .collect())
}

async fn update_course(
    State(state): State<AppState>,
    session: Session<AdminRole>,
    ApiPath(path): ApiPath<CoursePath>,
    ValidJson(body): ValidJson<UpdateCourseRequest>,
) -> Result<Json<CourseResponse>, AppError> {
    let course: Option<CourseRow> = sqlx::query_as(AssertSqlSafe(format!(
        "UPDATE courses SET kind = $2, variant = $3, title = $4, description = $5, status = $6 \
         WHERE id = $1 RETURNING {COURSE_COLUMNS}"
    )))
    .bind(path.course_id)
    .bind(body.kind)
    .bind(body.variant)
    .bind(&body.title)
    .bind(&body.description)
    .bind(body.status)
    .fetch_optional(&state.pool)
    .await
    .map_err(|error| match violated_constraint(&error) {
        Some("elements_kind_course_kind_check") => AppError::new(ProblemCode::KindNotAllowed),
        _ => AppError::from(error),
    })?;
    let course = course.ok_or_else(AppError::not_found)?;
    tracing::info!(
        course_id = %course.id,
        user_id = %session.user_id,
        status = ?course.status,
        "course updated"
    );
    Ok(Json(course.into()))
}

async fn delete_course(
    State(state): State<AppState>,
    session: Session<AdminRole>,
    ApiPath(path): ApiPath<CoursePath>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    let audio_keys = audio_keys_below(&mut tx, AudioScope::Course, path.course_id).await?;
    // The course's cascade reaches its elements before the choices naming
    // them, and `choices_element_fkey` then fails: the quizzes go first.
    sqlx::query("DELETE FROM questions WHERE course_id = $1")
        .bind(path.course_id)
        .execute(&mut *tx)
        .await?;
    let deleted = sqlx::query("DELETE FROM courses WHERE id = $1")
        .bind(path.course_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    if deleted > 0 {
        tracing::info!(
            course_id = %path.course_id,
            user_id = %session.user_id,
            audios = audio_keys.len(),
            "course deleted"
        );
        state.audio.delete_quietly(&audio_keys).await;
    }
    Ok(NoContent)
}

async fn update_course_order(
    State(state): State<AppState>,
    session: Session<AdminRole>,
    ValidJson(body): ValidJson<UpdateCourseOrderRequest>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    reorder_courses(&mut tx, &body.course_ids, "courseIds").await?;
    tx.commit().await?;
    tracing::info!(user_id = %session.user_id, "courses reordered");
    Ok(NoContent)
}

async fn update_section_order(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<CoursePath>,
    ValidJson(body): ValidJson<UpdateSectionOrderRequest>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    reorder(
        &mut tx,
        Child::Section,
        path.course_id,
        &body.section_ids,
        "sectionIds",
    )
    .await?;
    tx.commit().await?;
    Ok(NoContent)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(kind: CourseKind, variant: Option<ArabicVariant>) -> CreateCourseRequest {
        CreateCourseRequest {
            kind,
            variant,
            title: "Titre".to_owned(),
            description: String::new(),
        }
    }

    #[test]
    fn requires_a_variant_for_arabic_only() {
        assert!(
            request(CourseKind::Arabic, Some(ArabicVariant::Darija))
                .validate()
                .is_ok()
        );
        assert!(request(CourseKind::Islam, None).validate().is_ok());
        assert!(request(CourseKind::Arabic, None).validate().is_err());
        assert!(
            request(CourseKind::Islam, Some(ArabicVariant::Literary))
                .validate()
                .is_err()
        );
    }
}
