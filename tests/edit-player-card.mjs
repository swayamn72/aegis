// Run via scripts/check-market.ps1 -BuildFolder matching25 -Test edit-player-card
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,recruit,shots} from './tryout-fixtures.mjs';

const original={game:'valorant',role:'entry',rankBand:'high',vibe:'competitive',times:12,voice:true,
  mascot:'blue',preferredRole:'support',language:'Hindi',region:'South Asia',visible:true,
  achievements:['Scrim finalist'],links:{x:'https://x.com/Zoya'}};
const mine=async p=>(await api(p,'team_card_get')).card;
const toggleGame=action=>execFileSync(process.env.AEGIS_TEST_BIN,[action,'valorant'],{windowsHide:true,stdio:'ignore'});
const active=el=>el.evaluate(e=>e===document.activeElement);
const form=p=>p.locator('.pc-form');
const head=p=>p.locator('.pc-open .rc-head');
const field=(p,key)=>form(p).locator('[name='+key+']');
const back=p=>button(head(p),'Find teammates');
const edit=p=>button(p.locator('.ft-card'),'Edit card');
const save=p=>button(form(p),'Save changes');
const dialog=p=>p.locator('.pc-confirm[open]');
const prefs=p=>form(p).locator('summary').filter({hasText:'Teammate preferences'});
const more=p=>form(p).locator('summary').filter({hasText:'Achievements & links'});
const dock=(p,text)=>button(p.locator('.pc-open .xp-nav'),text);
const find=p=>button(p.locator('.team-tabs'),'Find teammates').click();
const mascot=p=>button(p,'Change player card mascot');

async function inspect(p,width,height,name) {
  await p.setViewportSize({width,height});
  await edit(p).press('Enter');
  await form(p).waitFor();
  await p.mouse.move(0,0);
  assert.equal(await p.title(),'Aegis · Edit player card');
  assert.equal(await p.locator('.pc-open .xp-nav [aria-current=page]').innerText(),'Recruit');
  assert.equal(await form(p).locator('h1').textContent(),'Edit player card');
  assert.ok(await active(form(p).locator('h1')));
  assert.equal(await prefs(p).locator('small').innerText(),'Support · Hindi · South Asia');
  assert.equal(await field(p,'language').isVisible(),width>=900);
  assert.deepEqual(await field(p,'times').evaluateAll(els=>els.filter(el=>el.checked).map(el=>el.value)),['Evenings','Late']);
  const issues=await form(p).evaluate(async el=>{
    await document.fonts.ready;
    await Promise.all([...el.parentNode.querySelectorAll('img')].map(img=>img.decode()));
    window.scrollTo(0,0);
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const box=e=>e.getBoundingClientRect(),find=s=>el.querySelector(s);
    const dock=box(el.parentNode.querySelector('.xp-nav')),issues=[];
    if (document.documentElement.scrollWidth>innerWidth || Math.round(dock.bottom)!==innerHeight) issues.push('viewport');
    for (const item of el.parentNode.querySelectorAll('button,summary,h1,label,legend,select,.ds-chip,.pc-settings,.pc-main')) {
      if (!item.checkVisibility() || !item.clientWidth) continue;
      const b=box(item);
      if (b.left<0 || b.right>innerWidth+1 || item.scrollWidth>item.clientWidth+1) issues.push('overflow '+item.textContent);
      if (item.matches('button,select,summary,.pc-times label,.team-toggle') && b.height<43.5) issues.push('tap '+item.textContent);
    }
    if (innerHeight>=844 && box(find('[type=submit]')).bottom>dock.top) issues.push('save behind dock');
    const main=box(find('.pc-main')),settings=box(find('.pc-settings'));
    if (innerWidth>=900?main.right>settings.left:main.bottom>settings.top+1) issues.push('columns');
    return issues;
  });
  if (shots && name) await p.screenshot({path:join(shots,'26-Edit-player-card-'+name+'.png'),animations:'disabled'});
  assert.deepEqual(issues,[],width+' layout');
  for (const item of [save(p),more(p),field(p,'game'),mascot(p),back(p)]) {
    await item.focus();
    assert.ok(await item.evaluate(e=>{
      const b=e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
    }),width+' keyboard focus above dock for '+item);
  }
  await back(p).press('Enter');
  await edit(p).waitFor();
  assert.ok(await active(edit(p)));
  assert.deepEqual(await mine(p),original);
}

try {
  const p=await account('Zoya');
  await api(p,'player_profile_save',{username:'Zoya',mascot:'yellow',games:[]});
  await api(p,'team_card_save',original);
  await recruit(p);
  await find(p);
  await inspect(p,390,844,'mobile');
  await inspect(p,1440,900,'desktop');
  await inspect(p,320,720);
  await inspect(p,740,360);
  await p.setViewportSize({width:390,height:844});

  // A failed load returns to the correct origin or retries the editor.
  let fail=true;
  await p.route('**/api/market',route=>{
    if (fail && route.request().postDataJSON().action==='team_card_get') {
      fail=false;
      return route.abort();
    }
    return route.continue();
  });
  await edit(p).click();
  await button(p,'Try again').click();
  await form(p).waitFor();
  await mascot(p).press('Space');
  for (const colour of ['orange','yellow','blue','red']) {
    await field(p,'mascot').and(p.locator('[value='+colour+']')).check();
    assert.equal(await mascot(p).locator('img').getAttribute('src'),'./aegi-'+(colour==='blue'?'play':colour)+'.webp');
  }
  await p.keyboard.press('Escape');
  assert.ok(await active(mascot(p)));
  const appBack=()=>p.evaluate(()=>document.dispatchEvent(new Event('aegis-back',{cancelable:true})));
  const alert=()=>p.evaluate(()=>document.dispatchEvent(new CustomEvent('aegis-open',{detail:'inbox'})));
  assert.equal(await appBack(),false);
  await dialog(p).waitFor();
  assert.equal(await appBack(),false);
  await dialog(p).waitFor({state:'hidden'});
  await alert();
  await button(dialog(p),'Keep editing').click();
  await dock(p,'Profile').click();
  await button(dialog(p),'Keep editing').click();
  assert.equal(await form(p).locator('[name=mascot]:checked').inputValue(),'red');
  await p.goBack();
  await dialog(p).waitFor();
  await p.keyboard.press('Escape');
  await back(p).click();
  await button(dialog(p),'Discard changes').click();
  await edit(p).waitFor();
  assert.deepEqual(await mine(p),original);
  await edit(p).click();
  await form(p).waitFor();
  await p.goBack();
  await edit(p).waitFor();

  // Invalid controls must become reachable even when their details are collapsed.
  await edit(p).click();
  for(const time of ['Evenings','Late']) await form(p).locator('[value='+time+']').uncheck();
  await save(p).click();
  await form(p).getByText('Pick at least one play time.').waitFor();
  assert.ok(await active(field(p,'times').first()));
  await form(p).locator('[value=Mornings]').check();
  await more(p).press('Enter');
  const award=field(p,'achievement').nth(1);
  await award.fill('🎮'.repeat(61));
  await more(p).click();
  await save(p).click();
  assert.ok(await active(award));
  await award.fill('🎮'.repeat(60));
  await field(p,'x').fill('https://x.com.invalid/Zoya');
  await more(p).click();
  await save(p).click();
  assert.ok(await active(field(p,'x')));
  await field(p,'x').fill('https://twitter.com/Zoya/');
  await field(p,'twitch').fill('https://twitch.tv/Zoya');
  await more(p).click();
  await prefs(p).press('Space');
  await field(p,'preferredRole').selectOption('');
  await field(p,'language').selectOption('Tamil');
  await field(p,'region').selectOption('Southeast Asia');
  await prefs(p).click();
  assert.equal(await prefs(p).locator('small').innerText(),'Tamil · Southeast Asia');
  await field(p,'role').selectOption('shotcaller');
  await field(p,'rankBand').selectOption('mid');
  await field(p,'vibe').selectOption('focused');
  await field(p,'voice').uncheck();
  await field(p,'visible').uncheck();
  await form(p).getByText(/except public tryouts/).waitFor();
  await mascot(p).click();
  await form(p).getByRole('radio',{name:'Orange'}).check();
  await mascot(p).click();
  let writes=0;
  await p.route('**/api/market',async route=>{
    if (route.request().postDataJSON().action==='team_card_save' && ++writes===1) return route.abort();
    await route.continue();
  });
  await save(p).click();
  await form(p).getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await field(p,'role').inputValue(),'shotcaller');
  assert.deepEqual(await mine(p),original);
  await save(p).press('Enter');
  await p.getByText(/Your card is hidden/).waitFor();
  assert.equal(writes,2);
  const changed={...original,role:'shotcaller',rankBand:'mid',vibe:'focused',voice:false,times:1,
    language:'Tamil',region:'Southeast Asia',mascot:'orange',visible:false,achievements:['Scrim finalist','🎮'.repeat(60)],
    links:{...original.links,twitch:'https://twitch.tv/Zoya'}};
  delete changed.preferredRole;
  assert.deepEqual(await mine(p),changed);
  assert.equal((await api(p,'me')).mascot,'yellow');

  // An inactive game may be hidden, but it cannot be made visible again.
  toggleGame('game-hide');
  await edit(p).click();
  await form(p).getByText(/This game is unavailable/).waitFor();
  await field(p,'visible').check();
  await save(p).click();
  assert.ok(await active(field(p,'game')));
  assert.equal(writes,2);
  await field(p,'visible').uncheck();
  await save(p).click();
  await p.getByText(/game is unavailable/).waitFor();
  assert.deepEqual(await mine(p),changed);
  await p.setViewportSize({width:1440,height:900});
  await edit(p).click();
  assert.equal(await field(p,'language').inputValue(),'Tamil');
  await field(p,'game').selectOption('bgmi');
  await field(p,'visible').check();
  await save(p).click();
  await p.getByText('No matches yet. Check back later.').waitFor();
  assert.deepEqual(await mine(p),{...changed,game:'bgmi',visible:true});
  toggleGame('game-show');
  await edit(p).click();
  await field(p,'voice').check();
  await field(p,'voice').uncheck();
  await dock(p,'Explore').click();
  await p.locator('#explore .xp-nav').waitFor();

  const other=await account('CardTestLongName');
  await other.setViewportSize({width:320,height:720});
  await recruit(other);
  await button(other.locator('.team-tabs'),'My tryouts').click();
  await button(other,'Create player card').click();
  await button(form(other),'Browse tryouts without a card').click();
  await button(other.locator('.team-tabs'),'My tryouts').click();
  await button(other,'Create player card').click();
  assert.equal(await field(other,'visible').isChecked(),false);
  await button(form(other),'Create card').click();
  assert.ok(await active(field(other,'game')));
  assert.equal(await mine(other),null);
  await field(other,'game').selectOption('valorant');
  await field(other,'role').selectOption('flex');
  await field(other,'rankBand').selectOption('mid');
  await field(other,'vibe').selectOption('casual');
  await form(other).locator('[value=Afternoons]').check();
  await prefs(other).click();
  await more(other).click();
  await mascot(other).click();
  assert.equal(await other.evaluate(()=>document.documentElement.scrollWidth),320);
  await button(form(other),'Create card').click();
  await button(other,'Edit player card').waitFor();
  assert.deepEqual(await mine(other),{game:'valorant',role:'flex',rankBand:'mid',vibe:'casual',times:2,
    voice:false,visible:false,mascot:'blue',achievements:[],links:{}});
  await button(other,'Edit player card').click();
  await button(head(other),'My tryouts').click();
  await button(other,'Back to board').waitFor();
  await button(other.locator('.carbon-recruit .xp-nav'),'Profile').click();
  await button(other,'Player card').click();
  await form(other).waitFor();
  assert.equal(await dock(other,'Profile').getAttribute('aria-current'),'page');
  await field(other,'voice').check();
  await button(head(other),'Account').click();
  await button(dialog(other),'Discard changes').click();
  await other.getByText('Hidden from player search').waitFor();
  assert.equal((await mine(other)).voice,false);

  // A private tryout has its own entry point. Showing a card does not send an application.
  await api(p,'team_post_create',{kind:'need_player',game:'bgmi',times:4,rankBand:'high',roles:['entry']});
  await button(other.locator('.carbon-account .xp-nav'),'Recruit').click();
  const gameFilter=other.locator('.rc-filters [name=game]');
  await gameFilter.selectOption('bgmi');
  const show=button(other,'Show your player card to apply');
  await show.click();
  await button(head(other),'Tryouts').click();
  await show.click();
  await field(other,'visible').check();
  await save(other).click();
  await button(other,'Apply for tryout').waitFor();
  assert.equal(await gameFilter.inputValue(),'bgmi');
  assert.equal((await mine(other)).visible,true);
  assert.deepEqual((await api(other,'team_invites')).outgoing,[]);
  assert.deepEqual(errors,[]);
  console.log('Edit player card passed at 320, 390, 740 and 1440 px, four mascots, preferences, visibility, validation, retry, browser Back, dock, hidden games and all four entry points.');
} finally {
  await browser.close();
}
