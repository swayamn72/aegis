//! Cashfree collects as soon as a payment succeeds: there is no separate capture to ask for and no
//! hold to let expire. So `capture` only confirms the money arrived, and `void` returns it in full.
use super::provider::*;
use super::razorpay::valid_id;
use reqwest::{Client, Method, StatusCode, header::HeaderValue};
use ring::hmac;
use serde_json::{Value, json};
use std::{fmt, time::Duration};

pub struct CashfreeProvider {
    client: Client,
    id: HeaderValue,
    secret: HeaderValue,
    webhook: hmac::Key,
    site: String,
    #[cfg(test)]
    base: String,
}

impl fmt::Debug for CashfreeProvider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("CashfreeProvider([redacted])")
    }
}

/// Indian mobile numbers only. Cashfree needs one for every order. Aegis passes it on and never stores it.
pub fn phone(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| {
        s.len() == 10
            && matches!(s.as_bytes()[0], b'6'..=b'9')
            && s.bytes().all(|b| b.is_ascii_digit())
    })
}

// Cashfree finds a payment through its order, so our payment reference holds both.
fn parts(reference: &str) -> ProviderResult<(&str, &str)> {
    reference
        .split_once('-')
        .filter(|(order, payment)| valid_id(order) && valid_id(payment))
        .ok_or(ProviderError::Rejected)
}

// Amounts are rupees with up to two decimals.
fn paise(v: &Value) -> Option<i64> {
    let n = v.as_f64()? * 100.0;
    let whole = n.round();
    ((0.0..1e12).contains(&n) && (n - whole).abs() < 1e-3).then_some(whole as i64)
}
fn rupees(paise: i64) -> Value {
    if paise % 100 == 0 {
        json!(paise / 100)
    } else {
        json!(paise as f64 / 100.0)
    }
}
/// Unix seconds as an ISO date and time in UTC.
fn utc(at: i64) -> String {
    let (days, s) = (at.div_euclid(86400), at.rem_euclid(86400));
    // Count years from 1 March 0000, so a leap day falls at the end.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{:02}T{:02}:{:02}:{:02}Z",
        doy - (153 * mp + 2) / 5 + 1,
        s / 3600,
        s / 60 % 60,
        s % 60
    )
}
fn plain(id: &str) -> String {
    id.replace('-', "")
}

impl CashfreeProvider {
    pub(super) fn new(id: &str, secret: &str, site: String) -> Option<Self> {
        let hidden = |s: &str| {
            let mut v = HeaderValue::from_str(s).ok()?;
            v.set_sensitive(true);
            Some(v)
        };
        Some(Self {
            client: Client::builder()
                .timeout(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::none())
                .no_proxy()
                .build()
                .ok()?,
            id: hidden(id)?,
            secret: hidden(secret)?,
            webhook: hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes()),
            site,
            #[cfg(test)]
            base: String::new(),
        })
    }

    async fn send(&self, method: Method, path: &str, body: Value) -> ProviderResult<Value> {
        #[cfg(not(test))]
        let base = "https://sandbox.cashfree.com/pg";
        #[cfg(test)]
        let base = &self.base;
        let mut req = self
            .client
            .request(method, format!("{base}/{path}"))
            .header("x-client-id", self.id.clone())
            .header("x-client-secret", self.secret.clone())
            .header("x-api-version", "2025-01-01");
        if !body.is_null() {
            req = req.json(&body);
        }
        let mut res = req.send().await.map_err(|_| ProviderError::Unavailable)?;
        let status = res.status();
        if status == StatusCode::NOT_FOUND {
            return Err(ProviderError::NotFound);
        }
        if status.is_server_error() || matches!(status.as_u16(), 408 | 429) {
            return Err(ProviderError::Unavailable);
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| ProviderError::Unavailable)? {
            if bytes.len() + chunk.len() > 256 * 1024 {
                return Err(ProviderError::InvalidResponse);
            }
            bytes.extend_from_slice(&chunk);
        }
        let data: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        if !status.is_success() {
            // The code names the problem without repeating what we sent.
            let code: String = data["code"]
                .as_str()
                .unwrap_or("unknown")
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                .take(60)
                .collect();
            eprintln!("Cashfree refused a request ({}: {code})", status.as_u16());
            return Err(ProviderError::Rejected);
        }
        Ok(data)
    }

    /// Create the order and the session that opens its payment page.
    pub(super) async fn open_order(
        &self,
        r: CreateOrder,
        player: &str,
        phone: &str,
    ) -> ProviderResult<(Order, String)> {
        let id = format!("aegis_{}", plain(&r.receipt));
        let mut meta = json!({"return_url":format!("{}/pay.html?done=1",self.site)});
        if self.site.starts_with("https://") {
            meta["notify_url"] = json!(format!("{}/webhooks/cashfree", self.site));
        }
        // The shortest life Cashfree allows, with a minute to spare, so a late payment is rare.
        let expiry = utc(super::checkout::now() + 16 * 60);
        let body = json!({"order_id":id,"order_amount":rupees(r.amount),"order_currency":"INR",
            "order_expiry_time":expiry,
            "customer_details":{"customer_id":plain(player),"customer_phone":phone},"order_meta":meta});
        let data = self.send(Method::POST, "orders", body).await?;
        let session = data["payment_session_id"]
            .as_str()
            .filter(|s| valid_session(s));
        match session {
            Some(session)
                if data["order_id"] == id
                    && data["order_currency"] == "INR"
                    && paise(&data["order_amount"]) == Some(r.amount) =>
            {
                Ok((Order { order_id: id }, session.to_owned()))
            }
            _ => Err(ProviderError::InvalidResponse),
        }
    }

    /// The order's successful payment, if it has one. This is the only thing that proves someone paid.
    pub(super) async fn paid(&self, order: &str) -> ProviderResult<Option<String>> {
        if !valid_id(order) {
            return Err(ProviderError::Rejected);
        }
        let data = self
            .send(
                Method::GET,
                &format!("orders/{order}/payments"),
                Value::Null,
            )
            .await?;
        let rows = data.as_array().ok_or(ProviderError::InvalidResponse)?;
        let Some(row) = rows.iter().find(|p| p["payment_status"] == "SUCCESS") else {
            return Ok(None);
        };
        let id = match &row["cf_payment_id"] {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            _ => return Err(ProviderError::InvalidResponse),
        };
        if row["order_id"] != order || !valid_id(&id) || id.contains('-') {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Some(format!("{order}-{id}")))
    }

    async fn amount(&self, reference: &str) -> ProviderResult<i64> {
        let (order, payment) = parts(reference)?;
        let data = self
            .send(
                Method::GET,
                &format!("orders/{order}/payments/{payment}"),
                Value::Null,
            )
            .await?;
        if data["payment_status"] != "SUCCESS"
            || data["payment_currency"] != "INR"
            || data["order_id"] != order
        {
            return Err(ProviderError::InvalidResponse);
        }
        paise(&data["payment_amount"]).ok_or(ProviderError::InvalidResponse)
    }

    async fn give_back(&self, order: &str, id: &str, amount: i64) -> ProviderResult<Refunded> {
        let path = format!("orders/{order}/refunds");
        let body = json!({"refund_id":id,"refund_amount":rupees(amount),"refund_speed":"STANDARD"});
        // Asking again with the same id is refused, so read the first answer back instead.
        let data = match self.send(Method::POST, &path, body).await {
            Err(ProviderError::Rejected) => {
                self.send(Method::GET, &format!("{path}/{id}"), Value::Null)
                    .await?
            }
            other => other?,
        };
        if data["refund_id"] != id
            || data["order_id"] != order
            || paise(&data["refund_amount"]) != Some(amount)
        {
            return Err(ProviderError::InvalidResponse);
        }
        match data["refund_status"].as_str() {
            Some(s @ ("SUCCESS" | "PENDING" | "ONHOLD")) => Ok(Refunded {
                processed: s == "SUCCESS",
                refund_id: id.to_owned(),
            }),
            _ => Err(ProviderError::Rejected),
        }
    }

    /// Signed over the exact bytes received, with the time in front.
    pub(super) fn verify_webhook(
        &self,
        body: &[u8],
        stamp: &str,
        signature: &str,
    ) -> ProviderResult<()> {
        let tag = crate::faces::decode(signature)
            .filter(|t| t.len() == 32)
            .ok_or(ProviderError::InvalidSignature)?;
        if stamp.is_empty() || stamp.len() > 20 || !stamp.bytes().all(|b| b.is_ascii_digit()) {
            return Err(ProviderError::InvalidSignature);
        }
        hmac::verify(&self.webhook, &[stamp.as_bytes(), body].concat(), &tag)
            .map_err(|_| ProviderError::InvalidSignature)
    }
}

fn valid_session(s: &str) -> bool {
    (10..=400).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-=".contains(&b))
}

impl PaymentProvider for CashfreeProvider {
    async fn settlements(&self, _: SettlementDay) -> ProviderResult<Vec<Settlement>> {
        Err(ProviderError::NotImplemented)
    }
    async fn create_order(&self, _: CreateOrder) -> ProviderResult<Order> {
        // An order also needs the player's number. See open_order.
        Err(ProviderError::NotImplemented)
    }
    async fn capture(&self, r: Capture) -> ProviderResult<Payment> {
        if self.amount(&r.payment_id).await? != r.amount {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Payment {
            payment_id: r.payment_id,
        })
    }
    async fn void(&self, r: Void) -> ProviderResult<Voided> {
        let amount = self.amount(&r.payment_id).await?;
        let (order, _) = parts(&r.payment_id)?;
        let id = format!("void_{}", order.trim_start_matches("aegis_"));
        self.give_back(order, &id, amount).await?;
        Ok(Voided { early: true })
    }
    async fn refund(&self, r: Refund) -> ProviderResult<Refunded> {
        let (order, _) = parts(&r.payment_id)?;
        self.give_back(order, &plain(&r.idempotency_key), r.amount)
            .await
    }
    async fn create_linked_account(&self, _: CreateLinkedAccount) -> ProviderResult<LinkedAccount> {
        Err(ProviderError::NotImplemented)
    }
    // Coach shares need Easy Split, which Cashfree has not enabled for this account yet. Until then
    // the ledger keeps each share pending and staff see the order, as with a failed Route transfer.
    async fn create_held_transfer(&self, _: CreateHeldTransfer) -> ProviderResult<Transfer> {
        Err(ProviderError::NotImplemented)
    }
    async fn release_transfer(&self, _: ReleaseTransfer) -> ProviderResult<Transfer> {
        Err(ProviderError::NotImplemented)
    }
    async fn reverse_transfer(&self, _: ReverseTransfer) -> ProviderResult<Reversal> {
        Err(ProviderError::NotImplemented)
    }
    // The browser never proves a payment here. The server asks Cashfree. See `paid`.
    fn verify_checkout_signature(&self, _: &str, _: &str, _: &str) -> ProviderResult<()> {
        Err(ProviderError::InvalidSignature)
    }
    fn verify_webhook_signature(&self, _: &[u8], _: &str) -> ProviderResult<()> {
        Err(ProviderError::InvalidSignature)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hyper::{Body, Response, Server, service::make_service_fn, service::service_fn};
    use std::{convert::Infallible, sync::Arc, sync::Mutex};

    type Calls = Arc<Mutex<Vec<(String, Value)>>>;
    async fn provider(replies: Vec<(u16, Value)>) -> (CashfreeProvider, Calls) {
        let calls: Calls = Default::default();
        let replies = Arc::new(Mutex::new(replies.into_iter()));
        let log = calls.clone();
        let service = make_service_fn(move |_| {
            let (log, replies) = (log.clone(), replies.clone());
            async move {
                Ok::<_, Infallible>(service_fn(move |req| {
                    let (log, replies) = (log.clone(), replies.clone());
                    async move {
                        let line = format!("{} {}", req.method(), req.uri().path());
                        let body = hyper::body::to_bytes(req.into_body()).await.unwrap();
                        log.lock()
                            .unwrap()
                            .push((line, serde_json::from_slice(&body).unwrap_or_default()));
                        let (status, reply) = replies.lock().unwrap().next().unwrap();
                        Ok::<_, Infallible>(
                            Response::builder()
                                .status(status)
                                .body(Body::from(reply.to_string()))
                                .unwrap(),
                        )
                    }
                }))
            }
        });
        let server = Server::bind(&([127, 0, 0, 1], 0).into()).serve(service);
        let mut p =
            CashfreeProvider::new("TEST_fixture", "fixture", "https://aegis.test".into()).unwrap();
        p.base = format!("http://{}", server.local_addr());
        tokio::spawn(server);
        (p, calls)
    }
    fn payment(status: &str, amount: f64) -> Value {
        json!({"cf_payment_id":"77","order_id":"aegis_ab","payment_status":status,"payment_amount":amount,"payment_currency":"INR"})
    }

    #[test]
    fn expiry_is_a_real_utc_date() {
        assert_eq!(utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(utc(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(utc(1_798_761_599), "2026-12-31T23:59:59Z");
        assert_eq!(utc(1_798_761_600), "2027-01-01T00:00:00Z");
    }

    #[test]
    fn money_and_phone_numbers_are_exact() {
        for n in [100, 49900, 49950, 33333, 1] {
            assert_eq!(paise(&rupees(n)), Some(n));
        }
        assert_eq!(paise(&json!(1.005)), None);
        assert_eq!(paise(&json!("5")), None);
        assert_eq!(phone(&json!("9000090000")), Some("9000090000"));
        for bad in ["", "1234567890", "900009000", "+919000090000", "90000 9000"] {
            assert_eq!(phone(&json!(bad)), None);
        }
    }

    #[tokio::test]
    async fn an_order_needs_the_exact_amount_and_hides_dashes() {
        let good = json!({"order_id":"aegis_ab12","order_currency":"INR","order_amount":499.5,"payment_session_id":"session_abcdef123"});
        let mut wrong = good.clone();
        wrong["order_amount"] = json!(1);
        let (p, calls) = provider(vec![(200, good), (200, wrong)]).await;
        let order = || CreateOrder {
            amount: 49950,
            receipt: "ab-12".into(),
            manual_capture: true,
        };
        let (made, session) = p.open_order(order(), "pl-1", "9000090000").await.unwrap();
        assert_eq!(
            (made.order_id.as_str(), session.as_str()),
            ("aegis_ab12", "session_abcdef123")
        );
        assert!(p.open_order(order(), "pl-1", "9000090000").await.is_err());
        let sent = &calls.lock().unwrap()[0].1;
        assert_eq!(sent["order_amount"], 499.5);
        assert_eq!(sent["customer_details"]["customer_id"], "pl1");
        assert_eq!(
            sent["order_meta"]["notify_url"],
            "https://aegis.test/webhooks/cashfree"
        );
    }

    #[tokio::test]
    async fn only_a_successful_payment_for_the_full_amount_counts() {
        let (p, _) = provider(vec![
            (200, json!([payment("FAILED", 499.0)])),
            (
                200,
                json!([payment("FAILED", 499.0), payment("SUCCESS", 499.0)]),
            ),
            (200, payment("SUCCESS", 499.0)),
            (200, payment("SUCCESS", 1.0)),
            (200, payment("PENDING", 499.0)),
        ])
        .await;
        assert_eq!(p.paid("aegis_ab").await, Ok(None));
        assert_eq!(p.paid("aegis_ab").await, Ok(Some("aegis_ab-77".into())));
        let capture = || Capture {
            payment_id: "aegis_ab-77".into(),
            amount: 49900,
        };
        assert!(p.capture(capture()).await.is_ok());
        assert!(p.capture(capture()).await.is_err());
        assert!(p.capture(capture()).await.is_err());
    }

    #[tokio::test]
    async fn losing_the_time_returns_everything_once() {
        let refund = |status: &str| json!({"refund_id":"void_ab","order_id":"aegis_ab","refund_amount":499,"refund_status":status});
        let (p, calls) = provider(vec![
            (200, payment("SUCCESS", 499.0)),
            (200, refund("PENDING")),
            (200, payment("SUCCESS", 499.0)),
            (400, json!({"code":"refund_id_exists"})),
            (200, refund("SUCCESS")),
            (200, payment("SUCCESS", 499.0)),
            (403, json!({"code":"ip_not_whitelisted"})),
            (404, json!({})),
        ])
        .await;
        let void = || Void {
            payment_id: "aegis_ab-77".into(),
        };
        assert!(p.void(void()).await.is_ok());
        assert!(p.void(void()).await.is_ok());
        assert!(
            p.void(void()).await.is_err(),
            "A refused refund must be tried again"
        );
        assert_eq!(calls.lock().unwrap()[1].1["refund_id"], "void_ab");
    }

    #[test]
    fn webhooks_must_be_signed_over_the_time_and_body() {
        let p = CashfreeProvider::new("TEST_fixture", "fixture", String::new()).unwrap();
        // printf '1700000000{}' | openssl dgst -sha256 -hmac fixture -binary | base64
        let signature = "I0vA5DGiIba/L02yz3ivFQDivMuhTZfkKd6/tyP6zf0=";
        assert!(p.verify_webhook(b"{}", "1700000000", signature).is_ok());
        assert!(p.verify_webhook(b"{ }", "1700000000", signature).is_err());
        assert!(p.verify_webhook(b"{}", "1700000001", signature).is_err());
        assert!(p.verify_webhook(b"{}", "1700000000", "").is_err());
    }
}
