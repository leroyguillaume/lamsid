use aide::axum::{
    ApiRouter,
    routing::{get_with, post_with, put_with},
};
use axum::{Json, extract::DefaultBodyLimit, response::NoContent};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::{Validate, ValidationErrors};

use super::{
    AppState, TAG_AUTHORING, TAG_CATALOGUE,
    error::AppError,
    extract::{AUDIO_MAX_BYTES, AdminRole, ApiPath, AudioUpload, Session, ValidJson},
    lessons::LessonPath,
    not_implemented,
    respond::{AudioFile, Created, OperationDocs},
};

/// What an element holds, by `kind`. A `letter` belongs in an `arabic`
/// course only, a `verse` in an `islam` course only.
#[derive(Debug, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ElementContent {
    Letter(LetterContent),
    Phrase(PhraseContent),
    Verse(VerseContent),
    Text(TextContent),
}

impl Validate for ElementContent {
    fn validate(&self) -> Result<(), ValidationErrors> {
        match self {
            Self::Letter(content) => content.validate(),
            Self::Phrase(content) => content.validate(),
            Self::Verse(content) => content.validate(),
            Self::Text(content) => content.validate(),
        }
    }
}

/// A letter of the alphabet, with its four forms.
#[derive(Debug, Serialize, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct LetterContent {
    #[validate(length(min = 1, max = 8))]
    pub character: String,
    /// The letter's name, as it is said: `bā'`.
    #[validate(length(min = 1, max = 50))]
    pub name: String,
    #[validate(length(min = 1, max = 8))]
    pub isolated: String,
    #[validate(length(min = 1, max = 8))]
    pub initial: String,
    #[validate(length(min = 1, max = 8))]
    pub medial: String,
    #[validate(length(min = 1, max = 8))]
    pub r#final: String,
}

/// A phrase in Arabic, with its French translation.
#[derive(Debug, Serialize, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct PhraseContent {
    #[validate(length(min = 1, max = 1000))]
    pub arabic: String,
    #[validate(length(min = 1, max = 1000))]
    pub translation: String,
    #[validate(length(min = 1, max = 1000))]
    pub transliteration: Option<String>,
}

/// A verse of the Quran, in the Warsh reading, with its French translation.
#[derive(Debug, Serialize, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct VerseContent {
    #[validate(range(min = 1, max = 114))]
    pub surah: u16,
    #[validate(range(min = 1, max = 286))]
    pub verse: u16,
    #[validate(length(min = 1, max = 5000))]
    pub arabic: String,
    #[validate(length(min = 1, max = 5000))]
    pub translation: String,
}

/// A paragraph in French, without image. It never appears in a quiz.
#[derive(Debug, Serialize, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct TextContent {
    #[validate(length(min = 1, max = 5000))]
    pub body: String,
}

/// A new element goes after the lesson's last one, without audio.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[schemars(extend("example" = serde_json::json!({
    "kind": "phrase",
    "arabic": "واش راك؟",
    "translation": "Comment vas-tu ?",
    "transliteration": "wach rak?",
})))]
pub struct CreateElementRequest {
    #[serde(flatten)]
    pub content: ElementContent,
}

/// The content is flattened into the body, so its errors carry no prefix.
impl Validate for CreateElementRequest {
    fn validate(&self) -> Result<(), ValidationErrors> {
        self.content.validate()
    }
}

/// The whole element. Its `kind` may change, unless the element has an audio
/// and becomes a `text`, or a question uses it.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateElementRequest {
    #[serde(flatten)]
    pub content: ElementContent,
}

/// The content is flattened into the body, so its errors carry no prefix.
impl Validate for UpdateElementRequest {
    fn validate(&self) -> Result<(), ValidationErrors> {
        self.content.validate()
    }
}

/// An element of a lesson, its content flattened next to `kind`.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ElementResponse {
    pub id: Uuid,
    pub lesson_id: Uuid,
    /// Always null for a `text`; null for the other kinds until one is uploaded.
    pub audio: Option<AudioResponse>,
    #[serde(flatten)]
    pub content: ElementContent,
}

/// An audio file. It never changes: a new upload replaces it with another id.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AudioResponse {
    /// Served at `/v1/audios/{audioId}`.
    pub id: Uuid,
    pub content_type: String,
    pub byte_size: u64,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ElementPath {
    pub element_id: Uuid,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AudioPath {
    pub audio_id: Uuid,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/lessons/{lessonId}/elements",
            post_with(create_element, |op| {
                op.id("createElement")
                    .tag(TAG_AUTHORING)
                    .summary("Add an element to a lesson")
                    .problem(
                        409,
                        "The course's kind does not allow this element's kind \
                         (`kind_not_allowed`).",
                    )
            }),
        )
        .api_route(
            "/v1/elements/{elementId}",
            put_with(update_element, |op| {
                op.id("updateElement")
                    .tag(TAG_AUTHORING)
                    .summary("Update an element")
                    .problem(
                        409,
                        "The course's kind does not allow the new kind (`kind_not_allowed`), or \
                         the element becomes a `text` while it has an audio or a question uses \
                         it (`element_in_use`).",
                    )
            })
            .delete_with(delete_element, |op| {
                op.id("deleteElement")
                    .tag(TAG_AUTHORING)
                    .summary("Delete an element")
                    .description(
                        "Deletes its audio too. Answers `204` when the element is already gone.",
                    )
                    .problem(404, "The identifier is malformed (`not_found`).")
                    .problem(
                        409,
                        "A question uses the element as its source or as a choice \
                         (`element_in_use`).",
                    )
            }),
        )
        .api_route(
            "/v1/elements/{elementId}/audio",
            put_with(put_element_audio, |op| {
                op.id("putElementAudio")
                    .tag(TAG_AUTHORING)
                    .summary("Upload or record the audio of an element")
                    .description(
                        "A file picked on the device and a recording made in the browser both \
                         arrive here, as the `file` part of a `multipart/form-data` body. The \
                         audio replaces the element's previous one, if any, and gets a new id.",
                    )
                    .problem(409, "The element is a `text` (`kind_not_allowed`).")
            })
            .layer(DefaultBodyLimit::max(
                AUDIO_MAX_BYTES + MULTIPART_OVERHEAD_BYTES,
            )),
        )
        .api_route(
            "/v1/audios/{audioId}",
            get_with(get_audio, |op| {
                op.id("getAudio")
                    .tag(TAG_CATALOGUE)
                    .summary("Download an audio file")
                    .description("Users only get the audio of elements in `published` courses.")
            }),
        )
}

/// Room for the multipart boundaries and part headers around the file.
const MULTIPART_OVERHEAD_BYTES: usize = 64 * 1024;

async fn create_element(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<LessonPath>,
    ValidJson(_body): ValidJson<CreateElementRequest>,
) -> Result<Created<ElementResponse>, AppError> {
    not_implemented().await
}

async fn update_element(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<ElementPath>,
    ValidJson(_body): ValidJson<UpdateElementRequest>,
) -> Result<Json<ElementResponse>, AppError> {
    not_implemented().await
}

async fn delete_element(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<ElementPath>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}

async fn put_element_audio(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<ElementPath>,
    _upload: AudioUpload,
) -> Result<Json<AudioResponse>, AppError> {
    not_implemented().await
}

async fn get_audio(
    _session: Session,
    ApiPath(_path): ApiPath<AudioPath>,
) -> Result<AudioFile, AppError> {
    not_implemented().await
}
