import {carbonLayout} from './carbon-layout.mjs';
// scripts/check-market.ps1 -BuildFolder matching25 -Test teammate-profile
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,api,browser,button,errors,headline,recruit,schedule,shots} from './tryout-fixtures.mjs';

const open=p=>p.locator('#market .teammates.carbon-recruit.tp-open');
const profile=p=>open(p).locator('article.team-profile.tp-profile');
const back=p=>open(p).getByRole('button',{name:/^Back to /});
const dock=(p,name)=>button(p.locator('.carbon-recruit .xp-nav'),name);
const tab=(p,name)=>button(p.getByRole('group',{name:'Recruit',exact:true}),name);
const player=(p,name)=>p.locator('.ft-player').filter({has:p.getByText('@'+name,{exact:true})});
const texts=async locator=>(await locator.allTextContents()).map(text=>text.trim());
const focused=locator=>locator.evaluate(el=>el===document.activeElement);
const card={game:'valorant',role:'entry',rankBand:'high',times:12,vibe:'competitive',voice:true,
  preferredRole:'support',language:'Hindi',region:'South Asia',mascot:'blue',visible:true,
  achievements:['Scrim finalist'],links:{x:'https://x.com/Zoya'}};
const support={...card,role:'support',preferredRole:'entry',times:14,mascot:'yellow',links:{}};
const long='LongLongLongName';

async function find(p) {
  await tab(p,'Find teammates').click();
  await p.getByRole('heading',{name:'Recommended players'}).waitFor();
}

async function ready(p,name,origin,active) {
  const view=profile(p);
  await view.getByRole('heading',{level:1,name:'@'+name,exact:true}).waitFor();
  assert.equal(await view.locator('h1').textContent(),'@'+name);
  assert.equal((await open(p).locator('.tp-back').innerText()).trim(),origin);
  assert.ok(await button(open(p),'Back to '+origin).isVisible());
  assert.equal(await dock(p,active).getAttribute('aria-current'),'page');
  assert.ok(await focused(view.locator('h1')),'the loaded profile is announced');
  assert.equal(await p.locator('.tp-profile.ds-card').count(),0);
  return view;
}

async function view(p,name) {
  await button(player(p,name),'View profile').press('Enter');
  return ready(p,name,'Find teammates','Recruit');
}

// Let the handler change or drop one response, then get out of the way.
async function once(p,handle,action='team_profile') {
  async function intercept(route) {
    if (route.request().postDataJSON().action!==action) return route.continue();
    await handle(route);
    await p.unroute('**/api/market',intercept);
  }
  await p.route('**/api/market',intercept);
}

async function layout(p,width,height,{fit,name}={}) {
  await p.setViewportSize({width,height});
  await p.mouse.move(0,0);
  const problems=await open(p).evaluate(async (root,fit)=>{
    await document.fonts.ready;
    await Promise.all([...root.querySelectorAll('img')].map(img=>img.decode()));
    document.activeElement.blur();
    window.scrollTo(0,0);
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const box=el=>el.getBoundingClientRect(),issues=[];
    const nav=root.querySelector('.xp-nav'),dock=box(nav);
    if (getComputedStyle(nav).position!=='fixed' || Math.round(dock.bottom)!==innerHeight) issues.push('dock');
    if (document.documentElement.scrollWidth>innerWidth) issues.push('page overflow');
    for (const el of root.querySelectorAll('.rc-head *,.tp-profile *')) {
      if (el.closest('svg,.ft-sr') || !el.checkVisibility() || !el.clientWidth) continue;
      const rect=box(el);
      // The shared wordmark crops transparent margins on a 117% wide image.
      if (rect.left<-1 || rect.right>innerWidth+1 || (!el.matches('.brand') && el.scrollWidth>el.clientWidth+1)) {
        issues.push('clipped '+el.tagName+' '+el.className+' '+el.textContent);
      }
      if (el.matches('button,a') && rect.height<43.5) issues.push('short '+el.textContent);
    }
    const main=box(root.querySelector('.tp-main')),side=box(root.querySelector('.tp-side'));
    if (innerWidth===1440 && main.right>side.left+1) issues.push('columns');
    if (innerWidth<=390 && main.bottom>side.top+1) issues.push('stacked sections');
    if (fit && box(root.querySelector('.tp-report')).bottom>dock.top) issues.push('content behind dock');
    return issues;
  },fit);
  if (shots && name) await p.screenshot({path:join(shots,'27-Teammate-profile-'+name+'.png'),animations:'disabled'});
  assert.deepEqual(problems,[],width+' x '+height+' layout');
  for (const target of [open(p).locator('.tp-report'),open(p).locator('.tp-score'),back(p)]) {
    await target.focus();
    assert.ok(await target.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }),width+' keyboard focus is clear of navigation on '+target);
  }
}

async function breakdown(p,match) {
  const score=profile(p).getByRole('button',{name:new RegExp(match.score+'% match')});
  const panel=profile(p).getByRole('region',{name:'Match breakdown for @'+match.tag});
  assert.equal(await score.getAttribute('aria-expanded'),'false');
  assert.ok(await panel.isHidden());
  await score.press('Enter');
  assert.equal(await score.getAttribute('aria-expanded'),'true');
  assert.equal(await score.getAttribute('aria-controls'),await panel.getAttribute('id'));
  assert.deepEqual(await texts(panel.locator('dd')),['rank','time','role','vibe','language','voice','region']
    .map((key,i)=>match.points[key]+' / '+[25,25,20,10,5,5,10][i]));
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1
    && document.documentElement.scrollWidth<=innerWidth),'the breakdown fits');
  await score.press('Escape');
  assert.equal(await score.getAttribute('aria-expanded'),'false');
  assert.ok(await panel.isHidden());
  assert.ok(await focused(score));
}

try {
  const p=await account('Zoya'),raven=await account('Raven'),nova=await account('Nova'),other=await account(long);
  await api(p,'team_card_save',card);
  await api(raven,'team_card_save',support);
  await api(nova,'team_card_save',{...card,role:'flex',vibe:'focused',voice:false,mascot:'orange',achievements:[],links:{}});
  const links={instagram:'https://instagram.com/longlonglongname',youtube:'https://youtube.com/@longlonglongname',
    twitch:'https://twitch.tv/longlonglongname',x:'https://x.com/longlonglongname'};
  const awards=['Champion'.repeat(7)+'Cup!','Won the Monsoon Cup and placed top 4','Scrim finalist'];
  await api(other,'team_card_save',{...card,role:'shotcaller',rankBand:'new',times:1,vibe:'casual',voice:false,
    mascot:'red',achievements:awards,links});
  await recruit(p);
  await find(p);
  const {matches}=await api(p,'team_matches');
  const match=name=>matches.find(m=>m.tag===name);
  assert.equal(match('Raven').score,95);

  // Filters and keyboard position survive a visit to the profile.
  const filters=p.locator('.ft-filters');
  await p.locator('.ft-toggle').click();
  await filters.getByLabel('Role').selectOption('support');
  assert.equal(await p.locator('.ft-player').count(),1);
  let page=await view(p,'Raven');
  await back(p).press('Enter');
  await player(p,'Raven').waitFor();
  assert.equal(await open(p).count(),0);
  assert.equal(await p.locator('.ft-player').count(),1);
  assert.equal(await filters.locator('[name=role]').inputValue(),'support');
  assert.ok(await focused(button(player(p,'Raven'),'View profile')));

  // The player may switch games between the two reads. Don't reuse the list score.
  await once(p,async route=>{
    const data=await (await route.fetch()).json();
    data.profile.game='BGMI';
    await route.fulfill({json:data});
  });
  page=await view(p,'Raven');
  assert.equal(await page.locator('.tp-hero strong').textContent(),'BGMI');
  assert.equal(await page.locator('.tp-match').count(),0);
  // Both sheets describe the refreshed card, not the list's older copy.
  for (const name of ['Connect','Report or block']) {
    await button(page,name).click();
    assert.equal(await p.locator('dialog[open] .connect-identity span').textContent(),'BGMI · Support');
    await p.keyboard.press('Escape');
    await p.locator('dialog[open]').waitFor({state:'detached'});
  }
  await back(p).click();
  await player(p,'Raven').waitFor();

  // A failed request can be retried, with safety controls and Back still available.
  await once(p,route=>route.abort());
  await button(player(p,'Raven'),'View profile').click();
  await open(p).getByRole('alert').filter({hasText:'Could not reach the marketplace.'}).waitFor();
  assert.ok(await back(p).isVisible());
  assert.ok(await button(open(p),'Report or block').isVisible());
  await button(open(p),'Try again').press('Enter');
  page=await ready(p,'Raven','Find teammates','Recruit');

  const hero=page.locator('.tp-main .tp-hero');
  assert.match(await hero.locator('strong').textContent(),/^valorant$/i);
  assert.equal(await hero.locator('p').textContent(),'Support · High rank');
  assert.ok(await hero.locator('img').isVisible());
  assert.equal(await page.locator('.tp-score strong').textContent(),'95%');
  assert.ok(await page.locator('.tp-score').getByText('How you match',{exact:true}).isVisible());
  // Shared times and everything Raven plays are different facts.
  assert.equal((await page.locator('.tp-shared').textContent()).trim(),'You both play evenings & late');
  const style=page.locator('.tp-side .tp-style');
  await style.getByRole('heading',{name:'Play style'}).waitFor();
  assert.deepEqual(await texts(style.locator('dt')),['Play times','Vibe','Voice chat']);
  assert.deepEqual(await texts(style.locator('dd')),['Afternoons, evenings & late','Competitive','On']);
  assert.ok(await page.getByRole('heading',{name:'Achievements'}).isVisible());
  assert.ok(await page.locator('.tp-awards').getByText('Added by player').isVisible());
  assert.deepEqual(await texts(page.locator('.tp-awards li')),['Scrim finalist']);
  assert.equal(await page.locator('.tp-links').count(),0);
  assert.ok(await page.locator('.tp-privacy').getByText('Chat opens after they accept.').isVisible());
  // Matching preferences count towards the score without revealing the choices themselves.
  assert.doesNotMatch(await page.textContent(),/Hindi|South Asia|1996|Seeking/);
  const shared=(await api(p,'team_profile',{tag:'Raven'})).profile;
  for (const key of ['birthDate','password','email','language','preferredRole','region']) assert.ok(!(key in shared),key+' stays private');

  await layout(p,390,844,{fit:true,name:'mobile'});
  await breakdown(p,match('Raven'));
  await layout(p,1440,900,{fit:true,name:'desktop'});
  await breakdown(p,match('Raven'));
  await layout(p,740,360);
  await breakdown(p,match('Raven'));
  await layout(p,320,720);
  await breakdown(p,match('Raven'));
  await p.setViewportSize({width:390,height:844});

  const dialog=p.locator('dialog[open]');
  for (const [name,inside] of [['Connect','Send invitation'],['Report or block','Block Raven']]) {
    await button(page,name).press('Enter');
    await button(dialog,inside).waitFor();
    if (name==='Connect') {
      const note=dialog.getByLabel('Your message (optional)');
      await note.fill('Two\nlines');
      assert.ok(await button(dialog,inside).isDisabled());
      await note.fill('🎮'.repeat(140));
      assert.ok(await button(dialog,inside).isEnabled());
      await button(dialog,'Duo tonight?').click();
      assert.equal(await note.inputValue(),'Duo tonight?');
      await dialog.getByText('12 / 140').waitFor();
      await dialog.locator('.ta-close').focus();
      await carbonLayout(p,dialog,'28-Connect',{align:'nearest'});
      // Escape leaves the safety menu first and keeps the draft.
      const safety=dialog.locator('.safety > summary');
      await safety.click();
      await dialog.locator('.ta-form').waitFor({state:'hidden'});
      await p.keyboard.press('Escape');
      await dialog.locator('.ta-form').waitFor();
      assert.equal(await note.inputValue(),'Duo tonight?');
      assert.ok(await focused(safety));
    } else {
      await dialog.locator('select').selectOption('harassment');
      await dialog.locator('textarea').fill('They kept sending insults after I asked them to stop.');
      await carbonLayout(p,dialog,'33-Report-and-block',{align:'nearest'});
      await button(dialog,'Review report').click();
      await button(dialog,'Cancel').click();
      assert.equal(await dialog.locator('select').inputValue(),'harassment');
      // The sheet waits for a report in flight. A failure keeps the answers for another try.
      let release;
      const held=new Promise(done=>{release=done;});
      await once(p,async route=>{await held;await route.abort();},'report');
      await button(dialog,'Review report').click();
      await button(dialog,'Send report').click();
      await dialog.locator('.ta-close').click();
      await p.keyboard.press('Escape');
      assert.ok(await dialog.isVisible());
      release();
      await dialog.getByText('Could not reach the marketplace.').waitFor();
      assert.ok(await focused(dialog.locator('.safety-result')));
      assert.equal(await dialog.locator('select').inputValue(),'harassment');
      assert.match(await dialog.locator('textarea').inputValue(),/^They kept sending insults/);
    }
    await p.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.ok(await focused(button(page,name)));
  }
  await button(page,'Connect').click();
  await dialog.waitFor();
  await p.goBack();
  await dialog.waitFor({state:'detached'});
  assert.ok(await focused(button(page,'Connect')));
  await p.goBack();
  await player(p,'Raven').waitFor();

  // Hiding a card also protects it from a list loaded earlier.
  await api(raven,'team_card_save',{...support,visible:false});
  await button(player(p,'Raven'),'View profile').click();
  await open(p).getByRole('alert').filter({hasText:"This profile isn't available."}).waitFor();
  assert.equal(await button(open(p),'Try again').count(),0);
  assert.equal(await p.locator('.tp-hero,.tp-style,.tp-awards').count(),0);
  await api(raven,'team_card_save',support);
  await back(p).click();
  await p.locator('.ft-toggle').click();
  await button(filters,'Clear filters').click();
  await player(p,long).waitFor();

  // Long content wraps, and all four real links open safely.
  page=await view(p,long);
  assert.deepEqual(await texts(page.locator('.tp-awards li')),awards);
  assert.equal(await page.getByText(/You both play/).count(),0);
  assert.deepEqual(await texts(page.locator('.tp-style dd')),['Mornings','Casual','Off']);
  assert.ok(await page.getByRole('heading',{name:'Links',exact:true}).isVisible());
  const shown=await page.locator('.tp-links a').evaluateAll(all=>all.map(a=>({href:a.href,target:a.target,rel:a.rel})));
  assert.deepEqual(shown.map(a=>a.href).sort(),Object.values(links).sort());
  assert.ok(shown.every(a=>a.target==='_blank' && /\bnoopener\b/.test(a.rel)));
  for (const [width,height] of [[320,720],[390,844],[740,360],[1440,900]]) await layout(p,width,height);
  await breakdown(p,match(long));
  await p.setViewportSize({width:390,height:844});
  await back(p).click();

  // Optional sections disappear when empty. Unsafe links and markup never become active.
  page=await view(p,'Nova');
  assert.equal(await page.locator('.tp-awards,.tp-links').count(),0);
  await layout(p,390,844,{fit:true});
  await back(p).click();
  await once(p,async route=>{
    const data=await (await route.fetch()).json();
    data.profile.achievements=['<img src=x> finalist'];
    data.profile.links={x:'javascript:alert(1)',youtube:'https://example.com/@Nova',twitch:'https://twitch.tv/nova'};
    await route.fulfill({json:data});
  });
  page=await view(p,'Nova');
  assert.deepEqual(await texts(page.locator('.tp-awards li')),['<img src=x> finalist']);
  assert.equal(await page.locator('.tp-awards img').count(),0);
  assert.deepEqual(await page.locator('.tp-links a').evaluateAll(all=>all.map(a=>a.href)),['https://twitch.tv/nova']);
  await back(p).click();
  await player(p,'Raven').waitFor();

  // Re-evaluate an invitation that arrived while the list was open.
  await api(nova,'team_invite',{recipient:'Zoya'});
  page=await view(p,'Nova');
  await button(page,'Review request').waitFor();
  assert.equal(await button(page,'Connect').count(),0);
  assert.equal(await page.locator('.tp-match').count(),0);
  assert.equal(await p.evaluate(()=>document.dispatchEvent(new Event('aegis-back',{cancelable:true}))),false);
  await player(p,'Raven').waitFor();

  // A tryout has no match score, so its author's profile must not invent one.
  await api(raven,'team_post_create',{kind:'need_player',game:'valorant',roles:['flex'],headline,schedule,
    rankBand:'high',times:14,note:''});
  await tab(p,'Tryouts').click();
  await p.locator('.rc-post').filter({hasText:headline}).locator('.rc-author').click();
  page=await ready(p,'Raven','Tryouts','Recruit');
  assert.equal(await page.locator('.tp-match').count(),0);
  await button(page,'Apply').click();
  await dialog.getByRole('heading',{name:'Apply for tryout'}).waitFor();
  await p.keyboard.press('Escape');
  await back(p).click();
  await p.locator('.rc-post').filter({hasText:headline}).waitFor();
  await api(raven,'team_post_create',{kind:'need_team',game:'valorant',roles:['support'],rankBand:'high',times:14});
  await button(p,'Find players').click();
  await p.locator('.rc-post .rc-author').click();
  page=await ready(p,'Raven','Tryouts','Recruit');
  await button(page,'Invite to tryout').click();
  await dialog.getByRole('heading',{name:'Invite to tryout'}).waitFor();
  await p.keyboard.press('Escape');
  await back(p).click();
  await p.locator('.rc-tabs [aria-pressed=true]').filter({hasText:'Find players'}).waitFor();

  // Follow one request from Connect to Waiting, Review request and Chat.
  await find(p);
  page=await view(p,'Raven');
  await button(page,'Connect').click();
  await button(dialog,'Send invitation').click();
  await p.getByText('Invite sent!').waitFor();
  assert.equal(await player(p,'Raven').count(),0);
  await dock(p,'Inbox').click();
  await button(p,'Sent').click();
  await button(p.locator('.inbox-request').filter({hasText:'@Raven'}),'View card').click();
  page=await ready(p,'Raven','Inbox','Inbox');
  await page.locator('.tp-actions').getByText('Waiting',{exact:true}).waitFor();
  assert.equal(await button(page,'Connect').count(),0);
  assert.equal(await page.locator('.tp-match').count(),0);
  await back(p).click();
  await p.locator('.inbox-tabs [aria-pressed=true]').filter({hasText:'Sent'}).waitFor();

  await recruit(raven);
  await dock(raven,'Inbox').click();
  await button(raven.locator('.inbox-request').filter({hasText:'@Zoya'}),'View card').click();
  page=await ready(raven,'Zoya','Inbox','Inbox');
  assert.equal(await page.locator('.tp-links a').getAttribute('href'),card.links.x);
  await button(page,'Review request').click();
  await button(raven,'Accept').click();
  await button(raven,'View profile of Zoya').click();
  page=await ready(raven,'Zoya','Inbox','Inbox');
  assert.ok(await button(page,'Chat').isVisible());
  assert.equal(await page.getByText('Chat opens after they accept.').count(),0);
  await back(raven).click();
  await raven.locator('.inbox-tabs [aria-pressed=true]').filter({hasText:'Chats'}).waitFor();
  assert.ok(await focused(button(raven,'View profile of Zoya')));
  await button(raven,'View profile of Zoya').click();
  page=await ready(raven,'Zoya','Inbox','Inbox');
  await button(page,'Chat').click();
  await raven.locator('#session-chat-input').waitFor();
  await button(raven,'Back to chats').click();
  await raven.locator('.inbox-tabs [aria-pressed=true]').filter({hasText:'Chats'}).waitFor();

  assert.deepEqual(errors,[]);
  console.log('Teammate profile passed at 320, 390, 740 and 1440 px, scores, shared times, privacy, links, long and missing content, retry, Back, filters, tryouts, Inbox and request states.');
} finally { await browser.close(); }
