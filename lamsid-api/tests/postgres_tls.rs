//! The database connection against a PostgreSQL that requires TLS, which
//! `scripts/test-postgres-tls.sh` starts: `cargo test` alone ignores them.

use std::{env, path::Path};

use sqlx::{Connection, PgConnection};

/// Connects with the password and parameters given, as `DATABASE_URL` would.
async fn connect(host: &str, parameters: &str) -> Result<PgConnection, sqlx::Error> {
    let port = env::var("LAMSID_TEST_TLS_PORT").expect("the port of the TLS PostgreSQL");
    PgConnection::connect(&format!(
        "postgres://lamsid:lamsid@{host}:{port}/lamsid?{parameters}"
    ))
    .await
}

fn verify_full(ca: &str) -> String {
    let dir = env::var("LAMSID_TEST_TLS_CERTS_DIR").expect("the directory of the test CAs");
    let path = Path::new(&dir).join(ca);
    format!("sslmode=verify-full&sslrootcert={}", path.display())
}

#[tokio::test]
#[ignore = "needs the PostgreSQL of scripts/test-postgres-tls.sh"]
async fn encrypts_the_connection_to_a_server_signed_by_the_given_ca() {
    let mut conn = connect("localhost", &verify_full("ca.crt"))
        .await
        .expect("a connection");

    let encrypted: bool =
        sqlx::query_scalar("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()")
            .fetch_one(&mut conn)
            .await
            .expect("the state of the connection");

    assert!(encrypted);
}

#[tokio::test]
#[ignore = "needs the PostgreSQL of scripts/test-postgres-tls.sh"]
async fn refuses_a_certificate_signed_by_another_ca() {
    let result = connect("localhost", &verify_full("other-ca.crt")).await;

    let error = result.expect_err("a refusal").to_string();
    assert!(error.contains("UnknownIssuer"), "{error}");
}

#[tokio::test]
#[ignore = "needs the PostgreSQL of scripts/test-postgres-tls.sh"]
async fn refuses_a_certificate_for_another_host() {
    let result = connect("127.0.0.1", &verify_full("ca.crt")).await;

    let error = result.expect_err("a refusal").to_string();
    assert!(error.contains("not valid for name"), "{error}");
}

#[tokio::test]
#[ignore = "needs the PostgreSQL of scripts/test-postgres-tls.sh"]
async fn is_refused_by_the_server_without_tls() {
    let result = connect("localhost", "sslmode=disable").await;

    let error = result.expect_err("a refusal").to_string();
    assert!(error.contains("no encryption"), "{error}");
}
