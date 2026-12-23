// My bookings screen. The host owns loading, sorting, focus and every server action.
import {money,icon,label,gameName,timezone} from './offers.js';

const TABS=[['upcoming','Upcoming'],['pending','Pending'],['completed','Completed'],['cancelled','Cancelled']];
const EMPTY={
  upcoming:'No upcoming bookings.',pending:'No pending requests.',
  completed:'No completed bookings.',cancelled:'No cancelled bookings.',
};
const STATUSES=['pending','accepted','completed','cancelled','declined','expired'];

const dateFormat=new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
const clockFormat=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const zones=[undefined,'en-IN'].map(locale=>new Intl.DateTimeFormat(locale,{timeZoneName:'short'}));
// Most locales write India's timezone as an offset. Prefer its usual name, IST.
export function zoneName(date) {
  const names=zones.map(format=>format.formatToParts(date).find(part=>part.type==='timeZoneName')?.value);
  return names.find(name=>name && !/\d/.test(name)) || timezone(date).replace('GMT','UTC');
}

function el(tag,cls,...children) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  node.append(...children.filter(child=>child!=null && child!=='' && child!==false));
  return node;
}
function button(cls,click,...children) {
  const node=el('button',cls,...children);
  node.type='button';
  node.addEventListener('click',()=>click());
  return node;
}
function image(src,alt) {
  return Object.assign(el('img'),{src,alt});
}
// Icons the shared sprite doesn't have.
function draw(d) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const path=document.createElementNS(ns,'path');
  path.setAttribute('d',d);
  svg.setAttribute('class','ds-icon');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.append(path);
  return svg;
}
const plural=(count,one,many=one+'s')=>count+' '+(count===1?one:many);
const seconds=()=>Math.floor(Date.now()/1000);

export function bookingTab(request) {
  return {accepted:'upcoming',pending:'pending',completed:'completed'}[request.status] || 'cancelled';
}

// Both sides confirm each scheduled unit. Only the completed order gets a review screen.
export function isBookingComplete(r) {
  return r.status==='completed' && Boolean(r.offer_kind) && r.offer_kind!=='gameplay_review'
    && r.units_total>0 && r.units_done===r.units_total;
}

export function bookingNoun(r) {
  if (r.offer_kind==='match_pack') return r.units_total>1?'Pack':'Match';
  if (r.offer_kind==='weekly_plan' || r.offer_kind==='monthly_plan') return 'Plan';
  return r.units_total>1?'Pack':'Session';
}

function gameLine(r,games,{showCount=true}={}) {
  const units=r.units_total || 1, format=label(r.kind);
  const game=r.game?.toLowerCase()==='other'?'Other game':gameName(r.game,games);
  const length='60 min'+(units>1?' each':'');
  const valid=units>1 && r.status==='pending' && r.valid_days && 'valid for '+plural(r.valid_days,'day');
  const plan={weekly_plan:'Weekly plan',monthly_plan:'Monthly plan'}[r.offer_kind];
  let type, parts;
  if (r.offer_kind==='match_pack') {
    type=format+(units>1?' match pack':' match');
    parts=[showCount && units>1 && units+' matches',length];
  } else if (r.offer_kind==='gameplay_review') {
    type='Gameplay review';
    parts=[units>1 && units+' reviews',r.turnaround_days && 'feedback in '+plural(r.turnaround_days,'day')];
  } else if (plan) {
    type=plan;
    parts=[format,showCount && plural(units,'session'),length];
  } else {
    type=(format+' session').trim();
    parts=[showCount && units>1 && units+' sessions',length];
  }
  // Keep the coach's own offer name unless it only repeats the type.
  const custom=r.title && r.title.trim().toLowerCase()!==type.toLowerCase() && r.title;
  return [game,type,...parts,valid,custom].filter(Boolean).join(' · ');
}

// A free, scheduled unit can be replaced by agreement after its hour ends.
export function canReplaceTime(r,now) {
  return r.status==='accepted' && r.offer_kind && r.offer_kind!=='gameplay_review' &&
    r.slot!=null && r.slot<=now-3600 && r.expires>now &&
    !r.paid && !r.paid_request && !r.reserved && !r.paymentReview;
}

function acceptedText(r,now) {
  if (r.offer_kind==='gameplay_review') {
    if (!r.recording) return 'Accepted. Send your recording link.';
    if (r.feedback) return 'Your feedback is ready.';
    return r.due<now?'Feedback is overdue.':'Waiting for feedback from '+r.coach+'.';
  }
  if (r.slot==null || r.proposal>now) {
    if (!(r.proposal>now)) return 'Accepted. Choose a time.';
    return r.proposed_by_seller?r.coach+' proposed a time.':'Waiting for '+r.coach+' to accept your time.';
  }
  if (r.slot>now) return 'Confirmed.';
  // Requests made before offers existed have nothing to confirm afterwards.
  if (!r.offer_kind) return 'Start time passed.';
  if (!r.player_done && canReplaceTime(r,now)) return 'Confirm if you played or propose a new time.';
  return r.player_done?'Waiting for '+r.coach+' to confirm it’s done.':'Start time passed. Confirm when you’re done.';
}

function statusText(r,now) {
  switch (r.status) {
    case 'pending': return missed(r,now)?'Start time passed before '+r.coach+' accepted.':'Waiting for '+r.coach+' to accept.';
    case 'accepted': return acceptedText(r,now);
    case 'completed': return 'Completed.';
    case 'declined': return r.coach+' declined this request.';
    // An expiry date is only set once the coach accepts.
    case 'expired': return r.expires?'This booking expired.':'Expired before '+r.coach+' accepted.';
    case 'cancelled': return r.expires?'Booking cancelled.':'Request cancelled.';
    default: return label(String(r.status ?? ''));
  }
}
// A pending request can't be accepted after its start time.
const missed=(r,now)=>r.status==='pending' && r.slot!=null && r.slot<=now;

function when(r) {
  if (r.slot!=null) {
    const date=new Date(r.slot*1000);
    // Packs and plans only have their first start time so far.
    const prefix=r.status==='pending' && r.units_total>1?'Starts ':'';
    const time=el('time','mb-time',
      el('span',null,icon('calendar'),el('span',null,prefix+dateFormat.format(date))),
      el('span',null,icon('clock'),el('span',null,clockFormat.format(date).toUpperCase()+' '+zoneName(date))));
    time.dateTime=date.toISOString();
    return time;
  }
  const text=r.offer_kind==='gameplay_review'?'No time slot needed.':
    r.status==='pending'?'Arrange times if '+r.coach+' accepts.':
    r.status==='accepted'?'No time set yet.':'No time was set.';
  return el('p','mb-unscheduled',text);
}

function panel(r,now,total,details) {
  // Released and reserved payments aren't collected, but the free beta line would be wrong for them.
  const free=!(r.paid || r.paid_request || r.reserved || r.returned || r.returnBy || r.invoice || r.paymentReview);
  const waiting=r.status==='pending' && !missed(r,now);
  const controls=el('div','mb-controls coach-tools');
  const node=el('div','mb-panel',when(r),
    el('div','mb-cost',
      el('div','mb-total',el('span',null,'Total'),el('strong',null,money(total))),
      r.player_fee>0 && el('p','mb-fee','Includes '+money(r.player_fee)+' fee'),
      free && el('p','mb-beta','No payment taken. Free beta.')),
    waiting && el('p','mb-lock',icon('lock'),el('span',null,'Chat opens if '+r.coach+' accepts.')),
    controls,
    waiting && el('p','mb-free','Free to cancel until '+r.coach+' accepts.'));
  details?.(r,controls);
  return node;
}

function card(r,{games,open,now,onToggle,details}) {
  const total=(r.price || 0)+(r.player_fee || 0);
  const name=el('span','mb-name',(r.offer_kind==='match_pack'?'Play with ':'Train with ')+r.coach);
  if (r.coachVerified) name.append(icon('verified'),el('span','bk-hidden',' Verified'));
  const toggle=button('mb-toggle',()=>onToggle(r.id),
    el('div','mb-heading',name,!open && el('span','mb-price',money(total)),
      open?draw('m6 15 6-6 6 6'):icon('chevron-down')),
    open && el('span','mb-game',gameLine(r,games)),
    el('span','mb-status'+(STATUSES.includes(r.status)?' '+r.status:''),statusText(r,now)));
  toggle.setAttribute('aria-expanded',String(open));

  const item=el('li','request mb-card',toggle);
  item.id='coach-request-'+r.id;
  item.dataset.status=r.status;
  item.tabIndex=-1;
  if (open) {
    const body=panel(r,now,total,details);
    body.id='mb-panel-'+r.id;
    toggle.setAttribute('aria-controls',body.id);
    item.append(body);
  }
  return item;
}

function bookingHeader(onBack,titleText,subtitle,refresh) {
  const back=button('mb-back',onBack,icon('arrow-left'));
  back.setAttribute('aria-label','Back');
  const title=el('h2',null,titleText);
  title.tabIndex=-1;
  const art=el('div','bk-art',Object.assign(image('./aegi-yellow.webp',''),{width:512,height:512}));
  art.setAttribute('aria-hidden','true');
  const bar=el('div','bk-top',back,el('div','bk-logo',image('./logo.webp','Aegis')),refresh);
  const hero=el('div','bk-hero',art,el('div','bk-who',title,subtitle && el('p',null,subtitle)));
  return {title,bar,hero};
}

export function createCompletion({request:r,games,onBack,controls}) {
  const other=r.incoming?r.player:r.coach;
  const match=r.offer_kind==='match_pack';
  const multiple=r.units_total>1;
  const subtitle=multiple?'All '+r.units_total+(match?' matches':' sessions')+' confirmed.':
    'You and '+other+' both confirmed.';
  const {title,bar,hero}=bookingHeader(onBack,bookingNoun(r)+' complete',subtitle);
  title.style.setProperty('--bk-length',title.textContent.length);
  const name=el('h3','mb-name',(match?'Play with ':r.incoming?'Coaching for ':'Train with ')+other);
  if (r.incoming?r.playerVerified:r.coachVerified) name.append(icon('verified'),el('span','bk-hidden',' Verified'));
  // The heading already gives the total for a pack or plan.
  const summary=el('div','mc-summary',name,el('p','mb-game',gameLine(r,games,{showCount:!multiple})));
  // The retained slot on a pack is only its last match. Show the order's completion date.
  const timestamp=multiple?r.completed_at:r.slot;
  if (timestamp) {
    const date=new Date(timestamp*1000);
    const day=date.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
    const when=el('time',null,icon('calendar'),multiple?'Completed '+day:
      day+' · '+clockFormat.format(date).toUpperCase()+' '+zoneName(date));
    when.dateTime=date.toISOString();
    summary.append(when);
  }
  const screen=el('section','carbon-booking carbon-my-bookings carbon-complete',bar,hero,summary,controls);
  return {screen,title};
}

export function createMyBookings({requests,games=[],selected,tab,onTab,onToggle,onRefresh,onBack,onBrowse,extras=[],details}) {
  const now=seconds();
  const refresh=button('mb-refresh',onRefresh,draw('M20 12a8 8 0 1 1-2.4-5.7L20 8.5M20 3.5v5h-5'));
  refresh.setAttribute('aria-label','Refresh');
  const {title,bar,hero}=bookingHeader(onBack,'My bookings',null,refresh);

  const tabs=el('div','mb-tabs',...TABS.map(([key,text])=>{
    const node=button('mb-tab',()=>onTab(key),text);
    node.dataset.tab=key;
    node.setAttribute('aria-pressed',String(key===tab));
    return node;
  }));
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label','Booking status');

  const shown=requests.filter(r=>bookingTab(r)===tab);
  const content=shown.length
    ?[el('ul','mb-list',...shown.map(r=>card(r,{games,open:selected!=null && String(r.id)===String(selected),now,onToggle,details})))]
    :[el('p','mb-empty',EMPTY[tab]),button('mb-browse',onBrowse,'Browse coaches')];

  const screen=el('section','carbon-booking carbon-my-bookings',bar,
    el('div','mb-body',hero,tabs,...content,
      el('div','mb-extras',...extras)));
  return {screen,title};
}
