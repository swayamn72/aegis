import assert from 'node:assert/strict';
import test from 'node:test';
import {bookingTimes,needsTime,paymentNote,slotDays,firstOpening,releaseText} from '../web/offers.js';
import {requestText,returnText} from '../web/checkout.js';

test('the profile and booking calendar agree at both ends of the validity window',()=>{
  const now=1000, end=now+86400;
  for (const times of [[],[now,end],[now,now+0.5,now+1,end-1,end],[end-1,end],
    Array.from({length:900},(_,index)=>now+index*3600)]) {
    assert.equal(firstOpening(times,1,now),[...slotDays(times,1,now).values()].flat()[0]??null);
  }
});

test('approval confirmation gives the terms and only a timed request holds a time',()=>{
  const terms='₹1,050 is reserved, and Aegis collects it only if @NovaAim accepts within 24 hours. '+
    'Cancel before they accept and you pay nothing, not even the service fee. '+
    'If the booking doesn’t go ahead, your bank or payment app may take several days to return the money.';
  assert.equal(requestText(105000,'NovaAim',1800000000),
    'Request sent. This time is held for you while @NovaAim decides. '+terms);
  assert.equal(requestText(105000,'NovaAim',null),'Request sent. '+terms);
});

test('pending payment note tells each side what applies to them',()=>{
  assert.equal(paymentNote({status:'pending',reserved:105000}),
    '₹1,050 reserved · not collected yet · cancel free before the coach accepts, with no service fee');
  assert.equal(paymentNote({status:'pending',reserved:105000,incoming:true}),'₹1,050 reserved · collected only if you accept');
  assert.equal(paymentNote({status:'pending'}),'');
  assert.equal(paymentNote({status:'accepted',paid:105000}),'');
});

test('returns use the same India date on checkout and declined orders',()=>{
  const returnBy=Date.parse('2026-12-31T18:30:00Z')/1000;
  assert.equal(releaseText(31500,returnBy),
    'Payment not collected. If your bank or payment app shows ₹315 as debited or held, expect it back by 1 January 2027.');
  for (const status of ['declined','expired','cancelled']) {
    assert.equal(paymentNote({status,returnBy}),'Payment not collected · any debit or hold should clear by 1 January 2027');
  }
});

test('a lost checkout mentions a slot only when a time was chosen',()=>{
  const returnBy=Date.parse('2026-12-31T18:30:00Z')/1000;
  // The booking form offers "Refresh times" when it sees "booked a moment".
  assert.match(returnText(returnBy,true),/^This slot was booked a moment before your payment was confirmed\./);
  assert.match(returnText(returnBy,false),/^This booking couldn't be confirmed\./);
  assert.doesNotMatch(returnText(returnBy,false),/slot/);
  for (const timed of [true,false]) assert.match(returnText(returnBy,timed),/expect the money back by 1 January 2027\.$/);
});

test('paid checkout needs a time only for sessions and single matches',()=>{
  for (const paid of ['fake','test','live']) {
    assert.equal(needsTime({kind:'session',units:1},paid),true);
    assert.equal(needsTime({kind:'match_pack',units:1},paid),true);
    for (const units of [2,3,10]) assert.equal(needsTime({kind:'match_pack',units},paid),false);
    for (const kind of ['weekly_plan','monthly_plan','gameplay_review']) {
      for (const units of [1,4]) assert.equal(needsTime({kind,units},paid),false,kind+' '+units);
    }
  }
});

test('unpaid requests need a time for everything except gameplay reviews',()=>{
  for (const paid of [undefined,null,false]) {
    for (const units of [1,4]) {
      for (const kind of ['session','match_pack','weekly_plan','monthly_plan']) {
        assert.equal(needsTime({kind,units},paid),true,kind+' '+units);
      }
      assert.equal(needsTime({kind:'gameplay_review',units},paid),false);
    }
  }
});

test('full times remain visible in chronological order within validity',()=>{
  const times=bookingTimes([6000,9000],[1000,7000,7000,100000]);
  assert.deepEqual(times,[1000,6000,7000,9000,100000]);
  assert.deepEqual([...slotDays(times,1,1000).values()].flat(),[6000,7000,9000]);
});
