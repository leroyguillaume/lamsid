use aide::axum::{
    ApiRouter,
    routing::{post_with, put_with},
};
use axum::{Json, response::NoContent};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::{Validate, ValidationError};

use super::{
    AppState, TAG_AUTHORING,
    elements::{AudioResponse, ElementResponse},
    error::AppError,
    extract::{AdminRole, ApiPath, Session, ValidJson},
    not_implemented,
    respond::{Created, OperationDocs},
    sections::SectionPath,
};

/// What the question shows of its source element, and what the choices are.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum QuestionKind {
    /// Play the source's audio; the choices are texts.
    AudioToText,
    /// Show the source's text; the choices are audios of elements.
    TextToAudio,
    /// Show the source's Arabic text; the choices are translations.
    TextToTranslation,
    /// Play the source's audio; the choices are translations.
    AudioToTranslation,
}

/// A choice is a `text`, or, in a `text_to_audio` question, the audio of an
/// element of the same course, named by `elementId`.
#[derive(Debug, Serialize, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_choice_answer))]
pub struct QuestionChoiceRequest {
    #[validate(length(min = 1, max = 1000))]
    pub text: Option<String>,
    pub element_id: Option<Uuid>,
    pub correct: bool,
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
    /// A `letter`, `phrase` or `verse` of the same course.
    pub source_element_id: Uuid,
    /// Exactly one is correct.
    #[validate(length(min = 2, max = 6), nested)]
    pub choices: Vec<QuestionChoiceRequest>,
}

/// The whole question: the choices replace the previous ones.
#[derive(Debug, Deserialize, JsonSchema, Validate)]
#[serde(rename_all = "camelCase")]
#[validate(schema(function = check_update_choices))]
pub struct UpdateQuestionRequest {
    pub kind: QuestionKind,
    /// A `letter`, `phrase` or `verse` of the same course.
    pub source_element_id: Uuid,
    /// Exactly one is correct.
    #[validate(length(min = 2, max = 6), nested)]
    pub choices: Vec<QuestionChoiceRequest>,
}

fn check_choices(
    kind: QuestionKind,
    choices: &[QuestionChoiceRequest],
) -> Result<(), ValidationError> {
    if choices.iter().filter(|choice| choice.correct).count() != 1 {
        return Err(ValidationError::new("exactly_one_correct_choice"));
    }
    let audio_choices = kind == QuestionKind::TextToAudio;
    if choices
        .iter()
        .any(|choice| choice.element_id.is_some() != audio_choices)
    {
        return Err(ValidationError::new("choice_kind_mismatch"));
    }
    Ok(())
}

fn check_create_choices(request: &CreateQuestionRequest) -> Result<(), ValidationError> {
    check_choices(request.kind, &request.choices)
}

fn check_update_choices(request: &UpdateQuestionRequest) -> Result<(), ValidationError> {
    check_choices(request.kind, &request.choices)
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct QuestionResponse {
    pub id: Uuid,
    pub section_id: Uuid,
    pub kind: QuestionKind,
    /// The element the question is about, whole, so that the question can be
    /// shown without loading its lesson.
    pub source: ElementResponse,
    /// In the order the admin wrote them.
    pub choices: Vec<QuestionChoiceResponse>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct QuestionChoiceResponse {
    /// Set for every kind but `text_to_audio`.
    pub text: Option<String>,
    /// Set for `text_to_audio`: the element whose audio this choice is.
    pub element_id: Option<Uuid>,
    /// The audio of `elementId`, null when that element has none.
    pub audio: Option<AudioResponse>,
    pub correct: bool,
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

async fn create_question(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<SectionPath>,
    ValidJson(_body): ValidJson<CreateQuestionRequest>,
) -> Result<Created<QuestionResponse>, AppError> {
    not_implemented().await
}

async fn update_question(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<QuestionPath>,
    ValidJson(_body): ValidJson<UpdateQuestionRequest>,
) -> Result<Json<QuestionResponse>, AppError> {
    not_implemented().await
}

async fn delete_question(
    _session: Session<AdminRole>,
    ApiPath(_path): ApiPath<QuestionPath>,
) -> Result<NoContent, AppError> {
    not_implemented().await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(correct: bool) -> QuestionChoiceRequest {
        QuestionChoiceRequest {
            text: Some("réponse".to_owned()),
            element_id: None,
            correct,
        }
    }

    fn audio(correct: bool) -> QuestionChoiceRequest {
        QuestionChoiceRequest {
            text: None,
            element_id: Some(Uuid::nil()),
            correct,
        }
    }

    fn request(kind: QuestionKind, choices: Vec<QuestionChoiceRequest>) -> CreateQuestionRequest {
        CreateQuestionRequest {
            kind,
            source_element_id: Uuid::nil(),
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
        };
        assert!(
            request(QuestionKind::AudioToText, vec![text(true), both])
                .validate()
                .is_err()
        );
    }
}
