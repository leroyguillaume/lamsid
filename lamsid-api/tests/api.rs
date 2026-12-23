//! Integration tests of the HTTP API, each against a fresh database.

#[path = "api/support.rs"]
mod support;

#[path = "api/accounts.rs"]
mod accounts;
#[path = "api/audio.rs"]
mod audio;
#[path = "api/authoring.rs"]
mod authoring;
#[path = "api/contract.rs"]
mod contract;
#[path = "api/cookies.rs"]
mod cookies;
#[path = "api/email_verification.rs"]
mod email_verification;
#[path = "api/learning.rs"]
mod learning;
#[path = "api/oidc.rs"]
mod oidc;
#[path = "api/oidc_provider.rs"]
mod oidc_provider;
