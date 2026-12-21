import assert from 'node:assert/strict';
import test from 'node:test';
import {bookingTimes,paymentNote,slotDays,releaseText} from '../web/offers.js';
import {requestText} from '../web/checkout.js';

test('approval confirmation identifies the coach, amount and deadline',()=>{
  assert.equal(requestText(105000,'NovaAim'),
    "Request sent. ₹1,050 is reserved, not charged. If @NovaAim doesn't accept within 24 hours it's released automatically.");
  assert.equal(paymentNote({status:'pending',reserved:105000}),'₹1,050 reserved · not charged yet');
  assert.equal(paymentNote({status:'pending'}),'');
  assert.equal(paymentNote({status:'accepted',paid:105000}),'');
});

test('returns use the same India date on checkout and declined orders',()=>{
  const returnBy=Date.parse('2026-12-31T18:30:00Z')/1000;
  assert.equal(releaseText(31500,returnBy),'Not charged. ₹315 will be returned by 1 January 2027.');
  for (const status of ['declined','expired','cancelled']) {
    assert.equal(paymentNote({status,returnBy}),'Not charged · returns by 1 January 2027');
  }
});

test('full times remain visible in chronological order within validity',()=>{
  const times=bookingTimes([6000,9000],[1000,7000,7000,100000]);
  assert.deepEqual(times,[1000,6000,7000,9000,100000]);
  assert.deepEqual([...slotDays(times,1,1000).values()].flat(),[6000,7000,9000]);
});
