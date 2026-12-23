// Run via scripts/check-market.ps1 -Test tryout-applications on the disposable database.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,ageInvite,agePost,api,browser,button,errors,headline,note,recruit,schedule,shots} from './tryout-fixtures.mjs';

const amanNote='Diamond 2. I play Omen and Sova, take calls well and can try out this Sunday.';
const miraNote='I play Viper and Skye. I can cover smokes, review rounds with the team and make Sunday’s tryout.';
const row=(p,tag)=>p.getByRole('article',{name:'@'+tag,exact:true});
const list=p=>p.locator('.inbox-list');
const main=(p,name)=>button(p.locator('.carbon-recruit .xp-nav'),name);
async function show(p,name) {
  await button(p.locator('.inbox-tabs'),name).click();
  await p.locator('.inbox-list[aria-label="'+name+'"]').waitFor();
}
async function checkLayout(p,width,height,name) {
  await p.setViewportSize({width,height});
  await p.evaluate(async()=>{
    window.scrollTo(0,0);
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.carbon-recruit img')].map(img=>img.decode()));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  const nav=await p.locator('.carbon-recruit .xp-nav').boundingBox();
  assert.equal(Math.round(nav.y+nav.height),height);
  const clipped=await list(p).evaluate(el=>[...el.querySelectorAll('button,.rc-byline,.inbox-note,.inbox-heading')]
    .filter(c=>c.scrollWidth>c.clientWidth+1).map(c=>c.className));
  assert.deepEqual(clipped,[]);
  if (name) {
    const hint=await p.locator('.inbox-privacy').boundingBox();
    assert.ok(hint.y+hint.height<=nav.y);
    if (shots) {
      await p.mouse.move(0,0);
      await p.evaluate(()=>document.activeElement?.blur());
      await p.screenshot({path:join(shots,'12-Tryout-applications-'+name+'.png'),animations:'disabled'});
    }
  }
}

try {
  const zoya=await account('Zoya','blue'),aman=await account('Aman'),mira=await account('Mira','orange');
  const post={game:'valorant',kind:'need_player',roles:['flex'],rankBand:'high',times:6,public:true,headline,schedule,note};
  const first=await api(zoya,'team_post_create',post);
  agePost(first.id,720);
  const invite=(p,id,text)=>api(p,'team_invite',{recipient:'Zoya',post:id,note:text});
  const older=await invite(mira,first.id,miraNote);
  ageInvite(older.id,120);
  const newer=await invite(aman,first.id,amanNote);
  await recruit(zoya);
  await main(zoya,'Inbox').click();
  await row(zoya,'Aman').waitFor();
  assert.equal(await main(zoya,'Inbox').getAttribute('aria-current'),'page');
  assert.equal(await zoya.title(),'Aegis · Inbox');
  assert.equal(await list(zoya).getByText(headline).count(),1);
  assert.equal(await list(zoya).getByText(schedule).count(),1);
  assert.deepEqual(await zoya.locator('.inbox-note').allTextContents(),[amanNote,miraNote]);
  assert.equal(await row(zoya,'Aman').locator('.rc-avatar').innerText(),'A');
  assert.equal(await button(row(zoya,'Aman'),'View card').count(),0);
  assert.equal(await row(zoya,'Mira').locator('img').getAttribute('src'),'./aegi-orange.webp');
  await checkLayout(zoya,320,700);
  await checkLayout(zoya,390,844,'mobile');
  await checkLayout(zoya,1440,900,'desktop');

  await button(row(zoya,'Mira'),'View card').press('Enter');
  await zoya.locator('.team-profile').getByText('@Mira').waitFor();
  await button(zoya,'Back to Inbox').click();
  await button(row(zoya,'Aman'),'Report or block @Aman').click();
  await button(zoya.locator('dialog[open]'),'Block Aman').waitFor();
  await zoya.keyboard.press('Escape');
  await show(zoya,'Sent');
  await list(zoya).getByText('No sent requests yet.').waitFor();
  await show(zoya,'Incoming');

  // Two active listings, a private card hidden after a public application and a direct request.
  const kai=await account('Kai','red'),nox=await account('Nox','yellow');
  const second=await api(zoya,'team_post_create',{...post,headline:'Looking for support',roles:['support'],schedule:''});
  await invite(kai,second.id,'I play <b>support</b>.');
  await api(kai,'team_card_save',{game:'valorant',role:'support',rankBand:'high',times:6,
    vibe:'focused',voice:true,mascot:'red',visible:false});
  await api(nox,'team_invite',{recipient:'Zoya'});
  await main(zoya,'Inbox').click();
  await row(zoya,'Kai').waitFor();
  assert.equal(await list(zoya).locator('.inbox-group').count(),3);
  const firstGroup=list(zoya).locator('.inbox-group').filter({hasText:headline});
  assert.equal(await firstGroup.locator('article').count(),2);
  assert.equal(await row(zoya,'Kai').locator('img,b,.inbox-view').count(),0);
  await row(zoya,'Kai').getByText('I play <b>support</b>.').waitFor();
  await row(zoya,'Nox').getByText('No message added.').waitFor();
  await checkLayout(zoya,320,700);
  await button(row(zoya,'Nox'),'Decline').click();
  await row(zoya,'Nox').waitFor({state:'detached'});
  await api(zoya,'team_post_close',second);
  await main(zoya,'Inbox').click();
  await list(zoya).getByText('Support · High rank').waitFor();
  await button(row(zoya,'Kai'),'Reject').click();
  await row(zoya,'Kai').waitFor({state:'detached'});

  // A failed decision keeps the item actionable, then a real rejection stays silent to its sender.
  let failed=false;
  await zoya.route('**/api/market',async route=>{
    if (failed || route.request().postDataJSON().action!=='team_respond') return route.continue();
    failed=true;
    await route.abort();
  });
  await button(row(zoya,'Mira'),'Reject').click();
  await row(zoya,'Mira').getByText('Could not reach the marketplace.').waitFor();
  await button(row(zoya,'Mira'),'Reject').click();
  await row(zoya,'Mira').waitFor({state:'detached'});
  await recruit(mira);
  await main(mira,'Inbox').click();
  await show(mira,'Sent');
  await row(mira,'Zoya').getByText('Waiting').waitFor();
  await api(mira,'team_messages',older,403);

  await api(aman,'team_messages',newer,403);
  await button(row(zoya,'Aman'),'Accept').click();
  await list(zoya).locator('.team-preview').getByText('@Aman').waitFor();
  assert.equal((await api(zoya,'team_my_posts')).posts[0].id,first.id);
  assert.equal((await api(aman,'team_chats')).chats[0].id,newer.id);
  assert.deepEqual((await api(zoya,'team_invites')).incoming,[]);
  await zoya.click('.team-preview');
  await zoya.locator('#session-chat-input').waitFor();
  await button(zoya,'Back to chats').click();
  await list(zoya).locator('.team-preview').waitFor();
  await show(zoya,'Incoming');
  await list(zoya).getByText('No incoming requests yet.').waitFor();
  await main(zoya,'Recruit').click();
  await button(zoya,'Find a team').waitFor();
  assert.equal(await zoya.title(),'Aegis · Recruit');
  await main(zoya,'Explore').click();
  await zoya.locator('#explore .xp-nav').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Inbox passed at 320, 390 and 1440 px, grouping, closed posts, privacy, safety, decline, retry, acceptance, navigation and chat.');
} finally {
  await browser.close();
}
