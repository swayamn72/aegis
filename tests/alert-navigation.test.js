import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Exercise the real worker with in-memory windows. No browser permission or provider.
const source=readFileSync(new URL('../web/sw.js',import.meta.url),'utf8');
async function tap(open,paths=[]) {
  const events={}, calls=[];
  const clients={
    matchAll:async()=>paths.map(path=>({
      url:'https://example.test'+path,
      postMessage:data=>calls.push(['send',path,data.open]),
      focus:()=>calls.push(['focus',path]),
    })),
    openWindow:path=>calls.push(['open',path]),
  };
  runInNewContext(source,{URL,self:{addEventListener:(name,fn)=>{events[name]=fn;},clients}});
  let done;
  events.notificationclick({
    notification:{data:{open},close:()=>calls.push(['close'])},
    waitUntil:task=>{done=task;},
  });
  await done;
  return calls;
}

test('alert clicks preserve the Inbox destinations in both new and existing windows',async()=>{
  for (const open of ['teammates','team_chats','sessions']) {
    assert.deepEqual(await tap(open),[['close'],['open','/?open='+open]]);
    for (const path of ['/#marketplace','/?training','/index.html']) {
      assert.deepEqual(await tap(open,[path]),[['close'],['send',path,open],['focus',path]]);
    }
  }
  assert.deepEqual(await tap('unknown'),[['close'],['open','/?open=sessions']]);
});

test('a help page cannot receive an app alert on behalf of the Inbox',async()=>{
  assert.deepEqual(await tap('teammates',['/privacy.html']),[['close'],['open','/?open=teammates']]);
  assert.deepEqual(await tap('team_chats',['/grievance.html','/']),
    [['close'],['send','/','team_chats'],['focus','/']]);
});

test('an open app gets an Inbox refresh signal without names, text or a navigation command',async()=>{
  const handlers={},messages=[];
  const app={url:'https://example.test/',focused:true,postMessage:data=>messages.push({...data})};
  const clients={matchAll:async()=>[app]};
  runInNewContext(source,{URL,self:{addEventListener:(name,fn)=>{handlers[name]=fn;},clients}});
  for (const open of ['teammates','team_chats','sessions']) {
    let done;
    handlers.push({data:{json:()=>({open,title:'Private name',body:'Private detail'})},waitUntil:p=>{done=p;}});
    await done;
  }
  assert.deepEqual(messages,[{inboxChanged:true},{inboxChanged:true}]);
});
