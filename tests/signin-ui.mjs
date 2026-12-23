// Run with scripts/check-market.ps1 -Test signin-ui. Google uses the local test provider.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';

assert.equal(process.env.AEGIS_PORT,'4198');
assert.equal(process.env.AEGIS_GOOGLE,'fake');
const base='http://127.0.0.1:4198/';
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined});
const errors=[];
const shots=process.env.AEGIS_UI_SHOTS;
const p=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:shots?2:1,hasTouch:true,reducedMotion:'reduce'});
p.setDefaultTimeout(6000);
p.on('pageerror',e=>errors.push(e.message));
const tag=shots?'Nova':'Aegis'+randomUUID().slice(0,8);
const email=tag+'@example.test';
const password=randomUUID();
const replacement=randomUUID();
const fill=(name,value)=>p.fill('.account-form [name='+name+']',value);
const click=selector=>p.click(selector);
const press=name=>p.getByRole('button',{name,exact:true}).click();
const signedIn=name=>p.locator('.xp-account',{hasText:'@'+name}).waitFor();
const open=async()=>{
  await p.goto(base+'#signin');
  await p.waitForSelector('.carbon-signin');
};
async function codes() {
  await p.waitForSelector('.recovery-grid code');
  const list=await p.locator('.recovery-grid code').allTextContents();
  assert.equal(list.length,8);
  assert.ok(await p.isDisabled('.account-form .primary'));
  await p.getByLabel('I saved them').check();
  await press('Continue');
  return list[0];
}
async function signOut() {
  await click('.market-sign-out');
  await p.locator('.xp-account',{hasText:'Sign in'}).waitFor();
}
async function logout() {
  await click('.xp-account');
  await signOut();
}
const mascot=name=>p.locator('.carbon-profile input[type=radio][value='+name+']');
const gameSelects=p.locator('.carbon-profile select[name=game]');
const rankSelects=p.locator('.carbon-profile select[name=rank]');
const onAccount=()=>p.getByRole('heading',{name:'Account',exact:true}).waitFor();
// The profile form is ready once its saved mascot is checked.
async function profileShows(name,games) {
  await p.locator('.carbon-profile input[type=radio][value='+name+']:checked').waitFor({state:'attached'});
  await p.getByRole('button',{name:'Save profile',exact:true}).waitFor();
  if (!games) return;
  const values=selects=>selects.evaluateAll(list=>list.map(select=>select.value));
  assert.deepEqual(await values(gameSelects),games.map(([game])=>game));
  assert.deepEqual(await values(rankSelects),games.map(([,rank])=>rank));
}
// The radio itself may be visually hidden, so choose it from the keyboard.
async function chooseMascot(name) {
  await mascot(name).focus();
  await p.keyboard.press('Space');
  assert.ok(await mascot(name).isChecked());
}
async function chooseGames(games) {
  for (const [i,[game,rank]] of games.entries()) {
    if (await gameSelects.count()<=i) await p.getByRole('button',{name:/Add game/i}).click();
    await gameSelects.nth(i).selectOption(game);
    await rankSelects.nth(i).selectOption(rank);
  }
}
async function accept() {
  await fill('birthDate','1996-06-02');
  await p.check('input[name=acceptTerms]');
  await press('Create account');
}
try {
  await open();
  assert.ok(await p.isHidden('#market-nav') && await p.isHidden('.market-bar'));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
  await press('Continue as guest');
  await p.selectOption('.xp-game select','bgmi');
  await click('.xp-account');
  await press('Close');
  await p.waitForSelector('.xp-game select');
  assert.equal(await p.inputValue('.xp-game select'),'bgmi');
  await click('.xp-account');
  await fill('username',email);
  await fill('password',password);
  await press('Show password');
  assert.equal(await p.getAttribute('[name=password]','type'),'text');
  await press('Hide password');
  assert.equal(await p.getAttribute('[name=password]','type'),'password');
  await press('Create account');
  assert.ok(await p.inputValue('[name=email]')===email);
  assert.ok(!(await p.inputValue('[name=password]')));
  await fill('username',tag);
  await fill('password',password);
  await accept();
  const code=await codes();

  // Only a new account is offered the player profile. Later sign-ins go straight to Explore.
  const games=[['valorant','Diamond 2'],['bgmi','Gold']];
  await profileShows('play');
  assert.equal(await p.inputValue('.carbon-profile [name=username]'),'@'+tag);
  assert.ok(await p.locator('.carbon-profile [name=username]').evaluate(field=>field.readOnly));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
  await gameSelects.first().selectOption('valorant');
  await press('Save profile');
  await p.locator('.carbon-profile [name=rank][aria-invalid=true]').waitFor();
  await rankSelects.first().selectOption('Diamond 2');
  await p.evaluate(()=>document.activeElement.blur());
  for (const [width,height,label] of [[320,640],[430,932],[768,1024],[1440,900,'desktop'],[390,844,'mobile']]) {
    await p.setViewportSize({width,height});
    await p.evaluate(()=>window.scrollTo(0,0));
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    if (shots && label) {
      await p.evaluate(()=>document.fonts.ready);
      await p.screenshot({path:join(shots,'03-Player-profile-'+label+'.png'),fullPage:true,animations:'disabled'});
    }
  }
  await chooseMascot('yellow');
  await chooseGames(games);
  assert.ok(await gameSelects.last().locator('option[value=valorant]').isDisabled());
  await press('Save profile');
  await signedIn(tag);
  assert.equal(await p.getAttribute('.xp-account img','src'),'./aegi-yellow.webp');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
  await click('.xp-account');
  const download=p.waitForEvent('download');
  await press('Your data');
  await press('Download my data');
  const file=await download;
  const exported=JSON.parse(await readFile(await file.path(),'utf8'));
  assert.deepEqual(exported.player_profile,{mascot:'yellow',games:games.map(([slug,rank])=>({slug,rank}))});
  assert.equal(exported.player_card,null);
  await press('Account');
  await onAccount();
  await press('Player profile');
  await profileShows('yellow',games);
  await chooseMascot('red');
  await press('Cancel');
  await onAccount();
  await press('Player profile');
  await profileShows('yellow',games);
  await chooseMascot('orange');
  await press('Save profile');
  await onAccount();
  await press('Player profile');
  await profileShows('orange',games);
  await press('Remove VALORANT');
  await press('Remove BGMI');
  await press('Save profile');
  await onAccount();
  await press('Player profile');
  await profileShows('orange');
  assert.equal(await gameSelects.count(),1);
  assert.equal(await gameSelects.first().inputValue(),'');
  await press('Cancel');
  await onAccount();
  await signOut();
  await click('.xp-account');
  await fill('username',email.toUpperCase());
  await fill('password',randomUUID());
  await press('Sign in');
  await p.waitForSelector('.carbon-signin form [role=alert]:not(:empty)');
  await fill('password',password);
  await press('Sign in');
  await signedIn(tag);
  await logout();

  await click('.xp-account');
  await press('Forgot password?');
  await fill('username',email);
  await fill('code',code);
  await fill('password',replacement);
  await fill('confirm',randomUUID());
  await press('Reset password');
  await p.locator('[name=confirm][aria-invalid=true]').waitFor();
  await fill('confirm',replacement);
  await press('Reset password');
  await signedIn(tag);
  await logout();
  await click('.xp-account');
  await fill('username',tag);
  await fill('password',replacement);
  await press('Sign in');
  await signedIn(tag);
  await logout();

  await p.setViewportSize({width:1280,height:800});
  await click('.xp-account');
  await press('Continue with Google');
  await p.waitForSelector('[name=fake_sub]');
  await press('Cancel');
  await p.locator('.carbon-signin form [role=alert]:not(:empty)').waitFor();
  const googleTag='G'+tag;
  for (const signup of [true,false]) {
    if (!signup) await click('.xp-account');
    await press('Continue with Google');
    await p.fill('[name=fake_sub]',googleTag);
    await press('Continue');
    if (signup) {
      await fill('username',googleTag);
      await accept();
      await codes();
      await profileShows('play');
      await chooseMascot('red');
      await press('Skip for now');
    }
    await signedIn(googleTag);
    if (!signup) {
      await click('.xp-account');
      await press('Player profile');
      await profileShows('play');
      await press('Cancel');
      await onAccount();
      await signOut();
      continue;
    }
    await logout();
  }
  assert.deepEqual(errors,[]);
  console.log('Passed guest return, password visibility, sign-up, player profile setup and editing, email and username login, code recovery and local Google cancellation, registration and return.');
} finally {
  await browser.close();
}
