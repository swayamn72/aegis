import assert from 'node:assert/strict';
import test from 'node:test';
import {breakdown,othersLine,returnText} from '../web/checkout.js';

test('checkout converts the quoted paise to display prices',()=>{
  assert.deepEqual(breakdown({price:101000,playerFee:5100,total:106100}),
    [['Offer price','₹1,010'],['Service fee (5%)','₹51'],['Total','₹1,061']]);
});
test('other checkouts are silent at zero and agree with the count',()=>{
  assert.equal(othersLine(0),'');
  assert.equal(othersLine(1),'1 other is booking this slot right now');
  assert.equal(othersLine(3),'3 others are booking this slot right now');
});
test('return date uses the Indian calendar date, including across midnight',()=>{
  const text=returnText(Date.parse('2026-12-31T19:00:00Z')/1000);
  assert.match(text,/haven't been charged/);
  assert.match(text,/1 January 2027\.$/);
});
