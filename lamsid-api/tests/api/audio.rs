//! Uploading, replacing and serving the audio of elements.

use axum::http::{StatusCode, header};
use serde_json::json;
use sqlx::PgPool;

use crate::support::TestApp;

const OPUS: &str = "audio/webm;codecs=opus";

#[sqlx::test]
async fn stores_and_serves_an_audio_as_sent(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, _, lesson) = admin.course("islam").await;
    let element = admin.phrase(&lesson, "سلام").await;

    let reply = admin
        .upload(&format!("/v1/elements/{element}/audio"), OPUS, b"recorded")
        .await;
    reply.expect(StatusCode::OK);
    let audio = reply.json();
    assert_eq!(audio["contentType"], OPUS);
    assert_eq!(audio["byteSize"], 8);
    let audio_id = reply.id();

    let served = admin.get(&format!("/v1/audios/{audio_id}")).await;
    served.expect(StatusCode::OK);
    assert_eq!(served.body, b"recorded");
    assert_eq!(served.headers[header::CONTENT_TYPE], OPUS);
    assert_eq!(
        served.headers[header::CACHE_CONTROL],
        "private, max-age=31536000, immutable"
    );

    let lesson = admin.get(&format!("/v1/lessons/{lesson}")).await.json();
    assert_eq!(lesson["elements"][0]["audio"]["id"], audio_id.as_str());
}

#[sqlx::test]
async fn replaces_an_audio_with_a_new_one(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, _, lesson) = admin.course("islam").await;
    let element = admin.phrase(&lesson, "سلام").await;
    let uri = format!("/v1/elements/{element}/audio");
    let first = admin.upload(&uri, "audio/mpeg", b"first").await.id();
    let second = admin.upload(&uri, "audio/ogg", b"second").await.id();
    assert_ne!(first, second);

    admin
        .get(&format!("/v1/audios/{first}"))
        .await
        .expect(StatusCode::NOT_FOUND);
    assert!(app.audio.get(&format!("audios/{first}")).await.is_err());
    let served = admin.get(&format!("/v1/audios/{second}")).await;
    assert_eq!(served.body, b"second");
}

#[sqlx::test]
async fn refuses_what_is_not_an_audio_file(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, _, lesson) = admin.course("islam").await;
    let element = admin.phrase(&lesson, "سلام").await;
    let uri = format!("/v1/elements/{element}/audio");

    let reply = admin.upload(&uri, "image/png", b"png").await;
    reply.expect(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    assert_eq!(reply.code(), "unsupported_media_type");

    let reply = admin.put(&uri, json!({ "file": "audio" })).await;
    reply.expect(StatusCode::UNSUPPORTED_MEDIA_TYPE);

    let reply = admin.upload(&uri, "audio/mpeg", b"").await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json()["errors"][0]["field"], "file");

    let large = vec![0u8; 10 * 1024 * 1024 + 1];
    let reply = admin.upload(&uri, "audio/mpeg", &large).await;
    reply.expect(StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(reply.code(), "payload_too_large");

    let text = admin
        .post(
            &format!("/v1/lessons/{lesson}/elements"),
            json!({ "kind": "text", "body": "Un paragraphe." }),
        )
        .await
        .id();
    let reply = admin
        .upload(&format!("/v1/elements/{text}/audio"), "audio/mpeg", b"x")
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "kind_not_allowed");

    admin
        .upload(
            "/v1/elements/019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20/audio",
            "audio/mpeg",
            b"x",
        )
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn refuses_to_turn_an_element_with_audio_into_a_text(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, _, lesson) = admin.course("islam").await;
    let element = admin.phrase(&lesson, "سلام").await;
    admin
        .upload(&format!("/v1/elements/{element}/audio"), "audio/mpeg", b"x")
        .await
        .expect(StatusCode::OK);
    let reply = admin
        .put(
            &format!("/v1/elements/{element}"),
            json!({ "kind": "text", "body": "Un paragraphe." }),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "element_in_use");
}

#[sqlx::test]
async fn deletes_the_files_with_their_elements(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (_, section, lesson) = admin.course("islam").await;
    let element = admin.phrase(&lesson, "سلام").await;
    let audio = admin
        .upload(&format!("/v1/elements/{element}/audio"), "audio/mpeg", b"x")
        .await
        .id();
    assert!(app.audio.get(&format!("audios/{audio}")).await.is_ok());
    admin
        .delete(&format!("/v1/sections/{section}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    assert!(app.audio.get(&format!("audios/{audio}")).await.is_err());
}

#[sqlx::test]
async fn deletes_every_file_of_a_deleted_course(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let (course, section, lesson) = admin.course("islam").await;
    let other_lesson = admin
        .lesson(&admin.section(&course, "Deux").await, "Leçon")
        .await;
    let (kept_course, _, kept_lesson) = admin.course("islam").await;
    let mut audios = Vec::new();
    for lesson in [&lesson, &lesson, &other_lesson] {
        let element = admin.phrase(lesson, "سلام").await;
        let audio = admin
            .upload(&format!("/v1/elements/{element}/audio"), "audio/mpeg", b"x")
            .await
            .id();
        audios.push(audio);
    }
    let source = admin.phrase(&lesson, "شكرا").await;
    admin.question(&section, &source).await;
    let kept_element = admin.phrase(&kept_lesson, "سلام").await;
    let kept = admin
        .upload(
            &format!("/v1/elements/{kept_element}/audio"),
            "audio/mpeg",
            b"x",
        )
        .await
        .id();

    admin
        .delete(&format!("/v1/courses/{course}"))
        .await
        .expect(StatusCode::NO_CONTENT);

    for audio in &audios {
        assert!(app.audio.get(&format!("audios/{audio}")).await.is_err());
        admin
            .get(&format!("/v1/audios/{audio}"))
            .await
            .expect(StatusCode::NOT_FOUND);
    }
    assert!(app.audio.get(&format!("audios/{kept}")).await.is_ok());
    admin
        .get(&format!("/v1/courses/{kept_course}"))
        .await
        .expect(StatusCode::OK);
}

#[sqlx::test]
async fn serves_users_the_audio_of_published_courses_only(pool: PgPool) {
    let app = TestApp::new(pool);
    let admin = app.admin("admin@example.org").await;
    let user = app.user("amine@example.org").await;
    let (course, _, lesson) = admin.course("islam").await;
    let element = admin.phrase(&lesson, "سلام").await;
    let audio = admin
        .upload(&format!("/v1/elements/{element}/audio"), "audio/mpeg", b"x")
        .await
        .id();
    let uri = format!("/v1/audios/{audio}");
    user.get(&uri).await.expect(StatusCode::NOT_FOUND);
    admin.publish(&course).await;
    user.get(&uri).await.expect(StatusCode::OK);
}
