// Run only through check-market -Test google or the disposable role drill. Never contacts Google.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';

assert.equal(process.env.AEGIS_GOOGLE,'fake');
const db=process.env.AEGIS_TEST_CHECKOUT_DB;
assert.match(db,/^aegis_check_[0-9a-f]{32}$/);
const drill=process.env.AEGIS_TEST_SQL_USER==='drill_admin';
const sql=query=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-X','-h','127.0.0.1','-p',drill?'55490':'55483','-U',drill?'drill_admin':'aegis_dev',
   '-d',db,'-v','ON_ERROR_STOP=1','-qtAc',query],{encoding:'utf8',windowsHide:true}).trim();

const origin='http://127.0.0.1:4198';
const run=randomUUID().slice(0,8);
const adult={birthDate:'1995-05-05',acceptTerms:true};
const secret=()=>randomBytes(32).toString('base64url');
const sha=text=>createHash('sha256').update(text).digest('hex');

function browser(native=false) {
  let cookie='',token='';
  return {
    get token() {return token;},
    async api(action,input={},expected=200) {
      const headers={'content-type':'application/json',...(cookie && {cookie}),
        ...(native && {'x-aegis-client':'native'}),...(token && {authorization:'Bearer '+token})};
      const res=await fetch(origin+'/api/market',{method:'POST',headers,body:JSON.stringify({action,...input})});
      const set=res.headers.get('set-cookie');
      if (set) cookie=set.split(';')[0];
      const data=await res.json();
      assert.equal(res.status,expected,action+' '+(data?.error||''));
      if (native && typeof data?.token==='string') token=data.token;
      if (!native) assert.ok(!data?.token && !data?.refreshToken,'web tokens stay in the cookie');
      return data;
    },
  };
}
const get=path=>fetch(new URL(path,origin),{redirect:'manual'});
async function hop(path) {
  const res=await get(path);
  assert.equal(res.status,303);
  assert.equal(res.headers.get('referrer-policy'),'no-referrer');
  return res.headers.get('location');
}
// Start, choose a pretend Google account and collect the one-time ticket.
async function google(client,purpose,sub,input={}) {
  const binding=secret();
  const {url}=await client.api('google_start',{...input,purpose,binding});
  const callback=await hop(url+'&fake_sub='+sub);
  const back=await hop(callback);
  const ticket=new URL(back,origin).searchParams.get(back.startsWith('/')?'google':'ticket');
  assert.match(ticket,/^[\w-]{43}$/);
  return {binding,ticket,callback,back};
}
const proof=({binding,ticket})=>({binding,ticket});

assert.deepEqual(await browser().api('google_options'),{google:true});

// First visit: no account is made until username, age and terms are given.
const sub='sub-'+run, ada=browser(), name='GoogA'+run;
const first=await google(ada,'signin',sub);
assert.ok(first.back.startsWith('/?google='));
assert.equal(await hop(first.callback),'/?google=failed','a callback works once');
assert.deepEqual(await ada.api('google_finish',proof(first)),{needsAccount:true});
assert.equal(await ada.api('me'),null);
await ada.api('google_register',{...proof(first),...adult,username:name,acceptTerms:false},400);
await ada.api('google_register',{...proof(first),...adult,username:name,birthDate:'2020-01-01'},403);
await ada.api('google_register',{...proof(first),...adult,username:name,binding:secret()},400);
const made=await ada.api('google_register',{...proof(first),...adult,username:name});
assert.equal(made.username,name);
assert.equal(made.recoveryCodes.length,8);
assert.equal((await ada.api('me')).username,name);
await ada.api('google_finish',proof(first),400);
assert.deepEqual((await ada.api('recovery_status')).google,{linked:true,passwordSet:false});
const id=sql(`SELECT id FROM account_users WHERE username='${name}'`);
assert.equal(sql(`SELECT encode(sub_hash,'hex') FROM account_google WHERE account_id='${id}'`),sha(sub),'only a hash is kept');

// Returning visit, and neither half of the proof works alone.
const again=browser(), visit=await google(again,'signin',sub);
await browser().api('google_finish',{ticket:visit.ticket,binding:secret()},400);
await browser().api('google_finish',{ticket:secret(),binding:visit.binding},400);
assert.equal((await again.api('google_finish',proof(visit))).username,name);
await again.api('google_finish',proof(visit),400);

// The app gets its own link back, with bearer and refresh tokens.
const phone=browser(true), tap=await google(phone,'signin',sub);
assert.ok(tap.back.startsWith('app.aegis.play://google?ticket='));
const signed=await phone.api('google_finish',{...proof(tap),label:'iPhone'});
assert.ok(signed.token && signed.refreshToken);
assert.equal((await phone.api('devices')).devices[0].label,'iPhone');

// Cancelled, expired and unknown attempts.
const {url}=await browser().api('google_start',{purpose:'signin',binding:secret()});
assert.equal(await hop(await hop(url+'&cancel=1')),'/?google=failed');
assert.equal(await hop('/auth/google/callback?state='+secret()+'&code=fake.x'),'/?google=failed');
const stale=await google(browser(),'signin',sub);
sql(`UPDATE google_logins SET expires=0 WHERE ticket_hash='\\x${sha(stale.ticket)}'`);
await browser().api('google_finish',proof(stale),400);

// Linking needs a session and the current password.
const password=randomUUID(), bo=browser(), boName='GoogB'+run, boSub='bo-'+run;
const {recoveryCodes}=await bo.api('register',{username:boName,password,...adult});
assert.equal((await bo.api('recovery_status')).google,null);
await browser().api('google_start',{purpose:'link',binding:secret()},401);
await bo.api('google_start',{purpose:'confirm',binding:secret()},409);
await bo.api('google_start',{purpose:'link',binding:secret(),username:boName,password:randomUUID()},403);
const taken=await google(bo,'link',sub,{username:boName,password});
await bo.api('google_finish',proof(taken),409);
const link=await google(bo,'link',boSub,{username:boName,password});
await ada.api('google_finish',proof(link),401);
assert.deepEqual(await bo.api('google_finish',proof(link)),{linked:true});
assert.deepEqual((await bo.api('recovery_status')).google,{linked:true,passwordSet:true});
assert.ok((await bo.api('export')).account.google_linked_at);
await bo.api('google_unlink',{username:boName,google:true},400);
assert.deepEqual(await bo.api('google_unlink',{username:boName,password}),{unlinked:true});
await bo.api('google_finish',proof(await google(bo,'link',boSub,{username:boName,password})));

// A recovery reset removes a link that someone with the old password could have added.
await bo.api('recover',{username:boName,code:recoveryCodes[0],newPassword:randomUUID()});
assert.equal((await bo.api('recovery_status')).google,null);
const gone=browser();
assert.deepEqual(await gone.api('google_finish',proof(await google(gone,'signin',boSub))),{needsAccount:true});

// Suspended accounts stay out.
sql(`UPDATE account_users SET suspended_at=1,suspended_reason='Test' WHERE username='${boName}'`);
sql(`INSERT INTO account_google(account_id,sub_hash,linked_at) SELECT id,'\\x${sha(boSub)}',1 FROM account_users WHERE username='${boName}'`);
const barred=browser();
await barred.api('google_finish',proof(await google(barred,'signin',boSub)),403);

// Confirming with Google replaces the password on that session, for ten minutes.
await ada.api('delete_account',{username:name,google:true},403);
const wrong=await google(ada,'confirm','someone-'+run);
await ada.api('google_finish',proof(wrong),403);
assert.deepEqual(await ada.api('google_finish',proof(await google(ada,'confirm',sub))),{confirmed:true});
await again.api('delete_account',{username:name,google:true},403);
const fresh=(await ada.api('recovery_regenerate',{username:name,google:true})).recoveryCodes;
assert.equal(fresh.length,8);
sql(`UPDATE account_sessions SET google_confirmed_at=google_confirmed_at-601 WHERE google_confirmed_at IS NOT NULL`);
await ada.api('delete_account',{username:name,google:true},403);

// A recovery code sets a real password and keeps the original Google sign-in.
const chosen=randomUUID();
await ada.api('recover',{username:name,code:fresh[0],newPassword:chosen});
assert.deepEqual((await ada.api('recovery_status')).google,{linked:true,passwordSet:true});
await browser().api('login',{username:name,password:chosen});

// Deletion by Google confirmation really removes the account and its link.
await ada.api('google_finish',proof(await google(ada,'confirm',sub)));
assert.equal((await ada.api('delete_account',{username:name,google:true})).deleted,true);
assert.equal(sql(`SELECT (SELECT count(*) FROM account_users WHERE id='${id}')+(SELECT count(*) FROM account_google WHERE account_id='${id}')`),'0');
const back=browser();
assert.deepEqual(await back.api('google_finish',proof(await google(back,'signin',sub))),{needsAccount:true});
console.log('Passed Google sign-up, sign-in, app return, linking, recovery, suspension, confirmation and deletion.');
