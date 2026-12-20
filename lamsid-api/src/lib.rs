//! Library half of the `lamsid-api` binary: the router and its state live
//! here so that the integration tests can drive them without a socket.

pub mod accounts;
pub mod api;
pub mod config;
pub mod google;
pub mod mail;
pub mod storage;

pub use api::{AppState, app};

/// The schema migrations, embedded at compile time.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!();
