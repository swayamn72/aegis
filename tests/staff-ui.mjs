// Only via scripts/check-market.ps1 -Test staff-ui, on an isolated disposable database.
import {carbonLayout} from './carbon-layout.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
// Names at the 20 character limit also exercise narrow layouts.
const party='NovaNovaNovaNovaNova', player='RavenRavenRavenRaven', reviewer='Zoya';
const referral='Another staff member must make this decision.';
const standing='Reports involving you never appear here. Another staff member must review them.';
const staff=p=>p.locator('#market .staff');
const cards=p=>staff(p).locator('.staff-grid > .ds-card');
const settled=p=>p.locator('#market .staff:not([aria-busy])').waitFor();

async function open(p,width,height) {
  await p.setViewportSize({width,height});
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await button(p.locator('.carbon-account'),'Staff tools').click();
  await settled(p);
  await p.waitForFunction(()=>document.querySelector('link[href="staff.css"]')?.sheet);
  await staff(p).locator('.staff-metric').first().waitFor();
  await fits(p);
}
async function tab(p,name) {
  const chip=button(staff(p).locator('.staff-tabs'),name);
  await chip.click();
  await settled(p);
  assert.equal(await chip.getAttribute('aria-pressed'),'true');
  assert.equal(await staff(p).locator('[role=alert]').textContent(),'');
}
async function fits(p) {
  const problems=await p.evaluate(async()=>{
    await document.fonts.ready;
    const found=[];
    const extra=document.documentElement.scrollWidth-innerWidth;
    if (extra>1) found.push('page +'+extra+'px');
    const tabs=document.querySelector('.staff-tabs');
    if (tabs.scrollWidth>tabs.clientWidth+1) found.push('staff tabs overflow');
    for (const node of document.querySelectorAll('#market .staff *')) {
      if (!(node instanceof HTMLElement)) continue;
      const box=node.getBoundingClientRect();
      if (box.width && (box.left<-1 || box.right>innerWidth+1)) found.push(node.tagName+'.'+node.className);
    }
    return found;
  });
  assert.deepEqual(problems,[],'Horizontal overflow at '+p.viewportSize().width+'px');
}
async function snap(p,name) {
  if (shots) await p.screenshot({path:join(shots,'staff-'+name+'-'+p.viewportSize().width+'.png'),fullPage:true,animations:'disabled'});
}
async function search(p,username) {
  await tab(p,'Accounts');
  await staff(p).getByLabel('Username starts with…').fill(username.slice(0,8).toLowerCase());
  await button(staff(p),'Search').click();
  await settled(p);
  await staff(p).locator('.staff-result').filter({hasText:'@'+username}).click();
  await settled(p);
  const detail=staff(p).locator('.staff-detail');
  await detail.getByRole('heading',{name:'@'+username,exact:true}).waitFor();
  return detail;
}
async function referred(card) {
  await card.getByText(referral,{exact:true}).waitFor();
  assert.equal(await card.getByRole('button').count(),0,'A conflicted reviewer has no decision controls');
  assert.equal(await card.locator('textarea,select').count(),0);
}
const log=async p=>(await api(p,'staff_log')).actions;

// Blank and cancelled decisions must not write. Only the final confirmation may.
async function decide(p,card,name,{prompt,reason,shared,action,target,detail=reason,done}) {
  const before=(await log(p)).length;
  const start=button(card,name), confirm=button(card,'Confirm '+name.toLowerCase());
  const field=card.getByLabel(shared?'Private staff note (required)':'Decision reason (required)');
  const select=card.getByLabel('Reason to share (required)');
  const alert=staff(p).locator('[role=alert]'); // Hidden while empty, so not by role.
  const focused=item=>item.evaluate(node=>node===document.activeElement);
  assert.equal(await card.getByText(referral,{exact:true}).count(),0);

  await start.click();
  assert.equal(await card.locator('.staff-confirm > .staff-copy').textContent(),prompt);
  assert.ok(await start.isHidden());
  assert.equal(await select.count(),shared?1:0);
  assert.ok(await focused(shared?select:field));
  assert.equal(await field.getAttribute('required'),'');
  await fits(p);
  if (shared) {
    await field.fill(reason);
    await confirm.click();
    await alert.waitFor();
    await settled(p);
    assert.equal(await alert.textContent(),'Choose a reason to share.');
    assert.ok(await focused(select));
    await select.selectOption(shared);
  }
  for (const blank of ['','  \n ']) {
    await field.fill(blank);
    await confirm.click();
    await alert.waitFor();
    await settled(p);
    assert.equal(await alert.textContent(),shared?'Enter a private staff note.':'Enter a reason for this decision.');
    assert.ok(await focused(field));
  }
  await fits(p);
  await field.fill('Discarded '+reason);
  await button(card,'Cancel').click();
  assert.equal(await field.count(),0);
  assert.equal(await alert.textContent(),'');
  assert.ok(await focused(start));
  assert.equal((await log(p)).length,before,'Blank and cancelled decisions are not recorded');

  await start.click();
  assert.equal(await field.inputValue(),'','A cancelled reason is not kept');
  if (shared) {
    assert.equal(await select.inputValue(),'','A cancelled choice is not kept');
    await select.selectOption(shared);
  }
  await field.fill('  '+reason+'  ');
  await snap(p,name.toLowerCase());
  await confirm.click();
  await done();
  await settled(p);
  assert.equal(await alert.textContent(),'');
  await fits(p);
  const actions=await log(p);
  assert.equal(actions.length,before+1,'One audit row for one decision');
  const row=actions[0];
  assert.deepEqual([row.action,row.staff_name,row.target_name,row.detail],[action,reviewer,target,detail]);
  return {title:action[0].toUpperCase()+action.slice(1).replaceAll('-',' '),target,detail};
}
async function audited(scope,{title,target,detail,reference}) {
  const event=scope.locator('.staff-event').filter({hasText:detail});
  assert.equal(await event.count(),1,detail);
  const shown=(await event.locator('.staff-row p').innerText()).match(/Reference.*/)?.[0];
  assert.equal(shown,reference && 'Reference '+reference,title);
  assert.equal(await event.locator('.ds-badge').textContent(),title);
  assert.equal(await event.locator('strong').textContent(),reviewer+' → '+target);
  assert.equal(await event.locator('.staff-copy').textContent(),detail);
}

try {
  const nova=await account(party,'orange');
  const raven=await account(player,'red');
  const zoya=await account(reviewer);
  await api(nova,'apply',{game:'Valorant',language:'English',specialty:'Aim',bio:'Practice',achievement:'Finalist',slots:[]});
  for (const name of [party,reviewer]) {
    execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['staff-add',name],{stdio:'pipe',windowsHide:true});
  }

  const sizes=[[320,720,'Reject','Verify'],[390,844,'Reject','Unverify'],[1440,900,'Approve','Verify']];
  for (const [width,height,choice,badge] of sizes) {
    const proof=width+' https://example.invalid/'+'p'.repeat(90);
    await api(nova,'pro_apply',{proof});
    // Nova is staff and a party to both reports, once as the target and once as the reporter.
    for (const [from,target] of [[raven,party],[nova,player]]) {
      const sent=await api(from,'report',{target,reason:'harassment',note:width+' note about '+target});
      assert.equal(sent.duplicate,false);
    }
    const {reports}=await api(zoya,'staff_reports');
    assert.equal(reports.length,2);
    const against=reports.find(r=>r.targetName===party), filed=reports.find(r=>r.targetName===player);

    await open(nova,width,height);
    await tab(nova,'Pro applications');
    assert.equal(await cards(nova).count(),1);
    await referred(cards(nova).filter({hasText:'@'+party}));
    await fits(nova);
    await snap(nova,'referred-application');
    await tab(nova,'Reports');
    // Neither side of a report may see that it exists in the staff queue.
    await staff(nova).getByText(standing,{exact:true}).waitFor();
    await staff(nova).getByText('No open reports.',{exact:true}).waitFor();
    assert.equal(await cards(nova).count(),0);
    const queueText=await staff(nova).textContent();
    for (const hidden of [player,against.note,filed.note,'#'+against.id,'#'+filed.id]) {
      assert.ok(!queueText.includes(hidden),hidden);
    }
    assert.deepEqual((await api(nova,'staff_reports')).reports,[]);
    await fits(nova);
    await snap(nova,'referred-reports');
    const own=await search(nova,party);
    await referred(own);
    await fits(nova);
    await snap(nova,'referred-account');
    if (width===320) {
      // Hidden controls are not the protection. The server must refuse too.
      const note='Own decision';
      for (const [op,body] of [['staff_pro_review',{username:party,decision:'approve',note}],
        ['staff_verify',{username:party,verified:true,note}]]) {
        assert.equal((await api(nova,op,body,403)).error,referral);
      }
      // A party's report must look exactly like one that does not exist.
      for (const [id,outcome] of [[against.id,'dismissed'],[filed.id,'upheld'],[Number.MAX_SAFE_INTEGER,'upheld']]) {
        assert.equal((await api(nova,'staff_resolve',{id,outcome,note},404)).error,'Open report not found.');
      }
    }

    await open(zoya,width,height);
    if (width===390) {
      assert.equal(await staff(zoya).locator('.staff-metric').count(),5);
      assert.equal(await staff(zoya).getByRole('button',{name:/Payments|Payouts/}).count(),0);
      await carbonLayout(zoya,staff(zoya),'38-Staff-dashboard',{focus:zoya.locator('.staff-host')});
      await zoya.setViewportSize({width:740,height:360});
      await fits(zoya);
      await zoya.setViewportSize({width,height});
      await button(staff(zoya),'View reports').click();
      await settled(zoya);
      await staff(zoya).getByText(standing,{exact:true}).waitFor();
    }
    const audits=[];
    const reason=name=>width+' '+name+' '+'x'.repeat(60);
    await tab(zoya,'Pro applications');
    const application=cards(zoya).filter({hasText:'@'+party});
    await application.getByText(proof,{exact:true}).waitFor();
    const approve=choice==='Approve';
    audits.push(await decide(zoya,application,choice,{reason:reason(choice),shared:approve?undefined:'proof',target:party,
      prompt:approve?'Approve @'+party+'?':'Reject @'+party+
        ' for pro play? Active match packs will pause and pending free match pack requests will be cancelled.',
      action:approve?'pro-approve':'pro-reject',
      done:()=>application.getByText(approve?'Approved':'Rejected',{exact:true}).waitFor()}));
    await tab(zoya,'Pro applications');
    await staff(zoya).getByText('No pending applications.',{exact:true}).waitFor();

    await tab(zoya,'Reports');
    await staff(zoya).getByText(standing,{exact:true}).waitFor();
    for (const [item,name,shared,prompt] of [
      [against,'Upheld','conduct','Uphold this report against @'+party+'? A seller no-show reported by the buyer on a booking appears publicly for 180 days.'],
      [filed,'Dismissed','insufficient','Dismiss report #'+filed.id+'?'],
    ]) {
      const card=cards(zoya).filter({hasText:item.reporterName+' → '+item.targetName});
      await card.getByText(item.note,{exact:true}).waitFor();
      audits.push(await decide(zoya,card,name,{prompt,shared,reason:reason(name),action:'resolve',target:item.targetName,
        detail:'Report #'+item.id+' '+name.toLowerCase()+' · '+reason(name),
        done:()=>staff(zoya).getByText(name+' #'+item.id,{exact:true}).waitFor()}));
    }
    await tab(zoya,'Reports');
    await staff(zoya).getByText('No open reports.',{exact:true}).waitFor();

    // The chosen reason reaches its owner, without the private note. General
    // reports reach only their author, so the player never sees Nova's report.
    const theirs=async(p,username)=>(await api(p,'support_decisions',{username})).decisions;
    const own1=await theirs(nova,party), own2=await theirs(raven,player);
    const brief=d=>[d.kind,d.reason,d.role];
    assert.deepEqual(own1.slice(0,approve?1:2).map(brief),
      [['report_dismissed','insufficient','reporter'],...(approve?[]:[['pro_rejected','proof','owner']])]);
    assert.equal(own2.length,sizes.findIndex(size=>size[0]===width)+1);
    for (const d of own2) assert.deepEqual(brief(d),['report_upheld','conduct','reporter']);
    for (const d of [...own1,...own2]) {
      assert.deepEqual(Object.keys(d).sort(),['at','id','kind','reason','role']);
    }
    // Staff must see the reference each player can quote. Approvals and badges have none.
    audits[1].reference=own2[0].id;
    audits[2].reference=own1[0].id;
    if (!approve) audits[0].reference=own1[1].id;

    const detail=await search(zoya,party);
    const profile=detail.locator(':scope > .ds-card').first();
    const verified=badge==='Verify';
    audits.push(await decide(zoya,profile,badge,{prompt:badge+' @'+party+'?',reason:reason(badge),
      action:badge.toLowerCase(),target:party,
      done:()=>button(profile,verified?'Unverify':'Verify').waitFor()}));
    await profile.getByText(verified?'Verified':'Unverified',{exact:true}).waitFor();
    for (const item of audits.filter(a=>a.target===party)) await audited(detail,item);

    await tab(zoya,'Log');
    for (const item of audits) await audited(staff(zoya).locator('.staff-log'),item);
    await fits(zoya);
    await snap(zoya,'log');
  }
  assert.deepEqual(errors,[]);
  // A saved decision whose refresh fails must not leave a control that sends it again.
  const profile=(await search(zoya,party)).locator(':scope > .ds-card').first();
  const before=(await log(zoya)).length;
  await button(profile,'Unverify').click();
  await profile.getByLabel('Decision reason (required)').fill('Refresh failure');
  const lose=route=>route.request().postDataJSON()?.action==='staff_account'?route.abort():route.fallback();
  await zoya.route('**/api/market',lose);
  await button(profile,'Confirm unverify').click();
  await button(staff(zoya),'Reload').waitFor();
  await settled(zoya);
  assert.match(await staff(zoya).locator('[role=alert]').textContent(),/^Saved, but/);
  assert.equal(await staff(zoya).getByRole('button',{name:/unverify/i}).count(),0);
  await zoya.unroute('**/api/market',lose);
  assert.equal((await log(zoya)).length,before+1);
  await button(staff(zoya),'Reload').click();
  await button(profile,'Verify').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Passed Staff referrals, hidden conflicted reports, independent decisions, shared reasons, private notes, cancel, audit details and layout at 320, 390 and 1440.');
} finally {
  await browser.close();
}
