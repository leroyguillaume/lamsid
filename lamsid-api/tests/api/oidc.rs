//! Signing in with an `OpenID` Connect provider.

use axum::http::{StatusCode, header};
use chrono::Utc;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::{
    oidc_provider::{CODE, FakeProvider, client_of},
    support::{Client, PASSWORD, Reply, TestApp},
};

/// A sign-in the provider sent the browser back from: its cookie, and the
/// state of the redirect.
struct Returned {
    cookie: String,
    state: String,
}

async fn app_with_provider(pool: PgPool) -> (TestApp, FakeProvider) {
    let provider = FakeProvider::start().await;
    (TestApp::with_oidc(pool, provider.client()), provider)
}

async fn go_to_provider(app: &TestApp, provider: &FakeProvider) -> Returned {
    let reply = app.anonymous().post("/v1/oidc-sign-ins", json!({})).await;
    reply.expect(StatusCode::OK);
    Returned {
        cookie: reply.session_cookie().unwrap(),
        state: provider.visit(reply.json()["authorizationUrl"].as_str().unwrap()),
    }
}

async fn finish(app: &TestApp, returned: &Returned, code: &str) -> Reply {
    app.with_cookie(&returned.cookie)
        .post(
            "/v1/oidc-sessions",
            json!({ "code": code, "state": returned.state }),
        )
        .await
}

async fn sign_in(app: &TestApp, provider: &FakeProvider) -> Reply {
    let returned = go_to_provider(app, provider).await;
    finish(app, &returned, CODE).await
}

async fn count_users(app: &TestApp) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

#[track_caller]
fn assert_refused(reply: &Reply, status: StatusCode, code: &str) {
    reply.expect(status);
    assert_eq!(reply.code(), code);
    assert!(reply.session_cookie().is_none());
}

#[sqlx::test]
async fn offers_no_provider_without_a_configuration(pool: PgPool) {
    let app = TestApp::new(pool);

    let reply = app.anonymous().get("/v1/sign-in-options").await;

    assert_eq!(reply.json(), json!({ "oidc": null }));
}

#[sqlx::test]
async fn has_no_oidc_sign_in_without_a_configuration(pool: PgPool) {
    let app = TestApp::new(pool);

    let reply = app.anonymous().post("/v1/oidc-sign-ins", json!({})).await;

    assert_refused(&reply, StatusCode::NOT_FOUND, "not_found");
}

#[sqlx::test]
async fn names_the_configured_provider(pool: PgPool) {
    let (app, _provider) = app_with_provider(pool).await;

    let reply = app.anonymous().get("/v1/sign-in-options").await;

    assert_eq!(
        reply.json(),
        json!({ "oidc": { "providerName": "Example ID" } })
    );
}

#[sqlx::test]
async fn sends_the_browser_away_with_pkce_a_state_and_a_nonce(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;

    let returned = go_to_provider(&app, &provider).await;

    let query = provider.authorization();
    assert_eq!(query["response_type"], "code");
    assert_eq!(query["scope"], "openid email");
    assert_eq!(query["redirect_uri"], "https://lamsid.test/oidc/callback");
    assert_eq!(query["code_challenge_method"], "S256");
    assert!(query["nonce"].len() >= 43);
    assert!(query["state"].len() >= 43);
    assert_eq!(
        returned.cookie,
        format!("lamsid_oidc_state={}", query["state"])
    );
}

#[sqlx::test]
async fn hides_the_state_cookie_from_scripts(pool: PgPool) {
    let (app, _provider) = app_with_provider(pool).await;

    let reply = app.anonymous().post("/v1/oidc-sign-ins", json!({})).await;

    let cookie = reply.headers[header::SET_COOKIE].to_str().unwrap();
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Lax"));
    assert!(cookie.contains("Max-Age=600"));
}

#[sqlx::test]
async fn creates_a_verified_account_on_the_first_sign_in(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;

    let reply = sign_in(&app, &provider).await;

    reply.expect(StatusCode::CREATED);
    let user = &reply.json()["user"];
    assert_eq!(user["email"], "amine@example.org");
    assert_eq!(user["role"], "user");
    assert!(user["emailVerifiedAt"].is_string());
    app.with_cookie(&reply.session_cookie().unwrap())
        .get("/v1/courses")
        .await
        .expect(StatusCode::OK);
}

#[sqlx::test]
async fn finds_the_same_account_once_its_email_changed_at_the_provider(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let first = sign_in(&app, &provider).await;
    provider.claims(json!({ "email": "renamed@example.org" }));

    let second = sign_in(&app, &provider).await;

    second.expect(StatusCode::CREATED);
    assert_eq!(second.json()["user"], first.json()["user"]);
}

#[sqlx::test]
async fn refuses_any_password_for_an_account_without_one(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    sign_in(&app, &provider).await.expect(StatusCode::CREATED);

    let reply = app
        .anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": "amine@example.org", "password": *PASSWORD }),
        )
        .await;

    assert_refused(&reply, StatusCode::UNAUTHORIZED, "invalid_credentials");
}

#[sqlx::test]
async fn joins_the_account_whose_email_both_sides_verified(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let existing = app.admin("amine@example.org").await;
    provider.claims(json!({ "email": "Amine@Example.org" }));

    let reply = sign_in(&app, &provider).await;

    reply.expect(StatusCode::CREATED);
    assert_eq!(
        reply.json()["user"],
        existing.get("/v1/users/me").await.json()
    );
}

#[sqlx::test]
async fn keeps_the_password_of_a_joined_account(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    app.user("amine@example.org").await;
    sign_in(&app, &provider).await.expect(StatusCode::CREATED);

    let reply = app
        .anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": "amine@example.org", "password": *PASSWORD }),
        )
        .await;

    reply.expect(StatusCode::CREATED);
}

#[sqlx::test]
async fn never_joins_an_account_whose_email_is_not_verified_here(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    app.unverified_user("amine@example.org").await;

    let reply = sign_in(&app, &provider).await;

    assert_refused(&reply, StatusCode::CONFLICT, "email_taken");
}

#[sqlx::test]
async fn never_joins_an_account_from_an_email_the_provider_did_not_verify(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    app.user("amine@example.org").await;

    for email_verified in [json!(false), json!("false"), Value::Null] {
        provider.claims(json!({ "email_verified": email_verified }));

        let reply = sign_in(&app, &provider).await;

        assert_refused(&reply, StatusCode::CONFLICT, "email_taken");
    }
}

#[sqlx::test]
async fn never_ties_an_account_to_a_second_identity(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    sign_in(&app, &provider).await.expect(StatusCode::CREATED);
    provider.claims(json!({ "sub": "subject-2" }));

    let reply = sign_in(&app, &provider).await;

    assert_refused(&reply, StatusCode::CONFLICT, "email_taken");
}

#[sqlx::test]
async fn sends_a_code_for_an_email_the_provider_did_not_verify(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    provider.claims(json!({ "email_verified": false }));

    let reply = sign_in(&app, &provider).await;

    reply.expect(StatusCode::CREATED);
    assert!(reply.json()["user"]["emailVerifiedAt"].is_null());
    let client: Client<'_> = app.with_cookie(&reply.session_cookie().unwrap());
    client
        .get("/v1/courses")
        .await
        .expect(StatusCode::FORBIDDEN);
    let code = app.last_code("amine@example.org").await;
    client
        .put("/v1/users/me/email-verification", json!({ "code": code }))
        .await
        .expect(StatusCode::OK);
}

#[sqlx::test]
async fn refuses_a_first_sign_in_without_a_usable_email(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;

    for email in [Value::Null, json!("not an email")] {
        provider.claims(json!({ "email": email }));

        let reply = sign_in(&app, &provider).await;

        assert_refused(
            &reply,
            StatusCode::UNPROCESSABLE_ENTITY,
            "oidc_email_missing",
        );
    }
    assert_eq!(count_users(&app).await, 0);
}

#[sqlx::test]
async fn refuses_an_id_token_with_a_wrong_claim(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let now = Utc::now().timestamp();

    for claims in [
        json!({ "iss": "https://evil.example.org" }),
        json!({ "aud": "another-client" }),
        json!({ "aud": ["lamsid", "another-client"] }),
        json!({ "azp": "another-client" }),
        json!({ "nonce": "another-nonce" }),
        json!({ "nonce": null }),
        json!({ "exp": now - 1 }),
        json!({ "iat": now - 3600 }),
        json!({ "iat": now + 3600 }),
    ] {
        provider.claims(claims.clone());

        let reply = sign_in(&app, &provider).await;

        assert_eq!(reply.status, StatusCode::BAD_GATEWAY, "{claims}");
        assert_eq!(reply.code(), "oidc_provider_failed", "{claims}");
    }
    assert_eq!(count_users(&app).await, 0);
}

#[sqlx::test]
async fn refuses_an_id_token_with_a_broken_signature(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    provider.break_signatures();

    let reply = sign_in(&app, &provider).await;

    assert_refused(&reply, StatusCode::BAD_GATEWAY, "oidc_provider_failed");
}

#[sqlx::test]
async fn refuses_an_id_token_that_picks_a_weak_algorithm(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;

    for algorithm in ["none", "HS256"] {
        provider.header(json!({ "alg": algorithm }));

        let reply = sign_in(&app, &provider).await;

        assert_eq!(reply.status, StatusCode::BAD_GATEWAY, "{algorithm}");
        assert_eq!(reply.code(), "oidc_provider_failed", "{algorithm}");
    }
}

#[sqlx::test]
async fn refuses_a_code_the_provider_refuses(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let returned = go_to_provider(&app, &provider).await;

    let reply = finish(&app, &returned, "another-code").await;

    assert_refused(
        &reply,
        StatusCode::UNPROCESSABLE_ENTITY,
        "oidc_sign_in_expired",
    );
}

#[sqlx::test]
async fn refuses_a_sign_in_started_by_another_browser(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let attacker = go_to_provider(&app, &provider).await;
    let victim = go_to_provider(&app, &provider).await;

    for cookie in [victim.cookie, String::new()] {
        let mixed = Returned {
            cookie,
            state: attacker.state.clone(),
        };

        let reply = finish(&app, &mixed, CODE).await;

        assert_refused(
            &reply,
            StatusCode::UNPROCESSABLE_ENTITY,
            "oidc_sign_in_expired",
        );
    }
}

#[sqlx::test]
async fn finishes_a_sign_in_once(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let returned = go_to_provider(&app, &provider).await;
    finish(&app, &returned, CODE)
        .await
        .expect(StatusCode::CREATED);

    let reply = finish(&app, &returned, CODE).await;

    assert_refused(
        &reply,
        StatusCode::UNPROCESSABLE_ENTITY,
        "oidc_sign_in_expired",
    );
}

#[sqlx::test]
async fn refuses_a_sign_in_that_took_too_long(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;
    let returned = go_to_provider(&app, &provider).await;
    sqlx::query("UPDATE oidc_sign_ins SET expires_at = now() - interval '1 second'")
        .execute(&app.pool)
        .await
        .unwrap();

    let reply = finish(&app, &returned, CODE).await;

    assert_refused(
        &reply,
        StatusCode::UNPROCESSABLE_ENTITY,
        "oidc_sign_in_expired",
    );
}

#[sqlx::test]
async fn stores_the_state_digested(pool: PgPool) {
    let (app, provider) = app_with_provider(pool).await;

    let returned = go_to_provider(&app, &provider).await;

    let stored: Vec<u8> = sqlx::query_scalar("SELECT state_hash FROM oidc_sign_ins")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_ne!(stored, returned.state.as_bytes());
}

#[sqlx::test]
async fn says_when_the_provider_does_not_answer(pool: PgPool) {
    let app = TestApp::with_oidc(pool, client_of("http://127.0.0.1:1"));

    let reply = app.anonymous().post("/v1/oidc-sign-ins", json!({})).await;

    assert_refused(&reply, StatusCode::BAD_GATEWAY, "oidc_provider_failed");
}
