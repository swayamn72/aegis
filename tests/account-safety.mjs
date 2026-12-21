// scripts/check-market.ps1 -Test account-safety on a fresh server. No direct database access.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const url='http://127.0.0.1:4198/api/market';
// A larger test-server login budget also exercises remote revocation across several sessions.
const extended=Number(process.env.AEGIS_LOGIN_PER_15_MIN)>=24;
const tag=()=> 'SafeX'+randomUUID().slice(0,8);
const signup=()=>({username:tag(),password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});

// Keep credentials and responses out of assertion messages.
async function api(action,input={},auth={},expected=200) {
  const headers={'content-type':'application/json'};
  if (auth.native) headers['x-aegis-client']='native';
  if (auth.token) headers.authorization='Bearer '+auth.token;
  if (auth.cookie) headers.cookie=auth.cookie;
  const res=await fetch(url,{method:'POST',headers,body:JSON.stringify({action,...input})});
  if (expected) assert.equal(res.status,expected,action);
  if (res.status===429) assert.match(res.headers.get('retry-after')||'',/^[1-9]\d*$/);
  const body=await res.json();
  const cookie=res.headers.get('set-cookie')?.split(';')[0];
  if (!auth.native) assert.ok(!body?.token && !body?.refreshToken);
  else assert.ok(!cookie);
  return {status:res.status,body,cookie,native:auth.native,token:body?.token};
}
const native={native:true};
const refresh=(refreshToken,status)=>api('refresh',{refreshToken},native,status);
const signedOut=async auth=>assert.ok((await api('me',{},auth)).body===null);
const count=async (auth,n)=>assert.deepEqual((await api('recovery_status',{},auth)).body,{remaining:n,google:null});
const devices=async auth=>(await api('devices',{},auth)).body.devices;
function codesOf({body:{recoveryCodes:codes}}) {
  assert.equal(codes.length,8);
  assert.equal(new Set(codes).size,8);
  assert.ok(codes.every(code=>/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(code)));
  return codes;
}

// Seven login/recovery attempts and three refresh attempts fit the default IP budget.
const original=signup(), {username}=original;
const web=await api('register',original);
assert.ok(web.cookie);
const codes=codesOf(web);
await count(web,8);
await api('recovery_status',{}, {},401);
const newPassword=randomUUID();
const recover=(code,status=200)=>api('recover',{username:username.toUpperCase(),code,newPassword},native,status);
const bad=await recover('XXXXX-!!!!!',401);
assert.equal(bad.body.error,"That code didn't work.");
await count(web,8);
const phone=await recover(codes[0].toLowerCase().replace('-','  '));
assert.ok(phone.token && phone.body.refreshToken && !phone.body.recoveryCodes);
await count(phone,7);
await signedOut(web);
await api('login',original,{},401);
await recover(codes[0],401);
const race=await Promise.all([recover(codes[1],0),recover(codes[1],0)]);
assert.deepEqual(race.map(r=>r.status).sort(),[200,401]);
const winner=race.find(r=>r.status===200);
await signedOut(phone);
await count(winner,6);
assert.equal((await devices(winner)).length,1);
await api('recovery_regenerate',{},winner,400);
await api('recovery_regenerate',{password:original.password},winner,403);
await count(winner,6);
const fresh=codesOf(await api('recovery_regenerate',{password:newPassword},winner));
await count(winner,8);
await recover(codes[2],401);
const exported=(await api('export',{},winner)).body;
assert.deepEqual(Object.keys(exported.recovery).sort(),['created','remaining']);
assert.equal(exported.recovery.remaining,8);
assert.ok(Number.isSafeInteger(exported.recovery.created));
const file=JSON.stringify(exported);
assert.ok(![...codes,...fresh,winner.body.refreshToken,'code_hash','token_hash'].some(secret=>file.includes(secret)));

// The wrong old code already charged one attempt. Password prompts share the same counter.
for (let i=0;i<4;i++) await api('recovery_regenerate',{password:randomUUID()},winner,403);
await api('recovery_regenerate',{password:newPassword},winner,429);
if (extended) {
  await recover(fresh[0],429);
  await refresh(phone.body.refreshToken,401);
  await api('refresh',{refreshToken:winner.body.refreshToken},{},401);
}
const [current]=await devices(winner);
assert.ok(current.current && current.label && current.created<=current.lastUsed);
const rotated=await refresh(winner.body.refreshToken,200);
assert.ok(rotated.token && rotated.token!==winner.token);
assert.ok(rotated.body.refreshToken && rotated.body.refreshToken!==winner.body.refreshToken);
await signedOut(winner);
const [updated]=await devices(rotated);
assert.equal(updated.family,current.family);
assert.equal(updated.created,current.created);
assert.ok(updated.lastUsed>=current.lastUsed);
await refresh(winner.body.refreshToken,401);
await signedOut(rotated);
await refresh(rotated.body.refreshToken,401);

const one=await api('register',{...signup(),label:'Android phone'},native);
const second=signup();
const two=await api('register',second,native);
const [device]=await devices(one);
assert.equal(device.label,'Android phone');
await api('device_revoke',{family:device.family},two);
assert.equal((await devices(one)).length,1);
await api('device_revoke',{family:device.family},one);
await signedOut(one);
if (extended) {
  await refresh(one.body.refreshToken,401);
  const browser=await api('login',second);
  const other=await api('login',second,native);
  assert.ok(other.body.refreshToken);
  assert.equal((await devices(browser)).length,2);
  const [remote]=await devices(other).then(rows=>rows.filter(d=>d.current));
  await api('device_revoke',{family:remote.family},browser);
  await signedOut(other);
  await refresh(other.body.refreshToken,401);
  assert.equal((await devices(browser)).length,1);
  await api('logout_all',{},browser);
  await signedOut(browser);
  await refresh(two.body.refreshToken,401);
} else await api('logout_all',{},two);
await signedOut(two);
const last=signup();
const third=await api('register',last,native);
await api('logout',{},third);
await signedOut(third);
if (extended) {
  await refresh(third.body.refreshToken,401);
  const closing=await api('login',last,native);
  await api('delete_account',{password:last.password},closing);
  await refresh(closing.body.refreshToken,401);
  const held=await api('recover',{username:last.username,code:codesOf(third)[0],newPassword},{},401);
  const unknown=await api('recover',{username:tag(),code:codes[0],newPassword},{},401);
  assert.equal(held.body.error,bad.body.error);
  assert.equal(unknown.body.error,bad.body.error);
}
console.log('Passed recovery, racing spends, regeneration, shared limiter, export, rotation, replay and sign-out.');
