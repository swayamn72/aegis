// Run via scripts/check-market.ps1 -Test apply-for-tryout with payments disabled.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,api,browser,button,errors,headline,note,recruit,schedule,shots} from './tryout-fixtures.mjs';

const draft='Diamond 2. I play Omen and Sova, take calls well and can try out this Sunday.';
const sheet=p=>p.locator('dialog.ta-sheet[open]');
const message=p=>sheet(p).getByRole('textbox',{name:'Your message (optional)'});
const send=p=>button(sheet(p),'Send application');
const toggle=p=>sheet(p).locator('.ta-post summary');
const apply=p=>button(p.locator('.rc-feed'),'Apply for tryout');
async function layout(p,width,height,name) {
  await p.setViewportSize({width,height});
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('dialog[open] img')].map(img=>img.decode()));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
  const area=await sheet(p).boundingBox();
  assert.ok(area.y>=0 && area.y+area.height<=height+1);
  if (width<700) {
    assert.equal(area.width,width);
    assert.ok(Math.abs(area.y+area.height-height)<1);
  } else {
    assert.ok(area.width<=560);
    assert.ok(Math.abs(area.x*2+area.width-width)<2 && Math.abs(area.y*2+area.height-height)<2);
  }
  assert.equal(await sheet(p).evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  if (!name) return;
  assert.ok(await sheet(p).evaluate(el=>el.scrollHeight<=el.clientHeight+1),'all controls fit at '+width);
  if (shots) {
    await p.mouse.move(0,0);
    await p.evaluate(()=>document.activeElement?.blur());
    await p.screenshot({path:join(shots,'11-Apply-for-tryout-'+name+'.png'),animations:'disabled'});
  }
}

try {
  const zoya=await account('Zoya','blue'),nox=await account('Nox'),player=await account('Aman');
  const details={game:'valorant',kind:'need_player',roles:['flex'],rankBand:'high',times:6,public:true};
  const first=await api(nox,'team_post_create',{...details,game:'bgmi'});
  await api(player,'team_invite',{recipient:'Nox',post:first.id});
  const post=await api(zoya,'team_post_create',{...details,headline,schedule,note});
  const full='<b>Flex</b>\n\n'+'x'.repeat(1987);
  assert.equal(full.length,2000);
  await api(zoya,'team_post_create',{...details,kind:'need_team',public:false,note:full});
  await recruit(player);
  await button(player,'Read more').click();
  await apply(player).click();
  const dialog=sheet(player),input=message(player);
  assert.equal(await input.inputValue(),'');
  assert.equal(await dialog.locator('#ta-count').innerText(),'0 / 140');
  assert.ok(await send(player).isEnabled());
  assert.equal(await dialog.locator('.ta-left').innerText(),'4 of 5 requests left');
  assert.equal(await dialog.locator('.ta-author img').getAttribute('src'),'./aegi-play.webp');
  assert.equal(await dialog.locator('.ta-privacy').innerText(),'@Zoya will see your username and message. Chat opens if they accept.');
  await dialog.getByText(headline).waitFor();
  await dialog.getByText(schedule).waitFor();
  await input.fill(draft);
  assert.equal(await dialog.locator('#ta-count').innerText(),'77 / 140');
  await layout(player,390,844,'mobile');
  await layout(player,1440,900,'desktop');
  await layout(player,320,700);
  await toggle(player).press('Enter');
  const copy=dialog.locator('.team-note');
  assert.ok(await copy.isVisible());
  assert.equal(await copy.textContent(),note);
  await toggle(player).click();
  assert.ok(await copy.isHidden());
  assert.equal(await input.inputValue(),draft);
  await dialog.locator('.safety summary').click();
  await button(dialog,'Block Zoya').click();
  await button(dialog,'Cancel').click();
  await player.keyboard.press('Escape');
  await dialog.locator('.safety[open]').waitFor({state:'detached'});
  assert.equal(await input.inputValue(),draft);
  await button(dialog,'I’d like to try out.').click();
  assert.equal(await input.inputValue(),'I’d like to try out.');
  await button(dialog,'When can we play?').click();
  assert.equal(await input.inputValue(),'When can we play?');
  await input.fill('🎮'.repeat(140));
  assert.equal(await dialog.locator('#ta-count').innerText(),'140 / 140');
  assert.ok(await send(player).isEnabled());
  for (const invalid of ['🎮'.repeat(141),'line\nbreak']) {
    await input.fill(invalid);
    assert.ok(await send(player).isDisabled());
    assert.equal(await input.getAttribute('aria-invalid'),'true');
  }
  await player.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await apply(player).evaluate(b=>document.activeElement===b),true);
  assert.equal((await api(zoya,'team_invites')).incoming.length,0);

  // Keep the real allowance and submission. Simulate one network failure before retry.
  let attempts=0;
  await player.route('**/api/market',async route=>{
    if (route.request().postDataJSON().action!=='team_invite') return route.continue();
    if (++attempts===1) return route.abort();
    await route.continue();
  });
  await apply(player).click();
  assert.equal(await input.inputValue(),'');
  await input.fill(draft);
  await send(player).click();
  await dialog.getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await input.inputValue(),draft);
  assert.equal((await api(zoya,'team_invites')).incoming.length,0);
  await send(player).click();
  await player.getByText('Application sent!').waitFor();
  assert.equal(attempts,2);
  const {incoming}=await api(zoya,'team_invites');
  assert.equal(incoming.length,1);
  assert.equal(incoming[0].note,draft);
  assert.equal(incoming[0].postId,post.id);
  assert.equal(incoming[0].mascot,null);
  assert.equal((await api(player,'team_invites')).remaining,3);
  await button(player,'Read more').click();
  await player.getByText('Waiting',{exact:true}).waitFor();
  await api(player,'team_messages',{id:incoming[0].id},403);

  // A visible player card allows responding to a non-public post in the other direction.
  const captain=await account('Mira','orange');
  await recruit(captain);
  await button(captain,'Find players').click();
  await button(captain,'Read more').click();
  await button(captain,'Invite to tryout').click();
  await sheet(captain).getByText(/username, player card and message/).waitFor();
  await button(sheet(captain),'Send invitation').waitFor();
  await toggle(captain).click();
  const body=sheet(captain).locator('.team-note');
  assert.equal(await body.textContent(),full);
  assert.equal(await body.locator('b').count(),0);
  await layout(captain,320,560);
  await button(sheet(captain),'Close').click();
  await sheet(captain).waitFor({state:'detached'});

  // Exercise the client state for an exhausted request budget without creating excess accounts.
  await captain.route('**/api/market',async route=>{
    if (route.request().postDataJSON().action!=='team_invites') return route.continue();
    await route.fulfill({json:{incoming:[],outgoing:[],remaining:0}});
  });
  await recruit(captain);
  await button(captain,'Read more').click();
  await apply(captain).click();
  await sheet(captain).getByText(/0 of 5 requests left/).waitFor();
  await message(captain).fill('Available on Sunday');
  assert.ok(await send(captain).isDisabled());

  // The recipient has no visible card. Use an initial and allow an empty application.
  await recruit(zoya);
  await zoya.selectOption('.rc-filters [name=game]','bgmi');
  await zoya.locator('.rc-feed').getByText('@Nox').waitFor();
  await apply(zoya).click();
  assert.equal(await sheet(zoya).locator('.rc-avatar').innerText(),'N');
  await sheet(zoya).getByText(/username, player card and message/).waitFor();
  await send(zoya).click();
  await zoya.getByText('Application sent!').waitFor();
  const fromZoya=(await api(nox,'team_invites')).incoming.find(row=>row.tag==='Zoya');
  assert.equal(fromZoya.mascot,'blue');
  assert.equal(fromZoya.note,'');
  assert.deepEqual(errors,[]);
  console.log('Tryout sheet passed at 320, 390 and 1440 px, full post, safety, privacy, quick replies, limits, retry, delivery and waiting.');
} finally {
  await browser.close();
}
