use razorpay::RazorpayProvider;
use std::{env, ffi::OsString, sync::OnceLock};

// Checkout will consume these interfaces in round 2.
#[allow(dead_code)]
pub mod fake;
#[allow(dead_code)]
pub mod money;
#[allow(dead_code)]
pub mod provider;
#[allow(dead_code)]
pub mod razorpay;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Off,
    Test,
}

impl Mode {
    pub fn status(self) -> &'static str {
        match self {
            Self::Off => "Payments off",
            Self::Test => "Payments test (rzp_test_…)",
        }
    }
}

static PROVIDER: OnceLock<Option<RazorpayProvider>> = OnceLock::new();

fn configure(
    get: impl Fn(&str) -> Option<OsString>,
) -> Result<Option<RazorpayProvider>, &'static str> {
    match get("AEGIS_PAYMENTS").unwrap_or_default().to_str() {
        Some("" | "off") => Ok(None),
        Some("live") => Err("Live payments are not enabled in this version."),
        Some("test") => {
            let required = |name: &'static str| {
                get(name)
                    .and_then(|v| v.into_string().ok())
                    .filter(|v| !v.trim().is_empty())
                    .ok_or(name)
            };
            let id = required("AEGIS_RAZORPAY_KEY_ID")
                .map_err(|_| "AEGIS_RAZORPAY_KEY_ID is required in test mode.")?;
            if !id.starts_with("rzp_test_") {
                return Err("AEGIS_RAZORPAY_KEY_ID must start with rzp_test_.");
            }
            let key = required("AEGIS_RAZORPAY_KEY_SECRET")
                .map_err(|_| "AEGIS_RAZORPAY_KEY_SECRET is required in test mode.")?;
            let webhook = required("AEGIS_RAZORPAY_WEBHOOK_SECRET")
                .map_err(|_| "AEGIS_RAZORPAY_WEBHOOK_SECRET is required in test mode.")?;
            Ok(Some(RazorpayProvider::new(
                id,
                key.as_bytes(),
                webhook.as_bytes(),
            )))
        }
        _ => Err("AEGIS_PAYMENTS must be off, test or live."),
    }
}

pub fn init() -> Result<(), &'static str> {
    PROVIDER
        .set(configure(|name| env::var_os(name))?)
        .map_err(|_| "Payments already initialized.")
}

pub fn payments_mode() -> Mode {
    match PROVIDER.get().expect("payments initialized at startup") {
        None => Mode::Off,
        Some(_) => Mode::Test,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
