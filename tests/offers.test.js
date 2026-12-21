import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fee,money,tracker} from '../web/offers.js';

test('round both charges independently in whole rupees',()=>{
  for (const [price,player,seller] of [[50,3,8],[109,5,16],[110,6,17],[50000,2500,7500]]) {
    assert.equal(fee(price,5),player);
    assert.equal(fee(price,15),seller);
  }
  assert.equal(money(50000),'₹50,000');
});
test('tracker counts confirmed units by kind',()=>{
  for (const [offer_kind,label] of Object.entries({match_pack:'Matches',gameplay_review:'Reviews',
    weekly_plan:'Sessions',monthly_plan:'Sessions',session:'Sessions'})) {
    assert.equal(tracker({offer_kind,units_done:2,units_total:8}),label+' 2 of 8');
  }
});
