// Player-facing coach directory and session request flow.
// Only reviewed listings come from api('browse'). Every listing field is shown with textContent.
// Prices are whole INR per 60-minute session (0 = not offered); slots are future UTC epoch seconds.

import { reportMenu } from './session-chat.js';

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
function ratingSummary({ rating, reviewCount }) {
  if (!reviewCount) return node('small', 'No reviews yet');
  const summary = node('span', `★ ${rating} (${reviewCount})`, 'dir-rating');
  summary.setAttribute('role', 'img');
  summary.setAttribute('aria-label', `${rating} out of 5 stars from ${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}`);
  return summary;
}
function field(label, input) {
  const wrap = node('label', label, 'dir-field');
  wrap.append(input);
  return wrap;
}

export function mountDirectory(root, { api, user, openAccount, openApplication, openRequests }) {
  const requested = new Set();
  let filters = {};
  let load = 0;
  let cursor = null;
  let loading = false;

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

  // Suggestions come from loaded pages, but any exact value can be entered.
  function exact(key) {
    const list = node('datalist');
    list.id = 'dir-' + key;
    const input = Object.assign(node('input'), { type: 'text', maxLength: 40, placeholder: 'Any' });
    input.setAttribute('list', list.id);
    const seen = new Set();
    function suggest(value) {
      if (seen.size >= 50 || seen.has(value)) return;
      seen.add(value);
      list.append(new Option(value, value));
    }
    return { input, list, suggest };
  }

  const game = exact('game');
  const language = exact('language');
  const kind = node('select');
  kind.append(new Option('Any session', ''));
  for (const [value, label] of Object.entries(KINDS)) kind.append(new Option(label, value));
  const budget = Object.assign(node('input'), {
    type: 'number', min: '0', max: '100000', step: '1', inputMode: 'numeric', placeholder: 'Any',
  });
  const form = node('form', null, 'dir-filters');
  form.setAttribute('aria-label', 'Filter coaches');
  const apply = node('button', 'Apply filters', 'dir-soft');
  apply.type = 'submit';
  const actions = node('div', null, 'dir-actions');
  actions.append(apply, action('Clear filters', () => {
    form.reset();
    search();
    game.input.focus();
  }, 'dir-ghost'));
  form.append(
    field('Game (exact)', game.input), field('Session', kind),
    field('Language (exact)', language.input), field('Max budget (₹)', budget),
    game.list, language.list, actions,
  );
  form.addEventListener('submit', e => { e.preventDefault(); search(); });

  const count = node('p', '', 'dir-count');
  count.setAttribute('role', 'status');
  const results = node('ul', null, 'dir-grid');
  const pager = node('div', null, 'dir-pager');
  const more = action('Load more', () => { if (!loading) loadPage(); }, 'dir-ghost');

  function showList() {
    root.replaceChildren(topBar(), form, count, results, pager);
  }

  function search() {
    filters = {};
    if (game.input.value.trim()) filters.game = game.input.value.trim();
    if (language.input.value.trim()) filters.language = language.input.value.trim();
    if (kind.value) filters.kind = kind.value;
    if (budget.value !== '') filters.budget = Number(budget.value);
    results.replaceChildren();
    pager.replaceChildren();
    cursor = null;
    loadPage();
  }

  async function loadPage() {
    const token = ++load;
    loading = true;
    more.setAttribute('aria-disabled', 'true');
    count.textContent = 'Loading coaches…';
    try {
      const { coaches, next } = await api('browse', cursor ? { ...filters, cursor } : filters);
      if (token !== load) return;
      const cards = coaches.map(card);
      for (const coach of coaches) {
        game.suggest(coach.game);
        language.suggest(coach.language);
      }
      results.append(...cards);
      const total = results.childElementCount;
      count.textContent = `${total} ${total === 1 ? 'coach' : 'coaches'} shown`;
      if (document.activeElement === more) {
        const target = cards[0]?.firstElementChild || results.lastElementChild?.firstElementChild || game.input;
        target.focus();
      }
      cursor = next;
      more.textContent = 'Load more';
      if (!total) {
        const empty = node('li', null, 'dir-empty');
        if (Object.keys(filters).length) {
          empty.append(node('p', 'No coaches match these filters.'));
        } else {
          empty.append(node('h3', 'No coaches listed yet'),
            node('p', 'Reviewed coaches appear here once their listing is approved. Share your skills and be one of the first.'),
            action('Become a coach', () => openApplication(), 'primary dir-cta'));
        }
        results.append(empty);
      }
      pager.replaceChildren(...(cursor ? [more] : []));
    } catch (err) {
      if (token !== load) return;
      count.textContent = err?.message || 'Could not load coaches.';
      more.textContent = 'Try again';
      if (!pager.childElementCount) pager.append(more);
    } finally {
      if (token === load) {
        loading = false;
        more.removeAttribute('aria-disabled');
      }
    }
  }

  function card(coach) {
    const item = node('li');
    const button = action('', () => showDetail(coach, button), 'dir-card');
    button.dataset.coach = String(coach.id);
    const head = node('span', null, 'dir-head');
    const avatar = node('span', initials(coach.tag), 'dir-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    const who = node('span', null, 'dir-who');
    const name=node('strong',coach.tag);
    if(coach.verified) name.append(node('span','✓ Aegis Verified','verified'));
    who.append(name, node('small', [coach.game, coach.language].filter(Boolean).join(' · ')), ratingSummary(coach));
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

  function reviewSection(coach) {
    const section = node('section', null, 'dir-reviews');
    const heading = node('h3', 'Player reviews');
    const status = node('div');
    status.setAttribute('role', 'status');
    section.append(heading, status);
    async function loadReviews() {
      status.replaceChildren(node('p', 'Loading reviews…'));
      try {
        const detail = await api('detail', { coachId: coach.id });
        status.replaceChildren(ratingSummary(detail));
        if (!detail.reviews.length) return;
        const list = node('ul');
        for (const { tag, rating, text } of detail.reviews) {
          const item = node('li');
          item.append(node('strong', tag), node('span', `${rating} / 5 ★`, 'dir-rating'));
          if (text) item.append(node('p', text));
          list.append(item);
        }
        section.append(list);
      } catch (error) {
        status.replaceChildren(node('p', error?.message || 'Could not load reviews.', 'dir-error'),
          action('Try again', loadReviews, 'dir-ghost'));
      }
    }
    if (coach.reviewCount) loadReviews();
    else status.append(ratingSummary(coach));
    return section;
  }

  function showDetail(coach, button) {
    const kinds = offered(coach);
    let kind = kinds.length === 1 ? kinds[0] : (kinds.includes(filters.kind) ? filters.kind : '');
    let slot = null;
    let busy = false;

    const back = action('← All coaches', () => { showList(); button.focus(); }, 'dir-back');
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
    if (user && user.username.toLowerCase() !== coach.tag.toLowerCase()) {
      view.append(reportMenu(api, coach.tag, { targetId: coach.id }).menu);
    }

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
    view.append(reviewSection(coach));
    update();
    root.replaceChildren(topBar(), back, view);
    title.focus();
  }

  showList();
  loadPage();
  return () => { ++load; };
}
