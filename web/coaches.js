import {reportMenu} from './session-chat.js';
import {kinds,kindIcons,formats,focuses,summary,money,fee,icon,label,gameName,timezone,slotDays,avatarPath,bookingTimes} from './offers.js';
import {enter,glide,cheer} from './motion.js';
import {success} from './haptics.js';
import {alertNudge} from './alerts.js';

const when=new Intl.DateTimeFormat(undefined,{
  weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZoneName:'short',
});
const time=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const shortDate=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short'});

function node(tag,text,cls) {
  const el=document.createElement(tag);
  if (text!=null) el.textContent=text;
  if (cls) el.className=cls;
  return el;
}
function action(text,handler,cls='ds-btn',symbol) {
  const button=node('button',symbol?null:text,cls);
  button.type='button';
  if (symbol) button.append(icon(symbol),node('span',text));
  button.addEventListener('click',handler);
  return button;
}
function art(src,cls) {
  return Object.assign(node('img',null,cls),{src:'./'+src,alt:''});
}
function seller(tag,coach) {
  const name=node(tag,coach.tag,'dir-name');
  if (coach.verified) {
    const badge=node('span',null,'verified ds-badge success');
    badge.append(icon('verified'),node('span','Verified'));
    name.append(badge);
  }
  if (coach.pro) name.append(node('span','Pro','ds-badge gold'));
  return name;
}
function ratingSummary({rating,reviewCount}) {
  if (!reviewCount) return node('small','No reviews yet');
  const stars=node('span',null,'dir-rating');
  stars.append(icon('star'),node('span',rating+' ('+reviewCount+')'));
  stars.setAttribute('role','img');
  stars.setAttribute('aria-label',rating+' out of 5 stars from '+reviewCount+(reviewCount===1?' review':' reviews'));
  return stars;
}
function achievement(coach) {
  const badge=node('span',null,'ds-badge dir-achievement');
  badge.append(icon('trophy'),node('span',coach.achievement));
  return badge;
}
function field(text,input) {
  const wrap=node('label',text,'dir-field');
  input.classList.add('ds-input');
  wrap.append(input);
  return wrap;
}
function select(options) {
  const input=node('select');
  for (const [value,text] of options) input.append(new Option(text,value));
  return input;
}

export function mountDirectory(root,{api,user,mascot,openAccount,openApplication,openRequests,openDirectory,initialDetail}) {
  const requested=new Set();
  const host=root.closest?.('[data-directory]');
  let pro=host?.dataset.directory==='pro';
  let filters={}, games=[], catalog, entries=[], playerFee=0;
  let load=0, cursor=null, loading=false, failed=false;
  root.classList.add('directory');

  const heading=node('h2',null,'ds-title');
  const top=node('div',null,'dir-top');
  const links=node('div',null,'dir-actions');
  const switchMode=action('',()=>{
    pro=!pro;
    if (host) host.dataset.directory=pro?'pro':'coach';
    setMode();
    clear();
  },'text-link');
  links.append(action('My bookings',()=>openRequests(),'text-link','calendar'),
    action('Seller tools',()=>openApplication(),'text-link'),switchMode);
  top.append(heading,links);

  const query=Object.assign(node('input',null,'ds-input'),{type:'search',placeholder:'Search coaches'});
  query.setAttribute('aria-label','Search coaches by name, game or specialty');
  query.addEventListener('input',()=>renderResults());
  const searchBox=node('div',null,'dir-search');
  searchBox.append(icon('search'),query);
  const searchRow=node('div',null,'dir-search-row');
  const gamesRow=node('div',null,'dir-games');
  gamesRow.setAttribute('role','group');
  gamesRow.setAttribute('aria-label','Game');
  const game=select([['','All games']]);
  game.id='dir-game';
  const kind=node('select');
  function setMode() {
    heading.textContent=pro?'Play with a pro':'Find your coach';
    switchMode.textContent=pro?'Find your coach':'Play with a pro';
    kind.replaceChildren();
    if (!pro) kind.append(new Option('All coaching',''));
    for (const [value,text] of Object.entries(kinds)) {
      if (pro===(value==='match_pack')) kind.append(new Option(text,value));
    }
  }
  setMode();
  function gameChip(slug,name) {
    const chip=action(name,()=>{
      game.value=slug;
      search({...filters,game:slug});
    },'ds-chip');
    chip.value=slug;
    chip.setAttribute('aria-pressed',String(!slug));
    gamesRow.append(chip);
  }
  gameChip('','All games');
  async function loadGames() {
    try {
      games=(await api('games')).games;
      for (const g of games) {
        game.append(new Option(g.name,g.slug));
        gameChip(g.slug,g.name);
      }
    } catch {
      const retry=action('Retry games',()=>{
        retry.remove();
        catalog=loadGames().then(()=>{
          for (const entry of entries) entry.item=card(entry.coach);
          renderResults();
        });
      });
      gamesRow.append(retry);
    }
  }
  const languages=node('datalist');
  languages.id='dir-language';
  const seen=new Set();
  const language=Object.assign(node('input'),{type:'text',maxLength:40,placeholder:'Any'});
  language.setAttribute('list',languages.id);
  const any=values=>select([['','Any'],...values.map(v=>[v,label(v)])]);
  const format=any(formats), focus=any(focuses);
  const sort=select([['','Newest'],['rating','Top rated'],['price','Lowest price']]);
  const price=()=>Object.assign(node('input'),{type:'number',min:'0',max:'100000',step:'1',inputMode:'numeric',placeholder:'Any'});
  const min=price(), budget=price();
  const form=node('form',null,'dir-filters');
  form.setAttribute('aria-label','Filter coaches');
  const actions=node('div',null,'dir-actions');
  const apply=node('button','Apply filters','ds-btn primary');
  apply.type='submit';
  actions.append(apply,action('Clear filters',clear,'dir-ghost'));
  const gameField=field('Game',game);
  // The chips control the same value as the keyboard-accessible game picker.
  form.append(gameField,field('Offer kind',kind),field('Language (exact)',language),
    field('Max price (₹)',budget),field('Format',format),field('Focus',focus),
    field('Min price (₹)',min),field('Sort by',sort),languages,actions);

  const desktop=globalThis.matchMedia?.('(min-width: 1024px)');
  const column=node('aside',null,'dir-column');
  const dialog=node('dialog',null,'ds-sheet');
  dialog.setAttribute('aria-label','Filters');
  const sheetHead=node('div',null,'dir-between');
  sheetHead.append(node('h3','Filters'),action('Close',()=>{restore();dialog.close();},'text-link','close'));
  dialog.append(sheetHead);
  function placeFilters() {
    if (desktop?.matches && dialog.open) dialog.close();
    (desktop?.matches?column:dialog).append(form);
  }
  placeFilters();
  if (!initialDetail) desktop?.addEventListener('change',placeFilters);
  const filterButton=action('Filters',()=>{
    if (desktop?.matches) kind.focus();
    else dialog.showModal();
  },'ds-btn','sliders');
  searchRow.append(searchBox,filterButton);
  const inputs={game,kind,language,budget,format,focus,min,sort};
  function restore() {
    for (const [key,control] of Object.entries(inputs)) control.value=filters[key]??'';
  }
  dialog.addEventListener('cancel',restore);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const values={};
    for (const [key,control] of Object.entries(inputs)) {
      const value=control.value.trim();
      if (value) values[key]=control===min||control===budget?Number(value):value;
    }
    if (dialog.open) dialog.close();
    search(values);
  });

  const count=node('p','','dir-count');
  count.setAttribute('role','status');
  const results=node('ul',null,'dir-grid');
  const pager=node('div',null,'dir-pager');
  const more=action('Show more',()=>{if (!loading) loadPage();});
  const right=node('div',null,'dir-results');
  right.append(count,results,pager);
  const layout=node('div',null,'dir-layout');
  layout.append(column,right);
  function showList() {
    root.replaceChildren(top,searchRow,gamesRow,layout,dialog);
  }
  function clear() {
    form.reset();
    query.value='';
    if (dialog.open) dialog.close();
    search({});
    (desktop && !desktop.matches?query:game).focus();
  }
  function search(values) {
    filters=values;
    if (!filters.game) delete filters.game;
    if (pro) filters.kind='match_pack';
    for (const chip of gamesRow.children) chip.setAttribute('aria-pressed',String(chip.value===(filters.game||'')));
    const active=Object.keys(filters).filter(k=>k!=='game' && !(pro && k==='kind')).length;
    filterButton.lastElementChild.textContent=active?'Filters ('+active+')':'Filters';
    entries=[];
    cursor=null;
    results.replaceChildren(node('li',null,'ds-skeleton'),node('li',null,'ds-skeleton'));
    pager.replaceChildren();
    loadPage();
  }
  function renderResults() {
    const term=query.value.trim().toLocaleLowerCase();
    const visible=entries.filter(({coach:c})=>[c.tag,c.specialty,c.bio,c.language,c.achievement,gameName(c.offer_game||c.game,games)]
      .some(value=>value?.toLocaleLowerCase().includes(term)));
    if (!failed && !loading) count.textContent=visible.length+(visible.length===1?' coach':' coaches')+(cursor?' shown':'');
    results.replaceChildren(...visible.map(entry=>entry.item));
    if (!visible.length && !loading && !failed) {
      const empty=node('li',null,'dir-empty');
      empty.append(art('aegi-think.webp','dir-art'),node('h3','No coaches found'),
        node('p',cursor && term?'No match in the coaches loaded so far. Show more to keep looking.':'Try changing your filters.'),
        action('Clear filters',clear));
      results.append(empty);
    }
    return visible;
  }
  async function loadPage() {
    const token=++load;
    loading=true;
    failed=false;
    more.setAttribute('aria-disabled','true');
    count.textContent='Finding coaches…';
    try {
      const {coaches,next,fees}=await api('browse',cursor?{...filters,cursor}:filters);
      if (token!==load) return;
      if (fees) {
        playerFee=fees.player;
        catalog??=loadGames();
        await catalog;
        if (token!==load) return;
      }
      const added=coaches.map(coach=>({coach,item:card(coach)}));
      for (const c of coaches) {
        if (seen.size>=200 || seen.has(c.language)) continue;
        seen.add(c.language);
        languages.append(new Option(c.language,c.language));
      }
      entries.push(...added);
      cursor=next;
      loading=false;
      const visible=renderResults();
      more.textContent=fees?'Show more':'Load more';
      const moveFocus=document.activeElement===more;
      pager.replaceChildren(...(next?[more]:[]));
      if (moveFocus) (added.find(e=>visible.includes(e))?.item.firstElementChild
        || (next?more:query)).focus();
    } catch(error) {
      if (token!==load) return;
      failed=true;
      count.textContent=error.message || 'Could not load coaches.';
      if (!entries.length) results.replaceChildren();
      more.textContent='Try again';
      pager.replaceChildren(more);
    } finally {
      if (token===load) {
        loading=false;
        more.removeAttribute('aria-disabled');
      }
    }
  }

  function avatar(coach) {
    const colour=coach.mascot ?? (coach.tag===user?.username?mascot:undefined);
    return art(avatarPath(colour),'dir-avatar');
  }
  function openSlots(coach) {
    return (coach.slots||[]).filter(s=>Number.isInteger(s) && s>Date.now()/1000 && !requested.has(coach.id+':'+s));
  }
  function availability(coach,full=false) {
    if (coach.fullyBooked) return node('span','Fully booked','ds-badge gold');
    const next=openSlots(coach)[0];
    const line=node('span',null,next?'dir-next':'ds-muted');
    line.append(icon('calendar'),node('span',next?(full?'Next available · '+when.format(next*1000):
      'Available '+shortDate.format(next*1000)):'No open times'));
    return line;
  }
  function identity(coach,tag) {
    const tagName=tag==='h2'?'div':'span';
    const head=node(tagName,null,'dir-head');
    const who=node(tagName,null,'dir-who');
    who.append(seller(tag,coach),node('small',[gameName(coach.offer_game||coach.game,games),coach.language].filter(Boolean).join(' · ')));
    if (coach.reviewCount) who.append(ratingSummary(coach));
    head.append(avatar(coach),who);
    return head;
  }
  function reliability({unitsCompleted=0,noShows=0}) {
    const line=node('small',unitsCompleted+(unitsCompleted===1?' session':' sessions')+' completed','ds-muted dir-reliability');
    if (noShows) line.append(node('span',' · '),node('span',noShows+(noShows===1?' no-show':' no-shows'),'ds-badge gold'));
    return line;
  }
  function card(coach) {
    const item=node('li');
    const button=action('',()=>showDetail(coach,button),'dir-card ds-card');
    button.dataset.coach=String(coach.id);
    button.append(identity(coach,'strong'),reliability(coach));
    if (coach.achievement) button.append(achievement(coach));
    if (coach.specialty) button.append(node('strong',coach.specialty,'dir-spec'));
    if (coach.bio) button.append(node('span',coach.bio,'dir-excerpt'));
    const bottom=node('span',null,'dir-between');
    const link=node('span','View profile','dir-link');
    link.append(icon('chevron-right'));
    if (coach.price) {
      const from=node('strong','From '+money(coach.price));
      if (playerFee) from.append(node('small',' + '+money(fee(coach.price,playerFee))+' fee'));
      bottom.append(from);
    }
    bottom.append(link);
    button.append(availability(coach),bottom);
    item.append(button);
    return item;
  }

  function showDetail(coach,button) {
    let blocked=false;
    const back=action(pro?'All pros':'All coaches',()=>{
      if (blocked || initialDetail) return openDirectory();
      showList();
      button.focus();
      enter(root,'back');
    },'dir-back','arrow-left');
    const view=node('article',null,'dir-detail');
    const intro=node('div',null,'dir-intro ds-stack');
    const head=identity(coach,'h2');
    const title=head.lastElementChild.firstElementChild;
    title.tabIndex=-1;
    const reliabilityLine=reliability(coach);
    intro.append(head,reliabilityLine);
    if (coach.achievement) intro.append(achievement(coach));
    const line=node('p');
    line.hidden=true;
    const times=node('div',null,'dir-actions');
    times.append(availability(coach,true));
    intro.append(node('h3',coach.specialty),line,times,node('h3','About me'),node('p',coach.bio,'dir-bio'));
    const offers=node('section',null,'offer-list');
    const reviews=node('section',null,'dir-reviews');
    const footer=node('div',null,'dir-sticky');
    const own=user?.username===coach.tag;
    if (user && !own) {
      const safety=reportMenu(api,coach.tag,{targetId:coach.id},value=>{
        blocked=value;
        offers.hidden=footer.hidden=times.hidden=blocked;
      });
      intro.append(safety.menu);
    }
    view.append(intro,offers,reviews);
    function display() {
      root.replaceChildren(back,view,footer);
      title.focus();
    }
    // The avatar travels from the card to the profile while everything else slides in.
    const start=button?.querySelector?.('.dir-avatar')?.getBoundingClientRect();
    display();
    if (start) {
      const [face,...rest]=head.children;
      glide(face,start);
      enter([back,...rest,...[...intro.children].filter(el=>el!==head),offers,reviews,footer],'forward');
    }
    async function loadDetail() {
      offers.replaceChildren(node('p','Loading offers…','ds-skeleton'));
      try {
        const detail=initialDetail || await api('detail',{coachId:coach.id});
        coach={...coach,slots:detail.slots??coach.slots,fullSlots:detail.fullSlots??[],fullyBooked:detail.fullyBooked};
        function waitlist() {
          const joined=detail.waitlisted;
          const state=joined?node('span','On the waitlist','ds-badge success'):availability(coach,true);
          times.replaceChildren(state);
          if (own || (!joined && openSlots(coach).length)) return;
          const error=node('small','','ds-error');
          error.setAttribute('role','alert');
          const toggle=action(joined?'Leave':'Join waitlist',async()=>{
            if (!user) return openAccount();
            toggle.disabled=true;
            try {
              const data=await api(joined?'waitlist_leave':'waitlist_join',{coach:coach.id});
              detail.waitlisted=data.waitlisted;
              waitlist();
              times.querySelector('button')?.focus();
            } catch(e) {error.textContent=e.message;toggle.disabled=false;}
          },'ds-btn ghost');
          times.append(toggle,error);
        }
        waitlist();
        offers.replaceChildren();
        reliabilityLine.replaceWith(reliability(detail));
        const choices=[];
        const paid=detail.payments;
        const unavailable=paid && !detail.payable;
        const bookLabel=f=>'Book · '+money(f.price+fee(f.price,detail.fees.player));
        const focusAreas=[...new Set(detail.offers.flatMap(f=>f.focus))];
        line.textContent=focusAreas.map(label).join(' · ') || gameName(coach.game,games);
        line.hidden=!focusAreas.length && gameName(coach.game,games)===gameName(coach.offer_game||coach.game,games);
        for (const packs of [pro,!pro]) {
          const list=detail.offers.filter(f=>(f.kind==='match_pack')===packs);
          if (!list.length) continue;
          offers.append(node('h3',packs?'Play with a pro':'Coaching offers'));
          for (const f of list) {
            const open=()=>book(coach,f,detail.fees,()=>{display();row.focus();enter(root,'back');},paid);
            const full=detail.ordersFull && (paid?f.kind!=='session':f.kind==='gameplay_review');
            const row=own || unavailable || full?node('div'):action('',open);
            row.className='offer-card ds-card';
            const description=node('span',null,'offer-copy');
            description.append(node('strong',f.title),node('small',kinds[f.kind]+' · '+summary(f,games)));
            if (f.focus.length) description.append(node('small',f.focus.map(label).join(' · ')));
            if (f.description) description.append(node('span',f.description));
            row.append(icon(kindIcons[f.kind]),description);
            if (unavailable) description.append(node('small','Not taking paid bookings yet'));
            row.append(node('strong',full?'Full':paid && !own && !unavailable?bookLabel(f):money(f.price)));
            if (!own && !unavailable && !full) row.append(icon('chevron-right'));
            offers.append(row);
            if (!full) choices.push({f,open});
          }
        }
        if (!detail.offers.length) offers.textContent='No active offers.';
        else if (choices.length && !own && !unavailable) {
          offers.append(node('small','A '+detail.fees.player+'% service fee applies to each offer.'));
          // Prefer the same offer the directory quoted, even on mixed profiles.
          const chosen=choices.find(({f})=>(f.kind==='match_pack')===pro && f.price===coach.price && f.game===coach.offer_game &&
            (!filters.kind || f.kind===filters.kind) && (!filters.format || f.format===filters.format) &&
            (!filters.focus || f.focus.includes(filters.focus))) || choices[0];
          footer.append(node('small',chosen.f.title+' · '+money(chosen.f.price)+' + '+money(fee(chosen.f.price,detail.fees.player))+' fee'),
            action(paid?bookLabel(chosen.f):'Book a session',chosen.open,'ds-btn primary'));
        }
        reviews.append(node('h3','Player reviews'),ratingSummary(detail));
        const more=action('More reviews',async()=>{
          more.disabled=true;
          error.textContent='';
          try {
            const page=await api('detail',{coachId:coach.id,reviewCursor:next});
            appendReviews(page);
          } catch(e) { error.textContent=e.message; }
          finally { more.disabled=false; }
        },'ds-btn ghost');
        const error=node('p','','ds-error');
        error.setAttribute('role','alert');
        let next;
        function appendReviews(page) {
          for (const r of page.reviews) {
            reviews.append(node('strong',r.tag+' · '+r.rating+' ★'));
            if (r.text) reviews.append(node('p',r.text));
          }
          next=page.nextReview;
          more.hidden=!next;
          reviews.append(error,more);
        }
        appendReviews(detail);
      } catch(error) {
        const alert=node('p',error.message,'ds-error');
        alert.setAttribute('role','alert');
        offers.replaceChildren(alert,action('Try again',loadDetail));
      }
    }
    loadDetail();
  }

  function book(coach,f,fees,back,paid) {
    const form=node('form',null,'dir-request');
    const amount=fee(f.price,fees.player);
    const review=f.kind==='gameplay_review';
    const noSlot=paid?f.kind!=='session':review;
    const submit=node('button',paid?'Continue to checkout':'Request booking','ds-btn primary');
    submit.type='submit';
    submit.disabled=!noSlot;
    const title=node('h2','Book a session');
    title.tabIndex=-1;
    const mini=node('div',null,'dir-head ds-card');
    const who=node('div',null,'dir-who');
    who.append(seller('strong',coach),node('strong',f.title),node('small',summary(f,games)));
    mini.append(avatar(coach),who);
    const choose=node('div',null,'dir-times ds-stack');
    const bill=node('section',null,'dir-bill ds-stack');
    form.append(action('Back to profile',back,'dir-back','arrow-left'),title,mini,choose,bill);
    if (paid && noSlot) {
      choose.append(node('h3',review?'Share your gameplay':'Schedule after purchase'),
        node('p',review?'Send your recording link from My bookings after payment.':'Arrange times with the coach in My bookings.'));
    } else if (review) {
      choose.append(node('h3','Share your gameplay'),node('p','No time slot needed. Once the coach accepts, open My bookings and send your YouTube, Twitch or Google Drive recording link.'));
    } else {
      choose.append(node('h3','Select a time'));
      const days=slotDays(bookingTimes(openSlots(coach),coach.fullSlots),f.valid_days);
      if (!days.size) choose.append(node('p','No open times in this period. Check back later.'));
      else {
        const hint=node('small');
        const date=select(Array.from(days.keys(),key=>[key,key]));
        const slots=node('fieldset',null,'dir-choices');
        choose.append(hint,field('Date',date),slots);
        function showTimes() {
          submit.disabled=true;
          const times=days.get(date.value);
          hint.textContent='Times in your local timezone ('+timezone(new Date(times[0]*1000))+')';
          const count=times.filter(s=>!coach.fullSlots.includes(s)).length;
          slots.replaceChildren(node('legend','Available ('+count+(count===1?' slot)':' slots)')));
          const labels=times.map(s=>time.format(s*1000));
          const changesOffset=timezone(new Date(times[0]*1000))!==timezone(new Date(times.at(-1)*1000));
          times.forEach((s,i)=>{
            const choice=node('label',null,'dir-choice');
            const input=Object.assign(node('input'),{type:'radio',name:'dir-slot',value:String(s)});
            input.disabled=coach.fullSlots.includes(s);
            input.onchange=()=>{submit.disabled=input.disabled;};
            const text=labels[i]+(changesOffset?' '+timezone(new Date(s*1000)):'');
            const display=node('span',text+(input.disabled?' · Full':''),'ds-chip');
            display.append(icon('check'));
            choice.append(input,display);
            slots.append(choice);
          });
        }
        date.onchange=showTimes;
        showTimes();
      }
    }
    if (f.kind==='match_pack') choose.append(node('p','Play on your own accounts. Account sharing and boosting are not allowed.'));
    const line=(text,value,cls='')=>{
      const row=node('div',null,'dir-between '+cls);
      row.append(node('span',text),node('strong',money(value)));
      return row;
    };
    const service=line('Aegis service fee ('+fees.player+'%)',amount);
    const hint=node('small','The service fee is '+fees.player+'% of the offer price, rounded to the nearest rupee.');
    hint.id='fee-info';
    hint.hidden=true;
    const info=action('',()=>{
      hint.hidden=!hint.hidden;
      info.setAttribute('aria-expanded',String(!hint.hidden));
    },'dir-info');
    info.append(icon('info'));
    info.title=hint.textContent;
    info.setAttribute('aria-label','How the service fee is calculated');
    info.setAttribute('aria-expanded','false');
    info.setAttribute('aria-controls',hint.id);
    service.firstElementChild.append(info);
    const note=node('div',null,'ds-aegi');
    note.append(art('aegi.webp'),node('div',paid?'Opening checkout doesn’t reserve a slot.':'No payment is taken yet. Your request will be sent to the coach for approval.','ds-bubble'));
    const message=node('div',null,'dir-message ds-error');
    message.setAttribute('role','alert');
    bill.append(node('h3','Price breakdown'),line('Offer price',f.price),service,hint,
      line('Total',f.price+amount,'dir-total'),note,message,submit);
    root.replaceChildren(form);
    title.focus();
    enter(root,'forward');
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      if (!user) return message.replaceChildren(action('Sign in to book',()=>openAccount()));
      const slot=noSlot?null:Number(form.elements['dir-slot'].value);
      const controls=form.querySelectorAll('input:enabled,select,.dir-back,button[type=submit]');
      controls.forEach(control=>control.disabled=true);
      message.textContent='';
      try {
        if (paid) {
          const {checkout}=await import('./checkout.js');
          return await checkout({api,mode:paid,tag:coach.tag,offer:f,slot,form,message,openRequests,
            restore:()=>controls.forEach(control=>control.disabled=false)});
        }
        const {id}=await api('request',{coachId:coach.id,offerId:f.id,revision:f.revision,slot});
        if (slot) requested.add(coach.id+':'+slot);
        if (form.isConnected) sent(id,coach.tag);
      } catch(error) {
        message.textContent=error.message;
        controls.forEach(control=>control.disabled=false);
      }
    };
  }

  function sent(id,tag) {
    const done=node('section',null,'dir-done brand-moment');
    const celebration=node('div',null,'dir-celebrate');
    celebration.append(art('aegi-cheer.webp','dir-art'),icon('check'));
    const title=node('h2','Booking request sent!');
    title.tabIndex=-1;
    const steps=node('ol',null,'dir-timeline');
    const first=node('li','Request sent');
    first.append(icon('check'));
    const pending=node('li','Coach response');
    pending.setAttribute('aria-current','step');
    steps.append(first,pending,node('li','Session confirmed'));
    done.append(celebration,title,node('p','Your request is pending. '+tag+' needs to approve it before your session is confirmed.'),steps,
      alertNudge(api,user.username,'Get an alert when '+tag+' answers.'),
      action('View request',()=>openRequests(id),'ds-btn primary'),action('Explore more coaches',()=>{
        if (host) host.dataset.directory='coach';
        openDirectory();
      }));
    root.replaceChildren(done);
    title.focus();
    enter(root,'up');
    cheer(celebration.firstElementChild);
    success();
  }
  if (initialDetail) showDetail({...initialDetail.profile,...initialDetail});
  else {
    showList();
    search({});
  }
  return ()=>{++load;desktop?.removeEventListener('change',placeFilters);};
}
