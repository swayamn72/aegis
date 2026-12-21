import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pose, goalTiles, coachPreview, showCoaches, nextAction, weekSummary} from '../web/home.js';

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

const date=new Date(2026,11,21,19);
const player={handle:'Ace',goal:'pro',pace:'focused',time:'evening'};
const task={title:'Drill',minutes:10,start:'19:00'};
const due={title:'Review',due:'2026-12-23',minutes:20};

test('next action prioritizes setup, the nearest scheduled session, training, due homework and discovery',()=>{
  const data={tasks:[task],homework:[due]};
  const slot=date.getTime()/1000;
  const requests=[
    {status:'accepted',slot:slot-1},
    {status:'pending',slot:slot+1},
    {status:'cancelled',slot:slot+2},
    {status:'accepted',offer_kind:'gameplay_review',slot:slot+3},
    {status:'accepted',slot:null},
    {status:'accepted',slot:slot+3600,coach:'Later'},
    {status:'accepted',slot:slot+600,coach:'Nova',title:'Duo'},
  ];
  assert.equal(nextAction({...player,pace:''},data,requests,date).to,'profile');
  const session=nextAction(player,data,requests,date);
  assert.equal(session.to,'sessions');
  assert.equal(session.title,'Duo with Nova');
  assert.equal(nextAction(player,data,requests.slice(0,5),date).to,'week');
  data.tasks=[{...task,done:true}];
  assert.equal(nextAction(player,data,[],date).assignment,due);
  data.homework=[{...due,done:true},{...due,due:'2026-12-24'}];
  assert.equal(nextAction(player,data,[],date).to,'coaches');
  data.homework=[{...due,due:'2026-12-01'}];
  assert.equal(nextAction(player,data,[],date).to,'work');
});

test('weekly activity uses logged tasks across local weekdays and only the known remaining plan',()=>{
  const log={
    '2026-12-20':{tasks:{warmup:5}},
    '2026-12-21':{tasks:{warmup:5,review:10}},
    '2026-12-22':{tasks:{warmup:5}},
  };
  const data={tasks:[{done:true},task],homework:[due,{...due,done:true}]};
  assert.deepEqual(weekSummary({log},data,new Date(2026,11,22)),{done:3,remaining:1,open:1,completed:1});
});
