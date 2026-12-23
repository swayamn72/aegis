import {carbonLayout} from './carbon-layout.mjs';
// Only via scripts/check-market.ps1 -Test account, on an isolated disposable database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const root=p=>p.locator('.carbon-account');
const press=(p,label)=>button(root(p),label).click();
async function open(p) {
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await root(p).locator('h2').waitFor();
  assert.equal(await root(p).locator('[aria-current=page]').textContent(),'Profile');
  assert.equal(await p.locator('.market-bar:visible,#market-nav:visible').count(),0);
}
async function fits(p,width,height) {
  await p.setViewportSize({width,height});
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.carbon-account img')].map(img=>img.decode()));
  });
  const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.ok(overflow<=1,'Horizontal overflow at '+width+'px: '+overflow);
  const nav=await root(p).locator('.xp-nav').boundingBox();
  assert.ok(Math.abs(nav.y+nav.height-height)<=1,'Navigation stays at the bottom');
}

try {
  const p=await account('Zoya','orange');
  await api(p,'player_profile_save',{username:'Zoya',mascot:'yellow',games:[]});
  await open(p);
  await root(p).getByText('@Zoya',{exact:true}).waitFor();
  await root(p).getByText('Visible to signed-in players',{exact:true}).waitFor();
  const alerts=root(p).getByRole('switch',{name:'Alerts'});
  await press(p,'Notifications');
  await alerts.getByText('Unavailable on this device').waitFor();
  assert.ok(await alerts.isDisabled());
  assert.equal(await alerts.getAttribute('aria-checked'),'false');
  await press(p,'Account');
  assert.equal(await button(p,'Staff tools').count(),0);
  for (const [width,height,side] of [[390,844,'mobile'],[1440,900,'desktop'],[320,720],[740,360]]) {
    await fits(p,width,height);
    if (side) {
      const help=await button(root(p),'Help & policies').boundingBox();
      const nav=await root(p).locator('.xp-nav').boundingBox();
      assert.ok(help.y+help.height<nav.y,'All seven rows fit above the navigation');
      if (shots) await p.screenshot({path:join(shots,'16-Account-'+side+'.png'),animations:'disabled'});
    }
  }

  for (const [width,height] of [[320,720],[1440,900]]) {
    await fits(p,width,height);
    await press(p,'Security & privacy');
    const safety=p.locator('#ac-safety');
    await safety.getByText('Blocked players',{exact:true}).click();
    await safety.getByText('No blocked players.').waitFor();
    await safety.locator('.device-list').getByText('No phones signed in.').waitFor();
    if (width===320) {
      await carbonLayout(p,root(p),'35-Security-and-privacy');
      await press(p,'Sign out of all devices');
      await button(safety,'Confirm sign out').waitFor();
      await button(safety,'Cancel').click();
      assert.equal((await api(p,'me')).username,'Zoya');
    }
    await fits(p,width,height);
    await press(p,'Your data');
    assert.ok(await safety.isHidden());
    await press(p,'Delete account');
    const form=p.locator('#delete-account');
    await form.waitFor();
    assert.ok(await button(root(p),'Download my data').isDisabled());
    await fits(p,width,height);
    await form.locator('[name=password]').fill('discard this');
    await form.locator('[name=confirm]').fill('DELETE');
    await p.keyboard.press('Escape');
    await press(p,'Your data');
    for (const input of await form.locator('input').all()) assert.equal(await input.inputValue(),'');
    await button(form,'Cancel').click();
    assert.ok(await form.isHidden());
    await press(p,'Help & policies');
    assert.ok(await p.locator('#ac-data').isHidden());
    const links=p.locator('#ac-help a[target="_blank"][rel=noopener]');
    assert.equal(await links.count(),5);
    for (const link of await links.all()) {
      const url=await link.evaluate(a=>a.href);
      assert.equal(new URL(url).origin,new URL(base).origin);
      assert.equal((await p.request.get(url)).status(),200);
    }
    await p.keyboard.press('Escape');
    assert.ok(await p.locator('#ac-help').isHidden());
    assert.equal(await p.locator(':focus').getAttribute('aria-label'),'Help & policies');
    await press(p,'Security & privacy');
    await press(p,'Create new codes');
    await button(p,'Cancel').click();
    await safety.waitFor();

    // Leaving Security cancels an open confirmation.
    const confirmation=safety.locator('.device-confirm');
    await press(p,'Sign out of all devices');
    await confirmation.waitFor();
    await press(p,'Account');
    assert.ok(await safety.isHidden());
    await press(p,'Security & privacy');
    assert.ok(await confirmation.isHidden());

    // Reopen Security offline. Both checks and a failed sign out can be retried in place.
    await press(p,'Create new codes');
    await p.context().setOffline(true);
    await button(p,'Cancel').click();
    for (const label of ['Retry recovery status','Retry devices']) {
      await button(safety,label).click();
      await button(safety,label).waitFor();
    }
    await press(p,'Sign out of all devices');
    await button(safety,'Confirm sign out').click();
    await safety.getByRole('alert').filter({hasText:/^Could not reach the marketplace\.$/}).waitFor();
    await confirmation.locator('.ds-btn:enabled:focus').waitFor();
    await button(safety,'Cancel').click();
    await p.context().setOffline(false);
    await button(safety,'Retry recovery status').click();
    await safety.getByText(/^Recovery codes · \d+ left$/).waitFor();
    await button(safety,'Retry devices').press('Enter');
    await safety.locator('.device-list:not([aria-busy])').getByText('No phones signed in.').waitFor();
    assert.equal(await p.locator(':focus').textContent(),'Signed-in devices');
    assert.equal(await safety.getByRole('button',{name:/^Retry/}).count(),0);
    assert.equal((await api(p,'me')).username,'Zoya');
    await press(p,'Profile');
    assert.ok(await safety.isHidden());

    await press(p,'Player profile');
    await p.locator('.carbon-profile form').waitFor();
    assert.equal(await p.locator('.carbon-profile [name=mascot]:checked').inputValue(),'yellow');
    await button(p,'Save profile').click();
    await root(p).getByText('Player profile saved.').waitFor();
    await press(p,'Player card');
    const editor=p.locator('.team-form');
    await editor.waitFor();
    assert.equal(await editor.locator('[name=mascot]:checked').inputValue(),'orange');
    const visible=editor.locator('[name=visible]');
    const previous=await visible.isChecked();
    await visible.click();
    await button(editor,'Save changes').click();
    await root(p).getByText('Player card saved.').waitFor();
    await root(p).getByText(previous?'Hidden from player search':'Visible to signed-in players').waitFor();
    const {card}=await api(p,'team_card_get');
    assert.equal(card.visible,!previous);
    assert.equal(card.mascot,'orange');
  }
  await press(p,'Recruit');
  await button(p.locator('.carbon-recruit .xp-nav'),'Profile').click();
  await press(p,'Inbox');
  await p.locator('.carbon-recruit .xp-nav [aria-current=page]').getByText('Inbox').waitFor();
  await button(p.locator('.carbon-recruit .xp-nav'),'Profile').click();
  await press(p,'Explore');
  await p.locator('#explore .xp-nav').waitFor();
  assert.equal(await p.locator('#home.account-open').count(),0);

  const other=await account('NovaNovaNovaNova');
  await open(other);
  await root(other).getByText('Create a card to find teammates').waitFor();
  await fits(other,320,640);
  await press(other,'Player card');
  await button(other.locator('.pc-open .rc-head'),'Account').click();
  await root(other).getByText('Create a card to find teammates').waitFor();
  assert.ok(!(await api(other,'team_card_get')).card);
  execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['staff-add','NovaNovaNovaNova'],{windowsHide:true});
  await open(other);
  await press(other,'Staff tools');
  await button(other,'Back to account').click();
  await press(other,'Sign out');
  await other.locator('#explore .xp-nav').waitFor();
  assert.equal(await api(other,'me'),null);
  // Simulate a capable browser locally. No OS prompts or real push delivery.
  const calls=[];
  let failCard=true;
  await p.route('**/api/market',route=>{
    const {action}=route.request().postDataJSON();
    if (failCard && action==='team_card_get') return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
    if (action==='push_options') return route.fulfill({json:{web:'AA'}});
    if (action==='push_register' || action==='push_unregister') {
      calls.push(action);
      return route.fulfill({json:{}});
    }
    return route.continue();
  });
  await p.addInitScript(()=>{
    const fake={permission:'default',requests:0,requestPermission(){
      this.permission=++this.requests===1?'denied':'granted';
      return Promise.resolve(this.permission);
    }};
    Object.defineProperty(window,'Notification',{value:fake});
    const worker={pushManager:{
      getSubscription:async()=>worker.subscription,
      subscribe:async()=>worker.subscription={
        endpoint:'https://example.invalid/test',
        toJSON(){return {endpoint:this.endpoint,keys:{}};},
        async unsubscribe(){worker.subscription=null;return true;},
      },
    }};
    // The Inbox activity listener attaches on Explore and detaches when opening Account.
    Object.defineProperty(navigator,'serviceWorker',{value:Object.assign(new EventTarget(),{
      register:async()=>worker,getRegistration:async()=>worker,ready:Promise.resolve(worker),
    })});
  });
  await open(p);
  await root(p).getByText('Open to check visibility').waitFor();
  await press(p,'Player card');
  await button(p,'Back to account').click();
  await root(p).getByText('Open to check visibility').waitFor();
  failCard=false;
  await press(p,'Player card');
  await button(p.locator('.pc-open .rc-head'),'Account').click();
  await root(p).getByText('Visible to signed-in players').waitFor();
  assert.equal(await p.evaluate(()=>Notification.requests),0);
  await press(p,'Notifications');
  await alerts.click();
  await alerts.getByText(/Notifications are blocked/).waitFor();
  assert.equal(await alerts.getAttribute('aria-checked'),'false');
  assert.deepEqual(calls,[]);
  await p.locator('.ac-row[role=switch]:enabled:focus').waitFor();
  await alerts.click();
  await p.locator('.ac-row[aria-checked=true]:enabled').waitFor();
  await carbonLayout(p,root(p),'36-Notifications');
  await alerts.click();
  await p.locator('.ac-row[aria-checked=false]:enabled').waitFor();
  assert.deepEqual(calls,['push_register','push_unregister']);

  // A legacy session awaiting age confirmation keeps export and deletion only.
  await p.unroute('**/api/market');
  const pending={...await api(p,'me'),adult:false};
  await p.route('**/api/market',route=>route.request().postDataJSON().action==='me'?
    route.fulfill({json:pending}):route.continue());
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await button(p,'Download my data').waitFor();
  assert.ok(await button(p,'Delete account').isVisible());
  assert.equal(await root(p).count(),0);
  assert.equal(await button(p,'Coach dashboard').count(),0);
  assert.equal(await button(p,'Pro dashboard').count(),0);
  assert.equal(await button(p,'Player card').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Passed Account layout, privacy, editing, safety, data, policies, navigation, sign out and staff controls.');
} finally {
  await browser.close();
}
