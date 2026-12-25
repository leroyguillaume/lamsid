//! Admins writing courses: sections, lessons, elements and quizzes, their
//! order, and the conflicts the content rules raise.

use axum::http::{StatusCode, header};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::support::TestApp;

fn ids(list: &Value) -> Vec<String> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect()
}

#[sqlx::test]
async fn creates_and_updates_a_course(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let reply = admin
        .post(
            "/v1/courses",
            json!({ "kind": "arabic", "variant": "literary", "title": "Alphabet", "description": "" }),
        )
        .await;
    reply.expect(StatusCode::CREATED);
    let course = reply.json();
    let id = reply.id();
    assert_eq!(reply.headers[header::LOCATION], format!("/v1/courses/{id}"));
    assert_eq!(course["status"], "draft");
    assert_eq!(course["variant"], "literary");

    let reply = admin
        .put(
            &format!("/v1/courses/{id}"),
            json!({
                "kind": "arabic",
                "variant": "darija",
                "title": "Darija",
                "description": "Au quotidien",
                "status": "published",
            }),
        )
        .await;
    reply.expect(StatusCode::OK);
    let updated = reply.json();
    assert_eq!(updated["title"], "Darija");
    assert_eq!(updated["status"], "published");
    assert!(updated["packageVersion"].as_i64() > course["packageVersion"].as_i64());

    let reply = admin
        .put(
            &format!("/v1/courses/{id}"),
            json!({ "kind": "islam", "variant": "darija", "title": "T", "description": "", "status": "draft" }),
        )
        .await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    admin
        .put(
            "/v1/courses/019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20",
            json!({ "kind": "islam", "title": "T", "description": "", "status": "draft" }),
        )
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn refuses_a_kind_change_the_elements_forbid(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, _, lesson) = admin.course("arabic").await;
    admin
        .post(
            &format!("/v1/lessons/{lesson}/elements"),
            json!({
                "kind": "letter", "character": "ب", "name": "bā'",
                "isolated": "ب", "initial": "بـ", "medial": "ـبـ", "final": "ـب",
            }),
        )
        .await
        .expect(StatusCode::CREATED);
    let reply = admin
        .put(
            &format!("/v1/courses/{course}"),
            json!({ "kind": "islam", "title": "Cours", "description": "", "status": "draft" }),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "kind_not_allowed");
}

#[sqlx::test]
async fn returns_the_outline_of_a_course(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, first, lesson) = admin.course("islam").await;
    let second = admin.section(&course, "Deuxième").await;
    let source = admin.phrase(&lesson, "بسم الله").await;
    admin.question(&first, &source).await;

    let outline = admin.get(&format!("/v1/courses/{course}")).await;
    outline.expect(StatusCode::OK);
    let outline = outline.json();
    assert_eq!(ids(&outline["sections"]), [first.clone(), second]);
    assert_eq!(outline["sections"][0]["questionCount"], 1);
    assert_eq!(outline["sections"][0]["lessons"][0]["id"], lesson.as_str());
    assert_eq!(outline["sections"][1]["questionCount"], 0);
}

#[sqlx::test]
async fn lists_new_courses_last(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let first = admin.titled_course("Z").await;

    let second = admin.titled_course("A").await;

    let courses = admin.get("/v1/courses").await.json();
    assert_eq!(ids(&courses["items"]), [first, second]);
}

#[sqlx::test]
async fn lists_the_courses_in_the_order_given(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let a = admin.titled_course("A").await;
    let b = admin.titled_course("B").await;
    let c = admin.titled_course("C").await;

    let reply = admin
        .put("/v1/course-order", json!({ "courseIds": [c, a, b] }))
        .await;

    reply.expect(StatusCode::NO_CONTENT);
    let courses = admin.get("/v1/courses").await.json();
    assert_eq!(ids(&courses["items"]), [c, a, b]);
}

#[sqlx::test]
async fn refuses_a_course_order_that_is_not_a_permutation(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let a = admin.titled_course("A").await;
    let b = admin.titled_course("B").await;

    for wrong in [
        json!([]),
        json!([a]),
        json!([a, b, b]),
        json!([a, "019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20"]),
    ] {
        let reply = admin
            .put("/v1/course-order", json!({ "courseIds": wrong }))
            .await;

        reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.json()["errors"][0]["field"], "courseIds", "{wrong}");
    }
}

#[sqlx::test]
async fn reorders_sections_lessons_elements_and_questions(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, s1, l1) = admin.course("islam").await;
    let s2 = admin.section(&course, "S2").await;
    let s3 = admin.section(&course, "S3").await;
    let reply = admin
        .put(
            &format!("/v1/courses/{course}/section-order"),
            json!({ "sectionIds": [s3, s1, s2] }),
        )
        .await;
    reply.expect(StatusCode::NO_CONTENT);
    let outline = admin.get(&format!("/v1/courses/{course}")).await.json();
    assert_eq!(
        ids(&outline["sections"]),
        [s3.clone(), s1.clone(), s2.clone()]
    );

    for wrong in [
        json!([s1, s2]),
        json!([s1, s2, s3, s3]),
        json!([s1, s2, l1]),
    ] {
        let reply = admin
            .put(
                &format!("/v1/courses/{course}/section-order"),
                json!({ "sectionIds": wrong }),
            )
            .await;
        reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.json()["errors"][0]["field"], "sectionIds");
    }

    let l2 = admin.lesson(&s1, "L2").await;
    admin
        .put(
            &format!("/v1/sections/{s1}/lesson-order"),
            json!({ "lessonIds": [l2, l1] }),
        )
        .await
        .expect(StatusCode::NO_CONTENT);
    let section = admin.get(&format!("/v1/sections/{s1}")).await.json();
    assert_eq!(ids(&section["lessons"]), [l2.clone(), l1.clone()]);

    let e1 = admin.phrase(&l1, "واحد").await;
    let e2 = admin.phrase(&l1, "اثنان").await;
    admin
        .put(
            &format!("/v1/lessons/{l1}/element-order"),
            json!({ "elementIds": [e2, e1] }),
        )
        .await
        .expect(StatusCode::NO_CONTENT);
    let lesson = admin.get(&format!("/v1/lessons/{l1}")).await.json();
    assert_eq!(ids(&lesson["elements"]), [e2.clone(), e1.clone()]);

    let q1 = admin.question(&s1, &e1).await;
    let q2 = admin.question(&s1, &e2).await;
    admin
        .put(
            &format!("/v1/sections/{s1}/question-order"),
            json!({ "questionIds": [q2, q1] }),
        )
        .await
        .expect(StatusCode::NO_CONTENT);
    let section = admin.get(&format!("/v1/sections/{s1}")).await.json();
    assert_eq!(ids(&section["questions"]), [q2, q1]);

    admin
        .put(
            "/v1/courses/019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20/section-order",
            json!({ "sectionIds": [s1] }),
        )
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn renames_sections_and_lessons(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("islam").await;
    let reply = admin
        .put(
            &format!("/v1/sections/{section}"),
            json!({ "title": "Les piliers" }),
        )
        .await;
    reply.expect(StatusCode::OK);
    assert_eq!(reply.json()["title"], "Les piliers");
    assert_eq!(reply.json()["lessons"][0]["id"], lesson.as_str());
    let reply = admin
        .put(
            &format!("/v1/lessons/{lesson}"),
            json!({ "title": "La prière" }),
        )
        .await;
    reply.expect(StatusCode::OK);
    assert_eq!(reply.json()["title"], "La prière");
    assert_eq!(reply.json()["sectionId"], section.as_str());
    admin
        .put(
            "/v1/lessons/019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20",
            json!({ "title": "x" }),
        )
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn writes_each_kind_of_element_where_its_course_allows(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, _, islam_lesson) = admin.course("islam").await;
    let (_, _, arabic_lesson) = admin.course("arabic").await;
    let verse = json!({
        "kind": "verse", "surah": 1, "verse": 2,
        "arabic": "ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ", "translation": "Louange à Allah",
    });
    let reply = admin
        .post(
            &format!("/v1/lessons/{islam_lesson}/elements"),
            verse.clone(),
        )
        .await;
    reply.expect(StatusCode::CREATED);
    let element = reply.json();
    assert_eq!(element["kind"], "verse");
    assert_eq!(element["surah"], 1);
    assert!(element["audio"].is_null());
    let id = reply.id();
    assert_eq!(
        reply.headers[header::LOCATION],
        format!("/v1/elements/{id}")
    );

    let reply = admin
        .post(&format!("/v1/lessons/{arabic_lesson}/elements"), verse)
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "kind_not_allowed");

    let reply = admin
        .put(
            &format!("/v1/elements/{id}"),
            json!({ "kind": "text", "body": "Un paragraphe." }),
        )
        .await;
    reply.expect(StatusCode::OK);
    assert_eq!(reply.json()["body"], "Un paragraphe.");
    assert!(reply.json().get("surah").is_none());

    let reply = admin
        .put(
            &format!("/v1/elements/{id}"),
            json!({
                "kind": "letter", "character": "ب", "name": "bā'",
                "isolated": "ب", "initial": "بـ", "medial": "ـبـ", "final": "ـب",
            }),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "kind_not_allowed");

    admin
        .post(
            &format!("/v1/lessons/{islam_lesson}/elements"),
            json!({ "kind": "verse", "surah": 115, "verse": 1, "arabic": "x", "translation": "x" }),
        )
        .await
        .expect(StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn writes_a_quiz_question_with_its_choices(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let source = admin.phrase(&lesson, "واش راك؟").await;
    let other = admin.phrase(&lesson, "وين راك؟").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            json!({
                "kind": "text_to_audio",
                "sourceElementId": source,
                "choices": [
                    { "elementId": source, "correct": true },
                    { "elementId": other, "correct": false },
                ],
            }),
        )
        .await;
    reply.expect(StatusCode::CREATED);
    let question = reply.json();
    let id = reply.id();
    assert_eq!(
        reply.headers[header::LOCATION],
        format!("/v1/questions/{id}")
    );
    assert_eq!(question["source"]["arabic"], "واش راك؟");
    assert_eq!(question["choices"][1]["elementId"], other.as_str());
    assert!(question["choices"][1]["audio"].is_null());
    assert_eq!(question["choices"][0]["correct"], true);

    let reply = admin
        .put(
            &format!("/v1/questions/{id}"),
            json!({
                "kind": "text_to_translation",
                "sourceElementId": other,
                "choices": [
                    { "text": "Où es-tu ?", "correct": true },
                    { "text": "Comment vas-tu ?", "correct": false },
                    { "text": "Qui es-tu ?", "correct": false },
                ],
            }),
        )
        .await;
    reply.expect(StatusCode::OK);
    let question = reply.json();
    assert_eq!(question["kind"], "text_to_translation");
    assert_eq!(question["source"]["id"], other.as_str());
    assert_eq!(question["choices"].as_array().unwrap().len(), 3);
    assert!(question["choices"][0]["elementId"].is_null());

    admin
        .delete(&format!("/v1/questions/{id}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    admin
        .delete(&format!("/v1/questions/{id}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    let section = admin.get(&format!("/v1/sections/{section}")).await.json();
    assert_eq!(section["questions"], json!([]));
}

/// A `text_to_audio` question on the medial form of `source`.
fn medial_question(source: &str, other: &str) -> Value {
    json!({
        "kind": "text_to_audio",
        "sourceElementId": source,
        "sourceForm": "medial",
        "choices": [
            { "elementId": source, "correct": true },
            { "elementId": other, "correct": false },
        ],
    })
}

#[sqlx::test]
async fn asks_for_the_audio_of_a_letter_form(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let letter = admin.letter(&lesson).await;
    let other = admin.phrase(&lesson, "سلام").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            medial_question(&letter, &other),
        )
        .await;

    reply.expect(StatusCode::CREATED);
    let question = reply.json();
    assert_eq!(question["sourceForm"], "medial");
    assert_eq!(question["source"]["medial"], "ـبـ");
}

#[sqlx::test]
async fn clears_the_letter_form_when_the_question_changes_kind(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let letter = admin.letter(&lesson).await;
    let other = admin.phrase(&lesson, "سلام").await;
    let id = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            medial_question(&letter, &other),
        )
        .await
        .id();

    let reply = admin
        .put(
            &format!("/v1/questions/{id}"),
            json!({
                "kind": "audio_to_text",
                "sourceElementId": letter,
                "choices": [
                    { "text": "ـبـ", "correct": true },
                    { "text": "ـتـ", "correct": false },
                ],
            }),
        )
        .await;

    reply.expect(StatusCode::OK);
    assert!(reply.json()["sourceForm"].is_null());
}

#[sqlx::test]
async fn refuses_a_letter_form_outside_a_letter_to_audio_question(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let letter = admin.letter(&lesson).await;
    let phrase = admin.phrase(&lesson, "سلام").await;
    let audio_to_text = json!({
        "kind": "audio_to_text",
        "sourceElementId": letter,
        "sourceForm": "medial",
        "choices": [{ "text": "ـبـ", "correct": true }, { "text": "ـتـ", "correct": false }],
    });

    for body in [medial_question(&phrase, &letter), audio_to_text] {
        let reply = admin
            .post(&format!("/v1/sections/{section}/questions"), body.clone())
            .await;

        reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.json()["errors"][0]["field"], "sourceForm", "{body}");
    }
}

#[sqlx::test]
async fn keeps_an_element_a_letter_while_a_question_shows_its_form(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let letter = admin.letter(&lesson).await;
    let other = admin.phrase(&lesson, "سلام").await;
    admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            medial_question(&letter, &other),
        )
        .await
        .expect(StatusCode::CREATED);

    let reply = admin
        .put(
            &format!("/v1/elements/{letter}"),
            json!({ "kind": "phrase", "arabic": "ب", "translation": "b" }),
        )
        .await;

    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "element_in_use");
}

#[sqlx::test]
async fn keeps_quiz_elements_inside_the_course_and_out_of_texts(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("islam").await;
    let (_, _, elsewhere) = admin.course("islam").await;
    let foreign = admin.phrase(&elsewhere, "سلام").await;
    let text = admin
        .post(
            &format!("/v1/lessons/{lesson}/elements"),
            json!({ "kind": "text", "body": "Un paragraphe." }),
        )
        .await
        .id();
    let question = |source: &str| {
        json!({
            "kind": "audio_to_text",
            "sourceElementId": source,
            "choices": [{ "text": "a", "correct": true }, { "text": "b", "correct": false }],
        })
    };

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            question(&foreign),
        )
        .await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json()["errors"][0]["field"], "sourceElementId");

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            question(&text),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "kind_not_allowed");

    let source = admin.phrase(&lesson, "سلام").await;
    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            json!({
                "kind": "text_to_audio",
                "sourceElementId": source,
                "choices": [
                    { "elementId": source, "correct": true },
                    { "elementId": foreign, "correct": false },
                ],
            }),
        )
        .await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json()["errors"][0]["field"], "choices[1].elementId");

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            json!({
                "kind": "audio_to_text",
                "sourceElementId": source,
                "choices": [{ "text": "a", "correct": true }, { "text": "b", "correct": true }],
            }),
        )
        .await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
}

/// A `translation_to_audio` question on `source`.
fn translation_to_audio(source: &str, other: &str) -> Value {
    json!({
        "kind": "translation_to_audio",
        "sourceElementId": source,
        "choices": [
            { "elementId": source, "correct": true },
            { "elementId": other, "correct": false },
        ],
    })
}

#[sqlx::test]
async fn asks_for_the_audio_of_a_translation(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let source = admin.phrase(&lesson, "شكرا").await;
    let other = admin.phrase(&lesson, "سلام").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            translation_to_audio(&source, &other),
        )
        .await;

    reply.expect(StatusCode::CREATED);
    let question = reply.json();
    assert_eq!(question["kind"], "translation_to_audio");
    assert_eq!(question["choices"][1]["elementId"], other.as_str());
}

/// A `list` question with two answers.
fn list_question(second_correct: bool) -> Value {
    json!({
        "kind": "list",
        "prompt": "Cite les deux attestations",
        "choices": [
            { "text": "L'unicité de Dieu", "correct": true, "accepted": ["tawhid"] },
            { "text": "Le messager", "correct": second_correct },
        ],
    })
}

#[sqlx::test]
async fn asks_for_a_list_of_answers_to_type(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, _) = admin.course("islam").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            list_question(true),
        )
        .await;

    reply.expect(StatusCode::CREATED);
    let question = reply.json();
    assert_eq!(question["prompt"], "Cite les deux attestations");
    assert!(question["source"].is_null());
    assert_eq!(question["choices"][0]["accepted"], json!(["tawhid"]));
    assert_eq!(question["choices"][1]["accepted"], json!([]));
}

#[sqlx::test]
async fn refuses_a_list_with_a_wrong_answer(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, _) = admin.course("islam").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            list_question(false),
        )
        .await;

    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn turns_a_list_into_a_question_about_an_element(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("islam").await;
    let source = admin.phrase(&lesson, "شكرا").await;
    let id = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            list_question(true),
        )
        .await
        .id();

    let reply = admin
        .put(&format!("/v1/questions/{id}"), translation_to_text(&source))
        .await;

    reply.expect(StatusCode::OK);
    let question = reply.json();
    assert!(question["prompt"].is_null());
    assert_eq!(question["source"]["id"], source.as_str());
}

/// A `translation_to_text` question on `source`.
fn translation_to_text(source: &str) -> Value {
    json!({
        "kind": "translation_to_text",
        "sourceElementId": source,
        "choices": [
            { "text": "شكرا", "correct": true },
            { "text": "سلام", "correct": false },
        ],
    })
}

#[sqlx::test]
async fn asks_for_the_arabic_of_a_translation(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let source = admin.phrase(&lesson, "شكرا").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            translation_to_text(&source),
        )
        .await;

    reply.expect(StatusCode::CREATED);
    let question = reply.json();
    assert_eq!(question["kind"], "translation_to_text");
    assert_eq!(question["choices"][0]["text"], "شكرا");
}

#[sqlx::test]
async fn refuses_to_ask_for_the_arabic_of_a_letter_by_its_translation(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let letter = admin.letter(&lesson).await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            translation_to_text(&letter),
        )
        .await;

    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json()["errors"][0]["field"], "sourceElementId");
}

#[sqlx::test]
async fn refuses_to_ask_for_the_translation_of_a_letter(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let letter = admin.letter(&lesson).await;
    let other = admin.phrase(&lesson, "سلام").await;

    let reply = admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            translation_to_audio(&letter, &other),
        )
        .await;

    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json()["errors"][0]["field"], "sourceElementId");
}

#[sqlx::test]
async fn refuses_to_turn_a_phrase_into_a_letter_while_its_translation_is_asked(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("arabic").await;
    let source = admin.phrase(&lesson, "شكرا").await;
    let other = admin.phrase(&lesson, "سلام").await;
    admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            translation_to_audio(&source, &other),
        )
        .await
        .expect(StatusCode::CREATED);

    let reply = admin
        .put(
            &format!("/v1/elements/{source}"),
            json!({
                "kind": "letter",
                "character": "ب",
                "name": "bā'",
                "isolated": "ب",
                "initial": "بـ",
                "medial": "ـبـ",
                "final": "ـب",
            }),
        )
        .await;

    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "element_in_use");
}

#[sqlx::test]
async fn refuses_to_delete_or_empty_an_element_a_question_uses(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, first, lesson) = admin.course("islam").await;
    let source = admin.phrase(&lesson, "سلام").await;
    let second = admin.section(&course, "Deuxième").await;
    admin.question(&second, &source).await;

    for uri in [
        format!("/v1/elements/{source}"),
        format!("/v1/lessons/{lesson}"),
        format!("/v1/sections/{first}"),
    ] {
        let reply = admin.delete(&uri).await;
        reply.expect(StatusCode::CONFLICT);
        assert_eq!(reply.code(), "element_in_use", "{uri}");
    }
    let reply = admin
        .put(
            &format!("/v1/elements/{source}"),
            json!({ "kind": "text", "body": "Un paragraphe." }),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "element_in_use");
}

#[sqlx::test]
async fn deletes_content_with_what_it_holds(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, section, lesson) = admin.course("islam").await;
    let source = admin.phrase(&lesson, "سلام").await;
    admin.question(&section, &source).await;
    let other_lesson = admin.lesson(&section, "Autre").await;
    let element = admin.phrase(&other_lesson, "شكرا").await;

    admin
        .delete(&format!("/v1/elements/{element}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    admin
        .delete(&format!("/v1/elements/{element}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    admin
        .delete(&format!("/v1/lessons/{other_lesson}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    admin
        .get(&format!("/v1/lessons/{other_lesson}"))
        .await
        .expect(StatusCode::NOT_FOUND);

    admin
        .delete(&format!("/v1/sections/{section}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    admin
        .delete(&format!("/v1/sections/{section}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    let outline = admin.get(&format!("/v1/courses/{course}")).await.json();
    assert_eq!(outline["sections"], json!([]));
    admin
        .delete("/v1/sections/not-an-id")
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn appends_new_content_after_the_last_one(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, _, _) = admin.course("islam").await;
    admin
        .post(
            "/v1/courses/019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20/sections",
            json!({ "title": "x" }),
        )
        .await
        .expect(StatusCode::NOT_FOUND);
    let created = admin
        .post(
            &format!("/v1/courses/{course}/sections"),
            json!({ "title": "Fin" }),
        )
        .await;
    created.expect(StatusCode::CREATED);
    assert_eq!(
        created.headers[header::LOCATION],
        format!("/v1/sections/{}", created.id())
    );
    let outline = admin.get(&format!("/v1/courses/{course}")).await.json();
    assert_eq!(outline["sections"][1]["title"], "Fin");
}

#[sqlx::test]
async fn deletes_a_course_with_everything_in_it(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, section, lesson) = admin.course("islam").await;
    let source = admin.phrase(&lesson, "سلام").await;
    let question = admin.question(&section, &source).await;
    let later = admin.section(&course, "Suite").await;
    let other = admin
        .phrase(&admin.lesson(&later, "Leçon").await, "شكرا")
        .await;
    admin
        .post(
            &format!("/v1/sections/{section}/questions"),
            json!({
                "kind": "text_to_audio",
                "sourceElementId": source,
                "choices": [
                    { "elementId": source, "correct": true },
                    { "elementId": other, "correct": false },
                ],
            }),
        )
        .await
        .expect(StatusCode::CREATED);
    admin.publish(&course).await;
    let uri = format!("/v1/courses/{course}");

    user.delete(&uri).await.expect(StatusCode::FORBIDDEN);
    admin.delete(&uri).await.expect(StatusCode::NO_CONTENT);

    for uri in [
        uri.clone(),
        format!("/v1/courses/{course}/package"),
        format!("/v1/sections/{section}"),
        format!("/v1/lessons/{lesson}"),
    ] {
        admin.get(&uri).await.expect(StatusCode::NOT_FOUND);
    }
    admin
        .put(
            &format!("/v1/questions/{question}"),
            json!({
                "kind": "audio_to_translation",
                "sourceElementId": source,
                "choices": [
                    { "text": "Oui", "correct": true },
                    { "text": "Non", "correct": false },
                ],
            }),
        )
        .await
        .expect(StatusCode::NOT_FOUND);
    assert_eq!(admin.get("/v1/courses").await.json()["total"], 0);
    assert_eq!(user.get("/v1/courses").await.json()["total"], 0);

    admin.delete(&uri).await.expect(StatusCode::NO_CONTENT);
    admin
        .delete("/v1/courses/not-an-id")
        .await
        .expect(StatusCode::NOT_FOUND);
}
