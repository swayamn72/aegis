// Run with scripts/check-market.ps1 -Test training-sync on its disposable server.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'playwright';

const baseURL='http://127.0.0.1:4198';
const first=await request.newContext({baseURL});
const second=await request.newContext({baseURL});
const credentials={username:'Sync'+randomUUID().slice(0,8),password:randomUUID()};

async function api(client,path,data,headers) {
  const method=path==='market'?'POST':data?'PUT':'GET';
  const res=await client.fetch('/api/'+path,{method,data,headers});
  assert.equal(res.status(),200,method+' '+path);
  return res.json();
}

async function guest(client,handle) {
  const profile=await api(client,'profile',{handle,goal:'coach',pace:'focused',time:'evening'});
  const data={week:{goal:handle},homework:[{title:handle}]};
  const {revision}=await api(client,'training',{revision:null,data});
  return {profile,data,revision};
}

async function check(client,expected) {
  const [profile,training]=await Promise.all([api(client,'profile'),api(client,'training')]);
  assert.deepEqual(profile,expected.profile);
  assert.deepEqual(training.data,expected.data);
  assert.equal(training.revision,expected.revision);
}

try {
  const original=await guest(first,'GuestOne');
  await api(first,'market',{action:'register',...credentials,birthDate:'1995-05-05',acceptTerms:true});
  await check(first,original);

  const other=await guest(second,'GuestTwo');
  await api(second,'market',{action:'login',...credentials});
  await check(second,original);
  const profile=await api(second,'profile',{...original.profile,handle:'Shared'});
  const data={...original.data,week:{goal:'Practice together'}};
  const {revision}=await api(second,'training',{revision:original.revision,data});
  await check(first,{profile,data,revision});
  const stale=await first.put('/api/training',{data:{revision:original.revision,data:{}}});
  assert.equal(stale.status(),409);
  await api(second,'market',{action:'logout'});
  await check(second,other);
  await api(first,'market',{action:'logout'});
  await check(first,original);

  const native={'x-aegis-client':'native'};
  const {token}=await api(second,'market',{action:'login',...credentials},native);
  const headers={...native,Authorization:'Bearer '+token};
  assert.deepEqual((await api(second,'training',undefined,headers)).data,data);
  assert.deepEqual(await api(second,'profile',undefined,headers),profile);
  await api(second,'market',{action:'delete_account',...credentials},headers);
  assert.deepEqual((await api(second,'training',undefined,headers)).data,other.data);
  await check(second,other);
  console.log('Training sync passed: two browsers, shared edits, stale save, guest restoration, bearer and deletion.');
} finally {
  await first.dispose();
  await second.dispose();
}
