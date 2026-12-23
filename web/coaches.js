import {mountPublicProfile} from './pro-profile.js';
import {createBooking,createRequestSent} from './booking.js';
import {kinds,formats,focuses,money,fee,icon,label,gameName,firstOpening,needsTime,avatarPath,coachTitle} from './offers.js';
import {enter,cheer} from './motion.js';
import {success} from './haptics.js';
import {alertNudge} from './alerts.js';
import {marketplaceNav} from './explore.js';

const shortDate=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short'});
// The API reports only text. These are its and checkout's messages for a time that was taken or removed.
const slotGone=/already booked|just booked|booked a moment|fully booked|no longer free|open time within/;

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

export function mountDirectory(root,{api,user,mascot,openAccount,openApplication,openRequests,openDirectory,onExplore,nav,initialDetail,initialCoach,initialGame,initialKind,pendingBooking,signInToBook,signInFromList,directoryReturn}) {
  // Explore uses the compact list with its own header. Training keeps the older shell.
  const carbon=Boolean(onExplore && nav);
  const portraits=new Map();
  let paid=null;
  const requested=new Set();
  let leaveProfile, leaveBooking;
  const host=root.closest?.('[data-directory]');
  let pro=host?.dataset.directory==='pro';
  let filters={}, games=[], catalog, entries=[], playerFee=0;
  let load=0, cursor=null, loading=false, failed=false;
  root.classList.add('directory');

  const heading=node('h2',null,carbon?'dir-heading':'ds-title');
  const top=node(carbon?'header':'div',null,'dir-top');
  const listState=()=>({filters:{...filters},query:query.value});
  function changeMode(value) {
    pro=value;
    if (host) host.dataset.directory=pro?'pro':'coach';
    setMode();
    reset();
  }
  const switchMode=action('',()=>{changeMode(!pro);focusFilters();},'text-link');
  const tabs=node('div',null,'dir-tabs');
  const [coachTab,proTab]=[['Find a coach',false],['Play with a pro',true]].map(([text,value])=>
    action(text,()=>{if (pro!==value) changeMode(value);},'dir-tab'));
  let menu, mainNav;
  if (carbon) {
    // Only resume a protected destination after successful sign-in. Close returns to this list.
    const member=next=>user?next:()=>signInFromList(listState(),next);
    const back=action('',()=>nav.explore(),'dir-back');
    back.setAttribute('aria-label','Back to Explore');
    back.append(icon('arrow-left'));
    const logo=node('span',null,'dir-logo');
    logo.append(Object.assign(art('logo.webp'),{alt:'Aegis'}));
    const account=action(user?'@'+user.username:'Sign in',user?nav.profile:member(),'dir-account');
    menu=node('details',null,'dir-menu');
    const summary=node('summary');
    summary.setAttribute('aria-label','More options');
    summary.append(icon('more'));
    const popover=node('div',null,'dir-popover');
    popover.append(action(coachTitle(user?.pro),member(()=>openApplication()),''),
      Object.assign(node('a','Training'),{href:'?training'}));
    menu.append(summary,popover);
    menu.addEventListener('keydown',event=>{
      if (event.key!=='Escape' || !menu.open) return;
      event.preventDefault();
      menu.open=false;
      summary.focus();
    });
    menu.addEventListener('focusout',event=>{
      if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open=false;
    });
    top.append(back,logo,account,menu);
    tabs.append(coachTab,proTab);
    mainNav=marketplaceNav('Explore',{explore:nav.explore,recruit:member(nav.recruit),
      bookings:member(nav.bookings),inbox:member(nav.inbox),profile:member(nav.profile)});
  } else {
    const links=node('div',null,'dir-actions');
    links.append(action('My bookings',()=>openRequests(),'text-link','calendar'),
      action(coachTitle(user?.pro),()=>openApplication(),'text-link'),switchMode);
    top.append(heading,links);
  }
  function closeOutside(event) {
    if (menu.open && !menu.contains(event.target)) menu.open=false;
  }
  // The compact page styles apply only while the list itself is on screen.
  function setListOpen(on) {
    if (!carbon) return;
    root.classList.toggle('carbon-directory',on);
    root.closest?.('#home')?.classList.toggle('directory-open',on);
    document[on?'addEventListener':'removeEventListener']('pointerdown',closeOutside);
    if (on) return;
    menu.open=false;
    if (dialog.open) dialog.close();
  }

  const query=Object.assign(node('input',null,'ds-input'),{type:'search',placeholder:'Search coaches'});
  query.setAttribute('aria-label','Search coaches by name, game or specialty');
  query.addEventListener('input',()=>renderResults());
  const searchBox=node('div',null,'dir-search');
  searchBox.append(icon('search'),query);
  const searchRow=node('div',null,'dir-search-row');
  const gamesRow=node('div',null,'dir-games');
  const chips=new Map();
  gamesRow.setAttribute('role','group');
  gamesRow.setAttribute('aria-label','Game');
  const game=select([['','All games']]);
  game.id='dir-game';
  const kind=node('select');
  function setMode() {
    heading.textContent=pro?'Play with a pro':carbon?'Find a coach':'Find your coach';
    coachTab.setAttribute('aria-pressed',String(!pro));
    proTab.setAttribute('aria-pressed',String(pro));
    switchMode.textContent=pro?'Find your coach':'Play with a pro';
    kind.replaceChildren();
    if (!pro) kind.append(new Option('All coaching',''));
    for (const [value,text] of Object.entries(kinds)) {
      if (pro===(value==='match_pack')) kind.append(new Option(text,value));
    }
  }
  setMode();
  function gameChip(slug,name) {
    const chip=action(carbon && slug==='counter-strike-2'?'CS2':name,()=>{
      game.value=slug;
      search({...filters,game:slug});
    },'ds-chip');
    chip.value=slug;
    chip.setAttribute('aria-pressed',String(!slug));
    chips.set(slug,chip);
    gamesRow.append(chip);
  }
  function selectGame() {
    const slug=filters.game||'';
    game.value=slug;
    for (const [value,chip] of chips) chip.setAttribute('aria-pressed',String(value===slug));
    const active=chips.get(slug);
    if (carbon && active && gamesRow.scrollWidth>gamesRow.clientWidth) {
      const left=active.offsetLeft, right=left+active.offsetWidth;
      if (left<gamesRow.scrollLeft || right>gamesRow.scrollLeft+gamesRow.clientWidth)
        gamesRow.scrollLeft=left-16;
    }
  }
  gameChip('','All games');
  async function loadGames() {
    try {
      games=(await api('games')).games;
      for (const g of games) {
        game.append(new Option(g.name,g.slug));
        gameChip(g.slug,g.name);
      }
      selectGame();
    } catch {
      const retry=action('Retry games',()=>{
        retry.remove();
        catalog=loadGames().then(()=>{
          entries=entries.map(entry=>listing(entry.coach));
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
  // The chips control the same value as the keyboard-accessible game picker.
  const minimum=field('Min price (₹)',min), maximum=field('Max price (₹)',budget);
  const formatField=field('Format',format), focusField=field('Focus',focus);
  const pairs=carbon?[minimum,maximum,formatField,focusField]:[maximum,formatField,focusField,minimum];
  if (carbon) for (const pair of pairs) pair.classList.add('dir-half');
  form.append(field('Game',game),field('Offer kind',kind),field('Language (exact)',language),
    ...pairs,field('Sort by',sort),languages,actions);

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
  },carbon?'ds-btn dir-filter':'ds-btn','sliders');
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
  const beta=node('span','Free during beta','dir-beta');
  beta.hidden=true;
  const summaryRow=node('div',null,'dir-summary');
  if (carbon) summaryRow.append(count,beta);
  right.append(carbon?summaryRow:count,results,pager);
  const layout=node('div',null,'dir-layout');
  layout.append(column,right);
  function showList() {
    root.replaceChildren(...(carbon?[top,heading,tabs,searchRow,gamesRow,layout,dialog,mainNav]:
      [top,searchRow,gamesRow,layout,dialog]));
    setListOpen(true);
  }
  function reset() {
    form.reset();
    query.value='';
    if (dialog.open) dialog.close();
    search({});
  }
  function focusFilters() {
    (desktop && !desktop.matches?query:game).focus();
  }
  function clear() {
    reset();
    focusFilters();
  }
  function search(values) {
    filters=values;
    if (!filters.game) delete filters.game;
    if (pro) filters.kind='match_pack';
    kind.value=filters.kind||'';
    selectGame();
    const active=Object.keys(filters).filter(k=>k!=='game' && !(pro && k==='kind')).length;
    filterButton.lastElementChild.textContent=active?'Filters ('+active+')':'Filters';
    entries=[];
    cursor=null;
    results.replaceChildren(node('li',null,'ds-skeleton'),node('li',null,'ds-skeleton'));
    pager.replaceChildren();
    loadPage();
  }
  function listing(coach) {
    const slug=coach.offer_game||coach.game;
    const text=[coach.tag,coach.specialty,coach.bio,coach.language,coach.achievement,gameName(slug,games),
      slug==='counter-strike-2'?'CS2':''].join('\n').toLocaleLowerCase();
    return {coach,item:card(coach),text};
  }
  function renderResults() {
    if (loading && !entries.length) return;
    const term=query.value.trim().toLocaleLowerCase();
    const visible=term?entries.filter(entry=>entry.text.includes(term)):entries;
    const label=carbon && pro?(visible.length===1?' Pro':' Pros'):(visible.length===1?' coach':' coaches');
    if (!failed && !loading) count.textContent=visible.length+label+(cursor?' shown':'');
    results.replaceChildren(...visible.map(entry=>entry.item));
    if (!visible.length && !loading && !failed) {
      const empty=node('li',null,'dir-empty');
      empty.append(art('aegi-think.webp','dir-art'),node('h3',carbon && pro?'No Pros found':'No coaches found'),
        node('p',cursor && term?'No match in the results loaded so far. Show more to keep looking.':'Try changing your filters.'),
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
      const {coaches,next,fees,payments}=await api('browse',cursor?{...filters,cursor}:filters);
      if (token!==load) return;
      // Later pages may leave out the payment mode.
      if (!cursor || payments!==undefined) paid=payments;
      beta.hidden=Boolean(paid);
      if (fees) {
        playerFee=fees.player;
        catalog??=loadGames();
        await catalog;
        if (token!==load) return;
      }
      const added=coaches.map(listing);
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
    let colour=coach.mascot ?? (coach.tag===user?.username?mascot:undefined);
    if (carbon && !colour) {
      // Keep the same fallback when the list is filtered or its cards are rebuilt.
      if (!portraits.has(coach.id)) portraits.set(coach.id,['yellow','orange','blue'][portraits.size%3]);
      colour=portraits.get(coach.id);
    }
    return art(avatarPath(colour),'dir-avatar');
  }
  function openSlots(coach) {
    const now=Date.now()/1000;
    return (coach.slots||[]).filter(s=>Number.isInteger(s) && s>now && (!requested.size || !requested.has(coach.id+':'+s)));
  }
  function availability(coach) {
    if (coach.fullyBooked) return node('span','Fully booked','ds-badge gold');
    const next=openSlots(coach)[0];
    const line=node('span',null,next?'dir-next':'ds-muted');
    line.append(icon('calendar'),node('span',next?'Available '+shortDate.format(next*1000):'No open times'));
    return line;
  }
  function identity(coach) {
    const head=node('span',null,'dir-head');
    const who=node('span',null,'dir-who');
    who.append(seller('strong',coach),node('small',[gameName(coach.offer_game||coach.game,games),coach.language].filter(Boolean).join(' · ')));
    if (coach.reviewCount) who.append(ratingSummary(coach));
    head.append(avatar(coach),who);
    return head;
  }
  function reliability({unitsCompleted=0,noShows=0}) {
    const line=node('small',unitsCompleted+(unitsCompleted===1?' session':' sessions')+' completed','ds-muted dir-reliability');
    if (noShows) line.append(node('span',' · '),node('span',noShows+(noShows===1?' no-show':' no-shows'),'ds-badge gold'));
    return line;
  }
  function priceLine(coach,cls) {
    const from=node('strong','From '+money(coach.price),cls);
    if (playerFee) from.append(node('small',' + '+money(fee(coach.price,playerFee))+' fee'));
    return from;
  }
  function compactRow(coach) {
    const who=node('span',null,'dir-who');
    const byline=node('span',null,'dir-byline');
    byline.append(seller('strong',coach));
    if (coach.reviewCount) byline.append(ratingSummary(coach));
    who.append(byline,node('small',[gameName(coach.offer_game||coach.game,games),coach.language].filter(Boolean).join(' · '),'dir-meta'));
    if (coach.specialty) who.append(node('strong',coach.specialty,'dir-spec'));
    who.append(reliability(coach));
    if (paid && coach.price) who.append(priceLine(coach,'dir-price'));
    const bottom=node('span',null,'dir-between');
    bottom.append(availability(coach),profileLink());
    return [avatar(coach),who,bottom];
  }
  function profileLink() {
    const link=node('span','View profile','dir-link');
    link.append(icon('chevron-right'));
    return link;
  }
  function card(coach) {
    const item=node('li');
    const button=action('',()=>showDetail(coach,button),carbon?'dir-card':'dir-card ds-card');
    button.dataset.coach=String(coach.id);
    if (carbon) {
      button.append(...compactRow(coach));
      item.append(button);
      return item;
    }
    button.append(identity(coach),reliability(coach));
    if (coach.achievement) button.append(achievement(coach));
    if (coach.specialty) button.append(node('strong',coach.specialty,'dir-spec'));
    if (coach.bio) button.append(node('span',coach.bio,'dir-excerpt'));
    const bottom=node('span',null,'dir-between');
    if (coach.price) bottom.append(priceLine(coach));
    bottom.append(profileLink());
    button.append(availability(coach),bottom);
    item.append(button);
    return item;
  }

  // A pro may also sell coaching. Keep the offer quoted by the originating list selected.
  function matchesQuote(coach,f) {
    return (f.kind==='match_pack')===pro && f.price===coach.price && f.game===coach.offer_game &&
      (!filters.kind || f.kind===filters.kind) && (!filters.format || f.format===filters.format) &&
      (!filters.focus || f.focus.includes(filters.focus));
  }
  function showDetail(coach,button) {
    const home=root.closest('#home'), previousTitle=document.title;
    let dispose, current=0;
    const scroll=window.scrollY||0;
    setListOpen(false);
    const origin=button?listState():directoryReturn;
    function leave() {
      ++current;
      dispose?.();
      dispose=null;
      leaveProfile=null;
      home?.classList.remove('pro-open','coach-open');
      document.title=previousTitle;
    }
    function back(blocked=false) {
      leave();
      if (!origin) return initialCoach && onExplore?onExplore():openDirectory();
      showList();
      // Signing in remounts the directory. Fetch the list with the new viewer's permissions.
      if (blocked || !button) {
        restore();
        search(filters);
        query.focus();
        return;
      }
      button.focus({preventScroll:carbon});
      if (carbon) window.scrollTo(0,scroll);
      enter(root,'back');
    }
    const read=()=>api('detail',{coachId:coach.id});
    function seller(data) {
      return {...coach,...data.profile,slots:data.slots,fullSlots:data.fullSlots||[],fullyBooked:data.fullyBooked};
    }
    function available(data,offer) {
      return needsTime(offer,data.payments)
        ? firstOpening(openSlots(seller(data)),offer.valid_days)!==null
        : !data.ordersFull;
    }
    function begin(data,offer,slot) {
      leave();
      const reload=(fresh,message)=>loadProfile(offer.id,fresh,message);
      book(seller(data),offer,data.fees,()=>reload(),data.payments,slot,reload,origin);
    }
    function display(data,selected,message) {
      const provider=seller(data);
      const panel=node('div');
      dispose?.();
      root.replaceChildren(panel);
      home?.classList.remove('pro-open','coach-open');
      home?.classList.add(provider.pro?'pro-open':'coach-open');
      document.title='Aegis · '+provider.tag;
      window.scrollTo(0,0);
      const quoted=data.offers.find(f=>matchesQuote(provider,f));
      dispose=mountPublicProfile(panel,{
        api,user,coach:provider,detail:data,games,initialOfferId:selected??quoted?.id,
        openSlots:()=>openSlots(provider),onBack:back,
        onAvailability:()=>openApplication('availability'),
        onSignIn:offerId=>signInToBook(provider,{profileOnly:true,id:offerId},origin),
        async onContinue(offer,canContinue) {
          // Availability and terms can change while the player reads the profile.
          const fresh=await read();
          if (!panel.isConnected || !canContinue()) return;
          const updated=fresh.offers.find(f=>f.id===offer.id);
          if (fresh.profile.pro!==provider.pro || !updated || updated.revision!==offer.revision || fresh.fees.player!==data.fees.player ||
              fresh.payments!==data.payments || (fresh.payments && !fresh.payable)) {
            return display(fresh,updated?.id,'This offer changed. Check the latest details before continuing.');
          }
          if (!available(fresh,updated)) {
            return display(fresh,updated.id,'Availability changed. Check the latest openings.');
          }
          begin(fresh,updated,null);
        },
      });
      if (message) {
        const notice=node('p',message,'pro-update');
        notice.setAttribute('role','alert');
        panel.querySelector('header')?.after(notice);
      }
    }
    async function loadProfile(selected,provided,message) {
      const token=++current;
      leaveProfile=leave;
      const loading=node('p','Opening profile…','ds-skeleton');
      root.replaceChildren(action('Back',()=>back(),'dir-back','arrow-left'),loading);
      try {
        const data=provided || await read();
        if (token!==current || !loading.isConnected) return;
        const resume=pendingBooking;
        pendingBooking=null;
        if (resume && !resume.profileOnly && user && user.username!==data.profile.tag && (!data.payments || data.payable)) {
          const offer=data.offers.find(f=>f.id===resume.id && f.revision===resume.revision);
          if (offer && available(data,offer)) {
            return begin(data,offer,resume.slot);
          }
        }
        display(data,selected??resume?.id,message || (resume && !resume.profileOnly?'Check the latest offer and availability before continuing.':''));
      } catch (error) {
        if (token!==current || !root.isConnected) return;
        leave();
        const note=node('p',error.message,'ds-error');
        note.setAttribute('role','alert');
        root.replaceChildren(action('Back',()=>back(),'dir-back','arrow-left'),note,
          action('Try again',()=>loadProfile(selected)));
        root.lastElementChild.focus();
      }
    }
    loadProfile(null,initialDetail);
  }
  // reload opens the profile again, with the given detail or a new copy from the server.
  function book(coach,f,fees,back,paid,preferredSlot,reload,origin,notice) {
    const home=root.closest('#home'), previousTitle=document.title;
    const noSlot=!needsTime(f,paid), slots=openSlots(coach);
    let stale=false;
    const leave=()=>{
      leaveBooking=null;
      home?.classList.remove('booking-open');
      document.title=previousTitle;
    };
    const {form,title,submit,message}=createBooking({
      coach,offer:f,fees,games,paid,openSlots:slots,
      preferredSlot:slots.includes(preferredSlot)?preferredSlot:null,
      // The cached profile still lists a time the server just refused.
      back:()=>{leave();if (stale) reload(); else back();},
    });
    leaveBooking=leave;
    home?.classList.add('booking-open');
    document.title='Aegis · Book with '+coach.tag;
    root.replaceChildren(form);
    title.focus({preventScroll:true});
    window.scrollTo(0,0);
    enter(root,'fade');
    if (notice) message.textContent=notice;
    form.addEventListener('change',()=>message.replaceChildren());
    // Day buttons replace the times without a change event. Drop a sign-in link for the old time.
    form.addEventListener('click',event=>{if (event.target.closest('.bk-day')) message.replaceChildren();});
    function pause() {
      const controls=form.querySelectorAll('input:enabled,select:enabled,button:enabled');
      controls.forEach(control=>control.disabled=true);
      return ()=>controls.forEach(control=>control.disabled=false);
    }
    // reason keeps the original refusal if refreshing itself fails.
    function showProblem(text,reason=text) {
      message.textContent=text;
      if (!noSlot && slotGone.test(reason)) {
        stale=true;
        message.append(' ',action('Refresh times',()=>refresh(reason)));
      }
      message.scrollIntoView({block:'nearest'});
    }
    async function refresh(reason) {
      const restore=pause();
      try {
        const fresh=await api('detail',{coachId:coach.id});
        if (!form.isConnected) return;
        const offer=fresh.offers.find(o=>o.id===f.id);
        const updated={...coach,...fresh.profile,slots:fresh.slots,fullSlots:fresh.fullSlots||[],fullyBooked:fresh.fullyBooked};
        const changed=!offer || offer.revision!==f.revision || fresh.fees.player!==fees.player ||
          fresh.payments!==paid || (paid && !fresh.payable) || user?.username===updated.tag;
        leave();
        if (changed) return reload(fresh,'This offer changed. Check the latest details before continuing.');
        if (firstOpening(openSlots(updated),offer.valid_days)===null) return reload(fresh,reason+' No other times are open.');
        book(updated,offer,fresh.fees,()=>reload(),paid,null,reload,origin,reason+' Times refreshed. Choose another time.');
      } catch(error) {
        if (!form.isConnected) return;
        restore();
        showProblem(error.message,reason);
      }
    }
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      const chosen=form.querySelector('input[name=dir-slot]:checked:enabled');
      if (!noSlot && !chosen) return;
      const slot=noSlot?null:Number(chosen.value);
      if (!user) {
        const sign=action('Sign in to book',()=>signInToBook
          ?signInToBook(coach,{id:f.id,revision:f.revision,slot},origin):openAccount());
        message.replaceChildren(sign);
        sign.focus();
        return;
      }
      message.replaceChildren();
      const restore=pause();
      try {
        if (paid) {
          const {checkout}=await import('./checkout.js');
          if (!form.isConnected) return;
          return await checkout({api,mode:paid,tag:coach.tag,offer:f,slot,form,message,openRequests,restore:()=>{
            restore();
            // Checkout writes its result right after this call.
            queueMicrotask(()=>{if (form.isConnected && message.textContent) showProblem(message.textContent);});
          }});
        }
        const {id}=await api('request',{coachId:coach.id,offerId:f.id,revision:f.revision,slot});
        if (slot) requested.add(coach.id+':'+slot);
        if (form.isConnected) {
          leave();
          sent(id,coach,f,fees,slot);
        }
      } catch(error) {
        if (!form.isConnected) return;
        restore();
        showProblem(error.message);
      }
    };
  }

  function sent(id,coach,offer,fees,slot) {
    const home=root.closest('#home'), previousTitle=document.title;
    const leave=()=>{
      leaveBooking=null;
      home?.classList.remove('sent-open');
      document.title=previousTitle;
    };
    function explore() {
      leave();
      if (host) host.dataset.directory=offer.kind==='match_pack'?'pro':'coach';
      openDirectory();
    }
    const {screen,title,mascot:aegi}=createRequestSent({
      coach,offer,slot,games,total:offer.price+fee(offer.price,fees.player),
      nudge:alertNudge(api,user.username,'Get an alert when '+coach.tag+' answers.'),
      onClose() {
        if (!onExplore) return explore();
        leave();
        onExplore();
      },
      onView() {
        leave();
        openRequests(id);
      },
      onExplore:explore,
    });
    leaveBooking=leave;
    home?.classList.add('sent-open');
    document.title='Aegis · Request sent';
    root.replaceChildren(screen);
    title.focus({preventScroll:true});
    window.scrollTo(0,0);
    enter(root,'fade');
    cheer(aegi);
    success();
  }
  if (initialGame) filters.game=initialGame;
  if (initialKind && !pro) filters.kind=initialKind;
  if (directoryReturn) {
    filters={...directoryReturn.filters};
    query.value=directoryReturn.query;
    restore();
  }
  const opening=initialDetail?.profile || initialCoach;
  if (opening) {
    const token=++load;
    root.textContent='Opening profile…';
    catalog=loadGames();
    catalog.then(()=>{if (token===load) showDetail(opening);});
  } else {
    showList();
    search(filters);
  }
  return ()=>{++load;setListOpen(false);leaveProfile?.();leaveBooking?.();desktop?.removeEventListener('change',placeFilters);};
}
