use std::net::SocketAddr;

use clap::{Args, Parser, Subcommand, ValueEnum, builder::NonEmptyStringValueParser};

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

    #[command(flatten)]
    pub storage: StorageArgs,

    #[command(flatten)]
    pub super_admin: SuperAdminArgs,

    #[command(flatten)]
    pub mail: MailArgs,

    #[command(flatten)]
    pub google: GoogleArgs,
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

/// Signing in with Google, offered when the OAuth client is set.
#[derive(Args)]
pub struct GoogleArgs {
    /// Client id of the Google OAuth client; without it, the sign-in page
    /// offers no Google button
    #[arg(
        long,
        env = "LAMSID_GOOGLE_CLIENT_ID",
        value_parser = NonEmptyStringValueParser::new(),
        requires_all = ["google_client_secret", "public_url"]
    )]
    pub google_client_id: Option<String>,

    /// Client secret of the Google OAuth client
    #[arg(
        long,
        env = "LAMSID_GOOGLE_CLIENT_SECRET",
        hide_env_values = true,
        value_parser = NonEmptyStringValueParser::new(),
        requires = "google_client_id"
    )]
    pub google_client_secret: Option<String>,

    /// URL the browser opens the web app at (e.g. `http://localhost:8200`);
    /// Google sends the browser back to `<URL>/api/v1/auth/google/callback`
    #[arg(long, env = "LAMSID_PUBLIC_URL")]
    pub public_url: Option<String>,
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
