// Player-facing coach directory and session request flow.
// Only reviewed listings come from api('browse'). Every listing field is shown with textContent.
// Prices are whole INR per 60-minute session (0 = not offered); slots are future UTC epoch seconds.

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const when = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const KINDS = { solo: 'Solo', team: 'Team' };

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function action(label, handler, cls) {
  const el = node('button', label, cls);
  el.type = 'button';
  el.addEventListener('click', handler);
  return el;
}
function price(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}
function openSlots(coach) {
  const now = Date.now() / 1000;
  return (Array.isArray(coach.slots) ? coach.slots : []).filter(s => Number.isInteger(s) && s > now);
}
function initials(tag) {
  const letters = Array.from(String(tag || '').replace(/[^\p{L}\p{N}]/gu, ''));
  return letters.slice(0, 2).join('').toUpperCase() || '?';
}
function offered(coach) {
  return Object.keys(KINDS).filter(kind => price(coach[kind]));
}
function sorted(values) {
  return [...new Set(values.filter(v => typeof v === 'string' && v.trim()))].sort((a, b) => a.localeCompare(b));
}

export function mountDirectory(root, { api, user, openAccount, openApplication, openRequests }) {
  const filters = { game: '', kind: '', language: '', budget: '' };
  const requested = new Set();
  let coaches = [];
  let load = 0;
  let lastCard = '';

  root.classList.add('directory');

  function topBar() {
    const bar = node('div', null, 'dir-top');
    const title = node('h2', 'Find a coach');
    const actions = node('div', null, 'dir-actions');
    actions.append(
      action('My sessions', () => openRequests(), 'dir-ghost'),
      action('Become a coach', () => openApplication(), 'dir-soft'),
    );
    bar.append(title, actions);
    return bar;
  }

  async function refresh() {
    const token = ++load;
    const status = node('p', 'Loading coaches…', 'dir-status');
    status.setAttribute('role', 'status');
    root.replaceChildren(topBar(), status);
    try {
      const result = await api('browse');
      if (token !== load) return;
      coaches = Array.isArray(result?.coaches) ? result.coaches : [];
      showList();
    } catch (err) {
      if (token !== load) return;
      const box = node('div', null, 'dir-empty');
      const msg = node('p', err?.message || 'Could not load coaches.', 'dir-error');
      msg.setAttribute('role', 'alert');
      box.append(msg, action('Try again', refresh, 'primary dir-cta'));
      root.replaceChildren(topBar(), box);
    }
  }

  function cheapest(coach) {
    const prices = offered(coach).map(kind => price(coach[kind]));
    return prices.length ? Math.min(...prices) : 0;
  }

  function matches(coach) {
    if (filters.game && coach.game !== filters.game) return false;
    if (filters.language && coach.language !== filters.language) return false;
    if (filters.kind && !price(coach[filters.kind])) return false;
    const budget = Number(filters.budget);
    if (filters.budget !== '' && budget >= 0) {
      const cost = filters.kind ? price(coach[filters.kind]) : cheapest(coach);
      if (!cost || cost > budget) return false;
    }
    return true;
  }

  function select(label, key, options) {
    const wrap = node('label', label, 'dir-field');
    const input = document.createElement('select');
    input.append(new Option(`Any ${label.toLowerCase()}`, ''));
    for (const [value, text] of options) input.append(new Option(text, value));
    input.value = filters[key];
    input.addEventListener('change', () => { filters[key] = input.value; renderResults(); });
    wrap.append(input);
    return wrap;
  }

  let results;
  let count;

  function showList() {
    root.replaceChildren(topBar());
    if (!coaches.length) {
      const box = node('div', null, 'dir-empty');
      box.append(
        node('h3', 'No coaches listed yet'),
        node('p', 'Reviewed coaches appear here once their listing is approved. Share your skills and be one of the first.'),
        action('Become a coach', () => openApplication(), 'primary dir-cta'),
      );
      root.append(box);
      return;
    }
    const form = node('form', null, 'dir-filters');
    form.setAttribute('aria-label', 'Filter coaches');
    form.addEventListener('submit', e => e.preventDefault());
    const budget = node('label', 'Max budget (₹)', 'dir-field');
    const budgetInput = document.createElement('input');
    Object.assign(budgetInput, { type: 'number', min: '0', step: '100', inputMode: 'numeric', placeholder: 'Any', value: filters.budget });
    budgetInput.addEventListener('input', () => { filters.budget = budgetInput.value.trim(); renderResults(); });
    budget.append(budgetInput);
    form.append(
      select('Game', 'game', sorted(coaches.map(c => c.game)).map(g => [g, g])),
      select('Session', 'kind', Object.entries(KINDS)),
      select('Language', 'language', sorted(coaches.map(c => c.language)).map(l => [l, l])),
      budget,
    );
    count = node('p', '', 'dir-count');
    count.setAttribute('aria-live', 'polite');
    results = node('ul', null, 'dir-grid');
    root.append(form, count, results);
    renderResults();
  }

  function renderResults() {
    const list = coaches.filter(matches);
    count.textContent = `${list.length} ${list.length === 1 ? 'coach' : 'coaches'} available`;
    if (!list.length) {
      const empty = node('li', null, 'dir-empty');
      empty.append(
        node('p', 'No coaches match these filters.'),
        action('Clear filters', () => { Object.keys(filters).forEach(k => { filters[k] = ''; }); showList(); }, 'dir-ghost'),
      );
      results.replaceChildren(empty);
      return;
    }
    results.replaceChildren(...list.map(card));
    if (lastCard) {
      results.querySelector(`[data-coach="${CSS.escape(lastCard)}"]`)?.focus();
      lastCard = '';
    }
  }

  function card(coach) {
    const item = node('li');
    const button = action('', () => showDetail(coach), 'dir-card');
    button.dataset.coach = String(coach.id);
    const head = node('span', null, 'dir-head');
    const avatar = node('span', initials(coach.tag), 'dir-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    const who = node('span', null, 'dir-who');
    const name=node('strong',coach.tag);
    if(coach.verified) name.append(node('span','✓ Aegis Verified','verified'));
    who.append(name, node('small', [coach.game, coach.language].filter(Boolean).join(' · ')));
    head.append(avatar, who);
    button.append(head);
    if (coach.achievement) button.append(node('span', coach.achievement, 'dir-badge'));
    if (coach.specialty) button.append(node('span', coach.specialty, 'dir-spec'));
    const fees = node('span', null, 'dir-fees');
    for (const kind of offered(coach)) fees.append(node('span', `${KINDS[kind]} ${rupees.format(price(coach[kind]))}`));
    const next = openSlots(coach)[0];
    button.append(fees, node('span', next ? `Next: ${when.format(next * 1000)}` : 'No open times', 'dir-next'));
    item.append(button);
    return item;
  }

  function radios(legend, name, options, current, onPick) {
    const set = node('fieldset', null, 'dir-choices');
    set.append(node('legend', legend));
    for (const [value, text] of options) {
      const label = node('label', null, 'dir-choice');
      const input = Object.assign(document.createElement('input'), { type: 'radio', name, value: String(value) });
      input.checked = String(value) === String(current);
      input.addEventListener('change', () => onPick(value));
      label.append(input, node('span', text));
      set.append(label);
    }
    return set;
  }

  function showDetail(coach) {
    const kinds = offered(coach);
    let kind = kinds.length === 1 ? kinds[0] : (kinds.includes(filters.kind) ? filters.kind : '');
    let slot = null;
    let busy = false;

    const back = action('← All coaches', () => { lastCard = String(coach.id); showList(); }, 'dir-back');
    const view = node('article', null, 'dir-detail');
    const head = node('div', null, 'dir-head');
    const avatar = node('span', initials(coach.tag), 'dir-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    const title = node('h2', coach.tag);
    if(coach.verified) title.append(node('span','✓ Aegis Verified','verified'));
    title.tabIndex = -1;
    const who = node('div', null, 'dir-who');
    who.append(title, node('small', [coach.game, coach.language].filter(Boolean).join(' · ')));
    head.append(avatar, who);
    view.append(head);
    if (coach.achievement) view.append(node('span', coach.achievement, 'dir-badge'));
    if (coach.specialty) view.append(node('h3', coach.specialty, 'dir-spec'));
    if (coach.bio) view.append(node('p', coach.bio, 'dir-bio'));

    const form = node('form', null, 'dir-request');
    form.noValidate = true;
    const total = node('p', '', 'dir-total');
    total.setAttribute('aria-live', 'polite');
    const message = node('div', null, 'dir-message');
    message.setAttribute('role', 'alert');
    const submit = node('button', 'Send request', 'primary');
    submit.type = 'submit';

    const update = () => {
      total.textContent = kind ? `${KINDS[kind]} session · 60 min · ${rupees.format(price(coach[kind]))}` : 'Choose a session type to see the price.';
      submit.disabled = busy || !kind || slot == null || requested.has(`${coach.id}:${slot}`);
      if (slot != null && requested.has(`${coach.id}:${slot}`)) message.replaceChildren(node('p', 'You already requested this time.'));
    };

    const slots = openSlots(coach);
    if (kinds.length) {
      form.append(radios('Session type', 'dir-kind', kinds.map(k => [k, `${KINDS[k]} · ${rupees.format(price(coach[k]))}`]), kind,
        value => { kind = value; message.replaceChildren(); update(); }));
    }
    if (slots.length) {
      form.append(radios('Pick a time (your local time)', 'dir-slot', slots.map(s => [s, when.format(s * 1000)]), '',
        value => { slot = Number(value); message.replaceChildren(); update(); }));
    } else {
      form.append(node('p', 'This coach has no open times right now. Check back later.'));
    }
    form.append(
      total,
      node('p', 'Sending a request is free and non-binding. No payment is taken here — the coach reviews your request and you can follow it in My sessions.', 'dir-note'),
      message,
      submit,
    );

    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (busy) return;
      message.replaceChildren();
      if (!user) {
        message.append(node('p', 'Sign in to send a session request.'), action('Sign in', () => openAccount(), 'dir-soft'));
        return;
      }
      const now = Date.now() / 1000;
      if (!kind || !price(coach[kind]) || !coach.slots?.includes(slot) || slot <= now) {
        message.append(node('p', 'Choose a session type and an upcoming time.', 'dir-error'));
        return;
      }
      busy = true;
      submit.textContent = 'Sending…';
      update();
      try {
        await api('request', { coachId: coach.id, kind, slot });
        requested.add(`${coach.id}:${slot}`);
        const done = node('div', null, 'dir-done');
        done.setAttribute('role', 'status');
        done.append(
          node('h3', 'Request sent'),
          node('p', `${KINDS[kind]} session with ${coach.tag} on ${when.format(slot * 1000)} is pending the coach's review.`),
          action('View my sessions', () => openRequests(), 'primary dir-cta'),
        );
        form.replaceWith(done);
        done.querySelector('h3').tabIndex = -1;
        done.querySelector('h3').focus();
      } catch (err) {
        message.append(node('p', err?.message || 'Could not send the request. Please try again.', 'dir-error'));
      } finally {
        busy = false;
        submit.textContent = 'Send request';
        update();
      }
    });

    if (kinds.length) view.append(form);
    else view.append(node('p', 'This coach is not taking sessions right now.', 'dir-note'));
    update();
    root.replaceChildren(topBar(), back, view);
    title.focus();
  }

  refresh();
}
