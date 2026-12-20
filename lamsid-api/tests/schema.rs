//! The domain rules the database schema enforces on its own.

use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

fn violated_constraint(error: &sqlx::Error) -> String {
    error
        .as_database_error()
        .and_then(|error| error.constraint())
        .unwrap_or_else(|| panic!("not a constraint violation: {error}"))
        .to_owned()
}

async fn insert_course(
    pool: &PgPool,
    kind: &str,
    variant: Option<&str>,
) -> Result<Uuid, sqlx::Error> {
    sqlx::query_scalar(
        "INSERT INTO courses (kind, variant, title, description) \
         VALUES ($1, $2, 'Cours', '') RETURNING id",
    )
    .bind(kind)
    .bind(variant)
    .fetch_one(pool)
    .await
}

/// A course of `kind` with one section holding one lesson; returns the ids of
/// the course, the section and the lesson.
async fn seed_course(pool: &PgPool, kind: &str) -> (Uuid, Uuid, Uuid) {
    let variant = (kind == "arabic").then_some("darija");
    let course = insert_course(pool, kind, variant).await.unwrap();
    let section: Uuid = sqlx::query_scalar(
        "INSERT INTO sections (course_id, position, title) VALUES ($1, 0, 'Section') RETURNING id",
    )
    .bind(course)
    .fetch_one(pool)
    .await
    .unwrap();
    let lesson: Uuid = sqlx::query_scalar(
        "INSERT INTO lessons (section_id, course_id, position, title) \
         VALUES ($1, $2, 0, 'Leçon') RETURNING id",
    )
    .bind(section)
    .bind(course)
    .fetch_one(pool)
    .await
    .unwrap();
    (course, section, lesson)
}

async fn insert_phrase(pool: &PgPool, course: Uuid, lesson: Uuid, position: i32) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO elements (lesson_id, course_id, course_kind, position, kind, arabic, translation) \
         SELECT $1, id, kind, $2, 'phrase', 'سلام', 'Paix' FROM courses WHERE id = $3 RETURNING id",
    )
    .bind(lesson)
    .bind(position)
    .bind(course)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn insert_letter(pool: &PgPool, course: Uuid, lesson: Uuid) -> Result<Uuid, sqlx::Error> {
    sqlx::query_scalar(
        "INSERT INTO elements (lesson_id, course_id, course_kind, position, kind, \
         letter, letter_name, isolated_form, initial_form, medial_form, final_form) \
         SELECT $1, id, kind, 10, 'letter', 'ب', 'bā''', 'ب', 'بـ', 'ـبـ', 'ـب' \
         FROM courses WHERE id = $2 RETURNING id",
    )
    .bind(lesson)
    .bind(course)
    .fetch_one(pool)
    .await
}

async fn insert_question(
    tx: &mut Transaction<'_, Postgres>,
    course: Uuid,
    section: Uuid,
    kind: &str,
    source: Uuid,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO questions (section_id, course_id, position, kind, source_element_id, \
         source_element_kind) VALUES ($1, $2, 0, $3, $4, 'phrase') RETURNING id",
    )
    .bind(section)
    .bind(course)
    .bind(kind)
    .bind(source)
    .fetch_one(&mut **tx)
    .await
    .unwrap()
}

async fn insert_text_choice(
    tx: &mut Transaction<'_, Postgres>,
    question: Uuid,
    position: i32,
    correct: bool,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO choices (question_id, course_id, question_kind, position, text, correct) \
         SELECT id, course_id, kind, $2, 'Réponse', $3 FROM questions WHERE id = $1",
    )
    .bind(question)
    .bind(position)
    .bind(correct)
    .execute(&mut **tx)
    .await
    .map(|_| ())
}

async fn content_version(pool: &PgPool, course: Uuid) -> i64 {
    sqlx::query_scalar("SELECT content_version FROM courses WHERE id = $1")
        .bind(course)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn requires_a_variant_for_arabic_courses_only(pool: PgPool) {
    insert_course(&pool, "arabic", Some("literary"))
        .await
        .unwrap();
    insert_course(&pool, "islam", None).await.unwrap();
    for (kind, variant) in [("arabic", None), ("islam", Some("darija"))] {
        let error = insert_course(&pool, kind, variant).await.unwrap_err();
        assert_eq!(violated_constraint(&error), "courses_variant_check");
    }
}

#[sqlx::test]
async fn keeps_letters_out_of_islam_courses(pool: PgPool) {
    let (course, _, lesson) = seed_course(&pool, "islam").await;
    let error = insert_letter(&pool, course, lesson).await.unwrap_err();
    assert_eq!(
        violated_constraint(&error),
        "elements_kind_course_kind_check"
    );
}

#[sqlx::test]
async fn refuses_a_kind_change_the_course_content_does_not_allow(pool: PgPool) {
    let (course, _, lesson) = seed_course(&pool, "arabic").await;
    insert_letter(&pool, course, lesson).await.unwrap();
    let error = sqlx::query("UPDATE courses SET kind = 'islam', variant = NULL WHERE id = $1")
        .bind(course)
        .execute(&pool)
        .await
        .unwrap_err();
    assert_eq!(
        violated_constraint(&error),
        "elements_kind_course_kind_check"
    );
}

#[sqlx::test]
async fn requires_exactly_one_correct_choice(pool: PgPool) {
    let (course, section, lesson) = seed_course(&pool, "arabic").await;
    let phrase = insert_phrase(&pool, course, lesson, 0).await;

    let mut tx = pool.begin().await.unwrap();
    let question = insert_question(&mut tx, course, section, "audio_to_text", phrase).await;
    insert_text_choice(&mut tx, question, 0, false)
        .await
        .unwrap();
    insert_text_choice(&mut tx, question, 1, false)
        .await
        .unwrap();
    let error = tx.commit().await.unwrap_err();
    assert_eq!(violated_constraint(&error), "questions_choices_check");

    let mut tx = pool.begin().await.unwrap();
    let question = insert_question(&mut tx, course, section, "audio_to_text", phrase).await;
    insert_text_choice(&mut tx, question, 0, true)
        .await
        .unwrap();
    let error = insert_text_choice(&mut tx, question, 1, true)
        .await
        .unwrap_err();
    assert_eq!(violated_constraint(&error), "choices_single_correct_idx");
    tx.rollback().await.unwrap();

    let mut tx = pool.begin().await.unwrap();
    let question = insert_question(&mut tx, course, section, "audio_to_text", phrase).await;
    insert_text_choice(&mut tx, question, 0, true)
        .await
        .unwrap();
    insert_text_choice(&mut tx, question, 1, false)
        .await
        .unwrap();
    tx.commit().await.unwrap();
}

#[sqlx::test]
async fn takes_element_choices_from_the_same_course_only(pool: PgPool) {
    let (course, section, lesson) = seed_course(&pool, "arabic").await;
    let (other_course, _, other_lesson) = seed_course(&pool, "arabic").await;
    let phrase = insert_phrase(&pool, course, lesson, 0).await;
    let foreign = insert_phrase(&pool, other_course, other_lesson, 0).await;

    let mut tx = pool.begin().await.unwrap();
    let question = insert_question(&mut tx, course, section, "text_to_audio", phrase).await;
    let error = sqlx::query(
        "INSERT INTO choices (question_id, course_id, question_kind, position, element_id, \
         element_kind, correct) VALUES ($1, $2, 'text_to_audio', 0, $3, 'phrase', true)",
    )
    .bind(question)
    .bind(course)
    .bind(foreign)
    .execute(&mut *tx)
    .await
    .unwrap_err();
    assert_eq!(violated_constraint(&error), "choices_element_fkey");
    tx.rollback().await.unwrap();

    let mut tx = pool.begin().await.unwrap();
    let question = insert_question(&mut tx, course, section, "text_to_audio", phrase).await;
    let error = insert_text_choice(&mut tx, question, 0, true)
        .await
        .unwrap_err();
    assert_eq!(violated_constraint(&error), "choices_answer_check");
}

#[sqlx::test]
async fn bumps_the_package_version_on_any_content_change(pool: PgPool) {
    let (course, _, lesson) = seed_course(&pool, "islam").await;
    let before = content_version(&pool, course).await;
    insert_phrase(&pool, course, lesson, 0).await;
    let after_insert = content_version(&pool, course).await;
    assert!(after_insert > before);

    sqlx::query("UPDATE courses SET status = 'published' WHERE id = $1")
        .bind(course)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(content_version(&pool, course).await, after_insert);

    sqlx::query("UPDATE courses SET title = 'Autre titre' WHERE id = $1")
        .bind(course)
        .execute(&pool)
        .await
        .unwrap();
    assert!(content_version(&pool, course).await > after_insert);
}

async fn insert_user(pool: &PgPool, email: &str, role: &str) -> Result<Uuid, sqlx::Error> {
    sqlx::query_scalar(
        "INSERT INTO users (email, password_hash, role) VALUES ($1, 'hash', $2) RETURNING id",
    )
    .bind(email)
    .bind(role)
    .fetch_one(pool)
    .await
}

#[sqlx::test]
async fn allows_a_single_super_admin(pool: PgPool) {
    insert_user(&pool, "root@example.org", "super_admin")
        .await
        .unwrap();
    let error = insert_user(&pool, "other@example.org", "super_admin")
        .await
        .unwrap_err();
    assert_eq!(violated_constraint(&error), "users_single_super_admin_idx");
}

#[sqlx::test]
async fn stores_emails_lower_cased(pool: PgPool) {
    let error = insert_user(&pool, "Amine@Example.org", "user")
        .await
        .unwrap_err();
    assert_eq!(violated_constraint(&error), "users_email_check");
}

async fn insert_attempt(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    (course, section): (Uuid, Uuid),
    score: i32,
    xp_awarded: i32,
) -> Result<u64, sqlx::Error> {
    sqlx::query(
        "INSERT INTO quiz_attempts (user_id, id, course_id, section_id, score, question_count, \
         completed_at, local_date, xp_awarded) \
         VALUES ($1, $2, $3, $4, $5, 5, now(), current_date, $6) \
         ON CONFLICT (user_id, id) DO NOTHING",
    )
    .bind(user)
    .bind(id)
    .bind(course)
    .bind(section)
    .bind(score)
    .bind(xp_awarded)
    .execute(pool)
    .await
    .map(|result| result.rows_affected())
}

async fn enroll(pool: &PgPool, user: Uuid, course: Uuid) {
    sqlx::query("INSERT INTO enrollments (user_id, course_id) VALUES ($1, $2)")
        .bind(user)
        .bind(course)
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test]
async fn records_an_attempt_sent_twice_once(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    let (course, section, _) = seed_course(&pool, "islam").await;
    enroll(&pool, user, course).await;
    let attempt = Uuid::now_v7();
    let first = insert_attempt(&pool, user, attempt, (course, section), 4, 50).await;
    let second = insert_attempt(&pool, user, attempt, (course, section), 4, 50).await;
    assert_eq!(first.unwrap(), 1);
    assert_eq!(second.unwrap(), 0);
}

#[sqlx::test]
async fn passes_at_80_percent_and_awards_the_first_pass_once(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    let (course, section, _) = seed_course(&pool, "islam").await;
    enroll(&pool, user, course).await;
    let failed = insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 3, 10).await;
    assert_eq!(
        violated_constraint(&failed.unwrap_err()),
        "quiz_attempts_xp_awarded_check"
    );
    insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 4, 50)
        .await
        .unwrap();
    let again = insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 5, 50).await;
    assert_eq!(
        violated_constraint(&again.unwrap_err()),
        "quiz_attempts_first_pass_idx"
    );
    insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 5, 10)
        .await
        .unwrap();
}

#[sqlx::test]
async fn requires_an_enrollment_for_an_attempt(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    let (course, section, _) = seed_course(&pool, "islam").await;
    let error = insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 0, 0)
        .await
        .unwrap_err();
    assert_eq!(violated_constraint(&error), "quiz_attempts_enrollment_fkey");
}

#[sqlx::test]
async fn keeps_attempts_and_their_xp_when_the_section_goes(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    let (course, section, _) = seed_course(&pool, "islam").await;
    enroll(&pool, user, course).await;
    insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 5, 50)
        .await
        .unwrap();
    sqlx::query("DELETE FROM sections WHERE id = $1")
        .bind(section)
        .execute(&pool)
        .await
        .unwrap();
    let xp: i64 = sqlx::query_scalar(
        "SELECT sum(xp_awarded) FROM quiz_attempts WHERE user_id = $1 AND section_id IS NULL",
    )
    .bind(user)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(xp, 50);
}

#[sqlx::test]
async fn never_changes_the_completion_of_a_course(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    let (course, _, _) = seed_course(&pool, "islam").await;
    enroll(&pool, user, course).await;
    let complete = "UPDATE enrollments SET completed_at = $3 WHERE user_id = $1 AND course_id = $2";
    sqlx::query(complete)
        .bind(user)
        .bind(course)
        .bind(Some(chrono::DateTime::UNIX_EPOCH))
        .execute(&pool)
        .await
        .unwrap();
    let error = sqlx::query(complete)
        .bind(user)
        .bind(course)
        .bind(None::<chrono::DateTime<chrono::Utc>>)
        .execute(&pool)
        .await
        .unwrap_err();
    assert_eq!(
        violated_constraint(&error),
        "enrollments_completed_at_check"
    );
}

#[sqlx::test]
async fn keeps_attempts_and_their_xp_when_the_course_goes(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    let (course, section, _) = seed_course(&pool, "islam").await;
    enroll(&pool, user, course).await;
    insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 5, 50)
        .await
        .unwrap();
    sqlx::query("DELETE FROM courses WHERE id = $1")
        .bind(course)
        .execute(&pool)
        .await
        .unwrap();
    let kept: Vec<(Option<Uuid>, Option<Uuid>, i32)> = sqlx::query_as(
        "SELECT course_id, section_id, xp_awarded FROM quiz_attempts WHERE user_id = $1",
    )
    .bind(user)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(kept, [(None, None, 50)]);
    let enrollments: i64 = sqlx::query_scalar("SELECT count(*) FROM enrollments")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(enrollments, 0);
}

#[sqlx::test]
async fn deletes_attempts_with_their_user(pool: PgPool) {
    let user = insert_user(&pool, "amine@example.org", "user")
        .await
        .unwrap();
    for _ in 0..2 {
        let (course, section, _) = seed_course(&pool, "islam").await;
        enroll(&pool, user, course).await;
        insert_attempt(&pool, user, Uuid::now_v7(), (course, section), 5, 50)
            .await
            .unwrap();
    }
    sqlx::query("DELETE FROM courses WHERE id = (SELECT id FROM courses LIMIT 1)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    let attempts: i64 = sqlx::query_scalar("SELECT count(*) FROM quiz_attempts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(attempts, 0);
}

#[sqlx::test]
async fn keeps_a_way_to_sign_in_and_google_accounts_verified(pool: PgPool) {
    let without_any: Result<Uuid, _> =
        sqlx::query_scalar("INSERT INTO users (email) VALUES ('amine@example.org') RETURNING id")
            .fetch_one(&pool)
            .await;
    assert_eq!(
        violated_constraint(&without_any.unwrap_err()),
        "users_sign_in_check"
    );
    let unverified = sqlx::query(
        "INSERT INTO users (email, google_subject) VALUES ('amine@example.org', 'g-1')",
    )
    .execute(&pool)
    .await;
    assert_eq!(
        violated_constraint(&unverified.unwrap_err()),
        "users_google_email_verified_check"
    );
    sqlx::query(
        "INSERT INTO users (email, google_subject, email_verified_at) \
         VALUES ('amine@example.org', 'g-1', now())",
    )
    .execute(&pool)
    .await
    .unwrap();
    let same_subject = sqlx::query(
        "INSERT INTO users (email, google_subject, email_verified_at) \
         VALUES ('yasmine@example.org', 'g-1', now())",
    )
    .execute(&pool)
    .await;
    assert_eq!(
        violated_constraint(&same_subject.unwrap_err()),
        "users_google_subject_key"
    );
}
