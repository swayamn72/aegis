# Razorpay test-mode walkthrough

1. Create a Razorpay account, switch the dashboard to **Test mode** and
   generate test API keys. Ask Razorpay to activate **Route** even in test
   mode. Confirm support for manual capture and held linked-account transfers.
2. Use a private test deployment with migrations through 0039 and the role grants in
   [the payments plan](PAYMENTS.md). Configure the server environment with
   `AEGIS_PAYMENTS=test`, `AEGIS_RAZORPAY_KEY_ID`, `AEGIS_RAZORPAY_KEY_SECRET`
   and a separate `AEGIS_RAZORPAY_WEBHOOK_SECRET`. Never commit keys, include
   them in screenshots or put secrets in client files. Check the mode with
   `aegis payments-status` and restart the server.
3. In Test mode create a webhook at
   `https://<public host>/webhooks/razorpay`. This needs HTTPS hosting or a
   temporary HTTPS tunnel to the test webhook. Use the same webhook secret
   as the server. Subscribe to the handled events available on your account.
   - `payment.authorized`, `payment.captured`, `payment.failed`
   - `refund.processed`, `refund.failed`
   - `transfer.processed`, `transfer.failed`
   - `payment.dispute.created`, `payment.dispute.updated`,
     `payment.dispute.under_review`, `payment.dispute.won`,
     `payment.dispute.lost`, `payment.dispute.closed`
4. Create an approved coach profile, publish an offer with several slots
   and select **Request payouts** in Seller tools. Create a test linked
   account for the coach in Razorpay. In Staff → Payouts paste its `acc_`
   ID and mark it active once verified. Keep verification with Razorpay.
   Accounts verified before 0039 or in the simulator do not carry over.
5. Use separate player, coach and staff browsers. At Checkout use only
   Razorpay’s test cards and test UPI IDs. Confirm webhook delivery in the
   dashboard. Compare each amount and provider state with Aegis.
   - Book an instant session. Check the held transfer, both receipts,
     **Copy receipt** and Seller tools → Earnings.
   - Have two players try one slot. Only the winner should be captured.
     Check what the losing player sees and when funds return.
   - Try Approve first with acceptance, decline and a 24-hour timeout.
     Verify that only acceptance captures.
   - Cancel at least 24 hours ahead and again inside 24 hours. Verify the
     reversal, refund and any remaining release. Try a coach cancellation.
   - Open a report, confirm the freeze, then uphold it. Separately complete
     an uncontested session and verify release after the three-day window.
   - Simulate a dispute from the test dashboard if available. Check the
     freeze, evidence access, and won and lost outcomes. Ask Razorpay for a
     supported simulation if the dashboard does not offer one.
   - In Staff → Payments check the India date, compare the reconciliation
     with the combined report, download the monthly CSV and check the audit
     log. Compare with `aegis payments-export YYYY-MM <file.csv>` as operator.
     Both files should be identical.
   - Set `AEGIS_BUSINESS_NAME`, `AEGIS_BUSINESS_ADDRESS` and `AEGIS_GSTIN`
     together and check that a new order shows a tax invoice while earlier
     orders keep their receipt. Get the CA to approve the format first.
   - Resolve one paid report with `AEGIS_PAYMENTS=test aegis resolve ID` and
     check that the refund reaches Razorpay.

Before live use, ask Razorpay about early void, the shortest allowed
manual-capture expiry, how long authorisations survive, and UPI debit,
return and fee behaviour. Verify Route hold limits, reversal visibility,
refund idempotency, event names, and whether the combined report groups
by event day or settlement day and includes held transfers. Keep live mode
disabled throughout.

## Cashfree sandbox

Set `AEGIS_PAYMENTS=test`, `AEGIS_PAYMENT_PROVIDER=cashfree`, `AEGIS_CASHFREE_APP_ID`,
`AEGIS_CASHFREE_SECRET` and `AEGIS_PUBLIC_URL`. Only test keys are accepted. Webhooks go to
`/webhooks/cashfree` and are signed with the same secret. Refunds need the server's address on
Cashfree's whitelist. See `app/test/cashfree.mjs` for a full run.
