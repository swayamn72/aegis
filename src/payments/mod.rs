use razorpay::RazorpayProvider;
use std::{env, ffi::OsString, sync::OnceLock};

/// Run the same call on whichever provider is configured.
macro_rules! with_provider {
    ($backend:expr, $p:ident => $call:expr) => {
        match $backend {
            crate::payments::Backend::Fake($p) => $call,
            crate::payments::Backend::Test($p) => {
                let $p = &**$p;
                $call
            }
            crate::payments::Backend::Cashfree($p) => {
                let $p = &**$p;
                $call
            }
        }
    };
}

mod cashfree;
mod checkout;
mod events;
pub(crate) mod export;
pub(crate) mod recon;
pub(crate) mod records;
pub(crate) mod refunds;
pub(crate) mod rules;
pub(crate) use checkout::{capture, drain_voids, expire_requests, mode};
pub use checkout::{decorate, handle, payable, start_worker, webhook};
pub const NO_PAYOUT: (u16, &str) = (409, "Not taking paid bookings yet");
#[allow(dead_code)]
pub mod fake;
#[allow(dead_code)]
pub mod money;
#[allow(dead_code)]
pub mod provider;
pub mod razorpay;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Off,
    Fake,
    Test,
}

impl Mode {
    pub fn status(self) -> &'static str {
        match self {
            Self::Fake => "Payments fake",
            Self::Off => "Payments off",
            Self::Test if provider_name() == "cashfree" => "Payments test (Cashfree sandbox)",
            Self::Test => "Payments test (rzp_test_…)",
        }
    }
}

enum Backend {
    Fake(fake::FakeProvider),
    Test(Box<RazorpayProvider>),
    Cashfree(Box<cashfree::CashfreeProvider>),
}

struct Config {
    backend: Backend,
    expiry: i64,
}

impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Payments([redacted])")
    }
}

static PROVIDER: OnceLock<Option<Config>> = OnceLock::new();

fn configure(get: impl Fn(&str) -> Option<OsString>) -> Result<Option<Config>, &'static str> {
    let expiry = || match get("AEGIS_CAPTURE_EXPIRY_MINUTES") {
        None => Ok(4320),
        Some(v) => v
            .to_str()
            .and_then(|s| s.parse::<i64>().ok())
            .filter(|n| (1..=4320).contains(n))
            .ok_or("AEGIS_CAPTURE_EXPIRY_MINUTES must be between 1 and 4320."),
    };
    match get("AEGIS_PAYMENTS").unwrap_or_default().to_str() {
        Some("" | "off") => Ok(None),
        Some("live") => Err("Live payments are not enabled in this version."),
        Some("fake") => {
            if get("AEGIS_LOCAL_HTTP").as_deref() != Some(std::ffi::OsStr::new("1")) {
                return Err("Fake payments require AEGIS_LOCAL_HTTP=1.");
            }
            Ok(Some(Config {
                backend: Backend::Fake(fake::FakeProvider::default()),
                expiry: expiry()?,
            }))
        }
        Some("test") => {
            let required = |name: &'static str| {
                get(name)
                    .and_then(|v| v.into_string().ok())
                    .filter(|v| !v.trim().is_empty())
                    .ok_or(name)
            };
            match get("AEGIS_PAYMENT_PROVIDER").unwrap_or_default().to_str() {
                Some("" | "razorpay") => {}
                Some("cashfree") => {
                    let id = required("AEGIS_CASHFREE_APP_ID")
                        .map_err(|_| "AEGIS_CASHFREE_APP_ID is required in test mode.")?;
                    let secret = required("AEGIS_CASHFREE_SECRET")
                        .map_err(|_| "AEGIS_CASHFREE_SECRET is required in test mode.")?;
                    if !id.starts_with("TEST") || !secret.starts_with("cfsk_ma_test_") {
                        return Err("Use Cashfree test keys. Live keys are not enabled.");
                    }
                    let local =
                        get("AEGIS_LOCAL_HTTP").as_deref() == Some(std::ffi::OsStr::new("1"));
                    let site = required("AEGIS_PUBLIC_URL")
                        .ok()
                        .filter(|v| crate::google::origin_ok(v, local))
                        .ok_or("AEGIS_PUBLIC_URL must be the site's https origin.")?;
                    let provider = cashfree::CashfreeProvider::new(&id, &secret, site)
                        .ok_or("The Cashfree keys are not valid.")?;
                    return Ok(Some(Config {
                        backend: Backend::Cashfree(Box::new(provider)),
                        expiry: expiry()?,
                    }));
                }
                _ => return Err("AEGIS_PAYMENT_PROVIDER must be razorpay or cashfree."),
            }
            let id = required("AEGIS_RAZORPAY_KEY_ID")
                .map_err(|_| "AEGIS_RAZORPAY_KEY_ID is required in test mode.")?;
            if !id.starts_with("rzp_test_") {
                return Err("AEGIS_RAZORPAY_KEY_ID must start with rzp_test_.");
            }
            let key = required("AEGIS_RAZORPAY_KEY_SECRET")
                .map_err(|_| "AEGIS_RAZORPAY_KEY_SECRET is required in test mode.")?;
            let webhook = required("AEGIS_RAZORPAY_WEBHOOK_SECRET")
                .map_err(|_| "AEGIS_RAZORPAY_WEBHOOK_SECRET is required in test mode.")?;
            let mut provider = RazorpayProvider::new(id, key.as_bytes(), webhook.as_bytes());
            let expiry = expiry()?;
            provider.expiry = expiry;
            Ok(Some(Config {
                backend: Backend::Test(Box::new(provider)),
                expiry,
            }))
        }
        _ => Err("AEGIS_PAYMENTS must be off, fake, test or live."),
    }
}

pub fn init() -> Result<(), &'static str> {
    records::init()?;
    PROVIDER
        .set(configure(|name| env::var_os(name))?)
        .map_err(|_| "Payments already initialized.")
}

pub fn payments_mode() -> Mode {
    match PROVIDER.get().and_then(Option::as_ref).map(|c| &c.backend) {
        None => Mode::Off,
        Some(Backend::Fake(_)) => Mode::Fake,
        Some(Backend::Test(_) | Backend::Cashfree(_)) => Mode::Test,
    }
}

/// The name in the ledger. The simulator stands in for Razorpay.
pub fn provider_name() -> &'static str {
    match PROVIDER.get().and_then(Option::as_ref).map(|c| &c.backend) {
        Some(Backend::Cashfree(_)) => "cashfree",
        _ => "razorpay",
    }
}

// Operator commands touch the ledger but never call a provider, so they choose
// the environment without credentials and leave the server's provider unset.
pub(crate) fn operator_env() -> Result<&'static str, &'static str> {
    ledger_env(env::var_os("AEGIS_PAYMENTS"))
}

fn ledger_env(value: Option<OsString>) -> Result<&'static str, &'static str> {
    match value.unwrap_or_default().to_str() {
        Some("" | "off") => Ok("off"),
        Some("fake") => Ok("fake"),
        Some("test") => Ok("test"),
        _ => Err("AEGIS_PAYMENTS must be off, fake or test for this command."),
    }
}

pub(crate) async fn verify_hold(id: &str, source: &str, destination: &str, amount: i64) -> bool {
    match PROVIDER
        .get()
        .and_then(Option::as_ref)
        .map(|config| &config.backend)
    {
        Some(Backend::Test(provider)) => provider
            .confirm_hold(id, source, destination, amount)
            .await
            .is_ok(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fake_is_local_and_keyless() {
        for local in [None, Some("0"), Some("1")] {
            let result = configure(|name| match name {
                "AEGIS_PAYMENTS" => Some("fake".into()),
                "AEGIS_LOCAL_HTTP" => local.map(OsString::from),
                "AEGIS_CAPTURE_EXPIRY_MINUTES" => None,
                _ => panic!("unexpected key lookup"),
            });
            assert_eq!(result.is_ok(), local == Some("1"));
        }
    }

    #[test]
    fn fail_closed_before_reading_keys() {
        for mode in [None, Some(""), Some("off"), Some("live"), Some("other")] {
            let result = configure(|name| {
                assert_eq!(name, "AEGIS_PAYMENTS");
                mode.map(OsString::from)
            });
            match mode {
                Some("live") => assert_eq!(
                    result.unwrap_err(),
                    "Live payments are not enabled in this version."
                ),
                Some("other") => assert!(result.unwrap_err().contains("AEGIS_PAYMENTS")),
                _ => assert!(result.unwrap().is_none()),
            }
        }
    }

    #[test]
    fn test_config_requires_all_values_and_redacts_them() {
        let vars = [
            ("AEGIS_PAYMENTS", "test"),
            ("AEGIS_RAZORPAY_KEY_ID", "rzp_test_fixture"),
            ("AEGIS_RAZORPAY_KEY_SECRET", "key-fixture"),
            ("AEGIS_RAZORPAY_WEBHOOK_SECRET", "hook-fixture"),
        ];
        let load = |replace: &str, value: Option<&str>| {
            configure(|name| {
                if name == replace {
                    value.map(OsString::from)
                } else {
                    vars.iter()
                        .find(|(k, _)| *k == name)
                        .map(|(_, v)| OsString::from(v))
                }
            })
        };
        for (name, _) in &vars[1..] {
            for missing in [None, Some(""), Some(" ")] {
                assert!(load(name, missing).unwrap_err().contains(name));
            }
        }
        let error = load(vars[1].0, Some("wrong-fixture")).unwrap_err();
        assert!(error.contains(vars[1].0) && !error.contains("fixture"));
        let provider = load("", None).unwrap().unwrap();
        assert!(!format!("{provider:?}").contains("fixture"));
        assert_eq!(Mode::Test.status(), "Payments test (rzp_test_…)");
        assert_eq!(Mode::Off.status(), "Payments off");
    }
}
