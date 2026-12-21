# Payments plan (not built)

Paid bookings with Razorpay Route: the player pays Aegis, the coach's share is
held until the session and the report window are over, then released. Refunds
come from the held share, so money is never clawed back from a coach.

Until the owner switches it on, Aegis stays free and no money moves.
Everything below is built and tested first in **test mode, switched off by default**.

## Decisions (owner to confirm)

| Question | Default in this plan |
|---|---|
| Provider | Razorpay Route first; Cashfree Easy Split as a second adapter |
| Fees | 5% player + 15% seller, unchanged |
| GST on Aegis fees | Included in the fee (player sees one price) |
| Player cancels 24h+ before | Refund everything except the 5% player fee |
| Player cancels under 24h | 50% refund; coach gets the other 50% minus 15% |
| Coach cancels / upheld no-show | Full refund, coach strike |
| Minimum price for paid offers | ₹100 |
| Payout hold | Until completion + 3-day report window, or until staff close a report |
| Refunds per player before staff review | 3 per 30 days |

## Phase 0: paperwork (owner, outside the code)

1. Udyam registration; current account in the business name.
2. One CA consultation: e-commerce operator GST registration, TCS (s.52), TDS (194-O).
3. GST registration if the CA confirms.
4. Hosting, domain and HTTPS (owner approves the cost first).
5. Apply to Razorpay and Cashfree; then request Route / Easy Split activation
   with the money-flow note from this document.

## Phase 1: foundations

- `AEGIS_PAYMENTS=off|test|live` (default `off`). Keys come from the environment
  or the protected credential store, never from the repo or the client.
- A `PaymentProvider` trait in `src/payments/`: create order, verify signature,
  verify webhook, create held transfer, release hold, reverse transfer, refund,
  create linked account. `razorpay.rs` first; a `fake.rs` provider for tests.
- All amounts are integer paise. The server computes every amount; the client
  never sends a price.
- Migration `0019_payments.sql`:
  - `payout_accounts`: coach, provider linked-account id, KYC status, updated.
  - `payments`: request id, provider order/payment id, amount, player fee,
    seller fee, GST on fees, status (`created`, `paid`, `failed`, `refunded`,
    `partly_refunded`, `disputed`), timestamps.
  - `transfers`: payment, coach, amount, provider transfer id, status
    (`held`, `released`, `reversed`, `partly_reversed`), release_after.
  - `refunds`: payment, amount, reason, provider refund id, status, created by
    (system or staff id).
  - `payment_events`: provider event id (unique, for idempotency), type,
    received_at, processed_at. Payload not stored beyond what is needed.
  - `fee_invoices`: sequential number per financial year, request, fee, GST.
- Grants in `scripts/db-roles.sql` only; drill denies the app UPDATE of amounts
  and DELETE on every ledger table. Ledger rows are append-mostly: status
  changes only.

## Phase 2: coach payout setup

- New "Get paid" section in coach tools: creates a Razorpay linked account and
  sends the coach to Razorpay's hosted KYC (PAN, bank). Aegis stores no PAN or
  bank details.
- Webhook `account.*` updates KYC status.
- A coach can publish **paid** offers only with active KYC. Free offers keep working.

## Phase 3: checkout

- Booking flow: player requests → coach accepts → `awaiting_payment` with a
  deadline (30 minutes, never after the slot) → paid → `accepted`.
  Unpaid at the deadline: cancelled and the slot is freed.
- Server creates the Razorpay order; the page opens Razorpay Checkout (web
  script; in the apps the same page inside the WebView, or the Capacitor plugin).
- Success callback: verify the signature server-side, but treat the
  `payment.captured` webhook as the source of truth. Both paths are idempotent.
- On capture: create the transfer to the coach's linked account with
  `on_hold=true` and `release_after = slot end + 3 days` (packs: per unit).
- Checkout shows the breakdown: price, 5% fee, total, "GST included",
  cancellation terms, link to the refund policy.

## Phase 4: release and refunds

- The existing background loop gains a payments step: release holds whose
  `release_after` has passed and that have no open report; retry failures with
  backoff; never release while a report is open.
- Refund rules are one pure function `refund_for(event, booking) -> (player
  refund, coach share, aegis keeps)`, tested on its own:
  - player cancels 24h+: refund minus the player fee;
  - player cancels under 24h: 50%;
  - coach cancels / report upheld: full refund;
  - packs: unused units refunded pro rata, done units paid;
  - report dismissed: release.
- Order of operations: reverse the held transfer first, then refund the payment.
  If either step fails, the booking shows "refund in progress" and staff see it.
- Refunds go to the original payment method only. No store credit.

## Phase 5: abuse and disputes

- Strikes: coach cancellations and upheld no-shows; 3 in 90 days → staff
  review queue (suspension already exists).
- Players: more than 3 refunds in 30 days → next refund waits for staff.
- Chargebacks: `payment.dispute.*` webhooks freeze the related hold, open a
  staff case and attach the booking chat and session record as evidence.
- Alert in the staff Overview when the provider balance needed for disputes
  runs low.

## Phase 6: records and tax

- One fee invoice per paid booking (Aegis fee + GST), numbered per financial year.
- Payout records keep TCS and TDS amounts if the CA confirms they apply.
- Monthly CSV export for the CA: payments, fees, GST, refunds, payouts, TCS/TDS.
- Financial records are kept for 8 years. Account deletion anonymises the
  person but keeps the ledger rows. The privacy notice changes to say so and to
  name Razorpay as a processor.

## Phase 7: screens

- Player: payment step, receipt, refund status in "My bookings".
- Coach: "Get paid" status, earnings (held, released, refunded), payout history.
- Staff: payments tab with refunds in progress, disputes, failed releases and a
  daily reconciliation against the provider's settlement report.

## Phase 8: tests

- Unit: fee and refund maths (rounding to paise), signature and webhook
  verification, idempotent event handling.
- Real-DB check `check-market -Test payments` with the fake provider: pay,
  hold, release, every refund case, dispute, replayed webhooks, expired
  payment, account deletion with a paid booking.
- Browser test of checkout with the fake provider.
- Drill: ledger grants.
- Manual run in Razorpay test mode with the owner's test keys.

## Phase 9: go-live checklist

Business documents approved, Route active, GST settled with the CA, legal
pages updated (refunds, delivery policy, contact page, privacy), lawyer review,
live keys stored outside the repo, `AEGIS_PAYMENTS=live`, a first real booking
of ₹100 refunded end to end.

## Order of work

1. Phase 1 + refund maths (no UI).
2. Phase 2 + 3 (coach KYC and checkout) with the fake provider.
3. Phase 4 + 5 (release, refunds, disputes).
4. Phase 6 + 7 (records, earnings and staff screens).
5. Razorpay test-mode run; Cashfree adapter if needed.
