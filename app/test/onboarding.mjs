// First-launch onboarding, its handover, preferences and replay. Usage: node test/onboarding.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {account, origin, passwords, phone, press, see, shot, step, test} from './kit.mjs';

const KEY = 'aegis.onboarding';
const pick = (page, name) => page.getByRole('radio', {name, exact: true}).filter({visible: true}).last().click();
const record = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
const url = page => {const u = new URL(page.url()); return u.pathname + u.search;};
const at = (page, path) => page.waitForURL(u => u.pathname + u.search === path);
const checked = (page, name) => page.getByRole('radio', {name, exact: typeof name === 'string'}).filter({visible: true}).last().getAttribute('aria-checked');
const fresh = options => phone({fresh: true, ...options});
const hello = async options => {
  const page = await fresh(options);
  await page.goto(origin);
  await see(page, 'Hey, I’m Aegi!');
  return page;
};
const goals = [
  {name: 'Play with a pro', kind: 'match_pack', line: 'Let’s queue up!', right: '“Two pushing left!”', wrong: '“Watch out!”', hint: /a number and a direction/, buddy: 'Mint', game: 'BGMI', slug: 'bgmi'},
  {name: 'Find a coach', kind: 'session', line: 'I’m taking notes!', right: '“Can we check my positioning?”', wrong: '“How can I win more?”', hint: /one part of the fight/, buddy: 'Violet', game: 'VALORANT', slug: 'valorant'},
  {name: 'Train every week', kind: 'weekly_plan', line: 'One week at a time!', right: 'Repeat one drill and track it', wrong: 'Try a new drill every day', hint: /compare on Sunday/, buddy: 'Berry', game: 'VALORANT', slug: 'valorant'},
  {name: 'Review my gameplay', kind: 'gameplay_review', line: 'Let’s rewind!', right: 'The setup and the fight', wrong: 'Just the final second', hint: /before the fight/, buddy: 'Blaze', game: 'All games', slug: ''},
];
/** What the marketplace really lists, asked directly. */
const listed = async (kind, game) => (await (await fetch(origin + '/api/market', {method: 'POST', headers: {'content-type': 'application/json', 'x-aegis-client': 'native'},
  body: JSON.stringify({action: 'browse', kind, limit: 12, ...(game && {game})})})).json()).coaches;

await test(async () => {
  await step('first launch opens onboarding and Explore never flashes', async () => {
    const page = await fresh();
    // Every frame: is a word that only Explore has painted on top at its own position?
    await page.addInitScript(() => {
      window.flashes = 0;
      const look = () => {
        for (const d of document.querySelectorAll('div')) if (!d.childElementCount && d.textContent === 'See all') {
          const box = d.getBoundingClientRect();
          if (box.width && document.elementsFromPoint(box.x + 4, box.y + 4)[0] === d) window.flashes++;
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto(origin);
    await see(page, 'Hey, I’m Aegi!');
    assert.equal(url(page), '/onboarding');
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.flashes), 0, 'Explore must not flash.');
    assert.ok(await page.getByRole('button', {name: 'Continue'}).isDisabled(), 'A goal is needed first.');
    await page.context().close();
  });

  for (const g of goals) await step(`${g.name}: wrong answer, right answer, handover`, async () => {
    const page = await hello();
    await pick(page, g.name);
    await see(page, g.line);
    await press(page, 'Continue');
    await pick(page, g.game);
    await press(page, 'Continue');
    await see(page, `I’m ${g.buddy}!`);
    await press(page, 'Try a warm-up');
    await pick(page, g.wrong);
    await press(page, 'Check answer');
    await see(page, 'Almost!');
    await see(page, g.hint);
    await press(page, 'Try again');
    await pick(page, g.right);
    await press(page, 'Check answer');
    await see(page, 'Nice call!');
    await see(page, 'Warm-up complete');
    assert.ok(await page.getByTestId('confetti').count(), 'A right answer is celebrated.');
    await press(page, 'See my session');
    await see(page, 'You’re ready!');
    const own = await listed(g.kind, g.slug);
    if (own.length) {
      await press(page, 'See my picks');
      await at(page, `/coaches?kind=${g.kind}&game=${g.slug}`);
      await see(page, own[0].tag);
    } else {
      await see(page, /^No .* yet\./);
      await shot(page, 'ready-empty-' + g.kind);
      const button = page.getByRole('button', {name: /^(Find a coach|Play with a pro|See all games|Look around)$/}).filter({visible: true}).last();
      console.log('   nothing listed, offered:', await button.textContent());
      await button.click();
      await page.waitForURL(u => u.pathname === '/coaches' || u.pathname === '/');
      const to = new URL(page.url());
      if (to.pathname === '/coaches') assert.ok((await listed(to.searchParams.get('kind'), to.searchParams.get('game'))).length, 'The alternative must have people in it.');
    }
    const saved = await record(page);
    assert.equal(saved.done, true);
    assert.deepEqual([saved.picks.goal, saved.picks.game, saved.picks.companion], [g.kind, g.slug, g.buddy.toLowerCase()]);
    await page.goto(origin);
    await see(page, /Play with a pro/i);
    assert.equal(url(page), '/', 'Returning players go straight to Explore.');
    await page.context().close();
  });

  await step('all six Aegis, back, and every game', async () => {
    const page = await hello();
    await pick(page, 'Play with a pro');
    await press(page, 'Continue');
    for (const name of ['VALORANT', 'BGMI', 'Counter-Strike 2', 'Mobile Legends', 'Free Fire MAX', 'Tactical FPS', 'Battle royale', 'MOBA', 'Fighting', 'Sports', 'Racing', 'Card battler', 'All games']) {
      await pick(page, name);
      await see(page, name === 'All games' ? 'We’ll look across every game.' : name + ' it is.');
      assert.equal(await checked(page, name), 'true');
    }
    await press(page, 'Continue');
    for (const [name, line] of [['Violet', 'Got my pencil!'], ['Berry', 'We’re winning this!'], ['Blaze', 'Game plan ready!'], ['Sunny', 'High five!'], ['Mint', 'Mic check!'], ['Pixel', 'Player two here!']]) {
      await pick(page, name);
      await see(page, line);
    }
    await press(page, 'Go back');
    assert.equal(await checked(page, 'All games'), 'true');
    await press(page, 'Go back');
    assert.equal(await checked(page, 'Play with a pro'), 'true');
    // A chosen Aegi stays when the goal changes.
    await pick(page, 'Review my gameplay');
    await press(page, 'Continue');
    await press(page, 'Continue');
    assert.equal(await checked(page, 'Pixel'), 'true');
    await press(page, 'Skip the warm-up');
    await page.getByRole('img', {name: 'Pixel, your Aegi'}).waitFor();
    assert.equal(await page.getByText('Warm-up cleared').count(), 0);
    await press(page, 'Just look around');
    await at(page, '/');
    assert.equal((await record(page)).picks.companion, 'pixel');
    await page.context().close();
  });

  await step('closing half way resumes the same question', async () => {
    const page = await hello();
    await pick(page, 'Find a coach');
    await press(page, 'Continue');
    await pick(page, 'BGMI');
    await press(page, 'Continue');
    await pick(page, 'Sunny');
    await press(page, 'Try a warm-up');
    await see(page, /losing close fights/);
    await page.goto(origin);
    await see(page, /losing close fights/);
    await press(page, 'Go back');
    assert.equal(await checked(page, 'Sunny'), 'true');
    await page.context().close();
  });

  await step('skip explores freely and is remembered', async () => {
    const page = await hello();
    await press(page, 'Skip');
    await at(page, '/');
    await see(page, 'Mira');
    await page.reload();
    await see(page, 'Mira');
    assert.equal(url(page), '/');
    await page.context().close();
  });

  await step('signed-in players are never asked, and keep their account mascot', async () => {
    const page = await hello();
    await press(page, 'I already have an account');
    await page.getByLabel('Email or username').fill('DemoPlayer');
    await page.getByLabel('Password', {exact: true}).fill(passwords.DemoPlayer);
    await press(page, 'Sign in', {exact: true});
    await see(page, '@DemoPlayer');
    assert.equal((await record(page)).done, true);
    await page.evaluate(key => localStorage.removeItem(key), KEY);
    await page.goto(origin);
    await see(page, '@DemoPlayer');
    assert.equal(url(page), '/');
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.done === true, KEY);
    const api = await account('DemoPlayer');
    const before = await api('me');
    await page.goto(origin + '/onboarding/preferences');
    await pick(page, 'Blaze');
    await see(page, 'Game plan ready!');
    await see(page, /account mascot, which stays the same/);
    assert.equal((await record(page)).picks.companion, 'blaze');
    assert.deepEqual(await api('me'), before, 'The account must not change.');
    await page.context().close();
  });

  const join = async (page, name) => {
    await page.goto(origin + '/sign-in?mode=register');
    const fill = (label, value) => page.getByLabel(label, {exact: true}).filter({visible: true}).last().fill(value);
    await fill('Username', name);
    await fill('Email address', name + '@example.com');
    await fill('Password', randomBytes(18).toString('base64url'));
    await fill('Date of birth (18 or over)', '05/05/1995');
    await page.getByRole('checkbox').click();
    await press(page, 'Create account', {exact: true});
    await press(page, 'I’ve saved them');
    await see(page, 'Choose your mascot');
    await press(page, 'Skip for now');
  };
  const name = () => 'New' + randomBytes(5).toString('hex');
  await step('a new account sees onboarding on a phone someone else set up', async () => {
    const page = await fresh();
    // What an earlier version saved for a signed-in player, with that player's picks.
    await page.addInitScript(key => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify({done: true, picks: {goal: 'session', game: 'bgmi', gameName: 'BGMI', companion: 'berry'}})), KEY);
    await join(page, name());
    await see(page, 'Hey, I’m Aegi!');
    assert.equal(await checked(page, /^Find a coach/), 'false', 'The last person’s picks must not carry over.');
    await shot(page, 'new-account');
    await press(page, 'Skip', {exact: true});
    await see(page, 'Find a coach');
    assert.ok(!url(page).startsWith('/onboarding'));
    await page.context().close();
  });
  await step('a guest who saw it is not asked again after signing up', async () => {
    const page = await hello();
    await press(page, 'Skip', {exact: true});
    await see(page, 'Mira');
    const user = name();
    await join(page, user);
    await page.goto(origin + '/profile');
    await see(page, '@' + user);
    assert.equal((await record(page)).guest, false);
    await page.context().close();
  });

  await step('a link is never covered', async () => {
    const page = await fresh();
    await page.goto(origin + '/coaches?kind=session&game=bgmi');
    await see(page, 'Rishi');
    assert.equal(url(page), '/coaches?kind=session&game=bgmi');
    await page.context().close();
  });

  await step('an empty list offers a way on', async () => {
    const page = await phone();
    await page.goto(origin + '/coaches?kind=weekly_plan&game=valorant');
    await see(page, 'No weekly plans for VALORANT yet');
    await see(page, 'You can still find someone to play or train with.');
    await shot(page, 'no-matches');
    await press(page, 'Find a coach');
    await see(page, 'Mira');
    await page.context().close();
  });

  await step('offline games still allow all games', async () => {
    const page = await fresh();
    let broken = true;
    await page.route('**/api/market', route => broken && route.request().postDataJSON()?.action === 'games' ? route.abort() : route.continue());
    await page.goto(origin);
    await pick(page, 'Find a coach');
    await press(page, 'Continue');
    await pick(page, 'All games');
    assert.ok(await page.getByRole('button', {name: 'Continue'}).last().isEnabled());
    await see(page, /couldn’t load the games/);
    await shot(page, 'games-offline');
    broken = false;
    await press(page, 'Try again');
    await pick(page, 'BGMI');
    await page.context().close();
  });

  await step('fully offline reaches the end', async () => {
    const page = await fresh();
    await page.route('**/api/market', route => route.abort());
    await page.goto(origin);
    await pick(page, 'Train every week');
    await press(page, 'Continue');
    await pick(page, 'All games');
    await press(page, 'Continue');
    await press(page, 'Skip the warm-up');
    await press(page, 'See my picks');
    await at(page, '/coaches?kind=weekly_plan&game=');
    await see(page, 'Couldn’t load this list');
    await page.context().close();
  });

  await step('sound choice, preferences and replay', async () => {
    const page = await hello();
    const sound = page.getByRole('switch', {name: 'Sound effects'});
    assert.equal(await sound.getAttribute('aria-checked'), 'true');
    await sound.click();
    assert.equal(await sound.getAttribute('aria-checked'), 'false');
    await press(page, 'Skip');
    await at(page, '/');
    await page.goto(origin + '/onboarding/preferences');
    await pick(page, 'Violet');
    await pick(page, 'Find a coach');
    await pick(page, 'VALORANT');
    await page.reload();
    await see(page, 'I’m Violet!');
    await shot(page, 'preferences');
    assert.equal(await checked(page, 'VALORANT'), 'true');
    await press(page, /Replay the intro/);
    await see(page, 'Hey, I’m Aegi!');
    assert.equal(await sound.getAttribute('aria-checked'), 'false');
    await pick(page, 'Train every week');
    await press(page, 'Close');
    await see(page, 'I’m Violet!');
    assert.equal((await record(page)).picks.goal, 'session', 'Closing a replay keeps the saved picks.');
    await page.context().close();
  });

  await step('reduced motion stays still', async () => {
    const page = await hello({reducedMotion: 'reduce'});
    const still = () => page.evaluate(() => [...document.querySelectorAll('[role=img] div')].map(d => getComputedStyle(d).transform).join());
    const first = await still();
    await page.waitForTimeout(700);
    assert.equal(await still(), first);
    await pick(page, 'Find a coach');
    await press(page, 'Continue');
    await pick(page, 'All games');
    await press(page, 'Continue');
    await press(page, 'Try a warm-up');
    await pick(page, '“Can we check my positioning?”');
    await press(page, 'Check answer');
    await see(page, 'Nice call!');
    assert.equal(await page.getByTestId('confetti').count(), 0);
    await page.context().close();
  });
});
