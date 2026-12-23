// scripts/check-market.ps1 -Test profile-publish. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {account,api,browser,errors} from './tryout-fixtures.mjs';

const url='http://127.0.0.1:4198/api/market';
const first=(Math.floor(Date.now()/3600000)+25)*3600;
const times=(...hours)=>hours.map(hour=>first+hour*3600);
const text={game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo practice',achievement:'Regional finalist'};
const draft={...text,slots:times(0,2)};
const mine=p=>api(p,'mine');
const revision=async p=>(await mine(p)).profileRevision;

async function saved(p,expected) {
  const {application}=await mine(p);
  const actual=Object.fromEntries(Object.keys(expected).map(key=>[key,application[key]]));
  assert.deepEqual(actual,expected);
}
// Exactly one of two simultaneous publishes from the same preview may win.
async function race(p,username,profileRevision,drafts) {
  const results=await Promise.all(drafts.map(data=>
    p.request.post(url,{data:{action:'apply',...data,username,profileRevision}})));
  assert.deepEqual(results.map(r=>r.status()).sort(),[200,409]);
  await saved(p,drafts[results.findIndex(r=>r.status()===200)]);
}

try {
  const p=await account('Zoya');
  const username='Zoya';

  // First publish. A second tab still holding 'new' must not replace the result.
  const empty=await mine(p);
  assert.equal(empty.application,null);
  assert.equal(empty.profileOwner,username);
  assert.equal(empty.profileRevision,'new');
  assert.equal((await api(p,'apply',{...draft,username,profileRevision:'new'})).status,'approved');
  await api(p,'apply',{...draft,bio:'Stale first publish',username,profileRevision:'new'},409);
  await saved(p,draft);
  const original=await mine(p);
  assert.equal(original.profileOwner,username);
  assert.ok(original.profileRevision && typeof original.profileRevision==='string');
  assert.notEqual(original.profileRevision,'new');
  assert.equal(await revision(p),original.profileRevision,'Reading twice gives the same revision');

  // Each public text field counts as a change. An older preview or schedule cannot undo it.
  let current=original.profileRevision;
  let live=draft;
  for (const key of Object.keys(text)) {
    const stale=current;
    live={...live,[key]:'New '+key};
    await api(p,'apply',{...live,username,profileRevision:stale});
    current=await revision(p);
    assert.notEqual(current,stale,key+' changes the revision');
    await api(p,'apply',{...draft,username,profileRevision:stale},409);
    await saved(p,live);
  }
  await api(p,'availability_save',{username,slots:times(9),profileRevision:original.profileRevision},409);
  await saved(p,live);

  // Newer availability survives a stale publish. The returned revision allows the next one.
  const beforeTimes=current;
  live={...live,slots:times(1,4)};
  const result=await api(p,'availability_save',{username,slots:live.slots,profileRevision:beforeTimes});
  assert.deepEqual(result.slots,live.slots);
  assert.notEqual(result.profileRevision,beforeTimes);
  assert.equal(result.profileRevision,await revision(p));
  await api(p,'apply',{...draft,username,profileRevision:beforeTimes},409);
  await api(p,'availability_save',{username,slots:[],profileRevision:beforeTimes},409);
  await saved(p,live);
  live={...live,bio:'Published after the schedule'};
  await api(p,'apply',{...live,username,profileRevision:result.profileRevision});
  await saved(p,live);

  // Older clients send no revision, but their saves still make open previews stale.
  current=await revision(p);
  live={...live,slots:times(3,6)};
  const legacy=await api(p,'availability_save',{username,slots:live.slots});
  assert.ok(!('profileRevision' in legacy));
  await api(p,'apply',{...draft,username,profileRevision:current},409);
  current=await revision(p);
  live={...live,bio:'Saved by an older client'};
  await api(p,'apply',live);
  await api(p,'apply',{...draft,username,profileRevision:current},409);
  await saved(p,live);

  // Offers update the listing time, not the profile being previewed.
  current=await revision(p);
  const offer={kind:'session',title:'Aim practice',game:'valorant',format:'solo',price:300,units:1,valid_days:30};
  const {id}=await api(p,'offer',offer);
  await api(p,'offer',{...offer,id,title:'Ranked coaching',price:400});
  await api(p,'offer_pause',{id,active:false});
  await api(p,'offer_pause',{id,active:true});
  assert.equal(await revision(p),current);
  live={...live,bio:'Published after offer edits'};
  await api(p,'apply',{...live,username,profileRevision:current});
  await saved(p,live);

  // The revision is for the owner only.
  current=await revision(p);
  const coachId=(await mine(p)).application.id;
  const guest=await browser.newPage();
  const detail=await api(guest,'detail',{coachId});
  const directory=await api(guest,'browse');
  assert.equal(detail.profile.bio,live.bio);
  assert.ok(directory.coaches.some(coach=>coach.id===coachId));
  for (const data of [detail,await api(p,'detail',{coachId}),directory]) {
    const body=JSON.stringify(data);
    for (const hidden of ['profileRevision','profileOwner',current]) assert.ok(!body.includes(hidden));
  }

  // Simultaneous publishes, both for a new profile and an existing one.
  const other=await account('Mira');
  await race(other,'Mira','new',[{...draft,bio:'First tab'},{...draft,bio:'Second tab'}]);
  await race(other,'Mira',await revision(other),[{...draft,bio:'Third tab'},{...draft,bio:'Fourth tab'}]);

  // Another account signs in between preview and publish.
  const preview=await mine(other);
  await api(other,'register',{username:'Kian',password:randomUUID(),birthDate:'1996-05-05',acceptTerms:true});
  for (const profileRevision of [preview.profileRevision,'new']) {
    await api(other,'apply',{...draft,username:preview.profileOwner,profileRevision},401);
  }
  await api(other,'apply',{...draft,username:preview.profileOwner},401);
  const switched=await mine(other);
  assert.equal(switched.profileOwner,'Kian');
  assert.equal(switched.profileRevision,'new');
  assert.equal(switched.application,null,'Nothing was published to the new session');
  const untouched=await api(guest,'detail',{coachId:preview.application.id});
  assert.equal(untouched.profile.bio,preview.application.bio);

  // Hidden profiles stay closed, even with a matching revision.
  execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['reject',username],{windowsHide:true});
  current=await revision(p);
  await api(p,'apply',{...draft,username,profileRevision:current},403);
  await api(p,'apply',draft,403);
  await api(p,'availability_save',{username,slots:times(8),profileRevision:current},403);
  await saved(p,{...live,status:'rejected'});

  assert.deepEqual(errors,[]);
  console.log('Passed first, stale and simultaneous publishes, availability conflicts, older clients, offer edits, owner-only revisions, account switch and hidden profiles.');
} finally {
  await browser.close();
}
