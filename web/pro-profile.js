// Public coach and Pro profiles. The directory owns navigation and booking.
import {reportMenu} from './session-chat.js';
import {kinds,money,fee,icon,label,gameName,timezone,firstOpening,needsTime} from './offers.js';

const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const weekday=new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short'});
const zones=[undefined,'en-IN'].map(locale=>new Intl.DateTimeFormat(locale,{timeZoneName:'short'}));

// Most locales write India's timezone as an offset. Prefer its usual name, IST.
function zone(date) {
  const names=zones.map(format=>format.formatToParts(date).find(part=>part.type==='timeZoneName')?.value);
  return names.find(name=>name && !/\d/.test(name)) || timezone(date);
}
function openingText(seconds) {
  const date=new Date(seconds*1000), now=new Date();
  const tomorrow=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
  const day=date.toDateString()===now.toDateString()?'Today':
    date.toDateString()===tomorrow.toDateString()?'Tomorrow':weekday.format(date);
  return day+', '+clock.format(date).toUpperCase()+' '+zone(date);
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
  node.addEventListener('click',click);
  return node;
}
// Skip unchanged text so the timer doesn't repeat it to screen readers.
function setText(node,text) {
  if (node.textContent!==text) node.textContent=text;
}
const plural=(count,one,many=one+'s')=>count+' '+(count===1?one:many);

function terms(offer,game,pro) {
  const review=offer.kind==='gameplay_review';
  if (!pro && review) return [game,plural(offer.units,'recording'),
    offer.turnaround_days && 'Feedback in '+plural(offer.turnaround_days,'day')].filter(Boolean).join(' · ');
  if (!pro && offer.kind==='session' && offer.units===1) {
    return [game,offer.format==='solo'?'1-on-1 session':label(offer.format)+' session','60 min'].filter(Boolean).join(' · ');
  }
  const count=offer.kind==='match_pack'?plural(offer.units,'match','matches'):plural(offer.units,review?'review':'session');
  // Offer details shows how long the offer stays valid.
  return [game,count,review?'':'60 min'+(offer.units===1?'':' each'),
    review && offer.turnaround_days && 'feedback in '+plural(offer.turnaround_days,'day')].filter(Boolean).join(' · ');
}

export function mountPublicProfile(target,{api,user,coach,detail,games=[],initialOfferId,openSlots,
  onBack,onContinue,onSignIn,onAvailability}) {
  const own=user?.username===coach.tag;
  const paid=detail.payments, unavailable=paid && !detail.payable;
  const freeCoach=!coach.pro && !paid;
  const percent=detail.fees.player;
  const listeners=new AbortController();
  let disposed=false, blocked=false, busy=false, failed=false;

  // Pros lead with match packs. The server already sorts by price.
  const offers=coach.pro?[...detail.offers].sort((a,b)=>(b.kind==='match_pack')-(a.kind==='match_pack')):
    detail.offers.filter(offer=>offer.kind!=='match_pack');
  const manyGames=new Set(offers.map(offer=>offer.game)).size>1;
  const isOther=slug=>slug?.toLowerCase()==='other';
  const gameTitle=slug=>isOther(slug)?'Other game':gameName(slug,games);

  const noSlot=offer=>!needsTime(offer,paid);
  const isFull=offer=>Boolean(detail.ordersFull && noSlot(offer));
  function availability(offer) {
    if (!own && unavailable) return {name:'Booking',value:'Not taking paid bookings yet',action:'Booking unavailable'};
    if (!own && isFull(offer)) return {name:'Booking',value:'Full',action:'Fully booked'};
    if (!own && noSlot(offer)) {
      const review=offer.kind==='gameplay_review';
      return {ready:true,action:'Continue to booking',name:review?'No time slot needed':'Schedule after purchase',
        value:review && offer.turnaround_days?'Feedback in '+plural(offer.turnaround_days,'day'):
          'Valid for '+plural(offer.valid_days,'day')};
    }
    const next=firstOpening(openSlots(),offer.valid_days);
    return {ready:next!=null,name:'Next opening',value:next==null?'No open times':openingText(next),action:'Choose a time'};
  }

  let selected=offers.find(offer=>offer.id===initialOfferId) || offers.find(offer=>availability(offer).ready) || offers[0];

  // Header
  const back=button('pp-round pp-back',()=>onBack(blocked),icon('arrow-left'));
  back.setAttribute('aria-label','Back');
  const header=el('header','pp-top',back,
    el('div','pp-logo',Object.assign(el('img'),{src:'./logo.webp',alt:'Aegis'})));
  if (!own) header.append(safetyMenu());

  function safetyMenu() {
    let menu;
    if (user) {
      ({menu}=reportMenu(api,coach.tag,{targetId:coach.id},value=>{
        blocked=value;
        update();
      }));
    } else {
      menu=el('details','safety',el('summary',null,icon('more')),
        button('ds-btn',()=>onSignIn(selected?.id),'Sign in to report'));
    }
    const [summary,...content]=menu.children;
    summary.setAttribute('aria-label',(user?'Report or block ':'Report ')+coach.tag);
    menu.append(el('div','pp-safety',...content));
    menu.addEventListener('keydown',event=>{
      if (event.key!=='Escape' || !menu.open) return;
      event.preventDefault();
      menu.open=false;
      summary.focus();
    });
    document.addEventListener('pointerdown',event=>{
      if (!menu.contains(event.target)) menu.open=false;
    },{signal:listeners.signal});
    return menu;
  }

  // Hero
  const title=el('h2',null,el('span',null,coach.tag));
  title.tabIndex=-1;
  title.style.setProperty('--pp-length',Math.max(4,[...coach.tag].length));
  if (coach.verified) title.append(icon('verified'),el('span','pp-hidden',' Verified'));
  const game=el('p','pp-game');
  const art=el('div','pp-art');
  art.setAttribute('aria-hidden','true');
  art.innerHTML=`<svg class="pp-mark" viewBox="0 0 431 345"><path d="M196 0h68l167 283h-70L235 69 78 345H0Z"/></svg>
    <img src="./aegi-yellow.webp" alt="" width="512" height="512">`;
  const record=coach.pro?[coach.achievement,coach.specialty].filter(Boolean).join(' · '):
    [coach.specialty,coach.achievement].filter(Boolean).join('\n');
  const recordLine=record && el('p','pp-record',record);
  // A long record gets the full width below the mascot.
  const longRecord=record.length>70;
  const hero=el('div','pp-hero',el('div','pp-stage',art,el('div','pp-who',
    el('p','pp-kicker',coach.pro?'Pro player':'Coach'),title,game,!longRecord && recordLine)));

  const facts=el('div','pp-facts');
  if (coach.language) facts.append(el('span','pp-language',icon('message'),el('span','pp-hidden','Languages: '),el('span',null,coach.language)));
  if (detail.unitsCompleted || !coach.pro) facts.append(el('span',null,plural(detail.unitsCompleted||0,'session')+' completed'));
  if (detail.noShows) facts.append(el('span','pp-warning',plural(detail.noShows,'no-show')));
  const intro=el('div','pp-intro',hero,longRecord && recordLine,facts.childElementCount?facts:null);
  if (coach.bio) {
    const bio=el('p','pp-bio',coach.bio);
    intro.append(bio);
    if (coach.bio.length>180 || coach.bio.split('\n').length>3) {
      bio.classList.add('short');
      const toggle=button('pp-link pp-more-bio',()=>{
        const short=bio.classList.toggle('short');
        toggle.textContent=short?'Read more':'Show less';
        toggle.setAttribute('aria-expanded',String(!short));
      },'Read more');
      toggle.setAttribute('aria-expanded','false');
      intro.append(toggle);
    }
  }

  // Offers
  const heading=el('h3',null,coach.pro?'Play with '+coach.tag:'Coaching offers');
  heading.id='pp-offers-title';
  const list=el('fieldset','pp-offers');
  list.setAttribute('role','radiogroup');
  list.setAttribute('aria-labelledby',heading.id);
  for (const offer of offers) {
    const input=Object.assign(el('input'),{type:'radio',name:coach.pro?'pro-offer':'coach-offer',value:offer.id,checked:offer===selected});
    input.addEventListener('change',()=>{
      if (!input.checked) return;
      selected=offer;
      failed=false;
      error.textContent='';
      update();
    });
    const full=!own && isFull(offer);
    list.append(el('label','offer-card',input,
      el('span','pp-copy',el('strong',null,offer.title),el('small',null,terms(offer,manyGames && gameTitle(offer.game),coach.pro))),
      (!freeCoach || full) && el('span','pp-price',!freeCoach && el('strong',null,money(offer.price+fee(offer.price,percent))),
        full && el('small',null,'Full'))));
  }
  const about=el('div','pp-about');
  about.id='pp-about';
  about.hidden=true;
  const aboutToggle=button('pp-link',()=>{
    about.hidden=!about.hidden;
    aboutToggle.setAttribute('aria-expanded',String(!about.hidden));
  },'Offer details');
  aboutToggle.setAttribute('aria-expanded','false');
  aboutToggle.setAttribute('aria-controls',about.id);
  const booking=el('section','pp-booking',heading,...(offers.length?[list,
    el('div','pp-note',el('p',null,freeCoach?'No payment is taken yet':'Prices include the '+percent+'% service fee.'),aboutToggle),about]:
    [el('p','pp-empty','No active offers.')]));
  booking.setAttribute('aria-labelledby',heading.id);
  const blockedNote=el('p','pp-empty','You blocked '+coach.tag+'. Unblock them from the menu above to book.');

  let described;
  function describe(offer) {
    if (described===offer) return;
    described=offer;
    const rows=[['Type',kinds[offer.kind]],['Game',gameTitle(offer.game)],['Format',label(offer.format)],
      ['Focus',offer.focus.map(label).join(', ')],['Valid for',plural(offer.valid_days,'day')],
      ['Feedback',offer.turnaround_days && 'Within '+plural(offer.turnaround_days,'day')]].filter(([,value])=>value);
    about.replaceChildren(el('strong',null,offer.title),
      el('dl',null,...rows.map(([name,value])=>el('div',null,el('dt',null,name),el('dd',null,value)))));
    if (offer.description) about.append(el('p',null,offer.description));
  }

  // Reviews
  function reviewSection() {
    const name=el('strong',null,'Player reviews');
    if (!detail.reviewCount) return el('div','pp-reviews pp-review-row',icon('star'),name,el('span','pp-rating','No reviews yet'));
    const rating=el('span','pp-rating',detail.rating+' ('+detail.reviewCount+')');
    rating.setAttribute('role','img');
    rating.setAttribute('aria-label',detail.rating+' out of 5 stars from '+plural(detail.reviewCount,'review'));
    const reviews=el('ul');
    reviews.setAttribute('role','list');
    const problem=el('p','pp-error');
    problem.setAttribute('role','alert');
    // The coach view previews one review. Reveal the rest of this page before fetching another.
    let next, loading=false, remaining=coach.pro?[]:detail.reviews.slice(1);
    const more=button('pp-link',async()=>{
      if (loading) return;
      loading=true;
      more.setAttribute('aria-disabled','true');
      more.textContent='Loading…';
      problem.textContent='';
      try {
        const page=remaining.length?{reviews:remaining,nextReview:next}:
          await api('detail',{coachId:coach.id,reviewCursor:next});
        if (disposed) return;
        remaining=[];
        const first=append(page);
        if (!coach.pro || more.hidden) first?.focus();
      } catch(failure) {
        if (!disposed) problem.textContent=failure.message;
      } finally {
        loading=false;
        more.removeAttribute('aria-disabled');
        more.textContent='More reviews';
      }
    },'More reviews');
    function append(page) {
      const items=page.reviews.map(review=>{
        const score=el('span',null,review.rating+' ★');
        score.setAttribute('role','img');
        score.setAttribute('aria-label',review.rating+' out of 5 stars');
        const item=el('li',null,el('div',null,el('strong',null,review.tag),score),review.text && el('p',null,review.text));
        item.tabIndex=-1;
        return item;
      });
      reviews.append(...items);
      next=page.nextReview;
      more.hidden=!next && !remaining.length;
      return items[0];
    }
    append(coach.pro?detail:{reviews:detail.reviews.slice(0,1),nextReview:detail.nextReview});
    const section=el('details','pp-reviews',el('summary','pp-review-row',icon('star'),name,rating,icon('chevron-down')),
      reviews,problem,more);
    section.open=!coach.pro;
    return section;
  }

  // Footer
  const openingName=el('span'), openingValue=el('strong');
  const opening=el('div','pp-opening',openingName,openingValue);
  opening.setAttribute('role','status');
  const waitText=el('span'), waitError=el('p','pp-error');
  waitError.setAttribute('role','alert');
  const waitButton=button('pp-outline',changeWaitlist);
  const waitlist=el('div','pp-waitlist',waitText,waitButton,waitError);
  const error=el('p','pp-error');
  error.setAttribute('role','alert');
  const actionText=el('span'), actionArrow=icon('arrow');
  const action=button('pp-cta',proceed,actionText,actionArrow);
  const footer=el('footer','pp-foot',opening,waitlist,error,action);

  async function changeWaitlist() {
    if (!user) return onSignIn(selected?.id);
    if (waitButton.getAttribute('aria-disabled')) return;
    waitButton.setAttribute('aria-disabled','true');
    waitError.textContent='';
    try {
      const data=await api(detail.waitlisted?'waitlist_leave':'waitlist_join',{coach:coach.id});
      detail.waitlisted=data.waitlisted;
    } catch(failure) {
      waitError.textContent=failure.message;
    }
    waitButton.removeAttribute('aria-disabled');
    if (!disposed) update();
  }

  async function proceed() {
    if (own) return onAvailability();
    if (busy || blocked) return;
    // The last opening may have passed since the previous update.
    if (!availability(selected).ready) return update();
    busy=true;
    failed=false;
    error.textContent='';
    update();
    try { await onContinue(selected,()=>!disposed && !blocked); }
    catch(failure) {
      failed=true;
      error.textContent=failure?.message || 'Could not open booking. Please try again.';
    }
    busy=false;
    if (!disposed) update();
  }

  function update() {
    // An unlisted game is saved as "other". The seller's own profile names their game.
    setText(game,gameTitle(selected && !isOther(selected.game)?selected.game:coach.game));
    booking.hidden=blocked;
    blockedNote.hidden=!blocked;
    if (selected) describe(selected);

    const state=selected?availability(selected):null;
    const next=selected?null:firstOpening(openSlots());
    opening.hidden=!state && !own;
    setText(openingName,state?.name || 'Next opening');
    setText(openingValue,state?.value || (next==null?'No open times':openingText(next)));
    opening.classList.toggle('on',state?Boolean(state.ready):next!=null);

    // Joining helps only when the chosen offer needs a time and the seller has none open.
    const canJoin=selected && !unavailable && !noSlot(selected) && !openSlots().length;
    waitlist.hidden=own || (!detail.waitlisted && !canJoin);
    setText(waitText,detail.waitlisted?'On the waitlist':detail.fullyBooked?'Fully booked':'');
    setText(waitButton,detail.waitlisted?'Leave waitlist':'Join waitlist');

    action.hidden=!state && !own;
    setText(actionText,own?'Edit availability':busy?'Opening booking…':failed && state?.ready?'Try again':state?.action || '');
    action.disabled=!own && !state?.ready;
    actionArrow.toggleAttribute('hidden',action.disabled || busy);
    if (busy) action.setAttribute('aria-disabled','true');
    else action.removeAttribute('aria-disabled');
    list.disabled=busy;
    footer.hidden=blocked || (opening.hidden && waitlist.hidden && action.hidden);
  }

  const roleClass=coach.pro?'carbon-pro':'carbon-coach';
  target.classList.add('public-profile',roleClass);
  target.replaceChildren(header,el('div','pp-body',intro,el('div','pp-panel',booking,blockedNote,reviewSection(),footer)));
  update();
  title.focus({preventScroll:true});
  // Openings pass and days change while the profile stays open.
  const timer=setInterval(update,30000);

  return ()=>{
    if (disposed) return;
    disposed=true;
    clearInterval(timer);
    listeners.abort();
    target.replaceChildren();
    target.classList.remove('public-profile',roleClass);
  };
}
