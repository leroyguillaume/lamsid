//! Passwords, session tokens, and the `super_admin` set by the configuration.

use std::sync::LazyLock;

use anyhow::Context;
use argon2::{
    ARGON2ID_IDENT, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier,
    password_hash::Error as HashError,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

/// Hashes a password with Argon2id at the library's default cost, into the
/// PHC string stored in `users.password_hash`.
///
/// # Errors
///
/// Fails when the OS random generator fails.
pub async fn hash_password(password: String) -> anyhow::Result<String> {
    tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(password.as_bytes())
            .map(|hash| hash.to_string())
            .map_err(|error| anyhow::anyhow!("failed to hash a password: {error}"))
    })
    .await?
}

/// What checking a password against a stored hash found.
#[derive(Debug, PartialEq, Eq)]
pub enum PasswordCheck {
    Wrong,
    Right,
    /// Right, but hashed with other parameters than the current ones.
    RightButOutdated,
}

/// Checks a password against a stored hash; without a hash, checks it
/// against a dummy one, so that an unknown email takes as long to refuse as
/// a wrong password.
///
/// # Errors
///
/// Fails when the stored hash does not parse.
pub async fn check_password(
    password: String,
    stored: Option<String>,
) -> anyhow::Result<PasswordCheck> {
    tokio::task::spawn_blocking(move || {
        let known = stored.is_some();
        let stored = stored.unwrap_or_else(|| DUMMY_HASH.clone());
        let hash = PasswordHash::new(&stored)
            .map_err(|error| anyhow::anyhow!("unreadable password hash: {error}"))?;
        match Argon2::default().verify_password(password.as_bytes(), &hash) {
            Ok(()) if !known => Ok(PasswordCheck::Wrong),
            Ok(()) if is_outdated(&hash) => Ok(PasswordCheck::RightButOutdated),
            Ok(()) => Ok(PasswordCheck::Right),
            Err(HashError::PasswordInvalid) => Ok(PasswordCheck::Wrong),
            Err(error) => Err(anyhow::anyhow!("failed to verify a password: {error}")),
        }
    })
    .await?
}

static DUMMY_HASH: LazyLock<String> = LazyLock::new(|| {
    Argon2::default()
        .hash_password(b"no account has this password")
        .expect("the OS random generator works")
        .to_string()
});

fn is_outdated(hash: &PasswordHash) -> bool {
    let current = Params::default();
    let cost = |params: &Params| (params.m_cost(), params.t_cost(), params.p_cost());
    hash.algorithm != ARGON2ID_IDENT
        || Params::try_from(hash).is_ok_and(|params| cost(&params) != cost(&current))
}

/// A session token: 32 bytes from the OS random generator, URL-safe base64
/// in the cookie.
///
/// # Errors
///
/// Fails when the OS random generator fails.
pub fn new_session_token() -> anyhow::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| anyhow::anyhow!("no randomness: {error}"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// A 6-digit email verification code, uniform over `000000`–`999999`, from
/// the OS random generator.
///
/// # Errors
///
/// Fails when the OS random generator fails.
pub fn new_verification_code() -> anyhow::Result<String> {
    // The largest multiple of 10^6 that fits a u32: drawing below it keeps
    // every code equally likely.
    const BOUND: u32 = u32::MAX / 1_000_000 * 1_000_000;
    loop {
        let draw = getrandom::u32().map_err(|error| anyhow::anyhow!("no randomness: {error}"))?;
        if draw < BOUND {
            return Ok(format!("{:06}", draw % 1_000_000));
        }
    }
}

/// The SHA-256 digest of a user's verification code, the only form the
/// database stores; the user id keeps one code's digest from matching
/// another user's.
#[must_use]
pub fn verification_code_digest(user_id: uuid::Uuid, code: &str) -> Vec<u8> {
    token_digest(&format!("{user_id}:{code}"))
}

/// The SHA-256 digest of a token, the only form the database stores.
#[must_use]
pub fn token_digest(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

/// The form emails are compared and stored in.
#[must_use]
pub fn normalize_email(email: &str) -> String {
    email.trim().to_lowercase()
}

/// Makes `email` the `super_admin`, with `password` and its email verified:
/// creates the account, or promotes the existing one and resets its password.
/// Whoever held the role before becomes an `admin`.
///
/// # Errors
///
/// Fails when the password is shorter than 8 characters or the database
/// refuses the change.
pub async fn upsert_super_admin(pool: &PgPool, email: &str, password: &str) -> anyhow::Result<()> {
    anyhow::ensure!(
        password.chars().count() >= 8,
        "the super admin password needs at least 8 characters"
    );
    let email = normalize_email(email);
    let password_hash = hash_password(password.to_owned()).await?;
    let mut tx = pool.begin().await?;
    let demoted =
        sqlx::query("UPDATE users SET role = 'admin' WHERE role = 'super_admin' AND email <> $1")
            .bind(&email)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    let user_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO users (email, password_hash, role, email_verified_at) \
         VALUES ($1, $2, 'super_admin', now()) \
         ON CONFLICT (email) DO UPDATE \
         SET role = 'super_admin', password_hash = excluded.password_hash, \
             email_verified_at = coalesce(users.email_verified_at, now()) \
         RETURNING id",
    )
    .bind(&email)
    .bind(&password_hash)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit()
        .await
        .context("failed to save the super admin")?;
    tracing::info!(%user_id, demoted, "super admin set from the configuration");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn random_password() -> String {
        new_session_token().unwrap()
    }

    #[tokio::test]
    async fn accepts_the_right_password_only() {
        let password = random_password();
        let hash = hash_password(password.clone()).await.unwrap();
        assert!(hash.starts_with("$argon2id$"));
        let check = |password: String| check_password(password, Some(hash.clone()));
        assert_eq!(check(password).await.unwrap(), PasswordCheck::Right);
        assert_eq!(
            check(random_password()).await.unwrap(),
            PasswordCheck::Wrong
        );
    }

    #[tokio::test]
    async fn refuses_any_password_without_an_account() {
        let check = check_password(random_password(), None);
        assert_eq!(check.await.unwrap(), PasswordCheck::Wrong);
    }

    #[tokio::test]
    async fn flags_a_hash_made_with_weaker_parameters() {
        let password = random_password();
        let weak = Argon2::from(Params::new(8 * 1024, 1, 1, None).unwrap())
            .hash_password(password.as_bytes())
            .unwrap()
            .to_string();
        let check = check_password(password, Some(weak));
        assert_eq!(check.await.unwrap(), PasswordCheck::RightButOutdated);
    }

    #[test]
    fn draws_distinct_tokens_of_256_bits() {
        let token = new_session_token().unwrap();
        assert_eq!(URL_SAFE_NO_PAD.decode(&token).unwrap().len(), 32);
        assert_ne!(token, new_session_token().unwrap());
        assert_eq!(token_digest(&token).len(), 32);
    }

    #[test]
    fn draws_six_digit_codes() {
        let codes: Vec<String> = (0..50).map(|_| new_verification_code().unwrap()).collect();
        assert!(
            codes
                .iter()
                .all(|code| code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()))
        );
        assert!(codes.iter().any(|code| *code != codes[0]));
    }

    #[test]
    fn digests_a_code_per_user() {
        let (first, second) = (uuid::Uuid::now_v7(), uuid::Uuid::now_v7());
        assert_eq!(verification_code_digest(first, "123456").len(), 32);
        assert_ne!(
            verification_code_digest(first, "123456"),
            verification_code_digest(second, "123456")
        );
    }

    #[test]
    fn normalizes_emails_to_lower_case() {
        assert_eq!(normalize_email("  Amine@Example.ORG "), "amine@example.org");
    }
}
