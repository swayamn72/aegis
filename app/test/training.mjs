// Training: setup, plan, timer, week, homework codes, reminders and Ask Aegi. Usage: node test/training.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {createAssignment, encodeAssignment} from '../../web/homework.js';
import {origin, phone, press, see, shot, signIn, step, test} from './kit.mjs';

const at = (page, path) => page.goto(origin + '/training' + path);
const saved = (page, key = 'aegis.training') => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const until = async (check, note) => {
  for (let n = 0; n < 40; n++) {
    if (await check()) return;
    await new Promise(done => setTimeout(done, 100));
  }
  assert.fail(note);
};
const box = (page, name) => page.getByRole('checkbox', {name}).filter({visible: true}).last();
async function setup(page, goal, tag) {
  await at(page, '');
  await press(page, new RegExp('^' + goal));
  await press(page, /^Focused/);
  await press(page, /^Evening/);
  await page.getByLabel('Player tag').fill(tag);
  await press(page, 'Create my plan');
  await see(page, 'Today’s plan');
}

await test(async () => {
  const player = await phone(), coach = await phone();
  await step('setup rejects a bad tag, then makes a plan', async () => {
    await at(player, '');
    await see(player, 'What brings you here?');
    await shot(player, '01-setup');
    await press(player, /^Get coaching/);
    await see(player, 'How do you like to play?');
    await press(player, /^Focused/);
    await press(player, /^Evening/);
    await player.getByLabel('Player tag').fill('a b');
    await press(player, 'Create my plan');
    await see(player, 'Choose a tag with 3–20 letters, numbers or underscores.');
    await shot(player, '02-tag');
    await player.getByLabel('Player tag').fill('SkyRunner');
    await press(player, 'Create my plan');
    await see(player, 'Mechanics · 45 min');
    await see(player, /SkyRunner!/);
  });
  await step('ticking an activity survives a restart', async () => {
    await box(player, /^Warm-up/).click();
    await see(player, '1 of 4 done');
    await until(async () => Object.keys(Object.values((await saved(player)).log)[0]?.tasks ?? {}).length === 1, 'saved');
    await player.reload();
    await see(player, '1 of 4 done');
    await shot(player, '03-home');
  });
  await step('the timer runs, pauses, and survives leaving', async () => {
    await press(player, 'Continue session');
    await see(player, 'Mechanics drill');
    await press(player, 'Start timer');
    await see(player, '12:58');
    await shot(player, '04-timer');
    await player.goBack();
    await see(player, 'Back to your timer');
    await player.reload();
    await press(player, 'Back to your timer');
    await see(player, /^12:5\d$/);
    await press(player, 'Pause');
    await see(player, 'Paused');
    await player.evaluate(() => {
      const t = JSON.parse(localStorage.getItem('aegis.training.timer'));
      localStorage.setItem('aegis.training.timer', JSON.stringify({...t, endsAt: Date.now() - 5000}));
    });
    await player.reload();
    await see(player, 'Time’s up');
    await shot(player, '05-time-up');
    await press(player, 'Mark as done');
    await see(player, 'Mechanics practice');
    await press(player, 'Mark as done');
    await see(player, 'Session review');
    await press(player, 'Mark as done');
    await see(player, 'Done for today');
    await shot(player, '06-finished');
    await press(player, 'Back to training');
    await see(player, '4 of 4 done');
    await see(player, '1 of 4 days');
  });
  await step('plan and goals', async () => {
    await press(player, 'Edit plan');
    await see(player, 'Edit training plan');
    await press(player, 'Teamwork', {exact: true});
    await press(player, 'More: Session length');
    await press(player, 'More: Start time');
    await player.getByRole('switch').filter({visible: true}).last().click();
    await shot(player, '07-plan');
    await press(player, 'Save plan');
    await see(player, 'Teamwork · 50 min · Today only');
    const state = await saved(player);
    assert.equal(state.settings.minutes, 45);
    assert.deepEqual(state.today.changes, {start: '19:05', minutes: 50, focus: 'teamwork'});
    await press(player, '1 of 4 days');
    await see(player, 'Activity this week');
    await press(player, 'Add a personal goal');
    await player.getByLabel('Personal goal this week').fill('Review two matches');
    await press(player, '1', {exact: true});
    await shot(player, '08-goals');
    await press(player, 'Save goals');
    await box(player, 'Review two matches').click();
    await see(player, 'Nice work! You reached your weekly goal.');
    await shot(player, '09-week');
  });
  await step('a failed save goes back and says so', async () => {
    await player.evaluate(() => {
      window.realSet = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {throw new Error('full');};
    });
    await box(player, 'Review two matches').click();
    await see(player, 'Could not save your changes. Try again.');
    assert.equal(await box(player, 'Review two matches').getAttribute('aria-checked'), 'true');
    await player.evaluate(() => {Storage.prototype.setItem = window.realSet;});
  });
  await step('a coach creates homework and the player accepts it', async () => {
    await setup(coach, 'Offer my skills', 'CoachMira');
    await press(coach, /^Homework/);
    await see(coach, 'No homework yet');
    await shot(coach, '10-homework-empty');
    await press(coach, 'Create assignment');
    await coach.getByLabel('Assignment', {exact: true}).fill('Smoke lineups on Mirage 🎯');
    await press(coach, 'In a week');
    await coach.getByLabel('Instructions (optional)').fill('Ten clean throws each.');
    await shot(coach, '11-create');
    await press(coach, 'Create homework code');
    const code = await coach.getByText(/^AEGIS1\./).filter({visible: true}).last().textContent();
    await shot(coach, '12-code');
    await at(player, '/homework');
    await press(player, 'Add homework code');
    await player.getByLabel('Code from your coach').fill('AEGIS1.oops!');
    await press(player, 'Preview homework');
    await see(player, /damaged or incomplete/);
    await player.getByLabel('Code from your coach').fill(code);
    await press(player, 'Preview homework');
    await see(player, 'Ten clean throws each.');
    await shot(player, '13-preview');
    await press(player, 'Accept assignment');
    await press(player, /^Smoke lineups/);
    await press(player, 'Mark as done');
    await see(player, /Smoke lineups/);
    assert.equal((await saved(player)).homework[0].done, true);
    // A code made by the website opens too, and an old one shows as overdue.
    await press(player, 'Add homework code');
    await player.getByLabel('Code from your coach').fill(encodeAssignment(createAssignment({coach: 'Web_Coach', title: 'Old replay', due: '2026-01-05', minutes: 20})));
    await press(player, 'Preview homework');
    await press(player, 'Accept assignment');
    await see(player, /Overdue/);
    await shot(player, '14-homework');
    await press(player, /Old replay/);
    await press(player, 'Remove assignment');
    await until(async () => (await saved(player)).homework.length === 1, 'removed');
  });
  await step('Ask Aegi offline changes only today', async () => {
    await at(player, '/ask');
    await see(player, /What would help with training/);
    await shot(player, '15-ask');
    await press(player, 'I only have 20 minutes');
    await see(player, /20-minute sessions/);
    await shot(player, '16-suggestion');
    await press(player, 'Apply for today');
    await see(player, 'Plan updated');
    assert.equal((await saved(player)).today.changes.minutes, 20);
    assert.equal(await player.getByRole('switch').count(), 0, 'no cloud switch while signed out');
  });
  await step('reminders explain why they cannot be set', async () => {
    await at(player, '/reminder');
    await player.getByRole('switch').click();
    await press(player, 'Save reminder');
    await see(player, 'Reminders need the phone app.');
    await shot(player, '17-reminder');
    assert.equal((await saved(player)).reminder, null);
  });
  await step('preferences reach the plan', async () => {
    await at(player, '/setup');
    await press(player, 'Late night');
    await shot(player, '18-preferences');
    await press(player, 'Save changes');
    await until(async () => (await saved(player)).settings.start === '22:30', 'new start time');
  });
  await step('the real server keeps cloud replies off without a key', async () => {
    await signIn(coach, 'Mira');
    const asked = coach.waitForResponse(r => r.url().endsWith('/api/training'));
    await at(coach, '/ask');
    const reply = await asked;
    assert.equal(reply.status(), 200);
    assert.equal((await reply.json()).cloud, false);
    await see(coach, /Aegi replies on this phone/);
    assert.equal(await coach.getByRole('switch').count(), 0);
  });
  await step('cloud replies only after opting in, with a private summary', async () => {
    const sent = [];
    let fail = false;
    await coach.route('**/api/training', r => r.fulfill({json: {revision: null, data: null, cloud: true}}));
    await coach.route('**/api/chat', r => {
      sent.push({headers: r.request().headers(), body: r.request().postDataJSON()});
      return fail ? r.fulfill({status: 502, body: 'Bad Gateway'}) : r.fulfill({json: {text: 'Cloud says warm up first.'}});
    });
    await at(coach, '/ask');
    await press(coach, 'What’s next?');
    await see(coach, /Next up/);
    assert.equal(sent.length, 0, 'nothing is sent before opting in');
    await coach.getByRole('switch').click();
    await see(coach, /Cloud replies on/);
    await coach.getByLabel('Message Aegi').fill('Weekly progress');
    await press(coach, 'Send');
    await see(coach, 'Cloud says warm up first.');
    await shot(coach, '19-cloud');
    const [{headers, body}] = sent;
    assert.match(headers.authorization, /^Bearer ./);
    assert.match(headers['x-aegis-device'], /^[0-9a-f-]{36}$/);
    assert.equal(headers['x-aegis-client'], 'native');
    assert.equal(body.messages.length, 3);
    assert.doesNotMatch(JSON.stringify(body.context), /CoachMira|lineups|throws|AEGIS1/);
    fail = true;
    await coach.getByLabel('Message Aegi').fill('Suggest a drill');
    await press(coach, 'Send');
    await see(coach, 'Cloud replies were unavailable. Aegi answered on this phone.');
  });
  await step('an expired session is renewed once and the reply still arrives', async () => {
    const bearers = [];
    await coach.route('**/api/chat', r => {
      bearers.push(r.request().headers().authorization);
      return bearers.length === 1 ? r.fulfill({status: 401, body: 'Unauthorized'}) : r.fulfill({json: {text: 'Renewed reply.'}});
    });
    await coach.getByLabel('Message Aegi').fill('Weekly progress');
    await press(coach, 'Send');
    await see(coach, 'Renewed reply.');
    assert.equal(bearers.length, 2);
    assert.notEqual(bearers[0], bearers[1]);
    await coach.reload();
    await see(coach, 'Renewed reply.');
    await coach.goto(origin);
    await see(coach, '@Mira');
  });
  await step('a damaged record is kept, not replaced', async () => {
    await player.evaluate(() => localStorage.setItem('aegis.training', '{broken'));
    await at(player, '');
    await see(player, 'Couldn’t load training');
    assert.equal(await player.evaluate(() => localStorage.getItem('aegis.training')), '{broken');
  });
});
