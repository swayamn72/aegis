// Run only through check-market -Test push or the disposable role drill.
// A local stub stands in for Google, Apple and the browser push services.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createDecipheriv,createECDH,createPublicKey,hkdfSync,randomBytes,randomUUID,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';

assert.equal(process.env.AEGIS_PUSH,'fake');
const stubURL=process.env.AEGIS_PUSH_FAKE_URL;
assert.equal(stubURL,'http://127.0.0.1:4197');
const db=process.env.AEGIS_TEST_CHECKOUT_DB;
assert.match(db,/^aegis_check_[0-9a-f]{32}$/);
const drill=process.env.AEGIS_TEST_SQL_USER==='drill_admin';
const sql=query=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-X','-h','127.0.0.1','-p',drill?'55490':'55483','-U',drill?'drill_admin':'aegis_dev',
   '-d',db,'-v','ON_ERROR_STOP=1','-qtAc',query],{encoding:'utf8',windowsHide:true}).trim();

let inbox=[], tokens=0;
const answers=new Map();
const stub=createServer((req,res)=>{
  const parts=[];
  req.on('data',c=>parts.push(c)).on('end',()=>{
    const body=Buffer.concat(parts);
    if (req.url==='/token') {
      tokens++;
      const assertion=new URLSearchParams(body.toString()).get('assertion');
      const [head,claims,sig]=assertion.split('.');
      const key=createPublicKey(JSON.parse(readFileSync(process.env.AEGIS_PUSH_FCM_FILE)).private_key);
      assert.ok(verify('sha256',Buffer.from(head+'.'+claims),key,Buffer.from(sig,'base64url')),'Google can verify the sign-in');
      res.setHeader('content-type','application/json');
      return res.end(JSON.stringify({access_token:'firebase-token',expires_in:3600}));
    }
    const token=req.url.includes('messages:send')?JSON.parse(body).message.token:req.url.split('/').at(-1);
    inbox.push({token,url:req.url,headers:req.headers,body});
    res.statusCode=answers.get(token)??(req.url.startsWith('/web/')?201:200);
    res.end('{}');
  });
});
await new Promise((done,fail)=>stub.once('error',fail).listen(4197,'127.0.0.1',done));

const run=randomUUID().slice(0,6);
const adult={birthDate:'1995-05-05',acceptTerms:true};
function client(native=false) {
  let cookie='',token='';
  return async (action,input={},expected=200)=>{
    const headers={'content-type':'application/json',...(cookie && {cookie}),
      ...(native && {'x-aegis-client':'native'}),...(token && {authorization:'Bearer '+token})};
    const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',headers,body:JSON.stringify({action,...input})});
    const set=res.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    const data=await res.json();
    assert.equal(res.status,expected,action+' '+(data?.error||''));
    if (native && typeof data?.token==='string') token=data.token;
    return data;
  };
}
async function account(name,native) {
  const api=client(native), password=randomUUID();
  await api('register',{username:name,password,...adult,...(native && {label:'Phone'})});
  return Object.assign(api,{tag:name,password,id:sql(`SELECT id FROM account_users WHERE username='${name}'`)});
}
function browser() {
  const ecdh=createECDH('prime256v1'), auth=randomBytes(16), name=randomUUID();
  ecdh.generateKeys();
  return {
    name, device:{platform:'web',token:stubURL+'/web/'+name,p256dh:ecdh.getPublicKey('base64url'),auth:auth.toString('base64url')},
    // The receiving half of RFC 8291, written separately from the server.
    open(body) {
      const salt=body.subarray(0,16), sender=body.subarray(21,21+body[20]);
      assert.equal(body.readUInt32BE(16),4096);
      const secret=Buffer.from(hkdfSync('sha256',ecdh.computeSecret(sender),auth,
        Buffer.concat([Buffer.from('WebPush: info\0'),ecdh.getPublicKey(),sender]),32));
      const key=Buffer.from(hkdfSync('sha256',secret,salt,'Content-Encoding: aes128gcm\0',16));
      const nonce=Buffer.from(hkdfSync('sha256',secret,salt,'Content-Encoding: nonce\0',12));
      const data=body.subarray(21+body[20]), open=createDecipheriv('aes-128-gcm',key,nonce);
      open.setAuthTag(data.subarray(-16));
      const text=Buffer.concat([open.update(data.subarray(0,-16)),open.final()]);
      assert.equal(text.at(-1),2);
      return JSON.parse(text.subarray(0,-1));
    },
  };
}
async function next(token,seconds=9) {
  for (let i=0;i<seconds*10;i++) {
    const at=inbox.findIndex(m=>m.token===token);
    if (at>=0) return inbox.splice(at,1)[0];
    await wait(100);
  }
  assert.fail('No alert for '+token);
}
const queued=who=>sql(`SELECT count(*) FROM push_queue WHERE pending AND account_id='${who.id}'`);
// Longer than a worker pass plus the chat delay.
async function quiet() {
  await wait(7500);
  assert.deepEqual(inbox.map(m=>m.token),[]);
}
function jwt(token,file,header,claims) {
  const [a,b,sig]=token.split('.');
  const read=x=>JSON.parse(Buffer.from(x,'base64url'));
  assert.deepEqual({...header,...read(a)},read(a));
  assert.deepEqual({...claims,...read(b)},read(b));
  assert.ok(verify('sha256',Buffer.from(a+'.'+b),{key:createPublicKey(readFileSync(file)),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')));
  return read(b);
}

try {
  const coach=await account('PushC'+run), player=await account('PushP'+run,true), other=await account('PushO'+run);
  const options=await coach('push_options');
  assert.equal(Buffer.from(options.web,'base64url').length,65);
  assert.ok(options.android && options.ios);
  await client()('push_options',{},401);

  // Only plausible devices, on the kind of sign-in they belong to.
  const web=browser(), phone='android-'+randomUUID(), iphone=randomBytes(32).toString('hex');
  for (const bad of [{},{platform:'web',token:web.device.token},{...web.device,token:'https://example.com/x'},
    {...web.device,token:'http://127.0.0.1:41970/web/x'},{...web.device,p256dh:'AAAA'},{platform:'ios',token:'short'},
    {platform:'android',token:phone}]) await coach('push_register',bad,400);
  await player('push_register',web.device,400);
  await coach('push_register',web.device);
  await player('push_register',{platform:'android',token:phone});
  await player('push_register',{platform:'ios',token:iphone});
  assert.equal((await coach('export')).alert_devices.length,1);
  assert.ok(!JSON.stringify(await coach('export')).includes(web.name),'exports leave out the device address');

  const hour=Math.ceil(Date.now()/3600000)*3600;
  const slots=[1,2,3,4,5].map(d=>hour+d*86400);
  await coach('apply',{game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots});
  const coachId=(await coach('mine')).application.id;
  const offer=await coach('offer',{title:'Aim drills',kind:'weekly_plan',game:'moba',format:'solo',units:2,price:110,focus:['aim']});
  const book=async slot=>(await player('request',{coachId,offerId:offer.id,slot})).id;

  // Browser alert: encrypted, signed, and only to the coach.
  const id=await book(slots[0]);
  const first=await next(web.name), text=web.open(first.body);
  assert.equal(text.title,'New booking request');
  assert.ok(text.body.includes('@'+player.tag) && text.open==='sessions');
  assert.equal(first.headers['content-encoding'],'aes128gcm');
  assert.ok(!first.body.includes(player.tag));
  const [,token,key]=first.headers.authorization.match(/^vapid t=(\S+), k=(\S+)$/);
  assert.equal(key,options.web);
  jwt(token,process.env.AEGIS_PUSH_VAPID_FILE,{alg:'ES256'},{aud:stubURL,sub:'mailto:test@example.com'});
  assert.equal(queued(player),'0');

  // Phone alerts: both of the player's phones, not the coach who answered.
  await coach('respond',{id,status:'accepted'});
  const android=await next(phone), apple=await next(iphone);
  const message=JSON.parse(android.body).message;
  assert.equal(message.notification.title,'Booking confirmed');
  assert.equal(message.data.open,'sessions');
  assert.equal(message.android.notification.channel_id,'updates');
  assert.equal(android.headers.authorization,'Bearer firebase-token');
  assert.equal(JSON.parse(apple.body).aps.alert.title,'Booking confirmed');
  assert.equal(apple.headers['apns-topic'],'app.aegis.play');
  assert.equal(apple.headers['apns-push-type'],'alert');
  jwt(apple.headers.authorization.slice(7),process.env.AEGIS_PUSH_APNS_FILE,{alg:'ES256',kid:'TESTKEY123'},{iss:'TESTTEAM12'});

  // Chat: no message text, one alert for a burst, then at most one a minute.
  for (const word of ['secret one','secret two','secret three']) await player('post',{id,text:word});
  const chat=web.open((await next(web.name)).body);
  assert.equal(chat.title,'New message');
  assert.ok(!JSON.stringify(chat).includes('secret'));
  await player('post',{id,text:'secret four'});
  await quiet();
  assert.equal(sql(`SELECT due-sent_at FROM push_queue WHERE kind='message' AND account_id='${coach.id}'`),'60');

  // Rescheduling tells the other side each time.
  const title=async()=>JSON.parse((await next(phone)).body).message.notification.title;
  sql(`UPDATE push_queue SET pending=false`);
  await coach('unit',{id,op:'cancel'});
  assert.equal(await title(),'Session time cancelled');
  await player('unit',{id,op:'propose',slot:slots[1]});
  assert.equal(web.open((await next(web.name)).body).title,'New time suggested');
  await coach('unit',{id,op:'accept'});
  assert.equal(await title(),'Session scheduled');
  inbox=[];

  // One reminder an hour before, to both people, and none after the time changes.
  sql(`UPDATE coach_requests SET slot=(floor(extract(epoch FROM now())/60)*60+3420)::bigint WHERE id='${id}'`);
  assert.equal(await title(),'Session starting soon');
  assert.equal(web.open((await next(web.name)).body).title,'Session starting soon');
  inbox=[];
  await quiet();

  // Out-of-date alerts are dropped: withdrawn before it was sent.
  sql(`UPDATE push_queue SET pending=false`);
  const drop=sql(`BEGIN; INSERT INTO push_queue(account_id,kind,ref,created,due)
    SELECT '${coach.id}','declined','${id}',extract(epoch FROM now()),0; COMMIT; SELECT 'ok'`);
  assert.equal(drop,'ok');
  await quiet();
  assert.equal(queued(coach),'0');

  // A failing service is retried; an uninstalled app is forgotten.
  answers.set(web.name,503);
  const second=await book(slots[2]);
  await next(web.name);
  assert.equal(queued(coach),'1');
  answers.delete(web.name);
  sql(`UPDATE push_queue SET due=0 WHERE pending`);
  assert.equal(web.open((await next(web.name)).body).title,'New booking request');
  answers.set(phone,404).set(iphone,410);
  await coach('respond',{id:second,status:'declined'});
  await Promise.all([next(phone),next(iphone)]);
  await wait(500);
  assert.equal(sql(`SELECT count(*) FROM push_devices WHERE account_id='${player.id}'`),'0');
  answers.clear();

  // Teammates.
  const card={game:'sports',role:'flex',rankBand:'mid',times:4,vibe:'focused',voice:true,mascot:'blue',visible:true,achievements:[],links:{}};
  await player('push_register',{platform:'android',token:phone});
  await player('team_card_save',card);
  await other('team_card_save',card);
  const invite=await other('team_invite',{recipient:player.tag,note:'secret note'});
  const team=JSON.parse((await next(phone)).body).message;
  assert.equal(team.notification.title,'New teammate request');
  assert.equal(team.data.open,'teammates');
  assert.ok(!JSON.stringify(team).includes('secret'));
  const senderBrowser=browser();
  await other('push_register',senderBrowser.device);
  await player('team_respond',{id:invite.id,status:'accepted'});
  const connected=senderBrowser.open((await next(senderBrowser.name)).body);
  assert.equal(connected.title,'Teammate request accepted');
  assert.equal(connected.open,'team_chats');
  await other('push_unregister',{token:senderBrowser.device.token});
  await other('team_post',{id:invite.id,text:'secret hello'});
  const reply=JSON.parse((await next(phone)).body).message;
  assert.equal(reply.notification.title,'New message');
  assert.equal(reply.data.open,'team_chats');
  assert.ok(!JSON.stringify(reply).includes('secret hello'));

  // Signing out ends alerts on that device, on phones and in browsers.
  inbox=[];
  const third=await book(slots[3]);
  await next(web.name);
  await player('logout');
  await coach('respond',{id:third,status:'accepted'});
  await quiet();
  await coach('logout');
  const again=await account('PushA'+run);
  await again('request',{coachId,offerId:offer.id,slot:slots[4]});
  await quiet();

  // A shared browser follows the new sign-in, and turning alerts off is immediate.
  await other('push_register',web.device);
  assert.equal(sql(`SELECT account_id FROM push_devices WHERE token='${web.device.token}'`),other.id);
  await again('push_unregister',{token:web.device.token});
  assert.equal(sql(`SELECT count(*) FROM push_devices WHERE token='${web.device.token}'`),'1','only the owner can turn it off');
  await other('push_unregister',{token:web.device.token});
  assert.equal(sql(`SELECT count(*) FROM push_devices WHERE token='${web.device.token}'`),'0');
  for (let i=0;i<12;i++) await other('push_register',browser().device);
  assert.equal(sql(`SELECT count(*) FROM push_devices WHERE account_id='${other.id}'`),'10');
  await other('delete_account',{username:other.tag,password:other.password});
  assert.equal(sql(`SELECT count(*) FROM push_devices WHERE account_id='${other.id}'`),'0');
  assert.equal(tokens,1,'the Google token is reused');
  console.log('Alerts passed: Android, iPhone and encrypted browser delivery, wording without message text, chat pacing, reminders, retries, removed apps, sign-out, shared devices and deletion.');
} finally { stub.close(); stub.closeAllConnections(); }
