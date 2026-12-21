// Provider-facing amounts are paise. Timestamps are Unix seconds.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreateOrder {
    pub amount: i64,
    pub receipt: String,
    pub manual_capture: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Capture {
    pub payment_id: String,
    pub amount: i64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Void {
    pub payment_id: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refund {
    pub payment_id: String,
    pub amount: i64,
    pub idempotency_key: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreateLinkedAccount {
    pub coach_id: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreateHeldTransfer {
    pub payment_id: String,
    pub account: String,
    pub amount: i64,
    pub release_after: i64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReleaseTransfer {
    pub transfer_id: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReverseTransfer {
    pub reconcile_only: bool,
    pub target: i64,
    pub transfer_id: String,
    pub amount: i64,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Order {
    pub order_id: String,
}
#[derive(Debug, Eq, PartialEq)]
pub struct Payment {
    pub payment_id: String,
}
#[derive(Debug, Eq, PartialEq)]
pub struct Voided {
    pub early: bool,
}
#[derive(Debug, Eq, PartialEq)]
pub struct Refunded {
    pub processed: bool,
    pub refund_id: String,
}
#[derive(Debug, Eq, PartialEq)]
pub struct LinkedAccount {
    pub account_id: String,
}
#[derive(Debug, Eq, PartialEq)]
pub struct Transfer {
    pub transfer_id: String,
}
#[derive(Debug, Eq, PartialEq)]
pub struct Reversal {
    pub reversal_id: String,
}

#[derive(Debug, Eq, PartialEq)]
pub enum ProviderError {
    Limit,
    Uncertain,
    NotImplemented,
    InvalidSignature,
    SimulatedFailure,
    Unavailable,
    InvalidResponse,
    Rejected,
    Expired,
    NotFound,
}

pub type ProviderResult<T> = Result<T, ProviderError>;

pub const MAX_SETTLEMENTS: usize = 5000;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settlement {
    pub kind: &'static str,
    pub id: String,
    pub amount: i64,
}

#[derive(Clone, Copy)]
pub struct SettlementDay {
    pub year: i32,
    pub month: i32,
    pub day: i32,
    pub start: i64,
}

pub trait PaymentProvider: Send + Sync {
    async fn settlements(&self, day: SettlementDay) -> ProviderResult<Vec<Settlement>>;
    async fn create_order(&self, request: CreateOrder) -> ProviderResult<Order>;
    async fn capture(&self, request: Capture) -> ProviderResult<Payment>;
    async fn void(&self, request: Void) -> ProviderResult<Voided>;
    async fn refund(&self, request: Refund) -> ProviderResult<Refunded>;
    async fn create_linked_account(
        &self,
        request: CreateLinkedAccount,
    ) -> ProviderResult<LinkedAccount>;
    async fn create_held_transfer(&self, request: CreateHeldTransfer) -> ProviderResult<Transfer>;
    async fn release_transfer(&self, request: ReleaseTransfer) -> ProviderResult<Transfer>;
    async fn reverse_transfer(&self, request: ReverseTransfer) -> ProviderResult<Reversal>;
    fn verify_checkout_signature(
        &self,
        order_id: &str,
        payment_id: &str,
        signature: &str,
    ) -> ProviderResult<()>;
    fn verify_webhook_signature(&self, body: &[u8], signature: &str) -> ProviderResult<()>;
}
