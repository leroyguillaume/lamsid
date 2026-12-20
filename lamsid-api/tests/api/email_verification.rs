//! Verifying the email of a new account with the code sent to it.

use axum::http::{StatusCode, header};
use lamsid_api::mail::Mailer;
use serde_json::json;
use sqlx::PgPool;

use crate::support::{PASSWORD, TestApp};

const EMAIL: &str = "amine@example.org";

async fn expire_resend_delay(app: &TestApp) {
    sqlx::query("UPDATE email_verification_codes SET sent_at = now() - interval '2 minutes'")
        .execute(&app.pool)
        .await
        .unwrap();
}

#[sqlx::test]
async fn emails_a_six_digit_code_at_sign_up(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;

    let emails = app.emails_to(EMAIL).await;
    assert_eq!(emails.len(), 1);
    assert!(emails[0].contains("From: no-reply@lamsid.test"));
    let code = app.last_code(EMAIL).await;
    assert_eq!(code.len(), 6);
    assert!(code.bytes().all(|byte| byte.is_ascii_digit()));
    assert!(emails[0].contains(&code));
    let me = client.get("/v1/users/me").await;
    me.expect(StatusCode::OK);
    assert!(me.json()["emailVerifiedAt"].is_null());
}

#[sqlx::test]
async fn stores_the_code_digested(pool: PgPool) {
    let app = TestApp::new(pool);
    app.unverified_user(EMAIL).await;
    let code = app.last_code(EMAIL).await;
    let stored: Vec<u8> = sqlx::query_scalar("SELECT code_hash FROM email_verification_codes")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(stored.len(), 32);
    assert_ne!(stored, code.as_bytes());
}

#[sqlx::test]
async fn lets_an_unverified_account_only_read_itself_and_sign_out(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;

    let courses = client.get("/v1/courses").await;
    courses.expect(StatusCode::FORBIDDEN);
    assert_eq!(courses.code(), "email_not_verified");
    client
        .get("/v1/users/me/gamification")
        .await
        .expect(StatusCode::FORBIDDEN);
    client.get("/v1/users/me").await.expect(StatusCode::OK);
    client
        .delete("/v1/sessions/current")
        .await
        .expect(StatusCode::NO_CONTENT);
}

#[sqlx::test]
async fn verifies_the_email_with_the_code_sent(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;
    let code = app.last_code(EMAIL).await;

    let reply = client
        .put("/v1/users/me/email-verification", json!({ "code": code }))
        .await;

    reply.expect(StatusCode::OK);
    assert!(reply.json()["emailVerifiedAt"].is_string());
    client.get("/v1/courses").await.expect(StatusCode::OK);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM email_verification_codes")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
}

#[sqlx::test]
async fn keeps_the_verification_through_a_new_sign_in(pool: PgPool) {
    let app = TestApp::new(pool);
    app.user(EMAIL).await;
    let reply = app
        .anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": EMAIL, "password": *PASSWORD }),
        )
        .await;
    reply.expect(StatusCode::CREATED);
    assert!(reply.json()["user"]["emailVerifiedAt"].is_string());
}

#[sqlx::test]
async fn answers_with_the_user_once_verified_whatever_the_code(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.user(EMAIL).await;
    let reply = client
        .put(
            "/v1/users/me/email-verification",
            json!({ "code": "000000" }),
        )
        .await;
    reply.expect(StatusCode::OK);
    assert!(reply.json()["emailVerifiedAt"].is_string());
}

#[sqlx::test]
async fn refuses_a_malformed_code(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;
    let reply = client
        .put(
            "/v1/users/me/email-verification",
            json!({ "code": "12345a" }),
        )
        .await;
    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.code(), "validation_failed");
    assert_eq!(reply.json()["errors"][0]["field"], "code");
}

#[sqlx::test]
async fn gives_up_on_a_code_after_five_wrong_attempts(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;
    let code = app.last_code(EMAIL).await;
    let wrong = if code == "000000" { "111111" } else { "000000" };

    for _ in 0..5 {
        let reply = client
            .put("/v1/users/me/email-verification", json!({ "code": wrong }))
            .await;
        reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.code(), "verification_code_invalid");
    }
    let reply = client
        .put("/v1/users/me/email-verification", json!({ "code": code }))
        .await;

    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.code(), "verification_code_expired");
}

#[sqlx::test]
async fn refuses_an_expired_code(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;
    let code = app.last_code(EMAIL).await;
    sqlx::query("UPDATE email_verification_codes SET expires_at = now() - interval '1 second'")
        .execute(&app.pool)
        .await
        .unwrap();

    let reply = client
        .put("/v1/users/me/email-verification", json!({ "code": code }))
        .await;

    reply.expect(StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.code(), "verification_code_expired");
}

#[sqlx::test]
async fn sends_a_new_code_that_replaces_the_previous_one(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;
    sqlx::query("UPDATE email_verification_codes SET attempts_left = 0")
        .execute(&app.pool)
        .await
        .unwrap();
    expire_resend_delay(&app).await;

    client
        .post("/v1/users/me/email-verification-codes", json!({}))
        .await
        .expect(StatusCode::NO_CONTENT);

    assert_eq!(app.emails_to(EMAIL).await.len(), 2);
    let code = app.last_code(EMAIL).await;
    client
        .put("/v1/users/me/email-verification", json!({ "code": code }))
        .await
        .expect(StatusCode::OK);
}

#[sqlx::test]
async fn sends_at_most_one_code_a_minute(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.unverified_user(EMAIL).await;

    let reply = client
        .post("/v1/users/me/email-verification-codes", json!({}))
        .await;

    reply.expect(StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(reply.code(), "too_many_requests");
    let wait: u64 = reply.headers[header::RETRY_AFTER]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..=60).contains(&wait), "Retry-After: {wait}");
    assert_eq!(app.emails_to(EMAIL).await.len(), 1);
}

#[sqlx::test]
async fn sends_no_code_to_a_verified_email(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.user(EMAIL).await;
    expire_resend_delay(&app).await;
    let reply = client
        .post("/v1/users/me/email-verification-codes", json!({}))
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "email_already_verified");
}

#[sqlx::test]
async fn creates_no_account_when_the_mail_server_refuses_the_code(pool: PgPool) {
    let app = TestApp::with_mailer(pool, Mailer::refusing());
    let reply = app
        .anonymous()
        .post(
            "/v1/users",
            json!({ "email": EMAIL, "password": *PASSWORD }),
        )
        .await;
    reply.expect(StatusCode::BAD_GATEWAY);
    assert_eq!(reply.code(), "email_delivery_failed");
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(users, 0);
}

#[sqlx::test]
async fn takes_the_super_admin_email_as_verified(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.super_admin().await;
    let me = client.get("/v1/users/me").await;
    me.expect(StatusCode::OK);
    assert!(me.json()["emailVerifiedAt"].is_string());
    client.get("/v1/users").await.expect(StatusCode::OK);
}
