import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import test from 'node:test';

// Same fixed vectors as src/payments/razorpay.rs. The final newline is signed.
test('checkout signs the order and payment in that order', () => {
  assert.equal(createHmac('sha256', 'checkout-fixture').update('order_123|pay_456').digest('hex'),
    'a9f7bcdb5629b72b7dfe815a53cf1410097a180af91aa2790eee160a077254be');
});

test('webhook signs the raw body', () => {
  const body = Buffer.from('{"event": "payment.captured"}\n');
  assert.equal(createHmac('sha256', 'webhook-fixture').update(body).digest('hex'),
    '7028dd16d97a6e7e7858c0133176a545f6179fe68f67c5bf113c05857e24b0a3');
});
