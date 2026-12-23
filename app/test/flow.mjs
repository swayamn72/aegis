// Sign-in, booking and live chat. Usage: node test/flow.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {origin, phone, press, see, shot, signIn, step, test} from './kit.mjs';

await test(async () => {
  const player = await phone(), pro = await phone();
  await step('guest explores', async () => {
    await player.goto(origin);
    await see(player, 'Mira');
    await see(player, /Rift/);
    await shot(player, '1-explore');
  });
  await step('wrong password is explained', async () => {
    await player.goto(origin + '/sign-in');
    await player.getByLabel('Email or username').fill('DemoPlayer');
    await player.getByLabel('Password', {exact: true}).fill('not the password');
    await press(player, 'Sign in', {exact: true});
    await see(player, 'Check your email or username and password.');
    await shot(player, '2-sign-in');
  });
  await step('player and pro sign in', () => Promise.all([signIn(player, 'DemoPlayer'), signIn(pro, 'Rift')]));
  await step('session survives a restart', async () => {
    await player.reload();
    await see(player, '@DemoPlayer');
  });
  await step('coach profile', async () => {
    await press(player, /^Book ₹/);
    await see(player, 'One match together');
    await shot(player, '3-coach');
  });
  await step('booking', async () => {
    await press(player, 'Choose a time');
    await see(player, 'Available times');
    await player.getByRole('button', {name: /^\d+:\d\d [AP]M$/}).filter({visible: true}).last().click();
    await shot(player, '4-book');
    await press(player, 'Request booking');
    await see(player, 'Request sent');
    await shot(player, '5-sent');
    await press(player, 'View my bookings');
    await see(player, 'Waiting for reply');
  });
  await step('pro accepts', async () => {
    await pro.goto(origin + '/bookings');
    await press(pro, 'Accept');
    await see(pro, 'Confirmed');
  });
  await step('live chat both ways', async () => {
    await player.reload();
    await shot(player, '6-bookings');
    await press(player, 'Open chat');
    await press(pro, 'Open chat');
    await see(player, 'Say hello');
    await player.waitForTimeout(1500);
    await player.getByLabel('Message Rift').fill('Hey! Which server?');
    const sent = Date.now();
    await press(player, 'Send');
    await see(pro, 'Hey! Which server?');
    const took = Date.now() - sent;
    console.log('   delivered in', took, 'ms');
    assert.ok(took < 3000, 'The socket, not the 5 s fallback, must deliver.');
    await pro.getByLabel('Message DemoPlayer').fill('Mumbai. See you tonight!');
    await press(pro, 'Send');
    await see(player, 'Mumbai. See you tonight!');
    await shot(player, '7-chat');
  });
  await step('inbox, profile, sign out', async () => {
    await player.goto(origin + '/inbox');
    await see(player, 'Rift');
    await player.goto(origin + '/profile');
    await shot(player, '8-profile');
    await press(player, 'Sign out');
    await see(player, 'Join Aegis');
    await player.reload();
    await see(player, 'Join Aegis');
  });
  await step('directory with game filter', async () => {
    await player.goto(origin + '/coaches?kind=session');
    await see(player, 'Mira');
    await press(player, 'BGMI', {exact: true});
    await player.getByText('Mira').filter({visible: true}).waitFor({state: 'detached'});
    await see(player, 'Rishi');
    await shot(player, '9-coaches');
  });
});
