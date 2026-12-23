// Run via scripts/check-market.ps1 -Test explore, on its disposable database.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

assert.equal(process.env.AEGIS_PORT,'4198');
const base='http://127.0.0.1:4198/';
const browser=await chromium.launch({channel:'msedge'});
const errors=[];
async function page(width) {
  const p=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});
  p.setDefaultTimeout(5500);
  p.on('pageerror',e=>errors.push(e.message));
  return p;
}
async function api(p,action,body={},status=200) {
  const res=await p.request.post(base+'api/market',{data:{action,...body}});
  const data=await res.json();
  assert.equal(res.status(),status,action+' '+(data.error||''));
  return data;
}
const password=randomUUID();
const register=(p,username)=>api(p,'register',{username,password,birthDate:'1998-02-12',acceptTerms:true});
const game='#explore .xp-game select';
try {
  const poster=await page(390), applicant=await page(390), guest=await page(1280);
  await register(poster,'Captain');
  await register(applicant,'Player');
  await api(applicant,'logout');
  await poster.goto(base);
  await poster.selectOption(game,'valorant');
  await poster.click('.xp-create');
  await poster.waitForSelector('.team-form');
  assert.equal(await poster.inputValue('.team-form [name=game]'),'valorant');
  await poster.check('[name=roles][value=support]');
  await poster.check('[name=rankBand][value=high]');
  await poster.check('[name=times][value=Evenings]');
  await poster.fill('.team-form [name=note]','Sunday practice <b>8 PM</b>');
  assert.equal(await poster.isChecked('[name=public]'),false);
  await poster.check('[name=public]');
  await poster.getByRole('button',{name:'Post tryout',exact:true}).click();
  await poster.getByText('Tryout posted!').waitFor();
  const [post]=(await api(guest,'explore_posts')).posts;
  assert.equal(post.tag,'Captain');
  assert.equal(post.game,'VALORANT');
  assert.equal(post.mascot,undefined);
  assert.equal((await api(poster,'explore_posts')).posts.length,0);
  await api(guest,'team_invite',{recipient:post.tag,post:post.id},401);
  await guest.goto(base);
  await guest.getByText('Sunday practice <b>8 PM</b>').waitFor();
  assert.equal(await guest.locator('.xp-quote b').count(),0);
  await guest.selectOption(game,'bgmi');
  await guest.waitForSelector('.xp-recruit .xp-message');
  assert.equal(await guest.locator('.xp-post').count(),0);
  await guest.selectOption(game,'valorant');
  await guest.waitForSelector('.xp-post');
  assert.equal(await guest.evaluate(()=>document.documentElement.scrollWidth),1280);

  await applicant.goto(base);
  await applicant.selectOption(game,'valorant');
  await applicant.click('.xp-post button');
  await applicant.fill('.account-form input[name=username]','Player');
  await applicant.fill('.account-form input[name=password]',password);
  await applicant.click('.account-form .primary');
  await applicant.getByRole('textbox',{name:'Message (optional)'}).fill('Available at 8');
  assert.equal((await api(poster,'team_invites')).incoming.length,0);
  await applicant.getByRole('button',{name:'Send application'}).click();
  await applicant.getByText('Application sent!').waitFor();
  const [request]=(await api(poster,'team_invites')).incoming;
  assert.equal(request.postId,post.id);
  assert.equal(request.role,null);
  await api(applicant,'team_messages',{id:request.id},403);
  await poster.getByRole('button',{name:'Explore',exact:true}).click();
  await poster.waitForSelector('#explore .xp-nav');
  assert.equal(await poster.inputValue(game),'valorant');
  await poster.getByRole('button',{name:'Inbox',exact:true}).click();
  await poster.getByText('Available at 8',{exact:false}).waitFor();
  await poster.getByRole('button',{name:'Reject'}).waitFor();
  await poster.getByRole('button',{name:'Accept',exact:true}).click();
  await poster.click('.team-preview');
  await poster.fill('#session-chat-input','You are in!');
  await poster.click('button.send');
  await poster.getByText('You are in!',{exact:true}).waitFor();
  await applicant.getByRole('button',{name:'Inbox',exact:true}).click();
  await applicant.getByRole('button',{name:/^Chats/}).click();
  await applicant.click('.team-preview');
  await applicant.locator('.log').getByText('You are in!').waitFor();

  await register(guest,'Reserve');
  await api(guest,'team_card_save',{game:'valorant',role:'support',rankBand:'mid',times:4,vibe:'focused',voice:true,mascot:'red',visible:false});
  assert.ok((await api(guest,'report',{target:'Captain',reason:'harassment',note:'Test'})).reported);
  const application=await api(guest,'team_invite',{recipient:post.tag,post:post.id});
  assert.equal((await api(poster,'team_invites')).incoming[0].mascot,null);
  await api(poster,'team_profile',{tag:'Reserve'},404);
  await api(poster,'team_respond',{...application,status:'declined'});
  await api(guest,'team_messages',application,403);
  await api(guest,'block',{target:'Captain'});
  assert.deepEqual((await api(guest,'explore_posts')).posts,[]);
  await api(poster,'team_post_close',{id:post.id});
  await api(guest,'logout');
  assert.deepEqual((await api(guest,'explore_posts')).posts,[]);
  assert.deepEqual(errors,[]);
  console.log('Passed Explore, consent, game filters, sign-in, tryouts without cards, private chat, rejection, reports, blocks and closure.');
} finally {
  await browser.close();
}
