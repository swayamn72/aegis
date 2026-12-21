import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fee,money,tracker,label,gameName,summary,timezone,slotDays} from '../web/offers.js';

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


test('catalog names and readable labels leave offer keys unchanged',()=>{
  const games=[{slug:'tactical-fps',name:'Tactical FPS'}];
  const offer={game:'tactical-fps',kind:'match_pack',format:'duo',units:1,valid_days:30};
  assert.equal(gameName(offer.game,games),'Tactical FPS');
  assert.equal(gameName('archived-game',[]),'Archived game');
  assert.equal(label('game_sense'),'Game sense');
  assert.equal(label('vod_review'),'VOD review');
  assert.equal(summary(offer,games),'Tactical FPS · Duo · 1 match · 1 hr each · 30 days');
  assert.equal(summary({...offer,kind:'gameplay_review',units:2,turnaround_days:1},games),
    'Tactical FPS · Duo · 2 reviews · 30 days · Feedback within 1 day');
  assert.equal(offer.game,'tactical-fps');
});

test('booking dates are local and exclude both offer validity boundaries',()=>{
  const now=new Date(2026,11,21,19).getTime()/1000;
  const slots=[now-3600,now,now+3600,now+7200,now+86400,now+7*86400];
  const days=slotDays(slots,7,now);
  assert.deepEqual([...days.values()],[[slots[2],slots[3]],[slots[4]]]);
  assert.deepEqual([...slotDays([],30,now)],[]);
});

test('local timezone includes the sign and fractional hours',()=>{
  for (const [offset,value] of [[0,'GMT+0:00'],[-330,'GMT+5:30'],[210,'GMT-3:30'],[-345,'GMT+5:45']]) {
    assert.equal(timezone({getTimezoneOffset:()=>offset}),value);
  }
});
