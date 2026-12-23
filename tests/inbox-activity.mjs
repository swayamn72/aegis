// Only via scripts/check-market.ps1 -Test inbox-activity, on its own disposable database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

assert.equal(process.env.AEGIS_PORT,'4198');
const url=new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');
assert.ok(!process.env.AEGIS_PAYMENTS && process.env.AEGIS_TEST_BIN);
assert.match(url.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
// PGPASSWORD comes from the wrapper. Keep the credential out of argv.
const psql=sql=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-h',url.hostname,'-p',url.port,'-U',process.env.AEGIS_TEST_SQL_USER||decodeURIComponent(url.username),
    '-d',url.pathname.slice(1),'-v','ON_ERROR_STOP=1','-tAc',sql],{stdio:'pipe',encoding:'utf8'}).trim();

function client() {
  let cookie='';
  return async (action,params={},expected=200)=>{
    const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...params})});
    const set=res.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    const data=await res.json();
    assert.equal(res.status,expected,action+' '+(data?.error||''));
    return data;
  };
}

const run=randomUUID().slice(0,8);
async function account(prefix) {
  const api=client(),login={username:prefix+'_'+run,password:randomUUID()};
  await api('register',{...login,birthDate:'1995-05-05',acceptTerms:true});
  return {api,login,tag:login.username};
}

const allowed=['username','verified','adult','staff','mascot','pro','inboxActivity'];
async function flag(who,expected,why) {
  const me=await who.api('me');
  assert.equal(Object.hasOwn(me,'inboxActivity'),expected,why);
  if (expected) assert.equal(me.inboxActivity,true,why);
  assert.deepEqual(Object.keys(me).filter(k=>!allowed.includes(k)),[],'me has no counts, names or IDs');
}
// The hint must always agree with what the Inbox itself lists.
async function activity(who,expected,why) {
  await flag(who,expected,why);
  const {incoming}=await who.api('team_invites'),{chats}=await who.api('team_chats');
  assert.equal(incoming.length>0 || chats.some(c=>c.unread),expected,why+' (Inbox lists)');
}

const owner=await account('Owner'),pal=await account('Pal'),mate=await account('Mate'),mod=await account('Mod');
execFileSync(process.env.AEGIS_TEST_BIN,['staff-add',mod.tag],{stdio:'pipe',windowsHide:true});
const card={game:'moba',role:'flex',rankBand:'mid',times:5,vibe:'focused',voice:true,mascot:'blue',visible:true};
for (const who of [owner,pal,mate]) await who.api('team_card_save',card);

// The owner has activity from `other` now. Hiding that player must clear it, and showing them restore it.
async function hiddenPlayers(other,what) {
  await activity(owner,true,what);
  for (const [from,to] of [[owner,other],[other,owner]]) {
    await from.api('block',{target:to.tag});
    await activity(owner,false,what+' blocked by '+from.tag);
    await from.api('unblock',{target:to.tag});
    await activity(owner,true,what+' unblocked by '+from.tag);
  }
  await mod.api('staff_suspend',{username:other.tag,reason:'Test '+run});
  await activity(owner,false,what+' from a suspended player');
  await mod.api('staff_unsuspend',{username:other.tag,note:'Test '+run});
  await other.api('login',other.login);
  await activity(owner,true,what+' after reinstatement');
}

assert.equal(await client()('me'),null);
await activity(owner,false,'empty Inbox');

// Requests: only a live incoming one counts.
const request=await pal.api('team_invite',{recipient:owner.tag,note:'Duo?'});
await activity(pal,false,'sent only');
await hiddenPlayers(pal,'pending request');
const age=days=>assert.equal(psql(`UPDATE team_invites SET created=created+${days*86400} WHERE id='${request.id}'`),'UPDATE 1');
age(-15);
await activity(owner,false,'expired request');
age(15);
await activity(owner,true,'live request');

const adult=value=>assert.equal(psql(`UPDATE account_users SET adult_confirmed_at=${value} WHERE username='${owner.tag}'`),'UPDATE 1');
adult('NULL');
await flag(owner,false,'age not confirmed');
await owner.api('team_invites',{},403);
adult('created_at');
await activity(owner,true,'age confirmed');

await owner.api('team_respond',{id:request.id,status:'declined'});
await activity(owner,false,'declined request');
await activity(pal,false,'silently declined request');

// Chats: only an unread latest message from the other player counts.
const {id}=await mate.api('team_invite',{recipient:owner.tag});
await activity(owner,true,'second request');
await owner.api('team_respond',{id,status:'accepted'});
for (const who of [owner,mate]) await activity(who,false,'accepted without messages');
await mate.api('team_post',{id,text:'Ready?'});
await activity(owner,true,'unread message');
await activity(mate,false,'own latest message');
await owner.api('team_post',{id,text:'Yes'});
await activity(owner,false,'replied, so own message is latest');
await activity(mate,true,'unread reply');
await mate.api('team_messages',{id});
await activity(mate,false,'read reply');
await mate.api('team_post',{id,text:'Go'});
await hiddenPlayers(mate,'unread chat');

// Fifty newer quiet chats push the unread one out of the team_chats window.
const future=Math.floor(Date.now()/1000)+86400;
psql(`WITH seeds AS (
    INSERT INTO account_users(id,username,username_key,password_hash,created_at,adult_confirmed_at)
    SELECT gen_random_uuid()::text,'Seed_'||n||'_${run}','seed_'||n||'_${run}','$argon2id$fixture',1,1
    FROM generate_series(1,50) n RETURNING id)
  SELECT count(*) FROM seeds`);
psql(`INSERT INTO team_invites(id,sender,recipient,status,created,decided,last_at)
  SELECT gen_random_uuid()::text,s.id,o.id,'accepted',1,1,${future}
  FROM account_users s CROSS JOIN account_users o
  WHERE s.username LIKE 'Seed%${run}' AND o.username='${owner.tag}'`);
assert.equal((await owner.api('team_chats')).chats.length,50);
await activity(owner,false,'unread chat outside the recent window');
assert.equal(psql(`UPDATE team_invites SET last_at=1 WHERE last_at=${future}`),'UPDATE 50');
await activity(owner,true,'unread chat back in the recent window');

await owner.api('team_messages',{id});
await activity(owner,false,'read chat');
await activity(mod,false,'uninvolved account');
await owner.api('logout');
assert.equal(await owner.api('me'),null);
console.log('Passed Inbox activity: requests, chats, blocks, suspension, expiry, age, recent window and privacy.');
