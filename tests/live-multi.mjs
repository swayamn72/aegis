// Run through scripts/check-market.ps1 -Test live-multi: two instances, one database,
// one AEGIS_TICKET_SECRET. Chat posted on either instance reaches sockets on the other.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';

assert.match(new URL(process.env.DATABASE_URL).pathname,/^\/aegis_check_[a-f0-9]{32}$/);
const [A,B]=['http://127.0.0.1:4198','http://127.0.0.1:4196'];
const admin=(op,name)=>execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',[op,name],{stdio:'pipe'});

function client(base) {
  let cookie='';
  return async(action,params={})=>{
    const res=await fetch(base+'/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...params})});
    const set=res.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    return {status:res.status,body:await res.json()};
  };
}
async function account(base,name) {
  const api=client(base);
  assert.equal((await api('register',{username:name,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true})).status,200);
  return api;
}
async function socket(base,ticket) {
  const ws=new WebSocket(base.replace('http','ws')+'/api/live');
  const signal=AbortSignal.timeout(7000);
  await once(ws,'open',{signal});
  ws.send(ticket);
  assert.equal((await once(ws,'message',{signal}))[0].data,'ready');
  return ws;
}
const refresh=ws=>once(ws,'message',{signal:AbortSignal.timeout(7000)}).then(([m])=>m.data);

// Sessions are in PostgreSQL, so either instance accepts either cookie.
const coach=await account(A,'MultiCoach');
const player=await account(B,'MultiPlayer');
const slot=Math.ceil(Date.now()/3600000)*3600+86400;
assert.equal((await coach('apply',{game:'Practice',language:'English',specialty:'Aim',bio:'Drills',
  achievement:'Club finalist',evidence:'Proof',solo:300,team:0,slots:[slot]})).status,200);
admin('approve','MultiCoach');
const coachId=(await player('browse')).body.coaches[0].id;
assert.equal((await player('request',{coachId,kind:'solo',slot})).status,200);
const {id}=(await coach('mine')).body.requests[0];
assert.equal((await coach('respond',{id,status:'accepted'})).status,200);

// A ticket minted on one instance is accepted by the other (shared HMAC secret).
const playerSocket=await socket(A,(await player('ticket',{id})).body.ticket);
const coachSocket=await socket(B,(await coach('ticket',{id})).body.ticket);

// Coach posts through A; the player's socket is also on A, the coach's on B.
let p=refresh(playerSocket), c=refresh(coachSocket);
assert.equal((await coach('post',{id,text:'from A'})).status,200);
assert.deepEqual(await Promise.all([p,c]),['refresh','refresh']);
// Player posts through B; both sockets hear it via LISTEN/NOTIFY.
p=refresh(playerSocket); c=refresh(coachSocket);
assert.equal((await player('post',{id,text:'from B'})).status,200);
assert.deepEqual(await Promise.all([p,c]),['refresh','refresh']);
const texts=(await client(A)('messages',{id})).status;
assert.equal(texts,401);
assert.deepEqual((await player('messages',{id})).body.messages.map(m=>m.text),['from A','from B']);

// Tickets are single-use across instances; a replay on either instance fails.
const ticket=(await player('ticket',{id})).body.ticket;
(await socket(B,ticket)).close();
const replay=new WebSocket(B.replace('http','ws')+'/api/live');
await once(replay,'open',{signal:AbortSignal.timeout(7000)});
replay.send(ticket);
const [first]=await Promise.race([once(replay,'message'),once(replay,'close')]);
assert.notEqual(first?.data,'ready','replayed ticket accepted on the same instance');
replay.close();
// The other instance refuses it too: the used nonce is recorded in the shared database.
const cross=new WebSocket(A.replace('http','ws')+'/api/live');
await once(cross,'open',{signal:AbortSignal.timeout(7000)});
cross.send(ticket);
const [other]=await Promise.race([once(cross,'message'),once(cross,'close')]);
assert.notEqual(other?.data,'ready','used ticket accepted on the other instance');
cross.close(); playerSocket.close(); coachSocket.close();
console.log('Passed two-instance chat: shared sessions, cross-instance tickets, LISTEN/NOTIFY fan-out both ways, replay refused on both instances.');
