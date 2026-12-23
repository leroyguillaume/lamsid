use std::net::SocketAddr;

use clap::{Args, Parser, Subcommand, ValueEnum};
use url::Url;

#[derive(Parser)]
#[command(version, about = "Lamsid HTTP API")]
pub struct Cli {
    #[command(subcommand)]
    pub command: Command,

    /// `tracing` filter directive (e.g. `info`, `lamsid_api=debug,sqlx=warn`)
    ///
    /// Syntax: <https://docs.rs/tracing-subscriber/latest/tracing_subscriber/filter/struct.EnvFilter.html#directives>
    #[arg(long, env = "LOG_FILTER", default_value = "info", global = true)]
    pub log_filter: String,

    /// Log output format
    #[arg(long, env = "LOG_FORMAT", value_enum, default_value_t = LogFormat::Text, global = true)]
    pub log_format: LogFormat,
}

#[derive(Clone, Copy, ValueEnum)]
pub enum LogFormat {
    Text,
    Json,
}

#[derive(Subcommand)]
pub enum Command {
    /// Apply the database migrations and serve the HTTP API
    Serve(Box<ServeArgs>),
    /// Probe the health endpoint of a server running on this host; exits
    /// non-zero when it does not answer 200
    Healthcheck(HealthcheckArgs),
}

#[derive(Args)]
pub struct ServeArgs {
    /// Address the HTTP server listens on
    #[arg(long, env = "BIND_ADDR", default_value_t = default_bind_addr())]
    pub bind_addr: SocketAddr,

    /// PostgreSQL connection string
    #[arg(long, env = "DATABASE_URL", hide_env_values = true)]
    pub database_url: String,

    /// Maximum number of connections in the database pool
    #[arg(long, env = "DB_MAX_CONNECTIONS", default_value_t = 10)]
    pub db_max_connections: u32,

    /// Set the cookies without `Secure`, for a server browsers reach over
    /// plain HTTP, such as a local stack; never where HTTPS is served
    #[arg(long, env = "INSECURE_COOKIES")]
    pub insecure_cookies: bool,

    #[command(flatten)]
    pub storage: StorageArgs,

    #[command(flatten)]
    pub super_admin: SuperAdminArgs,

    #[command(flatten)]
    pub mail: MailArgs,

    #[command(flatten)]
    pub oidc: OidcArgs,
}

/// The `OpenID` Connect provider users can sign in with, beside their
/// password. All five go together; without them, there is none.
#[derive(Args)]
pub struct OidcArgs {
    /// Issuer of the `OpenID` Connect provider, exactly as its discovery
    /// document names it; browsers and the API reach it at this one URL
    #[arg(
        long,
        env = "OIDC_ISSUER_URL",
        requires_all = [
            "oidc_client_id",
            "oidc_client_secret",
            "oidc_redirect_url",
            "oidc_provider_name",
        ]
    )]
    pub oidc_issuer_url: Option<String>,

    /// Client id registered at the provider
    #[arg(long, env = "OIDC_CLIENT_ID", requires = "oidc_issuer_url")]
    pub oidc_client_id: Option<String>,

    /// Client secret registered at the provider
    #[arg(
        long,
        env = "OIDC_CLIENT_SECRET",
        hide_env_values = true,
        requires = "oidc_issuer_url"
    )]
    pub oidc_client_secret: Option<String>,

    /// `/oidc/callback` on the web app's origin, such as
    /// `https://lamsid.example.org/oidc/callback`, registered at the provider
    /// as a redirect URI
    #[arg(long, env = "OIDC_REDIRECT_URL", requires = "oidc_issuer_url")]
    pub oidc_redirect_url: Option<Url>,

    /// Name of the provider on the sign-in button
    #[arg(long, env = "OIDC_PROVIDER_NAME", requires = "oidc_issuer_url")]
    pub oidc_provider_name: Option<String>,
}

/// The SMTP server that sends the email verification codes.
#[derive(Args)]
pub struct MailArgs {
    /// SMTP server: `smtps://user:password@host:465` for TLS from the first
    /// byte, `smtp://user:password@host:587?tls=required` for STARTTLS,
    /// `smtp://host:1025` in plain text, for a local server only
    #[arg(long, env = "SMTP_URL", hide_env_values = true)]
    pub smtp_url: String,

    /// Sender of the emails, such as `Lamsid <no-reply@example.org>`
    #[arg(long, env = "MAIL_FROM")]
    pub mail_from: String,
}

/// Where the audio files are stored: an S3 bucket, created on start-up if
/// it does not exist.
#[derive(Args)]
pub struct StorageArgs {
    /// Bucket holding the audio files
    #[arg(long, env = "S3_BUCKET", default_value = "lamsid-audio")]
    pub s3_bucket: String,

    /// Region of the bucket
    #[arg(long, env = "AWS_REGION", default_value = "us-east-1")]
    pub aws_region: String,

    /// S3 endpoint, for a store other than AWS (e.g. `http://seaweedfs:8333`);
    /// an `http://` URL allows plain HTTP
    #[arg(long, env = "AWS_ENDPOINT_URL")]
    pub aws_endpoint_url: Option<String>,

    /// Access key id; without it, requests are sent unsigned
    #[arg(long, env = "AWS_ACCESS_KEY_ID", requires = "aws_secret_access_key")]
    pub aws_access_key_id: Option<String>,

    /// Secret access key
    #[arg(
        long,
        env = "AWS_SECRET_ACCESS_KEY",
        hide_env_values = true,
        requires = "aws_access_key_id"
    )]
    pub aws_secret_access_key: Option<String>,
}

/// The `super_admin` account, created or updated on start-up. Another user
/// who held the role becomes an `admin`.
#[derive(Args)]
pub struct SuperAdminArgs {
    /// Email of the `super_admin`; without it, the accounts are left as they are
    #[arg(
        long,
        env = "LAMSID_SUPER_ADMIN_EMAIL",
        requires = "super_admin_password"
    )]
    pub super_admin_email: Option<String>,

    /// Password of the `super_admin`, at least 8 characters
    #[arg(
        long,
        env = "LAMSID_SUPER_ADMIN_PASSWORD",
        hide_env_values = true,
        requires = "super_admin_email"
    )]
    pub super_admin_password: Option<String>,
}

#[derive(Args)]
pub struct HealthcheckArgs {
    /// Address the server listens on; the probe connects to its port on
    /// 127.0.0.1
    #[arg(long, env = "BIND_ADDR", default_value_t = default_bind_addr())]
    pub bind_addr: SocketAddr,
}

fn default_bind_addr() -> SocketAddr {
    SocketAddr::from(([0, 0, 0, 0], 3000))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PARTIAL: [&str; 4] = [
        "lamsid-api",
        "serve",
        "--oidc-issuer-url=https://id.example.org",
        "--oidc-client-id=lamsid",
    ];

    #[test]
    fn refuses_a_partial_oidc_configuration() {
        let error = Cli::try_parse_from(PARTIAL).err().unwrap();

        assert_eq!(
            error.kind(),
            clap::error::ErrorKind::MissingRequiredArgument
        );
        assert!(error.to_string().contains("--oidc-client-secret"));
    }
}
