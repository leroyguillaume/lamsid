//! The HTTP contract: the documents the API serves about itself, and the
//! shape of its answers.

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use lamsid_api::{AppState, app, mail::Mailer, storage::AudioStore};
use sqlx::PgPool;
use tower::ServiceExt;

fn router(pool: PgPool) -> Router {
    app(AppState::new(
        pool,
        AudioStore::in_memory(),
        Mailer::in_memory(),
    ))
}

async fn get(router: Router, uri: &str) -> (StatusCode, Option<String>, Vec<u8>) {
    send(router, Request::get(uri).body(Body::empty()).unwrap()).await
}

async fn send(router: Router, request: Request<Body>) -> (StatusCode, Option<String>, Vec<u8>) {
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .map(|value| value.to_str().unwrap().to_owned());
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, content_type, body.to_vec())
}

#[sqlx::test]
async fn reports_healthy_with_a_reachable_database(pool: PgPool) {
    let (status, _, body) = get(router(pool), "/healthz").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"ok");
}

#[sqlx::test]
async fn reports_unhealthy_once_the_database_is_gone(pool: PgPool) {
    let router = router(pool.clone());
    pool.close().await;
    let (status, _, _) = get(router, "/healthz").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
}

#[sqlx::test]
async fn serves_the_openapi_document(pool: PgPool) {
    let (status, content_type, body) = get(router(pool), "/openapi.json").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(content_type.as_deref(), Some("application/json"));
    let document: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(document["info"]["title"], "Lamsid API");
    assert_eq!(document["info"]["version"], env!("CARGO_PKG_VERSION"));
}

#[sqlx::test]
async fn keeps_the_health_probe_out_of_the_openapi_document(pool: PgPool) {
    let (_, _, body) = get(router(pool), "/openapi.json").await;
    let document: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(document["paths"].get("/healthz").is_none());
}

#[sqlx::test]
async fn renders_the_reference_with_scalar(pool: PgPool) {
    let (status, content_type, body) = get(router(pool), "/docs").await;
    assert_eq!(status, StatusCode::OK);
    assert!(content_type.unwrap().starts_with("text/html"));
    let page = String::from_utf8(body).unwrap();
    assert!(page.contains("@scalar/api-reference@"));
    assert!(page.contains(r#"data-url="openapi.json""#));
}

async fn openapi_document(pool: PgPool) -> serde_json::Value {
    let (_, _, body) = get(router(pool), "/openapi.json").await;
    serde_json::from_slice(&body).unwrap()
}

/// Every operation of the contract, with the role it requires: `None` for a
/// public one, `Some("user")` for any signed-in user.
const OPERATIONS: &[(&str, &str, Option<&str>)] = &[
    ("post", "/v1/users", None),
    ("get", "/v1/users/me", Some("user")),
    ("post", "/v1/sessions", None),
    ("delete", "/v1/sessions/current", None),
    ("get", "/v1/sign-in-options", None),
    ("post", "/v1/oidc-sign-ins", None),
    ("post", "/v1/oidc-sessions", None),
    (
        "post",
        "/v1/users/me/email-verification-codes",
        Some("user"),
    ),
    ("put", "/v1/users/me/email-verification", Some("user")),
    ("get", "/v1/users", Some("super_admin")),
    ("put", "/v1/users/{userId}/role", Some("super_admin")),
    ("get", "/v1/courses", Some("user")),
    ("post", "/v1/courses", Some("admin")),
    ("get", "/v1/courses/{courseId}", Some("user")),
    ("put", "/v1/courses/{courseId}", Some("admin")),
    ("delete", "/v1/courses/{courseId}", Some("admin")),
    ("put", "/v1/courses/{courseId}/section-order", Some("admin")),
    ("put", "/v1/course-order", Some("admin")),
    ("post", "/v1/courses/{courseId}/sections", Some("admin")),
    ("get", "/v1/sections/{sectionId}", Some("user")),
    ("put", "/v1/sections/{sectionId}", Some("admin")),
    ("delete", "/v1/sections/{sectionId}", Some("admin")),
    (
        "put",
        "/v1/sections/{sectionId}/lesson-order",
        Some("admin"),
    ),
    (
        "put",
        "/v1/sections/{sectionId}/question-order",
        Some("admin"),
    ),
    ("post", "/v1/sections/{sectionId}/lessons", Some("admin")),
    ("get", "/v1/lessons/{lessonId}", Some("user")),
    ("put", "/v1/lessons/{lessonId}", Some("admin")),
    ("delete", "/v1/lessons/{lessonId}", Some("admin")),
    ("put", "/v1/lessons/{lessonId}/element-order", Some("admin")),
    ("post", "/v1/lessons/{lessonId}/elements", Some("admin")),
    ("put", "/v1/elements/{elementId}", Some("admin")),
    ("delete", "/v1/elements/{elementId}", Some("admin")),
    ("put", "/v1/elements/{elementId}/audio", Some("admin")),
    ("get", "/v1/audios/{audioId}", Some("user")),
    ("post", "/v1/sections/{sectionId}/questions", Some("admin")),
    ("put", "/v1/questions/{questionId}", Some("admin")),
    ("delete", "/v1/questions/{questionId}", Some("admin")),
    ("get", "/v1/courses/{courseId}/package", Some("user")),
    ("get", "/v1/users/me/enrollments", Some("user")),
    ("get", "/v1/users/me/enrollments/{courseId}", Some("user")),
    ("put", "/v1/users/me/enrollments/{courseId}", Some("user")),
    ("post", "/v1/users/me/quiz-attempts", Some("user")),
    ("get", "/v1/users/me/daily-quizzes/{category}", Some("user")),
    ("post", "/v1/users/me/daily-quiz-attempts", Some("user")),
    ("get", "/v1/users/me/gamification", Some("user")),
];

#[sqlx::test]
async fn exposes_every_operation_of_the_contract(pool: PgPool) {
    let document = openapi_document(pool).await;
    let paths = document["paths"].as_object().unwrap();
    for (method, path, role) in OPERATIONS {
        let operation = &paths
            .get(*path)
            .unwrap_or_else(|| panic!("{path} is missing"))[method];
        assert!(operation.is_object(), "{method} {path} is missing");
        let secured = operation["security"]
            .as_array()
            .is_some_and(|requirements| !requirements.is_empty());
        assert_eq!(secured, role.is_some(), "security of {method} {path}");
        let required_role = operation["x-required-role"].as_str();
        let expected_role = role.filter(|role| *role != "user");
        assert_eq!(required_role, expected_role, "role of {method} {path}");
    }
    let documented: usize = paths
        .values()
        .map(|item| item.as_object().unwrap().len())
        .sum();
    assert_eq!(
        documented,
        OPERATIONS.len(),
        "undocumented or unexpected operations"
    );
}

#[sqlx::test]
async fn names_and_tags_every_operation_with_a_declared_tag(pool: PgPool) {
    let document = openapi_document(pool).await;
    let tags: Vec<&str> = document["tags"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tag| tag["name"].as_str().unwrap())
        .collect();
    let mut ids = Vec::new();
    for (path, item) in document["paths"].as_object().unwrap() {
        for (method, operation) in item.as_object().unwrap() {
            let tag = operation["tags"][0].as_str();
            assert!(
                tag.is_some_and(|tag| tags.contains(&tag)),
                "{method} {path} has no declared tag"
            );
            ids.push(operation["operationId"].as_str().unwrap().to_owned());
        }
    }
    let count = ids.len();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), count, "operation ids are not unique");
}

#[sqlx::test]
async fn documents_the_session_cookie_and_the_problem_shape(pool: PgPool) {
    let document = openapi_document(pool).await;
    let scheme = &document["components"]["securitySchemes"]["sessionCookie"];
    assert_eq!(scheme["type"], "apiKey");
    assert_eq!(scheme["in"], "cookie");
    assert_eq!(scheme["name"], "lamsid_session");
    let unauthorized = &document["paths"]["/v1/users/me"]["get"]["responses"]["401"];
    assert_eq!(
        unauthorized["content"]["application/problem+json"]["schema"]["$ref"],
        "#/components/schemas/Problem"
    );
}

#[sqlx::test]
async fn answers_a_problem_without_a_session(pool: PgPool) {
    let (status, content_type, body) = get(router(pool), "/v1/courses").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(content_type.as_deref(), Some("application/problem+json"));
    let problem: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(problem["status"], 401);
    assert_eq!(problem["code"], "not_authenticated");
}

#[sqlx::test]
async fn answers_a_validation_problem_for_an_invalid_body(pool: PgPool) {
    let request = Request::post("/v1/users")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            r#"{"email": "not an email", "password": "short"}"#,
        ))
        .unwrap();
    let (status, content_type, body) = send(router(pool), request).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(content_type.as_deref(), Some("application/problem+json"));
    let problem: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(problem["code"], "validation_failed");
    let mut fields: Vec<&str> = problem["errors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|error| error["field"].as_str().unwrap())
        .collect();
    fields.sort_unstable();
    assert_eq!(fields, ["email", "password"]);
}
