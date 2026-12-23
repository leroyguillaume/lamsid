//! The session cookie: opening a session, and the middleware that resolves
//! the cookie of every request and slides its expiry.

use axum::{
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use uuid::Uuid;

use super::{AppState, error::AppError, extract::SESSION_COOKIE, users::Role};
use crate::accounts::{new_session_token, token_digest};

/// A session lasts this long after the last request that used it.
const SESSION_DAYS: i64 = 30;
const SESSION_MAX_AGE_SECONDS: i64 = SESSION_DAYS * 24 * 60 * 60;

/// The caller, as the middleware resolved them from the cookie.
#[derive(Clone, Debug)]
pub struct CurrentUser {
    pub user_id: Uuid,
    pub role: Role,
    pub email_verified: bool,
}

/// Opens a session for `user_id`; returns its token and when it expires.
///
/// # Errors
///
/// Fails when the database or the random generator does.
pub async fn open_session(
    tx: &mut sqlx::PgConnection,
    user_id: Uuid,
) -> Result<(String, DateTime<Utc>), AppError> {
    let token = new_session_token()?;
    sqlx::query("DELETE FROM sessions WHERE expires_at <= now()")
        .execute(&mut *tx)
        .await?;
    let expires_at = sqlx::query_scalar(
        "INSERT INTO sessions (token_hash, user_id, expires_at) \
         VALUES ($1, $2, now() + make_interval(days => $3)) RETURNING expires_at",
    )
    .bind(token_digest(&token))
    .bind(user_id)
    .bind(i32::try_from(SESSION_DAYS).unwrap_or(i32::MAX))
    .fetch_one(&mut *tx)
    .await?;
    tracing::debug!(%user_id, "session opened");
    Ok((token, expires_at))
}

/// Ends the session `token` names, if any.
///
/// # Errors
///
/// Fails when the database does.
pub async fn close_session(pool: &sqlx::PgPool, token: &str) -> Result<(), AppError> {
    let closed = sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
        .bind(token_digest(token))
        .execute(pool)
        .await?
        .rows_affected();
    tracing::debug!(closed, "session closed");
    Ok(())
}

/// Writes the `Set-Cookie` values. The cookies are `Secure`, so that browsers
/// send them over HTTPS only, unless the server is configured for plain HTTP.
#[derive(Clone, Copy, Debug)]
pub struct Cookies {
    secure: bool,
}

impl Cookies {
    pub const SECURE: Self = Self { secure: true };
    pub const INSECURE: Self = Self { secure: false };

    /// The value that stores the session `token`.
    #[must_use]
    pub fn session(self, token: &str) -> HeaderValue {
        self.set(SESSION_COOKIE, token, SESSION_MAX_AGE_SECONDS)
    }

    /// The value that removes the session cookie.
    #[must_use]
    pub fn cleared_session(self) -> HeaderValue {
        self.set(SESSION_COOKIE, "", 0)
    }

    /// The value that stores `value` in the cookie `name`.
    ///
    /// # Panics
    ///
    /// When `value` holds a character a header value cannot.
    #[must_use]
    pub fn set(self, name: &str, value: &str, max_age_seconds: i64) -> HeaderValue {
        let secure = if self.secure { "; Secure" } else { "" };
        HeaderValue::from_str(&format!(
            "{name}={value}; Path=/; Max-Age={max_age_seconds}; HttpOnly; SameSite=Lax{secure}"
        ))
        .expect("a base64url token is a valid header value")
    }
}

/// The session token the request's cookie carries.
#[must_use]
pub fn session_token(headers: &HeaderMap) -> Option<&str> {
    cookie_value(headers, SESSION_COOKIE)
}

/// The value of the request's cookie `name`, unless it is empty.
#[must_use]
pub fn cookie_value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(cookie, _)| *cookie == name)
        .map(|(_, value)| value)
        .filter(|value| !value.is_empty())
}

/// Resolves the session cookie into a [`CurrentUser`] request extension,
/// pushes the session's expiry 30 days ahead, and sends the cookie again with
/// a fresh `Max-Age` unless the handler set it itself.
pub async fn resolve(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    let Some(token) = session_token(request.headers()).map(str::to_owned) else {
        return next.run(request).await;
    };
    let session: Option<(Uuid, Role, bool)> = match sqlx::query_as(
        "UPDATE sessions SET expires_at = now() + make_interval(days => $2) \
         FROM users WHERE token_hash = $1 AND expires_at > now() AND users.id = user_id \
         RETURNING users.id, users.role, users.email_verified_at IS NOT NULL",
    )
    .bind(token_digest(&token))
    .bind(i32::try_from(SESSION_DAYS).unwrap_or(i32::MAX))
    .fetch_optional(&state.pool)
    .await
    {
        Ok(session) => session,
        Err(error) => return AppError::from(error).into_response(),
    };
    let Some((user_id, role, email_verified)) = session else {
        tracing::debug!("unknown or expired session cookie");
        return next.run(request).await;
    };
    tracing::debug!(%user_id, ?role, email_verified, "session resolved");
    request.extensions_mut().insert(CurrentUser {
        user_id,
        role,
        email_verified,
    });
    let mut response = next.run(request).await;
    if !response.headers().contains_key(header::SET_COOKIE) {
        response
            .headers_mut()
            .insert(header::SET_COOKIE, state.cookies.session(&token));
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_session_cookie_among_others() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            HeaderValue::from_static("theme=dark; lamsid_session=abc-123; lang=fr"),
        );
        assert_eq!(session_token(&headers), Some("abc-123"));
    }

    #[test]
    fn ignores_an_empty_or_missing_cookie() {
        let mut headers = HeaderMap::new();
        assert_eq!(session_token(&headers), None);
        headers.insert(header::COOKIE, HeaderValue::from_static("lamsid_session="));
        assert_eq!(session_token(&headers), None);
    }

    #[test]
    fn keeps_the_cookie_for_thirty_days_out_of_scripts() {
        let cookie = Cookies::SECURE.session("abc");
        let cookie = cookie.to_str().unwrap();
        assert!(cookie.starts_with("lamsid_session=abc;"));
        assert!(cookie.contains("Max-Age=2592000"));
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("SameSite=Lax"));
    }
}
