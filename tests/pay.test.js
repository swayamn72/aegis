import test from 'node:test';
import assert from 'node:assert/strict';
import {homeLink,readOrder,readSession} from '../web/pay.js';

test('the payment window accepts only a complete Razorpay order',()=>{
  assert.deepEqual(readOrder('#order=order_ABC123xyz&key=rzp_test_ABC123&amount=49900'),{order_id:'order_ABC123xyz',key:'rzp_test_ABC123',amount:49900});
  for (const bad of ['','#order=order_ABC123xyz&key=rzp_test_ABC123','#order=x&key=rzp_test_ABC123&amount=49900',
    '#order=order_ABC123xyz&key=secret&amount=49900','#order=order_ABC123xyz&key=rzp_test_ABC123&amount=-5']) assert.equal(readOrder(bad),null);
});
test('the payment window accepts only a Cashfree session',()=>{
  assert.equal(readSession('#session=session_abcDEF123-_x'),'session_abcDEF123-_x');
  for (const bad of ['','#session=','#session=abc','#session=session_a<script>','#order=order_ABC123xyz']) assert.equal(readSession(bad),null);
});
test('the payment window returns to the app, with proof only when paid',()=>{
  assert.equal(homeLink(),'app.aegis.play://pay');
  assert.equal(homeLink({razorpay_payment_id:'pay_1',razorpay_signature:'ab&c'}),'app.aegis.play://pay?payment=pay_1&signature=ab%26c');
});
