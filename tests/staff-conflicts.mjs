// Run through check-market -Test staff-conflicts on a disposable free-beta database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const db=new URL(process.env.DATABASE_URL);
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS && process.env.AEGIS_TEST_BIN);
const run=randomUUID().slice(0,7);
async function reviewer(prefix) {
  let cookie='';
  const username=prefix+'_'+run;
  const api=async(action,input={},status=200)=>{
    const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...input})});
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();
    assert.ok([status].flat().includes(res.status),username+' '+action+' expected '+status+' got '+res.status+' '+(data.error||''));
    return data;
  };
  await api('register',{username,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
  execFileSync(process.env.AEGIS_TEST_BIN,['staff-add',username],{windowsHide:true,stdio:'ignore'});
  return {username,api};
}

const seller=await reviewer('Coach'), buyer=await reviewer('Buyer'), peer=await reviewer('Reviewer');
const slot=Math.ceil(Date.now()/3600000)*3600+86400;
await seller.api('apply',{game:'VALORANT',language:'English',specialty:'Aim',bio:'Practice',
  achievement:'Finalist',slots:[slot,slot+3600]});
const proof='Private application '+run;
await seller.api('pro_apply',{proof});
const coachId=(await seller.api('mine')).application.id;
const offerId=(await seller.api('offer',{game:'valorant',kind:'session',format:'solo',
  title:'Practice',price:300,units:1})).id;
const requestId=(await buyer.api('request',{coachId,offerId,slot})).id;
await seller.api('respond',{id:requestId,status:'accepted'});
const pending=(await buyer.api('request',{coachId,offerId,slot:slot+3600})).id;
async function bookingState(expected) {
  const {requests}=await buyer.api('mine');
  assert.equal(requests.find(r=>r.id===requestId).status,'accepted');
  assert.equal(requests.find(r=>r.id===pending).status,expected);
}
await buyer.api('problem',{requestId,reason:'late',note:'Waiting'});
await buyer.api('report',{targetId:coachId,reason:'other',note:'General report'});
const reports=async who=>(await who.api('staff_reports')).reports;
const cases=await reports(peer);
assert.equal(cases.length,2);
assert.ok(cases.some(item=>item.problem && item.request_id===requestId));
assert.ok(cases.some(item=>!item.problem && !item.request_id));

const log=async()=>(await peer.api('staff_log')).actions.filter(a=>a.action!=='staff-add');
const username=seller.username.toUpperCase();
const note='Checked the evidence';
const state=async(verified,pro,status)=>{
  const {accountVerified,application}=await seller.api('mine');
  assert.deepEqual([accountVerified,application.pro_status,application.status,application.proof],
    [verified,pro,status,proof]);
};
// Resolve the target account even when the submitted tag uses different casing.
const verify={username,verified:true,note};
const hide={username,hidden:true,note};
const approve={username,decision:'approve',note};
await seller.api('staff_verify',verify,403);
await seller.api('staff_listing',hide,403);
await seller.api('staff_pro_review',approve,403);
await seller.api('staff_pro_review',{...approve,decision:'reject'},403);
// A party gets exactly the response for a report that does not exist.
const missing=await peer.api('staff_resolve',{id:2**40,outcome:'upheld',note},404);
assert.equal(missing.error,'Open report not found.');
for (const item of cases) {
  for (const who of [buyer,seller]) {
    for (const outcome of ['upheld','dismissed']) {
      assert.deepEqual(await who.api('staff_resolve',{id:item.id,outcome,note},404),missing);
    }
  }
}
for (const [op,input] of [['verify',verify],['listing',hide],['pro_review',approve],
  ['resolve',{id:cases[0].id,outcome:'upheld'}]]) {
  for (const value of [undefined,' \n\t ','x'.repeat(501)]) {
    await peer.api('staff_'+op,{...input,note:value},400);
  }
}
await state(false,'pending','approved');
await bookingState('pending');
assert.deepEqual(await reports(peer),cases);
assert.deepEqual(await log(),[]);
for (const who of [buyer,seller,peer]) {
  assert.equal((await who.api('staff_account',{username})).conflict,who===seller);
  const application=(await who.api('staff_pros')).pros.find(p=>p.id===coachId);
  assert.equal(application.conflict,who===seller);
  // Both cases involve buyer and seller, so neither may see them in the queue.
  const queue=await who.api('staff_reports');
  assert.deepEqual(queue,{reports:who===peer?cases:[],next:null});
  for (const item of queue.reports) assert.equal(item.conflict,false);
}

const decide=async(action,input)=>peer.api('staff_'+action,{...input,note:'  '+note+'  '});
await decide('verify',verify);
await seller.api('staff_verify',{...verify,verified:false},403);
await state(true,'pending','approved');
await decide('listing',hide);
await seller.api('staff_listing',{...hide,hidden:false},403);
await state(true,'pending','rejected');
await bookingState('cancelled');
await decide('listing',{...hide,hidden:false});
await decide('pro_review',approve);
await seller.api('staff_pro_review',{...approve,decision:'reject'},403);
await state(true,'approved','approved');
await bookingState('cancelled');
for (const item of cases) {
  const outcome=item.problem?'dismissed':'upheld';
  await decide('resolve',{id:item.id,outcome});
  for (const who of [peer,seller]) {
    assert.deepEqual(await who.api('staff_resolve',{id:item.id,outcome,note},404),missing);
  }
}
assert.deepEqual(await reports(peer),[]);
const actions=await log();
assert.deepEqual(actions.map(a=>a.action).sort(),['approve','pro-approve','reject','resolve','resolve','verify']);
for (const a of actions) {
  assert.equal(a.staff_name,peer.username);
  assert.equal(a.target_id,coachId);
  assert.equal(a.target_name,seller.username);
  if (a.action!=='resolve') assert.equal(a.detail,note);
}
for (const item of cases) {
  const expected='Report #'+item.id+' '+(item.problem?'dismissed':'upheld')+' · '+note;
  assert.equal(actions.filter(a=>a.detail===expected).length,1);
}
// Race two valid decisions with the reporter's attempt. Only the successful
// independent reviewer and their exact reason should be recorded.
const other=await reviewer('Other');
await seller.api('report',{requestId,reason:'other',note:'Second perspective'});
const [item]=await reports(peer);
const decisions=[
  {who:peer,outcome:'upheld',note:'Evidence confirmed'},
  {who:other,outcome:'dismissed',note:'Evidence inconclusive'},
];
const results=await Promise.all([...decisions.map(({who,outcome,note})=>
  who.api('staff_resolve',{id:item.id,outcome,note},[200,404])),
  seller.api('staff_resolve',{id:item.id,outcome:'upheld',note},404)]);
assert.deepEqual(results[2],missing);
const winners=decisions.filter((_,i)=>results[i].status==='resolved');
assert.equal(winners.length,1);
const [winner]=winners;
const resolved=(await log()).filter(a=>a.detail?.startsWith('Report #'+item.id+' '));
assert.equal(resolved.length,1);
assert.equal(resolved[0].staff_name,winner.who.username);
assert.equal(resolved[0].target_name,buyer.username);
assert.equal(resolved[0].detail,'Report #'+item.id+' '+winner.outcome+' · '+winner.note);
console.log('Passed staff self-review, both report parties, concurrent independent decisions and audit reasons.');
