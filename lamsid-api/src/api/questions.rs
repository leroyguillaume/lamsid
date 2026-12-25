use aide::axum::{
    ApiRouter,
    routing::{post_with, put_with},
};
use axum::{Json, extract::State, response::NoContent};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::{Validate, ValidationError};

use super::{
    AppState, TAG_AUTHORING,
    content::{Child, load_question, lock_for_append},
    elements::{AudioResponse, ElementResponse},
    error::{AppError, ProblemCode},
    extract::{AdminRole, ApiPath, Session, ValidJson},
    respond::{Created, OperationDocs},
    sections::SectionPath,
};

/// What the question shows of its source element, and what the choices are.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum QuestionKind {
    /// Play the source's audio; the choices are texts.
    AudioToText,
    /// Show the source's text; the choices are audios of elements.
    TextToAudio,
    /// Show the source's Arabic text; the choices are translations.
    TextToTranslation,
    /// Play the source's audio; the choices are translations.
    AudioToTranslation,
    /// Show the source's translation; the choices are audios of elements.
    TranslationToAudio,
    /// Show the source's translation; the choices are Arabic texts.
    TranslationToText,
    /// Show the question's `prompt`; the choices are the answers to type, in any
    /// order.
    List,
}

impl QuestionKind {
    fn has_audio_choices(self) -> bool {
        matches!(self, Self::TextToAudio | Self::TranslationToAudio)
    }

    fn shows_translation(self) -> bool {
        matches!(self, Self::TranslationToAudio | Self::TranslationToText)
    }
}

/// A form a letter takes inside a word.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum LetterForm {
    Initial,
    Medial,
    Final,
}

/// A choice is a `text`, or, in a `text_to_audio` or `translation_to_audio`
/// question, the audio of an element of the same course, named by `elementId`.
/// In a `list` question, it is an answer to type.
#[derive(Debug, Serialize, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_choice_answer))]
pub struct QuestionChoiceRequest {
    #[validate(length(min = 1, max = 1000))]
    pub text: Option<String>,
    pub element_id: Option<Uuid>,
    pub correct: bool,
    /// The other wordings a `list` question takes for `text`.
    #[validate(length(max = 20), custom(function = check_accepted))]
    pub accepted: Option<Vec<String>>,
}

fn check_accepted(accepted: &[String]) -> Result<(), ValidationError> {
    if accepted
        .iter()
        .any(|wording| wording.trim().is_empty() || wording.chars().count() > 200)
    {
        return Err(ValidationError::new("length"));
    }
    Ok(())
}

fn check_choice_answer(choice: &QuestionChoiceRequest) -> Result<(), ValidationError> {
    if choice.text.is_some() == choice.element_id.is_some() {
        return Err(ValidationError::new("text_xor_element_id"));
    }
    Ok(())
}

/// A new question goes after the quiz's last one. The admin writes every
/// choice, the wrong ones included: none is generated.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_create_choices))]
#[schemars(extend("example" = serde_json::json!({
    "kind": "audio_to_translation",
    "sourceElementId": "019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20",
    "choices": [
        { "text": "Comment vas-tu ?", "correct": true },
        { "text": "Où vas-tu ?", "correct": false },
        { "text": "Qui es-tu ?", "correct": false },
    ],
})))]
pub struct CreateQuestionRequest {
    pub kind: QuestionKind,
    /// Null for a `list` question, required for any other: a `letter`, `phrase`
    /// or `verse` of the same course; a `letter` has no
    /// translation for `translation_to_audio` or `translation_to_text` to show.
    pub source_element_id: Option<Uuid>,
    /// What a `list` question asks. Null for any other question.
    #[validate(length(min = 1, max = 300))]
    pub prompt: Option<String>,
    /// The form a `text_to_audio` question shows of a `letter`, its character
    /// when null. Null for any other question.
    pub source_form: Option<LetterForm>,
    /// Exactly one is correct, among 6 at most; in a `list` question, all are.
    #[validate(length(min = 2, max = 12), nested)]
    pub choices: Vec<QuestionChoiceRequest>,
}

/// The whole question: the choices replace the previous ones.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_update_choices))]
pub struct UpdateQuestionRequest {
    pub kind: QuestionKind,
    /// Null for a `list` question, required for any other: a `letter`, `phrase`
    /// or `verse` of the same course; a `letter` has no
    /// translation for `translation_to_audio` or `translation_to_text` to show.
    pub source_element_id: Option<Uuid>,
    /// What a `list` question asks. Null for any other question.
    #[validate(length(min = 1, max = 300))]
    pub prompt: Option<String>,
    /// The form a `text_to_audio` question shows of a `letter`, its character
    /// when null. Null for any other question.
    pub source_form: Option<LetterForm>,
    /// Exactly one is correct, among 6 at most; in a `list` question, all are.
    #[validate(length(min = 2, max = 12), nested)]
    pub choices: Vec<QuestionChoiceRequest>,
}

const MAX_CHOICES: usize = 6;

fn check_content(
    kind: QuestionKind,
    source_element_id: Option<Uuid>,
    prompt: Option<&str>,
    choices: &[QuestionChoiceRequest],
) -> Result<(), ValidationError> {
    let is_list = kind == QuestionKind::List;
    if prompt.is_some_and(|prompt| !prompt.trim().is_empty()) != is_list {
        return Err(ValidationError::new("prompt_kind_mismatch"));
    }
    if source_element_id.is_none() != is_list {
        return Err(ValidationError::new("source_kind_mismatch"));
    }
    if is_list {
        return if choices
            .iter()
            .all(|choice| choice.correct && choice.text.is_some())
        {
            Ok(())
        } else {
            Err(ValidationError::new("choice_kind_mismatch"))
        };
    }
    if choices.len() > MAX_CHOICES
        || choices.iter().any(|choice| {
            choice
                .accepted
                .as_ref()
                .is_some_and(|accepted| !accepted.is_empty())
        })
    {
        return Err(ValidationError::new("choice_kind_mismatch"));
    }
    if choices.iter().filter(|choice| choice.correct).count() != 1 {
        return Err(ValidationError::new("exactly_one_correct_choice"));
    }
    let audio_choices = kind.has_audio_choices();
    if choices
        .iter()
        .any(|choice| choice.element_id.is_some() != audio_choices)
    {
        return Err(ValidationError::new("choice_kind_mismatch"));
    }
    Ok(())
}

fn check_create_choices(request: &CreateQuestionRequest) -> Result<(), ValidationError> {
    check_content(
        request.kind,
        request.source_element_id,
        request.prompt.as_deref(),
        &request.choices,
    )
}

fn check_update_choices(request: &UpdateQuestionRequest) -> Result<(), ValidationError> {
    check_content(
        request.kind,
        request.source_element_id,
        request.prompt.as_deref(),
        &request.choices,
    )
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct QuestionResponse {
    pub id: Uuid,
    pub section_id: Uuid,
    pub kind: QuestionKind,
    /// The element the question is about, whole, so that the question can be
    /// shown without loading its lesson. Null for a `list` question.
    pub source: Option<ElementResponse>,
    /// What a `list` question asks. Null for any other question.
    pub prompt: Option<String>,
    /// The form to show of the source letter, its character when null.
    pub source_form: Option<LetterForm>,
    /// In the order the admin wrote them.
    pub choices: Vec<QuestionChoiceResponse>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct QuestionChoiceResponse {
    /// Set for every kind but `text_to_audio` and `translation_to_audio`.
    pub text: Option<String>,
    /// Set for `text_to_audio` and `translation_to_audio`: the element whose audio this choice is.
    pub element_id: Option<Uuid>,
    /// The audio of `elementId`, null when that element has none.
    pub audio: Option<AudioResponse>,
    pub correct: bool,
    /// The other wordings a `list` question takes for `text`.
    pub accepted: Vec<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct QuestionPath {
    pub question_id: Uuid,
}

const ELEMENT_CONFLICT: &str = "The source element is a `text` (`kind_not_allowed`). An element \
     outside the section's course answers `422`.";

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new()
        .api_route(
            "/v1/sections/{sectionId}/questions",
            post_with(create_question, |op| {
                op.id("createQuestion")
                    .tag(TAG_AUTHORING)
                    .summary("Add a question to a section's quiz")
                    .problem(409, ELEMENT_CONFLICT)
            }),
        )
        .api_route(
            "/v1/questions/{questionId}",
            put_with(update_question, |op| {
                op.id("updateQuestion")
                    .tag(TAG_AUTHORING)
                    .summary("Update a question and its choices")
                    .problem(409, ELEMENT_CONFLICT)
            })
            .delete_with(delete_question, |op| {
                op.id("deleteQuestion")
                    .tag(TAG_AUTHORING)
                    .summary("Delete a question")
                    .description("Answers `204` when the question is already gone.")
                    .problem(404, "The identifier is malformed (`not_found`).")
            }),
        )
}

/// What both the creation and the update of a question write.
struct QuestionContent<'a> {
    kind: QuestionKind,
    source_element_id: Option<Uuid>,
    prompt: Option<&'a str>,
    source_form: Option<LetterForm>,
    choices: &'a [QuestionChoiceRequest],
}

/// The kind of an element of `course_id`, checked for a quiz: `field` names
/// it in the request.
async fn quiz_element_kind(
    conn: &mut sqlx::PgConnection,
    course_id: Uuid,
    element_id: Uuid,
    field: &str,
) -> Result<String, AppError> {
    let kind: Option<String> =
        sqlx::query_scalar("SELECT kind FROM elements WHERE id = $1 AND course_id = $2")
            .bind(element_id)
            .bind(course_id)
            .fetch_optional(&mut *conn)
            .await?;
    let kind = kind.ok_or_else(|| AppError::invalid_field(field, "not_in_course"))?;
    if kind == "text" {
        return Err(AppError::new(ProblemCode::KindNotAllowed)
            .with_detail(format!("{field} is a text element")));
    }
    Ok(kind)
}

/// The kind of a question's source element, checked for the question's kind;
/// none for a question without a source.
async fn source_element_kind(
    conn: &mut sqlx::PgConnection,
    course_id: Uuid,
    element_id: Option<Uuid>,
    question_kind: QuestionKind,
) -> Result<Option<String>, AppError> {
    let Some(element_id) = element_id else {
        return Ok(None);
    };
    let kind = quiz_element_kind(conn, course_id, element_id, "sourceElementId").await?;
    if question_kind.shows_translation() && kind == "letter" {
        return Err(AppError::invalid_field("sourceElementId", "no_translation"));
    }
    Ok(Some(kind))
}

/// Writes the question's kind, source and choices, replacing the choices it
/// had.
async fn write_question(
    conn: &mut sqlx::PgConnection,
    course_id: Uuid,
    question_id: Uuid,
    content: &QuestionContent<'_>,
) -> Result<(), AppError> {
    let source_kind =
        source_element_kind(conn, course_id, content.source_element_id, content.kind).await?;
    if content.source_form.is_some()
        && (content.kind != QuestionKind::TextToAudio || source_kind.as_deref() != Some("letter"))
    {
        return Err(AppError::invalid_field("sourceForm", "not_allowed"));
    }
    let mut choice_kinds = Vec::with_capacity(content.choices.len());
    for (index, choice) in content.choices.iter().enumerate() {
        choice_kinds.push(match choice.element_id {
            Some(element_id) => Some(
                quiz_element_kind(
                    conn,
                    course_id,
                    element_id,
                    &format!("choices[{index}].elementId"),
                )
                .await?,
            ),
            None => None,
        });
    }
    // The choices follow a change of the question's kind through a cascading
    // key, and would break their own check before being replaced.
    sqlx::query("DELETE FROM choices WHERE question_id = $1")
        .bind(question_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "UPDATE questions SET kind = $2, source_element_id = $3, source_element_kind = $4, \
         source_form = $5, prompt = $6 WHERE id = $1",
    )
    .bind(question_id)
    .bind(content.kind)
    .bind(content.source_element_id)
    .bind(&source_kind)
    .bind(content.source_form)
    .bind(content.prompt)
    .execute(&mut *conn)
    .await?;
    for (position, (choice, element_kind)) in content.choices.iter().zip(choice_kinds).enumerate() {
        sqlx::query(
            "INSERT INTO choices (question_id, course_id, question_kind, position, text, \
             element_id, element_kind, correct, accepted) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(question_id)
        .bind(course_id)
        .bind(content.kind)
        .bind(i32::try_from(position).unwrap_or(i32::MAX))
        .bind(choice.text.as_deref())
        .bind(choice.element_id)
        .bind(element_kind)
        .bind(choice.correct)
        .bind(choice.accepted.as_deref().unwrap_or_default())
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

async fn create_question(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<SectionPath>,
    ValidJson(body): ValidJson<CreateQuestionRequest>,
) -> Result<Created<QuestionResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let (course_id, position) = lock_for_append(&mut tx, Child::Question, path.section_id).await?;
    let source_kind =
        source_element_kind(&mut tx, course_id, body.source_element_id, body.kind).await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO questions (section_id, course_id, position, kind, source_element_id, \
         source_element_kind, prompt) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    )
    .bind(path.section_id)
    .bind(course_id)
    .bind(position)
    .bind(body.kind)
    .bind(body.source_element_id)
    .bind(&source_kind)
    .bind(body.prompt.as_deref())
    .fetch_one(&mut *tx)
    .await?;
    write_question(
        &mut tx,
        course_id,
        id,
        &QuestionContent {
            kind: body.kind,
            source_element_id: body.source_element_id,
            prompt: body.prompt.as_deref(),
            source_form: body.source_form,
            choices: &body.choices,
        },
    )
    .await?;
    let question = load_question(&mut tx, id).await?;
    tx.commit().await?;
    tracing::debug!(question_id = %id, section_id = %path.section_id, "question created");
    Ok(Created {
        location: format!("/v1/questions/{id}"),
        body: question,
    })
}

async fn update_question(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<QuestionPath>,
    ValidJson(body): ValidJson<UpdateQuestionRequest>,
) -> Result<Json<QuestionResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let course_id: Option<Uuid> =
        sqlx::query_scalar("SELECT course_id FROM questions WHERE id = $1 FOR UPDATE")
            .bind(path.question_id)
            .fetch_optional(&mut *tx)
            .await?;
    let course_id = course_id.ok_or_else(AppError::not_found)?;
    write_question(
        &mut tx,
        course_id,
        path.question_id,
        &QuestionContent {
            kind: body.kind,
            source_element_id: body.source_element_id,
            prompt: body.prompt.as_deref(),
            source_form: body.source_form,
            choices: &body.choices,
        },
    )
    .await?;
    let question = load_question(&mut tx, path.question_id).await?;
    tx.commit().await?;
    tracing::debug!(question_id = %path.question_id, "question updated");
    Ok(Json(question))
}

async fn delete_question(
    State(state): State<AppState>,
    _session: Session<AdminRole>,
    ApiPath(path): ApiPath<QuestionPath>,
) -> Result<NoContent, AppError> {
    let deleted = sqlx::query("DELETE FROM questions WHERE id = $1")
        .bind(path.question_id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    tracing::debug!(question_id = %path.question_id, deleted, "question deleted");
    Ok(NoContent)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(correct: bool) -> QuestionChoiceRequest {
        QuestionChoiceRequest {
            text: Some("réponse".to_owned()),
            element_id: None,
            correct,
            accepted: None,
        }
    }

    fn audio(correct: bool) -> QuestionChoiceRequest {
        QuestionChoiceRequest {
            text: None,
            element_id: Some(Uuid::nil()),
            correct,
            accepted: None,
        }
    }

    fn request(kind: QuestionKind, choices: Vec<QuestionChoiceRequest>) -> CreateQuestionRequest {
        CreateQuestionRequest {
            kind,
            source_element_id: Some(Uuid::nil()),
            prompt: None,
            source_form: None,
            choices,
        }
    }

    #[test]
    fn accepts_exactly_one_correct_choice() {
        let kind = QuestionKind::AudioToText;
        assert!(
            request(kind, vec![text(true), text(false)])
                .validate()
                .is_ok()
        );
        assert!(
            request(kind, vec![text(true), text(true)])
                .validate()
                .is_err()
        );
        assert!(
            request(kind, vec![text(false), text(false)])
                .validate()
                .is_err()
        );
    }

    #[test]
    fn takes_audio_choices_for_text_to_audio_only() {
        assert!(
            request(QuestionKind::TextToAudio, vec![audio(true), audio(false)])
                .validate()
                .is_ok()
        );
        assert!(
            request(QuestionKind::TextToAudio, vec![audio(true), text(false)])
                .validate()
                .is_err()
        );
        assert!(
            request(
                QuestionKind::AudioToTranslation,
                vec![text(true), audio(false)]
            )
            .validate()
            .is_err()
        );
    }

    #[test]
    fn rejects_a_choice_with_both_a_text_and_an_element() {
        let both = QuestionChoiceRequest {
            text: Some("réponse".to_owned()),
            element_id: Some(Uuid::nil()),
            correct: false,
            accepted: None,
        };
        assert!(
            request(QuestionKind::AudioToText, vec![text(true), both])
                .validate()
                .is_err()
        );
    }

    fn list(choices: Vec<QuestionChoiceRequest>) -> CreateQuestionRequest {
        CreateQuestionRequest {
            source_element_id: None,
            prompt: Some("Cite les saisons".to_owned()),
            ..request(QuestionKind::List, choices)
        }
    }

    #[test]
    fn takes_a_list_whose_answers_are_all_correct() {
        assert!(list(vec![text(true), text(true)]).validate().is_ok());
        assert!(list(vec![text(true), text(false)]).validate().is_err());
    }

    #[test]
    fn rejects_a_list_without_a_prompt() {
        let mut question = list(vec![text(true), text(true)]);
        question.prompt = None;

        let result = question.validate();

        assert!(result.is_err());
    }

    #[test]
    fn rejects_other_wordings_outside_a_list() {
        let mut worded = text(true);
        worded.accepted = Some(vec!["autre".to_owned()]);

        let result = request(QuestionKind::AudioToText, vec![worded, text(false)]).validate();

        assert!(result.is_err());
    }
}
