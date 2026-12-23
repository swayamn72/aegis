// scripts/check-market.ps1 -Test manage-offers. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const spec={kind:'session',game:'valorant',format:'solo',price:300,units:1,valid_days:30};
const longTitle='Advanced duelist entry timing and post-plant decision drills';
assert.equal(longTitle.length,60);

try {
  const p=await account('Zoya');
  const screen=p.locator('.manage-offers');
  const rows=screen.locator('.mo-list .mo-row');
  const editor=screen.locator('.mo-editor');
  const field=name=>editor.locator('[name='+name+']');
  // The server lists offers by random ID, so always find a row by its title.
  const row=title=>rows.filter({has:p.getByText(title,{exact:true})});
  const tap=name=>button(screen,name).click();
  const summary=text=>screen.getByText(text,{exact:true}).waitFor();
  const saved=async title=>(await api(p,'mine')).offers.find(f=>f.title===title);
  const activeCount=()=>button(p.locator('.coach-dashboard'),'Active offers').locator('strong').innerText();

  async function listReady() {
    await screen.getByRole('heading',{name:'Manage offers',exact:true}).waitFor();
    await button(screen,'Add offer').waitFor();
  }
  async function open(role='Coach') {
    await p.goto(base);
    await button(p.locator('#explore .xp-nav'),'Profile').click();
    await button(p.locator('.carbon-account'),role+' dashboard').click();
    await button(p.locator('.coach-dashboard'),'Active offers').click();
    await listReady();
  }
  async function toDashboard(role='Coach') {
    await tap('Dashboard');
    await p.locator('.coach-dashboard').getByRole('heading',{name:role+' dashboard',exact:true}).waitFor();
    assert.equal(await screen.count(),0);
  }
  async function openEditor(name) {
    await editor.waitFor();
    await screen.getByRole('heading',{name,exact:true}).waitFor();
    // Games load after the form. The saved game is selected in the same step.
    await field('game').locator('option[value=valorant]').waitFor({state:'attached'});
  }
  async function checkRow(title,state,meta) {
    await row(title).locator('.mo-state').getByText(state,{exact:true}).waitFor();
    assert.equal(await row(title).count(),1);
    if (meta) assert.equal((await row(title).locator('.mo-meta').textContent()).trim(),meta);
    await button(row(title),'Edit').waitFor();
    await button(row(title),state==='Active'?'Pause':'Resume').waitFor();
    await button(row(title),'More actions for '+title).waitFor();
  }
  async function layout(width,height,last,side) {
    await p.setViewportSize({width,height});
    const {overflow,small}=await screen.evaluate(async root=>{
      await document.fonts.ready;
      await Promise.all([...root.querySelectorAll('img')].map(image=>image.decode()));
      // Let Edge finish restoring the focused field's scroll position after a resize.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const name=x=>(x.getAttribute('aria-label') || x.textContent.trim() || x.className || x.tagName).slice(0,70);
      return {
        overflow:[document.documentElement,root,...root.querySelectorAll('button,h2,input,select,textarea,.mo-list,.mo-row,.mo-row *')]
          .filter(x=>x.clientWidth && (x.scrollWidth>x.clientWidth+1 || x.getBoundingClientRect().right>innerWidth+1)).map(name),
        small:[...root.querySelectorAll('button')].filter(x=>{
          const box=x.getBoundingClientRect();
          return box.width && (box.width<43.5 || box.height<43.5);
        }).map(name),
      };
    });
    assert.deepEqual(overflow,[],'Overflow at '+width+': '+overflow.join(', '));
    assert.deepEqual(small,[],'Under 44px at '+width+': '+small.join(', '));
    // The end of the page must scroll clear of the fixed dock.
    await p.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY+innerHeight>=document.documentElement.scrollHeight-1);
    const dock=await screen.locator('.xp-nav').boundingBox();
    assert.ok(Math.abs(dock.y+dock.height-height)<=1,'Dock at '+width);
    const end=await last.boundingBox();
    assert.ok(end.y+end.height<=dock.y+1,'Last control clears the dock at '+width);
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    if (side) {
      const visible=await last.boundingBox();
      assert.ok(visible.y+visible.height<=dock.y+1,'Four offers fit above the dock at '+width);
    }
    if (side && shots) {
      await p.mouse.move(0,0);
      await p.screenshot({path:join(shots,'19-Manage-offers-'+side+'.png'),animations:'disabled'});
    }
  }

  const tomorrow=(Math.floor(Date.now()/86400000)+1)*86400;
  const profile=await api(p,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo practice',
    achievement:'Regional finalist',slots:[tomorrow+36000,tomorrow+122400]});
  assert.equal(profile.status,'approved');

  // Empty state, then the first offer through the editor.
  await open();
  await screen.getByText(/^0 of 12 active/).waitFor();
  assert.equal(await rows.count(),0);
  assert.equal(await p.title(),'Aegis · Manage offers');
  assert.equal(await screen.locator('.xp-nav [aria-current=page]').textContent(),'Profile');
  assert.equal(await p.locator('.seller-tabs:visible,.market-bar:visible,#market-nav:visible').count(),0);
  await tap('Add offer');
  await openEditor('New offer');
  assert.equal(await field('kind').locator('option[value=match_pack]').count(),0,'Match packs need Pro approval');
  await api(p,'offer',{...spec,kind:'match_pack',title:'Play together'},403);
  await field('kind').selectOption('gameplay_review');
  await field('title').fill('VOD feedback');
  await field('game').selectOption('valorant');
  await field('format').selectOption('solo');
  await field('units').fill('1');
  await field('price').fill('300');
  await field('turnaround_days').fill('2');
  await layout(320,720,button(editor,'Save offer'));
  await layout(1440,900,button(editor,'Save offer'));
  await button(editor,'Save offer').click();
  await listReady();
  await checkRow('VOD feedback','Active');
  const vod=await saved('VOD feedback');
  assert.deepEqual([vod.kind,vod.game,vod.format,vod.units,vod.price,vod.turnaround_days,vod.active],
    ['gameplay_review','valorant','solo',1,300,2,true]);

  await api(p,'offer',{...spec,title:'Ranked coaching'});
  await api(p,'offer',{...spec,title:'Aim practice'});
  await api(p,'offer',{...spec,title:'Weekly training plan',kind:'weekly_plan',units:4,active:false});
  await open();
  await summary('3 of 12 active · 1 paused');
  await summary('Free during beta');
  assert.equal(await rows.count(),4);
  await checkRow('Ranked coaching','Active','VALORANT · Solo · 1 hour');
  await checkRow('Aim practice','Active','VALORANT · Solo · 1 hour');
  await checkRow('VOD feedback','Active','VALORANT · 1 review · Within 2 days');
  await checkRow('Weekly training plan','Paused','VALORANT · Solo · 4 sessions');
  assert.doesNotMatch(await screen.textContent(),/₹|You receive|commission|seller/i);
  for (const [width,height,side] of [[390,844,'mobile'],[1440,900,'desktop'],[740,360],[320,720]]) {
    await layout(width,height,rows.last(),side);
  }

  // Fail one write at a time in the browser. The api helper still reaches the real server.
  let fail;
  await p.route('**/api/market',route=>{
    if (!fail || route.request().postDataJSON()?.action!==fail) return route.continue();
    fail=null;
    return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
  });
  fail='offer_pause';
  await button(row('Aim practice'),'Pause').click();
  await screen.getByText('Temporarily unavailable').waitFor();
  await checkRow('Aim practice','Active');
  assert.equal((await saved('Aim practice')).active,true);
  await button(row('Aim practice'),'Pause').click();
  await checkRow('Aim practice','Paused');
  await summary('2 of 12 active · 2 paused');
  assert.equal((await saved('Aim practice')).active,false);
  await toDashboard();
  assert.equal(await activeCount(),'2');
  await open();
  await button(row('Aim practice'),'Resume').click();
  await checkRow('Aim practice','Active');
  await summary('3 of 12 active · 1 paused');
  assert.equal((await saved('Aim practice')).active,true);

  // Back discards an edit. A failed save keeps it, and the saved price survives.
  const original=await saved('Ranked coaching');
  await button(row('Ranked coaching'),'Edit').click();
  await openEditor('Edit offer');
  assert.equal(await field('title').inputValue(),'Ranked coaching');
  assert.equal(await field('game').inputValue(),'valorant');
  await field('title').fill('Discarded title');
  await tap('Back');
  await listReady();
  await checkRow('Ranked coaching','Active');
  assert.equal(await row('Discarded title').count(),0);
  await button(row('Ranked coaching'),'Edit').click();
  await openEditor('Edit offer');
  await field('title').fill(longTitle);
  await field('description').fill('Bring one recent match.');
  fail='offer';
  await button(editor,'Save offer').click();
  await screen.getByText('Temporarily unavailable').waitFor();
  assert.equal(await field('title').inputValue(),longTitle);
  await button(editor,'Save offer').click();
  await listReady();
  await checkRow(longTitle,'Active','VALORANT · Solo · 1 hour');
  assert.equal(await rows.count(),4);
  const edited=await saved(longTitle);
  assert.deepEqual([edited.id,edited.price,edited.units,edited.description],
    [original.id,300,1,'Bring one recent match.']);
  await layout(320,720,rows.last());

  // Delete needs a second step and can be cancelled.
  const more=()=>button(row('Aim practice'),'More actions for Aim practice').click();
  await more();
  await tap('Delete');
  await button(screen,'Confirm delete').waitFor();
  await layout(320,720,rows.last());
  await tap('Keep offer');
  await button(screen,'Confirm delete').waitFor({state:'hidden'});
  await checkRow('Aim practice','Active');
  assert.ok(await saved('Aim practice'));
  // Keep offer may close the menu or return to it.
  if (!await button(screen,'Delete').isVisible()) await more();
  await tap('Delete');
  await tap('Confirm delete');
  await row('Aim practice').waitFor({state:'detached'});
  await summary('2 of 12 active · 1 paused');
  assert.equal(await saved('Aim practice'),undefined);
  await toDashboard();
  assert.equal(await activeCount(),'2');

  // Pro approval unlocks match packs in the same editor.
  await api(p,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['pro-approve','Zoya'],{windowsHide:true});
  await open('Pro');
  await tap('Add offer');
  await openEditor('New offer');
  await field('kind').selectOption('match_pack');
  await field('title').fill('Play together');
  await field('game').selectOption('valorant');
  await field('units').fill('5');
  await button(editor,'Save offer').click();
  await listReady();
  await checkRow('Play together','Active');
  const pack=await saved('Play together');
  assert.deepEqual([pack.kind,pack.units,pack.active],['match_pack',5,true]);

  // A new kind suggests its own validity. A custom value survives a price change, saving and reopening.
  await button(row(longTitle),'Edit').click();
  await openEditor('Edit offer');
  await field('kind').selectOption('monthly_plan');
  assert.equal(await field('valid_days').inputValue(),'42');
  await field('valid_days').fill('55');
  await field('price').fill('450');
  assert.equal(await field('valid_days').inputValue(),'55');
  await button(editor,'Save offer').click();
  await listReady();
  await checkRow(longTitle,'Active','VALORANT · Solo · 1 session');
  await button(row(longTitle),'Edit').click();
  await openEditor('Edit offer');
  assert.deepEqual([await field('kind').inputValue(),await field('valid_days').inputValue(),await field('price').inputValue()],
    ['monthly_plan','55','450']);
  // A kind change must not silently replace the coach's custom validity.
  await field('kind').selectOption('weekly_plan');
  assert.equal(await field('valid_days').inputValue(),'55');
  await tap('Back');
  await listReady();
  await checkRow(longTitle,'Active','VALORANT · Solo · 1 session');
  const plan=await saved(longTitle);
  assert.deepEqual([plan.kind,plan.valid_days,plan.price],['monthly_plan',55,450]);

  // A full list still scrolls clear of the dock. The server holds the limit.
  for (let i=1;i<=9;i++) await api(p,'offer',{...spec,title:'Extra session '+i});
  await api(p,'offer',{...spec,title:'One too many'},409);
  await open('Pro');
  await summary('12 of 12 active · 1 paused');
  assert.equal(await rows.count(),13);
  await tap('Add offer');
  await openEditor('New offer');
  const active=editor.locator('.active-pick input');
  assert.equal(await active.isChecked(),false);
  assert.ok(await active.isDisabled());
  await tap('Back');
  await listReady();
  await layout(390,844,rows.last());
  await toDashboard('Pro');
  assert.equal(await activeCount(),'12');

  // 27 offers need a second page. Offers on the first page depend on random IDs.
  for (let i=1;i<=14;i++) await api(p,'offer',{...spec,title:'Paused drill '+i,active:false});
  await open('Pro');
  await screen.getByText(/Counts marked/).waitFor();
  assert.equal(await rows.count(),24);
  fail='mine';
  await tap('More offers');
  await screen.getByText('Temporarily unavailable').waitFor();
  assert.equal(await rows.count(),24);
  await tap('More offers');
  await summary('12 of 12 active · 15 paused');
  const allLoaded=async()=>{
    const ids=await rows.evaluateAll(list=>list.map(x=>x.id));
    assert.equal(ids.length,27);
    assert.equal(new Set(ids).size,27,'No duplicate offers');
    assert.equal(await button(screen,'More offers').count(),0);
    assert.equal(await screen.getByText(/Counts marked/).count(),0);
  };
  const resumes=()=>button(screen,'Resume').evaluateAll(list=>list.map(x=>x.disabled));
  await allLoaded();
  assert.deepEqual(await resumes(),Array(15).fill(true),'Resume is disabled at the limit');

  const activeTitle=await rows.filter({has:p.locator('.mo-state.active')}).first().getByRole('heading').textContent();
  await button(row(activeTitle),'Pause').click();
  await checkRow(activeTitle,'Paused');
  await summary('11 of 12 active · 16 paused');
  await allLoaded();
  assert.deepEqual(await resumes(),Array(16).fill(false),'Resume is available below the limit');
  await button(row('Paused drill 14'),'Resume').click();
  await checkRow('Paused drill 14','Active');
  await summary('12 of 12 active · 15 paused');
  await allLoaded();

  // Check both pages on the server. The dashboard counts only the first and marks it with +.
  const first=await api(p,'mine');
  const second=await api(p,'mine',{afterOffer:first.afterOffer});
  const stored=[...first.offers,...second.offers];
  assert.equal(stored.length,27);
  assert.equal(stored.filter(f=>f.active).length,12);
  assert.equal(stored.find(f=>f.title===activeTitle).active,false);
  assert.equal(stored.find(f=>f.title==='Paused drill 14').active,true);
  await toDashboard('Pro');
  assert.equal(await activeCount(),first.offers.filter(f=>f.active).length+'+');
  assert.deepEqual(errors,[]);
  console.log('Passed manage offers at four widths, empty state, add, edit, pause, resume, delete, retry, counts, saved prices, match pack access and the active limit.');
} finally {
  await browser.close();
}
