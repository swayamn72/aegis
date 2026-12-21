import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import {enter,glide,wave,cheer} from '../web/motion.js';

const element=(box)=>({played:[],animate(frames,options){this.played.push({frames,options});},getBoundingClientRect:()=>box});
afterEach(()=>{delete globalThis.matchMedia;});

test('screens slide in and finish quickly at their normal position',()=>{
  const a=element(), b=element();
  enter([a,b],'forward');
  for (const {played:[{frames,options}]} of [a,b]) {
    assert.deepEqual(frames.at(-1),{opacity:1,transform:'none'});
    assert.ok(options.duration<=300);
  }
});

test('an avatar starts exactly where its smaller copy was',()=>{
  const face=element({left:20,top:100,width:72});
  glide(face,{left:50,top:400,width:36});
  assert.equal(face.played[0].frames[0].transform,'translate(30px,300px) scale(0.5)');
});

test('nothing moves for reduced motion, old browsers or missing elements',()=>{
  enter({});
  enter(undefined);
  glide(undefined,{width:1});
  globalThis.matchMedia=()=>({matches:true});
  const el=element({left:0,top:0,width:10});
  enter(el,'up');
  glide(el,{left:5,top:5,width:5});
  wave(el);
  cheer(el);
  assert.equal(el.played.length,0);
});
