// Player cards, matching, requests, teammate chat and the inbox. Needs a freshly started lane.
// Usage: node test/teammates.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {account, origin, phone, press, see, shot, signIn, step, test} from './kit.mjs';

const base = {game: 'valorant', role: 'support', rankBand: 'high', times: 12, vibe: 'competitive', voice: true, mascot: 'yellow', visible: true, language: 'Hindi', region: 'South Asia'};
await test(async () => {
  const player = await phone(), other = await phone();
  // One at a time: the server limits password checks that run together.
  const people = [];
  for (const name of ['Zoya', 'Aman', 'Dev', 'Isha', 'DemoPlayer']) people.push(await account(name));
  const [zoya, aman, dev, isha, demo] = people;
  await zoya('team_card_save', {...base, achievements: ['Scrim finalist'], links: {twitch: 'https://twitch.tv/zoya'}});
  await aman('team_card_save', {...base, role: 'flex', vibe: 'casual', language: null});
  await dev('team_card_save', {...base, role: 'entry', rankBand: 'top', times: 1});
  await isha('team_card_save', {...base, role: 'shotcaller', rankBand: 'mid', times: 3, voice: false});

  await step('guest is asked to sign in', async () => {
    await player.goto(origin + '/teammates');
    await see(player, 'Find your next teammate');
  });
  await Promise.all([signIn(player, 'DemoPlayer'), signIn(other, 'Aman')]);
  await step('card needs its fields, then is created', async () => {
    await player.goto(origin + '/teammates');
    await see(player, 'Create your player card');
    await shot(player, '1-no-card');
    await press(player, 'Create card');
    await see(player, '@DemoPlayer');
    await press(player, 'Create card');
    await see(player, 'Choose a game, role, rank and vibe.');
    for (const name of ['VALORANT', 'Entry', 'High', 'Competitive']) await press(player, name, {exact: true});
    await press(player, 'Create card');
    await see(player, 'Pick at least one play time.');
    for (const name of ['Evenings', 'Late']) await press(player, name, {exact: true});
    await player.getByRole('switch', {name: 'Voice chat'}).click();
    await shot(player, '2-card');
    await press(player, 'Teammate preferences');
    await press(player, 'Support', {exact: true});
    await press(player, 'South Asia', {exact: true});
    await press(player, 'Hindi', {exact: true});
    await press(player, 'Achievements & links');
    await player.getByLabel('Achievement 1').fill('College cup winner');
    await player.getByLabel('Twitch').fill('https://example.com/me');
    await press(player, 'Create card');
    await see(player, /Use a full Twitch profile link/);
    await shot(player, '3-card-problem');
    await player.getByLabel('Twitch').fill('https://www.twitch.tv/demoplayer/');
    await press(player, 'Create card');
    await see(player, 'Your card is hidden');
    const {card} = await demo('team_card_get');
    assert.equal(card.preferredRole, 'support');
    assert.equal(card.times, 12);
    assert.equal(card.links.twitch, 'https://twitch.tv/demoplayer');
  });
  await step('showing the card brings matches', async () => {
    await press(player, 'Show my card');
    await see(player, '@Zoya');
    await see(player, '4 players to see');
    await shot(player, '4-matching');
    const {card} = await demo('team_card_get');
    assert.equal(card.preferredRole, 'support', 'Showing the card must keep preferences.');
  });
  const drag = async by => {
    const box = await player.getByRole('button', {name: /% match\. View profile/}).filter({visible: true}).last().boundingBox();
    const x = box.x + box.width / 2, y = box.y + 200;
    await player.mouse.move(x, y);
    await player.mouse.down();
    await player.mouse.move(x + by, y, {steps: 12});
    if (by > 0) await shot(player, '5-swipe');
    await player.mouse.up();
  };
  await step('swipe left skips, undo brings back', async () => {
    await drag(-240);
    await see(player, '3 players to see');
    await press(player, 'Undo skip');
    await see(player, '4 players to see');
  });
  await step('filters', async () => {
    await press(player, 'Filters');
    await press(player, 'Flex', {exact: true});
    await see(player, 'Show 1 player');
    await shot(player, '6-filters');
    await press(player, 'Show 1 player');
    await see(player, '@Aman');
    await press(player, /^Filters, 1 on/);
    await press(player, 'Clear');
    await press(player, 'Show 4 players');
  });
  await step('profile shows how you match', async () => {
    await press(player, /^Zoya.*View profile/);
    await see(player, 'Scrim finalist');
    await shot(player, '7-profile');
    await press(player, /How you match/);
    await see(player, 'Role compatibility');
    await player.goBack();
  });
  await step('swipe right opens the request', async () => {
    await drag(240);
    await see(player, /Connect with @Zoya/);
    await see(player, '5 of 5 requests left');
    await press(player, 'Duo tonight?');
    await shot(player, '8-connect');
    await press(player, 'Send invitation');
    await see(player, /4 of 5 requests left/);
    assert.equal((await zoya('team_invites')).incoming[0].note, 'Duo tonight?');
  });
  await step('incoming request is accepted', async () => {
    await aman('team_invite', {recipient: 'DemoPlayer', note: 'Trio on Sunday?'});
    await dev('team_invite', {recipient: 'DemoPlayer'});
    await player.goto(origin + '/inbox');
    await press(player, 'Requests · 2');
    await see(player, 'Trio on Sunday?');
    await shot(player, '9-requests');
    await press(player, 'Decline');
    const waiting = async () => (await demo('team_invites')).incoming.length;
    for (let i = 0; i < 20 && await waiting() !== 1; i++) await player.waitForTimeout(200);
    assert.equal(await waiting(), 1);
    await see(player, 'Requests · 1');
    await press(player, 'Accept');
    await see(player, 'Say hello');
  });
  await step('teammate chat is live and marks unread', async () => {
    await other.goto(origin + '/inbox');
    await press(other, 'Chat with DemoPlayer');
    await see(other, 'Private teammate chat');
    await player.waitForTimeout(1500);
    await player.getByLabel('Message Aman').fill('Sunday works. 6 PM?');
    const sent = Date.now();
    await press(player, 'Send');
    await see(other, 'Sunday works. 6 PM?');
    assert.ok(Date.now() - sent < 3000, 'The socket, not the 5 s fallback, must deliver.');
    await other.getByLabel('Message DemoPlayer').fill('Perfect. Bring Zoya!');
    await press(other, 'Send');
    await see(player, 'Perfect. Bring Zoya!');
    await shot(player, '10-chat');
    await player.goto(origin + '/inbox');
    const {chats: [{id}]} = await demo('team_chats');
    await see(player, 'Perfect. Bring Zoya!');
    await aman('team_post', {id, text: 'Also, which server?'});
    await player.reload();
    await press(player, 'Unread chat with Aman');
    await see(player, 'Also, which server?');
    await player.goBack();
    await player.getByRole('button', {name: 'Chat with Aman', exact: true}).filter({visible: true}).waitFor();
    await shot(player, '11-inbox');
  });
  await step('a failed message comes back', async () => {
    await press(player, 'Chat with Aman');
    await player.getByLabel('Message Aman').fill('Do not lose me');
    await player.route('**/api/market', route => route.request().postDataJSON().action === 'team_post' ? route.abort() : route.continue());
    await press(player, 'Send');
    await see(player, /Could not reach Aegis/);
    assert.equal(await player.getByLabel('Message Aman').inputValue(), 'Do not lose me');
    await player.unroute('**/api/market');
  });
  await step('report, then block closes the chat', async () => {
    await press(player, 'Report or block');
    await press(player, 'Harassment');
    await shot(player, '12-safety');
    await press(player, 'Send report');
    await see(player, /Report sent/);
    await press(player, 'Block @Aman');
    await see(player, 'No chats yet');
    await other.getByLabel('Message DemoPlayer').fill('Hello?');
    await press(other, 'Send');
    await see(other, 'Only accepted teammates can chat.');
  });
  await step('no requests left', async () => {
    for (const recipient of ['Dev', 'Isha']) await demo('team_invite', {recipient}).catch(() => {});
    const {remaining} = await demo('team_invites');
    await player.goto(origin + '/teammates/player/Isha');
    await see(player, remaining < 4 ? 'Waiting for their reply' : 'Connect');
    await shot(player, '13-waiting');
    await player.route('**/api/market', async route => {
      if (route.request().postDataJSON().action !== 'team_invites') return route.continue();
      const res = await route.fetch();
      await route.fulfill({response: res, json: {...await res.json(), remaining: 0}});
    });
    await player.goto(origin + '/teammates/connect?tag=Dev');
    await see(player, /No requests left/);
    assert.ok(await player.getByRole('button', {name: 'Send invitation'}).filter({visible: true}).last().isDisabled());
  });
});
