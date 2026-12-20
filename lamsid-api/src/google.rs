//! Signing in with Google: the OIDC authorization code flow, with
//! PKCE, a `state` and a `nonce`.

use std::time::Duration;

use anyhow::{Context, bail};
use openidconnect::{
    AuthenticationFlow, AuthorizationCode, ClientId, ClientSecret, CsrfToken, HttpRequest,
    HttpResponse, IssuerUrl, Nonce, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope,
    core::{CoreClient, CoreProviderMetadata, CoreResponseType},
};
use subtle::ConstantTimeEq;

use crate::accounts::new_session_token;

pub const GOOGLE_ISSUER: &str = "https://accounts.google.com";

/// Where Google sends the browser back, under the URL the web app is
/// reached at.
pub const CALLBACK_PATH: &str = "/api/v1/auth/google/callback";

/// The Google OAuth client the API signs users in with.
#[derive(Clone)]
pub struct GoogleSignIn {
    issuer: IssuerUrl,
    client_id: ClientId,
    client_secret: ClientSecret,
    redirect_url: RedirectUrl,
    http: reqwest::Client,
}

/// The flow's secrets, kept in the browser's cookie between the redirect to
/// Google and the callback.
pub struct PendingSignIn {
    state: String,
    nonce: String,
    verifier: String,
}

/// What the ID token proves: the Google account and its verified email.
#[derive(Debug)]
pub struct GoogleIdentity {
    pub subject: String,
    pub email: String,
}

impl GoogleSignIn {
    /// # Errors
    ///
    /// Fails when `issuer` or the redirect URL built from `public_url` is not
    /// a URL.
    pub fn new(
        issuer: &str,
        client_id: String,
        client_secret: String,
        public_url: &str,
    ) -> anyhow::Result<Self> {
        let redirect_url = format!("{}{CALLBACK_PATH}", public_url.trim_end_matches('/'));
        let http = reqwest::Client::builder()
            // The provider's endpoints answer directly; following a redirect
            // would let a compromised discovery document point anywhere.
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()?;
        Ok(Self {
            issuer: IssuerUrl::new(issuer.to_owned()).context("invalid issuer URL")?,
            client_id: ClientId::new(client_id),
            client_secret: ClientSecret::new(client_secret),
            redirect_url: RedirectUrl::new(redirect_url).context("invalid public URL")?,
            http,
        })
    }

    /// The redirect URI to register with Google.
    #[must_use]
    pub fn redirect_url(&self) -> &str {
        self.redirect_url.as_str()
    }

    /// The URL of Google's consent screen, and the secrets the callback
    /// needs back.
    ///
    /// # Errors
    ///
    /// Fails when the provider's discovery document cannot be read, or the OS
    /// random generator fails.
    pub async fn start(&self) -> anyhow::Result<(String, PendingSignIn)> {
        let client = self.client().await?;
        let pending = PendingSignIn {
            state: new_session_token()?,
            nonce: new_session_token()?,
            verifier: new_session_token()?,
        };
        let challenge = PkceCodeChallenge::from_code_verifier_sha256(&PkceCodeVerifier::new(
            pending.verifier.clone(),
        ));
        let (state, nonce) = (pending.state.clone(), pending.nonce.clone());
        let (url, _, _) = client
            .authorize_url(
                AuthenticationFlow::<CoreResponseType>::AuthorizationCode,
                move || CsrfToken::new(state),
                move || Nonce::new(nonce),
            )
            .add_scope(Scope::new("email".to_owned()))
            .set_pkce_challenge(challenge)
            .url();
        Ok((url.into(), pending))
    }

    /// Checks the `state` Google sent back, trades the code for an ID token
    /// and verifies it: signature, issuer, audience, expiry and nonce.
    ///
    /// # Errors
    ///
    /// Fails when the `state` does not match, the provider refuses the code,
    /// the ID token does not verify, or it carries no verified email.
    pub async fn finish(
        &self,
        pending: PendingSignIn,
        state: &str,
        code: String,
    ) -> anyhow::Result<GoogleIdentity> {
        if !bool::from(pending.state.as_bytes().ct_eq(state.as_bytes())) {
            bail!("the state does not match the sign-in in progress");
        }
        let client = self.client().await?;
        let http = |request| send(self.http.clone(), request);
        let response = client
            .exchange_code(AuthorizationCode::new(code))?
            .set_pkce_verifier(PkceCodeVerifier::new(pending.verifier))
            .request_async(&http)
            .await
            .context("the provider refused the code")?;
        let id_token = response
            .extra_fields()
            .id_token()
            .context("no ID token in the token response")?;
        let claims = id_token
            .claims(&client.id_token_verifier(), &Nonce::new(pending.nonce))
            .context("the ID token does not verify")?;
        if claims.email_verified() != Some(true) {
            bail!("the provider has not verified the email");
        }
        let email = claims.email().context("no email in the ID token")?;
        Ok(GoogleIdentity {
            subject: claims.subject().to_string(),
            email: email.to_string(),
        })
    }

    /// Reads the discovery document on every sign-in, so the signing keys
    /// the provider rotates are always the current ones.
    async fn client(
        &self,
    ) -> anyhow::Result<
        CoreClient<
            openidconnect::EndpointSet,
            openidconnect::EndpointNotSet,
            openidconnect::EndpointNotSet,
            openidconnect::EndpointNotSet,
            openidconnect::EndpointMaybeSet,
            openidconnect::EndpointMaybeSet,
        >,
    > {
        let http = |request| send(self.http.clone(), request);
        let metadata = CoreProviderMetadata::discover_async(self.issuer.clone(), &http)
            .await
            .context("failed to read the provider's discovery document")?;
        Ok(CoreClient::from_provider_metadata(
            metadata,
            self.client_id.clone(),
            Some(self.client_secret.clone()),
        )
        .set_redirect_uri(self.redirect_url.clone()))
    }
}

impl PendingSignIn {
    /// The cookie value: three base64url tokens, which never hold a `.`.
    #[must_use]
    pub fn to_cookie(&self) -> String {
        format!("{}.{}.{}", self.state, self.nonce, self.verifier)
    }

    #[must_use]
    pub fn from_cookie(value: &str) -> Option<Self> {
        let parts: Vec<&str> = value.split('.').collect();
        let [state, nonce, verifier] = parts[..] else {
            return None;
        };
        [state, nonce, verifier]
            .iter()
            .all(|part| !part.is_empty())
            .then(|| Self {
                state: state.to_owned(),
                nonce: nonce.to_owned(),
                verifier: verifier.to_owned(),
            })
    }
}

async fn send(http: reqwest::Client, request: HttpRequest) -> reqwest::Result<HttpResponse> {
    let response = http.execute(reqwest::Request::try_from(request)?).await?;
    let status = response.status();
    let headers = response.headers().clone();
    let mut reply = HttpResponse::new(response.bytes().await?.to_vec());
    *reply.status_mut() = status;
    *reply.headers_mut() = headers;
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_pending_sign_in_in_one_cookie_value() {
        let pending = PendingSignIn {
            state: new_session_token().unwrap(),
            nonce: new_session_token().unwrap(),
            verifier: new_session_token().unwrap(),
        };
        let read = PendingSignIn::from_cookie(&pending.to_cookie()).unwrap();
        assert_eq!(read.to_cookie(), pending.to_cookie());
    }

    #[test]
    fn refuses_a_cookie_value_of_another_shape() {
        for value in ["a.b", "a.b.c.d", "a..c"] {
            assert!(PendingSignIn::from_cookie(value).is_none(), "{value}");
        }
    }

    #[test]
    fn redirects_to_the_callback_under_the_public_url() {
        let google = GoogleSignIn::new(
            GOOGLE_ISSUER,
            "id".to_owned(),
            "secret".to_owned(),
            "http://localhost:8200/",
        )
        .unwrap();
        assert_eq!(
            google.redirect_url(),
            "http://localhost:8200/api/v1/auth/google/callback"
        );
    }
}
