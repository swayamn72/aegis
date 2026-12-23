// Run via scripts/check-market.ps1 -Test new-tryout with the disposable database only.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,api,browser,button,errors,headline,recruit,schedule,shots} from './tryout-fixtures.mjs';

const draft=['We’re a Diamond+ team on the Mumbai server. We need someone who takes calls, stays calm after a loss and can flex between smokes and initiator.',
  'Our achievements\nWon the Monsoon Cup and placed top 4 in two community tournaments.',
  'Tryouts this Sunday.'].join('\n\n');
assert.equal([...draft].length,250);
const picked='Flex · High · Afternoons, Evenings';
const editor=p=>p.locator('#home.recruit-open .teammates.nt-open > form.team-form.rc-editor');
const field=(form,name)=>form.locator('[name='+name+']');
const choice=(form,name,value)=>form.locator('[name='+name+'][value='+value+']');
const options=form=>form.locator('details.nt-options');
const choices=form=>form.locator('.nt-choices');
const submit=form=>button(form,'Post tryout');
const pressed=(p,name)=>p.locator('.rc-tab[aria-pressed=true]').filter({hasText:name}).waitFor();
const text=async locator=>(await locator.innerText()).replace(/\s+/g,' ').trim();

// Posting opens My tryouts. The board behind it keeps the type that was just posted.
async function posted(p,count,tab) {
  await p.getByText('Tryout posted!').waitFor();
  await p.getByText(count+' of 2 active posts',{exact:true}).waitFor();
  assert.equal(await p.locator('.rc-mine article.rc-post').count(),count);
  assert.equal(await p.locator('.rc-tab').filter({visible:true}).count(),0);
  assert.equal(await button(p,'Post').isDisabled(),count===2);
  assert.equal(await p.getByText('Close a tryout to make room for another.').isVisible(),count===2);
  await button(p,'Back to board').click();
  await pressed(p,tab);
}
async function compose(p) {
  await button(p,'Post').click();
  const form=editor(p);
  await form.waitFor();
  return form;
}
async function collapse(form) {
  if (await options(form).evaluate(el=>el.open)) await options(form).locator('summary').click();
  await choices(form).waitFor({state:'hidden'});
}
async function rejected(form,name,error) {
  await submit(form).click();
  if (error) await form.locator('.team-error').filter({hasText:error}).waitFor();
  if (['roles','rankBand','times'].includes(name)) await choices(form).waitFor();
  assert.equal(await form.evaluate(()=>document.activeElement.name),name);
}
async function keepsDraft(form,values) {
  for (const [name,value] of Object.entries(values)) assert.equal(await field(form,name).inputValue(),value,name);
}

async function fits(p,width,height,name) {
  const form=editor(p);
  const size=width+'x'+height+': ';
  await p.setViewportSize({width,height});
  // A collapsed phone layout must still offer the choices once there is room for both columns.
  if (width>=900) await choices(form).waitFor();
  await p.evaluate(async()=>{
    await document.fonts.ready;
    document.activeElement.blur();
    window.scrollTo(0,0);
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width,size+'page width');
  const [head,setup,copy,privacy,foot]=await form.evaluate(el=>[...el.children].map(part=>{
    const {left,right,top,bottom}=part.getBoundingClientRect();
    return {left,right,top,bottom};
  }));
  if (width>=900) {
    assert.ok(copy.right<=setup.left && copy.right<=privacy.left,size+'message sits left of the details');
    assert.ok(privacy.top>=setup.bottom-1,size+'visibility follows the options');
    for (const part of [head,foot]) assert.ok(part.left<=copy.left+1 && part.right>=setup.right-1,size+'full-width bar');
    assert.ok(foot.top>=Math.max(copy.bottom,privacy.bottom)-1,size+'footer comes last');
  } else {
    const parts=[head,setup,copy,privacy,foot];
    for (let i=1;i<parts.length;i++) assert.ok(parts[i].top>=parts[i-1].bottom-1,size+'one column');
  }
  const small=await form.evaluate(el=>[...el.querySelectorAll('button,select,input.ds-input,summary,.team-toggle,.nt-choices label')]
    .filter(item=>item.checkVisibility() && item.getBoundingClientRect().height<43.5).map(item=>item.outerHTML.slice(0,80)));
  assert.deepEqual(small,[],size+'44 px controls');
  const inset=await field(form,'note').evaluate(area=>parseFloat(getComputedStyle(area).paddingTop));
  assert.ok(inset>=8,size+'message has room above its first line');
  if (name) {
    const action=await submit(form).boundingBox();
    assert.ok(action.y+action.height<=height,size+'submit is visible without scrolling');
    assert.ok((await field(form,'note').boundingBox()).height>=200,size+'large message');
    assert.equal(await form.locator('.team-error').textContent(),'',size+'no stale error');
    if (shots) await p.screenshot({path:join(shots,'14-New-tryout-'+name+'.png'),animations:'disabled'});
  }
  // Focus must scroll each control clear of the screen edges and any fixed footer.
  const covered=await form.evaluate(el=>['[name=headline]','[name=schedule]','[name=public]','button.primary','.nt-close'].filter(key=>{
    const item=el.querySelector(key);
    item.focus();
    const box=item.getBoundingClientRect();
    const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
    return !hit || !(item.contains(hit) || hit.closest('label')?.contains(item));
  }));
  assert.deepEqual(covered,[],size+'unobstructed focus');
}

try {
  const zoya=await account('Zoya','blue'),aman=await account('Aman');

  // Layout contract and form defaults.
  await recruit(zoya);
  let form=await compose(zoya);
  assert.deepEqual(await form.evaluate(el=>[...el.children].map(part=>part.classList[0])),
    ['nt-head','nt-setup','nt-copy','nt-privacy','nt-foot']);
  assert.equal(await zoya.locator('.carbon-recruit').count(),0);
  assert.equal(await form.evaluate(el=>el.classList.contains('ds-card')),false);
  for (const bar of await zoya.locator('.xp-nav,#market-nav,.market-bar').all()) assert.equal(await bar.isVisible(),false);
  await form.getByRole('heading',{name:'New tryout',exact:true}).waitFor();
  await button(form,'Cancel').waitFor();
  assert.deepEqual(await field(form,'kind').locator('option').allTextContents(),['Need a player','Need a team']);
  await keepsDraft(form,{kind:'need_player',game:'valorant',headline:'',schedule:'',note:''});
  assert.equal(await field(form,'public').isChecked(),false);
  await choices(form).waitFor();

  // Missing choices reopen the collapsed options.
  await collapse(form);
  await rejected(form,'roles','Pick at least one role.');
  await choice(form,'roles','flex').check();
  await choice(form,'times','Afternoons').uncheck();
  await choice(form,'times','Evenings').uncheck();
  await collapse(form);
  await rejected(form,'times','Pick at least one play time.');
  await choice(form,'times','Afternoons').check();
  await choice(form,'times','Evenings').check();
  const summary=options(form).locator('summary');
  assert.equal(await text(summary),picked);

  await summary.focus();
  await summary.press('Enter');
  await choices(form).waitFor({state:'hidden'});
  assert.equal(await summary.evaluate(el=>el===document.activeElement),true);
  await summary.press('Space');
  await choices(form).waitFor();

  // Limits count characters, so an emoji is one.
  await field(form,'headline').fill('🎮'.repeat(101));
  await rejected(form,'headline','Use a one-line headline up to 100 characters.');
  await field(form,'headline').fill(headline);
  await field(form,'schedule').fill('🎮'.repeat(81));
  await rejected(form,'schedule','Use a one-line schedule up to 80 characters.');
  // Only editing the rejected field clears its error.
  await field(form,'headline').fill('Need a flexible teammate');
  await field(form,'headline').fill(headline);
  assert.equal(await text(form.locator('.team-error')),'Use a one-line schedule up to 80 characters.');
  await field(form,'schedule').fill(schedule);
  assert.equal(await form.locator('.team-error').textContent(),'');
  await field(form,'note').fill('🎮'.repeat(2000));
  assert.match(await text(form.locator('#rc-count')),/^2,?000 \/ 2,000$/);
  assert.equal(await field(form,'note').getAttribute('aria-invalid'),'false');
  await field(form,'note').fill(draft);
  assert.equal(await text(form.locator('#rc-count')),'250 / 2,000');

  // Both the open and collapsed options must fit.
  await fits(zoya,320,620);
  await collapse(form);
  await fits(zoya,320,620);
  await fits(zoya,360,800);
  await fits(zoya,740,360);
  await fits(zoya,390,844,'mobile');
  await fits(zoya,1440,900,'desktop');
  await zoya.setViewportSize({width:390,height:844});

  // A failed request keeps the draft. The retry can only be sent once.
  let attempts=0,release;
  const held=new Promise(done=>release=done);
  await zoya.route('**/api/market',async route=>{
    if (route.request().postDataJSON().action!=='team_post_create') return route.continue();
    if (++attempts===1) return route.abort();
    await held;
    await route.continue();
  });
  await submit(form).click();
  await form.locator('.team-error:not(:empty)').waitFor();
  // A failed request is not a field error, so editing leaves it visible.
  await field(form,'schedule').fill('Sunday afternoon');
  await field(form,'schedule').fill(schedule);
  await form.locator('.team-error:not(:empty)').waitFor();
  await keepsDraft(form,{kind:'need_player',game:'valorant',headline,schedule,note:draft});
  assert.equal(await text(summary),picked);
  assert.equal(await choice(form,'roles','flex').isChecked(),true);
  await submit(form).click();
  assert.equal(await form.locator('button.primary').isDisabled(),true);
  await form.evaluate(el=>el.dispatchEvent(new Event('submit',{cancelable:true})));
  release();
  await posted(zoya,1,'Find a team');
  assert.equal(attempts,2);
  await zoya.unroute('**/api/market');
  const mine=(await api(zoya,'team_my_posts')).posts;
  assert.equal(mine.length,1);
  const {kind,roles,rankBand,times,note,public:open}=mine[0];
  assert.deepEqual({kind,roles,rankBand,times,note,open},
    {kind:'need_player',roles:['flex'],rankBand:'high',times:6,note:draft,open:false});
  assert.equal((await api(aman,'explore_posts')).posts.length,0);
  assert.equal((await api(aman,'team_posts',{kind:'need_player',game:'valorant'})).posts[0].headline,headline);

  // The other post type carries over from its tab and accepts every field at its limit.
  await button(zoya,'Find players').click();
  form=await compose(zoya);
  await keepsDraft(form,{kind:'need_team'});
  await choice(form,'roles','flex').check();
  const full={headline:'🎮'.repeat(100),schedule:'🎮'.repeat(80),note:'🎮'.repeat(2000)};
  for (const [name,value] of Object.entries(full)) await field(form,name).fill(value);
  const notice=form.locator('#team-public-notice');
  assert.ok((await field(form,'public').getAttribute('aria-describedby')).split(' ').includes('team-public-notice'));
  assert.match(await text(notice),/signed-in/i);
  await field(form,'public').check();
  assert.match(await text(notice),/guests.*username.*message/i);
  await submit(form).click();
  await posted(zoya,2,'Find players');
  const shared=(await api(aman,'explore_posts')).posts;
  assert.deepEqual(shared.map(p=>p.headline),[full.headline]);
  assert.equal(await button(zoya,'Post').isDisabled(),true);

  // Cancel posts nothing and returns to the same tab.
  await recruit(aman);
  await button(aman,'Find players').click();
  form=await compose(aman);
  await field(form,'headline').fill('Not posted');
  await button(form,'Cancel').press('Enter');
  await aman.locator('.carbon-recruit .xp-nav').waitFor();
  assert.equal(await aman.locator('.nt-open').count(),0);
  await pressed(aman,'Find players');
  assert.equal((await api(aman,'team_my_posts')).posts.length,0);

  // Without a card there is no default rank, and only a public post is allowed.
  form=await compose(aman);
  await field(form,'kind').selectOption('need_player');
  await choice(form,'roles','entry').check();
  await choice(form,'times','Evenings').check();
  await field(form,'headline').fill('Entry player wanted');
  await field(form,'note').fill(draft);
  await collapse(form);
  await rejected(form,'rankBand');
  await choice(form,'rankBand','mid').check();
  await rejected(form,'public','Turn on public visibility to post without a visible player card.');
  assert.equal((await api(aman,'team_my_posts')).posts.length,0);

  // Posts made elsewhere can use up the limit while this draft is open.
  const other={kind:'need_team',game:'valorant',roles:['entry'],rankBand:'mid',times:4,public:true};
  const {id}=await api(aman,'team_post_create',other);
  await api(aman,'team_post_create',other);
  await field(form,'public').check();
  await submit(form).click();
  await form.getByText('Close a post first. You can have 2 at a time.').waitFor();
  await keepsDraft(form,{kind:'need_player',headline:'Entry player wanted',note:draft});
  await api(aman,'team_post_close',{id});
  await submit(form).click();
  await posted(aman,2,'Find a team');
  const saved=(await api(aman,'team_my_posts')).posts.find(p=>p.headline==='Entry player wanted');
  assert.equal(saved.public,true);
  assert.equal(saved.note,draft);

  assert.deepEqual(errors,[]);
  console.log('Passed New tryout at 320, 360, 390, 740 and 1440 px, options, limits, retry, visibility, cancel and active posts.');
} finally {
  await browser.close();
}
