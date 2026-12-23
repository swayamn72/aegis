// Home imports the offer helpers before the rest of the marketplace loads.
// Paint the badge inside the nav icon so it also fits the compact mobile bar.
let noticeVersion=0;
export function noticeDot(unseen) {
  ++noticeVersion;
  const button=document.querySelector('nav button[data-view="coaches"]');
  const svg=button?.querySelector('svg');
  if (!svg) return;
  svg.querySelector('.notice-dot')?.remove();
  button.setAttribute('aria-label',unseen?'Coaches, unread notices':'Coaches');
  if (!unseen) return;
  const dot=document.createElementNS('http://www.w3.org/2000/svg','circle');
  for (const [key,value] of Object.entries({class:'notice-dot',cx:'80%',cy:'20%',r:'16%',fill:'var(--accent-soft)',stroke:'var(--bg)'})) {
    dot.setAttribute(key,value);
  }
  svg.append(dot);
}

export async function checkNotices(api,user) {
  const version=++noticeVersion;
  try {
    const account=user===undefined?await api('me'):user;
    const unseen=account?.adult?(await api('notices')).unseen:0;
    if (version===noticeVersion) noticeDot(unseen);
  } catch { /* Offline training doesn't require marketplace access. */ }
}

const home=globalThis.document?.getElementById?.('home');
if (home && globalThis.MutationObserver) {
  const refresh=async()=>{
    if (home.hidden || document.hidden) return;
    const {marketAPI}=await import('./storage.js');
    await checkNotices(marketAPI);
  };
  const observer=new MutationObserver(refresh);
  observer.observe(home,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',refresh);
  refresh();
}

export const kinds = {
  session:'Coaching session', weekly_plan:'Weekly plan', monthly_plan:'Monthly plan',
  gameplay_review:'Gameplay review', match_pack:'Match pack',
};
export const kindIcons = {
  session:'target', weekly_plan:'calendar', monthly_plan:'calendar',
  gameplay_review:'book', match_pack:'gamepad',
};

// Pro approval is independent of verification and profile publication.
export function coachTitle(pro,section='dashboard') {
  return (pro===true?'Pro ':'Coach ')+section;
}

export function icon(name) {
  if (!document.createElementNS) return document.createElement('span');
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const use=document.createElementNS(ns,'use');
  use.setAttribute('href','#i-'+name);
  svg.setAttribute('class','ds-icon');
  svg.setAttribute('aria-hidden','true');
  svg.append(use);
  return svg;
}

export function label(value) {
  if (!value) return '';
  if (value==='vod_review') return 'VOD review';
  return value[0].toUpperCase()+value.slice(1).replaceAll('_',' ');
}

export function avatarPath(colour) {
  return ['red','yellow','orange'].includes(colour)?'aegi-'+colour+'.webp':'aegi.webp';
}

export function gameName(game,games=[]) {
  return games.find(g=>g.slug===game)?.name || label(game?.replaceAll('-',' '));
}

export function timezone(date) {
  const offset=-date.getTimezoneOffset();
  const minutes=Math.abs(offset);
  return 'GMT'+(offset<0?'-':'+')+Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0');
}

const day=new Intl.DateTimeFormat(undefined,{weekday:'long',month:'short',day:'numeric'});
const inWindow=(slot,now,end)=>Number.isInteger(slot) && slot>now && slot<end;
// The server returns starts in order. A profile needs only the first one, not a calendar.
export function firstOpening(slots,validDays=Infinity,now=Date.now()/1000) {
  const end=now+validDays*86400;
  return slots.find(slot=>inWindow(slot,now,end))??null;
}
export function slotDays(slots,validDays,now=Date.now()/1000) {
  const days=new Map(), end=now+validDays*86400;
  for (const slot of slots) {
    if (!inWindow(slot,now,end)) continue;
    const key=day.format(slot*1000);
    if (!days.has(key)) days.set(key,[]);
    days.get(key).push(slot);
  }
  return days;
}

export const formats = ['solo','duo','squad','team'];
export const focuses = ['aim','positioning','game_sense','communication','mindset','vod_review'];

export const money = value => '₹'+value.toLocaleString('en-IN');
export function indiaDate(seconds) {
  return new Date(seconds*1000).toLocaleDateString('en-IN',{dateStyle:'long',timeZone:'Asia/Kolkata'});
}

export function releaseText(amount,seconds) {
  return 'Payment not collected. If your bank or payment app shows '+money(amount/100)+' as debited or held, expect it back by '+indiaDate(seconds)+'.';
}

export function payoutText(item) {
  const returned='Returned '+money(item.returned/100);
  if (item.status==='reversed') return returned;
  const state={
    review:'Payout under review',pending:'Confirming transfer',
    dispute:'Frozen: bank dispute',report:'Frozen: report open',
    released:'Paid out '+indiaDate(item.updated),
  }[item.status] || 'On hold until '+indiaDate(item.releaseAfter);
  return item.returned?state+' · '+returned:state;
}

export function paymentNote(order) {
  if (order.paymentReview) return 'Payment under review. Please contact Aegis.';
  if (order.disputed) return 'Payment disputed with the bank';
  if (order.refundStatus==='review') return 'Refund waiting for staff review.';
  if (order.paid && order.incoming) {
    const payout=money(order.payoutAmount/100);
    if (order.payoutStatus==='released') return 'Paid out '+payout;
    if (order.refundStatus==='processed') return money(order.refundAmount/100)+' returned to the player';
    if (order.refundStatus==='denied') return order.payoutAmount?'Refund denied · Payout '+payout:'Refund denied · No payout';
    if (order.refundStatus) return 'Refund processing · Payout '+payout;
    return 'Payout '+payout+' · held until '+indiaDate(order.releaseAfter);
  }
  if (order.refundStatus==='denied') return 'Refund denied by staff.';
  if (order.refundStatus==='processed') return 'Refunded '+money(order.refundAmount/100);
  if (order.refundStatus) return 'Refund '+money(order.refundAmount/100)+' · processing · usually 5–7 working days';
  if (order.reserved && order.status==='pending') return money(order.reserved/100)+' reserved · '+(order.incoming?
    'collected only if you accept':'not collected yet · cancel free before the coach accepts, with no service fee');
  if (order.returnBy) return 'Payment not collected · any debit or hold should clear by '+indiaDate(order.returnBy);
  return '';
}

export function cancelPrompt(order) {
  const quote=order.cancelQuote;
  if (!quote) return '';
  const amount=money(quote.amount/100);
  const partial=quote.reason==='partly_delivered';
  if (order.incoming) return 'Cancel booking? @'+order.player+' gets '+
    (partial?amount+' for undelivered units':'a full refund')+' and this counts as a strike.';
  const terms=partial?'units not delivered':quote.reason==='player_cancel_late'?
    '50%, less than 24 hours before the start':'everything except the '+money(order.player_fee)+' service fee';
  return "Cancel booking? You'll get back "+amount+' ('+terms+').';
}

// Whether the player picks a start time while booking. Paid multi-match packs and
// plans are scheduled after checkout. Gameplay reviews never need a time.
export function needsTime(offer,paid) {
  if (!paid) return offer.kind!=='gameplay_review';
  return offer.kind==='session' || (offer.kind==='match_pack' && offer.units===1);
}

export function bookingTimes(open,full=[]) {
  return [...new Set([...open,...full])].sort((a,b)=>a-b);
}

export const fee = (price,percent) => Math.floor((price*percent+50)/100);
export function units(kind) {
  return kind==='match_pack'?'Matches':kind==='gameplay_review'?'Reviews':'Sessions';
}
export function tracker(order) {
  return units(order.offer_kind)+' '+order.units_done+' of '+order.units_total;
}
export function summary(f,games) {
  const unit=units(f.kind).toLowerCase();
  const count=f.units+' '+(f.units===1?(unit==='matches'?'match':unit.slice(0,-1)):unit);
  return [gameName(f.game,games),label(f.format),count,f.kind==='gameplay_review'?'':'1 hr each',f.valid_days+' days',
    f.turnaround_days?'Feedback within '+f.turnaround_days+(f.turnaround_days===1?' day':' days'):''].filter(Boolean).join(' · ');
}

export const problems = {
  no_show:"Didn't show up", late:'Very late',
  conditions_not_met:"Didn't deliver what the offer promised",
  behaviour:'Rude or abusive', other:'Other',
};

export function reviewNotice(deadline,format=seconds=>new Date(seconds*1000)
  .toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})) {
  return 'Your review is saved. Reviews appear when both of you have written one, or on '+format(deadline)+'.';
}

export function starState(value) {
  const rating=Number.isInteger(value) && value>=1 && value<=5 ? value : 0;
  return Array.from({length:5},(_,i)=>({
    value:i+1, label:i===0?'1 star':(i+1)+' stars', checked:i+1===rating, filled:i<rating,
  }));
}
