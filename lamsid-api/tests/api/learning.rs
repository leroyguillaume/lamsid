//! Users reading courses, downloading them, enrolling, sending quiz
//! attempts, and the progress, XP, streak and badges they earn.

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use crate::support::{Client, TestApp};

/// A finished attempt at a quiz of `question_count` questions.
fn attempt(section: &str, score: u32, local_date: &str) -> Value {
    json!({
        "id": Uuid::now_v7(),
        "sectionId": section,
        "score": score,
        "questionCount": 5,
        "completedAt": format!("{local_date}T18:00:00Z"),
        "localDate": local_date,
    })
}

async fn send_attempts(user: &Client<'_>, attempts: &[Value]) -> Value {
    let reply = user
        .post(
            "/v1/users/me/quiz-attempts",
            json!({ "attempts": attempts }),
        )
        .await;
    reply.expect(StatusCode::OK);
    reply.json()
}

/// A published course of `sections` sections, each with a lesson; returns
/// the course and its sections.
async fn published_course(admin: &Client<'_>, sections: usize) -> (String, Vec<String>) {
    let (course, first, _) = admin.course("islam").await;
    let mut ids = vec![first];
    for index in 1..sections {
        ids.push(admin.section(&course, &format!("Section {index}")).await);
    }
    admin.publish(&course).await;
    (course, ids)
}

#[sqlx::test]
async fn shows_users_the_published_courses_only(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (draft, section, lesson) = admin.course("islam").await;
    let (published, _) = published_course(&admin, 1).await;

    let page = user.get("/v1/courses?status=draft").await;
    page.expect(StatusCode::OK);
    let page = page.json();
    assert_eq!(page["total"], 1);
    assert_eq!(page["items"][0]["id"], published.as_str());
    let all = admin.get("/v1/courses").await.json();
    assert_eq!(all["total"], 2);
    let drafts = admin.get("/v1/courses?status=draft").await.json();
    assert_eq!(drafts["items"][0]["id"], draft.as_str());
    let arabic = admin.get("/v1/courses?kind=arabic").await.json();
    assert_eq!(arabic["total"], 0);

    for uri in [
        format!("/v1/courses/{draft}"),
        format!("/v1/sections/{section}"),
        format!("/v1/lessons/{lesson}"),
        format!("/v1/courses/{draft}/package"),
    ] {
        user.get(&uri).await.expect(StatusCode::NOT_FOUND);
        admin.get(&uri).await.expect(StatusCode::OK);
    }
    user.get(&format!("/v1/courses/{published}"))
        .await
        .expect(StatusCode::OK);
}

#[sqlx::test]
async fn serves_a_section_with_its_quiz_and_answers(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, section, lesson) = admin.course("islam").await;
    let source = admin.phrase(&lesson, "سلام").await;
    admin.question(&section, &source).await;
    admin.publish(&course).await;

    let section = user.get(&format!("/v1/sections/{section}")).await;
    section.expect(StatusCode::OK);
    let section = section.json();
    assert_eq!(section["courseId"], course.as_str());
    let question = &section["questions"][0];
    assert_eq!(question["source"]["id"], source.as_str());
    assert_eq!(question["choices"][0]["correct"], true);
}

#[sqlx::test]
async fn packages_a_course_with_its_version_and_audio(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, section, lesson) = admin.course("arabic").await;
    let source = admin.phrase(&lesson, "واش راك؟").await;
    let audio = admin
        .upload(&format!("/v1/elements/{source}/audio"), "audio/mpeg", b"x")
        .await
        .id();
    admin.question(&section, &source).await;
    admin.publish(&course).await;

    let package = user.get(&format!("/v1/courses/{course}/package")).await;
    package.expect(StatusCode::OK);
    let package = package.json();
    assert_eq!(package["version"], package["course"]["packageVersion"]);
    assert_eq!(package["sections"][0]["id"], section.as_str());
    let element = &package["sections"][0]["lessons"][0]["elements"][0];
    assert_eq!(element["audio"]["id"], audio.as_str());
    assert_eq!(
        package["sections"][0]["questions"][0]["choices"][0]["correct"],
        true
    );
    assert_eq!(package["audios"][0]["id"], audio.as_str());

    admin.phrase(&lesson, "شكرا").await;
    let updated = user
        .get(&format!("/v1/courses/{course}/package"))
        .await
        .json();
    assert!(updated["version"].as_i64() > package["version"].as_i64());
}

#[sqlx::test]
async fn enrolls_once(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, sections) = published_course(&admin, 2).await;
    let (draft, _, _) = admin.course("islam").await;
    let uri = format!("/v1/users/me/enrollments/{course}");

    user.get(&uri).await.expect(StatusCode::NOT_FOUND);
    let reply = user.put(&uri, json!({})).await;
    reply.expect(StatusCode::CREATED);
    let enrollment = reply.json();
    assert_eq!(enrollment["course"]["id"], course.as_str());
    assert!(enrollment["completedAt"].is_null());
    assert_eq!(enrollment["sections"][0]["sectionId"], sections[0].as_str());
    assert_eq!(enrollment["sections"][0]["unlocked"], true);
    assert_eq!(enrollment["sections"][1]["unlocked"], false);

    user.put(&uri, json!({})).await.expect(StatusCode::OK);
    user.get(&uri).await.expect(StatusCode::OK);
    user.put(&format!("/v1/users/me/enrollments/{draft}"), json!({}))
        .await
        .expect(StatusCode::NOT_FOUND);

    let list = user.get("/v1/users/me/enrollments").await;
    list.expect(StatusCode::OK);
    assert_eq!(list.json()["total"], 1);
}

#[sqlx::test]
async fn records_a_batch_of_attempts_once(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, sections) = published_course(&admin, 2).await;
    admin
        .delete(&format!("/v1/sections/{}", sections[1]))
        .await
        .expect(StatusCode::NO_CONTENT);

    let batch = [
        attempt(&sections[0], 3, "2026-12-01"),
        attempt(&sections[1], 5, "2026-12-01"),
    ];
    let reply = send_attempts(&user, &batch).await;
    assert_eq!(reply["results"][0]["id"], batch[0]["id"]);
    assert_eq!(reply["results"][0]["outcome"], "recorded");
    assert_eq!(reply["results"][1]["outcome"], "section_not_found");

    let again = send_attempts(&user, &batch[..1]).await;
    assert_eq!(again["results"][0]["outcome"], "recorded");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM quiz_attempts")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(count, 1);

    user.get(&format!("/v1/users/me/enrollments/{course}"))
        .await
        .expect(StatusCode::OK);

    let reply = user
        .post(
            "/v1/users/me/quiz-attempts",
            json!({ "attempts": [{
                "id": Uuid::now_v7(), "sectionId": sections[0], "score": 6,
                "questionCount": 5, "completedAt": "2026-12-01T18:00:00Z",
                "localDate": "2026-12-01",
            }] }),
        )
        .await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn passes_sections_unlocks_the_next_and_completes_the_course_once(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, sections) = published_course(&admin, 3).await;
    let uri = format!("/v1/users/me/enrollments/{course}");

    send_attempts(&user, &[attempt(&sections[0], 3, "2026-12-01")]).await;
    let enrollment = user.get(&uri).await.json();
    assert!(enrollment["sections"][0]["passedAt"].is_null());
    assert_eq!(enrollment["sections"][1]["unlocked"], false);

    send_attempts(&user, &[attempt(&sections[0], 4, "2026-12-02")]).await;
    let enrollment = user.get(&uri).await.json();
    assert_eq!(
        enrollment["sections"][0]["passedAt"],
        "2026-12-02T18:00:00Z"
    );
    assert_eq!(enrollment["sections"][1]["unlocked"], true);
    assert_eq!(enrollment["sections"][2]["unlocked"], false);

    send_attempts(&user, &[attempt(&sections[2], 5, "2026-12-03")]).await;
    let enrollment = user.get(&uri).await.json();
    assert_eq!(enrollment["sections"][1]["unlocked"], true);
    assert_eq!(enrollment["sections"][2]["unlocked"], true);
    assert!(enrollment["completedAt"].is_null());

    send_attempts(&user, &[attempt(&sections[1], 4, "2026-12-04")]).await;
    let enrollment = user.get(&uri).await.json();
    assert_eq!(enrollment["completedAt"], "2026-12-04T18:00:00Z");

    admin.section(&course, "Ajoutée").await;
    send_attempts(&user, &[attempt(&sections[1], 5, "2026-12-05")]).await;
    let enrollment = user.get(&uri).await.json();
    assert_eq!(enrollment["completedAt"], "2026-12-04T18:00:00Z");
    assert_eq!(enrollment["sections"][3]["unlocked"], true);
}

#[sqlx::test]
async fn earns_xp_for_first_and_later_passes(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (_, sections) = published_course(&admin, 2).await;

    send_attempts(
        &user,
        &[
            attempt(&sections[0], 2, "2026-12-01"),
            attempt(&sections[0], 4, "2026-12-01"),
            attempt(&sections[0], 5, "2026-12-01"),
            attempt(&sections[1], 4, "2026-12-01"),
        ],
    )
    .await;
    let gamification = user.get("/v1/users/me/gamification").await;
    gamification.expect(StatusCode::OK);
    assert_eq!(gamification.json()["xp"], 110);

    admin
        .delete(&format!("/v1/sections/{}", sections[1]))
        .await
        .expect(StatusCode::NO_CONTENT);
    let gamification = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(gamification["xp"], 110);
}

#[sqlx::test]
async fn reports_the_latest_streak_of_device_days(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (_, sections) = published_course(&admin, 1).await;

    let empty = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(empty["streak"]["days"], 0);
    assert!(empty["streak"]["lastDate"].is_null());
    assert_eq!(empty["xp"], 0);

    let days = ["2026-11-20", "2026-11-28", "2026-11-29", "2026-11-30"];
    let batch: Vec<Value> = days
        .iter()
        .map(|day| attempt(&sections[0], 1, day))
        .collect();
    send_attempts(&user, &batch).await;
    let streak = user.get("/v1/users/me/gamification").await.json()["streak"].clone();
    assert_eq!(streak["days"], 3);
    assert_eq!(streak["lastDate"], "2026-11-30");
}

#[sqlx::test]
async fn awards_each_badge_once(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (_, sections) = published_course(&admin, 1).await;
    let (_, more) = published_course(&admin, 9).await;

    let badges = |gamification: &Value| -> Vec<(String, bool)> {
        gamification["badges"]
            .as_array()
            .unwrap()
            .iter()
            .map(|badge| {
                (
                    badge["badge"].as_str().unwrap().to_owned(),
                    !badge["awardedAt"].is_null(),
                )
            })
            .collect()
    };
    let none = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(
        badges(&none),
        [
            ("first_section_passed".to_owned(), false),
            ("first_course_completed".to_owned(), false),
            ("ten_sections_passed".to_owned(), false),
            ("seven_day_streak".to_owned(), false),
            ("thirty_day_streak".to_owned(), false),
        ]
    );

    send_attempts(&user, &[attempt(&sections[0], 5, "2026-12-01")]).await;
    let first = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(
        badges(&first)[..3],
        [
            ("first_section_passed".to_owned(), true),
            ("first_course_completed".to_owned(), true),
            ("ten_sections_passed".to_owned(), false),
        ]
    );

    let week: Vec<Value> = (2..=8)
        .map(|day| attempt(&more[0], 1, &format!("2026-12-{day:02}")))
        .chain(more.iter().map(|section| attempt(section, 5, "2026-12-08")))
        .collect();
    send_attempts(&user, &week).await;
    let later = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(
        badges(&later),
        [
            ("first_section_passed".to_owned(), true),
            ("first_course_completed".to_owned(), true),
            ("ten_sections_passed".to_owned(), true),
            ("seven_day_streak".to_owned(), true),
            ("thirty_day_streak".to_owned(), false),
        ]
    );
    assert_eq!(
        later["badges"][0]["awardedAt"],
        first["badges"][0]["awardedAt"]
    );
}

#[sqlx::test]
async fn keeps_xp_badges_and_streak_earned_in_a_deleted_course(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (deleted, gone) = published_course(&admin, 2).await;
    let (kept, sections) = published_course(&admin, 8).await;
    let earlier = attempt(&gone[0], 5, "2026-12-01");
    send_attempts(
        &user,
        &[
            earlier.clone(),
            attempt(&gone[0], 4, "2026-12-01"),
            attempt(&gone[1], 4, "2026-12-02"),
        ],
    )
    .await;
    let seven: Vec<Value> = sections[..7]
        .iter()
        .map(|section| attempt(section, 5, "2026-12-03"))
        .collect();
    send_attempts(&user, &seven).await;
    let before = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(before["xp"], 460);

    admin
        .delete(&format!("/v1/courses/{deleted}"))
        .await
        .expect(StatusCode::NO_CONTENT);

    let after = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(after["xp"], 460);
    assert_eq!(after["streak"], before["streak"]);
    assert_eq!(after["streak"]["days"], 3);
    assert_eq!(after["badges"], before["badges"]);
    assert!(!after["badges"][1]["awardedAt"].is_null());
    user.get(&format!("/v1/users/me/enrollments/{deleted}"))
        .await
        .expect(StatusCode::NOT_FOUND);
    let enrollments = user.get("/v1/users/me/enrollments").await.json();
    assert_eq!(enrollments["total"], 1);
    assert_eq!(enrollments["items"][0]["course"]["id"], kept.as_str());

    let late = attempt(&gone[1], 5, "2026-12-04");
    let last = attempt(&sections[7], 5, "2026-12-04");
    let reply = send_attempts(&user, &[earlier, late, last]).await;
    let outcomes: Vec<&str> = reply["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|result| result["outcome"].as_str().unwrap())
        .collect();
    assert_eq!(outcomes, ["recorded", "section_not_found", "recorded"]);
    let gamification = user.get("/v1/users/me/gamification").await.json();
    assert_eq!(gamification["xp"], 510);
    assert_eq!(gamification["badges"][2]["badge"], "ten_sections_passed");
    assert!(!gamification["badges"][2]["awardedAt"].is_null());
}
