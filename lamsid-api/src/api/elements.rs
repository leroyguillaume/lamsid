use aide::axum::{
    ApiRouter,
    routing::{get_with, post_with, put_with},
};
use axum::{
    Json,
    extract::{DefaultBodyLimit, State},
    response::NoContent,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sqlx::AssertSqlSafe;
use uuid::Uuid;
use validator::{Validate, ValidationErrors};

use super::{
    AppState, TAG_AUTHORING, TAG_CATALOGUE,
    content::{
        AudioScope, Child, ELEMENT_CONTENT_COLUMNS, audio_keys_below, load_element,
        lock_for_append, sees_drafts,
    },
    courses::{CourseKind, CourseStatus},
    error::{AppError, ProblemCode, violated_constraint},
    extract::{AUDIO_MAX_BYTES, AdminRole, ApiPath, AudioUpload, Session, ValidJson},
    lessons::LessonPath,
    respond::{AudioFile, Created, OperationDocs},
    sections::element_in_use,
};

/// What an element holds, by `kind`. A `letter` belongs in an `arabic`
/// course only, a `verse` in an `islam` course only.
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema)]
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
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, Validate)]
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
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, Validate)]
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
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, Validate)]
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
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, Validate)]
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
#[derive(Clone, Debug, Serialize, JsonSchema)]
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
#[derive(Clone, Debug, Serialize, JsonSchema)]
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
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<LessonPath>,
    ValidJson(body): ValidJson<CreateElementRequest>,
) -> Result<Created<ElementResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let (course_id, position) = lock_for_append(&mut tx, Child::Element, path.lesson_id).await?;
    let course_kind: CourseKind = sqlx::query_scalar("SELECT kind FROM courses WHERE id = $1")
        .bind(course_id)
        .fetch_one(&mut *tx)
        .await?;
    if !body.content.allowed_in(course_kind) {
        return Err(AppError::new(ProblemCode::KindNotAllowed));
    }
    let columns = ELEMENT_CONTENT_COLUMNS.join(", ");
    let values = (5..5 + ELEMENT_CONTENT_COLUMNS.len())
        .map(|n| format!("${n}"))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        "INSERT INTO elements (lesson_id, course_id, course_kind, position, {columns}) \
         VALUES ($1, $2, $3, $4, {values}) RETURNING id"
    );
    let query = sqlx::query(AssertSqlSafe(sql))
        .bind(path.lesson_id)
        .bind(course_id)
        .bind(course_kind)
        .bind(position);
    let row = body.content.bind_columns(query).fetch_one(&mut *tx).await?;
    let id: Uuid = sqlx::Row::try_get(&row, "id")?;
    let element = load_element(&mut tx, id).await?;
    tx.commit().await?;
    tracing::debug!(element_id = %id, lesson_id = %path.lesson_id, kind = body.content.kind(), "element created");
    Ok(Created {
        location: format!("/v1/elements/{id}"),
        body: element,
    })
}

async fn update_element(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<ElementPath>,
    ValidJson(body): ValidJson<UpdateElementRequest>,
) -> Result<Json<ElementResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let course_kind: Option<CourseKind> =
        sqlx::query_scalar("SELECT course_kind FROM elements WHERE id = $1 FOR UPDATE")
            .bind(path.element_id)
            .fetch_optional(&mut *tx)
            .await?;
    let course_kind = course_kind.ok_or_else(AppError::not_found)?;
    if !body.content.allowed_in(course_kind) {
        return Err(AppError::new(ProblemCode::KindNotAllowed));
    }
    let assignments = ELEMENT_CONTENT_COLUMNS
        .iter()
        .enumerate()
        .map(|(index, column)| format!("{column} = ${}", index + 2))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!("UPDATE elements SET {assignments} WHERE id = $1");
    body.content
        .bind_columns(sqlx::query(AssertSqlSafe(sql)).bind(path.element_id))
        .execute(&mut *tx)
        .await
        .map_err(|error| match violated_constraint(&error) {
            Some(
                "audios_element_kind_check"
                | "questions_source_element_kind_check"
                | "questions_source_form_check"
                | "questions_translation_source_check"
                | "choices_answer_check",
            ) => AppError::new(ProblemCode::ElementInUse),
            _ => AppError::from(error),
        })?;
    let element = load_element(&mut tx, path.element_id).await?;
    tx.commit().await?;
    tracing::debug!(element_id = %path.element_id, kind = body.content.kind(), "element updated");
    Ok(Json(element))
}

async fn delete_element(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<ElementPath>,
) -> Result<NoContent, AppError> {
    let mut tx = state.pool.begin().await?;
    let audio_keys = audio_keys_below(&mut tx, AudioScope::Element, path.element_id).await?;
    let deleted = sqlx::query("DELETE FROM elements WHERE id = $1")
        .bind(path.element_id)
        .execute(&mut *tx)
        .await
        .map_err(element_in_use)?
        .rows_affected();
    tx.commit().await.map_err(element_in_use)?;
    if deleted > 0 {
        tracing::debug!(element_id = %path.element_id, "element deleted");
        state.audio.delete_quietly(&audio_keys).await;
    }
    Ok(NoContent)
}

async fn put_element_audio(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<ElementPath>,
    upload: AudioUpload,
) -> Result<Json<AudioResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let element: Option<(Uuid, String)> =
        sqlx::query_as("SELECT course_id, kind FROM elements WHERE id = $1 FOR UPDATE")
            .bind(path.element_id)
            .fetch_optional(&mut *tx)
            .await?;
    let (course_id, kind) = element.ok_or_else(AppError::not_found)?;
    if kind == "text" {
        return Err(AppError::new(ProblemCode::KindNotAllowed));
    }
    let audio_id = Uuid::now_v7();
    let key = format!("audios/{audio_id}");
    let byte_size = upload.bytes.len();
    state
        .audio
        .put(&key, &upload.content_type, upload.bytes)
        .await?;
    let saved = save_audio_row(
        &mut tx,
        &AudioRow {
            id: audio_id,
            element_id: path.element_id,
            course_id,
            kind: &kind,
            key: &key,
            content_type: &upload.content_type,
            byte_size,
        },
    )
    .await;
    let replaced = match saved {
        Ok(replaced) => match tx.commit().await {
            Ok(()) => replaced,
            Err(error) => {
                state.audio.delete_quietly(&[key]).await;
                return Err(error.into());
            }
        },
        Err(error) => {
            state.audio.delete_quietly(&[key]).await;
            return Err(error);
        }
    };
    tracing::info!(element_id = %path.element_id, %audio_id, byte_size, "audio uploaded");
    state.audio.delete_quietly(&replaced).await;
    Ok(Json(AudioResponse {
        id: audio_id,
        content_type: upload.content_type,
        byte_size: u64::try_from(byte_size).unwrap_or_default(),
    }))
}

struct AudioRow<'a> {
    id: Uuid,
    element_id: Uuid,
    course_id: Uuid,
    kind: &'a str,
    key: &'a str,
    content_type: &'a str,
    byte_size: usize,
}

/// Replaces the element's audio row; returns the storage keys it replaced.
async fn save_audio_row(
    conn: &mut sqlx::PgConnection,
    audio: &AudioRow<'_>,
) -> Result<Vec<String>, AppError> {
    let replaced: Vec<String> =
        sqlx::query_scalar("DELETE FROM audios WHERE element_id = $1 RETURNING storage_key")
            .bind(audio.element_id)
            .fetch_all(&mut *conn)
            .await?;
    sqlx::query(
        "INSERT INTO audios (id, element_id, course_id, element_kind, storage_key, content_type, \
         byte_size) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(audio.id)
    .bind(audio.element_id)
    .bind(audio.course_id)
    .bind(audio.kind)
    .bind(audio.key)
    .bind(audio.content_type)
    .bind(i64::try_from(audio.byte_size).unwrap_or(i64::MAX))
    .execute(&mut *conn)
    .await?;
    Ok(replaced)
}

async fn get_audio(
    State(state): State<AppState>,
    session: Session,
    ApiPath(path): ApiPath<AudioPath>,
) -> Result<AudioFile, AppError> {
    let audio: Option<(String, String, CourseStatus)> = sqlx::query_as(
        "SELECT audios.storage_key, audios.content_type, courses.status FROM audios \
         JOIN courses ON courses.id = audios.course_id WHERE audios.id = $1",
    )
    .bind(path.audio_id)
    .fetch_optional(&state.pool)
    .await?;
    let (key, content_type, _) = audio
        .filter(|(_, _, status)| sees_drafts(session.role) || *status == CourseStatus::Published)
        .ok_or_else(AppError::not_found)?;
    let bytes = state.audio.get(&key).await?;
    Ok(AudioFile {
        content_type,
        bytes,
    })
}
