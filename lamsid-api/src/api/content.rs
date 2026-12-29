//! Reading and writing course content in the database, shared by the route
//! modules: element rows, quizzes, visibility and reordering.

use std::collections::{HashMap, HashSet};

use sqlx::AssertSqlSafe;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use super::{
    courses::{ArabicVariant, CourseKind, CourseResponse, CourseStatus},
    elements::{
        AudioResponse, ElementContent, ElementResponse, LetterContent, PhraseContent, TextContent,
        VerseContent,
    },
    error::AppError,
    questions::{LetterForm, QuestionChoiceResponse, QuestionKind, QuestionResponse},
    users::Role,
};

/// Admins see every course, users the `published` ones only.
#[must_use]
pub fn sees_drafts(role: Role) -> bool {
    role >= Role::Admin
}

#[derive(FromRow)]
pub struct CourseRow {
    pub id: Uuid,
    pub kind: CourseKind,
    pub variant: Option<ArabicVariant>,
    pub title: String,
    pub description: String,
    pub status: CourseStatus,
    pub content_version: i64,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

pub const COURSE_COLUMNS: &str = "courses.id, courses.kind, courses.variant, courses.title, courses.description, \
     courses.status, courses.content_version, courses.created_at, courses.updated_at";

impl From<CourseRow> for CourseResponse {
    fn from(row: CourseRow) -> Self {
        Self {
            id: row.id,
            kind: row.kind,
            variant: row.variant,
            title: row.title,
            description: row.description,
            status: row.status,
            package_version: row.content_version,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

/// The course, if it exists and `role` may see it.
///
/// # Errors
///
/// Fails when the database does.
pub async fn visible_course(
    conn: &mut PgConnection,
    course_id: Uuid,
    role: Role,
) -> Result<Option<CourseRow>, AppError> {
    let course: Option<CourseRow> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {COURSE_COLUMNS} FROM courses WHERE id = $1"
    )))
    .bind(course_id)
    .fetch_optional(&mut *conn)
    .await?;
    Ok(course.filter(|course| sees_drafts(role) || course.status == CourseStatus::Published))
}

/// The course holding a section, a lesson or an element, if `role` may see it.
///
/// # Errors
///
/// Fails when the database does.
pub async fn visible_course_of(
    conn: &mut PgConnection,
    parent: Parent,
    id: Uuid,
    role: Role,
) -> Result<Option<Uuid>, AppError> {
    let table = match parent {
        Parent::Course => "courses",
        Parent::Section => "sections",
        Parent::Lesson => "lessons",
    };
    let column = match parent {
        Parent::Course => "id",
        Parent::Section | Parent::Lesson => "course_id",
    };
    let course: Option<(Uuid, CourseStatus)> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT courses.id, courses.status FROM {table} \
         JOIN courses ON courses.id = {table}.{column} WHERE {table}.id = $1"
    )))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    Ok(course
        .filter(|(_, status)| sees_drafts(role) || *status == CourseStatus::Published)
        .map(|(course_id, _)| course_id))
}

/// A row that holds an ordered list of children.
#[derive(Clone, Copy, Debug)]
pub enum Parent {
    Course,
    Section,
    Lesson,
}

/// Locks the parent row, so that concurrent writers of its children queue,
/// and returns its course and the position after its last child of `child`.
///
/// # Errors
///
/// `not_found` when the parent does not exist.
pub async fn lock_for_append(
    conn: &mut PgConnection,
    child: Child,
    parent_id: Uuid,
) -> Result<(Uuid, i32), AppError> {
    let (parent_table, course_column) = match child.parent() {
        Parent::Course => ("courses", "id"),
        Parent::Section => ("sections", "course_id"),
        Parent::Lesson => ("lessons", "course_id"),
    };
    let course_id: Option<Uuid> = sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT {course_column} FROM {parent_table} WHERE id = $1 FOR UPDATE"
    )))
    .bind(parent_id)
    .fetch_optional(&mut *conn)
    .await?;
    let course_id = course_id.ok_or_else(AppError::not_found)?;
    let (table, parent_column) = child.table();
    let position: i32 = sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT coalesce(max(position) + 1, 0) FROM {table} WHERE {parent_column} = $1"
    )))
    .bind(parent_id)
    .fetch_one(&mut *conn)
    .await?;
    Ok((course_id, position))
}

/// An ordered child of a [`Parent`].
#[derive(Clone, Copy, Debug)]
pub enum Child {
    Section,
    Lesson,
    Element,
    Question,
}

impl Child {
    fn parent(self) -> Parent {
        match self {
            Self::Section => Parent::Course,
            Self::Lesson | Self::Question => Parent::Section,
            Self::Element => Parent::Lesson,
        }
    }

    fn table(self) -> (&'static str, &'static str) {
        match self {
            Self::Section => ("sections", "course_id"),
            Self::Lesson => ("lessons", "section_id"),
            Self::Element => ("elements", "lesson_id"),
            Self::Question => ("questions", "section_id"),
        }
    }
}

/// Rewrites the positions of a parent's children in the order of `ids`,
/// which must list each child exactly once; `field` names `ids` in the
/// request.
///
/// # Errors
///
/// `not_found` when the parent does not exist, `validation_failed` when
/// `ids` is not a permutation of its children.
pub async fn reorder(
    conn: &mut PgConnection,
    child: Child,
    parent_id: Uuid,
    ids: &[Uuid],
    field: &str,
) -> Result<(), AppError> {
    lock_for_append(conn, child, parent_id).await?;
    let (table, parent_column) = child.table();
    let current: Vec<Uuid> = sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT id FROM {table} WHERE {parent_column} = $1"
    )))
    .bind(parent_id)
    .fetch_all(&mut *conn)
    .await?;
    let moved = rewrite_positions(conn, table, &current, ids, field).await?;
    tracing::debug!(?child, %parent_id, moved, "children reordered");
    Ok(())
}

/// Makes the writers of the course order queue until the transaction ends,
/// and returns the position after the last course.
///
/// # Errors
///
/// Fails when the database does.
pub async fn lock_course_order(conn: &mut PgConnection) -> Result<i32, AppError> {
    // Courses have no parent row to lock, and a lock on their table would
    // deadlock with a content edit, which locks its course and then updates it.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('course_order', 0))")
        .execute(&mut *conn)
        .await?;
    let position = sqlx::query_scalar("SELECT coalesce(max(position) + 1, 0) FROM courses")
        .fetch_one(&mut *conn)
        .await?;
    Ok(position)
}

/// Rewrites the positions of the courses in the order of `ids`, which must
/// list each course exactly once; `field` names `ids` in the request.
///
/// # Errors
///
/// `validation_failed` when `ids` is not a permutation of the courses.
pub async fn reorder_courses(
    conn: &mut PgConnection,
    ids: &[Uuid],
    field: &str,
) -> Result<(), AppError> {
    lock_course_order(conn).await?;
    let current: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM courses")
        .fetch_all(&mut *conn)
        .await?;
    let moved = rewrite_positions(conn, "courses", &current, ids, field).await?;
    tracing::debug!(moved, "courses reordered");
    Ok(())
}

/// Numbers the rows of `table` in the order of `ids`, a permutation of
/// `current`, and returns how many moved.
async fn rewrite_positions(
    conn: &mut PgConnection,
    table: &str,
    current: &[Uuid],
    ids: &[Uuid],
    field: &str,
) -> Result<u64, AppError> {
    let wanted: HashSet<&Uuid> = ids.iter().collect();
    if wanted.len() != ids.len()
        || wanted.len() != current.len()
        || !current.iter().all(|id| wanted.contains(id))
    {
        return Err(AppError::invalid_field(field, "not_a_permutation"));
    }
    let moved = sqlx::query(AssertSqlSafe(format!(
        "UPDATE {table} SET position = wanted.position - 1 \
         FROM unnest($1::uuid[]) WITH ORDINALITY AS wanted (id, position) \
         WHERE {table}.id = wanted.id AND {table}.position <> wanted.position - 1"
    )))
    .bind(ids)
    .execute(&mut *conn)
    .await?
    .rows_affected();
    Ok(moved)
}

pub const ELEMENT_COLUMNS: &str = "elements.id, elements.lesson_id, elements.kind, \
     elements.letter, elements.letter_name, elements.isolated_form, elements.initial_form, \
     elements.medial_form, elements.final_form, elements.arabic, elements.translation, \
     elements.transliteration, elements.surah, elements.verse, elements.body, \
     audios.id AS audio_id, audios.content_type AS audio_content_type, \
     audios.byte_size AS audio_byte_size";

/// `FROM` clause matching [`ELEMENT_COLUMNS`].
pub const ELEMENT_FROM: &str = "elements LEFT JOIN audios ON audios.element_id = elements.id";

#[derive(FromRow)]
pub struct ElementRow {
    id: Uuid,
    lesson_id: Uuid,
    kind: String,
    letter: Option<String>,
    letter_name: Option<String>,
    isolated_form: Option<String>,
    initial_form: Option<String>,
    medial_form: Option<String>,
    final_form: Option<String>,
    arabic: Option<String>,
    translation: Option<String>,
    transliteration: Option<String>,
    surah: Option<i16>,
    verse: Option<i16>,
    body: Option<String>,
    audio_id: Option<Uuid>,
    audio_content_type: Option<String>,
    audio_byte_size: Option<i64>,
}

impl From<ElementRow> for ElementResponse {
    fn from(row: ElementRow) -> Self {
        let content = match row.kind.as_str() {
            "letter" => ElementContent::Letter(LetterContent {
                character: row.letter.unwrap_or_default(),
                name: row.letter_name.unwrap_or_default(),
                isolated: row.isolated_form.unwrap_or_default(),
                initial: row.initial_form.unwrap_or_default(),
                medial: row.medial_form.unwrap_or_default(),
                r#final: row.final_form.unwrap_or_default(),
            }),
            "phrase" => ElementContent::Phrase(PhraseContent {
                arabic: row.arabic.unwrap_or_default(),
                translation: row.translation.unwrap_or_default(),
                transliteration: row.transliteration,
            }),
            "verse" => ElementContent::Verse(VerseContent {
                surah: row.surah.and_then(|n| u16::try_from(n).ok()).unwrap_or(1),
                verse: row.verse.and_then(|n| u16::try_from(n).ok()).unwrap_or(1),
                arabic: row.arabic.unwrap_or_default(),
                translation: row.translation.unwrap_or_default(),
            }),
            _ => ElementContent::Text(TextContent {
                body: row.body.unwrap_or_default(),
            }),
        };
        let audio = match (row.audio_id, row.audio_content_type, row.audio_byte_size) {
            (Some(id), Some(content_type), Some(byte_size)) => Some(AudioResponse {
                id,
                content_type,
                byte_size: u64::try_from(byte_size).unwrap_or_default(),
            }),
            _ => None,
        };
        Self {
            id: row.id,
            lesson_id: row.lesson_id,
            audio,
            content,
        }
    }
}

impl ElementContent {
    /// The value of the `kind` column.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Letter(_) => "letter",
            Self::Phrase(_) => "phrase",
            Self::Verse(_) => "verse",
            Self::Text(_) => "text",
        }
    }

    /// Whether a course of `course_kind` may hold this element.
    #[must_use]
    pub fn allowed_in(&self, course_kind: CourseKind) -> bool {
        match self {
            Self::Letter(_) => course_kind == CourseKind::Arabic,
            Self::Verse(_) => course_kind == CourseKind::Islam,
            Self::Phrase(_) | Self::Text(_) => true,
        }
    }

    /// Binds the kind then the 14 content columns, in the order of
    /// [`ELEMENT_CONTENT_COLUMNS`].
    pub fn bind_columns<'q>(
        &'q self,
        query: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>,
    ) -> sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments> {
        let none: Option<&str> = None;
        let query = query.bind(self.kind());
        match self {
            Self::Letter(letter) => query
                .bind(&letter.character)
                .bind(&letter.name)
                .bind(&letter.isolated)
                .bind(&letter.initial)
                .bind(&letter.medial)
                .bind(&letter.r#final)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(None::<i16>)
                .bind(None::<i16>)
                .bind(none),
            Self::Phrase(phrase) => query
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(&phrase.arabic)
                .bind(&phrase.translation)
                .bind(phrase.transliteration.as_deref())
                .bind(None::<i16>)
                .bind(None::<i16>)
                .bind(none),
            Self::Verse(verse) => query
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(&verse.arabic)
                .bind(&verse.translation)
                .bind(none)
                .bind(i16::try_from(verse.surah).ok())
                .bind(i16::try_from(verse.verse).ok())
                .bind(none),
            Self::Text(text) => query
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(none)
                .bind(None::<i16>)
                .bind(None::<i16>)
                .bind(&text.body),
        }
    }
}

/// The columns [`ElementContent::bind_columns`] binds, `kind` first.
pub const ELEMENT_CONTENT_COLUMNS: [&str; 13] = [
    "kind",
    "letter",
    "letter_name",
    "isolated_form",
    "initial_form",
    "medial_form",
    "final_form",
    "arabic",
    "translation",
    "transliteration",
    "surah",
    "verse",
    "body",
];

/// One element and its audio.
///
/// # Errors
///
/// `not_found` when the element does not exist.
pub async fn load_element(
    conn: &mut PgConnection,
    element_id: Uuid,
) -> Result<ElementResponse, AppError> {
    let row: Option<ElementRow> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {ELEMENT_COLUMNS} FROM {ELEMENT_FROM} WHERE elements.id = $1"
    )))
    .bind(element_id)
    .fetch_optional(&mut *conn)
    .await?;
    row.map(ElementResponse::from)
        .ok_or_else(AppError::not_found)
}

/// The elements of the lessons, each lesson's in order.
///
/// # Errors
///
/// Fails when the database does.
pub async fn load_lesson_elements(
    conn: &mut PgConnection,
    lesson_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<ElementResponse>>, AppError> {
    let rows: Vec<ElementRow> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {ELEMENT_COLUMNS} FROM {ELEMENT_FROM} \
         WHERE elements.lesson_id = ANY($1) ORDER BY elements.lesson_id, elements.position"
    )))
    .bind(lesson_ids)
    .fetch_all(&mut *conn)
    .await?;
    let mut elements: HashMap<Uuid, Vec<ElementResponse>> = HashMap::new();
    for row in rows {
        elements
            .entry(row.lesson_id)
            .or_default()
            .push(ElementResponse::from(row));
    }
    Ok(elements)
}

#[derive(FromRow)]
struct QuestionRow {
    id: Uuid,
    section_id: Uuid,
    kind: QuestionKind,
    source_element_id: Option<Uuid>,
    prompt: Option<String>,
    source_form: Option<LetterForm>,
}

#[derive(FromRow)]
struct ChoiceRow {
    question_id: Uuid,
    text: Option<String>,
    element_id: Option<Uuid>,
    correct: bool,
    accepted: Vec<String>,
}

/// The quizzes of the sections, each section's questions in order, with
/// their source elements and choices.
///
/// # Errors
///
/// Fails when the database does.
pub async fn load_section_questions(
    conn: &mut PgConnection,
    section_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<QuestionResponse>>, AppError> {
    let rows: Vec<QuestionRow> = sqlx::query_as(
        "SELECT id, section_id, kind, source_element_id, prompt, source_form FROM questions \
         WHERE section_id = ANY($1) ORDER BY section_id, position",
    )
    .bind(section_ids)
    .fetch_all(&mut *conn)
    .await?;
    let mut by_section: HashMap<Uuid, Vec<QuestionResponse>> = HashMap::new();
    for question in with_content(conn, rows).await? {
        by_section
            .entry(question.section_id)
            .or_default()
            .push(question);
    }
    Ok(by_section)
}

/// The questions, in no particular order, with their source elements and
/// choices.
///
/// # Errors
///
/// Fails when the database does.
pub async fn load_questions(
    conn: &mut PgConnection,
    question_ids: &[Uuid],
) -> Result<Vec<QuestionResponse>, AppError> {
    let rows: Vec<QuestionRow> = sqlx::query_as(
        "SELECT id, section_id, kind, source_element_id, prompt, source_form FROM questions \
         WHERE id = ANY($1)",
    )
    .bind(question_ids)
    .fetch_all(&mut *conn)
    .await?;
    with_content(conn, rows).await
}

/// The questions, in the order given, with their source elements and choices.
async fn with_content(
    conn: &mut PgConnection,
    questions: Vec<QuestionRow>,
) -> Result<Vec<QuestionResponse>, AppError> {
    let question_ids: Vec<Uuid> = questions.iter().map(|question| question.id).collect();
    let choices: Vec<ChoiceRow> = sqlx::query_as(
        "SELECT question_id, text, element_id, correct, accepted FROM choices \
         WHERE question_id = ANY($1) ORDER BY question_id, position",
    )
    .bind(&question_ids)
    .fetch_all(&mut *conn)
    .await?;
    let element_ids: Vec<Uuid> = questions
        .iter()
        .filter_map(|question| question.source_element_id)
        .chain(choices.iter().filter_map(|choice| choice.element_id))
        .collect();
    let elements: Vec<ElementRow> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {ELEMENT_COLUMNS} FROM {ELEMENT_FROM} WHERE elements.id = ANY($1)"
    )))
    .bind(&element_ids)
    .fetch_all(&mut *conn)
    .await?;
    let elements: HashMap<Uuid, ElementResponse> = elements
        .into_iter()
        .map(|row| (row.id, ElementResponse::from(row)))
        .collect();
    let mut choices_by_question: HashMap<Uuid, Vec<QuestionChoiceResponse>> = HashMap::new();
    for choice in choices {
        let audio = choice
            .element_id
            .and_then(|id| elements.get(&id))
            .and_then(|element| element.audio.clone());
        choices_by_question
            .entry(choice.question_id)
            .or_default()
            .push(QuestionChoiceResponse {
                text: choice.text,
                element_id: choice.element_id,
                audio,
                correct: choice.correct,
                accepted: choice.accepted,
            });
    }
    Ok(questions
        .into_iter()
        .map(|question| QuestionResponse {
            id: question.id,
            section_id: question.section_id,
            kind: question.kind,
            source: question
                .source_element_id
                .and_then(|id| elements.get(&id))
                .cloned(),
            prompt: question.prompt,
            source_form: question.source_form,
            choices: choices_by_question.remove(&question.id).unwrap_or_default(),
        })
        .collect())
}

/// One question, with its source element and choices.
///
/// # Errors
///
/// `not_found` when the question does not exist.
pub async fn load_question(
    conn: &mut PgConnection,
    question_id: Uuid,
) -> Result<QuestionResponse, AppError> {
    let section_id: Option<Uuid> =
        sqlx::query_scalar("SELECT section_id FROM questions WHERE id = $1")
            .bind(question_id)
            .fetch_optional(&mut *conn)
            .await?;
    let section_id = section_id.ok_or_else(AppError::not_found)?;
    load_section_questions(conn, &[section_id])
        .await?
        .remove(&section_id)
        .unwrap_or_default()
        .into_iter()
        .find(|question| question.id == question_id)
        .ok_or_else(AppError::not_found)
}

/// The storage keys of the audios below a course, a section, a lesson or an
/// element, to delete from the store once their rows are gone.
///
/// # Errors
///
/// Fails when the database does.
pub async fn audio_keys_below(
    conn: &mut PgConnection,
    column: AudioScope,
    id: Uuid,
) -> Result<Vec<String>, AppError> {
    let filter = match column {
        AudioScope::Course => "audios.course_id",
        AudioScope::Section => "lessons.section_id",
        AudioScope::Lesson => "elements.lesson_id",
        AudioScope::Element => "elements.id",
    };
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT audios.storage_key FROM audios \
         JOIN elements ON elements.id = audios.element_id \
         JOIN lessons ON lessons.id = elements.lesson_id WHERE {filter} = $1"
    )))
    .bind(id)
    .fetch_all(&mut *conn)
    .await?)
}

#[derive(Clone, Copy, Debug)]
pub enum AudioScope {
    Course,
    Section,
    Lesson,
    Element,
}
