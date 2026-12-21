import {test} from 'node:test';
import assert from 'node:assert/strict';
import {payoutText} from '../web/offers.js';
import {receiptText} from '../web/receipt.js';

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
});
