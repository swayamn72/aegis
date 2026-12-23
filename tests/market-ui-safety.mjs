// Same AEGIS_UI_* settings as market-ui.mjs. Use a disposable DB and a fresh
// server process with the default five registrations per IP and no other signups.
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium,request} from 'playwright';

const base=process.env.AEGIS_UI_BASE??'http://127.0.0.1:4198';
const adminCmd=process.env.AEGIS_UI_ADMIN;
assert.ok(adminCmd,'AEGIS_UI_ADMIN must run aegis.exe against the disposable database');
const shots=process.env.AEGIS_UI_SHOTS;
if (shots) mkdirSync(shots,{recursive:true});
const snap=async(p,name)=>{ if (shots) await p.screenshot({path:join(shots,`safety-${name}.png`),fullPage:true}); };
const run=randomUUID().slice(0,6);
const coach='Nova'+run, player='Sky'+run, game='Practice '+run;
const headed=process.env.AEGIS_UI_HEADED==='1';
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined,headless:!headed,slowMo:headed?120:0});
const errors=[];
const button=(root,name)=>root.getByRole('button',{name,exact:true});

async function api(client,action,params={},expected=200) {
  const res=await client.post(base+'/api/market',{data:{action,...params}});
  assert.equal(res.status(),expected,action==='register'?'register '+params.username+' on a fresh server':action);
  if (expected===429) assert.match(res.headers()['retry-after'],/^[1-9]\d*$/);
  return res.json();
}

function admin(command) {
  // The operator wrapper takes one quoted command, including any argument.
  let output;
  try { output=execSync(`${adminCmd} "${command}"`,{stdio:'pipe',encoding:'utf8'}); }
  catch { throw new Error('Operator command failed: '+command); }
  // Wrappers may print a banner first. The CLI's JSON starts on its own line.
  const start=output.search(/^[[{]/m);
  if (start<0) throw new Error('Operator command printed no JSON: '+command);
  return JSON.parse(output.slice(start).trim());
}

async function profile(goal,handle) {
  const ctx=await browser.newContext({viewport:{width:393,height:820},timezoneId:'UTC'});
  const p=await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror',e=>errors.push(handle+' '+e.message));
  p.on('dialog',d=>{errors.push('dialog: '+d.message());d.dismiss();});
  await p.goto(base+'/?training');
  for (const value of [goal,'focused','evening']) { await p.click(`input[value=${value}]`); await p.click('#submit'); }
  await p.fill('#handle',handle);
  await p.click('#submit');
  await p.locator('nav [data-view=coaches]').waitFor();
  await p.click('nav [data-view=coaches]');
  await button(p,'Sign in').first().click();
  await button(p,'Create account').click();
  await p.fill('input[name=username]',handle);
  await p.fill('input[name=email]',handle+'@example.test');
  await p.fill('input[name=password]',randomUUID());
  await p.fill('input[name=birthDate]','1995-05-05');
  await p.check('input[name=acceptTerms]');
  await p.getByRole('button',{name:'Create account'}).click();
  await p.getByLabel('I saved them').check();
  await p.locator('.account-form').getByRole('button',{name:'Continue',exact:true}).click();
  await button(p,'Skip for now').click();
  await p.locator('.market-bar').getByText('@'+handle,{exact:true}).waitFor();
  return p;
}

async function registrationLimit() {
  // The two profiles used attempts 1 and 2. Keep their session cookies intact.
  const client=await request.newContext();
  try {
    for (let i=3;i<=6;i++) {
      const body=await api(client,'register',{username:'Limit'+run+i,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true},i===6?429:200);
      if (i===6) assert.equal(body.error,'Too many requests. Please try again later.');
    }
  } finally { await client.dispose(); }
}

async function application(c,slot) {
  const open=async()=>{
    await button(c.locator('.dir-top'),'Coach dashboard').click();
    await button(c.locator('.coach-dashboard'),'Create coach profile').click();
  };
  const key='aegis.coach.'+coach.toLowerCase();
  const fields={game,language:game,specialty:'Aim practice'};
  await open();
  for (const [name,value] of Object.entries(fields)) await c.fill('#coach-'+name,value);
  // A previous edit can already have triggered the debounced save in headed mode.
  await c.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.specialty==='Aim practice',key);
  await c.reload();
  await c.click('nav [data-view=coaches]');
  await open();
  await c.getByText('Draft restored from this device.').waitFor();
  for (const [name,value] of Object.entries(fields)) assert.equal(await c.inputValue('#coach-'+name),value,name);
  await snap(c,'draft-restored');
  await c.fill('#coach-bio','Replay reviews for new players.');
  await c.fill('#coach-achievement','Regional finalist');

  const time=s=>new Date(s*1000).toISOString().slice(0,16);
  await button(c.locator('.profile-editor .pe-form'),'Edit availability').click();
  await c.fill('#coach-slot-0',time(slot));
  await c.click('#coach-add-slot');
  await c.fill('#coach-slot-1',time(slot+7200));
  await button(c,'Preview profile').click();
  await c.getByRole('button',{name:'Publish profile'}).click();
  await c.getByRole('button',{name:'Add offer'}).click();
  await c.fill('input[name=title]','Solo session');
  await c.selectOption('select[name=game]','other');
  await c.fill('input[name=price]','400');
  await c.getByText('This price is saved. Players book for free during beta.').waitFor();
  await c.getByRole('button',{name:'Save offer'}).click();
  await c.getByRole('heading',{name:'Solo session'}).waitFor();
  assert.equal(await c.evaluate(key=>localStorage.getItem(key),key),null,'submitted draft must be removed');

}

async function directory(p) {
  if (await p.locator('.carbon-chat').count()) {
    await button(p,'Back to bookings').click();
    await button(p.locator('.carbon-my-bookings'),'Back').click();
  }
  await button(p.locator('.market-bar'),'Coaches').click();
  await button(p,'Filters').click();
  await p.locator('dialog[open] input[list=dir-language]').fill(game);
  await button(p,'Apply filters').click();
}

async function book(p,slot) {
  await directory(p);
  const card=p.locator('.dir-card').filter({hasText:coach});
  const coachId=await card.getAttribute('data-coach');
  await card.click();
  await button(p.locator('.carbon-coach'),'Choose a time').click();
  assert.equal(await p.locator('.dir-total strong').textContent(),'₹420');
  await p.locator(`input[name=dir-slot][value="${slot}"]`).check();
  await button(p,'Request booking').click();
  await p.getByRole('heading',{name:'Request sent',exact:true}).waitFor();
  const sent=p.locator('#home.sent-open .carbon-sent');
  // This coach isn't verified, and this browser is in UTC.
  assert.ok((await sent.locator('.rs-ticket h3').textContent()).includes(coach));
  assert.equal(await sent.locator('use[href="#i-verified"]').count(),0);
  assert.equal(await sent.locator('time.rs-slot').getAttribute('datetime'),new Date(slot*1000).toISOString());
  const time=new Date(slot*1000).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'UTC'})+' UTC';
  assert.equal((await sent.locator('.rs-slot > span').last().textContent()).replace(/\s+/g,' ').trim(),time.replace(/\s+/g,' '));
  await button(sent,'Explore more coaches').click();
  await p.getByRole('heading',{name:'Find your coach',exact:true}).waitFor();
  assert.equal(await p.locator('#home.sent-open').count(),0);
  return coachId;
}

// The accepted booking is first under Upcoming, so it is already expanded.
async function upcoming(p,id) {
  await p.getByRole('heading',{name:'My bookings',exact:true}).waitFor();
  const card=p.locator('#home.bookings-open .carbon-my-bookings .mb-list > #coach-request-'+id);
  await card.locator('.mb-toggle[aria-expanded=true]').waitFor();
  assert.equal(await card.getAttribute('data-status'),'accepted');
  assert.equal(await p.locator('.mb-tab[aria-pressed=true]').getAttribute('data-tab'),'upcoming');
  assert.equal(await p.locator('.mb-list .mb-panel').count(),1);
  return card;
}

async function openChat(p,id) {
  await button(p.locator('.market-bar'),'Coaches').click();
  await button(p,'My bookings').click();
  await button(await upcoming(p,id),'Open session chat').click();
  await p.getByRole('log').getByText('No messages yet. Say hello and plan your session.').waitFor();
}

async function report(p,id) {
  const menu=p.locator('.session-chat .safety');
  const note='Repeated insults during practice '+run;
  await menu.locator('summary').click();
  for (const result of ['Report sent for review.','You already have an open report for this.']) {
    await menu.getByRole('combobox').selectOption('harassment');
    await menu.getByLabel(/^Note/).fill(note);
    await button(menu,'Review report').click();
    assert.equal(await menu.locator('.safety-review p').textContent(),`Report ${coach} for Harassment?\n${note}`);
    await button(menu,'Send report').click();
    await menu.getByText(result,{exact:true}).waitFor();
  }
  await snap(p,'duplicate-report');
  const rows=admin('reports').filter(r=>r.request_id===id);
  assert.equal(rows.length,1,'one open report for this session');
  const row=rows[0];
  assert.equal(row.reporterName,player);
  assert.equal(row.targetName,coach);
  assert.equal(row.reason,'harassment');
  assert.equal(row.note,note);
  assert.equal(row.status,'open');
  assert.ok(Number.isSafeInteger(row.id)&&row.id>0);
  assert.deepEqual(admin('resolve '+row.id),{id:row.id,status:'resolved',outcome:'dismissed'});
  assert.ok(!admin('reports').some(r=>r.id===row.id),'resolved report still open');
}

async function block(p,c,id,coachId,slot) {
  const menu=p.locator('.session-chat .safety');
  await button(menu,'Block '+coach).click();
  await button(menu,'Block').click();
  await menu.getByText(coach+' blocked.',{exact:true}).waitFor();
  const input=p.locator('#session-chat-input');
  assert.ok(await input.isDisabled());
  assert.ok(await input.isHidden());
  await c.fill('#session-chat-input','This should not arrive');
  await button(c,'Send').click();
  const alert=c.locator('.session-chat').getByRole('alert');
  await alert.waitFor();
  assert.equal(await alert.textContent(),"Messaging isn't available for this session.");
  await snap(c,'message-denied');
  await api(p.request,'post',{id,text:'Also denied'},403);
  assert.deepEqual((await api(p.request,'messages',{id})).messages,[]);

  // The second time is still free. A stale listing must not allow a new request.
  await directory(p);
  await p.getByText('No coaches found').waitFor();
  assert.equal(await p.locator('.dir-card').count(),0);
  const denied=await api(p.request,'request',{coachId,kind:'solo',slot},409);
  assert.equal(denied.error,"This session isn't available.");
  assert.equal((await api(c.request,'mine')).requests.length,1);
  await snap(p,'hidden-coach');
  await button(p.locator('.market-bar'),'Account').click();
  await button(p,'Security & privacy').click();
  await p.locator('.account-safety summary').click();
  await p.locator('.block-list').getByText('@'+coach,{exact:true}).waitFor();

  await button(p.locator('.carbon-account .xp-nav'),'Bookings').click();
  await button(await upcoming(p,id),'Open session chat').click();
  await menu.locator('summary').click();
  await button(menu,'Unblock '+coach).click();
  await button(menu,'Unblock').click();
  await menu.getByText(coach+' unblocked.',{exact:true}).waitFor();
  await input.fill('Ready to practice');
  await button(p,'Send').click();
  await c.getByRole('log').getByText('Ready to practice',{exact:true}).waitFor();
  await c.fill('#session-chat-input','Bring a replay');
  await button(c,'Send').click();
  await p.getByRole('log').getByText('Bring a replay',{exact:true}).waitFor();
  await snap(p,'chat-restored');
  assert.equal(await book(p,slot),coachId);
  const {requests}=await api(c.request,'mine');
  assert.ok(requests.some(r=>r.incoming&&r.player===player&&r.slot===slot&&r.status==='pending'));
}

try {
  const c=await profile('teach',coach);
  const p=await profile('coach',player);
  await registrationLimit();
  const slot=Math.ceil(Date.now()/3600000)*3600+86400;
  await application(c,slot);
  const coachId=await book(p,slot);
  await button(c.locator('.manage-offers'),'Dashboard').click();
  await button(c.locator('.coach-dashboard'),'Pending requests').click();
  await c.getByRole('button',{name:'Accept Solo session for '+player}).click();
  await c.getByText('No pending requests.').waitFor();
  await button(c.locator('.br-filters'),'Active').click();
  await button(c,'Open session chat').click();
  const {requests}=await api(p.request,'mine');
  const accepted=requests.find(r=>r.status==='accepted'&&r.coach===coach&&r.slot===slot);
  assert.ok(accepted);
  assert.equal(accepted.title,'Solo session');
  await openChat(p,accepted.id);
  await report(p,accepted.id);
  await button(p,'Back to bookings').click();
  const booking=await upcoming(p,accepted.id);
  assert.equal(await booking.locator('.mb-name use[href="#i-verified"]').count(),0,'this coach is not verified');
  await button(booking,'Report a problem').click();
  await p.getByRole('radio',{name:'Very late'}).check();
  const note='<b>Missed start</b>';
  await p.locator('.problem-form textarea').fill(note);
  await button(p,'Send report').click();
  await p.getByText('Reported. Staff will review it.',{exact:true}).waitFor();
  await upcoming(p,accepted.id);
  await button(c,'Back to bookings').click();
  // Chat opened on the dashboard. Back restores this specific booking's details.
  await c.locator('.booking-requests #coach-request-'+accepted.id+' .order-body').waitFor();
  await c.getByText(player+' reported a problem: Very late',{exact:true}).waitFor();
  await c.getByText(note,{exact:true}).waitFor();
  await c.locator('.order-problem textarea').fill('Joined after reconnecting');
  await button(c,'Add your side').click();
  await c.getByText('Joined after reconnecting',{exact:true}).waitFor();
  const issue=admin('reports').find(r=>r.request_id===accepted.id);
  assert.equal(issue.response,'Joined after reconnecting');
  assert.equal(admin('resolve '+issue.id+' upheld').outcome,'upheld');
  for (const page of [p,c]) await button(page,'Open session chat').click();
  await p.locator('.session-chat .safety summary').click();
  await block(p,c,accepted.id,coachId,slot+7200);
  assert.deepEqual(errors,[]);
  console.log('Safety UI passed: registration limit, draft restore and removal, report, duplicate, resolution, block and unblock for chat, directory and requests.');
} finally {
  await browser.close();
}
