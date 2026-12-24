# Payments plan

Paid bookings through Razorpay Route. The player pays when booking; the coach's
share is held until the session and the 3-day report window are over, then
released. Refunds come from the held share, so money is never clawed back.

Until the owner switches it on, Aegis stays free and no money moves. Everything
below is built and tested first in **test mode, switched off by default**.

## How booking works

### Instant booking (default)

1. The coach publishes offers at fixed prices and, for live sessions, open
   slots (today: up to 12 in `coach_profiles.slots`). Publishing a slot is the
   coach's agreement to coach it.
2. The player picks an offer (and a slot) and goes straight to payment. No
   request, no acceptance step.
3. **Opening checkout holds nothing.** Several players can be on the payment
   screen for the same slot; it shows how many ("3 others are booking this
   slot right now"). Someone who opens checkout and never pays blocks nobody.
4. **The first verified authorisation to claim the time wins.** The signed
   callback and provider webhook use the same transaction. It reserves one
   hour for both coach and player in `reserved_slots`. Instant bookings proceed
   to capture. Approve-first bookings keep both reservations pending a decision.
5. The database prevents overlapping reservations. If another player wins the
   race, Aegis voids the losing authorisation without collecting a service fee.
   An unexpected capture goes to payment review.
6. The moment a slot is booked, other open checkouts for it close with "This
   slot was just booked" (the page polls the slot every few seconds), so most
   people stop before paying. Razorpay Checkout also closes itself after 5 minutes.
7. A player's bank can show a hold or debit until an uncaptured payment
   expires and the funds are returned. The 24-hour decision window is
   separate from the bank's return time.

[Razorpay's capture settings](https://razorpay.com/docs/payments/payments/capture-settings)
describe automatic refunds of uncaptured payments after the configured timeout.
Direct Settlement accounts auto-capture payments regardless of that setting.
Before launch, verify manual capture with the merchant account and confirm
applicable provider charges separately from Aegis's player fee.

Single pro matches and coaching sessions have a start time at checkout.
Multi-match packs and weekly or monthly plans are scheduled after purchase.
Gameplay reviews need no time slot. These unscheduled orders count against
the coach's active order limit.

### Approve first (optional, per coach)

For coaches who want to vet players (for example team scrims):

- Payment is authorised on request. A timed request reserves the slot and
  counts towards the coach's daily and weekly limits. A later switch to instant
  bookings cannot displace it. Orders without a time reserve no hour.
- Acceptance keeps both reservations and initiates capture. A player can
  withdraw for free before acceptance, including the entire service fee.
  Withdrawal, decline or expiry after 24 hours frees the time and voids
  the authorisation. The Razorpay adapter relies on provider expiry.
- Confirm gateway fees and the capture window with Razorpay before launch.

### Popular coaches

- **Capacity:** the coach sets a maximum of paid sessions per day and per week
  (and of active packs or plans). Full → offers show "Fully booked".
- **One active booking per player per coach**, so nobody hoards slots.
- **Waitlist:** when fully booked a player can join a waitlist per coach. When a
  slot opens (cancellation or a new slot), the first 5 people on the list get
  an in-app notice, and the first to pay wins. Waitlist entries expire after
  14 days.
- **Coach cancels after booking:** full refund and a strike.

## Open before live payments

- **Route eligibility.** Razorpay requires over ₹40 lakh domestic turnover, proven with GSTR-3B,
  or over ₹5 lakh export turnover, in this or the last financial year
  ([rules](https://razorpay.com/docs/payments/route/)). Checked 24 December 2026.
  Aegis does not meet this yet. Cashfree Easy Split is the alternative to confirm.
- **Cashfree.** Taking payments works in its sandbox. Coach shares wait for Easy Split, and refunds for
  an approved server address. It has no separate capture, so a player who pays but loses the time is
  refunded in full, and Aegis may bear the gateway fee. Name Cashfree on the privacy page before launch.
- Reconciliation matches by provider ID within five days either side of the
  checked date. Confirm with real test-mode reports that Razorpay's settlement
  dates stay inside that window.
- The monthly export keeps the original fee and GST after a refund. Ask the CA
  about credit notes before filing from it.
- Suspending a coach cancels pending bookings only. Decide whether paid,
  undelivered bookings should be refunded automatically.
- A capture that fails for good after the coach closes their account leaves the
  payment authorised until the provider returns the money.

## Decisions (owner to confirm)

| Question | Default in this plan |
|---|---|
| Model | Escrow (player pays through Aegis); connects as a later, optional module |
| Provider | Razorpay Route first; Cashfree Easy Split as a second adapter |
| Fees | 5% player + 15% seller, unchanged |
| GST on Aegis fees | Included in the fee (player sees one price) |
| Checkout | No slot lock; first authorised payment wins; checkout closes after 5 minutes |
| Player cancels 24h+ before | Refund everything except the 5% player fee |
| Player cancels under 24h | 50% refund; coach gets the other 50% minus 15% |
| Coach cancels / upheld no-show | Full refund, coach strike |
| Minimum price for paid offers | The code allows ₹50. This plan first proposed ₹100. Owner to decide |
| Payout hold | Until completion + 3-day report window, or until staff close a report |
| Refunds per player before staff review | 3 per 30 days |

## Phase 0: paperwork (owner, outside the code)

1. Udyam registration; current account in the business name.
2. One CA consultation: e-commerce operator GST registration, TCS (s.52), TDS (194-O).
3. GST registration if the CA confirms.
4. Hosting, domain and HTTPS (owner approves the cost first).
5. Website items the providers check: contact page with address and phone,
   service delivery policy.
6. Apply to Razorpay and Cashfree; then request Route / Easy Split activation
   with the money-flow description in this document.

## Phase 1: foundations

- `AEGIS_PAYMENTS=off|fake|test|live` (default `off`). Keys come from the environment
  or the protected credential store, never from the repo or the client.
- A `PaymentProvider` trait in `src/payments/`: create order (capture now or
  authorise only), capture, void, verify signature, verify webhook, create held
  transfer, release hold, reverse transfer, refund, create linked account.
  `razorpay.rs` first; `fake.rs` for tests.
- All amounts are integer paise. The server computes every amount; the client
  never sends a price.
- Migration `0019_payments.sql`:
  - `payout_accounts`: coach, provider linked-account id, KYC status, updated.
  - `payments`: booking, provider order/payment id, amount, player fee,
    seller fee, GST on fees, mode (`instant`, `approve_first`), status
    (`created`, `authorised`, `paid`, `voided`, `failed`, `refunded`,
    `partly_refunded`, `disputed`), timestamps.
  - `transfers`: payment, coach, amount, provider transfer id, status
    (`held`, `released`, `reversed`, `partly_reversed`), release_after.
  - `refunds`: payment, amount, reason, provider refund id, status, created by
    (system or staff id).
  - `payment_events`: provider event id (unique, for idempotency), type,
    received_at, processed_at.
  - `fee_invoices`: sequential number per financial year, booking, fee, GST.
  - `coach_profiles` capacity
    and `booking_mode`, `waitlist` (coach, player, joined, notified, expires).
- Refund maths as one pure, tested function (see Phase 5).
- Grants in `scripts/db-roles.sql` only; the drill denies the app UPDATE of
  amounts and DELETE on ledger tables.

## Phase 2: coach payout setup

- In the beta, coaches request payouts in **Get paid**. Staff create the linked
  account in Razorpay's dashboard and send the hosted verification link. Never
  collect PAN or bank details through Aegis.
- Staff use **Payouts** to enter the linked account ID and update verification
  status. Each change is audited. Only active accounts can take paid bookings.
- Automated onboarding and account webhooks are deferred. Booking preferences are in Seller tools.

## Phase 3: instant checkout

- Starting checkout checks eligibility, the one-booking rule and slot availability,
  then creates a manual-capture Razorpay order. No slot is reserved.
- Razorpay Checkout opens on the page (web script; in the apps the same page
  inside the WebView, or the Capacitor plugin).
- The signed checkout callback and signed payment webhooks share an idempotent
  claim. A successful capture response or captured webhook confirms the order.
- Claim the slot on authorisation. Capture immediately for instant bookings
  or on seller acceptance for approval requests. Void unsuccessful claims.
- On capture: booking confirmed, transfer to the coach created
  with `on_hold=true`. Release is due three days after slot end for sessions and single matches
  or three days after order expiry for packs, plans and reviews.
- Open checkouts poll every three seconds. Every minute the server retries
  outstanding captures and fails checkouts abandoned for over 30 minutes.
  A transfer with an uncertain response stays pending for staff reconciliation
  against Route. Replaying a transfer blindly could pay twice.
- Checkout shows: price, 5% fee, total, "GST included", cancellation terms,
  link to the refund policy.

## Phase 4: approve first, capacity and waitlist

- Authorise the payment and hold the time exclusively while awaiting approval.
  Capture on acceptance. Void on withdrawal, decline or expiry.
- Capacity counters and "Fully booked" state in the directory and profile.
- Waitlist join/leave, in-app notices to the first 5, expiry after 14 days.

## Phase 5: release and refunds

- The existing background loop gains a payments step: release holds whose
  `release_after` has passed and that have no open report; retry with
  backoff; never release while a report is open.
- `refund_for(event, booking) -> (player refund, coach share, aegis keeps)`:
  - player cancels 24h+: refund minus the player fee;
  - player cancels under 24h: 50%;
  - coach cancels / report upheld: full refund;
  - late payment for a taken slot: full refund;
  - packs and plans: unused units refunded pro rata, done units paid;
  - report dismissed: release.
- Order of operations: reverse the held transfer, then refund. If either step
  fails, the booking shows "refund in progress" and staff see it.
- Refunds go to the original payment method only. No store credit.

## Phase 6: abuse and disputes

- Strikes for coach cancellations and upheld no-shows; 3 in 90 days → staff
  review queue (suspension already exists).
- Players with more than 3 refunds in 30 days: next refund waits for staff.
- Order creation is rate-limited per account, so nobody can flood checkout.
- Chargebacks: `payment.dispute.*` webhooks freeze the related hold, open a
  staff case and attach the booking chat and session record as evidence.
- Staff Overview alert when the balance needed for disputes runs low.

## Phase 7: records and tax

- One fee invoice per paid booking (Aegis fee + GST), numbered per financial year.
- Payout records keep TCS and TDS amounts if the CA confirms they apply.
- Monthly CSV export for the CA: payments, fees, GST, refunds, payouts, TCS/TDS.
- Financial records are kept for 8 years. Account deletion anonymises the
  person but keeps the ledger rows. The privacy notice changes to say so and to
  name Razorpay as a processor.

## Phase 8: screens

- Tell the player when another payment wins the slot. Include the estimated
  return date for any debit or hold.
- Player: slot picker with "being booked" and "fully booked" states, payment
  step, receipt, waitlist, refund status in "My bookings".
- Coach: "Get paid" status, booking mode and capacity, earnings (held,
  released, refunded), payout history.
- Staff: payments tab with refunds in progress, disputes, failed releases and
  a daily reconciliation against the provider's settlement report.

## Phase 9: tests

- Unit: fee and refund maths (rounding to paise), signatures, webhooks,
  idempotent event handling.
- Real-DB check `check-market -Test payments` with the fake provider: two
  players racing for one slot, abandoned checkout, two authorisations at the same instant, late payment, approve-first
  accept / decline / timeout, capacity and waitlist, every refund case,
  dispute, replayed webhooks, account deletion with a paid booking.
- Browser test of checkout with the fake provider.
- Drill: ledger grants.
- Manual run in Razorpay test mode with the owner's test keys.

## Phase 10: go-live checklist

Business documents approved, Route active, GST settled with the CA, legal pages
updated (refunds, delivery policy, contact page, privacy), lawyer review, live
keys stored outside the repo, `AEGIS_PAYMENTS=live`, a first real booking of
₹100 refunded end to end.

## Later, optional: connects

Coaches buy connects (Aegis-only credits, never cashed out or sent to other
users) to answer player requests and recruitment posts or to boost a listing.
Separate from booking payments; built only if the owner chooses it.

## Order of work

**Round 1 built.** Migration 0019 adds the ledger. Fee and refund maths,
the fake provider and Razorpay signature checks are in place. Run
`aegis payments-status` to check the mode. Payments default to off.
This version refuses live mode.

**Round 2 built.** Migration 0020 supports staff-assisted payouts, instant
checkout, signature-verified Razorpay events, capture retries, held transfers
and fee receipts. Use `AEGIS_PAYMENTS=fake` with `AEGIS_LOCAL_HTTP=1` only on
a local development server. It needs no credentials. Run
`scripts/check-market.ps1 -Test checkout` on a disposable database. The test
mode uses the round 1 configuration. Only the public test key ID goes to Checkout.

Razorpay early void remains a no-op until the provider confirms the API.
For a lost race Aegis never requests capture. The return estimate adds ten
calendar days to the manual capture timeout after authorisation. Configure
`AEGIS_CAPTURE_EXPIRY_MINUTES` (default 4320). Verify the per-order capture
options, expiry bounds, error codes and Route hold behaviour in the provider
sandbox before release. An unexpected capture without a booking sets
`payments.capture_review` for manual reconciliation in Staff → Payments.

**Round 3 built.** Migration 0021 adds approval requests, capacity limits,
waitlists and in-app notices. In Seller tools, choose Instant or Approve first
when payments are enabled. The checkout keeps the mode quoted at opening.
Migration 0032 adds exclusive reservations for timed approval requests.
Existing bookings keep their times. Conflicting pending test authorisations
are processed in authorisation order, breaking ties by creation time and ID.
There is no capture retry until acceptance.
Both My bookings and the minute worker expire unanswered requests after
24 hours. A void is recorded in the same transaction as the decision.
The server calls the provider after commit and retries outstanding voids
in the minute worker. Early release by Razorpay still needs confirmation.

Every mode uses the same capacity checks. Days start at midnight in India,
and weeks start on Monday. A coach can leave all three limits blank.
Claims lock the coach profile before counting. Approval excludes the request's
own pending reservation from its capacity check.
Waitlist ties within a second use insertion order. The first five eligible
players get notices when a time opens. Joining never holds a time. Entries
expire in 14 days and notices are purged after 30 days.

Run `scripts/check-market.ps1 -Test booking-rules` for the fake provider,
including one minute-worker interval. Run `-Test offers` separately for free
requests and acceptance. Fake mode requires payouts and rejects free requests
even when the coach has no payout account. Verify both modes and the new
role grants on a disposable database before release.

**Round 4 built.** Migration 0022 adds refund review, payout release,
coach strikes and bank disputes. Paid cancellations end the order. Free
orders keep their rescheduling rules. All amounts use the original quote
and `money::refund_for`. The late refund is half the offer price. For
partly delivered orders the refund covers unused units including their fee
share. The fourth player cancellation refund in 30 days waits for staff.
Pending and review rows reserve balance. A denial is terminal, and staff can
choose whether a denied late cancellation pays the coach. Three coach
cancellations or upheld no-shows in 90 days flag the coach for review.

The worker checks up to 40 payments each minute. Sessions release three days
after the hour. Packs, plans and reviews release on completion or three days
after expiry, with unused units refunded. Cancellation ends the hold once
the reversal is confirmed. Open reports freeze release. Open disputes also
pause refunds. A lost dispute reverses the held transfer without issuing a
second refund. A released transfer requiring recovery goes to staff.
The fee plus confirmed reversals bounds the available refund. Positive
awards use guarded refund rows. Zero-refund decisions stay on the payment.

Each provider call runs outside SQL under a 90-second lease. Failures back
off from one to 64 minutes. Refund retries use the same refund ID.
After an uncertain reversal, check Route's cumulative reversed amount.
Unconfirmed debits go to staff after repeated checks. Reconcile recovery
and unexpected capture items in the dashboard before marking them handled
with a note. Submit dispute evidence manually in Razorpay. The staff chat
view records access and shows the latest 100 messages for open disputes.

Before enabling test mode, reconcile any earlier Route transfers with
automatic release timers. New transfers request an indefinite hold.
Verify the hold duration, reversal responses and visibility, refund
idempotency and event fields in the provider sandbox. Run
`scripts/check-market.ps1 -Test refunds` and the role drill on disposable
databases. Check paid and free order screens, review, recovery and dispute
chat in separate player, coach and staff browsers.

Add the following in the grants pass of `scripts/db-roles.sql` after 0021.

```sql
GRANT UPDATE (settle_at,lease_until,reversing,failures,failed_step,needs_recovery,
    reverse_due,decision,report_decision,closure) ON payments TO aegis_app;
GRANT SELECT (payment_id,amount,reversed,provider_transfer), UPDATE (reversed)
    ON transfers TO aegis_app;
GRANT SELECT (provider_refund,denied,cancel_player),
    INSERT (payment_id,amount,reverse_amount,reason,status,cancel_player,created,updated),
    UPDATE (status,provider_refund,updated,created_by,denied) ON refunds TO aegis_app;
GRANT SELECT, INSERT (payment_id,provider_dispute,amount,reason,status,respond_by,created,updated),
    UPDATE (status,respond_by,updated) ON disputes TO aegis_app;
GRANT INSERT (coach,request_id,reason,created) ON coach_strikes TO aegis_app;
GRANT SELECT ON coach_review TO aegis_app;
GRANT UPDATE (refund_choice) ON reports TO aegis_app;
GRANT SELECT ON unsettled_bookings TO aegis_retention;
GRANT SELECT (id,created), UPDATE (created), DELETE ON coach_strikes TO aegis_retention;
```

**Round 5 built.** Migration 0023 records each capture, confirmed transfer,
processed refund, release and reversal. Earnings group current balances by
transfer creation day in India. The last 90 days include today. Returned
amounts are reversals of the coach share. The all-time figure covers the
selected environment. Only confirmed releases count as paid out.

Open an order to view or copy a receipt. Set `AEGIS_BUSINESS_NAME`,
`AEGIS_BUSINESS_ADDRESS` and `AEGIS_GSTIN` together to show a tax invoice.
A malformed GSTIN stops startup. The format check does not verify registration.
Business details are read from the current server configuration.

After 06:00 IST the minute worker checks the previous India day once. Staff
can recheck a date under Payments. Each check replaces that day's differences
for the current environment. Compare gross captures, processed refunds and
new held transfers by provider ID and amount in paise. A failed or limited
run requires manual review. The limit is 5,000 items. Fake operations live
in memory, so a restart can leave earlier transactions unmatched.

Staff can download a month in India time. Each page is audited. For the
operator CLI set `AEGIS_AUTO_MIGRATE=0` and choose `AEGIS_PAYMENTS=fake` or
`test` to match the ledger. Run `aegis payments-export YYYY-MM <file.csv>`
with a fresh filename. Provider credentials are unnecessary for this command.
Quote fields appear only on payment rows. Payouts are the released share
after reversals. Optional `AEGIS_TCS_BPS` and `AEGIS_TDS_BPS` accept 0–200
basis points each, default zero. The export applies current rates to each
released share, rounded half up to paise. These columns are estimates for
the CA and do not change the transfer. Before 0023 only a cumulative
reversal survives. Its backfill uses the last transfer update and the
original transfer uses its creation date. Check these dates manually.

### Round 5 grants

Add these after 0022 in the grants pass of `scripts/db-roles.sql`.

```sql
GRANT SELECT (coach,checkout_env,created,updated) ON transfers TO aegis_app;
GRANT SELECT (issued,fee,gst) ON fee_invoices TO aegis_app;
GRANT SELECT ON earnings_totals, money_events TO aegis_app;
GRANT SELECT ON payment_export TO aegis_app, aegis_operator;
GRANT SELECT, INSERT (env,day,status,checked_at,counts,scheduled,attempt),
    UPDATE (status,checked_at,counts,scheduled,attempt) ON recon_runs TO aegis_app;
GRANT SELECT, INSERT ON recon_items TO aegis_app;
GRANT SELECT (id,checked_at), UPDATE (checked_at), DELETE ON recon_runs TO aegis_retention;
```

**Round 6 built.** Migration 0039 scopes payout accounts to a payment
environment. Accounts from before 0039 become `legacy` and cannot take paid
bookings. The coach requests payouts again and staff verify the account in the
intended mode. Each payment now
keeps the checkout terms the player accepted and the business details in use
when the order was created. Both are immutable, so later configuration changes
never rewrite an old receipt. Staff queues, disputes, recovery and reports only
show the running environment.

Orders with several units settle by units delivered, including timed packs.
Submitted gameplay feedback counts as delivered. Players see their payments
under Account → Payment history.

`aegis resolve ID [upheld|dismissed]` refuses a report on a paid booking unless
`AEGIS_PAYMENTS` names that payment's environment. Set `fake` or `test` for that
one command. It needs no provider credentials. The server's worker then settles
the decision. Reports without a payment need no setting. A CLI decision upheld
against the coach means a full refund. Use the staff page for a partial refund
or none.

### Round 6 grants

These are in `scripts/db-roles.sql`. Run its grants-only pass after 0039. The
operator can see which booking and environment a payment belongs to, and no
people, amounts or provider IDs in the payments table.

```sql
GRANT SELECT, INSERT (account_id,provider,kyc,updated,checkout_env),
    UPDATE (provider_account,kyc,updated) ON payout_accounts TO aegis_app;
GRANT INSERT (checkout_terms,invoice_issuer) ON payments TO aegis_app;
GRANT SELECT (request_id,checkout_env) ON payments TO aegis_operator;
```

### Remaining before launch

- The payment suites and the role drill cover operator export, refusal to
  overwrite, tax invoices, anonymisation and environment isolation. Repeat them
  for each release. Check daily scheduling and query plans on realistic data.
  The retention run removes eight-year-old reconciliation runs and
  cascades their items. The original ledger remains owner-protected. Agree
  the eight-year disposal procedure for ledger and derived data with the CA.
- Verify paid and free screens on phones and desktop, clipboard fallback,
  receipt access, staff checks and CSV contents. Complete the
  [Razorpay test run](PAYMENTS-TESTMODE.md). Confirm settlement report dates,
  IDs, amounts and Route coverage before relying on its results.
- Complete phases 0 and 10, confirm tax bases, rates, invoice details and
  any required withholding with the CA, obtain legal review, publish the
  updated policies, bump `TERMS_VERSION` and collect fresh consent. Live
  mode still requires a separate reviewed change.

1. Phase 1: foundations and refund maths (no UI).
2. Phases 2 + 3: coach KYC and instant checkout, with the fake provider.
3. Phase 4: approve first, capacity, waitlist.
4. Phases 5 + 6: release, refunds, abuse, disputes.
5. Phases 7 + 8: records and screens.
6. Razorpay test-mode run; Cashfree adapter if needed.
