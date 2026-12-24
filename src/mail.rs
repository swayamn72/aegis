//! Password reset emails. Aegis never stores an address, so a code goes only to the one just typed.

use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor, message::Mailbox};
use std::{sync::OnceLock, time::Duration};

struct Mail {
    from: Mailbox,
    smtp: AsyncSmtpTransport<Tokio1Executor>,
}
static MAIL: OnceLock<Mail> = OnceLock::new();

/// AEGIS_SMTP_FILE holds one line such as smtps://user:password@smtp.example.com
pub fn init() -> Result<(), String> {
    let Ok(path) = std::env::var("AEGIS_SMTP_FILE") else {
        return Ok(());
    };
    let url = std::fs::read_to_string(path).map_err(|_| "AEGIS_SMTP_FILE could not be read.")?;
    let local = std::env::var("AEGIS_LOCAL_HTTP").as_deref() == Ok("1");
    let url = url.trim();
    // Codes must never cross the network unencrypted.
    if !(url.starts_with("smtps://")
        || (url.starts_with("smtp://") && url.ends_with("tls=required"))
        || (local && url.starts_with("smtp://127.0.0.1:")))
    {
        return Err("AEGIS_SMTP_FILE needs smtps://, or smtp:// ending in ?tls=required.".into());
    }
    let from = std::env::var("AEGIS_MAIL_FROM")
        .ok()
        .and_then(|v| v.parse().ok())
        .ok_or("AEGIS_MAIL_FROM must be an address such as Aegis <hello@example.com>.")?;
    let smtp = AsyncSmtpTransport::<Tokio1Executor>::from_url(url)
        .map_err(|_| "AEGIS_SMTP_FILE is not a valid mail server address.")?
        .timeout(Some(Duration::from_secs(20)))
        .build();
    MAIL.set(Mail { from, smtp })
        .map_err(|_| "Already initialized".into())
}

pub fn ready() -> bool {
    MAIL.get().is_some()
}

pub async fn send_code(to: &str, username: &str, code: &str) -> Result<(), ()> {
    let mail = MAIL.get().ok_or(())?;
    let message = Message::builder()
        .from(mail.from.clone())
        .to(to.parse().map_err(|_| ())?)
        .subject("Your Aegis reset code")
        .body(format!(
            "Hi {username},\n\nYour code to reset your Aegis password is:\n\n{code}\n\n\
             It works once and expires in 15 minutes. Nobody from Aegis will ever ask you for it.\n\n\
             If you didn't ask for this, you can ignore this email. Your password hasn't changed.\n"
        ))
        .map_err(|_| ())?;
    // Never log the address or the code.
    mail.smtp.send(message).await.map(|_| ()).map_err(|_| {
        eprintln!("A reset email could not be sent.");
    })
}
