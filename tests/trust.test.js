import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewNotice,starState} from '../web/offers.js';
import {confirmation} from '../web/staff.js';

test('blind notice formats the server deadline in seconds',()=>{
  const end=1800000000;
  assert.equal(reviewNotice(end,s=>new Date(s*1000).toISOString()),
    'Your review is saved. Reviews appear when both of you have written one, or on 2027-01-15T08:00:00.000Z.');
});

test('five named radio options highlight through the one checked star',()=>{
  for (const invalid of [undefined,0,-1,1.5,6,'5']) {
    assert.ok(starState(invalid).every(s=>!s.checked && !s.filled));
  }
  for (let rating=1;rating<=5;rating++) {
    const stars=starState(rating);
    assert.deepEqual(stars.map(s=>s.label),['1 star','2 stars','3 stars','4 stars','5 stars']);
    assert.deepEqual(stars.filter(s=>s.checked).map(s=>s.value),[rating]);
    assert.deepEqual(stars.map(s=>s.filled),stars.map(s=>s.value<=rating));
  }
});

test('only upholding a report needs confirmation',()=>{
  assert.match(confirmation('Upheld','Sky'),/@Sky\? A seller no-show reported by the buyer on a booking .*180 days/);
  assert.equal(confirmation('Dismissed','Sky'),'');
});
