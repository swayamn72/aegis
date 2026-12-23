// Run through check-market -Test support-decisions on a disposable free-beta database.
// Stays under the default limits of 5 sign-ups an hour and 60 writes a minute.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const db=new URL(process.env.DATABASE_URL);
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS && process.env.AEGIS_TEST_BIN);
const run=randomUUID().slice(0,7);
const cli=(...args)=>execFileSync(process.env.AEGIS_TEST_BIN,args,{windowsHide:true,stdio:'ignore'});
function client(name) {
  let cookie='';
  return async(action,input={},status=200)=>{
    const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...input})});
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();
    assert.ok([status].flat().includes(res.status),name+' '+action+' '+JSON.stringify(input)+
      ' expected '+status+' got '+res.status+' '+(data?.error||''));
    return data;
  };
}
async function account(prefix) {
  const username=prefix+'_'+run, api=client(username);
  await api('register',{username,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
  const history=(input={},status)=>api('support_decisions',{username,...input},status);
  return {username,api,history};
}

const seller=await account('Coach'), buyer=await account('Buyer');
const peer=await account('Reviewer'), outsider=await account('Outsider');
cli('staff-add',peer.username);
const {username}=seller;
const slot=Math.ceil(Date.now()/3600000)*3600+86400;
await seller.api('apply',{game:'VALORANT',language:'English',specialty:'Aim',bio:'Practice',
  achievement:'Finalist',slots:[slot]});
await seller.api('pro_apply',{proof:'Private proof '+run});
const coachId=(await seller.api('mine')).application.id;
const offerId=(await seller.api('offer',{game:'valorant',kind:'session',format:'solo',
  title:'Practice',price:300,units:1})).id;
const requestId=(await buyer.api('request',{coachId,offerId,slot})).id;
await seller.api('respond',{id:requestId,status:'accepted'});

// A booking problem is shared with its subject. The other two are private to
// the reporter, even when a private report names the same booking.
await buyer.api('problem',{requestId,reason:'late',note:'Private note '+run});
await buyer.api('report',{targetId:coachId,reason:'other',note:'Private note '+run});
await seller.api('report',{requestId,reason:'harassment',note:'Private note '+run});
const cases=async()=>(await peer.api('staff_reports')).reports;
const open=await cases();
assert.equal(open.length,3);
const booking=open.find(r=>r.problem);
const general=open.find(r=>!r.problem && !r.request_id);
const named=open.find(r=>!r.problem && r.request_id===requestId);
assert.ok(booking && general && named);

const empty={decisions:[],next:null};
for (const who of [seller,buyer,peer,outsider]) assert.deepEqual(await who.history(),empty);
await client('Guest')('support_decisions',{username},401);
for (const name of [buyer.username,username.toLowerCase()]) {
  await seller.history({username:name},401);
}
await seller.api('support_decisions',{},[400,401]);
for (const before of [0,-1,1.5,'1']) await seller.history({before},400);

// Every target is eligible, so only the reason code can cause these refusals.
const note='Private staff note '+run;
const reject={username,decision:'reject',note};
const hide={username,hidden:true,note};
for (const [op,input,codes] of [
  ['pro_review',reject,['booking','Proof',1]],
  ['listing',hide,['proof','insufficient']],
  ['resolve',{id:booking.id,outcome:'upheld',note},['insufficient','profile']],
  ['resolve',{id:general.id,outcome:'dismissed',note},['booking','conduct']],
]) {
  for (const publicReason of codes) await peer.api('staff_'+op,{...input,publicReason},400);
}
for (const expectedStatus of ['rejected','',null]) {
  await peer.api('staff_pro_review',{...reject,expectedStatus},400);
}
// A decision made from an out-of-date page fails like a missing profile.
const missing=await peer.api('staff_pro_review',{...reject,username:'Missing_'+run},404);
const stale=async expectedStatus=>assert.deepEqual(
  await peer.api('staff_pro_review',{...reject,expectedStatus},404),missing);
await stale('approved');
const log=async()=>(await peer.api('staff_log')).actions
  .filter(a=>a.action!=='staff-add').sort((a,b)=>a.id-b.id);
assert.deepEqual(await log(),[]);
assert.deepEqual((await cases()).map(r=>r.id),open.map(r=>r.id));
assert.equal((await seller.api('mine')).application.pro_status,'pending');

// One entry per audit row, listing what each party should see of it.
const made=[];
async function decide(op,input,publicReason,seen={}) {
  await peer.api('staff_'+op,{note,...input,...(publicReason&&{publicReason})});
  made.push(seen);
}
const own=(kind,reason)=>({seller:{kind,reason,role:'owner'}});
await decide('verify',{username,verified:true});
await decide('verify',{username,verified:false});
await decide('pro_review',{username,decision:'approve'});
// Another reviewer's stale Reject card must not revoke the new approval.
await stale('pending');
assert.equal((await seller.api('mine')).application.pro_status,'approved');
assert.equal((await log()).length,made.length);
await decide('pro_review',{...reject,expectedStatus:'approved'},'proof',own('pro_rejected','proof'));
assert.equal((await seller.api('mine')).application.pro_status,'rejected');
await seller.api('pro_apply',{proof:'New private proof '+run});
await decide('pro_review',{...reject,expectedStatus:'pending'},undefined,own('pro_rejected','other'));
await decide('resolve',{id:booking.id,outcome:'upheld'},'booking',{
  buyer:{kind:'report_upheld',reason:'booking',role:'reporter'},
  seller:{kind:'report_upheld',reason:'booking',role:'subject'},
});
await decide('resolve',{id:general.id,outcome:'dismissed'},'insufficient',{
  buyer:{kind:'report_dismissed',reason:'insufficient',role:'reporter'},
});
await decide('resolve',{id:named.id,outcome:'upheld'},'conduct',{
  seller:{kind:'report_upheld',reason:'conduct',role:'reporter'},
});
await seller.api('problem',{requestId,reason:'late',note:'Private note '+run});
const [reverse]=await cases();
assert.ok(reverse.problem);
// An older staff client sends no reason code.
await decide('resolve',{id:reverse.id,outcome:'dismissed'},undefined,{
  seller:{kind:'report_dismissed',reason:'other',role:'reporter'},
  buyer:{kind:'report_dismissed',reason:'other',role:'subject'},
});
cli('reject',username);
made.push(own('listing_hidden','other'));
// Repeated hides fill the seller's history to 22 entries.
for (const reason of ['profile','conduct','other',...Array(13).fill(undefined)]) {
  await decide('listing',hide,reason,own('listing_hidden',reason||'other'));
}
// Restoring the listing is not listed and does not erase the earlier decisions.
await decide('listing',{...hide,hidden:false});

const actions=await log();
assert.equal(actions.length,made.length);
const expected=who=>made.flatMap((seen,i)=>seen[who]?
  [{id:actions[i].id,at:actions[i].at,...seen[who]}]:[]).reverse();
const mine=expected('seller'), theirs=expected('buyer');
assert.equal(mine.length,22);

// Exact objects also prove that no names, notes, proof or other IDs are returned.
const first=await seller.history();
assert.deepEqual(first.decisions,mine.slice(0,20));
assert.ok(Number.isInteger(first.next));
assert.deepEqual(await seller.history({before:first.next}),{decisions:mine.slice(20),next:null});
assert.deepEqual(await seller.history({before:mine[1].id}),{decisions:mine.slice(2),next:null});
assert.deepEqual(await buyer.history(),{decisions:theirs,next:null});
// A cursor from another account's history only positions the caller's own.
assert.deepEqual(await buyer.history({before:mine[0].id}),{decisions:theirs,next:null});
// Staff see nothing here about decisions they made for others.
for (const who of [peer,outsider]) assert.deepEqual(await who.history(),empty);
await seller.history({username:buyer.username},401);
console.log('Passed support decision privacy, reasons, older clients, account checks and paging.');
