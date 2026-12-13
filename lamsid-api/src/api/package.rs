use aide::axum::{ApiRouter, routing::get_with};
use axum::Json;
use schemars::JsonSchema;
use serde::Serialize;
use uuid::Uuid;

use super::{
    AppState, TAG_OFFLINE,
    courses::{CoursePath, CourseResponse},
    elements::AudioResponse,
    error::AppError,
    extract::{ApiPath, Session},
    lessons::LessonResponse,
    not_implemented,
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
    _session: Session,
    ApiPath(_path): ApiPath<CoursePath>,
) -> Result<Json<CoursePackageResponse>, AppError> {
    not_implemented().await
}
