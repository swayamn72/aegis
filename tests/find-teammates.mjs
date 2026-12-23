// scripts/check-market.ps1 -BuildFolder entry -Test find-teammates
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {account,api,browser,button,errors,recruit,shots} from './tryout-fixtures.mjs';

const tabs=p=>p.getByRole('group',{name:'Recruit',exact:true});
const tab=(p,name)=>button(tabs(p),name);
const dock=(p,name)=>button(p.locator('.carbon-recruit .xp-nav'),name);
const rows=p=>p.locator('.ft-player');
const player=(p,name)=>rows(p).filter({has:p.getByText('@'+name,{exact:true})});
const visible=p=>p.getByRole('switch',{name:'Visible to players'});
const mine=async p=>(await api(p,'team_card_get')).card;
const card={game:'valorant',role:'entry',rankBand:'high',times:12,vibe:'competitive',voice:true,
  preferredRole:'support',language:'Hindi',region:'South Asia',
  mascot:'blue',visible:true,achievements:['Scrim finalist'],links:{x:'https://x.com/Zoya'}};
const setGame=action=>execFileSync(process.env.AEGIS_TEST_BIN,[action,card.game],{windowsHide:true,stdio:'ignore'});
const focused=locator=>locator.evaluate(el=>el===document.activeElement);
const empty='No matches yet. Check back later.';

async function find(p) {
  await tab(p,'Find teammates').press('Enter');
  await p.getByRole('heading',{name:'Recommended players'}).waitFor();
  assert.equal(await p.title(),'Aegis · Find teammates');
  assert.equal(await tab(p,'Find teammates').getAttribute('aria-pressed'),'true');
  assert.equal(await dock(p,'Recruit').getAttribute('aria-current'),'page');
}
async function failOnce(p,action) {
  async function intercept(route) {
    if (route.request().postDataJSON().action!==action) return route.continue();
    await route.abort();
    await p.unroute('**/api/market',intercept);
  }
  await p.route('**/api/market',intercept);
}

async function layout(p,width,height,name) {
  await p.setViewportSize({width,height});
  await p.mouse.move(0,0);
  const problems=await p.locator('.carbon-recruit').evaluate(async root=>{
    await document.fonts.ready;
    await Promise.all([...root.querySelectorAll('img')].map(img=>img.decode()));
    document.activeElement.blur();
    window.scrollTo(0,0);
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const box=el=>el.getBoundingClientRect(),issues=[];
    const dock=box(root.querySelector('.xp-nav'));
    if (Math.round(dock.bottom)!==innerHeight || document.documentElement.scrollWidth>innerWidth) issues.push('viewport');
    for (const el of root.querySelectorAll('button,select,h2,h3,.ft-player,.ft-card,.ft-tags,span')) {
      if (!el.checkVisibility() || !el.clientWidth) continue;
      const rect=box(el);
      if (rect.left<-1 || rect.right>innerWidth+1 || el.scrollWidth>el.clientWidth+1) issues.push('clipped '+el.textContent);
      if (el.matches('button,select') && rect.height<43.5) issues.push('short '+el.textContent);
    }
    const [a,b]=[...root.querySelectorAll('.ft-player')].map(box);
    if (innerWidth===1440) {
      if (box(root.querySelector('.ft-card')).right>=a.left || a.right>=b.left || a.top!==b.top) issues.push('columns');
      if (!root.querySelector('.ft-filters').checkVisibility()) issues.push('missing sidebar');
    } else if (a.bottom>b.top+1) issues.push('stacked rows');
    if (innerHeight>=844 && box(root.querySelector('.ft-privacy')).bottom>dock.top) issues.push('note behind dock');
    return issues;
  });
  assert.deepEqual(problems,[],width+' layout');
  if (shots && name) await p.screenshot({path:join(shots,'25-Find-teammates-'+name+'.png'),animations:'disabled'});
  for (const target of [button(rows(p).last(),'Connect'),visible(p),tab(p,'Tryouts')]) {
    await target.focus();
    assert.ok(await target.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }),width+' keyboard focus is clear of navigation');
  }
}

try {
  const p=await account('Zoya');
  await recruit(p);
  assert.deepEqual(await tabs(p).getByRole('button').allTextContents(),['Tryouts','Find teammates','My tryouts']);
  await button(p,'Find players').click();
  await p.locator('.rc-filters [name=role]').selectOption('flex');
  await find(p);
  await button(p,'Create player card').press('Enter');
  const editor=p.locator('.team-form');
  assert.equal(await editor.locator('[name=visible]').isChecked(),false);
  await button(p.locator('.pc-open .rc-head'),'Find teammates').click();
  await button(p,'Create player card').waitFor();
  assert.equal(await mine(p),null);
  await button(p,'Back').click();
  await p.locator('.rc-tabs [aria-pressed=true]').filter({hasText:'Find players'}).waitFor();
  assert.equal(await p.locator('.rc-filters [name=role]').inputValue(),'flex');
  await tab(p,'My tryouts').click();
  await button(p.locator('.mt-links'),'Find teammates').click();
  await button(p,'Create player card').click();
  await editor.locator('[name=game]').selectOption(card.game);
  for (const key of ['role','rankBand','vibe']) await editor.locator('[name='+key+']').selectOption(card[key]);
  for (const time of ['Evenings','Late']) await editor.locator('[name=times][value='+time+']').check();
  await editor.locator('[name=voice]').check();
  await editor.locator('summary').filter({hasText:'Teammate preferences'}).click();
  for (const key of ['preferredRole','language','region']) {
    const select=editor.locator('[name='+key+']');
    assert.equal(await select.inputValue(),'');
    await select.selectOption(card[key]);
  }
  await editor.locator('summary').filter({hasText:'Achievements & links'}).click();
  await editor.locator('[name=achievement]').first().fill(card.achievements[0]);
  await editor.locator('[name=x]').fill(card.links.x);
  await button(editor,'Create card').click();
  await p.getByText(/Your card is hidden/).waitFor();
  assert.deepEqual(await mine(p),{...card,visible:false});
  await button(p,'Back').click();
  await button(p,'Back to board').waitFor();
  await button(p.locator('.mt-links'),'Find teammates').click();
  await failOnce(p,'team_card_save');
  await visible(p).press('Space');
  await p.getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await visible(p).isChecked(),false);
  await visible(p).press('Space');
  await p.getByText(empty).waitFor();
  assert.deepEqual(await mine(p),card);
  setGame('game-hide');
  await tab(p,'Tryouts').click();
  await find(p);
  await p.getByText(/game is unavailable/).waitFor();
  await visible(p).click();
  await p.locator('.ft-card input:disabled').waitFor();
  assert.equal((await mine(p)).visible,false);
  setGame('game-show');
  await button(p,'Edit card').click();
  await editor.locator('summary').filter({hasText:'Teammate preferences'}).click();
  for (const key of ['preferredRole','language','region'])
    assert.equal(await editor.locator('[name='+key+']').inputValue(),card[key]);
  await editor.locator('[name=visible]').check();
  await button(editor,'Save changes').click();
  await p.getByText(empty).waitFor();
  assert.deepEqual(await mine(p),card);

  const raven=await account('Raven'),nova=await account('Nova');
  await api(raven,'team_card_save',{...card,role:'support',preferredRole:'entry',times:14,mascot:'yellow',links:{}});
  await api(nova,'team_card_save',{...card,role:'flex',vibe:'focused',preferredRole:'entry',
    language:'English',region:'Europe',mascot:'orange',links:{}});
  await tab(p,'Tryouts').click();
  await failOnce(p,'team_matches');
  await tab(p,'Find teammates').press('Enter');
  await button(p,'Try again').press('Enter');
  await player(p,'Nova').waitFor();
  const {matches}=await api(p,'team_matches');
  assert.deepEqual(matches.map(m=>m.score),[95,60]);
  await p.locator('.ft-card').getByText('Seeking Support · Hindi · South Asia').waitFor();
  assert.deepEqual(await rows(p).locator('h3').allTextContents(),matches.map(m=>'@'+m.tag));
  for (const m of matches) {
    const row=player(p,m.tag);
    assert.equal(await row.locator('.ft-score strong').innerText(),m.score+'%');
    await row.getByText('Evenings & late',{exact:true}).waitFor();
    assert.deepEqual(await row.locator('.ft-tags span').allTextContents(),
      m.tag==='Raven'?['Similar rank','Competitive','Voice']:['Similar rank','Voice']);
  }
  await layout(p,320,720);
  async function checkBreakdown(m) {
    const row=player(p,m.tag);
    const score=row.getByRole('button',{name:new RegExp(m.score+'% match with @'+m.tag)});
    const panel=row.getByRole('region',{name:'Match breakdown for @'+m.tag});
    await score.press('Enter');
    assert.equal(await score.getAttribute('aria-expanded'),'true');
    assert.equal(await score.getAttribute('aria-controls'),await panel.getAttribute('id'));
    assert.deepEqual(await panel.locator('dd').allTextContents(),['rank','time','role','vibe','language','voice','region']
      .map((key,i)=>m.points[key]+' / '+[25,25,20,10,5,5,10][i]));
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),p.viewportSize().width);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
    const bounds=await row.evaluate(el=>{
      const score=el.querySelector('.ft-score strong').getBoundingClientRect();
      return {top:score.top,stacked:score.bottom<=el.querySelector('.ft-score span').getBoundingClientRect().top+2,
        clear:el.querySelector('.ft-breakdown').getBoundingClientRect().bottom<=document.querySelector('.ft-open .xp-nav').getBoundingClientRect().top};
    });
    assert.ok(bounds.top>=0 && bounds.stacked,'score remains visible above the match label');
    if (p.viewportSize().height>=720) assert.ok(bounds.clear,'the dock does not cover the breakdown');
    if (shots && p.viewportSize().width===390) {
      await p.screenshot({path:join(shots,'25-Score-breakdown.png'),animations:'disabled'});
    }
    await score.press('Escape');
    assert.equal(await score.getAttribute('aria-expanded'),'false');
    assert.ok(await panel.isHidden());
    assert.ok(await focused(score));
  }
  await checkBreakdown(matches[0]);
  await layout(p,740,360);
  await checkBreakdown(matches[1]);
  await layout(p,1440,900,'desktop');
  await checkBreakdown(matches[0]);
  const filters=p.locator('.ft-filters');
  for (const name of ['Same language','Same server region']) {
    const filter=filters.getByRole('switch',{name});
    await filter.check();
    assert.deepEqual(await rows(p).locator('h3').allTextContents(),['@Raven']);
    await button(filters,'Clear filters').click();
    assert.ok(!await filter.isChecked());
    assert.equal(await rows(p).count(),2);
  }
  await filters.getByLabel('Role').selectOption('support');
  assert.equal(await rows(p).count(),1);
  await button(filters,'Clear filters').click();
  await layout(p,390,844,'mobile');
  await checkBreakdown(matches[0]);
  await button(p,'Edit card').click();
  const preferences=editor.locator('.team-preferences');
  await editor.locator('summary').filter({hasText:'Teammate preferences'}).click();
  await preferences.scrollIntoViewIfNeeded();
  if (shots) await p.screenshot({path:join(shots,'25-Matching-preferences.png'),animations:'disabled'});
  for (const key of ['preferredRole','language','region'])
    await editor.locator('[name='+key+']').selectOption('');
  await button(editor,'Save changes').click();
  await player(p,'Raven').waitFor();
  const cleared=await mine(p);
  for (const key of ['preferredRole','language','region']) assert.ok(!(key in cleared));
  assert.equal(await player(p,'Raven').locator('.ft-score strong').innerText(),'80%');
  assert.equal(await filters.locator('[name=language],[name=region]').count(),0);
  await button(p,'Filters').press('Enter');
  await filters.getByLabel('Role').selectOption('flex');
  await filters.getByLabel('Shared time').selectOption('Mornings');
  await p.getByText(/No recommendations match/).waitFor();
  await filters.getByLabel('Shared time').selectOption('Evenings');
  await p.keyboard.press('Escape');
  assert.ok(await focused(p.locator('.ft-toggle')));
  assert.equal(await rows(p).count(),1);
  await button(player(p,'Nova'),'View profile').press('Enter');
  await p.locator('.team-profile').getByText('Scrim finalist').waitFor();
  await button(p,'Back to Find teammates').press('Enter');
  await player(p,'Nova').waitFor();
  assert.ok(await focused(button(player(p,'Nova'),'View profile')));
  assert.equal(await rows(p).count(),1);
  await p.locator('.ft-toggle').click();
  await button(filters,'Clear filters').click();
  await p.locator('.ft-toggle').click();

  const invite=p.locator('dialog[open]');
  await button(player(p,'Nova'),'Connect').press('Enter');
  await invite.getByText(/5 of 5 requests left/).waitFor();
  const input=invite.getByRole('textbox',{name:'Your message (optional)'});
  await input.fill('🎮'.repeat(141));
  assert.ok(await button(invite,'Send invitation').isDisabled());
  await input.fill('Duo tonight?');
  await failOnce(p,'team_invite');
  await button(invite,'Send invitation').click();
  await invite.getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await input.inputValue(),'Duo tonight?');
  assert.ok(await focused(button(invite,'Send invitation')),'a failed invitation can be retried from the keyboard');
  await button(invite,'Send invitation').click();
  await p.getByText('Invite sent!').waitFor();
  assert.equal(await player(p,'Nova').count(),0);
  const [request]=(await api(nova,'team_invites')).incoming;
  assert.equal(request.note,'Duo tonight?');
  assert.ok(!request.postId);
  await api(p,'team_messages',{id:request.id},403);
  await api(nova,'team_respond',{id:request.id,status:'declined'});
  await dock(p,'Inbox').click();
  await button(p,'Sent').click();
  await p.locator('.inbox-request').filter({hasText:'@Nova'}).getByText('Waiting').waitFor();
  await dock(p,'Recruit').click();
  await find(p);
  assert.equal(await player(p,'Nova').count(),0);
  await button(player(p,'Raven'),'Connect').click();
  await button(invite,'Send invitation').click();
  await p.getByText('Invite sent!').waitFor();
  const [{id}]=(await api(raven,'team_invites')).incoming;
  await api(p,'team_post',{id,text:'Too soon'},403);
  await recruit(raven);
  await dock(raven,'Inbox').click();
  await button(raven,'Accept').click();
  await raven.locator('.team-preview').waitFor();
  await dock(p,'Inbox').click();
  await button(p,'Chats').click();
  await p.locator('.team-preview').filter({hasText:'Raven'}).click();
  await p.fill('#session-chat-input','Ready to play');
  await p.click('button.send');
  await p.locator('.log').getByText('Ready to play').waitFor();
  await button(p,'Back to chats').click();
  await dock(p,'Recruit').click();
  // Use up the actual rolling allowance. A decline never restores a consumed request.
  for (let i=0;i<3;i++) {
    const retry=await api(p,'team_invite',{recipient:'Nova'});
    await api(nova,'team_respond',{id:retry.id,status:'declined'});
  }
  const other=await account('LongLongLongName');
  await api(other,'team_card_save',{...cleared,role:'shotcaller',rankBand:'new',times:1,voice:false,vibe:'casual',mascot:'red',links:{}});
  await p.setViewportSize({width:320,height:720});
  await find(p);
  const last=player(p,'LongLongLongName');
  await last.getByText('No shared play times').waitFor();
  assert.deepEqual(await last.locator('.ft-tags span').allTextContents(),['Same game']);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
  await button(last,'Connect').click();
  await invite.getByText(/0 of 5 requests left/).waitFor();
  assert.ok(await button(invite,'Send invitation').isDisabled());
  await p.keyboard.press('Escape');
  assert.ok(await focused(button(last,'Connect')));
  await button(player(p,'LongLongLongName'),'View profile').click();
  await button(p.locator('.team-profile'),'Report or block').click();
  await button(invite,'Block LongLongLongName').click();
  await button(invite,'Block').click();
  await p.getByText(empty).waitFor();
  await api(other,'team_profile',{tag:'Zoya'},404);
  await api(other,'team_invite',{recipient:'Zoya'},403);
  await p.goBack();
  await p.locator('#explore .xp-nav').waitFor();

  // A guest coming from Explore should land in Recruit after signing in.
  const password=randomUUID();
  await api(p,'logout');
  await api(p,'register',{username:'Reserve',password,birthDate:'1996-05-05',acceptTerms:true});
  await api(p,'logout');
  await p.reload();
  await button(p.locator('#explore .xp-nav'),'Recruit').click();
  await p.fill('.account-form input[name=username]','Reserve');
  await p.fill('.account-form input[name=password]',password);
  await p.press('.account-form input[name=password]','Enter');
  await p.locator('.rc-feed').waitFor();
  await find(p);
  await button(p,'Create player card').waitFor();
  await dock(p,'Explore').click();
  await p.locator('#explore .xp-nav').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Find teammates passed at 320, 390, 740 and 1440 px, cards, games, scores, filters, retries, Back, invites, silent decline, accepted chat and blocking.');
} finally { await browser.close(); }
