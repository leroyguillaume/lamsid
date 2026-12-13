use aide::axum::{
    ApiRouter,
    routing::{get_with, put_with},
};
use axum::{Json, response::NoContent};
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::{Validate, ValidationError};

use super::{
    AppState, TAG_AUTHORING, TAG_CATALOGUE,
    error::AppError,
    extract::{AdminRole, ApiPath, ListQuery, Session, ValidJson},
    lessons::LessonOutlineResponse,
    not_implemented,
    pagination::Page,
    respond::{Created, OperationDocs},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CourseKind {
    Arabic,
    Islam,
}

/// The kind of Arabic an `arabic` course teaches.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ArabicVariant {
    Literary,
    Darija,
}

/// Users see `published` courses only.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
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
                         filter on `status`. Sorted by title.",
                    )
            })
            .post_with(create_course, |op| {
                op.id("createCourse")
                    .tag(TAG_AUTHORING)
                    .summary("Create a course")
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
    _session: Session,
    _query: ListQuery<CourseListQuery>,
) -> Result<Json<Page<CourseResponse>>, AppError> {
    not_implemented().await
}

async fn create_course(
    _session: Session<AdminRole>,
    ValidJson(_body): ValidJson<CreateCourseRequest>,
) -> Result<Created<CourseResponse>, AppError> {
    not_implemented().await
}

async fn get_course(
    _session: Session,
    ApiPath(_path): ApiPath<CoursePath>,
) -> Result<Json<CourseDetailResponse>, AppError> {
    not_implemented().await
}

async fn update_course(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<CoursePath>,
    ValidJson(_body): ValidJson<UpdateCourseRequest>,
) -> Result<Json<CourseResponse>, AppError> {
    not_implemented().await
}

async fn update_section_order(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<CoursePath>,
    ValidJson(_body): ValidJson<UpdateSectionOrderRequest>,
) -> Result<NoContent, AppError> {
    not_implemented().await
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
