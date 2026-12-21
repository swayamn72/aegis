import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmation,orderSummary} from '../web/staff.js';

test('staff confirmations identify the affected account and consequences',()=>{
  for (const action of ['Reject','Revoke pro','Hide listing','Suspend']) assert.match(confirmation(action,'Sky'),/@Sky/);
  assert.match(confirmation('Suspend','Sky'),/pending bookings/);
  for (const action of ['Approve','Restore listing','Unsuspend']) assert.equal(confirmation(action,'Sky'),'');
});

test('report context includes the quote and handles orders without slots',()=>{
  assert.equal(orderSummary(null),'');
  const order={title:'<Aim>',kind:'gameplay_review',price:1250,status:'accepted',slot:null};
  assert.equal(orderSummary(order),'<Aim> · Gameplay review · Accepted · ₹1,250');
  assert.match(orderSummary({...order,slot:1800000000}),/2027/);
});
