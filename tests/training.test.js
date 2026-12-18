import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openTraining, snapshot, toggleTask, changePlan, recordTurn, addHomework, roll} from '../web/training.js';
const profile={time:'evening',pace:'focused',goal:'coach'};
const sun=new Date(2026,11,20,22);
const mon=new Date(2026,11,21,0,1);

test('complete, undo and roll over a personal goal at local Monday',()=>{
  const state=openTraining(null,profile,sun);
  state.week.goal='Warm up';
  for (const task of snapshot(state,sun).tasks) toggleTask(state,task.id,sun);
  assert.equal(snapshot(state,sun).weekCount,1);
  assert.equal(state.log['2026-12-20'].minutes,45);
  toggleTask(state,'warmup',sun);
  assert.equal(snapshot(state,sun).weekCount,0);
  toggleTask(state,'warmup',sun);
  changePlan(state,{minutes:20},true,sun);
  roll(state,mon);
  assert.equal(snapshot(state,mon).settings.minutes,45);
  assert.equal(state.week.goal,'');
  assert.equal(snapshot(state,mon).weekCount,0);
  assert.equal(state.log['2026-12-20'].minutes,45);
});

test('profile edits preserve intentional preferences and valid records',()=>{
  const state=openTraining(null,profile,sun);
  changePlan(state,{minutes:60,days:2},false,sun);
  assert.throws(()=>changePlan(state,{minutes:0},false,sun));
  assert.throws(()=>changePlan(state,{start:'25:70'},false,sun));
  const loaded=openTraining(structuredClone(state),{...profile,time:'morning',pace:'casual'},sun);
  assert.equal(loaded.settings.start,'08:00');
  assert.equal(loaded.settings.minutes,60);
  assert.equal(loaded.settings.days,2);
});

test('quota counts new threads, permits follow-ups, and survives a reload',()=>{
  const state=openTraining(null,profile,sun);
  const post=(s,id)=>recordTurn(s,id,'hi',{text:'hello'});
  for (const id of ['a','b','c']) post(state,id);
  const loaded=openTraining(structuredClone(state),profile,sun);
  assert.throws(()=>post(loaded,'d'));
  for (let i=1;i<6;i++) post(loaded,'a');
  assert.throws(()=>post(loaded,'a'));
  roll(loaded,mon);
  post(loaded,'d');
  assert.equal(loaded.threads.length,1);
});

test('coach templates stay separate from accepted homework and cannot be imported twice',()=>{
  const state=openTraining(null,profile,sun);
  addHomework(state,{id:'a'},true);
  addHomework(state,{id:'b'},false);
  assert.throws(()=>addHomework(state,{id:'b'},false));
  assert.deepEqual(snapshot(state,sun).homework.map(h=>h.id),['b']);
});
