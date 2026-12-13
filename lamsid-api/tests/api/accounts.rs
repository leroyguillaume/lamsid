//! Sign-up, sign-in, sessions, roles and user management.

use axum::http::{StatusCode, header};
use lamsid_api::accounts::upsert_super_admin;
use serde_json::json;
use sqlx::PgPool;

use crate::support::{PASSWORD, SUPER_ADMIN_EMAIL, TestApp, new_password};

#[sqlx::test]
async fn signs_up_into_a_session(pool: PgPool) {
    let app = TestApp::new(pool);
    let reply = app
        .anonymous()
        .post(
            "/v1/users",
            json!({ "email": "Amine@Example.org", "password": *PASSWORD }),
        )
        .await;
    reply.expect(StatusCode::CREATED);
    assert_eq!(reply.headers[header::LOCATION], "/v1/users/me");
    let set_cookie = reply.headers[header::SET_COOKIE].to_str().unwrap();
    assert!(set_cookie.contains("HttpOnly"));
    assert!(set_cookie.contains("SameSite=Lax"));
    assert!(set_cookie.contains("Max-Age=2592000"));
    let user = reply.json();
    assert_eq!(user["email"], "amine@example.org");
    assert_eq!(user["role"], "user");

    let me = app
        .with_cookie(&reply.session_cookie().unwrap())
        .get("/v1/users/me")
        .await;
    me.expect(StatusCode::OK);
    assert_eq!(me.json()["id"], user["id"]);
}

#[sqlx::test]
async fn refuses_an_email_already_registered_in_any_case(pool: PgPool) {
    let app = TestApp::new(pool);
    app.user("amine@example.org").await;
    let reply = app
        .anonymous()
        .post(
            "/v1/users",
            json!({ "email": "AMINE@example.org", "password": *PASSWORD }),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "email_taken");
}

#[sqlx::test]
async fn stores_the_password_hashed_and_the_token_digested(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.user("amine@example.org").await;
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM users")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert!(hash.starts_with("$argon2id$"));
    let token = client.cookie.unwrap().replace("lamsid_session=", "");
    let stored: Vec<u8> = sqlx::query_scalar("SELECT token_hash FROM sessions")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_ne!(stored, token.as_bytes());
    assert_eq!(stored.len(), 32);
}

#[sqlx::test]
async fn signs_in_with_the_right_password_only(pool: PgPool) {
    let app = TestApp::new(pool);
    app.user("amine@example.org").await;

    let reply = app
        .anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": "Amine@example.org", "password": *PASSWORD }),
        )
        .await;
    reply.expect(StatusCode::CREATED);
    assert_eq!(reply.headers[header::LOCATION], "/v1/sessions/current");
    assert_eq!(reply.json()["user"]["email"], "amine@example.org");
    assert!(reply.json()["expiresAt"].is_string());
    assert!(reply.session_cookie().is_some());

    for (email, password) in [
        ("amine@example.org", new_password()),
        ("nobody@example.org", PASSWORD.clone()),
    ] {
        let reply = app
            .anonymous()
            .post(
                "/v1/sessions",
                json!({ "email": email, "password": password }),
            )
            .await;
        reply.expect(StatusCode::UNAUTHORIZED);
        assert_eq!(reply.code(), "invalid_credentials");
    }
}

#[sqlx::test]
async fn signs_out_and_clears_the_cookie(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.user("amine@example.org").await;
    let reply = client.delete("/v1/sessions/current").await;
    reply.expect(StatusCode::NO_CONTENT);
    let set_cookie = reply.headers[header::SET_COOKIE].to_str().unwrap();
    assert!(set_cookie.starts_with("lamsid_session=;"));
    assert!(set_cookie.contains("Max-Age=0"));

    let reply = client.get("/v1/users/me").await;
    reply.expect(StatusCode::UNAUTHORIZED);
    assert_eq!(reply.code(), "not_authenticated");

    app.anonymous()
        .delete("/v1/sessions/current")
        .await
        .expect(StatusCode::NO_CONTENT);
}

#[sqlx::test]
async fn slides_the_session_on_each_request(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.user("amine@example.org").await;
    sqlx::query("UPDATE sessions SET expires_at = now() + interval '1 day'")
        .execute(&app.pool)
        .await
        .unwrap();
    let reply = client.get("/v1/users/me").await;
    reply.expect(StatusCode::OK);
    assert_eq!(reply.session_cookie(), client.cookie);
    let days_left: f64 = sqlx::query_scalar(
        "SELECT extract(epoch FROM expires_at - now())::float8 / 86400 FROM sessions",
    )
    .fetch_one(&app.pool)
    .await
    .unwrap();
    assert!(days_left > 29.9, "{days_left}");
}

#[sqlx::test]
async fn refuses_an_expired_session(pool: PgPool) {
    let app = TestApp::new(pool);
    let client = app.user("amine@example.org").await;
    sqlx::query("UPDATE sessions SET expires_at = now() - interval '1 second'")
        .execute(&app.pool)
        .await
        .unwrap();
    let reply = client.get("/v1/users/me").await;
    reply.expect(StatusCode::UNAUTHORIZED);
    assert!(reply.session_cookie().is_none());
}

#[sqlx::test]
async fn keeps_authoring_and_user_management_to_their_roles(pool: PgPool) {
    let app = TestApp::new(pool);
    let user = app.user("amine@example.org").await;
    let admin = app.admin("admin@example.org").await;

    let reply = user
        .post(
            "/v1/courses",
            json!({ "kind": "islam", "title": "Cours", "description": "" }),
        )
        .await;
    reply.expect(StatusCode::FORBIDDEN);
    assert_eq!(reply.code(), "forbidden");
    admin
        .post(
            "/v1/courses",
            json!({ "kind": "islam", "title": "Cours", "description": "" }),
        )
        .await
        .expect(StatusCode::CREATED);
    admin.get("/v1/users").await.expect(StatusCode::FORBIDDEN);
    app.anonymous()
        .get("/v1/courses")
        .await
        .expect(StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn sets_the_super_admin_from_the_configuration(pool: PgPool) {
    let app = TestApp::new(pool);
    let former = app.user("former@example.org").await;
    upsert_super_admin(&app.pool, "former@example.org", &PASSWORD)
        .await
        .unwrap();
    assert_eq!(
        former.get("/v1/users/me").await.json()["role"],
        "super_admin"
    );

    let root = app.super_admin().await;
    assert_eq!(root.get("/v1/users/me").await.json()["role"], "super_admin");
    assert_eq!(former.get("/v1/users/me").await.json()["role"], "admin");

    let another = new_password();
    upsert_super_admin(&app.pool, SUPER_ADMIN_EMAIL, &another)
        .await
        .unwrap();
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE role = 'super_admin'")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
    app.anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": SUPER_ADMIN_EMAIL, "password": another }),
        )
        .await
        .expect(StatusCode::CREATED);
    assert!(
        upsert_super_admin(&app.pool, "x@example.org", &new_password()[..7])
            .await
            .is_err()
    );
}

#[sqlx::test]
async fn lists_users_by_email_with_filters(pool: PgPool) {
    let app = TestApp::new(pool);
    app.user("zineb@example.org").await;
    app.admin("amine@example.org").await;
    app.user("yacine@example.net").await;
    let root = app.super_admin().await;

    let page = root.get("/v1/users?perPage=2").await;
    page.expect(StatusCode::OK);
    let page = page.json();
    assert_eq!(page["total"], 4);
    assert_eq!(page["perPage"], 2);
    let emails: Vec<&str> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|user| user["email"].as_str().unwrap())
        .collect();
    assert_eq!(emails, ["amine@example.org", "root@example.org"]);

    let admins = root.get("/v1/users?role=admin").await.json();
    assert_eq!(admins["total"], 1);
    let found = root.get("/v1/users?q=EXAMPLE.NET").await.json();
    assert_eq!(found["items"][0]["email"], "yacine@example.net");
    assert_eq!(found["total"], 1);
}

#[sqlx::test]
async fn promotes_and_demotes_users_but_never_the_super_admin(pool: PgPool) {
    let app = TestApp::new(pool);
    let user = app.user("amine@example.org").await;
    let root = app.super_admin().await;
    let user_id = user.get("/v1/users/me").await.id();

    let reply = root
        .put(
            &format!("/v1/users/{user_id}/role"),
            json!({ "role": "admin" }),
        )
        .await;
    reply.expect(StatusCode::OK);
    assert_eq!(reply.json()["role"], "admin");
    user.post(
        "/v1/courses",
        json!({ "kind": "islam", "title": "Cours", "description": "" }),
    )
    .await
    .expect(StatusCode::CREATED);

    root.put(
        &format!("/v1/users/{user_id}/role"),
        json!({ "role": "user" }),
    )
    .await
    .expect(StatusCode::OK);
    user.post(
        "/v1/courses",
        json!({ "kind": "islam", "title": "Cours", "description": "" }),
    )
    .await
    .expect(StatusCode::FORBIDDEN);

    let root_id = root.get("/v1/users/me").await.id();
    let reply = root
        .put(
            &format!("/v1/users/{root_id}/role"),
            json!({ "role": "user" }),
        )
        .await;
    reply.expect(StatusCode::CONFLICT);
    assert_eq!(reply.code(), "super_admin_locked");
    root.put(
        "/v1/users/019aa0b4-6f4c-7d2e-9a51-0c3e5b7f1d20/role",
        json!({ "role": "admin" }),
    )
    .await
    .expect(StatusCode::NOT_FOUND);
    root.put(
        &format!("/v1/users/{user_id}/role"),
        json!({ "role": "super_admin" }),
    )
    .await
    .expect(StatusCode::UNPROCESSABLE_ENTITY);
}
