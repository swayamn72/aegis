import {carbonLayout} from './carbon-layout.mjs';
// Only via scripts/check-market.ps1 -Test support-ui, on an isolated disposable database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const db=new URL(process.env.DATABASE_URL);
const secret='PRIVATE-staff-note', proof='PRIVATE-pro-proof', complaint='PRIVATE-complaint';
const root=p=>p.locator('.carbon-account');
const press=(p,label)=>button(root(p),label).click();
const help=p=>p.locator('#ac-help');
const rows=p=>p.locator('.ac-decisions > li');
const toggle=p=>button(help(p),'Decisions and appeals');
const summary=list=>list.map(d=>[d.kind,d.reason,d.role].join('/'));

async function openHelp(p) {
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await press(p,'Help & policies');
}
async function decisions(p,username) {
  const page=await api(p,'support_decisions',{username});
  for (const d of page.decisions) assert.deepEqual(Object.keys(d).sort(),['at','id','kind','reason','role']);
  return page;
}
function safe(text,...names) {
  for (const hidden of [secret,proof,complaint,...names]) {
    assert.ok(!text.toLowerCase().includes(hidden.toLowerCase()),'Private text shown: '+hidden);
  }
}
function hold() {
  let release;
  const wait=new Promise(done=>{release=done;});
  return {wait,release};
}

try {
  const coach=await account('SupCoach'), player=await account('SupPlayer'), staff=await account('SupStaff');
  execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['staff-add','SupStaff'],{windowsHide:true});

  const slot=Math.ceil(Date.now()/3600000)*3600+7200;
  await api(coach,'apply',{game:'Arena',language:'English',specialty:'Aim',bio:'Practice',achievement:'Finalist',slots:[slot]});
  const coachId=(await api(coach,'mine')).application.id;
  assert.match(coachId,/^[a-f0-9-]{36}$/);
  const {id:offerId}=await api(coach,'offer',{game:'moba',kind:'session',format:'solo',title:'Aim practice',units:1,price:300});
  await api(coach,'pro_apply',{proof});
  const {id:requestId}=await api(player,'request',{coachId,offerId,slot});
  await api(coach,'respond',{id:requestId,status:'accepted'});

  // Two private complaints, then one booking problem that the coach can see.
  for (const [action,input,outcome,publicReason] of [
    ['report',{targetId:coachId,reason:'other'},'dismissed','insufficient'],
    ['report',{requestId,reason:'harassment'},'upheld','conduct'],
    ['problem',{requestId,reason:'late'},'upheld','booking'],
  ]) {
    await api(player,action,{...input,note:complaint});
    const {reports}=await api(staff,'staff_reports');
    assert.equal(reports.length,1);
    await api(staff,'staff_resolve',{id:reports[0].id,outcome,note:secret,publicReason});
  }
  const listing={username:'SupCoach',note:secret};
  await api(staff,'staff_pro_review',{username:'SupCoach',decision:'reject',note:secret,publicReason:'proof'});
  await api(staff,'staff_listing',{...listing,hidden:true,publicReason:'proof'},400);
  await api(staff,'staff_listing',{...listing,hidden:true,publicReason:'profile'});
  await api(staff,'staff_listing',{...listing,hidden:false});
  await api(staff,'staff_listing',{...listing,hidden:true});

  const own=await decisions(coach,'SupCoach'), filed=await decisions(player,'SupPlayer');
  assert.deepEqual(summary(own.decisions),['listing_hidden/other/owner','listing_hidden/profile/owner',
    'pro_rejected/proof/owner','report_upheld/booking/subject']);
  assert.deepEqual(summary(filed.decisions),['report_upheld/booking/reporter','report_upheld/conduct/reporter',
    'report_dismissed/insufficient/reporter']);
  assert.equal(own.next,null);
  safe(JSON.stringify([own,filed]),'SupCoach','SupPlayer','SupStaff',coachId,requestId);
  const {actions}=await api(staff,'staff_log');
  const problemAudit=actions.find(a=>a.action==='resolve').id;
  assert.deepEqual(own.decisions.map(d=>d.id),
    [...actions.filter(a=>['reject','pro-reject'].includes(a.action)).map(a=>a.id),problemAudit]);
  assert.deepEqual(filed.decisions.map(d=>d.id),actions.filter(a=>a.action==='resolve').map(a=>a.id));

  // A page left open by another account must not read this account's history.
  for (const input of [{},{username:'SupPlayer'},{username:'SupCoach',before:0}]) {
    const res=await coach.request.post(base+'api/market',{data:{action:'support_decisions',...input}});
    assert.ok(res.status()>=400 && res.status()<500,'Rejected '+JSON.stringify(input));
    assert.equal((await res.json()).decisions,undefined);
  }
  const guest=await fetch(base+'api/market',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({action:'support_decisions',username:'SupCoach'})});
  assert.equal(guest.status,401);

  await openHelp(staff);
  await toggle(staff).click();
  await help(staff).getByText('No decisions yet.').waitFor();

  await openHelp(player);
  await toggle(player).click();
  await rows(player).nth(2).waitFor();
  await carbonLayout(player,root(player),'37-Help-and-appeals');
  assert.deepEqual(await rows(player).locator('strong').allTextContents(),
    ['Your report was upheld','Your report was upheld','Your report was dismissed']);
  await help(player).getByText('There wasn’t enough evidence to uphold the report.').waitFor();
  safe(await help(player).innerHTML(),'SupCoach','SupStaff',coachId,requestId);

  const asked=[], handlers=[];
  await coach.route('**/api/market',async route=>{
    const body=route.request().postDataJSON();
    if (body.action!=='support_decisions') return route.continue();
    asked.push(body);
    const handler=handlers.shift();
    return handler?handler(route):route.continue();
  });
  await openHelp(coach);
  assert.deepEqual(asked,[],'Decisions load only on demand');
  assert.deepEqual(await help(coach).locator('a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),
    ['grievance','terms','rules','privacy','refunds'].map(slug=>'./'+slug+'.html'));

  // Fail once, then check the loading state before the real response.
  const slow=hold();
  handlers.push(route=>route.abort(),async route=>{await slow.wait;await route.continue();});
  await toggle(coach).click();
  await help(coach).getByText('Could not reach the marketplace.').waitFor();
  await button(help(coach),'Try again').click();
  await help(coach).getByText('Loading decisions…').waitFor();
  slow.release();
  await rows(coach).nth(3).waitFor();
  assert.deepEqual(await rows(coach).locator('strong').allTextContents(),['Coach profile hidden','Coach profile hidden',
    'Pro status declined or removed','A booking problem reported about you was upheld']);
  assert.deepEqual(await rows(coach).locator('p').allTextContents(),['We can’t share further details about this decision.',
    'Some profile details need to be corrected.','We couldn’t confirm the proof provided.','The booking terms weren’t met.']);
  assert.ok(await button(help(coach),'Show more').isHidden());
  safe(await help(coach).innerHTML(),'SupPlayer','SupStaff',coachId,requestId);

  for (const [index,{id}] of own.decisions.entries()) {
    const row=rows(coach).nth(index), link=row.locator('a');
    assert.ok((await row.locator('small').textContent()).endsWith('Reference '+id));
    assert.equal(await link.evaluate(a=>a.href),base+'grievance.html');
    assert.equal(await link.getAttribute('target'),'_blank');
    assert.equal(await link.getAttribute('rel'),'noopener');
    assert.equal(await link.getAttribute('aria-label'),'Ask for a review of decision '+id);
  }
  assert.equal((await coach.request.get(base+'grievance.html')).status(),200);

  for (const [width,height,side] of [[320,720,'narrow'],[390,844,'mobile'],[740,360,'landscape'],[1440,900,'desktop']]) {
    await coach.setViewportSize({width,height});
    await coach.evaluate(()=>document.fonts.ready);
    assert.ok(await coach.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1,'No overflow at '+width);
    const last=rows(coach).last().locator('a');
    for (const control of [toggle(coach),last]) {
      await control.focus();
      const area=await control.boundingBox(), nav=await root(coach).locator('.xp-nav').boundingBox();
      assert.ok(area.height>=44,'Touch target at '+width);
      assert.ok(area.y>=0 && area.y+area.height<=nav.y+1,'Clear of the navigation at '+width);
    }
    if (shots) await coach.screenshot({path:join(shots,'Support-decisions-'+side+'.png'),animations:'disabled'});
  }

  // Seed enough CLI history for a second page without spending the write limit.
  execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
      '-v','ON_ERROR_STOP=1','-c',`INSERT INTO staff_actions(staff_name,action,target_id,target_name,detail,at)
        SELECT 'cli','reject',id,username,'${secret}',floor(extract(epoch FROM now()))
        FROM account_users CROSS JOIN generate_series(1,25) WHERE id='${coachId}'`],
    {stdio:'pipe',windowsHide:true});

  // Collapse and reopen while the first response is held. It must not reach the new list.
  const late=hold();
  const stale=route=>late.wait.then(()=>route.fulfill({json:{next:null,decisions:[
    {id:999999,at:1,kind:'pro_rejected',reason:'proof',role:'owner'}]}}));
  handlers.push(stale);
  await toggle(coach).click();
  assert.equal(await rows(coach).count(),0);
  await toggle(coach).click();
  await help(coach).getByText('Loading decisions…').waitFor();
  await toggle(coach).click();
  await toggle(coach).click();
  await rows(coach).nth(19).waitFor();
  const arrived=()=>coach.waitForResponse(res=>res.request().postData()?.includes('support_decisions'));
  async function settle(response) {
    await (await response).finished();
    await coach.evaluate(()=>new Promise(done=>setTimeout(done,50)));
  }
  let response=arrived();
  late.release();
  await settle(response);
  assert.equal(await rows(coach).count(),20);
  assert.equal(await help(coach).getByText('Reference 999999').count(),0);

  // A failed page keeps the rows and the cursor.
  handlers.push(route=>route.abort());
  await button(help(coach),'Show more').click();
  await help(coach).getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await rows(coach).count(),20);
  await button(help(coach),'Try again').click();
  await rows(coach).nth(28).waitFor();
  assert.equal(await rows(coach).count(),29);
  assert.ok(await button(help(coach),'Show more').isHidden());
  assert.ok(await rows(coach).nth(20).evaluate(row=>row===document.activeElement));
  const references=(await rows(coach).locator('small').allTextContents()).map(text=>Number(text.split('Reference ')[1]));
  assert.deepEqual(references,[...new Set(references)].sort((a,b)=>b-a));
  assert.equal(asked.at(-1).before,references[19]);
  assert.ok(asked.every(body=>body.username==='SupCoach'));
  safe(await help(coach).innerHTML(),'SupPlayer','SupStaff',coachId,requestId);

  // Switching to another Account panel also discards the history and a late response.
  const switched=hold();
  handlers.push(route=>switched.wait.then(()=>route.continue()));
  await toggle(coach).click();
  await toggle(coach).click();
  await help(coach).getByText('Loading decisions…').waitFor();
  await press(coach,'Your data');
  assert.ok(await help(coach).isHidden());
  response=arrived();
  switched.release();
  await settle(response);
  assert.equal(await rows(coach).count(),0);
  await press(coach,'Help & policies');
  assert.equal(await toggle(coach).getAttribute('aria-expanded'),'false');
  assert.deepEqual(errors,[]);
  console.log('Passed decision scope, fixed reasons, privacy, appeals, loading, retry, paging, stale responses and layout.');
} finally {
  await browser.close();
}
