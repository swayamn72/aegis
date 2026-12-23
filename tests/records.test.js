import {test} from 'node:test';
import assert from 'node:assert/strict';
import {payoutText} from '../web/offers.js';
import {receiptFile,receiptRows,receiptText,refundTotals} from '../web/receipt.js';

// coach-tools reads the page address while loading.
globalThis.location={origin:'https://example.test'};
const {feedbackLocked,feedbackNote,payoutState}=await import('../web/coach-tools.js');
delete globalThis.location;

const midnight=Date.parse('2026-03-31T18:30:00Z')/1000;
test('payout status uses India dates and preserves partial returns',()=>{
  const item={releaseAfter:midnight,updated:midnight-1,returned:0};
  assert.equal(payoutText(item),'On hold until 1 April 2026');
  assert.equal(payoutText({...item,status:'released',returned:1725}),'Paid out 31 March 2026 · Returned ₹17.25');
  assert.equal(payoutText({...item,status:'reversed',returned:25000}),'Returned ₹250');
  assert.equal(payoutText({...item,status:'report'}),'Frozen: report open');
  assert.equal(payoutText({...item,status:'dispute'}),'Frozen: bank dispute');
});

test('plain receipt matches the booking, invoice fee and refund',()=>{
  const receipt={number:'AEG/2026-27/000001',title:'<Session>',heading:'Receipt',status:'partly_refunded',
    date:midnight,price:10000,serviceFee:500,total:10500,fee:2000,gst:305,player:'deleted user',coach:'Seller',
    refunds:[{date:midnight,amount:5000,status:'processed'}]};
  const text=receiptText(receipt);
  assert.match(text,/^Receipt\nReceipt number  AEG\/2026-27\/000001/);
  assert.ok(text.includes('Booking  <Session>'));
  assert.ok(text.includes('Coach  @Seller\nPlayer  deleted user'));
  assert.ok(text.includes('Total paid  ₹105\nAegis fee ₹20 includes GST ₹3.05'));
  assert.ok(text.includes('Refund · 1 April 2026  ₹50 · Processed'));
  assert.ok(!text.includes('GSTIN'));
  const invoice=receiptText({...receipt,heading:'Tax invoice',business:{name:'Example',address:'Office',gstin:'fixture'}});
  assert.match(invoice,/^Tax invoice\nExample\nOffice\nGSTIN  fixture/);
  assert.match(text,/Test payment\. No real money moves\.$/);
  assert.match(receiptText(receipt,'fake'),/Simulated payment\. No real money moves\.$/);
  assert.equal(receiptFile(receipt),'aegis-test-receipt-AEG-2026-27-000001.txt');
});

test('the net total counts finished refunds only and shows the rest as pending',()=>{
  const receipt={number:'1',title:'Aim',status:'captured',date:midnight,price:10000,serviceFee:500,total:10500,
    fee:2000,gst:305,player:'Kai',coach:'Nova',refunds:[]};
  const rows=r=>Object.fromEntries(receiptRows(r));
  assert.equal(rows(receipt)['Payment status'],'Paid');
  assert.ok(!('Net total' in rows(receipt)));
  const refund=(amount,status)=>({date:midnight,amount,status});
  const refunds=[refund(2550,'processed'),refund(1000,'review'),refund(500,'failed'),refund(4000,'denied')];
  const refunded={...receipt,status:'partly_refunded',refunds};
  assert.deepEqual(refundTotals(refunded),{refunded:2550,waiting:1500,net:7950});
  const result=rows(refunded);
  assert.equal(result['Total refunded'],'₹25.50');
  assert.equal(result['Refund pending'],'₹15');
  assert.equal(result['Net total'],'₹79.50');
  assert.match(receiptText(refunded),/₹10 · Waiting for staff review/);
  assert.match(receiptText(refunded),/₹40 · Denied/);
});

test('paid feedback can be reported but not cancelled once it is delivered',()=>{
  const r={offer_kind:'gameplay_review',status:'accepted',paid:31500,feedback:'Good aim',units_total:1,units_done:0,canReport:true};
  assert.equal(feedbackLocked(r),true);
  assert.equal(feedbackLocked({...r,feedback:null}),false);
  assert.equal(feedbackLocked({...r,paid:undefined}),false);
  assert.equal(feedbackLocked({...r,offer_kind:'session'}),false);
  assert.match(feedbackNote(r),/can’t cancel.*Report a problem\.$/);
  assert.doesNotMatch(feedbackNote({...r,canReport:false}),/Report a problem/);
  assert.match(feedbackNote({...r,units_total:3}),/cancel the remaining reviews/);
});

test('each payout status says what happens next',()=>{
  assert.match(payoutState(null).text,/^Request payouts/);
  for (const kyc of ['created','pending']) assert.equal(payoutState(kyc).title,'Waiting for setup');
  assert.equal(payoutState('active').title,'Payouts active');
  for (const kyc of ['rejected','suspended']) assert.match(payoutState(kyc).text,/can’t pay for your offers/);
});
