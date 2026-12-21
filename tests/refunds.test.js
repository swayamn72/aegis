import test from 'node:test';
import assert from 'node:assert/strict';
import {cancelPrompt,paymentNote} from '../web/offers.js';

test('cancellation uses the server quote including paise',()=>{
  const prompt=(reason,amount,incoming=false)=>cancelPrompt({incoming,player:'Alpha',player_fee:15,cancelQuote:{reason,amount}});
  assert.equal(prompt('player_cancel_early',30000),"Cancel booking? You'll get back ₹300 (everything except the ₹15 service fee).");
  assert.equal(prompt('player_cancel_late',15050),"Cancel booking? You'll get back ₹150.5 (50%, less than 24 hours before the start).");
  assert.equal(prompt('coach_cancel',31500,true),'Cancel booking? @Alpha gets a full refund and this counts as a strike.');
  assert.match(prompt('partly_delivered',21001,true),/₹210.01 for undelivered units/);
  assert.equal(cancelPrompt({}), '');
});

test('refund progress, review, disputes and coach payouts',()=>{
  const order={paid:31500,refundAmount:15000,refundStatus:'pending'};
  assert.equal(paymentNote(order),'Refund ₹150 · processing · usually 5–7 working days');
  assert.equal(paymentNote({...order,refundStatus:'review'}),'Refund waiting for staff review.');
  assert.equal(paymentNote({...order,refundStatus:'processed'}),'Refunded ₹150');
  assert.equal(paymentNote({...order,disputed:true}),'Payment disputed with the bank');
  const coach={incoming:true,paid:31500,payoutAmount:25500,releaseAfter:1800000000};
  assert.match(paymentNote(coach),/^Payout ₹255 · held until /);
  assert.equal(paymentNote({...coach,payoutStatus:'released'}),'Paid out ₹255');
  assert.equal(paymentNote({...coach,...order,refundStatus:'processed'}),'₹150 returned to the player');
  assert.equal(paymentNote({}), '');
});
