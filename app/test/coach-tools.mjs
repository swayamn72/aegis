// Becoming a coach, offers, times, requests and settings. Usage: node test/coach-tools.mjs <lane> [screenshot folder]
// DemoPlayer keeps the booking made here, so restart the test server before running it again.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {account, origin, passwords, phone, press, see, shot, signIn, step, test} from './kit.mjs';

const name = 'Coach_' + randomBytes(3).toString('hex');
passwords[name] = randomBytes(18).toString('base64url');
const tools = page => origin + '/coach-tools' + (page ? '/' + page : '');
const gone = (page, text) => page.getByText(text).filter({visible: true}).first().waitFor({state: 'detached'});
const type = (page, label, text) => page.getByLabel(label, {exact: true}).filter({visible: true}).last().fill(text);
/** Walk through the week strip to a day some days from now, in the phone's India time. */
async function pickDay(page, ahead) {
  const at = new Date(Date.now() + ahead * 86400e3);
  const label = new Intl.DateTimeFormat('en-IN', {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata'}).format(at);
  const day = page.getByRole('button', {name: new RegExp('^' + label)}).last();
  for (let i = 0; i < 3 && !(await day.isVisible() && (await day.boundingBox())?.x >= 0 && (await day.boundingBox())?.x < 393); i++) {
    await press(page, 'Next week');
    await page.waitForTimeout(700);
  }
  await day.click();
}

await test(async () => {
  const coach = await phone(), player = await phone();
  let api, coachId;
  await step('guest is asked to sign in', async () => {
    await coach.goto(tools());
    await see(coach, 'Coach on Aegis');
  });
  await step('new account signs in', async () => {
    const res = await fetch(origin + '/api/market', {method: 'POST', headers: {'content-type': 'application/json', 'x-aegis-client': 'native'},
      body: JSON.stringify({action: 'register', username: name, password: passwords[name], birthDate: '1996-05-05', acceptTerms: true})});
    assert.equal(res.status, 200, await res.text());
    await signIn(coach, name);
    api = await account(name);
    await coach.goto(tools());
    await see(coach, 'Become a coach');
    await shot(coach, '01-start');
  });
  await step('tools need a profile first', async () => {
    await coach.goto(tools('availability'));
    await see(coach, 'Create your profile first');
    await press(coach, 'Create profile');
  });
  await step('empty profile is refused, a complete one is published', async () => {
    await press(coach, 'Preview profile');
    await see(coach, 'Specialty is missing.');
    await shot(coach, '02-profile-errors');
    await press(coach, 'VALORANT', {exact: true});
    await type(coach, 'Language', 'English, Hindi');
    await type(coach, 'Specialty', 'Calm retakes');
    await type(coach, 'About you', 'We watch your rounds and fix one habit at a time.');
    await type(coach, 'Best achievement', 'Ascendant 3');
    await shot(coach, '03-profile');
    await press(coach, 'Preview profile');
    await see(coach, 'This is what players will see.');
    await shot(coach, '04-preview');
    await press(coach, 'Publish profile');
    await see(coach, 'Almost ready for bookings');
    await shot(coach, '05-steps');
    coachId = (await api('mine')).application.id;
  });
  await step('offer with a wrong price is refused, then published', async () => {
    await press(coach, /^Your first offer/);
    await see(coach, 'What are you offering?');
    await type(coach, 'Title', 'Retake lab');
    await type(coach, 'Price for the whole offer (₹)', '20');
    await see(coach, 'Enter ₹50 to ₹50,000.');
    await press(coach, 'Publish offer');
    assert.equal((await api('mine')).offers.length, 0);
    await type(coach, 'Price for the whole offer (₹)', '1000');
    await see(coach, '₹1,050');
    await see(coach, '₹850');
    await press(coach, 'Game sense');
    await shot(coach, '06-offer');
    await press(coach, 'Publish offer');
    await see(coach, 'Almost ready for bookings');
    const [offer] = (await api('mine')).offers;
    assert.deepEqual([offer.title, offer.price, offer.kind, offer.active, offer.focus], ['Retake lab', 1000, 'session', true, ['game_sense']]);
  });
  await step('times: open, refuse overlap, repeat, save', async () => {
    await press(coach, /^Your open times/);
    await pickDay(coach, 2);
    await press(coach, '7:00 PM, closed');
    await press(coach, '9:00 PM, closed');
    await press(coach, ':30', {exact: true});
    await press(coach, '8:30 PM, closed');
    await see(coach, /Leave an hour between starts/);
    await see(coach, '2 unsaved changes');
    await shot(coach, '07-times');
    await press(coach, /Repeat this day/);
    await press(coach, 'Every day');
    await press(coach, '1 week');
    await shot(coach, '08-repeat');
    await press(coach, 'Add 14 times');
    await see(coach, '16 unsaved changes');
    await press(coach, 'Save availability');
    await see(coach, 'Saved. Players can book these times now.');
    const {slots} = (await api('mine')).application;
    assert.equal(slots.length, 16);
    assert.ok(slots.every(s => [19, 21].includes(new Date((s + 19800) * 1000).getUTCHours()) && s % 3600 === 1800));
    await shot(coach, '09-saved');
  });
  await step('a change on another device keeps both sets of times', async () => {
    const mine = await api('mine'), {slots} = mine.application;
    const other = slots.at(-1) + 86400;
    await press(coach, ':00', {exact: true});
    await press(coach, '5:00 PM, closed');
    await api('availability_save', {username: name, slots: [...slots.slice(1), other], profileRevision: mine.profileRevision});
    await press(coach, 'Save availability');
    await see(coach, /changed on another device/);
    await shot(coach, '10-conflict');
    await press(coach, 'Save availability');
    await see(coach, 'Saved. Players can book these times now.');
    const now = (await api('mine')).application.slots;
    assert.equal(now.length, 17);
    assert.ok(now.includes(other) && !now.includes(slots[0]));
  });
  await step('player finds and books the new coach', async () => {
    await signIn(player, 'DemoPlayer');
    await player.goto(origin + '/coaches?kind=session');
    await press(player, new RegExp('^' + name));
    await see(player, 'Retake lab');
    await press(player, 'Choose a time');
    await see(player, 'Available times');
    await player.getByRole('button', {name: /^\d+:\d\d [AP]M$/}).filter({visible: true}).last().click();
    await press(player, 'Confirm booking');
    await see(player, 'You’re booked!');
    await shot(player, '11-player-booked');
  });
  await step('coach sees the confirmed booking', async () => {
    await coach.goto(tools());
    await shot(coach, '12-dashboard');
    await press(coach, 'Player bookings, 1');
    await see(coach, '1 active');
    assert.equal(await coach.getByRole('button', {name: 'Accept'}).count(), 0);
    await press(coach, 'Active');
    await see(coach, 'Confirmed');
    await shot(coach, '14-active');
    await coach.goto(tools());
    await see(coach, 'Next session');
    await shot(coach, '15-next');
    await press(coach, /^Availability/);
    await pickDay(coach, 2);
    assert.ok(await coach.getByRole('button', {name: '9:00 PM, booked'}).last().isDisabled());
    await coach.getByRole('button', {name: '9:00 PM, booked'}).last().scrollIntoViewIfNeeded();
    await shot(coach, '15-booked');
  });
  await step('the first player to book a time gets it', async () => {
    const [demo, aman] = [await account('DemoPlayer'), await account('Aman')];
    const {offers, slots} = await demo('detail', {coachId});
    const order = {coachId, offerId: offers[0].id, revision: offers[0].revision, slot: slots[0]};
    const both = await Promise.allSettled([demo('request', order), aman('request', order)]);
    assert.deepEqual(both.map(r => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(both.find(r => r.value).value.status, 'accepted');
    assert.ok(!(await demo('detail', {coachId})).slots.includes(slots[0]));
  });
  await step('booking limits', async () => {
    await coach.goto(tools('settings'));
    await type(coach, 'Sessions per day', '99');
    await see(coach, 'Enter 1 to 20, or leave it empty.');
    await type(coach, 'Sessions per day', '4');
    await type(coach, 'Sessions per week', '16');
    await shot(coach, '16-settings');
    await press(coach, 'Save settings');
    await coach.waitForTimeout(800);
    const p = (await api('mine')).application;
    assert.deepEqual([p.max_per_day, p.max_per_week, p.max_active_orders], [4, 16, null]);
  });
  await step('offers: review kind, edit, pause, resume, delete', async () => {
    await coach.goto(tools('offers'));
    await press(coach, 'Add offer');
    await coach.getByRole('radio', {name: 'Gameplay review'}).click();
    await type(coach, 'Title', 'VOD notes');
    await press(coach, 'More feedback time');
    await press(coach, 'Publish offer');
    await see(coach, 'VALORANT · 1 review · Within 4 days');
    await press(coach, 'Edit VOD notes');
    await type(coach, 'Title', 'VOD notes plus');
    await press(coach, 'Save offer');
    await see(coach, 'VOD notes plus');
    await press(coach, 'Pause VOD notes plus');
    await press(coach, 'Resume VOD notes plus');
    await press(coach, 'Pause Retake lab');
    await see(coach, '1 of 12 active · 1 paused');
    await shot(coach, '17-offers');
    await press(coach, 'Resume Retake lab');
    await press(coach, 'Delete VOD notes plus');
    await gone(coach, 'VOD notes plus');
    assert.deepEqual((await api('mine')).offers.map(o => [o.title, o.active]), [['Retake lab', true]]);
  });
  await step('profile edit conflict lets the coach choose', async () => {
    await coach.goto(tools('profile'));
    await type(coach, 'Specialty', 'Retakes and clutches');
    const {application: p, profileRevision} = await api('mine');
    await api('apply', {username: name, game: p.game, language: p.language, specialty: 'Edited elsewhere', bio: p.bio, achievement: p.achievement, slots: p.slots, profileRevision});
    await press(coach, 'Preview profile');
    await press(coach, 'Publish profile');
    await see(coach, /changed on another device/);
    await coach.goBack();
    await see(coach, /Edited elsewhere/);
    await shot(coach, '18-profile-conflict');
    await press(coach, 'Keep mine');
    await press(coach, 'Preview profile');
    await press(coach, 'Publish profile');
    await see(coach, 'Coach dashboard');
    const now = (await api('mine')).application;
    assert.equal(now.specialty, 'Retakes and clutches');
    assert.equal(now.slots.length, p.slots.length);
  });
  await step('Pro application', async () => {
    await coach.goto(tools('verification'));
    await see(coach, 'Not applied');
    await type(coach, 'Private proof', 'Ascendant 3, tracker link available.');
    await shot(coach, '19-verification');
    await press(coach, 'Submit for Pro review');
    await see(coach, 'In review');
    await shot(coach, '20-in-review');
  });
  await step('an approved Pro can offer match packs', async () => {
    const pro = await phone();
    await signIn(pro, 'Rift');
    await pro.goto(tools());
    await see(pro, 'Pro dashboard');
    await shot(pro, '21-pro');
    await pro.goto(tools('offer'));
    await pro.getByRole('radio', {name: 'Match pack'}).click();
    await type(pro, 'Title', 'Five match grind');
    for (let i = 0; i < 4; i++) await press(pro, 'More matches');
    await press(pro, 'Publish offer');
    await pro.waitForTimeout(800);
    const packs = (await (await account('Rift'))('mine')).offers.filter(o => o.title === 'Five match grind');
    assert.deepEqual(packs.map(o => [o.kind, o.format, o.units]), [['match_pack', 'duo', 5]]);
  });
});
