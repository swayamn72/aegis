use super::provider::*;
use ring::hmac;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;

fn local_key() -> hmac::Key {
    hmac::Key::new(hmac::HMAC_SHA256, b"aegis-local-simulator")
}

pub(super) fn sign(order: &str, payment: &str) -> String {
    hex::encode(hmac::sign(
        &local_key(),
        format!("{order}|{payment}").as_bytes(),
    ))
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Call {
    CreateOrder(CreateOrder),
    Capture(Capture),
    Void(Void),
    Refund(Refund),
    CreateLinkedAccount(CreateLinkedAccount),
    CreateHeldTransfer(CreateHeldTransfer),
    ReleaseTransfer(ReleaseTransfer),
    ReverseTransfer(ReverseTransfer),
    VerifyCheckout,
    VerifyWebhook,
}

#[derive(Default)]
struct State {
    settlements: BTreeMap<i64, HashMap<String, Settlement>>,
    recorded: HashSet<String>,
    attempts: usize,
    calls: Vec<Call>,
    fail_next: Option<Call>,
}

#[derive(Default)]
pub struct FakeProvider(Mutex<State>);

impl FakeProvider {
    // Simulate a separate provider ledger. Replaying a successful operation
    // must not duplicate it, even across midnight.
    fn settled(&self, kind: &'static str, id: &str, amount: i64) {
        let mut state = self.0.lock().unwrap();
        if !state.recorded.insert(id.to_owned()) {
            return;
        }
        let day = super::records::india_day(super::checkout::now());
        let rows = state.settlements.entry(day).or_default();
        if rows.len() < MAX_SETTLEMENTS {
            rows.insert(
                id.into(),
                Settlement {
                    kind,
                    id: id.into(),
                    amount,
                },
            );
        }
    }

    #[cfg(test)]
    pub fn inject(&self, day: SettlementDay, item: Settlement) {
        self.0
            .lock()
            .unwrap()
            .settlements
            .entry(super::records::india_day(day.start))
            .or_default()
            .insert(item.id.clone(), item);
    }
    pub fn calls(&self) -> Vec<Call> {
        self.0.lock().unwrap().calls.clone()
    }

    pub fn fail_next(&self, call: Call) {
        self.0.lock().unwrap().fail_next = Some(call);
    }

    fn record(&self, call: Call) -> ProviderResult<usize> {
        let mut state = self.0.lock().unwrap();
        let fail = state.fail_next.as_ref() == Some(&call);
        state.attempts += 1;
        #[cfg(test)]
        state.calls.push(call);
        if fail {
            state.fail_next = None;
            return Err(ProviderError::SimulatedFailure);
        }
        Ok(state.attempts)
    }
}

impl PaymentProvider for FakeProvider {
    async fn settlements(&self, day: SettlementDay) -> ProviderResult<Vec<Settlement>> {
        let state = self.0.lock().unwrap();
        let Some(items) = state.settlements.get(&super::records::india_day(day.start)) else {
            return Ok(vec![]);
        };
        if items.len() >= MAX_SETTLEMENTS {
            return Err(ProviderError::Limit);
        }
        Ok(items.values().cloned().collect())
    }
    async fn create_order(&self, request: CreateOrder) -> ProviderResult<Order> {
        let receipt = request.receipt.clone();
        self.record(Call::CreateOrder(request))?;
        Ok(Order {
            order_id: format!("order_fake_{receipt}"),
        })
    }
    async fn capture(&self, request: Capture) -> ProviderResult<Payment> {
        let payment_id = request.payment_id.clone();
        let amount = request.amount;
        self.record(Call::Capture(request))?;
        self.settled("payment", &payment_id, amount);
        Ok(Payment { payment_id })
    }
    async fn void(&self, request: Void) -> ProviderResult<Voided> {
        self.record(Call::Void(request))?;
        Ok(Voided { early: false })
    }
    async fn refund(&self, request: Refund) -> ProviderResult<Refunded> {
        let id = request.idempotency_key.clone();
        let amount = request.amount;
        self.record(Call::Refund(request))?;
        self.settled("refund", &format!("rfnd_{id}"), amount);
        Ok(Refunded {
            processed: true,
            refund_id: format!("rfnd_{id}"),
        })
    }
    async fn create_linked_account(
        &self,
        request: CreateLinkedAccount,
    ) -> ProviderResult<LinkedAccount> {
        let id = self.record(Call::CreateLinkedAccount(request))?;
        Ok(LinkedAccount {
            account_id: format!("acc_{id}"),
        })
    }
    async fn create_held_transfer(&self, request: CreateHeldTransfer) -> ProviderResult<Transfer> {
        let id = request.payment_id.clone();
        let amount = request.amount;
        self.record(Call::CreateHeldTransfer(request))?;
        self.settled("transfer", &format!("trf_{id}"), amount);
        Ok(Transfer {
            transfer_id: format!("trf_{id}"),
        })
    }
    async fn release_transfer(&self, request: ReleaseTransfer) -> ProviderResult<Transfer> {
        let transfer_id = request.transfer_id.clone();
        self.record(Call::ReleaseTransfer(request))?;
        Ok(Transfer { transfer_id })
    }
    async fn reverse_transfer(&self, request: ReverseTransfer) -> ProviderResult<Reversal> {
        let id = format!("{}_{}", request.transfer_id, request.target);
        self.record(Call::ReverseTransfer(request))?;
        Ok(Reversal {
            reversal_id: format!("rev_{id}"),
        })
    }

    fn verify_checkout_signature(
        &self,
        order: &str,
        payment: &str,
        signature: &str,
    ) -> ProviderResult<()> {
        self.record(Call::VerifyCheckout)?;
        super::razorpay::verify(
            &local_key(),
            format!("{order}|{payment}").as_bytes(),
            signature,
        )
    }
    fn verify_webhook_signature(&self, body: &[u8], signature: &str) -> ProviderResult<()> {
        self.record(Call::VerifyWebhook)?;
        super::razorpay::verify(&local_key(), body, signature)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_signature_is_bound_to_one_payment() {
        let fake = FakeProvider::default();
        let tag = sign("a", "b");
        assert_eq!(fake.verify_checkout_signature("a", "b", &tag), Ok(()));
        assert!(fake.verify_checkout_signature("a", "c", &tag).is_err());
        assert!(fake.verify_checkout_signature("c", "b", &tag).is_err());
    }

    #[tokio::test]
    async fn records_attempts_and_fails_only_the_next_matching_call() {
        let fake = FakeProvider::default();
        let order = CreateOrder {
            amount: 10500,
            receipt: "booking".into(),
            manual_capture: true,
        };
        let refund = Refund {
            payment_id: "pay".into(),
            amount: 200,
            idempotency_key: "retry".into(),
        };
        fake.fail_next(Call::Refund(refund.clone()));
        assert_eq!(
            fake.create_order(order.clone()).await.unwrap().order_id,
            "order_fake_booking"
        );
        assert_eq!(
            fake.refund(refund.clone()).await,
            Err(ProviderError::SimulatedFailure)
        );
        assert_eq!(
            fake.refund(refund.clone()).await.unwrap().refund_id,
            "rfnd_retry"
        );
        assert_eq!(
            fake.calls(),
            [
                Call::CreateOrder(order),
                Call::Refund(refund.clone()),
                Call::Refund(refund)
            ]
        );
    }
}
