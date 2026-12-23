// scripts/check-market.ps1 -Test verification-api. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {account,api,browser} from './tryout-fixtures.mjs';

const url='http://127.0.0.1:4198/api/market';
const profile={game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo practice',
  achievement:'Regional finalist',slots:[]};
const offer={kind:'session',title:'Aim practice',game:'valorant',format:'solo',price:300,units:1,valid_days:30};
const passwords={Zoya:randomUUID(),Mira:randomUUID()};
const staff=(...args)=>JSON.parse(execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',args,
  {encoding:'utf8',stdio:'pipe',windowsHide:true}));
const queued=username=>staff('pending').filter(row=>row.username===username).map(row=>row.proof);
const apply=(p,proof,status=200,extra={})=>api(p,'pro_apply',{proof,...extra},status);

// The whole owner view at once, so a change to one status cannot quietly move another.
async function state(p,verified,pro,proof,status='approved') {
  const {accountVerified,application}=await api(p,'mine');
  assert.deepEqual({verified:accountVerified,pro:application.pro_status,proof:application.proof,status:application.status},
    {verified,pro,proof,status});
}
async function noProfile(p,verified) {
  const {accountVerified,application}=await api(p,'mine');
  assert.deepEqual({accountVerified,application},{accountVerified:verified,application:null});
}

try {
  const guest=await browser.newPage();
  const player=await account('Kian');
  // One browser session that moves between two coaches.
  const tab=await browser.newPage();
  const register=username=>api(tab,'register',{username,password:passwords[username],birthDate:'1996-05-05',acceptTerms:true});
  const login=username=>api(tab,'login',{username,password:passwords[username]});

  // Badges are public. The proof and review state are not, for any viewer.
  async function visible(coachId,verified,pro,proof) {
    for (const viewer of [guest,player,tab]) {
      const detail=await api(viewer,'detail',{coachId});
      const directory=await api(viewer,'browse');
      const card=directory.coaches.find(coach=>coach.id===coachId);
      assert.ok(card,'The coach is listed');
      for (const shown of [detail.profile,card]) {
        assert.deepEqual({verified:shown.verified,pro:shown.pro},{verified,pro});
      }
      for (const data of [detail,directory]) {
        const body=JSON.stringify(data);
        for (const hidden of ['"proof"','"pro_status"','"pro_applied_at"','"accountVerified"',proof]) {
          assert.ok(!body.includes(hidden),'Public data omits '+hidden.slice(0,40));
        }
      }
    }
  }

  // Applying needs an account and a published profile. The badge replaces neither.
  await apply(guest,'Ranked profile',401);
  await noProfile(player,false);
  await apply(player,'Ranked profile',409);
  staff('verify','Kian');
  await noProfile(player,true);
  await apply(player,'Ranked profile',409);
  await noProfile(player,true);

  await register('Zoya');
  await api(tab,'apply',profile);
  await api(tab,'offer',offer);
  const coachId=(await api(tab,'mine')).application.id;
  await state(tab,false,'none',null);

  // Limits count code points, not UTF-16 units or bytes. A refused proof changes nothing.
  for (const proof of [undefined,null,7,'',' \n\t ','bad\0proof','a'.repeat(1001),'🏆'.repeat(1001)]) {
    await apply(tab,proof,400);
  }
  await state(tab,false,'none',null);

  // Another account signs in while Zoya's form is open. Both could apply, but neither gets this proof.
  const longest='🏆'.repeat(1000);
  await register('Mira');
  await api(tab,'apply',profile);
  for (const username of ['Zoya','mira',null]) await apply(tab,longest,401,{username});
  await state(tab,false,'none',null);
  await login('Zoya');
  await state(tab,false,'none',null);

  // Exactly 1,000 characters fit after trimming. Pending proof cannot be replaced.
  assert.deepEqual(await apply(tab,' \n'+longest+'\n ',200,{username:'Zoya'}),{status:'pending'});
  await state(tab,false,'pending',longest);
  assert.deepEqual(queued('Zoya'),[longest]);
  await apply(tab,'Replacement',409,{username:'Zoya'});
  await state(tab,false,'pending',longest);
  await visible(coachId,false,false,longest);

  // Pro approval does not grant the account badge.
  staff('pro-approve','Zoya');
  await state(tab,false,'approved',longest);
  await apply(tab,'Replacement',409,{username:'Zoya'});
  await state(tab,false,'approved',longest);
  await visible(coachId,false,true,longest);

  // Rejection keeps the proof for the form. Older clients can resubmit it unchanged without a username.
  staff('pro-reject','Zoya');
  await state(tab,false,'rejected',longest);
  assert.deepEqual(queued('Zoya'),[]);
  await visible(coachId,false,false,longest);
  await apply(tab,' ',400);
  await state(tab,false,'rejected',longest);
  await apply(tab,longest);
  await state(tab,false,'pending',longest);
  assert.deepEqual(queued('Zoya'),[longest]);

  // The account badge does not move the Pro review either way.
  staff('verify','Zoya');
  await state(tab,true,'pending',longest);
  await visible(coachId,true,false,longest);
  staff('pro-reject','Zoya');
  await state(tab,true,'rejected',longest);

  // A staff-hidden profile cannot apply, even with the badge and an earlier proof.
  staff('reject','Zoya');
  await apply(tab,'While hidden',409,{username:'Zoya'});
  await state(tab,true,'rejected',longest,'rejected');
  for (const viewer of [guest,player]) {
    await api(viewer,'detail',{coachId},404);
    assert.ok(!(await api(viewer,'browse')).coaches.some(coach=>coach.id===coachId));
  }
  staff('approve','Zoya');
  const updated='Grand final result and ranked profile';
  await apply(tab,updated,200,{username:'Zoya'});
  await state(tab,true,'pending',updated);
  staff('pro-approve','Zoya');
  await visible(coachId,true,true,updated);
  staff('unverify','Zoya');
  await state(tab,false,'approved',updated);
  await visible(coachId,false,true,updated);

  // Zoya's application never reached Mira. Of two simultaneous submissions, only one is saved.
  await login('Mira');
  await state(tab,false,'none',null);
  const proofs=['First tab','Second tab'];
  const results=await Promise.all(proofs.map(proof=>
    tab.request.post(url,{data:{action:'pro_apply',proof,username:'Mira'}})));
  assert.deepEqual(results.map(r=>r.status()).sort(),[200,409]);
  await state(tab,false,'pending',proofs[results.findIndex(r=>r.status()===200)]);

  console.log('Passed eligibility, proof limits, account switches, pending and approved locks, resubmission, independent badges, private proof and hidden profiles.');
} finally {
  await browser.close();
}
