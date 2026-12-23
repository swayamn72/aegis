// Run through check-market -Test support-privacy on a disposable free-beta database.
// Staff who are a party to a case must not see its staff side anywhere.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const db=new URL(process.env.DATABASE_URL);
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS && process.env.AEGIS_TEST_BIN);
const run=randomUUID().slice(0,7);

async function account(prefix,staff) {
  let cookie='';
  const username=prefix+'_'+run;
  const api=async(action,input={},status=200)=>{
    const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...input})});
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();
    assert.equal(res.status,status,username+' '+action+' '+(data?.error||''));
    return data;
  };
  await api('register',{username,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
  if (staff) execFileSync(process.env.AEGIS_TEST_BIN,['staff-add',username],{windowsHide:true,stdio:'ignore'});
  return {username,api};
}

// Five accounts is the default hourly registration limit.
const reporter=await account('StaffBuyer',true), target=await account('StaffCoach',true);
const peer=await account('Independent',true);
const player=await account('Player'), coach=await account('Coach');
const team=[reporter,target,peer], everyone=[...team,player,coach];

// Collect privacy failures so one run lists every leaking view.
const failures=[];
function check(label,actual,expected) {
  try { assert.deepEqual(actual,expected); }
  catch { failures.push(label+': expected '+JSON.stringify(expected)+', got '+JSON.stringify(actual)); }
}

const slot=Math.ceil(Date.now()/3600000)*3600+86400;
async function sell(who,slots) {
  await who.api('apply',{game:'VALORANT',language:'English',specialty:'Aim',bio:'Practice',
    achievement:'Finalist',slots});
  who.id=(await who.api('mine')).application.id;
  who.offer=(await who.api('offer',{game:'valorant',kind:'session',format:'solo',
    title:'Practice',price:300,units:1})).id;
}
await sell(target,[slot,slot+3600]);
await sell(coach,[slot+7200]);
async function book(buyer,seller,time) {
  const {id}=await buyer.api('request',{coachId:seller.id,offerId:seller.offer,slot:time});
  await seller.api('respond',{id,status:'accepted'});
  return id;
}
const problem=(key,from,to,requestId,reason,outcome)=>({key,from,to,requestId,reason,outcome,problem:true});
const general=(key,from,to,reason,outcome)=>({key,from,to,requestId:null,reason,outcome,problem:false});
const cases=[
  problem('both staff',reporter,target,await book(reporter,target,slot),'no_show','upheld'),
  general('both staff private',reporter,target,'harassment','dismissed'),
  problem('staff target',player,target,await book(player,target,slot+3600),'no_show','upheld'),
  problem('ordinary',player,coach,await book(player,coach,slot+7200),'late','dismissed'),
  general('staff reporter private',reporter,coach,'other','upheld'),
];
const mine=async(who,id)=>(await who.api('mine')).requests.find(r=>r.id===id);
for (const c of cases) {
  c.evidence='Evidence '+c.key+' '+run;
  c.response=c.problem?'Reply '+c.key+' '+run:null;
  c.note='Decision '+c.key+' '+run;
  if (c.problem) {
    await c.from.api('problem',{requestId:c.requestId,reason:c.reason,note:c.evidence});
    const received=(await mine(c.to,c.requestId)).problem;
    await c.to.api('problem_response',{id:received.id,response:c.response});
  } else {
    await c.from.api('report',{targetId:c.to.id,reason:c.reason,note:c.evidence});
  }
}

const involves=(c,who)=>c.from===who||c.to===who;
const visible=who=>cases.filter(c=>!involves(c,who));
const ids=rows=>rows.map(r=>r.id).sort((a,b)=>a-b);
const count=(rows,test)=>rows.filter(test).length;

// Independent staff see the exact evidence.
const queue=(await peer.api('staff_reports')).reports;
assert.equal(queue.length,cases.length);
for (const c of cases) {
  const row=queue.find(r=>r.note===c.evidence);
  assert.ok(row,c.key+' is missing from the independent queue');
  c.id=row.id;
  assert.deepEqual([row.reporterName,row.targetName,row.reason,row.response,row.request_id,row.problem,row.conflict],
    [c.from.username,c.to.username,c.reason,c.response,c.requestId,c.problem,false]);
  assert.equal(row.order?.title??null,c.problem?'Practice':null);
}

// Participants keep their own booking problem and reply. Private reports stay private.
for (const c of cases.filter(c=>c.problem)) {
  const received=(await mine(c.to,c.requestId)).problem;
  assert.deepEqual([received.id,received.reason,received.note,received.response],
    [c.id,c.reason,c.evidence,c.response]);
  assert.ok(received.respondedAt);
  const sent=await mine(c.from,c.requestId);
  assert.equal(sent.reported,true);
  assert.equal(sent.problem,null);
}
for (const c of cases.filter(c=>!c.problem)) {
  assert.ok(!JSON.stringify(await c.to.api('mine')).includes(c.evidence),c.key+' reached its target');
}

// Compare every staff view with only the cases that viewer is independent of.
async function views(stage,resolved) {
  for (const who of team) {
    const seen=visible(who), label=stage+' · '+who.username+' · ';
    const open=c=>!resolved, upheld=c=>resolved&&c.outcome==='upheld';
    const reports=await who.api('staff_reports');
    check(label+'queue',ids(reports.reports),ids(seen.filter(open)));
    check(label+'queue cursor',reports.next,null);
    const overview=await who.api('staff_overview');
    check(label+'overview open',overview.openReports,count(seen,open));
    const log=await who.api('staff_log');
    const line=c=>'Report #'+c.id+' '+c.outcome+' · '+c.note;
    const expected=rows=>resolved?rows.map(line).sort():[];
    const details=rows=>rows.filter(a=>a.action==='resolve').map(a=>a.detail).sort();
    check(label+'log',details(log.actions),expected(seen));
    const output=[reports,overview,log];
    for (const subject of everyone) {
      const at=label+'account '+subject.username+' ';
      const detail=await who.api('staff_account',{username:subject.username});
      const against=seen.filter(c=>c.to===subject);
      check(at+'reports',ids(detail.reports),ids(seen.filter(c=>involves(c,subject))));
      check(at+'history',details(detail.history),expected(against));
      check(at+'open',detail.openReports,count(against,open));
      check(at+'upheld',detail.upheldReports,count(against,upheld));
      check(at+'no-shows',detail.upheldNoShows,count(against,c=>upheld(c)&&c.reason==='no_show'));
      const {accounts}=await who.api('staff_accounts',{query:subject.username});
      check(at+'search open',accounts.find(a=>a.username===subject.username)?.openReports,count(against,open));
      output.push(detail,accounts);
    }
    // Catch the same text under any other field.
    const text=JSON.stringify(output);
    for (const c of cases.filter(c=>involves(c,who))) {
      for (const field of ['evidence','response','note']) {
        if (c[field]) check(label+c.key+' '+field+' leaked',text.includes(c[field]),false);
      }
    }
  }
}
await views('open',false);

// A party who guesses the ID cannot decide a hidden case or learn that it exists.
const own={outcome:'dismissed',note:'Own case'};
const missing=await peer.api('staff_resolve',{id:2**40,...own},404);
for (const c of cases) {
  for (const who of [reporter,target].filter(w=>involves(c,w))) {
    assert.deepEqual(await who.api('staff_resolve',{id:c.id,...own},404),missing);
  }
}
assert.deepEqual((await peer.api('staff_reports')).reports.map(r=>r.id),queue.map(r=>r.id));

// A party to other cases is still independent on the ordinary one.
for (const c of cases) {
  c.staff=c.key==='ordinary'?reporter:peer;
  await c.staff.api('staff_resolve',{id:c.id,outcome:c.outcome,note:c.note});
}
await views('resolved',true);
const {actions}=await peer.api('staff_log');
for (const c of cases) {
  const row=actions.find(a=>a.detail==='Report #'+c.id+' '+c.outcome+' · '+c.note);
  assert.ok(row,c.key+' is missing from the audit log');
  assert.deepEqual([row.action,row.staff_name,row.target_name],['resolve',c.staff.username,c.to.username]);
}
for (const who of everyone) {
  const text=JSON.stringify(await who.api('mine'));
  for (const c of cases) check(who.username+' mine shows staff note for '+c.key,text.includes(c.note),false);
}

// Decisions about a staff member's own account keep the reviewer's note private from them.
for (const subject of [reporter,target]) {
  const note='Badge review '+subject.username;
  await peer.api('staff_verify',{username:subject.username,verified:true,note});
  for (const who of team) {
    const log=(await who.api('staff_log')).actions;
    const {history}=await who.api('staff_account',{username:subject.username});
    for (const [name,rows] of [['log',log],['history',history]]) {
      const label='self decision · '+who.username+' · '+name+' note on '+subject.username;
      // The row itself may stay, without the note.
      if (who===subject) check(label,JSON.stringify(rows).includes(note),false);
      else check(label,rows.filter(a=>a.action==='verify' && a.detail===note).length,1);
    }
  }
}

assert.equal(failures.length,0,failures.length+' privacy failures:\n'+failures.join('\n'));
console.log('Passed support privacy for reporter and target staff, independent review, audit and participant replies.');
