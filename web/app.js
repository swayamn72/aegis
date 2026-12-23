import {enter} from './motion.js';
import { mountExplore } from './explore.js';
import { draftStorage, loadProfile, saveProfile, marketAPI } from './storage.js';
import { icon, goalArt } from './home.js';
import { openHome } from './dashboard.js';

const steps = [
  {
    key: 'goal',
    title: 'What brings you here?',
    summary: 'Your goal',
    pose: './aegi-play.webp',
    greeting: 'Hey, I’m Aegi!',
    hint: 'Let’s get you set up.',
    options: [
      { value: 'teammates', label: 'Find teammates', detail: 'Meet players who fit your style.', mascot: 'blue' },
      { value: 'coach', label: 'Get coaching', detail: 'Improve with a coach.', mascot: 'orange' },
      { value: 'pro', label: 'Play with a pro', detail: 'Book a practice session.', mascot: 'yellow' },
      { value: 'teach', label: 'Offer my skills', detail: 'Earn as a coach or pro.', mascot: 'red' },
    ],
  },
  {
    key: 'pace',
    title: 'How do you like to play?',
    summary: 'Play style',
    pose: './aegi-think.webp',
    greeting: 'Find your pace.',
    hint: 'Pick what feels like you.',
    options: [
      { value: 'casual', icon: 'gamepad', label: 'Casual', detail: 'I play to unwind and hang out.' },
      { value: 'focused', icon: 'target', label: 'Focused', detail: 'I want to improve every session.' },
      { value: 'competitive', icon: 'trophy', label: 'Competitive', detail: 'I train to compete and win.' },
    ],
  },
  {
    key: 'time',
    title: 'When do you play?',
    summary: 'Usual play time',
    pose: './aegi-cheer.webp',
    greeting: 'Let’s talk timing.',
    hint: 'Use your local time.',
    options: [
      { value: 'morning', label: 'Morning', detail: '6 am – noon' },
      { value: 'afternoon', label: 'Afternoon', detail: 'Noon – 5 pm' },
      { value: 'evening', label: 'Evening', detail: '5 pm – 10 pm' },
      { value: 'night', label: 'Late night', detail: '10 pm – 6 am' },
      { value: 'flexible', icon: 'clock', label: 'Flexible', detail: 'It changes day to day.' },
    ],
  },
  {
    key: 'handle',
    title: 'Make it yours',
    greeting: 'Almost there!',
    hint: 'Pick a tag and guide.',
  },
];

export const goals = steps[0].options;

const $ = id => document.getElementById(id);
const form = $('setup');
const handle = $('handle');
const choices = $('choices');
const mascots = $('mascots');
const blank = { goal: 'teammates', pace: '', time: '', handle: '', mascot: 'blue' };
const tagPattern = /^[A-Za-z0-9_]{3,20}$/;
const draftKey = 'aegis.onboarding';
const colors = steps[0].options.map(option => option.mascot);

let draft = { ...blank };
let mascotChosen = false;
let saved = null;
let index = 0;
let saving = false;

function isOption(key, value) {
  return steps.some(step => step.key === key && step.options.some(option => option.value === value));
}

function goalMascot(goal) {
  return steps[0].options.find(option => option.value === goal).mascot;
}

// Returns a clean profile, or null when the data can't be trusted.
function readProfile(data) {
  if (!data || typeof data !== 'object') return null;
  const profile = {};
  for (const key of ['goal', 'pace', 'time']) {
    if (!isOption(key, data[key])) return null;
    profile[key] = data[key];
  }
  if (typeof data.handle !== 'string' || !tagPattern.test(data.handle)) return null;
  profile.handle = data.handle;
  profile.mascot = colors.includes(data.mascot) ? data.mascot : goalMascot(profile.goal);
  return profile;
}

// Draft storage is optional. A blocked or full store must not prevent onboarding.
function storeDraft() {
  if (saved) return;
  try {
    draftStorage().setItem(draftKey, JSON.stringify({ index, mascotChosen, draft }));
  } catch {}
}

function clearDraft() {
  try {
    draftStorage().removeItem(draftKey);
  } catch {}
}

function restoreDraft() {
  let data;
  try {
    data = JSON.parse(draftStorage().getItem(draftKey) ?? 'null');
  } catch {
    data = null;
  }
  const stored = data && typeof data.draft === 'object' && data.draft ? data.draft : {};
  draft = { ...blank };
  for (const key of ['goal', 'pace', 'time']) {
    if (isOption(key, stored[key])) draft[key] = stored[key];
  }
  if (typeof stored.handle === 'string') draft.handle = stored.handle.slice(0, 20);
  mascotChosen = data?.mascotChosen === true && colors.includes(stored.mascot);
  draft.mascot = mascotChosen ? stored.mascot : goalMascot(draft.goal);
  // Never resume past a step that still needs an answer.
  const wanted = Number.isInteger(data?.index) ? data.index : 0;
  const open = steps.findIndex(step => step.options && !draft[step.key]);
  const limit = open === -1 ? steps.length - 1 : open;
  return Math.max(0, Math.min(wanted, limit));
}

function mascotImage(color) {
  return color === 'blue' ? './aegi.webp' : './aegi-' + color + '.webp';
}

function setGuide(src, greeting, hint) {
  $('greeting').textContent = greeting;
  $('hint').textContent = hint;
  $('aegi').src = src;
}

function renderChoices(step) {
  choices.replaceChildren();
  for (const option of step.options) {
    const row = $('option').content.cloneNode(true);
    const radio = row.querySelector('input');
    radio.value = option.value;
    radio.checked = draft[step.key] === option.value;
    const art = row.querySelector('.choice-art');
    if (option.icon) art.append(icon(option.icon));
    else {
      const image = document.createElement('img');
      image.className = 'ds-art';
      image.alt = '';
      image.src = step.key === 'goal' ? goalArt(option.value) : './time-' + option.value + '.webp';
      art.append(image);
    }
    row.querySelector('strong').textContent = option.label;
    row.querySelector('.copy span').textContent = option.detail;
    choices.append(row);
  }
}

function renderMascots() {
  mascots.replaceChildren();
  for (const { mascot } of steps[0].options) {
    const card = $('companion').content.cloneNode(true);
    const radio = card.querySelector('input');
    radio.value = mascot;
    radio.checked = draft.mascot === mascot;
    card.querySelector('img').src = mascotImage(mascot);
    card.querySelector('span').textContent = mascot[0].toUpperCase() + mascot.slice(1);
    mascots.append(card);
  }
}

function showStep(number) {
  const way = number < index ? 'back' : 'forward';
  index = number;
  const step = steps[number];
  const finalStep = step.key === 'handle';
  $('complete').hidden = true;
  form.hidden = false;
  $('step').textContent = 'Step ' + (number + 1) + ' of ' + steps.length;
  $('progress').value = number + 1;
  $('progress').hidden = false;
  $('title').textContent = step.title;
  $('error').textContent = '';
  handle.removeAttribute('aria-invalid');
  $('identity').hidden = !finalStep;
  choices.hidden = finalStep;
  if (finalStep) {
    choices.replaceChildren();
    handle.value = draft.handle;
    renderMascots();
  } else {
    renderChoices(step);
  }
  $('submit').disabled = !finalStep && !draft[step.key];
  $('next').textContent = finalStep ? (saved ? 'Save changes' : 'Create profile') : 'Continue';
  $('back').hidden = number === 0 && !saved;
  $('cancel').hidden = !saved || number === 0;
  setGuide(step.pose ?? mascotImage(draft.mascot), step.greeting, step.hint);
  storeDraft();
  enter([$('title'), finalStep ? $('identity') : choices], way);
  $('title').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function showProfile() {
  $('home').hidden = true;
  $('onboarding').hidden = false;
  document.title = 'Aegis · Player profile';
  form.hidden = true;
  $('back').hidden = true;
  $('progress').hidden = true;
  $('step').textContent = 'My profile';
  $('complete').hidden = false;
  $('display').textContent = '@' + saved.handle;
  setGuide(mascotImage(saved.mascot), 'Your profile', 'Update your preferences anytime.');
  const summary = $('summary');
  summary.replaceChildren();
  for (const step of steps.filter(item => item.options)) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = step.summary;
    value.textContent = step.options.find(item => item.value === saved[step.key]).label;
    row.append(term, value);
    summary.append(row);
  }
  $('display').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function training() {
  return openHome(saved, showProfile);
}

document.addEventListener('aegis-account', event => {
  if ($('home').classList.contains('browsing')) return;
  event.detail.reload = openHome(saved, showProfile, async () => {
    const profile = readProfile(await loadProfile());
    if (!profile) {
      location.reload();
      return;
    }
    // The open marketplace also holds this profile.
    return Object.assign(saved, profile);
  });
});

$('return-home').addEventListener('click', training);
document.addEventListener('aegis-back', event => {
  if (!$('onboarding').hidden && !$('complete').hidden) {
    event.preventDefault();
    training();
  }
});

choices.addEventListener('change', event => {
  const step = steps[index];
  const option = step.options?.find(item => item.value === event.target.value);
  if (!option) return;
  draft[step.key] = option.value;
  // Goal suggests a mascot only until the player picks one themselves.
  if (option.mascot && !mascotChosen) draft.mascot = option.mascot;
  $('submit').disabled = false;
  storeDraft();
});

mascots.addEventListener('change', event => {
  if (!colors.includes(event.target.value)) return;
  draft.mascot = event.target.value;
  mascotChosen = true;
  $('aegi').src = mascotImage(draft.mascot);
  storeDraft();
});

handle.addEventListener('input', () => {
  draft.handle = handle.value;
  handle.removeAttribute('aria-invalid');
  $('error').textContent = '';
  storeDraft();
});

$('back').addEventListener('click', () => {
  if (saving) return;
  if (index === 0) cancelEdit();
  else showStep(index - 1);
});
$('cancel').addEventListener('click', () => {
  if (!saving) cancelEdit();
});
$('edit').addEventListener('click', () => {
  draft = { ...saved };
  mascotChosen = true;
  showStep(0);
});

function cancelEdit() {
  draft = { ...saved };
  showProfile();
}

function setSaving(value) {
  saving = value;
  for (const control of form.elements) control.disabled = value;
  $('next').textContent = value ? 'Saving…' : (saved ? 'Save changes' : 'Create profile');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (saving) return;
  if (index < steps.length - 1) {
    if (draft[steps[index].key]) showStep(index + 1);
    return;
  }
  const tag = handle.value.trim();
  if (!tagPattern.test(tag)) {
    $('error').textContent = 'Choose a tag with 3–20 letters, numbers or underscores.';
    handle.setAttribute('aria-invalid', 'true');
    handle.focus();
    handle.scrollIntoView({ block: 'center' });
    return;
  }
  const profile = readProfile({ ...draft, handle: tag });
  if (!profile) {
    // A required answer is missing; send the player back to it.
    showStep(Math.max(0, steps.findIndex(step => step.options && !isOption(step.key, draft[step.key]))));
    return;
  }
  $('error').textContent = '';
  setSaving(true);
  let stored;
  try {
    stored = await saveProfile(profile);
  } catch {
    setSaving(false);
    $('error').textContent = 'Your profile couldn’t be saved. Please try again.';
    $('submit').focus();
    return;
  }
  setSaving(false);
  saved = readProfile(stored) ?? profile;
  draft = { ...saved };
  mascotChosen = true;
  clearDraft();
  await training();
});

async function start() {
  $('retry').hidden = true;
  $('loading').hidden = false;
  const status = $('loading').querySelector('p');
  status.classList.add('ds-skeleton');
  status.textContent = 'Opening Aegis…';
  try {
    saved = readProfile(await loadProfile());
    if (saved) {
      clearDraft();
      await training();
    } else {
      showStep(restoreDraft());
    }
    $('loading').hidden = true;
  } catch {
    status.classList.remove('ds-skeleton');
    status.textContent = 'Your profile couldn’t be loaded.';
    $('retry').hidden = false;
  }
}

// Exploring and booking do not require a local training profile.
function browse() {
  const state = {game: ''};
  const home = $('home'), market = $('market'), explore = $('explore');
  let leave, destination, scroll = 0;
  home.classList.add('browsing');
  market.setAttribute('aria-label', 'Marketplace');
  $('market-nav').hidden = false;

  function showExplore() {
    leave?.();
    home.hidden = true;
    explore.hidden = false;
    document.title = 'Aegis · Explore';
    leave = mountExplore(explore, {api: marketAPI, go, state});
    window.scrollTo(0, scroll);
  }
  function back() {
    if (history.state?.market && destination) history.back();
    else showExplore();
  }
  function go(action, {coach, post} = {}) {
    scroll = window.scrollY;
    const recruit = ['teammates', 'create', 'apply'].includes(action);
    destination = {
      start: recruit ? 'teammates' : action,
      initialGame: post?.slug || state.game,
      initialKind: action === 'monthly' ? 'monthly_plan' : coach && action === 'coaches' ? 'session' : '',
      initialCoach: coach,
      teams: {
        initialTab: 'posts',
        createPost: action === 'create', applyTo: post,
      },
    };
    // An alert can arrive with the marketplace open. One entry keeps Back going to Explore.
    history[history.state?.market ? 'replaceState' : 'pushState']({market: true}, '',
      action === 'signin' ? '#signin' : '#marketplace');
    showMarket(destination);
  }
  async function showMarket(options) {
    leave?.();
    explore.hidden = true;
    home.hidden = market.hidden = false;
    const panel = document.createElement('div');
    panel.textContent = 'Opening marketplace…';
    market.replaceChildren(panel);
    leave = () => panel.remove();
    document.title = 'Aegis · Marketplace';
    window.scrollTo(0, 0);
    try {
      const {mountMarket} = await import('./market.js');
      if (!panel.isConnected) return;
      leave = mountMarket(panel, blank, {...options, onExplore: back});
    } catch {
      panel.textContent = 'Could not open the marketplace. Return to Explore and try again.';
    }
  }
  $('back-explore').onclick = back;
  window.addEventListener('popstate', event => {
    if (event.state?.market && destination) showMarket(destination);
    // Let a nested editor handle Back before unmounting its marketplace view.
    else if (market.dispatchEvent(new Event('market-back', {cancelable: true}))) showExplore();
  });
  document.addEventListener('aegis-back', event => {
    if (home.hidden || event.defaultPrevented) return;
    event.preventDefault();
    back();
  });
  document.addEventListener('aegis-google', () => showMarket({start: 'google'}));
  document.addEventListener('aegis-open', event => go(event.detail));
  let start;
  try {
    start = sessionStorage.getItem('aegis.google.ticket') ? 'google' : sessionStorage.getItem('aegis.open');
    sessionStorage.removeItem('aegis.open');
  } catch { /* Guest browsing also works without session storage. */ }
  if (location.hash === '#signin') start ||= 'signin';
  if (['#marketplace', '#signin'].includes(location.hash)) {
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (start) go(start);
  else showExplore();
}

$('retry').addEventListener('click', start);
if (new URLSearchParams(location.search).has('training')) {
  $('onboarding').hidden = false;
  document.title = 'Aegis · Player profile';
  start();
} else browse();
