// Run only via scripts/check-market.ps1 -Test signin on its disposable server.
// Uses the whole default budget: 5 registrations and 10 login or recovery attempts.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

assert.equal(process.env.AEGIS_PORT,'4198');
const url='http://127.0.0.1:4198/api/market';
const native={native:true};
const tag=()=>'Sign'+randomUUID().slice(0,8);
const signup=(extra={})=>({username:tag(),password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true,...extra});
const email='Player.'+randomUUID().slice(0,12)+'@Example.com';
const shouted=email.toUpperCase();

// Assertion messages name the action only, never credentials or response bodies.
async function api(action,input={},auth={},expected=200) {
  const headers={'content-type':'application/json'};
  if (auth.native) headers['x-aegis-client']='native';
  if (auth.token) headers.authorization='Bearer '+auth.token;
  if (auth.cookie) headers.cookie=auth.cookie;
  const res=await fetch(url,{method:'POST',headers,body:JSON.stringify({action,...input})});
  assert.equal(res.status,expected,action);
  const text=await res.text();
  // The email is a private sign-in alias, so no response or error may repeat it.
  assert.ok(!text.toLowerCase().includes(email.toLowerCase()),action+' leaked the email');
  assert.ok(!/"e_?mail[^"]*"\s*:/i.test(text),action+' returned an email field');
  const body=JSON.parse(text);
  const cookie=res.headers.get('set-cookie')?.split(';')[0];
  if (!auth.native) assert.ok(!body?.token && !body?.refreshToken,action+' exposed a web token');
  return {body,cookie,native:auth.native,token:body?.token};
}
const login=(username,password,auth=native,status=200)=>api('login',{username,password},auth,status);
const recover=(code,newPassword,status=200)=>api('recover',{username:shouted,code,newPassword},native,status);
const signedInAs=async (auth,username)=>
  assert.deepEqual((await api('me',{},auth)).body,{username,verified:false,adult:true});
const signedOut=async auth=>assert.ok((await api('me',{},auth)).body===null,'session still active');

// Sign up with an email. It is not proof of identity, so the account stays unverified.
const player=signup({email});
const web=await api('register',player);
assert.ok(web.cookie);
assert.equal(web.body.username,player.username);
assert.equal(web.body.verified,false);
assert.equal(web.body.adult,true);
const codes=web.body.recoveryCodes;
assert.equal(codes.length,8);
await signedInAs(web,player.username);

// Rejected sign-ups leave nothing behind: both usernames are registered again below.
const legacy=signup();
await api('register',{...legacy,email:'not-an-email'},{},400);
const next=signup({email:shouted});
await api('register',next,{},409);

// Older clients send no email.
const other=await api('register',legacy,native);
assert.equal(other.body.recoveryCodes.length,8);
await signedInAs(other,legacy.username);

// The username and the email in any case open the same account.
const byName=await login(player.username,player.password,{});
assert.ok(byName.cookie);
await signedInAs(byName,player.username);
const byEmail=await login(shouted,player.password);
assert.ok(byEmail.token && byEmail.body.refreshToken);
await signedInAs(byEmail,player.username);
const wrong=await login(shouted,randomUUID(),native,401);

// Public and shared reads. The api helper checks each one for the email.
const card={game:'moba',role:'support',rankBand:'mid',times:15,vibe:'focused',voice:true,mascot:'orange',visible:true};
await api('team_card_save',card,byEmail);
await api('team_card_save',card,other);
assert.equal((await api('team_profile',{tag:player.username},other)).body.profile.tag,player.username);
assert.ok((await api('team_matches',{},other)).body.matches.some(p=>p.tag===player.username));
await api('browse');
await api('explore_posts');
await api('devices',{},byEmail);
await api('recovery_status',{},byEmail);

// Recover with the email in the username field. The code is still required.
const newPassword=randomUUID();
await recover('XXXXX-!!!!!',newPassword,401);
await signedInAs(byEmail,player.username);
const recovered=await recover(codes[0],newPassword);
assert.equal(recovered.body.username,player.username);
await signedInAs(recovered,player.username);
for (const old of [web,byName,byEmail]) await signedOut(old);
assert.equal((await api('recovery_status',{},recovered)).body.remaining,7);
await signedInAs(other,legacy.username);
await login(shouted,player.password,native,401);
const reset=await login(shouted,newPassword);
await signedInAs(reset,player.username);
await recover(codes[0],randomUUID(),401);
await signedInAs(reset,player.username);

// Deleting the account frees the email. An unknown email looks like a wrong password.
assert.equal((await api('delete_account',{username:player.username,password:newPassword},reset)).body.deleted,true);
await signedOut(reset);
await signedOut(recovered);
const unknown=await login(shouted,newPassword,native,401);
assert.equal(unknown.body.error,wrong.body.error);
await api('register',next);
await signedInAs(await login(email.toLowerCase(),next.password),next.username);

console.log('Passed email sign-up, username and email login, privacy, recovery, session invalidation, reset and email reuse.');
