//! The emails the API sends, through an SMTP server, or into memory for the
//! tests.

pub mod fr;

use std::str::FromStr;

use anyhow::Context;
use lettre::{
    Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    address::Envelope,
    message::{Mailbox, header::ContentType},
    transport::stub::AsyncStubTransport,
};

use crate::config::MailArgs;

#[derive(Clone)]
pub struct Mailer {
    from: Mailbox,
    transport: Transport,
}

#[derive(Clone)]
enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    Memory(AsyncStubTransport),
}

impl Mailer {
    /// The SMTP server `args` names. An unreachable server is logged, not
    /// fatal: sending retries it.
    ///
    /// # Errors
    ///
    /// Fails when the URL or the sender does not parse.
    pub async fn smtp(args: &MailArgs) -> anyhow::Result<Self> {
        let from = Mailbox::from_str(&args.mail_from).context("invalid MAIL_FROM")?;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::from_url(&args.smtp_url)
            .context("invalid SMTP_URL")?
            .build();
        match transport.test_connection().await {
            Ok(true) => tracing::info!("SMTP server reachable"),
            Ok(false) => tracing::warn!("SMTP server refused the test connection"),
            Err(error) => tracing::warn!(%error, "SMTP server unreachable"),
        }
        Ok(Self {
            from,
            transport: Transport::Smtp(transport),
        })
    }

    /// A mailer that keeps what it sends in memory, for tests.
    ///
    /// # Panics
    ///
    /// Never: its sender is a constant, valid address.
    #[must_use]
    pub fn in_memory() -> Self {
        Self {
            from: Mailbox::new(
                None,
                Address::new("no-reply", "lamsid.test").expect("valid"),
            ),
            transport: Transport::Memory(AsyncStubTransport::new_ok()),
        }
    }

    /// Sends `code` to `to`, to verify that address.
    ///
    /// # Errors
    ///
    /// Fails when `to` is not an address SMTP accepts, or the server refuses
    /// the message.
    pub async fn send_verification_code(
        &self,
        to: &str,
        code: &str,
        valid_minutes: i64,
    ) -> anyhow::Result<()> {
        let message = Message::builder()
            .from(self.from.clone())
            .to(Mailbox::new(None, Address::from_str(to)?))
            .subject(fr::verification_subject(code))
            .header(ContentType::TEXT_PLAIN)
            .body(fr::verification_body(code, valid_minutes))?;
        match &self.transport {
            Transport::Smtp(transport) => drop(transport.send(message).await?),
            Transport::Memory(transport) => transport.send(message).await?,
        }
        tracing::debug!("verification code sent");
        Ok(())
    }

    /// A mailer whose server refuses every email, for tests.
    #[must_use]
    pub fn refusing() -> Self {
        Self {
            transport: Transport::Memory(AsyncStubTransport::new_error()),
            ..Self::in_memory()
        }
    }

    /// What the in-memory mailer sent, oldest first: each envelope and raw
    /// message. Nothing for an SMTP server.
    pub async fn sent(&self) -> Vec<(Envelope, String)> {
        match &self.transport {
            Transport::Smtp(_) => Vec::new(),
            Transport::Memory(transport) => transport.messages().await,
        }
    }
}

/// Whether SMTP accepts `email` as a recipient.
#[must_use]
pub fn is_deliverable(email: &str) -> bool {
    Address::from_str(email.trim()).is_ok()
}
