//! An `OpenID` Connect provider on a local port, which signs whatever ID
//! token the test asks for.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use aws_lc_rs::{
    rand::SystemRandom,
    signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair},
};
use axum::{
    Form, Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use chrono::Utc;
use lamsid_api::{config::OidcArgs, oidc::OidcProvider};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::net::TcpListener;
use url::Url;

pub const CLIENT_ID: &str = "lamsid";
pub const CODE: &str = "the-code";
const CLIENT_SECRET: &str = "not a secret, a test value";
const REDIRECT_URL: &str = "https://lamsid.test/oidc/callback";

#[derive(Clone)]
pub struct FakeProvider {
    issuer: String,
    key: Arc<EcdsaKeyPair>,
    answer: Arc<Mutex<Answer>>,
}

struct Answer {
    /// Merged over the claims of a valid ID token.
    claims: Value,
    header: Value,
    /// The query the browser was sent to the provider with.
    authorization: HashMap<String, String>,
    signature_broken: bool,
}

impl FakeProvider {
    pub async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let issuer = format!("http://{}", listener.local_addr().unwrap());
        let provider = Self {
            issuer,
            key: Arc::new(EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).unwrap()),
            answer: Arc::new(Mutex::new(Answer {
                claims: json!({}),
                header: json!({ "alg": "ES256", "kid": "test" }),
                authorization: HashMap::new(),
                signature_broken: false,
            })),
        };
        let router = Router::new()
            .route("/.well-known/openid-configuration", get(metadata))
            .route("/keys", get(keys))
            .route("/token", post(token))
            .with_state(provider.clone());
        tokio::spawn(async move { axum::serve(listener, router).await });
        provider
    }

    pub fn client(&self) -> OidcProvider {
        client_of(&self.issuer)
    }

    /// Sets claims of the next ID tokens; `null` removes one.
    pub fn claims(&self, claims: Value) {
        self.answer.lock().unwrap().claims = claims;
    }

    pub fn header(&self, header: Value) {
        self.answer.lock().unwrap().header = header;
    }

    pub fn break_signatures(&self) {
        self.answer.lock().unwrap().signature_broken = true;
    }

    /// The user signs in at `authorization_url`; returns the state the
    /// provider sends the browser back with.
    pub fn visit(&self, authorization_url: &str) -> String {
        let url = Url::parse(authorization_url).unwrap();
        assert!(authorization_url.starts_with(&format!("{}/authorize?", self.issuer)));
        let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
        let state = query["state"].clone();
        self.answer.lock().unwrap().authorization = query;
        state
    }

    pub fn authorization(&self) -> HashMap<String, String> {
        self.answer.lock().unwrap().authorization.clone()
    }

    fn id_token(&self) -> String {
        let answer = self.answer.lock().unwrap();
        let now = Utc::now().timestamp();
        let mut claims = json!({
            "iss": self.issuer,
            "aud": CLIENT_ID,
            "sub": "subject-1",
            "iat": now,
            "exp": now + 300,
            "nonce": answer.authorization["nonce"],
            "email": "amine@example.org",
            "email_verified": true,
        });
        let fields = claims.as_object_mut().unwrap();
        for (name, value) in answer.claims.as_object().unwrap() {
            if value.is_null() {
                fields.remove(name);
            } else {
                fields.insert(name.clone(), value.clone());
            }
        }
        let encode = |part: &Value| URL_SAFE_NO_PAD.encode(part.to_string());
        let signed = format!("{}.{}", encode(&answer.header), encode(&claims));
        let mut signature = self
            .key
            .sign(&SystemRandom::new(), signed.as_bytes())
            .unwrap()
            .as_ref()
            .to_vec();
        if answer.signature_broken {
            signature[0] ^= 1;
        }
        format!("{signed}.{}", URL_SAFE_NO_PAD.encode(signature))
    }
}

/// The client of a provider at `issuer`, whether one answers there or not.
pub fn client_of(issuer: &str) -> OidcProvider {
    OidcProvider::from_args(&OidcArgs {
        oidc_issuer_url: Some(issuer.to_owned()),
        oidc_client_id: Some(CLIENT_ID.to_owned()),
        oidc_client_secret: Some(CLIENT_SECRET.to_owned()),
        oidc_redirect_url: Some(REDIRECT_URL.parse().unwrap()),
        oidc_provider_name: Some("Example ID".to_owned()),
    })
    .unwrap()
    .unwrap()
}

async fn metadata(State(provider): State<FakeProvider>) -> Json<Value> {
    let issuer = &provider.issuer;
    Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/authorize"),
        "token_endpoint": format!("{issuer}/token"),
        "jwks_uri": format!("{issuer}/keys"),
        "response_types_supported": ["code"],
        "subject_types_supported": ["public"],
        "id_token_signing_alg_values_supported": ["ES256", "HS256", "none"],
    }))
}

async fn keys(State(provider): State<FakeProvider>) -> Json<Value> {
    // An uncompressed point: 0x04, then x and y.
    let point = provider.key.public_key().as_ref();
    Json(json!({
        "keys": [{
            "kty": "EC",
            "crv": "P-256",
            "use": "sig",
            "kid": "test",
            "x": URL_SAFE_NO_PAD.encode(&point[1..33]),
            "y": URL_SAFE_NO_PAD.encode(&point[33..]),
        }],
    }))
}

/// Answers as a provider that enforces client authentication, PKCE and the
/// redirect URI.
async fn token(
    State(provider): State<FakeProvider>,
    headers: HeaderMap,
    Form(form): Form<HashMap<String, String>>,
) -> Response {
    let encoded_secret: String =
        url::form_urlencoded::byte_serialize(CLIENT_SECRET.as_bytes()).collect();
    let credentials = STANDARD.encode(format!("{CLIENT_ID}:{encoded_secret}"));
    if headers[header::AUTHORIZATION] != format!("Basic {credentials}") {
        return refusal(StatusCode::UNAUTHORIZED, "invalid_client");
    }
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&form["code_verifier"]));
    let authorization = provider.authorization();
    if form["code"] != CODE
        || form["redirect_uri"] != authorization["redirect_uri"]
        || challenge != authorization["code_challenge"]
    {
        return refusal(StatusCode::BAD_REQUEST, "invalid_grant");
    }
    Json(json!({
        "access_token": "unused",
        "token_type": "Bearer",
        "id_token": provider.id_token(),
    }))
    .into_response()
}

fn refusal(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({ "error": error }))).into_response()
}
