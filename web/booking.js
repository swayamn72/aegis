// Booking form. The host owns submitting, sign-in, checkout and navigation.
import {money,fee,icon,label,gameName,timezone,slotDays,bookingTimes,needsTime} from './offers.js';

const intl=options=>new Intl.DateTimeFormat(undefined,options);
const clock=intl({hour:'numeric',minute:'2-digit'});
const weekday=intl({weekday:'short'});
const dayNumber=intl({day:'numeric'});
const fullDate=intl({weekday:'long',day:'numeric',month:'long',year:'numeric'});
const optionDate=intl({weekday:'short',day:'numeric',month:'short',year:'numeric'});
const receiptDate=intl({weekday:'short',day:'numeric',month:'short'});
const oneMonth=intl({month:'long',year:'numeric'});
const monthRange=intl({month:'short',year:'numeric'});
const zones=[undefined,'en-IN'].map(locale=>new Intl.DateTimeFormat(locale,{timeZoneName:'short'}));

const dateOf=seconds=>new Date(seconds*1000);
const offset=seconds=>timezone(dateOf(seconds)).replace('GMT','UTC');
// Most locales write India's timezone as an offset. Prefer its usual name, IST.
function zoneName(seconds) {
  const names=zones.map(format=>format.formatToParts(dateOf(seconds)).find(part=>part.type==='timeZoneName')?.value);
  return names.find(name=>name && !/\d/.test(name));
}
const shortZone=seconds=>zoneName(seconds) || offset(seconds);
function longZone(seconds) {
  const name=zoneName(seconds);
  return !name || name==='UTC'?name || offset(seconds):name+' ('+offset(seconds)+')';
}

function el(tag,cls,...children) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  node.append(...children.filter(child=>child!=null && child!=='' && child!==false));
  return node;
}
function button(cls,name,click,...children) {
  const node=el('button',cls,...children);
  node.type='button';
  node.setAttribute('aria-label',name);
  node.addEventListener('click',click);
  return node;
}
function globe() {
  const svg=icon('globe');
  const path=document.createElementNS('http://www.w3.org/2000/svg','path');
  path.setAttribute('d','M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0Zm0 0h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.replaceChildren(path);
  return svg;
}
const plural=(count,one,many=one+'s')=>count+' '+(count===1?one:many);

function heroText(offer,games) {
  const {kind,units}=offer, format=label(offer.format);
  const game=offer.game?.toLowerCase()==='other'?'Other game':gameName(offer.game,games);
  const valid=units>1 && 'valid for '+plural(offer.valid_days,'day');
  const length='60 min'+(units===1?'':' each');
  const join=(...parts)=>parts.filter(Boolean).join(' · ');
  if (kind==='match_pack') return {
    kicker:format+(units===1?' match':' match pack'),lead:'Play with',
    details:join(game,units>1 && units+' matches',length,valid),
  };
  if (kind==='gameplay_review') return {
    kicker:'Gameplay review',lead:'Learn from',
    details:join(game,units>1 && units+' reviews',offer.turnaround_days && 'feedback in '+plural(offer.turnaround_days,'day'),valid),
  };
  const plan={weekly_plan:'Weekly plan',monthly_plan:'Monthly plan'}[kind];
  return {
    kicker:plan || format+' session',lead:'Train with',
    details:join(game,plan && format,(plan || units>1) && plural(units,'session'),length,valid),
  };
}

export function createBooking({coach,offer,fees,games=[],paid,preferredSlot,openSlots,back}) {
  const review=offer.kind==='gameplay_review';
  const noSlot=!needsTime(offer,paid);

  const submit=el('button','bk-submit',el('span',null,paid?'Continue to checkout':'Request booking'),icon('arrow'));
  submit.type='submit';
  submit.disabled=!noSlot;

  // Hero
  const {kicker,lead,details}=heroText(offer,games);
  const title=el('h2',null,lead+' ',el('span',null,coach.tag));
  title.tabIndex=-1;
  if (coach.verified) title.append(icon('verified'),el('span','bk-hidden',' Verified'));
  // Short names share a line with the lead. Longer names get their own.
  const seal=coach.verified?1.5:0, tagLength=[...coach.tag].length, oneLine=lead.length+1+tagLength;
  title.style.setProperty('--bk-length',oneLine<=18?oneLine+seal:Math.max(lead.length,(tagLength+seal)*1.15));
  const art=el('div','bk-art',Object.assign(el('img'),{src:'./aegi-yellow.webp',alt:'',width:512,height:512}));
  art.setAttribute('aria-hidden','true');
  const hero=el('div','bk-hero',art,el('div','bk-who',el('p','bk-kicker',kicker),title,el('p','bk-game',details)));

  // Schedule
  const choose=el('section','dir-times');
  const selected=el('time','bk-selected');
  selected.setAttribute('aria-live','polite');
  if (noSlot) {
    const [heading,text]=review?['Share your gameplay',paid?'No time slot needed. Send your recording link from My bookings once your booking is confirmed.':
      'No time slot needed. Once the coach accepts, open My bookings and send your YouTube, Twitch or Google Drive recording link.']:
      ['Schedule after purchase','No time is held at checkout. Arrange times with the coach in My bookings once your booking is confirmed.'];
    choose.append(el('h3',null,heading),el('p','bk-muted',text));
  } else {
    const days=[...slotDays(bookingTimes(openSlots,coach.fullSlots),offer.valid_days).values()];
    if (days.length) choose.append(...schedule(days,coach,preferredSlot,submit,selected));
    else choose.append(el('h3',null,'Available times'),el('p','bk-muted','No open times in this period. Check back later.'));
  }
  if (offer.kind==='match_pack') {
    choose.append(el('p','bk-muted','Play on your own accounts. Account sharing and boosting are not allowed.'));
  }

  // Price
  const amount=fee(offer.price,fees.player);
  const line=(text,value,cls='')=>el('div','dir-between '+cls,el('span',null,text),el('strong',null,money(value)));
  const service=line('Service fee ('+fees.player+'%)',amount);
  const hint=el('p','bk-muted','The service fee is '+fees.player+'% of the offer price, rounded to the nearest rupee.');
  hint.id='fee-info';
  hint.hidden=true;
  const info=button('dir-info','How the service fee is calculated',()=>{
    hint.hidden=!hint.hidden;
    info.setAttribute('aria-expanded',String(!hint.hidden));
  },icon('info'));
  info.setAttribute('aria-expanded','false');
  info.setAttribute('aria-controls',hint.id);
  service.firstElementChild.append(info);
  const message=el('div','dir-message ds-error');
  message.setAttribute('role','alert');
  const bill=el('section','dir-bill',el('h3',null,'Price breakdown'),selected,line(offer.title,offer.price),service,hint,
    el('div','bk-foot',line('Total',offer.price+amount,'dir-total'),
      el('p','bk-note',icon('clock'),el('span',null,!paid?
        coach.tag+' needs to accept your request. No payment is taken now. You can cancel for free until they accept.':
        noSlot?'Your booking is placed only after your payment is confirmed.':
        'The first payment we verify reserves this time. Opening checkout doesn’t hold it.')),message,submit));

  if (paid) {
    const agree=Object.assign(el('input'),{type:'checkbox',name:'checkoutTerms',value:'2026-12-23',required:true});
    const policy=Object.assign(el('a',null,'payment and refund terms'),{href:'refunds.html',target:'_blank',rel:'noopener'});
    message.before(el('label','bk-consent',agree,el('span',null,'I agree to the ',policy,' for this test booking. No real money moves.')));
  }
  const form=el('form','dir-request carbon-booking',
    el('div','bk-top',button('dir-back','Back to profile',()=>back(),icon('arrow-left')),
      el('div','bk-logo',Object.assign(el('img'),{src:'./logo.webp',alt:'Aegis'}))),
    el('div','bk-body',hero,choose,bill));
  return {form,submit,message,title};
}

// Receipt for an unpaid request the coach hasn't answered yet. The total includes the service fee.
export function createRequestSent({coach,offer,slot,total,games=[],nudge,onClose,onView,onExplore}) {
  const {kicker,lead,details}=heroText(offer,games);

  const title=el('h2',null,'Request sent');
  title.tabIndex=-1;
  const mascot=Object.assign(el('img'),{src:'./aegi-yellow.webp',alt:'',width:512,height:512});
  const art=el('div','bk-art',mascot);
  art.setAttribute('aria-hidden','true');
  const hero=el('div','bk-hero',art,el('div','bk-who',el('p','bk-kicker',kicker),title,
    el('p','rs-wait','Waiting for '+coach.tag+' to accept.')));

  const step=(text,mark)=>el('li',null,el('span','rs-dot',mark && icon(mark)),el('span','rs-label',text));
  const pending=step('Pending','clock');
  pending.setAttribute('aria-current','step');
  const steps=el('ol','rs-steps',step('Sent','check'),pending,step('Confirmed'));
  steps.setAttribute('aria-label','Request status');

  const heading=el('h3',null,lead+' '+coach.tag);
  if (coach.verified) heading.append(icon('verified'),el('span','bk-hidden',' Verified'));
  let when;
  if (offer.kind==='gameplay_review') {
    when=el('p','rs-review','No time slot needed. Send your recording link from My bookings if '+coach.tag+' accepts.');
  } else if (slot!=null) {
    const date=dateOf(slot);
    // Packs and plans only have their first start time so far.
    when=el('time','rs-slot',
      el('span',null,icon('calendar'),(offer.units>1?'Starts ':'')+optionDate.format(date)),
      el('span',null,icon('clock'),clock.format(date).toUpperCase()+' '+shortZone(slot)));
    when.dateTime=date.toISOString();
  }
  const ticket=el('section','rs-ticket',heading,el('p','rs-game',details),when,
    el('div','rs-total',el('span',null,'Total'),el('strong',null,money(total))),
    el('p','rs-unpaid','No payment taken.'));

  const more=offer.kind==='match_pack'?'Explore more pros':'Explore more coaches';
  const screen=el('section','carbon-booking carbon-sent',
    el('div','bk-top',el('div','bk-logo',Object.assign(el('img'),{src:'./logo.webp',alt:'Aegis'})),
      button('rs-close','Close',()=>onClose(),icon('close'))),
    el('div','rs-body',el('div','rs-status',hero,steps),
      el('div','rs-details',ticket,
        el('p','rs-lock',icon('lock'),el('span',null,'Chat opens if '+coach.tag+' accepts.')),
        nudge,
        button('bk-submit rs-view','View request',()=>onView(),el('span',null,'View request'),icon('arrow')),
        button('rs-more',more,()=>onExplore(),more))));
  return {screen,title,mascot};
}

// Each day is a sorted, non-empty list of start times in seconds.
function schedule(days,coach,preferredSlot,submit,selected) {
  const full=new Set(coach.fullSlots);
  const openCount=times=>times.filter(slot=>!full.has(slot)).length;
  let current=days.findIndex(times=>times.includes(preferredSlot));
  if (current<0) current=Math.max(0,days.findIndex(openCount));

  // Dates
  const month=el('span');
  month.setAttribute('aria-hidden','true');
  const select=el('select',null,...days.map(times=>
    new Option(optionDate.format(dateOf(times[0]))+(openCount(times)?'':' · Full'),String(times[0]))));
  select.setAttribute('aria-label','Jump to a date');
  select.addEventListener('change',()=>pick(select.selectedIndex));
  const buttons=days.map((times,index)=>{
    const date=dateOf(times[0]), open=openCount(times);
    return button('bk-day'+(open?'':' bk-full'),fullDate.format(date)+', '+(open?plural(open,'open time'):'full'),()=>pick(index),
      el('span',null,weekday.format(date)),el('strong',null,dayNumber.format(date)));
  });
  const list=el('div','bk-days',...buttons);
  list.setAttribute('role','group');
  list.setAttribute('aria-label','Dates');
  const previous=button('bk-page','Earlier dates',()=>page(-1),icon('chevron-left'));
  const next=button('bk-page','Later dates',()=>page(1),icon('chevron-right'));
  // Phones show four dates at a time and desktops show seven.
  const strip=el('div','bk-strip'+(days.length>4?' bk-paged':'')+(days.length>7?' bk-paged-wide':''),previous,list,next);

  // Times
  const heading=el('h3',null,'Available times');
  heading.id='bk-times-title';
  const zone=el('span');
  const times=el('fieldset','bk-times');
  times.setAttribute('aria-labelledby',heading.id);

  function view() {
    const step=buttons.length>1?buttons[1].offsetLeft-buttons[0].offsetLeft:0;
    // One date, or not on the page yet.
    if (!step) return {step,count:1,first:current,last:current};
    const count=Math.max(1,Math.round(list.clientWidth/step));
    const first=Math.max(0,Math.min(buttons.length-1,Math.round(list.scrollLeft/step)));
    return {step,count,first,last:Math.min(buttons.length,first+count)-1};
  }
  function updateStrip() {
    const {first,last}=view();
    const from=dateOf(days[first][0]), to=dateOf(days[last][0]);
    const name=oneMonth.format(from);
    const text=name===oneMonth.format(to)?name:monthRange.formatRange(from,to);
    if (month.textContent!==text) month.textContent=text;
    // aria-disabled keeps keyboard focus on the button at either end.
    previous.setAttribute('aria-disabled',String(first===0));
    next.setAttribute('aria-disabled',String(last===buttons.length-1));
  }
  function page(direction) {
    const {step,count,first}=view();
    list.scrollTo({left:step*(first+direction*count)});
  }
  function reveal() {
    const {step,first,last}=view();
    if (current<first || current>last) list.scrollTo({left:step*current,behavior:'instant'});
    updateStrip();
  }
  function focusable(index) {
    buttons.forEach((day,i)=>{day.tabIndex=i===index?0:-1;});
  }
  // One tab stop for all dates. Arrow keys move between them.
  list.addEventListener('keydown',event=>{
    const index=buttons.indexOf(event.target);
    const target={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:buttons.length-1}[event.key];
    if (index<0 || target===undefined) return;
    event.preventDefault();
    if (!buttons[target]) return;
    focusable(target);
    buttons[target].focus();
  });
  list.addEventListener('scroll',updateStrip);
  // Also runs once when the host adds the form, so a restored date is in view.
  new ResizeObserver(reveal).observe(list);

  function pick(index) {
    // The host disables the select while a request is being sent.
    if (select.disabled || index===current) return;
    current=index;
    show();
  }
  function confirmTime(slot) {
    const date=dateOf(slot);
    selected.dateTime=date.toISOString();
    selected.textContent=receiptDate.format(date)+' · '+clock.format(date).toUpperCase()+' '+shortZone(slot);
    submit.disabled=false;
  }
  function show(preferred) {
    const slots=days[current];
    selected.textContent='';
    selected.removeAttribute('datetime');
    submit.disabled=true;
    select.selectedIndex=current;
    buttons.forEach((day,i)=>day.setAttribute('aria-pressed',String(i===current)));
    focusable(current);
    // Clock times can repeat on the day the offset changes.
    const changes=offset(slots[0])!==offset(slots.at(-1));
    zone.textContent=changes?shortZone(slots[0])+' / '+shortZone(slots.at(-1)):longZone(slots[0]);
    times.classList.toggle('bk-long',changes);
    times.replaceChildren(...slots.map(slot=>{
      const input=Object.assign(el('input'),{type:'radio',name:'dir-slot',value:String(slot),disabled:full.has(slot)});
      input.addEventListener('change',()=>{if (input.checked) confirmTime(slot);});
      if (slot===preferred && !input.disabled) {
        input.checked=true;
        confirmTime(slot);
      }
      return el('label','bk-time',input,
        el('span',null,clock.format(dateOf(slot)).toUpperCase()+(changes?' '+shortZone(slot):''),input.disabled && el('small',null,'Full')),
        icon('check'));
    }));
    reveal();
  }
  show(preferredSlot);

  return [
    el('div','bk-head',el('h3',null,'Choose a date'),el('div','bk-month',month,icon('calendar'),select)),strip,
    el('div','bk-head',heading,el('div','bk-zone',globe(),zone)),times,
    el('p','bk-muted',coach.tag+' sets these times. You see them in your time zone.'),
  ];
}
