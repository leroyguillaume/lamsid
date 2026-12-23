//! The `Secure` attribute of the cookies, over HTTPS and over plain HTTP.

use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgPool;

use crate::{
    oidc_provider::{CODE, FakeProvider},
    support::{PASSWORD, Reply, TestApp},
};

const EMAIL: &str = "yasmine@example.org";

/// Every response that sets or clears a cookie, by name.
async fn replies_with_a_cookie(
    app: &TestApp,
    provider: &FakeProvider,
) -> Vec<(&'static str, Reply)> {
    let credentials = json!({ "email": EMAIL, "password": *PASSWORD });
    let sign_up = app.anonymous().post("/v1/users", credentials.clone()).await;
    let sign_in = app.anonymous().post("/v1/sessions", credentials).await;
    let client = app.with_cookie(&sign_in.session_cookie().unwrap());
    let renewal = client.get("/v1/users/me").await;
    let sign_out = client.delete("/v1/sessions/current").await;
    let oidc_start = app.anonymous().post("/v1/oidc-sign-ins", json!({})).await;
    let state = provider.visit(oidc_start.json()["authorizationUrl"].as_str().unwrap());
    let oidc_sign_in = app
        .with_cookie(&oidc_start.session_cookie().unwrap())
        .post("/v1/oidc-sessions", json!({ "code": CODE, "state": state }))
        .await;
    sign_up.expect(StatusCode::CREATED);
    renewal.expect(StatusCode::OK);
    sign_out.expect(StatusCode::NO_CONTENT);
    oidc_sign_in.expect(StatusCode::CREATED);
    vec![
        ("sign-up", sign_up),
        ("sign-in", sign_in),
        ("renewal", renewal),
        ("sign-out", sign_out),
        ("OIDC start", oidc_start),
        ("OIDC sign-in", oidc_sign_in),
    ]
}

#[sqlx::test]
async fn marks_every_cookie_secure_by_default(pool: PgPool) {
    let provider = FakeProvider::start().await;
    let app = TestApp::with_oidc(pool, provider.client());

    let replies = replies_with_a_cookie(&app, &provider).await;

    for (name, reply) in replies {
        assert!(reply.cookie_is_secure(), "{name}");
    }
}

#[sqlx::test]
async fn marks_no_cookie_secure_over_plain_http(pool: PgPool) {
    let provider = FakeProvider::start().await;
    let app = TestApp::over_plain_http(pool, provider.client());

    let replies = replies_with_a_cookie(&app, &provider).await;

    for (name, reply) in replies {
        assert!(!reply.cookie_is_secure(), "{name}");
    }
}
