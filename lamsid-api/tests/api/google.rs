//! Signing in with Google, against an OIDC provider served by the test.

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex},
};

use axum::{
    Form, Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{Duration, Utc};
use lamsid_api::{AppState, google::GoogleSignIn};
use openidconnect::{
    Audience, EmptyAdditionalClaims, EndUserEmail, IssuerUrl, JsonWebKeyId, Nonce,
    PrivateSigningKey, StandardClaims, SubjectIdentifier,
    core::{
        CoreIdToken, CoreIdTokenClaims, CoreJsonWebKeySet, CoreJwsSigningAlgorithm,
        CoreRsaPrivateSigningKey,
    },
    url::Url,
};
use rsa::{RsaPrivateKey, pkcs1::EncodeRsaPrivateKey, rand_core::OsRng};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::net::TcpListener;

use crate::support::{PASSWORD, Reply, TestApp};

const CLIENT_ID: &str = "lamsid-test.apps.googleusercontent.com";
const CLIENT_SECRET: &str = "test-client-secret";
const PUBLIC_URL: &str = "http://localhost:8200";
const CALLBACK: &str = "/v1/auth/google/callback";

static PROVIDER_KEY: LazyLock<String> = LazyLock::new(rsa_pem);
static FOREIGN_KEY: LazyLock<String> = LazyLock::new(rsa_pem);

fn rsa_pem() -> String {
    RsaPrivateKey::new(&mut OsRng, 2048)
        .unwrap()
        .to_pkcs1_pem(rsa::pkcs1::LineEnding::LF)
        .unwrap()
        .to_string()
}

fn signing_key(pem: &str) -> CoreRsaPrivateSigningKey {
    CoreRsaPrivateSigningKey::from_pem(pem, Some(JsonWebKeyId::new("key".to_owned()))).unwrap()
}

/// What the person does on Google's consent screen, and what the provider
/// then puts in the ID token; the `Option`s tamper with it.
#[derive(Clone)]
struct Consent {
    subject: String,
    email: String,
    email_verified: bool,
    audience: Option<String>,
    nonce: Option<String>,
    foreign_key: bool,
}

fn consent(subject: &str, email: &str) -> Consent {
    Consent {
        subject: subject.to_owned(),
        email: email.to_owned(),
        email_verified: true,
        audience: None,
        nonce: None,
        foreign_key: false,
    }
}

struct Grant {
    consent: Consent,
    nonce: String,
    challenge: String,
}

#[derive(Clone)]
struct Provider {
    issuer: String,
    grants: Arc<Mutex<HashMap<String, Grant>>>,
}

impl Provider {
    async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let provider = Self {
            issuer: format!("http://{}", listener.local_addr().unwrap()),
            grants: Arc::default(),
        };
        let router = Router::new()
            .route("/.well-known/openid-configuration", get(discovery))
            .route("/jwks", get(jwks))
            .route("/token", post(token))
            .with_state(provider.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        provider
    }

    /// Plays the consent screen at `authorize_url`; returns the query the
    /// browser comes back with.
    fn authorize(&self, authorize_url: &str, consent: Consent) -> (String, String) {
        let url = Url::parse(authorize_url).unwrap();
        assert!(
            url.as_str()
                .starts_with(&format!("{}/authorize", self.issuer))
        );
        let params: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(params["client_id"], CLIENT_ID);
        assert_eq!(
            params["redirect_uri"],
            format!("{PUBLIC_URL}/api/v1/auth/google/callback")
        );
        assert_eq!(params["scope"], "openid email");
        assert_eq!(params["code_challenge_method"], "S256");
        let code = format!("code-{}", self.grants.lock().unwrap().len());
        self.grants.lock().unwrap().insert(
            code.clone(),
            Grant {
                consent,
                nonce: params["nonce"].clone(),
                challenge: params["code_challenge"].clone(),
            },
        );
        (code, params["state"].clone())
    }
}

async fn discovery(State(provider): State<Provider>) -> Json<Value> {
    let issuer = &provider.issuer;
    Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/authorize"),
        "token_endpoint": format!("{issuer}/token"),
        "jwks_uri": format!("{issuer}/jwks"),
        "response_types_supported": ["code"],
        "subject_types_supported": ["public"],
        "id_token_signing_alg_values_supported": ["RS256"],
    }))
}

async fn jwks() -> Json<CoreJsonWebKeySet> {
    Json(CoreJsonWebKeySet::new(vec![
        signing_key(&PROVIDER_KEY).as_verification_key(),
    ]))
}

/// The token endpoint, which holds the API to the client secret and to the
/// PKCE verifier of the code's challenge.
async fn token(
    State(provider): State<Provider>,
    headers: HeaderMap,
    Form(form): Form<HashMap<String, String>>,
) -> Result<Json<Value>, StatusCode> {
    let basic = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{CLIENT_ID}:{CLIENT_SECRET}"))
    );
    if headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        != Some(&basic)
    {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let grant = provider
        .grants
        .lock()
        .unwrap()
        .remove(&form["code"])
        .ok_or(StatusCode::BAD_REQUEST)?;
    let verifier = form.get("code_verifier").ok_or(StatusCode::BAD_REQUEST)?;
    if URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())) != grant.challenge {
        return Err(StatusCode::BAD_REQUEST);
    }
    let consent = grant.consent;
    let claims = CoreIdTokenClaims::new(
        IssuerUrl::new(provider.issuer.clone()).unwrap(),
        vec![Audience::new(
            consent.audience.unwrap_or_else(|| CLIENT_ID.to_owned()),
        )],
        Utc::now() + Duration::minutes(5),
        Utc::now(),
        StandardClaims::new(SubjectIdentifier::new(consent.subject))
            .set_email(Some(EndUserEmail::new(consent.email)))
            .set_email_verified(Some(consent.email_verified)),
        EmptyAdditionalClaims {},
    )
    .set_nonce(Some(Nonce::new(consent.nonce.unwrap_or(grant.nonce))));
    let key = if consent.foreign_key {
        &FOREIGN_KEY
    } else {
        &PROVIDER_KEY
    };
    let id_token = CoreIdToken::new(
        claims,
        &signing_key(key),
        CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha256,
        None,
        None,
    )
    .unwrap();
    Ok(Json(json!({
        "access_token": "access-token",
        "token_type": "Bearer",
        "expires_in": 3600,
        "id_token": id_token.to_string(),
    })))
}

/// The API, signing in with the provider at `issuer`.
fn app_signing_in_at(pool: PgPool, issuer: &str) -> TestApp {
    let google = GoogleSignIn::new(
        issuer,
        CLIENT_ID.to_owned(),
        CLIENT_SECRET.to_owned(),
        PUBLIC_URL,
    )
    .unwrap();
    let mut app = TestApp::new(pool);
    app.router = lamsid_api::app(
        AppState::new(app.pool.clone(), app.audio.clone(), app.mailer.clone()).with_google(google),
    );
    app
}

async fn app_with_google(pool: PgPool) -> (TestApp, Provider) {
    let provider = Provider::start().await;
    (app_signing_in_at(pool, &provider.issuer), provider)
}

/// The `name=value` pairs of the cookies a response sets, by name.
fn set_cookies(reply: &Reply) -> HashMap<String, String> {
    reply
        .headers
        .get_all(header::SET_COOKIE)
        .iter()
        .map(|value| value.to_str().unwrap().split(';').next().unwrap())
        .map(|pair| {
            let (name, value) = pair.split_once('=').unwrap();
            (name.to_owned(), value.to_owned())
        })
        .collect()
}

/// Goes to Google, consents, and comes back with the cookie Google left
/// the browser holding: returns the callback's reply.
async fn sign_in_with(app: &TestApp, provider: &Provider, consent: Consent) -> Reply {
    let start = app.anonymous().get("/v1/auth/google").await;
    start.expect(StatusCode::SEE_OTHER);
    let pending = set_cookies(&start)["lamsid_google_sign_in"].clone();
    let location = start.headers[header::LOCATION].to_str().unwrap().to_owned();
    let (code, state) = provider.authorize(&location, consent);
    app.with_cookie(&format!("lamsid_google_sign_in={pending}"))
        .get(&format!("{CALLBACK}?code={code}&state={state}"))
        .await
}

fn session_of(reply: &Reply) -> String {
    reply.expect(StatusCode::SEE_OTHER);
    assert_eq!(reply.headers[header::LOCATION], "/");
    let cookies = set_cookies(reply);
    assert_eq!(cookies["lamsid_google_sign_in"], "");
    format!("lamsid_session={}", cookies["lamsid_session"])
}

fn assert_refused(reply: &Reply) {
    reply.expect(StatusCode::SEE_OTHER);
    assert_eq!(reply.headers[header::LOCATION], "/sign-in?error=google");
    assert!(!set_cookies(reply).contains_key("lamsid_session"));
}

async fn users_count(pool: &PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn offers_google_only_once_configured(pool: PgPool) {
    let plain = TestApp::new(pool.clone());
    let methods = plain.anonymous().get("/v1/auth/methods").await;
    assert_eq!(
        methods.expect(StatusCode::OK).json(),
        json!({ "google": false })
    );
    let start = plain.anonymous().get("/v1/auth/google").await;
    start.expect(StatusCode::NOT_FOUND);

    let (app, _provider) = app_with_google(pool).await;
    let methods = app.anonymous().get("/v1/auth/methods").await;
    assert_eq!(
        methods.expect(StatusCode::OK).json(),
        json!({ "google": true })
    );
}

#[sqlx::test]
async fn signs_up_a_new_user_with_google(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let reply = sign_in_with(&app, &provider, consent("g-1", "Yasmine@Gmail.com")).await;
    let me = app
        .with_cookie(&session_of(&reply))
        .get("/v1/users/me")
        .await;
    let me = me.expect(StatusCode::OK).json();
    assert_eq!(me["email"], "yasmine@gmail.com");
    assert_eq!(me["role"], "user");
    assert!(me["emailVerifiedAt"].is_string());
    let (hash, subject): (Option<String>, Option<String>) =
        sqlx::query_as("SELECT password_hash, google_subject FROM users")
            .fetch_one(&app.pool)
            .await
            .unwrap();
    assert_eq!(hash, None);
    assert_eq!(subject.as_deref(), Some("g-1"));
}

#[sqlx::test]
async fn signs_the_same_google_account_back_in_after_its_email_changed(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    session_of(&sign_in_with(&app, &provider, consent("g-1", "yasmine@gmail.com")).await);
    let reply = sign_in_with(&app, &provider, consent("g-1", "yasmine@example.org")).await;
    let me = app
        .with_cookie(&session_of(&reply))
        .get("/v1/users/me")
        .await;
    assert_eq!(
        me.expect(StatusCode::OK).json()["email"],
        "yasmine@gmail.com"
    );
    assert_eq!(users_count(&app.pool).await, 1);
}

#[sqlx::test]
async fn takes_over_an_unverified_account_of_the_same_email_and_drops_its_password(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let squatter = app.unverified_user("amine@gmail.com").await;
    let reply = sign_in_with(&app, &provider, consent("g-2", "amine@gmail.com")).await;
    let owner = app.with_cookie(&session_of(&reply));

    owner.get("/v1/courses").await.expect(StatusCode::OK);
    squatter
        .get("/v1/users/me")
        .await
        .expect(StatusCode::UNAUTHORIZED);
    let password = app
        .anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": "amine@gmail.com", "password": *PASSWORD }),
        )
        .await;
    password.expect(StatusCode::UNAUTHORIZED);
    assert_eq!(password.code(), "invalid_credentials");
    let codes: i64 = sqlx::query_scalar("SELECT count(*) FROM email_verification_codes")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(codes, 0);
    assert_eq!(users_count(&app.pool).await, 1);
}

#[sqlx::test]
async fn links_a_verified_account_of_the_same_email_and_keeps_its_password(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let verified = app.user("amine@gmail.com").await;
    let reply = sign_in_with(&app, &provider, consent("g-2", "amine@gmail.com")).await;
    let with_google = app.with_cookie(&session_of(&reply));

    let me = with_google.get("/v1/users/me").await;
    let me = me.expect(StatusCode::OK).json();
    verified.get("/v1/courses").await.expect(StatusCode::OK);
    app.anonymous()
        .post(
            "/v1/sessions",
            json!({ "email": "amine@gmail.com", "password": *PASSWORD }),
        )
        .await
        .expect(StatusCode::CREATED);
    let subject: Option<String> = sqlx::query_scalar("SELECT google_subject FROM users")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(subject.as_deref(), Some("g-2"));
    assert!(me["emailVerifiedAt"].is_string());
}

#[sqlx::test]
async fn refuses_an_email_another_google_account_holds(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    session_of(&sign_in_with(&app, &provider, consent("g-1", "amine@gmail.com")).await);
    let reply = sign_in_with(&app, &provider, consent("g-2", "amine@gmail.com")).await;
    assert_refused(&reply);
}

#[sqlx::test]
async fn refuses_an_email_google_has_not_verified(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let unverified = Consent {
        email_verified: false,
        ..consent("g-1", "amine@example.org")
    };
    assert_refused(&sign_in_with(&app, &provider, unverified).await);
    assert_eq!(users_count(&app.pool).await, 0);
}

#[sqlx::test]
async fn refuses_an_id_token_issued_to_another_client(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let other_client = Consent {
        audience: Some("another-client".to_owned()),
        ..consent("g-1", "amine@gmail.com")
    };
    assert_refused(&sign_in_with(&app, &provider, other_client).await);
}

#[sqlx::test]
async fn refuses_an_id_token_with_another_nonce(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let replayed = Consent {
        nonce: Some("another-nonce".to_owned()),
        ..consent("g-1", "amine@gmail.com")
    };
    assert_refused(&sign_in_with(&app, &provider, replayed).await);
}

#[sqlx::test]
async fn refuses_an_id_token_signed_with_another_key(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let forged = Consent {
        foreign_key: true,
        ..consent("g-1", "amine@gmail.com")
    };
    assert_refused(&sign_in_with(&app, &provider, forged).await);
}

#[sqlx::test]
async fn refuses_a_callback_whose_state_is_not_the_one_sent(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let start = app.anonymous().get("/v1/auth/google").await;
    let pending = set_cookies(&start)["lamsid_google_sign_in"].clone();
    let location = start.headers[header::LOCATION].to_str().unwrap().to_owned();
    let (code, _) = provider.authorize(&location, consent("g-1", "amine@gmail.com"));
    let reply = app
        .with_cookie(&format!("lamsid_google_sign_in={pending}"))
        .get(&format!("{CALLBACK}?code={code}&state=forged"))
        .await;
    assert_refused(&reply);
}

#[sqlx::test]
async fn refuses_a_callback_without_a_sign_in_in_progress(pool: PgPool) {
    let (app, provider) = app_with_google(pool).await;
    let start = app.anonymous().get("/v1/auth/google").await;
    let location = start.headers[header::LOCATION].to_str().unwrap().to_owned();
    let (code, state) = provider.authorize(&location, consent("g-1", "amine@gmail.com"));
    let reply = app
        .anonymous()
        .get(&format!("{CALLBACK}?code={code}&state={state}"))
        .await;
    assert_refused(&reply);
}

#[sqlx::test]
async fn goes_back_to_the_sign_in_page_when_the_user_declines(pool: PgPool) {
    let (app, _provider) = app_with_google(pool).await;
    let start = app.anonymous().get("/v1/auth/google").await;
    let pending = set_cookies(&start)["lamsid_google_sign_in"].clone();
    let reply = app
        .with_cookie(&format!("lamsid_google_sign_in={pending}"))
        .get(&format!("{CALLBACK}?error=access_denied"))
        .await;
    reply.expect(StatusCode::SEE_OTHER);
    assert_eq!(reply.headers[header::LOCATION], "/sign-in");
    assert_eq!(set_cookies(&reply)["lamsid_google_sign_in"], "");
}

#[sqlx::test]
async fn goes_back_to_the_sign_in_page_when_google_cannot_be_reached(pool: PgPool) {
    // Nothing listens on the discard port.
    let app = app_signing_in_at(pool, "http://127.0.0.1:9");
    let reply = app.anonymous().get("/v1/auth/google").await;
    assert_refused(&reply);
}
