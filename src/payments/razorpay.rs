use super::provider::*;
use reqwest::{
    Client, Method, StatusCode,
    header::{AUTHORIZATION, HeaderValue},
};
use ring::hmac;
use serde_json::{Value, json};
use std::{fmt, time::Duration};

pub struct RazorpayProvider {
    pub(super) key_id: String,
    client: Client,
    auth: HeaderValue,
    pub(super) expiry: i64,
    #[cfg(test)]
    base: String,
    checkout: hmac::Key,
    webhook: hmac::Key,
}

impl fmt::Debug for RazorpayProvider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RazorpayProvider([redacted])")
    }
}

impl RazorpayProvider {
    /// Re-read the transfer before a staff recovery. A matching amount alone
    /// cannot distinguish two coaches or two payments to the same coach.
    pub(super) async fn confirm_hold(
        &self,
        id: &str,
        source: &str,
        account: &str,
        amount: i64,
    ) -> ProviderResult<()> {
        let data = self
            .send(
                Method::GET,
                &format!("transfers/{}", segment(id)?),
                Value::Null,
                None,
            )
            .await?;
        if processed(&data, id)? != (amount, 0)
            || data["source"] != source
            || data["recipient"] != account
            || data["on_hold"] != true
            || !data["on_hold_until"].is_null()
        {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(())
    }

    pub(super) fn new(key_id: String, key: &[u8], webhook: &[u8]) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .expect("HTTP client");
        let auth = client
            .get("https://api.razorpay.com")
            .basic_auth(
                &key_id,
                Some(std::str::from_utf8(key).expect("UTF-8 configuration")),
            )
            .build()
            .expect("Basic authentication")
            .headers()[AUTHORIZATION]
            .clone();
        Self {
            client,
            auth,
            expiry: 4320,
            #[cfg(test)]
            base: String::new(),
            key_id,
            checkout: hmac::Key::new(hmac::HMAC_SHA256, key),
            webhook: hmac::Key::new(hmac::HMAC_SHA256, webhook),
        }
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        body: Value,
        refund: Option<&str>,
    ) -> ProviderResult<Value> {
        #[cfg(not(test))]
        let base = "https://api.razorpay.com/v1";
        #[cfg(test)]
        let base = &self.base;
        let mut req = self
            .client
            .request(method, format!("{base}/{path}"))
            .header(AUTHORIZATION, self.auth.clone());
        if !body.is_null() {
            req = req.json(&body);
        }
        if let Some(key) = refund {
            req = req.header("X-Refund-Idempotency", key);
        }
        let max_bytes = if path.starts_with("settlements/") {
            512 * 1024
        } else {
            65536
        };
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
            if bytes.len() + chunk.len() > max_bytes {
                return Err(ProviderError::InvalidResponse);
            }
            bytes.extend_from_slice(&chunk);
        }
        let data = serde_json::from_slice::<Value>(&bytes).unwrap_or_default();
        if !status.is_success() {
            let error = &data["error"];
            let reason = error["reason"].as_str().unwrap_or_default();
            let description = error["description"]
                .as_str()
                .unwrap_or_default()
                .to_ascii_lowercase();
            return Err(
                if reason == "payment_expired" || description.contains("payment has expired") {
                    ProviderError::Expired
                } else if reason == "payment_not_found" || description.contains("payment not found")
                {
                    ProviderError::NotFound
                } else {
                    ProviderError::Rejected
                },
            );
        }
        Ok(data)
    }
}

pub(super) fn valid_id(id: &str) -> bool {
    (1..=100).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn segment(id: &str) -> ProviderResult<&str> {
    valid_id(id).then_some(id).ok_or(ProviderError::Rejected)
}
fn entity(v: &Value) -> ProviderResult<String> {
    v["id"]
        .as_str()
        .filter(|s| valid_id(s))
        .map(str::to_owned)
        .ok_or(ProviderError::InvalidResponse)
}
fn inr(v: &Value, amount: i64) -> bool {
    v["amount"] == amount && v["currency"] == "INR"
}

// The amount and cumulative reversal of a transfer Route has processed.
// Created, pending, failed and inconsistent transfers are refused.
fn processed(v: &Value, id: &str) -> ProviderResult<(i64, i64)> {
    let amount = v["amount"].as_i64().unwrap_or_default();
    let reversed = v["amount_reversed"].as_i64().unwrap_or(-1);
    let consistent = match v["status"].as_str() {
        Some("processed") => (0..=amount).contains(&reversed),
        Some("partially_reversed") => (1..amount).contains(&reversed),
        Some("reversed") => reversed == amount,
        _ => false,
    };
    if entity(v)? != id || v["currency"] != "INR" || amount <= 0 || !consistent {
        return Err(ProviderError::InvalidResponse);
    }
    Ok((amount, reversed))
}

// Only canonical lowercase hex is accepted. Compare the decoded tag in ring.
pub(super) fn verify(key: &hmac::Key, message: &[u8], signature: &str) -> ProviderResult<()> {
    if message.is_empty()
        || signature.len() != 64
        || signature.bytes().any(|c| c.is_ascii_uppercase())
    {
        return Err(ProviderError::InvalidSignature);
    }
    let mut tag = [0; 32];
    hex::decode_to_slice(signature, &mut tag).map_err(|_| ProviderError::InvalidSignature)?;
    hmac::verify(key, message, &tag).map_err(|_| ProviderError::InvalidSignature)
}

impl PaymentProvider for RazorpayProvider {
    async fn settlements(&self, date: SettlementDay) -> ProviderResult<Vec<Settlement>> {
        let mut rows = Vec::new();
        let SettlementDay {
            year, month, day, ..
        } = date;
        // Bound raw rows too, including adjustments which we do not reconcile.
        for skip in (0..MAX_SETTLEMENTS).step_by(100) {
            let path = format!(
                "settlements/recon/combined?year={year}&month={month}&day={day}&count=100&skip={skip}"
            );
            let data = self.send(Method::GET, &path, Value::Null, None).await?;
            let items = data["items"]
                .as_array()
                .filter(|v| v.len() <= 100)
                .ok_or(ProviderError::InvalidResponse)?;
            for item in items {
                let kind = match item["type"]
                    .as_str()
                    .ok_or(ProviderError::InvalidResponse)?
                {
                    "payment" => "payment",
                    "refund" => "refund",
                    "transfer" => "transfer",
                    _ => continue,
                };
                let id = item["entity_id"]
                    .as_str()
                    .or_else(|| item["id"].as_str())
                    .filter(|s| valid_id(s))
                    .ok_or(ProviderError::InvalidResponse)?;
                let amount = item["amount"]
                    .as_i64()
                    .filter(|n| *n >= 0)
                    .ok_or(ProviderError::InvalidResponse)?;
                rows.push(Settlement {
                    kind,
                    id: id.into(),
                    amount,
                });
            }
            if items.len() < 100 {
                return Ok(rows);
            }
        }
        Err(ProviderError::Limit)
    }

    fn verify_checkout_signature(
        &self,
        order_id: &str,
        payment_id: &str,
        signature: &str,
    ) -> ProviderResult<()> {
        if order_id.is_empty()
            || payment_id.is_empty()
            || order_id.contains('|')
            || payment_id.contains('|')
        {
            return Err(ProviderError::InvalidSignature);
        }
        verify(
            &self.checkout,
            format!("{order_id}|{payment_id}").as_bytes(),
            signature,
        )
    }

    fn verify_webhook_signature(&self, body: &[u8], signature: &str) -> ProviderResult<()> {
        verify(&self.webhook, body, signature)
    }

    async fn create_order(&self, r: CreateOrder) -> ProviderResult<Order> {
        let mut body = json!({"amount":r.amount,"currency":"INR","receipt":r.receipt,"notes":{"payment_id":r.receipt}});
        if r.manual_capture {
            body["payment"] = json!({"capture":"manual","capture_options":{"manual_expiry_period":self.expiry,"refund_speed":"normal"}});
        }
        let data = self.send(Method::POST, "orders", body, None).await?;
        if !inr(&data, r.amount) || data["receipt"] != r.receipt || data["status"] != "created" {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Order {
            order_id: entity(&data)?,
        })
    }
    async fn capture(&self, r: Capture) -> ProviderResult<Payment> {
        let path = format!("payments/{}", segment(&r.payment_id)?);
        let body = json!({"amount":r.amount,"currency":"INR"});
        let data = match self
            .send(Method::POST, &format!("{path}/capture"), body, None)
            .await
        {
            // A retry after a lost answer is refused because the money is already captured.
            Err(ProviderError::Rejected) => self
                .send(Method::GET, &path, Value::Null, None)
                .await
                .ok()
                .filter(|p| p["status"] == "captured")
                .ok_or(ProviderError::Rejected)?,
            other => other?,
        };
        if entity(&data)? != r.payment_id
            || data["status"] != "captured"
            || data["amount"] != r.amount
            || data["currency"] != "INR"
        {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Payment {
            payment_id: r.payment_id,
        })
    }
    async fn void(&self, _: Void) -> ProviderResult<Voided> {
        // Uncaptured authorisations expire automatically at the provider.
        Ok(Voided { early: false })
    }
    async fn refund(&self, r: Refund) -> ProviderResult<Refunded> {
        let data = self
            .send(
                Method::POST,
                &format!("payments/{}/refund", segment(&r.payment_id)?),
                json!({"amount":r.amount,"speed":"normal","receipt":r.idempotency_key}),
                Some(&r.idempotency_key),
            )
            .await?;
        if !inr(&data, r.amount)
            || data["payment_id"] != r.payment_id
            || data["receipt"] != r.idempotency_key
            || !matches!(data["status"].as_str(), Some("processed" | "pending"))
        {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Refunded {
            processed: data["status"] == "processed",
            refund_id: entity(&data)?,
        })
    }
    async fn create_linked_account(&self, _: CreateLinkedAccount) -> ProviderResult<LinkedAccount> {
        Err(ProviderError::NotImplemented)
    }
    async fn create_held_transfer(&self, r: CreateHeldTransfer) -> ProviderResult<Transfer> {
        let data=self.send(Method::POST,&format!("payments/{}/transfers",segment(&r.payment_id)?),
            json!({"transfers":[{"account":segment(&r.account)?,"amount":r.amount,"currency":"INR","on_hold":true,
            "notes":{"payment_id":r.payment_id}}]}),None).await?;
        let [item] = data["items"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
        else {
            return Err(ProviderError::InvalidResponse);
        };
        let transfer_id = entity(item)?;
        // An end date would let Route release the hold without us.
        if item["source"] != r.payment_id
            || item["recipient"] != r.account
            || !inr(item, r.amount)
            || item["on_hold"] != true
            || !item["on_hold_until"].is_null()
        {
            return Err(ProviderError::InvalidResponse);
        }
        // Route processes transfers asynchronously. The caller keeps its pending
        // record until a signed transfer.processed event confirms the outcome.
        if matches!(item["status"].as_str(), Some("created" | "pending")) {
            return Err(ProviderError::Uncertain);
        }
        if processed(item, &transfer_id)? != (r.amount, 0) {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Transfer { transfer_id })
    }
    async fn release_transfer(&self, r: ReleaseTransfer) -> ProviderResult<Transfer> {
        let data = self
            .send(
                Method::PATCH,
                &format!("transfers/{}", segment(&r.transfer_id)?),
                json!({"on_hold":false}),
                None,
            )
            .await?;
        // Nothing is left to release once a transfer is fully reversed.
        let (amount, reversed) = processed(&data, &r.transfer_id)?;
        if data["on_hold"] != false || reversed == amount {
            return Err(ProviderError::InvalidResponse);
        }
        Ok(Transfer {
            transfer_id: r.transfer_id,
        })
    }
    async fn reverse_transfer(&self, r: ReverseTransfer) -> ProviderResult<Reversal> {
        // A reversal is additive. Reconcile the cumulative target first,
        // including after a crash between a successful POST and local commit.
        let path = format!("transfers/{}", segment(&r.transfer_id)?);
        let prior = self.send(Method::GET, &path, Value::Null, None).await?;
        // Nothing has been posted yet, so a bad answer here is not Uncertain.
        let (amount, reversed) = processed(&prior, &r.transfer_id)?;
        if reversed == r.target {
            return Ok(Reversal {
                reversal_id: r.transfer_id,
            });
        }
        // A timeout or process death leaves the POST outcome unknown.
        // Never repeat it on the strength of a possibly stale GET.
        if r.reconcile_only {
            return Err(ProviderError::Uncertain);
        }
        if r.amount <= 0
            || r.target > amount
            || reversed != r.target - r.amount
            || prior["on_hold"] != true
        {
            return Err(ProviderError::InvalidResponse);
        }
        let data = self
            .send(
                Method::POST,
                &format!("{path}/reversals"),
                json!({"amount":r.amount,"notes":{"target":r.target.to_string()}}),
                None,
            )
            .await
            .map_err(|e| match e {
                ProviderError::Unavailable | ProviderError::InvalidResponse => {
                    ProviderError::Uncertain
                }
                other => other,
            })?;
        if !inr(&data, r.amount) || data["transfer_id"] != r.transfer_id {
            return Err(ProviderError::Uncertain);
        }
        Ok(Reversal {
            reversal_id: entity(&data).map_err(|_| ProviderError::Uncertain)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        collections::VecDeque,
        sync::{Arc, Mutex},
    };

    // Independently calculated in tests/payments.test.js.
    const CHECKOUT: &str = "a9f7bcdb5629b72b7dfe815a53cf1410097a180af91aa2790eee160a077254be";
    const WEBHOOK: &str = "7028dd16d97a6e7e7858c0133176a545f6179fe68f67c5bf113c05857e24b0a3";
    const BODY: &[u8] = b"{\"event\": \"payment.captured\"}\n";

    fn fixture() -> RazorpayProvider {
        RazorpayProvider::new("fixture".into(), b"checkout-fixture", b"webhook-fixture")
    }

    #[test]
    fn signatures_bind_exact_bytes_and_separate_keys() {
        let p = fixture();
        let checkout =
            |p: &RazorpayProvider| p.verify_checkout_signature("order_123", "pay_456", CHECKOUT);
        assert_eq!(checkout(&p), Ok(()));
        assert_eq!(p.verify_webhook_signature(BODY, WEBHOOK), Ok(()));
        let wrong =
            RazorpayProvider::new("fixture".into(), b"webhook-fixture", b"checkout-fixture");
        assert!(checkout(&wrong).is_err());
        assert!(wrong.verify_webhook_signature(BODY, WEBHOOK).is_err());
        assert!(
            p.verify_webhook_signature(&BODY[..BODY.len() - 1], WEBHOOK)
                .is_err()
        );
        assert!(
            p.verify_checkout_signature("order_123", "pay_457", CHECKOUT)
                .is_err()
        );
    }

    #[test]
    fn reject_empty_and_malformed_inputs() {
        let p = fixture();
        for bad in [
            "",
            &"0".repeat(63),
            &"0".repeat(65),
            &"z".repeat(64),
            &CHECKOUT.to_uppercase(),
            &WEBHOOK.to_uppercase(),
        ] {
            assert_eq!(
                p.verify_webhook_signature(BODY, bad),
                Err(ProviderError::InvalidSignature)
            );
            assert_eq!(
                p.verify_checkout_signature("order_123", "pay_456", bad),
                Err(ProviderError::InvalidSignature)
            );
        }
        for (order, payment) in [("", "pay"), ("order", ""), ("order|other", "pay")] {
            let tag = hex::encode(hmac::sign(
                &p.checkout,
                format!("{order}|{payment}").as_bytes(),
            ));
            assert!(p.verify_checkout_signature(order, payment, &tag).is_err());
        }
        let tag = hex::encode(hmac::sign(&p.webhook, b""));
        assert!(p.verify_webhook_signature(b"", &tag).is_err());
    }

    fn order_reply() -> Value {
        json!({"id":"order_1","amount":10500,"currency":"INR","receipt":"ours","status":"created"})
    }
    fn refund_reply() -> Value {
        json!({"id":"result","amount":100,"currency":"INR","payment_id":"pay","receipt":"ours",
            "status":"processed"})
    }
    fn transfer_reply() -> Value {
        json!({"id":"trf","source":"pay","recipient":"acc","amount":8500,"currency":"INR",
            "amount_reversed":0,"on_hold":true,"on_hold_until":null,"status":"processed"})
    }
    fn reversal_reply() -> Value {
        json!({"id":"rev","transfer_id":"trf","amount":200,"currency":"INR"})
    }
    fn with(mut reply: Value, key: &str, value: Value) -> Value {
        reply[key] = value;
        reply
    }

    // A loopback server giving queued replies and recording what was asked.
    struct Stub {
        p: RazorpayProvider,
        replies: Arc<Mutex<VecDeque<(u16, Value)>>>,
        calls: Arc<Mutex<Vec<String>>>,
    }

    impl Stub {
        fn start() -> Self {
            use hyper::{
                Body, Response, Server,
                service::{make_service_fn, service_fn},
            };
            use std::convert::Infallible;
            let replies = Arc::new(Mutex::new(VecDeque::<(u16, Value)>::new()));
            let calls = Arc::new(Mutex::new(Vec::<String>::new()));
            let shared = (replies.clone(), calls.clone());
            let server =
                Server::bind(&([127, 0, 0, 1], 0).into()).serve(make_service_fn(move |_| {
                    let shared = shared.clone();
                    async move {
                        Ok::<_, Infallible>(service_fn(move |req: hyper::Request<Body>| {
                            let (replies, calls) = shared.clone();
                            async move {
                                let call = format!("{} {}", req.method(), req.uri().path());
                                calls.lock().unwrap().push(call);
                                hyper::body::to_bytes(req.into_body()).await.unwrap();
                                let next = replies.lock().unwrap().pop_front();
                                let (status, data) = next.unwrap_or((500, Value::Null));
                                let res = Response::builder()
                                    .status(status)
                                    .body(Body::from(data.to_string()))
                                    .unwrap();
                                Ok::<_, Infallible>(res)
                            }
                        }))
                    }
                }));
            let mut p = fixture();
            p.base = format!("http://{}/v1", server.local_addr());
            tokio::spawn(server);
            Self { p, replies, calls }
        }
        fn reply(&self, status: u16, data: Value) {
            self.replies.lock().unwrap().push_back((status, data));
        }
        fn calls(&self) -> Vec<String> {
            std::mem::take(&mut *self.calls.lock().unwrap())
        }
    }

    #[tokio::test]
    async fn staff_recovery_verifies_the_actual_held_transfer() {
        let s = Stub::start();
        for (key, value) in [
            ("source", json!("other")),
            ("recipient", json!("other")),
            ("on_hold", json!(false)),
            ("amount", json!(8501)),
            ("amount_reversed", json!(5)),
            ("on_hold_until", json!(9999999)),
        ] {
            s.reply(200, with(transfer_reply(), key, value));
            assert!(s.p.confirm_hold("trf", "pay", "acc", 8500).await.is_err());
        }
        s.reply(200, transfer_reply());
        s.p.confirm_hold("trf", "pay", "acc", 8500).await.unwrap();
        assert_eq!(s.calls(), vec!["GET /v1/transfers/trf"; 7]);
    }

    #[tokio::test]
    async fn orders_must_match_the_request() {
        let s = Stub::start();
        let order = || CreateOrder {
            amount: 10500,
            receipt: "ours".into(),
            manual_capture: true,
        };
        s.reply(200, order_reply());
        assert_eq!(s.p.create_order(order()).await.unwrap().order_id, "order_1");
        s.calls();
        for (key, bad) in [
            ("id", Value::Null),
            ("id", json!("../order")),
            ("amount", json!(10499)),
            ("amount", json!("10500")),
            ("currency", json!("USD")),
            ("receipt", json!("theirs")),
            ("receipt", Value::Null),
            ("status", json!("paid")),
        ] {
            s.reply(200, with(order_reply(), key, bad));
            assert_eq!(
                s.p.create_order(order()).await,
                Err(ProviderError::InvalidResponse),
                "{key}"
            );
            assert_eq!(s.calls(), ["POST /v1/orders"]);
        }
    }

    #[tokio::test]
    async fn refunds_must_match_the_request() {
        let s = Stub::start();
        let refund = || Refund {
            payment_id: "pay".into(),
            amount: 100,
            idempotency_key: "ours".into(),
        };
        for (status, processed) in [("processed", true), ("pending", false)] {
            s.reply(200, with(refund_reply(), "status", json!(status)));
            assert_eq!(
                s.p.refund(refund()).await,
                Ok(Refunded {
                    processed,
                    refund_id: "result".into()
                })
            );
        }
        s.calls();
        for (key, bad) in [
            ("id", Value::Null),
            ("amount", json!(99)),
            ("currency", json!("USD")),
            ("payment_id", json!("other")),
            ("receipt", json!("theirs")),
            ("receipt", Value::Null),
            ("status", json!("failed")),
            ("status", Value::Null),
        ] {
            s.reply(200, with(refund_reply(), key, bad));
            assert_eq!(
                s.p.refund(refund()).await,
                Err(ProviderError::InvalidResponse),
                "{key}"
            );
            assert_eq!(s.calls(), ["POST /v1/payments/pay/refund"]);
        }
    }

    #[tokio::test]
    async fn only_a_processed_matching_transfer_is_held() {
        use ProviderError::*;
        let s = Stub::start();
        let transfer = || CreateHeldTransfer {
            payment_id: "pay".into(),
            account: "acc".into(),
            amount: 8500,
            release_after: 99,
        };
        s.reply(200, json!({"items":[transfer_reply()]}));
        assert_eq!(
            s.p.create_held_transfer(transfer())
                .await
                .unwrap()
                .transfer_id,
            "trf"
        );
        s.calls();
        for (key, bad, error) in [
            ("status", json!("created"), Uncertain),
            ("status", json!("pending"), Uncertain),
            ("status", json!("failed"), InvalidResponse),
            ("status", json!("reversed"), InvalidResponse),
            ("status", Value::Null, InvalidResponse),
            ("id", Value::Null, InvalidResponse),
            ("source", json!("other"), InvalidResponse),
            ("recipient", json!("other"), InvalidResponse),
            ("amount", json!(8499), InvalidResponse),
            ("currency", json!("USD"), InvalidResponse),
            ("on_hold", json!(false), InvalidResponse),
            ("on_hold", Value::Null, InvalidResponse),
            ("on_hold_until", json!(99), InvalidResponse),
            ("amount_reversed", json!(1), InvalidResponse),
        ] {
            s.reply(200, json!({"items":[with(transfer_reply(), key, bad)]}));
            assert_eq!(
                s.p.create_held_transfer(transfer()).await,
                Err(error),
                "{key}"
            );
            // A second POST could pay the coach twice.
            assert_eq!(s.calls(), ["POST /v1/payments/pay/transfers"]);
        }
        for bad in [
            Value::Null,
            json!({"items":[]}),
            json!({"items":[transfer_reply(), transfer_reply()]}),
            transfer_reply(),
        ] {
            s.reply(200, bad);
            assert_eq!(
                s.p.create_held_transfer(transfer()).await,
                Err(InvalidResponse)
            );
            assert_eq!(s.calls(), ["POST /v1/payments/pay/transfers"]);
        }
        let mut invalid = transfer();
        invalid.account = "".into();
        assert_eq!(s.p.create_held_transfer(invalid).await, Err(Rejected));
        assert!(s.calls().is_empty());
    }

    #[tokio::test]
    async fn releases_must_be_confirmed() {
        let s = Stub::start();
        let release = || ReleaseTransfer {
            transfer_id: "trf".into(),
        };
        let released = || with(transfer_reply(), "on_hold", json!(false));
        let partly = with(released(), "amount_reversed", json!(200));
        for good in [
            released(),
            with(partly, "status", json!("partially_reversed")),
        ] {
            s.reply(200, good);
            assert_eq!(
                s.p.release_transfer(release()).await.unwrap().transfer_id,
                "trf"
            );
        }
        s.calls();
        for (key, bad) in [
            ("id", json!("other")),
            ("currency", json!("USD")),
            ("amount", Value::Null),
            ("on_hold", json!(true)),
            ("on_hold", Value::Null),
            ("status", json!("pending")),
            ("status", json!("failed")),
            ("status", json!("partially_reversed")),
            ("amount_reversed", json!(8500)),
            ("amount_reversed", json!(8501)),
        ] {
            s.reply(200, with(released(), key, bad));
            assert_eq!(
                s.p.release_transfer(release()).await,
                Err(ProviderError::InvalidResponse),
                "{key}"
            );
            assert_eq!(s.calls(), ["PATCH /v1/transfers/trf"]);
        }
    }

    #[tokio::test]
    async fn reversals_never_post_on_bad_evidence_or_twice() {
        use ProviderError::*;
        const GET: &str = "GET /v1/transfers/trf";
        const POST: &str = "POST /v1/transfers/trf/reversals";
        let s = Stub::start();
        let reverse = |reconcile_only| ReverseTransfer {
            reconcile_only,
            transfer_id: "trf".into(),
            amount: 200,
            target: 200,
        };
        s.reply(200, transfer_reply());
        s.reply(200, reversal_reply());
        assert_eq!(
            s.p.reverse_transfer(reverse(false))
                .await
                .unwrap()
                .reversal_id,
            "rev"
        );
        assert_eq!(s.calls(), [GET, POST]);

        // A reversal which already reached Route is recognised, not repeated.
        for reconcile_only in [false, true] {
            let done = with(transfer_reply(), "amount_reversed", json!(200));
            s.reply(200, with(done, "status", json!("partially_reversed")));
            assert!(s.p.reverse_transfer(reverse(reconcile_only)).await.is_ok());
            assert_eq!(s.calls(), [GET]);
        }
        for (key, bad) in [
            ("id", json!("other")),
            ("currency", json!("USD")),
            ("amount", json!(199)),
            ("amount_reversed", Value::Null),
            ("amount_reversed", json!(50)),
            ("on_hold", json!(false)),
            ("status", json!("pending")),
            ("status", json!("failed")),
            ("status", json!("reversed")),
        ] {
            s.reply(200, with(transfer_reply(), key, bad));
            assert_eq!(
                s.p.reverse_transfer(reverse(false)).await,
                Err(InvalidResponse),
                "{key}"
            );
            assert_eq!(s.calls(), [GET]);
        }
        // After the POST only a definite refusal is certain.
        for (status, reply, error) in [
            (200, Value::Null, Uncertain),
            (200, with(reversal_reply(), "id", Value::Null), Uncertain),
            (200, with(reversal_reply(), "amount", json!(199)), Uncertain),
            (
                200,
                with(reversal_reply(), "currency", json!("USD")),
                Uncertain,
            ),
            (
                200,
                with(reversal_reply(), "transfer_id", json!("other")),
                Uncertain,
            ),
            (503, Value::Null, Uncertain),
            (400, Value::Null, Rejected),
        ] {
            s.reply(200, transfer_reply());
            s.reply(status, reply);
            assert_eq!(s.p.reverse_transfer(reverse(false)).await, Err(error));
            assert_eq!(s.calls(), [GET, POST]);
        }
    }

    fn stub_response(method: &str, path: &str) -> (u16, Value) {
        match path {
            "/v1/settlements/recon/combined?year=2026&month=4&day=1&count=100&skip=0" => {
                let items:Vec<_>=(0..100).map(|n| json!({
                    "entity_id":format!("pay_{n}"),"type":"payment","amount":100,"notes":"ignore"
                })).collect();
                (200, json!({"items":items}))
            }
            "/v1/settlements/recon/combined?year=2026&month=4&day=1&count=100&skip=100" => (
                200,
                json!({"items":[{"entity_id":"rfnd_1","type":"refund","amount":50},
                    {"entity_id":"trf_1","type":"transfer","amount":40},{"type":"adjustment"}]}),
            ),
            "/v1/payments/pay/refund" => (200, refund_reply()),
            "/v1/transfers/trf" => (
                200,
                with(transfer_reply(), "on_hold", json!(method == "GET")),
            ),
            "/v1/transfers/trf/reversals" => (200, reversal_reply()),
            "/v1/orders" => (200, order_reply()),
            "/v1/payments/pay/capture" => (
                200,
                json!({"id":"pay","amount":10500,"currency":"INR","status":"captured"}),
            ),
            "/v1/payments/pay/transfers" => (200, json!({"items":[transfer_reply()]})),
            "/v1/payments/again/capture" => {
                (400, json!({"error":{"description":"already captured"}}))
            }
            "/v1/payments/again" => (
                200,
                json!({"id":"again","amount":10500,"currency":"INR","status":"captured"}),
            ),
            "/v1/payments/missing/capture" => (404, Value::Null),
            "/v1/payments/slow/capture" => (429, Value::Null),
            "/v1/payments/down/capture" => (503, Value::Null),
            "/v1/payments/expired/capture" => (400, json!({"error":{"reason":"payment_expired"}})),
            "/v1/payments/bad/capture" => (400, json!({"error":{"description":"private"}})),
            "/v1/payments/malformed/capture" => (200, Value::Null),
            p if p.starts_with("/v1/outage/") => (502, json!({"error":{"description":"private"}})),
            _ => (200, json!({"id":"result"})),
        }
    }

    #[tokio::test]
    async fn http_contract() {
        use hyper::{
            Body, Response, Server,
            service::{make_service_fn, service_fn},
        };
        use std::convert::Infallible;
        let (tx, mut rx) = tokio::sync::mpsc::channel(16);
        let server = Server::bind(&([127, 0, 0, 1], 0).into()).serve(make_service_fn(move |_| {
            let tx = tx.clone();
            async move {
                Ok::<_, Infallible>(service_fn(move |req: hyper::Request<Body>| {
                    let tx = tx.clone();
                    async move {
                        let (parts, body) = req.into_parts();
                        let bytes = hyper::body::to_bytes(body).await.unwrap();
                        let body: Value = if bytes.is_empty() {
                            Value::Null
                        } else {
                            serde_json::from_slice(&bytes).unwrap()
                        };
                        let path = parts.uri.path_and_query().unwrap().to_string();
                        let auth = parts
                            .headers
                            .get("authorization")
                            .is_some_and(|a| a == "Basic Zml4dHVyZTpjaGVja291dC1maXh0dXJl");
                        let key = parts.headers.get("x-refund-idempotency").cloned();
                        tx.send((parts.method.to_string(), path.clone(), auth, key, body))
                            .await
                            .unwrap();
                        let (status, data) = stub_response(parts.method.as_str(), &path);
                        let res = Response::builder()
                            .status(status)
                            .body(Body::from(data.to_string()))
                            .unwrap();
                        Ok::<_, Infallible>(res)
                    }
                }))
            }
        }));
        let mut p = fixture();
        p.base = format!("http://{}/v1", server.local_addr());
        p.expiry = 720;
        let task = tokio::spawn(server);
        let capture = |id: &str| Capture {
            payment_id: id.into(),
            amount: 10500,
        };
        assert_eq!(
            p.create_order(CreateOrder {
                amount: 10500,
                receipt: "ours".into(),
                manual_capture: true
            })
            .await
            .unwrap()
            .order_id,
            "order_1"
        );
        p.capture(capture("pay")).await.unwrap();
        assert!(
            !p.void(Void {
                payment_id: "pay".into()
            })
            .await
            .unwrap()
            .early
        );
        assert_eq!(
            p.refund(Refund {
                payment_id: "pay".into(),
                amount: 100,
                idempotency_key: "ours".into()
            })
            .await
            .unwrap()
            .refund_id,
            "result"
        );
        assert_eq!(
            p.create_held_transfer(CreateHeldTransfer {
                payment_id: "pay".into(),
                account: "acc".into(),
                amount: 8500,
                release_after: 99
            })
            .await
            .unwrap()
            .transfer_id,
            "trf"
        );
        p.release_transfer(ReleaseTransfer {
            transfer_id: "trf".into(),
        })
        .await
        .unwrap();
        p.reverse_transfer(ReverseTransfer {
            reconcile_only: false,
            target: 200,
            transfer_id: "trf".into(),
            amount: 200,
        })
        .await
        .unwrap();
        assert_eq!(
            p.create_linked_account(CreateLinkedAccount {
                coach_id: "a".into()
            })
            .await,
            Err(ProviderError::NotImplemented)
        );
        for (verb, path, expected) in [
            (
                "POST",
                "orders",
                json!({"amount":10500,"currency":"INR","receipt":"ours","notes":{"payment_id":"ours"},
                "payment":{"capture":"manual","capture_options":{"manual_expiry_period":720,"refund_speed":"normal"}}}),
            ),
            (
                "POST",
                "payments/pay/capture",
                json!({"amount":10500,"currency":"INR"}),
            ),
            (
                "POST",
                "payments/pay/refund",
                json!({"amount":100,"speed":"normal","receipt":"ours"}),
            ),
            (
                "POST",
                "payments/pay/transfers",
                json!({"transfers":[{"account":"acc","amount":8500,"currency":"INR",
                "on_hold":true,"notes":{"payment_id":"pay"}}]}),
            ),
            ("PATCH", "transfers/trf", json!({"on_hold":false})),
            ("GET", "transfers/trf", Value::Null),
            (
                "POST",
                "transfers/trf/reversals",
                json!({"amount":200,"notes":{"target":"200"}}),
            ),
        ] {
            let (method, url, auth, key, body) = rx.recv().await.unwrap();
            assert!(auth);
            assert_eq!(method, verb);
            assert_eq!(url, format!("/v1/{path}"));
            assert_eq!(
                key.as_ref().map(|h| h.as_bytes()),
                path.ends_with("refund").then_some(&b"ours"[..])
            );
            assert_eq!(body, expected);
        }
        // If a prior POST may have reached Route, an unchanged GET is
        // insufficient evidence to post the amount again.
        assert_eq!(
            p.reverse_transfer(ReverseTransfer {
                reconcile_only: true,
                transfer_id: "trf".into(),
                amount: 200,
                target: 200,
            })
            .await,
            Err(ProviderError::Uncertain)
        );
        assert_eq!(rx.recv().await.unwrap().0, "GET");
        assert!(rx.try_recv().is_err());
        let date = SettlementDay {
            year: 2026,
            month: 4,
            day: 1,
            start: 0,
        };
        let rows = p.settlements(date).await.unwrap();
        assert_eq!(rows.len(), 102);
        assert_eq!(
            rows[99],
            Settlement {
                kind: "payment",
                id: "pay_99".into(),
                amount: 100
            }
        );
        assert_eq!(
            rows[100],
            Settlement {
                kind: "refund",
                id: "rfnd_1".into(),
                amount: 50
            }
        );
        assert_eq!(
            rows[101],
            Settlement {
                kind: "transfer",
                id: "trf_1".into(),
                amount: 40
            }
        );
        for skip in [0, 100] {
            let (method, path, auth, key, body) = rx.recv().await.unwrap();
            assert_eq!(method, "GET");
            assert!(path.ends_with(&format!("skip={skip}")));
            assert!(auth && key.is_none() && body.is_null());
        }
        use ProviderError::*;
        assert!(p.capture(capture("again")).await.is_ok());
        for (id, error) in [
            ("missing", NotFound),
            ("slow", Unavailable),
            ("down", Unavailable),
            ("expired", Expired),
            ("bad", Rejected),
            ("malformed", InvalidResponse),
            ("../escape", Rejected),
        ] {
            assert_eq!(p.capture(capture(id)).await, Err(error));
        }
        p.base.push_str("/outage");
        assert_eq!(
            p.create_order(CreateOrder {
                amount: 100,
                receipt: "ours".into(),
                manual_capture: true
            })
            .await,
            Err(Unavailable)
        );
        assert_eq!(
            p.refund(Refund {
                payment_id: "pay".into(),
                amount: 100,
                idempotency_key: "ours".into()
            })
            .await,
            Err(Unavailable)
        );
        assert_eq!(
            p.create_held_transfer(CreateHeldTransfer {
                payment_id: "pay".into(),
                account: "acc".into(),
                amount: 85,
                release_after: 99
            })
            .await,
            Err(Unavailable)
        );
        assert_eq!(
            p.release_transfer(ReleaseTransfer {
                transfer_id: "trf".into()
            })
            .await,
            Err(Unavailable)
        );
        assert_eq!(
            p.reverse_transfer(ReverseTransfer {
                reconcile_only: false,
                target: 200,
                transfer_id: "trf".into(),
                amount: 85
            })
            .await,
            Err(Unavailable)
        );
        task.abort();
    }
}
