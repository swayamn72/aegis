import { reportMenu } from './session-chat.js';

import {kinds,formats,focuses,summary,money,fee} from './offers.js';
const when = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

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
function openSlots(coach) {
  const now = Date.now() / 1000;
  return (Array.isArray(coach.slots) ? coach.slots : []).filter(s => Number.isInteger(s) && s > now);
}
function avatar(pro) {
  return Object.assign(node('img',null,'dir-avatar'),{src:pro?'./aegi-play.webp':'./aegi-cheer.webp',alt:''});
}
function seller(tag,coach) {
  const name=node(tag,coach.tag);
  if (coach.pro) name.append(node('span','Pro','dir-badge'));
  if (coach.verified) name.append(node('span','✓ Verified','verified'));
  return name;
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
  let pro=root.closest?.('[data-directory]')?.dataset.directory==='pro';
  let filters = {};
  let rates;
  let load = 0;
  let cursor = null;
  let loading = false;

  root.classList.add('directory');

  function topBar() {
    const bar = node('div', null, 'dir-top');
    const title = node('h2',pro?'Play with a pro':'Get coaching');
    const sky=node('div',null,'offer-sky');
    sky.append(avatar(pro),title);
    const actions = node('div', null, 'dir-actions');
    actions.append(
      action('My sessions', () => openRequests(), 'dir-ghost'),
      action('Seller tools', () => openApplication(), 'dir-soft'),
    );
    actions.append(action(pro?'Get coaching':'Play with a pro',()=>{
      pro=!pro;
      const host=root.closest?.('[data-directory]');
      if (host) host.dataset.directory=pro?'pro':'coach';
      setKinds();
      form.reset();
      showList();
      search();
    },'dir-ghost'));
    bar.append(sky,actions);
    return bar;
  }

  // Suggestions come from loaded pages, but any exact value can be entered.
  function exact(key) {
    const list = node('datalist');
    list.id = 'dir-' + key;
    const input = Object.assign(node('input'), { type: 'text', maxLength: 40, placeholder: 'Any' });
    input.setAttribute('list', list.id);
    const seen = new Set();
    function suggest(value,label=value) {
      if (seen.size >= 200 || seen.has(value)) return;
      seen.add(value);
      list.append(new Option(label, value));
    }
    return { input, list, suggest };
  }

  const game = exact('game');
  const language = exact('language');
  const kind = node('select');
  function setKinds() {
    kind.replaceChildren();
    if (!pro) kind.append(new Option('All coaching',''));
    for (const [value,label] of Object.entries(kinds)) {
      if (pro===(value==='match_pack')) kind.append(new Option(label,value));
    }
  }
  setKinds();
  let gamesLoaded=false;
  game.input.addEventListener('focus',async()=>{
    if (gamesLoaded) return;
    try {
      const {games}=await api('games');
      games.forEach(g=>game.suggest(g.slug,g.name));
      gamesLoaded=true;
    } catch {}
  });
  function select(values) {
    const input=node('select');
    for (const [key,label] of Object.entries(values)) input.append(new Option(label,key));
    return input;
  }
  const any=list=>select({'':'Any',...Object.fromEntries(list.map(x=>[x,x.replaceAll('_',' ')]))});
  const format=any(formats), focus=any(focuses);
  const sort=select({'':'Newest',rating:'Top rated',price:'Lowest price'});
  const min=Object.assign(node('input'),{type:'number',min:'0',max:'100000',placeholder:'Any'});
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
    field('Game', game.input), field('Offer', kind),
    field('Language (exact)', language.input), field('Max budget (₹)', budget),
    field('Format',format),field('Focus',focus),field('Min price (₹)',min),field('Sort by',sort),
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
    if (pro || kind.value) filters.kind=pro?'match_pack':kind.value;
    if (format.value) filters.format=format.value;
    if (focus.value) filters.focus=focus.value;
    if (sort.value) filters.sort=sort.value;
    if (min.value) filters.min=Number(min.value);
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
    count.textContent = 'Finding offers…';
    try {
      const { coaches, next, fees } = await api('browse', cursor ? { ...filters, cursor } : filters);
      if (token !== load) return;
      rates=fees;
      const cards = coaches.map(card);
      for (const coach of coaches) {
        game.suggest(coach.offer_game||coach.game);
        language.suggest(coach.language);
      }
      results.append(...cards);
      const total = results.childElementCount;
      count.textContent = `${total} ${total === 1 ? 'seller' : 'sellers'} shown`;
      if (document.activeElement === more) {
        const target = cards[0]?.firstElementChild || results.lastElementChild?.firstElementChild || game.input;
        target.focus();
      }
      cursor = next;
      more.textContent = 'Load more';
      if (!total) {
        const empty = node('li', null, 'dir-empty');
        if (Object.keys(filters).length) {
          empty.append(node('p', 'No sellers match these filters.'));
        } else {
          empty.append(node('h3', 'No coaches listed yet'),
            node('p', 'Share your skills with a coaching offer.'),
            action('Seller tools', () => openApplication(), 'primary dir-cta'));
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
    const who=node('span',null,'dir-who');
    const name=seller('strong',coach);
    who.append(name, node('small', [coach.offer_game||coach.game, coach.language].filter(Boolean).join(' · ')), ratingSummary(coach));
    head.append(avatar(coach.pro), who);
    button.append(head);
    if (coach.achievement) button.append(node('span', coach.achievement, 'dir-badge'));
    if (coach.specialty) button.append(node('span', coach.specialty, 'dir-spec'));
    const fees = node('span', null, 'dir-fees');
    if (coach.price) fees.append(node('span','From '+money(coach.price)+' + '+money(fee(coach.price,rates.player))+' service fee'));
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

  function showDetail(coach,button) {
    const back=action('← All sellers',()=>{showList();button.focus();},'dir-back');
    const view=node('article',null,'dir-detail');
    const title=seller('h2',coach);
    title.tabIndex=-1;
    const head=node('div',null,'dir-head');
    head.append(avatar(coach.pro),title);
    view.append(head,node('small',coach.game+' · '+coach.language),node('strong',coach.specialty),
      node('span',coach.achievement,'dir-badge'),node('p',coach.bio,'dir-bio'));
    if (user && user.username!==coach.tag) view.append(reportMenu(api,coach.tag,{targetId:coach.id}).menu);
    const offers=node('div','Loading offers…','offer-list');
    const reviews=node('section',null,'dir-reviews');
    view.append(offers,reviews);
    root.replaceChildren(topBar(),back,view);
    title.focus();
    api('detail',{coachId:coach.id}).then(detail=>{
      offers.replaceChildren();
      for (const f of detail.offers) {
        const card=node('article',null,'offer-card');
        const tags=node('div',null,'dir-fees');
        for (const tag of f.focus) tags.append(node('span',tag.replaceAll('_',' ')));
        const amount=fee(f.price,detail.fees.player);
        card.append(node('small',kinds[f.kind]),node('h3',f.title),node('p',summary(f)),tags,
          node('p',f.description),node('strong',money(f.price)+' + '+money(amount)+' service fee'));
        if (user?.username!==coach.tag) card.append(action('Book',()=>book(coach,f,detail.fees,card),'primary'));
        offers.append(card);
      }
      if (!offers.childElementCount) offers.textContent='No active offers.';
      reviews.append(node('h3','Player reviews'),ratingSummary(detail));
      for (const r of detail.reviews) reviews.append(node('strong',r.tag+' · '+r.rating+' ★'),node('p',r.text));
    }).catch(e=>{offers.textContent=e.message;});
  }

  function book(coach,f,fees,card) {
    const form=node('form',null,'dir-request');
    const amount=fee(f.price,fees.player);
    let slot=null,busy=false;
    const review=f.kind==='gameplay_review';
    const submit=node('button','Request booking','primary');
    submit.type='submit';
    submit.disabled=!review;
    form.append(node('h2',f.title),node('strong',coach.tag+' · '+kinds[f.kind]),node('p',summary(f)));
    if (review) form.append(node('p','Send your recording link after acceptance.'));
    else {
      const slots=openSlots(coach).filter(s=>!requested.has(coach.id+':'+s) && s<Date.now()/1000+f.valid_days*86400);
      if (slots.length) form.append(radios('First hour · local time','dir-slot',slots.map(s=>[s,when.format(s*1000)]),'',
        value=>{slot=value;submit.disabled=busy;}));
      else form.append(node('p','No open times in this period. Check back later.'));
    }
    if (f.kind==='match_pack') form.append(node('p','Play on your own accounts. Account sharing and boosting are not allowed.'));
    const message=node('div',null,'dir-message');
    message.setAttribute('role','alert');
    form.append(node('span','Offer price · '+money(f.price)),
      node('span','Aegis service fee ('+fees.player+'%) · '+money(amount)),
      node('strong','You pay '+money(f.price+amount),'dir-total'),node('small','No payment is taken yet.'),
      message,submit,action('Back to offers',()=>{form.remove();card.querySelector('button').focus();},'dir-ghost'));
    root.querySelector('.dir-request')?.remove();
    card.after(form);
    form.tabIndex=-1;
    form.focus();
    form.scrollIntoView({block:'nearest'});
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      if (!user) return message.replaceChildren(action('Sign in to book',()=>openAccount(),'dir-soft'));
      busy=submit.disabled=true;
      for (const input of form.querySelectorAll('input')) input.disabled=true;
      try {
        await api('request',{coachId:coach.id,offerId:f.id,revision:f.revision,slot});
        if (slot) requested.add(coach.id+':'+slot);
        const done=node('div',null,'dir-done');
        done.append(node('h3','Request sent'),action('View my sessions',()=>openRequests(),'primary'));
        form.replaceWith(done);
        done.querySelector('button').focus();
      } catch(e) {
        message.textContent=e.message;
        busy=submit.disabled=false;
        for (const input of form.querySelectorAll('input')) input.disabled=false;
      }
    };
  }
  showList();
  search();
  return ()=>{++load;};
}
