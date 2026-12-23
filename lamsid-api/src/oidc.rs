//! The `OpenID` Connect provider, as a relying party sees it: the
//! authorization code flow with PKCE, up to a validated ID token. The
//! provider's tokens never leave this module.

use std::{pin::Pin, sync::Arc, time::Duration};

use anyhow::Context;
use chrono::{DateTime, TimeDelta, Utc};
use openidconnect::{
    AsyncHttpClient, AuthType, AuthorizationCode, ClientId, ClientSecret, CsrfToken, HttpRequest,
    HttpResponse, IssuerUrl, Nonce, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl,
    RequestTokenError, Scope, TokenResponse,
    core::{
        CoreAuthenticationFlow, CoreClient, CoreClientAuthMethod, CoreErrorResponseType,
        CoreJwsSigningAlgorithm, CoreProviderMetadata,
    },
    http,
};

use crate::config::OidcArgs;

/// The size of a state and of a nonce, before their base64.
const SECRET_BYTES: u32 = 32;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// How far from now an ID token may have been issued: it was asked for just
/// before, so this only leaves room for clocks that disagree.
const MAX_ISSUE_TIME_GAP: TimeDelta = TimeDelta::minutes(5);

/// The signatures accepted on an ID token, whatever its header or the
/// provider's metadata say: asymmetric ones only.
const ID_TOKEN_ALGORITHMS: [CoreJwsSigningAlgorithm; 9] = [
    CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha256,
    CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha384,
    CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha512,
    CoreJwsSigningAlgorithm::RsaSsaPssSha256,
    CoreJwsSigningAlgorithm::RsaSsaPssSha384,
    CoreJwsSigningAlgorithm::RsaSsaPssSha512,
    CoreJwsSigningAlgorithm::EcdsaP256Sha256,
    CoreJwsSigningAlgorithm::EcdsaP384Sha384,
    CoreJwsSigningAlgorithm::EdDsa,
];

#[derive(Clone)]
pub struct OidcProvider {
    settings: Arc<Settings>,
    http: HttpClient,
}

struct Settings {
    name: String,
    issuer: IssuerUrl,
    client_id: ClientId,
    client_secret: ClientSecret,
    redirect_url: RedirectUrl,
}

/// A sign-in to send to the provider, and what checking its answer takes.
pub struct SignInRequest {
    pub authorization_url: String,
    pub state: String,
    pub nonce: String,
    pub code_verifier: String,
}

/// Who signed in, as a validated ID token says.
#[derive(Debug, PartialEq, Eq)]
pub struct Identity {
    pub issuer: String,
    pub subject: String,
    pub email: Option<String>,
    pub email_verified: bool,
}

#[derive(Debug)]
pub enum ExchangeError {
    /// The provider does not take the code: expired, used, or not its own.
    CodeRefused,
    /// The provider cannot be reached, or its answer cannot be trusted.
    Provider(anyhow::Error),
}

impl OidcProvider {
    /// The provider `args` names, if any.
    ///
    /// # Errors
    ///
    /// Fails when the issuer is not a URL, or the HTTP client cannot be built.
    pub fn from_args(args: &OidcArgs) -> anyhow::Result<Option<Self>> {
        let (
            Some(issuer),
            Some(client_id),
            Some(client_secret),
            Some(redirect_url),
            Some(provider_name),
        ) = (
            &args.oidc_issuer_url,
            &args.oidc_client_id,
            &args.oidc_client_secret,
            &args.oidc_redirect_url,
            &args.oidc_provider_name,
        )
        else {
            return Ok(None);
        };
        Ok(Some(Self {
            settings: Arc::new(Settings {
                name: provider_name.clone(),
                issuer: IssuerUrl::new(issuer.clone()).context("invalid OIDC_ISSUER_URL")?,
                client_id: ClientId::new(client_id.clone()),
                client_secret: ClientSecret::new(client_secret.clone()),
                redirect_url: RedirectUrl::from_url(redirect_url.clone()),
            }),
            http: HttpClient(
                reqwest::Client::builder()
                    .timeout(REQUEST_TIMEOUT)
                    // A redirect could send the client secret to another host.
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                    .context("failed to build the OIDC HTTP client")?,
            ),
        }))
    }

    #[must_use]
    pub fn name(&self) -> &str {
        &self.settings.name
    }

    /// Logs whether the provider answers. One that does not is no reason not
    /// to start: every sign-in tries again.
    pub async fn probe(&self) {
        let issuer = self.settings.issuer.as_str();
        match self.discover().await {
            Ok(_) => tracing::info!(issuer, "OIDC provider reachable"),
            Err(error) => {
                tracing::warn!(
                    issuer,
                    error = format!("{error:#}"),
                    "OIDC provider unreachable"
                );
            }
        }
    }

    /// Prepares a sign-in: where to send the browser, with a new state, nonce
    /// and PKCE verifier.
    ///
    /// # Errors
    ///
    /// Fails when the provider cannot be reached.
    pub async fn start(&self) -> anyhow::Result<SignInRequest> {
        let metadata = self.discover().await?;
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let client = CoreClient::from_provider_metadata(
            metadata,
            self.settings.client_id.clone(),
            Some(self.settings.client_secret.clone()),
        )
        .set_redirect_uri(self.settings.redirect_url.clone());
        let (authorization_url, state, nonce) = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                || CsrfToken::new_random_len(SECRET_BYTES),
                || Nonce::new_random_len(SECRET_BYTES),
            )
            .add_scope(Scope::new("email".to_owned()))
            .set_pkce_challenge(challenge)
            .url();
        Ok(SignInRequest {
            authorization_url: authorization_url.into(),
            state: state.into_secret(),
            nonce: nonce.secret().clone(),
            code_verifier: verifier.into_secret(),
        })
    }

    /// Exchanges the code the provider answered with for an ID token, and
    /// validates it: signature, issuer, audience, authorized party, expiry,
    /// issue time and nonce.
    ///
    /// # Errors
    ///
    /// See [`ExchangeError`].
    pub async fn exchange(
        &self,
        code: String,
        code_verifier: String,
        nonce: String,
    ) -> Result<Identity, ExchangeError> {
        let metadata = self.discover().await.map_err(ExchangeError::Provider)?;
        let auth_type = token_endpoint_auth(&metadata);
        let client = CoreClient::from_provider_metadata(
            metadata,
            self.settings.client_id.clone(),
            Some(self.settings.client_secret.clone()),
        )
        .set_redirect_uri(self.settings.redirect_url.clone())
        .set_auth_type(auth_type);
        let tokens = client
            .exchange_code(AuthorizationCode::new(code))
            .context("the OIDC provider has no token endpoint")
            .map_err(ExchangeError::Provider)?
            .set_pkce_verifier(PkceCodeVerifier::new(code_verifier))
            .request_async(&self.http)
            .await
            .map_err(|error| match error {
                RequestTokenError::ServerResponse(response)
                    if *response.error() == CoreErrorResponseType::InvalidGrant =>
                {
                    ExchangeError::CodeRefused
                }
                error => ExchangeError::Provider(
                    anyhow::Error::new(error).context("the OIDC code exchange failed"),
                ),
            })?;
        tracing::debug!("OIDC code exchanged");

        let verifier = client
            .id_token_verifier()
            .set_allowed_algs(ID_TOKEN_ALGORITHMS)
            .set_issue_time_verifier_fn(|issued_at| issued_recently(issued_at, Utc::now()));
        let claims = tokens
            .id_token()
            .context("the OIDC provider sent no ID token")
            .and_then(|token| {
                token
                    .claims(&verifier, &Nonce::new(nonce))
                    .context("invalid ID token")
            })
            .map_err(ExchangeError::Provider)?;
        // The library leaves the authorized party unchecked.
        if claims
            .authorized_party()
            .is_some_and(|party| *party != self.settings.client_id)
        {
            return Err(ExchangeError::Provider(anyhow::anyhow!(
                "invalid ID token: issued to another client"
            )));
        }
        Ok(Identity {
            issuer: claims.issuer().to_string(),
            subject: claims.subject().to_string(),
            email: claims.email().map(|email| email.to_string()),
            email_verified: claims.email_verified() == Some(true),
        })
    }

    /// Reads the provider's metadata and signing keys, anew each time: a
    /// sign-in is rare, and a cache would outlive a key rotation.
    async fn discover(&self) -> anyhow::Result<CoreProviderMetadata> {
        let metadata =
            CoreProviderMetadata::discover_async(self.settings.issuer.clone(), &self.http)
                .await
                .context("OIDC discovery failed")?;
        tracing::debug!(issuer = %self.settings.issuer.as_str(), "OIDC provider discovered");
        Ok(metadata)
    }
}

/// The library brings a client for another major version of `reqwest`.
#[derive(Clone)]
struct HttpClient(reqwest::Client);

impl<'c> AsyncHttpClient<'c> for HttpClient {
    type Error = openidconnect::HttpClientError<reqwest::Error>;
    // The trait names the future, and an `async` block has no name.
    type Future = Pin<Box<dyn Future<Output = Result<HttpResponse, Self::Error>> + Send + 'c>>;

    fn call(&'c self, request: HttpRequest) -> Self::Future {
        Box::pin(async move {
            let mut response = self
                .0
                .execute(request.try_into().map_err(Box::new)?)
                .await
                .map_err(Box::new)?;
            let mut answer = http::Response::builder().status(response.status());
            if let Some(headers) = answer.headers_mut() {
                *headers = std::mem::take(response.headers_mut());
            }
            Ok(answer.body(response.bytes().await.map_err(Box::new)?.to_vec())?)
        })
    }
}

/// HTTP Basic, the default of the specification, unless the provider only
/// takes the secret in the body.
fn token_endpoint_auth(metadata: &CoreProviderMetadata) -> AuthType {
    match metadata.token_endpoint_auth_methods_supported() {
        Some(methods)
            if methods.contains(&CoreClientAuthMethod::ClientSecretPost)
                && !methods.contains(&CoreClientAuthMethod::ClientSecretBasic) =>
        {
            AuthType::RequestBody
        }
        _ => AuthType::BasicAuth,
    }
}

fn issued_recently(issued_at: DateTime<Utc>, now: DateTime<Utc>) -> Result<(), String> {
    if (now - issued_at).abs() <= MAX_ISSUE_TIME_GAP {
        Ok(())
    } else {
        Err(format!("issued at {issued_at}, too far from {now}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(issuer: &str) -> OidcArgs {
        OidcArgs {
            oidc_issuer_url: Some(issuer.to_owned()),
            oidc_client_id: Some("lamsid".to_owned()),
            oidc_client_secret: Some("unused".to_owned()),
            oidc_redirect_url: Some("https://lamsid.test/oidc/callback".parse().unwrap()),
            oidc_provider_name: Some("Test".to_owned()),
        }
    }

    #[test]
    fn keeps_the_issuer_as_written() {
        for issuer in ["https://id.example.org", "https://id.example.org/"] {
            let provider = OidcProvider::from_args(&args(issuer)).unwrap().unwrap();

            assert_eq!(provider.settings.issuer.as_str(), issuer);
        }
    }

    #[test]
    fn refuses_an_issuer_that_is_not_a_url() {
        assert!(OidcProvider::from_args(&args("id.example.org")).is_err());
    }

    #[test]
    fn leaves_five_minutes_between_clocks() {
        let now = Utc::now();

        for (gap, accepted) in [
            (0, true),
            (299, true),
            (-299, true),
            (301, false),
            (-301, false),
        ] {
            let result = issued_recently(now - TimeDelta::seconds(gap), now);

            assert_eq!(result.is_ok(), accepted, "{gap} seconds");
        }
    }
}
