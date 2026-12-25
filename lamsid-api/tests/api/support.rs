//! Drives the router in memory, with the audio store and the mailer in
//! memory too, as a signed-in user, an admin or the super admin.

use axum::{
    Router,
    body::Body,
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use std::sync::LazyLock;

use lamsid_api::{
    AppState,
    accounts::{new_session_token, upsert_super_admin},
    app,
    mail::Mailer,
    oidc::OidcProvider,
    storage::AudioStore,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

/// Every account's password, drawn at run time.
pub static PASSWORD: LazyLock<String> = LazyLock::new(new_password);

pub fn new_password() -> String {
    new_session_token().unwrap()
}
pub const SUPER_ADMIN_EMAIL: &str = "root@example.org";

pub struct TestApp {
    pub router: Router,
    pub pool: PgPool,
    pub audio: AudioStore,
    pub mailer: Mailer,
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|_| panic!("not JSON: {}", String::from_utf8_lossy(&self.body)))
    }

    /// The `code` of a problem.
    pub fn code(&self) -> String {
        self.json()["code"].as_str().unwrap_or_default().to_owned()
    }

    /// The `lamsid_session=…` pair the response sets, if any.
    pub fn session_cookie(&self) -> Option<String> {
        self.headers.get(header::SET_COOKIE).map(|value| {
            value
                .to_str()
                .unwrap()
                .split(';')
                .next()
                .unwrap()
                .to_owned()
        })
    }

    /// Whether the cookie the response sets or clears is `Secure`.
    pub fn cookie_is_secure(&self) -> bool {
        self.headers[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split("; ")
            .any(|attribute| attribute == "Secure")
    }

    #[track_caller]
    pub fn expect(&self, status: StatusCode) -> &Self {
        assert_eq!(
            self.status,
            status,
            "body: {}",
            String::from_utf8_lossy(&self.body)
        );
        self
    }

    pub fn id(&self) -> String {
        self.json()["id"].as_str().unwrap().to_owned()
    }
}

impl TestApp {
    pub fn new(pool: PgPool) -> Self {
        Self::with_mailer(pool, Mailer::in_memory())
    }

    /// Lets users sign in with `provider` too.
    pub fn with_oidc(pool: PgPool, provider: OidcProvider) -> Self {
        let mut test_app = Self::new(pool);
        test_app.router = app(AppState::new(
            test_app.pool.clone(),
            test_app.audio.clone(),
            test_app.mailer.clone(),
        )
        .with_oidc(provider));
        test_app
    }

    /// Served over plain HTTP, with `provider` to sign in with.
    pub fn over_plain_http(pool: PgPool, provider: OidcProvider) -> Self {
        let mut test_app = Self::new(pool);
        test_app.router = app(AppState::new(
            test_app.pool.clone(),
            test_app.audio.clone(),
            test_app.mailer.clone(),
        )
        .with_oidc(provider)
        .with_insecure_cookies());
        test_app
    }

    pub fn with_mailer(pool: PgPool, mailer: Mailer) -> Self {
        let audio = AudioStore::in_memory();
        Self {
            router: app(AppState::new(pool.clone(), audio.clone(), mailer.clone())),
            pool,
            audio,
            mailer,
        }
    }

    /// The emails sent to `email`, oldest first, as raw messages.
    pub async fn emails_to(&self, email: &str) -> Vec<String> {
        self.mailer
            .sent()
            .await
            .into_iter()
            .filter(|(envelope, _)| envelope.to().iter().any(|to| to.to_string() == email))
            .map(|(_, raw)| raw)
            .collect()
    }

    /// The latest verification code sent to `email`, read from the subject.
    pub async fn last_code(&self, email: &str) -> String {
        let emails = self.emails_to(email).await;
        let raw = emails.last().expect("an email was sent");
        let subject = raw
            .lines()
            .find_map(|line| line.strip_prefix("Subject: "))
            .expect("a subject");
        subject.split(' ').next().unwrap().to_owned()
    }

    /// Signs up a `user` and leaves its email unverified.
    pub async fn unverified_user(&self, email: &str) -> Client<'_> {
        let reply = self
            .anonymous()
            .post(
                "/v1/users",
                json!({ "email": email, "password": *PASSWORD }),
            )
            .await;
        reply.expect(StatusCode::CREATED);
        self.with_cookie(&reply.session_cookie().unwrap())
    }

    pub async fn send(&self, request: Request<Body>) -> Reply {
        let response = self.router.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        Reply {
            status,
            headers,
            body: body.to_vec(),
        }
    }

    pub fn anonymous(&self) -> Client<'_> {
        Client {
            app: self,
            cookie: None,
        }
    }

    pub fn with_cookie(&self, cookie: &str) -> Client<'_> {
        Client {
            app: self,
            cookie: Some(cookie.to_owned()),
        }
    }

    /// Signs up a `user` and verifies its email with the code sent to it.
    pub async fn user(&self, email: &str) -> Client<'_> {
        let client = self.unverified_user(email).await;
        let code = self.last_code(&email.to_lowercase()).await;
        client
            .put("/v1/users/me/email-verification", json!({ "code": code }))
            .await
            .expect(StatusCode::OK);
        client
    }

    /// Signs up a user and makes them an `admin`.
    pub async fn admin(&self, email: &str) -> Client<'_> {
        let client = self.user(email).await;
        sqlx::query("UPDATE users SET role = 'admin' WHERE email = $1")
            .bind(email)
            .execute(&self.pool)
            .await
            .unwrap();
        client
    }

    /// Sets the `super_admin` as the configuration does, and signs them in.
    pub async fn super_admin(&self) -> Client<'_> {
        upsert_super_admin(&self.pool, SUPER_ADMIN_EMAIL, &PASSWORD)
            .await
            .unwrap();
        let reply = self
            .anonymous()
            .post(
                "/v1/sessions",
                json!({ "email": SUPER_ADMIN_EMAIL, "password": *PASSWORD }),
            )
            .await;
        reply.expect(StatusCode::CREATED);
        self.with_cookie(&reply.session_cookie().unwrap())
    }
}

pub struct Client<'a> {
    pub app: &'a TestApp,
    pub cookie: Option<String>,
}

impl Client<'_> {
    fn request(&self, method: Method, uri: &str) -> axum::http::request::Builder {
        let builder = Request::builder().method(method).uri(uri);
        match &self.cookie {
            Some(cookie) => builder.header(header::COOKIE, cookie),
            None => builder,
        }
    }

    async fn send_json(&self, method: Method, uri: &str, body: &Value) -> Reply {
        let request = self
            .request(method, uri)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        self.app.send(request).await
    }

    pub async fn get(&self, uri: &str) -> Reply {
        let request = self.request(Method::GET, uri).body(Body::empty()).unwrap();
        self.app.send(request).await
    }

    pub async fn delete(&self, uri: &str) -> Reply {
        let request = self
            .request(Method::DELETE, uri)
            .body(Body::empty())
            .unwrap();
        self.app.send(request).await
    }

    pub async fn post(&self, uri: &str, body: Value) -> Reply {
        self.send_json(Method::POST, uri, &body).await
    }

    pub async fn put(&self, uri: &str, body: Value) -> Reply {
        self.send_json(Method::PUT, uri, &body).await
    }

    /// Sends `bytes` as the `file` part of a `multipart/form-data` body.
    pub async fn upload(&self, uri: &str, content_type: &str, bytes: &[u8]) -> Reply {
        let mut body = Vec::new();
        body.extend_from_slice(
            format!(
                "--BOUNDARY\r\nContent-Disposition: form-data; name=\"file\"; \
                 filename=\"audio\"\r\nContent-Type: {content_type}\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n--BOUNDARY--\r\n");
        let request = self
            .request(Method::PUT, uri)
            .header(
                header::CONTENT_TYPE,
                "multipart/form-data; boundary=BOUNDARY",
            )
            .body(Body::from(body))
            .unwrap();
        self.app.send(request).await
    }

    /// Creates a course with one section holding one lesson; returns their
    /// ids.
    pub async fn course(&self, kind: &str) -> (String, String, String) {
        let variant = (kind == "arabic").then_some("darija");
        let course = self
            .post(
                "/v1/courses",
                json!({ "kind": kind, "variant": variant, "title": "Cours", "description": "" }),
            )
            .await
            .expect(StatusCode::CREATED)
            .id();
        let section = self.section(&course, "Section").await;
        let lesson = self.lesson(&section, "Leçon").await;
        (course, section, lesson)
    }

    pub async fn titled_course(&self, title: &str) -> String {
        self.post(
            "/v1/courses",
            json!({ "kind": "islam", "title": title, "description": "" }),
        )
        .await
        .expect(StatusCode::CREATED)
        .id()
    }

    pub async fn section(&self, course: &str, title: &str) -> String {
        self.post(
            &format!("/v1/courses/{course}/sections"),
            json!({ "title": title }),
        )
        .await
        .expect(StatusCode::CREATED)
        .id()
    }

    pub async fn lesson(&self, section: &str, title: &str) -> String {
        self.post(
            &format!("/v1/sections/{section}/lessons"),
            json!({ "title": title }),
        )
        .await
        .expect(StatusCode::CREATED)
        .id()
    }

    pub async fn phrase(&self, lesson: &str, arabic: &str) -> String {
        self.post(
            &format!("/v1/lessons/{lesson}/elements"),
            json!({ "kind": "phrase", "arabic": arabic, "translation": "traduction" }),
        )
        .await
        .expect(StatusCode::CREATED)
        .id()
    }

    /// Adds the letter bā'.
    pub async fn letter(&self, lesson: &str) -> String {
        self.post(
            &format!("/v1/lessons/{lesson}/elements"),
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
        .await
        .expect(StatusCode::CREATED)
        .id()
    }

    /// Adds an `audio_to_translation` question about `source`.
    pub async fn question(&self, section: &str, source: &str) -> String {
        self.post(
            &format!("/v1/sections/{section}/questions"),
            json!({
                "kind": "audio_to_translation",
                "sourceElementId": source,
                "choices": [
                    { "text": "Bonne réponse", "correct": true },
                    { "text": "Mauvaise réponse", "correct": false },
                ],
            }),
        )
        .await
        .expect(StatusCode::CREATED)
        .id()
    }

    pub async fn publish(&self, course: &str) {
        let current = self
            .get(&format!("/v1/courses/{course}"))
            .await
            .expect(StatusCode::OK)
            .json();
        self.put(
            &format!("/v1/courses/{course}"),
            json!({
                "kind": current["kind"],
                "variant": current["variant"],
                "title": current["title"],
                "description": current["description"],
                "status": "published",
            }),
        )
        .await
        .expect(StatusCode::OK);
    }
}
