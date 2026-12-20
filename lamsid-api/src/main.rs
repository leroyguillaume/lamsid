use std::{net::SocketAddr, time::Duration};

use anyhow::{Context, bail};
use clap::Parser;
use lamsid_api::{
    AppState,
    config::{Cli, Command, HealthcheckArgs, LogFormat, ServeArgs},
    google::{GOOGLE_ISSUER, GoogleSignIn},
    mail::Mailer,
    storage::{self, AudioStore},
};
use sqlx::postgres::PgPoolOptions;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    // `EnvFilter::new` silently drops a directive it cannot parse.
    let fmt = tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_new(&cli.log_filter)?)
        .with_writer(std::io::stderr);
    match cli.log_format {
        LogFormat::Text => fmt.init(),
        LogFormat::Json => fmt.json().init(),
    }

    match cli.command {
        Command::Serve(args) => serve(*args).await,
        Command::Healthcheck(args) => healthcheck(&args).await,
    }
}

async fn serve(args: ServeArgs) -> anyhow::Result<()> {
    tracing::debug!(
        max_connections = args.db_max_connections,
        "connecting to the database"
    );
    let pool = PgPoolOptions::new()
        .max_connections(args.db_max_connections)
        .connect(&args.database_url)
        .await
        .context("failed to connect to the database")?;
    lamsid_api::MIGRATOR
        .run(&pool)
        .await
        .context("failed to apply the database migrations")?;
    tracing::info!("database migrations applied");

    if let (Some(email), Some(password)) = (
        &args.super_admin.super_admin_email,
        &args.super_admin.super_admin_password,
    ) {
        lamsid_api::accounts::upsert_super_admin(&pool, email, password).await?;
    }

    storage::ensure_bucket(&args.storage).await?;
    let audio = AudioStore::s3(&args.storage)?;
    let mailer = Mailer::smtp(&args.mail).await?;

    let mut state = AppState::new(pool.clone(), audio, mailer);
    if let (Some(client_id), Some(client_secret), Some(public_url)) = (
        args.google.google_client_id,
        args.google.google_client_secret,
        &args.google.public_url,
    ) {
        let google = GoogleSignIn::new(GOOGLE_ISSUER, client_id, client_secret, public_url)?;
        tracing::info!(redirect_url = google.redirect_url(), "Google sign-in on");
        state = state.with_google(google);
    }
    let app = lamsid_api::app(state);
    let listener = TcpListener::bind(args.bind_addr)
        .await
        .with_context(|| format!("failed to bind {}", args.bind_addr))?;
    tracing::info!(addr = %args.bind_addr, "listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    pool.close().await;
    tracing::info!("server stopped");
    Ok(())
}

async fn shutdown_signal() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut interrupt = signal(SignalKind::interrupt()).expect("SIGINT handler");
    let mut terminate = signal(SignalKind::terminate()).expect("SIGTERM handler");
    tokio::select! {
        _ = interrupt.recv() => tracing::info!("received SIGINT, shutting down"),
        _ = terminate.recv() => tracing::info!("received SIGTERM, shutting down"),
    }
}

/// The runtime image has no shell and no HTTP client, so the container's
/// health check goes through the binary itself.
async fn healthcheck(args: &HealthcheckArgs) -> anyhow::Result<()> {
    let addr = SocketAddr::from(([127, 0, 0, 1], args.bind_addr.port()));
    let probe = async {
        let mut stream = TcpStream::connect(addr).await?;
        stream
            .write_all(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .await?;
        let mut response = Vec::new();
        stream.read_to_end(&mut response).await?;
        anyhow::Ok(response)
    };
    let response = tokio::time::timeout(Duration::from_secs(3), probe)
        .await
        .context("health probe timed out")??;
    let status_line = response.split(|&b| b == b'\r').next().unwrap_or_default();
    tracing::debug!(%addr, status = %String::from_utf8_lossy(status_line), "health probe answered");
    if !status_line.starts_with(b"HTTP/1.1 200") {
        bail!("unhealthy: {}", String::from_utf8_lossy(status_line));
    }
    Ok(())
}
