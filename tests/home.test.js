import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pose, goalTiles, coachPreview, showCoaches} from '../web/home.js';

test('blue Aegi sleeps from 23:00 until 05:00 local time',()=>{
  for (const hour of [23,0,4]) assert.equal(pose('blue',hour),'./aegi-sleep.webp');
  for (const hour of [5,12,22]) assert.equal(pose('blue',hour),'./aegi-play.webp');
});

test('other mascot choices keep their colour day and night',()=>{
  for (const mascot of ['red','orange','yellow']) {
    for (const hour of [1,13]) assert.equal(pose(mascot,hour),'./aegi-'+mascot+'.png');
  }
});

test('tiles keep onboarding copy and map icons and highlight by value, independent of order',()=>{
  const options=['teach','coach','teammates','pro'].map(value=>({
    value,label:'Label '+value,detail:'Detail '+value,icon:'onboarding',
  }));
  const tiles=goalTiles(options,'coach');
  assert.deepEqual(tiles.map(t=>t.icon),[
    './icon-teach.webp','./icon-coaching.webp','./icon-teammates.webp','./icon-pro.webp',
  ]);
  for (const [i,tile] of tiles.entries()) {
    assert.equal(tile.label,options[i].label);
    assert.equal(tile.detail,options[i].detail);
    assert.equal(tile.selected,tile.value==='coach');
  }
  assert.equal(goalTiles(options,'teach').filter(t=>t.selected)[0].value,'teach');
  assert.ok(goalTiles(options,'unknown').every(t=>!t.selected));
});

test('coach previews show only offered prices, earned ratings and real badges',()=>{
  const coach={tag:'A_B',verified:true,solo:1400,team:900,reviewCount:12,rating:'4.9'};
  assert.deepEqual(coachPreview(coach),{
    tag:'A_B',initials:'AB',verified:true,fee:'From ₹900',stars:'★ 4.9',
  });
  const fresh=coachPreview({...coach,verified:false,reviewCount:0,team:0});
  assert.equal(fresh.verified,false);
  assert.equal(fresh.stars,'');
  assert.equal(fresh.fee,'From ₹1,400');
  assert.equal(coachPreview({...coach,solo:0}).fee,'From ₹900');
  assert.equal(coachPreview({...coach,solo:0,team:0}).fee,'');
});

test('browse waits for paint and leaves empty, offline and stale previews hidden',async t=>{
  const frames=[];
  globalThis.requestAnimationFrame=fn=>frames.push(fn);
  globalThis.document={createElement:()=>({append(){},setAttribute(){}})};
  t.after(()=>{
    delete globalThis.requestAnimationFrame;
    delete globalThis.document;
  });
  let cards,opened=false;
  const previews={replaceChildren(...items){cards=items;}};
  const section={querySelector:()=>previews};
  for (const result of [[],null,[{tag:'Late'}],[{tag:'Current'}]]) {
    const calls=[];
    const leave=showCoaches(section,async (...args)=>{
      calls.push(args);
      if (!result) throw new Error('offline');
      return {coaches:result};
    },()=>{opened=true;});
    frames.shift()();
    assert.equal(calls.length,0);
    const pending=frames.shift()();
    if (result?.[0]?.tag==='Late') leave();
    await pending;
    assert.deepEqual(calls,[['browse',{limit:3}]]);
    assert.equal(section.hidden,result?.[0]?.tag!=='Current');
  }
  assert.equal(cards.length,1);
  cards[0].onclick();
  assert.equal(opened,true);
});
