use super::provider::*;
use ring::hmac;
use std::fmt;

pub struct RazorpayProvider {
    key_id: String,
    checkout: hmac::Key,
    webhook: hmac::Key,
}

impl fmt::Debug for RazorpayProvider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RazorpayProvider([redacted])")
    }
}

impl RazorpayProvider {
    pub(super) fn new(key_id: String, key: &[u8], webhook: &[u8]) -> Self {
        Self {
            key_id,
            checkout: hmac::Key::new(hmac::HMAC_SHA256, key),
            webhook: hmac::Key::new(hmac::HMAC_SHA256, webhook),
        }
    }
}

// Only canonical lowercase hex is accepted. Compare the decoded tag in ring.
fn verify(key: &hmac::Key, message: &[u8], signature: &str) -> ProviderResult<()> {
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

    async fn create_order(&self, _: CreateOrder) -> ProviderResult<Order> {
        Err(ProviderError::NotImplemented)
    }
    async fn capture(&self, _: Capture) -> ProviderResult<Payment> {
        Err(ProviderError::NotImplemented)
    }
    async fn void(&self, _: Void) -> ProviderResult<Payment> {
        Err(ProviderError::NotImplemented)
    }
    async fn refund(&self, _: Refund) -> ProviderResult<Refunded> {
        Err(ProviderError::NotImplemented)
    }
    async fn create_linked_account(&self, _: CreateLinkedAccount) -> ProviderResult<LinkedAccount> {
        Err(ProviderError::NotImplemented)
    }
    async fn create_held_transfer(&self, _: CreateHeldTransfer) -> ProviderResult<Transfer> {
        Err(ProviderError::NotImplemented)
    }
    async fn release_transfer(&self, _: ReleaseTransfer) -> ProviderResult<Transfer> {
        Err(ProviderError::NotImplemented)
    }
    async fn reverse_transfer(&self, _: ReverseTransfer) -> ProviderResult<Reversal> {
        Err(ProviderError::NotImplemented)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[tokio::test]
    async fn cannot_move_money() {
        assert_eq!(
            fixture()
                .create_order(CreateOrder {
                    amount: 10500,
                    receipt: "r".into(),
                    manual_capture: true
                })
                .await,
            Err(ProviderError::NotImplemented)
        );
    }
}
