import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timeLabels,timeMask,validNote,viewState} from '../web/teammates.js';

test('play times preserve all four bits in display order',()=>{
  assert.deepEqual(timeLabels(5),['Mornings','Evenings']);
  assert.deepEqual(timeLabels(10),['Afternoons','Late']);
  for (let mask=0;mask<=15;mask++) assert.equal(timeMask(timeLabels(mask)),mask);
  assert.equal(timeMask(['Late','Late','unknown']),8);
});

test('notes allow 140 Unicode characters and no controls',()=>{
  for (const note of ['', 'Duo tonight?', '🎮'.repeat(140)]) assert.ok(validNote(note));
  for (const note of [null,42,'x'.repeat(141),'a\n','\tb','\r','\0','\x7f','\u0085']) assert.ok(!validNote(note));
});

test('new players edit first and hidden cards keep access to invites',()=>{
  assert.equal(viewState(null),'edit');
  assert.equal(viewState(null,'invites'),'edit');
  assert.equal(viewState({visible:false}),'hidden');
  assert.equal(viewState({visible:false},'invites'),'invites');
  assert.equal(viewState({visible:true}),'matches');
  assert.equal(viewState({visible:true},'edit'),'edit');
});
