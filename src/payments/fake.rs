use super::provider::*;
use std::sync::Mutex;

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
    calls: Vec<Call>,
    fail_next: Option<Call>,
}

#[derive(Default)]
pub struct FakeProvider(Mutex<State>);

impl FakeProvider {
    pub fn calls(&self) -> Vec<Call> {
        self.0.lock().unwrap().calls.clone()
    }

    pub fn fail_next(&self, call: Call) {
        self.0.lock().unwrap().fail_next = Some(call);
    }

    fn record(&self, call: Call) -> ProviderResult<usize> {
        let mut state = self.0.lock().unwrap();
        let fail = state.fail_next.as_ref() == Some(&call);
        state.calls.push(call);
        if fail {
            state.fail_next = None;
            return Err(ProviderError::SimulatedFailure);
        }
        Ok(state.calls.len())
    }
}

impl PaymentProvider for FakeProvider {
    async fn create_order(&self, request: CreateOrder) -> ProviderResult<Order> {
        let id = self.record(Call::CreateOrder(request))?;
        Ok(Order {
            order_id: format!("order_{id}"),
        })
    }
    async fn capture(&self, request: Capture) -> ProviderResult<Payment> {
        let payment_id = request.payment_id.clone();
        self.record(Call::Capture(request))?;
        Ok(Payment { payment_id })
    }
    async fn void(&self, request: Void) -> ProviderResult<Payment> {
        let payment_id = request.payment_id.clone();
        self.record(Call::Void(request))?;
        Ok(Payment { payment_id })
    }
    async fn refund(&self, request: Refund) -> ProviderResult<Refunded> {
        let id = self.record(Call::Refund(request))?;
        Ok(Refunded {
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
        let id = self.record(Call::CreateHeldTransfer(request))?;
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
        let id = self.record(Call::ReverseTransfer(request))?;
        Ok(Reversal {
            reversal_id: format!("rev_{id}"),
        })
    }

    // The fake simulates success or failure without retaining signatures or bodies.
    fn verify_checkout_signature(&self, _: &str, _: &str, _: &str) -> ProviderResult<()> {
        self.record(Call::VerifyCheckout).map(|_| ())
    }
    fn verify_webhook_signature(&self, _: &[u8], _: &str) -> ProviderResult<()> {
        self.record(Call::VerifyWebhook).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
            "order_1"
        );
        assert_eq!(
            fake.refund(refund.clone()).await,
            Err(ProviderError::SimulatedFailure)
        );
        assert_eq!(
            fake.refund(refund.clone()).await.unwrap().refund_id,
            "rfnd_3"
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
