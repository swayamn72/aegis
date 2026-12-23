import {money,fee,gameName} from './offers.js';

const legacy=new Set(['tactical-fps','battle-royale','moba','fighting','sports','racing','card-battler']);
const roles={entry:'Entry',support:'Support',flex:'Flex',shotcaller:'Shotcaller'};
const ranks={new:'New',mid:'Mid',high:'High',top:'Top'};
const times=['Mornings','Afternoons','Evenings','Late'];
const avatars=['aegi-play.webp','aegi-orange.webp','aegi-red.webp','aegi-yellow.webp'];
const blank={query:'',budget:'',verified:false,open:false,post:'',role:'',rank:''};
const IST=19800;
const slotTime=new Intl.DateTimeFormat('en-IN',{
  weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata',
});

const paths={
  search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9.5 16.5L16 16',
  game:'M7 7h10a5 5 0 0 1 4.8 5.6l-.6 4.2a2.4 2.4 0 0 1-4.2 1.2L15 15.500H9L7 18a2.400 2.400 0 0 1-4.200-1.200l-.6-4.200A5 5 0 0 1 7 7Zm1 3v3m-1.500-1.500h3m5.500-.5h.01m2 1.500h.01',
  down:'m6 9 6 6 6-6',
  right:'m9 6 6 6-6 6',
  out:'M6 18 18 6M8 6h10v10',
  sliders:'M3 6h10m4 0h4M3 12h3m4 0h11M3 18h10m4 0h4M15 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM8 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm7 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  pin:'M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11Zm0-13.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z',
  plus:'M12 4v16M4 12h16',
  close:'M6 6l12 12M6 18 18 6',
  compass:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm4 5-2.500 5.500L8 16l2.500-5.500Z',
  users:'M9 4.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM2.500 20v-1a4.500 4.500 0 0 1 4.500-4.500h4a4.500 4.500 0 0 1 4.500 4.500v1ZM16 5a3.500 3.500 0 0 1 0 6.500m2 3a4.500 4.500 0 0 1 3.500 4.500v1H19',
  calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 6h18M8 3v4m8-4v4',
  mail:'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm-.5 1.500L12 13l8.500-6.500',
  user:'M12 3.500a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.500 21v-1a5 5 0 0 1 5-5h5a5 5 0 0 1 5 5v1Z',
};

function svg(box,cls,...shapes) {
  const ns='http://www.w3.org/2000/svg';
  const image=document.createElementNS(ns,'svg');
  image.setAttribute('viewBox',box);
  image.setAttribute('class',cls);
  image.setAttribute('aria-hidden','true');
  for (const d of shapes) {
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',d);
    image.append(path);
  }
  return image;
}
const icon=name=>svg('0 0 24 24','xp-icon',paths[name]);

function el(tag,cls,...children) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  node.append(...children.filter(child=>child!=null && child!==''));
  return node;
}
function button(cls,click,...children) {
  const node=el('button',cls,...children);
  node.type='button';
  node.addEventListener('click',click);
  return node;
}
function picture(name,cls,size) {
  return Object.assign(el('img',cls),{src:'./'+name,alt:'',width:size,height:size,decoding:'async'});
}
function select(options) {
  const node=el('select');
  for (const [value,text] of options) node.append(new Option(text,value));
  return node;
}

function duration(units) {
  if (!Number.isInteger(units) || units<1) return '';
  return units===1?'60 min':units+' × 60 min';
}
function openSlots(coach) {
  if (coach.fullyBooked) return [];
  return (coach.slots||[]).filter(s=>Number.isInteger(s) && s>Date.now()/1000).sort((a,b)=>a-b);
}
const slotDay=seconds=>Math.floor((seconds+IST)/86400);
function isTonight(seconds) {
  return slotDay(seconds)===slotDay(Date.now()/1000) && (seconds+IST)%86400>=17*3600;
}
function availability(coach) {
  if (coach.fullyBooked) return 'Fully booked';
  const open=openSlots(coach);
  if (!open.length) return 'No open times';
  if (open.some(isTonight)) return 'Available tonight';
  const days=slotDay(open[0])-slotDay(Date.now()/1000);
  if (days===0) return 'Available today';
  if (days===1) return 'Available tomorrow';
  return 'Next: '+slotTime.format(open[0]*1000)+' IST';
}

export function tryoutTitle(post) {
  if (post.headline) return post.headline;
  const wanted=(post.roles||[]).map(role=>roles[role]||role).join(' / ') || 'Player';
  return wanted+(post.kind==='need_team'?' looking for a team':' needed');
}

export function marketplaceNav(active,{explore,recruit,bookings,inbox,profile}) {
  const nav=el('nav','xp-nav');
  nav.setAttribute('aria-label','Main');
  for (const [text,name,click] of [
    ['Explore','compass',explore],['Recruit','users',recruit],['Bookings','calendar',bookings],
    ['Inbox','mail',inbox],['Profile','user',profile],
  ]) {
    const item=button('',click,icon(name),el('span',null,text));
    if (text===active) item.setAttribute('aria-current','page');
    if (text==='Inbox') item.dataset.inbox='';
    nav.append(item);
  }
  return nav;
}

// Keep the button name stable. Explore needs only the account's activity flag.
function inboxNotice(nav,active) {
  const item=nav.querySelector('[data-inbox]');
  item.querySelector('.xp-inbox-activity')?.remove();
  item.removeAttribute('aria-description');
  if (!active) return;
  item.setAttribute('aria-description','Pending requests or unread chats');
  const dot=document.createElementNS('http://www.w3.org/2000/svg','circle');
  for (const [key,value] of Object.entries({class:'xp-inbox-activity',cx:19.5,cy:5,r:3.5})) dot.setAttribute(key,value);
  item.querySelector('svg').append(dot);
}

// A push or a return from another tab may change the dot. Never load the
// conversation or replace the current screen to refresh it.
export function watchInbox(nav,api,username,active) {
  inboxNotice(nav,active);
  let revision=0;
  async function refresh() {
    if (document.hidden) return;
    const current=++revision;
    try {
      const me=await api('me');
      if (current===revision) inboxNotice(nav,me?.username===username && me?.inboxActivity);
    } catch { /* Keep the last known state while offline. */ }
  }
  function message({data}) {
    if (data?.inboxChanged===true) refresh();
  }
  document.addEventListener('visibilitychange',refresh);
  navigator.serviceWorker?.addEventListener('message',message);
  return ()=>{
    revision++;
    document.removeEventListener('visibilitychange',refresh);
    navigator.serviceWorker?.removeEventListener('message',message);
  };
}

export function mountExplore(root,{api,go,state}) {
  let disposed=false, games=[], gamesToken=0;
  let me, meFailed=false, stopInbox;
  if (!state.game || legacy.has(state.game)) state.game='';
  const filters=state.exploreFilters={...blank,...state.exploreFilters};
  const sections={};
  // Keep the same mascot when the player filters or returns from a profile.
  const portraits=state.portraits??=new Map();

  const nameOf=slug=>!slug || slug==='other' || legacy.has(slug)?'':gameName(slug,games);
  const act=(name,payload)=>payload===undefined?go(name):go(name,payload);
  const openAccount=()=>act(me===null?'signin':'account');

  // Header
  const accountButton=button('xp-outline xp-account',openAccount,'Sign in');
  const query=Object.assign(el('input'),{type:'search',placeholder:'Search players, coaches or games',
    autocomplete:'off',maxLength:60,value:filters.query});
  query.setAttribute('aria-label','Search this page');
  query.addEventListener('input',()=>{filters.query=query.value;refresh();});
  const searchBar=el('div','xp-search',icon('search'),query,
    iconButton('Close search','close',closeSearch));
  searchBar.id='xp-search';
  searchBar.hidden=!filters.query;
  searchBar.addEventListener('keydown',event=>{
    if (event.key==='Escape') {event.preventDefault();closeSearch();}
  });
  const searchButton=iconButton('Search','search',()=>{
    if (!searchBar.hidden) return closeSearch();
    searchBar.hidden=false;
    searchButton.setAttribute('aria-expanded','true');
    query.focus();
  });
  searchButton.setAttribute('aria-controls','xp-search');
  searchButton.setAttribute('aria-expanded',String(!searchBar.hidden));
  const logo=el('div','xp-logo',Object.assign(el('img'),{src:'./logo.webp',alt:'Aegis'}));
  const header=el('header','xp-top',logo,el('div','xp-tools',searchButton,accountButton));

  function iconButton(label,name,click) {
    const node=button('xp-round',click,icon(name));
    node.setAttribute('aria-label',label);
    return node;
  }
  function closeSearch() {
    filters.query=query.value='';
    searchBar.hidden=true;
    searchButton.setAttribute('aria-expanded','false');
    searchButton.focus();
    refresh();
  }

  // Game, region and filters
  const game=select([['','All games']]);
  game.setAttribute('aria-label','Game');
  game.addEventListener('change',()=>setGame(game.value));
  const filterText=el('span',null,'Filters');
  const filterButton=button('xp-filter',openFilters,icon('sliders'),filterText);
  filterButton.setAttribute('aria-haspopup','dialog');
  const bar=el('div','xp-bar',
    el('div','xp-game',icon('game'),game,icon('down')),
    el('span','xp-region',icon('pin'),'India'),filterButton);
  const gamesError=el('div','xp-note');
  gamesError.hidden=true;
  gamesError.setAttribute('role','alert');
  gamesError.append(el('span',null,"Couldn't load games."),button('xp-link',()=>{
    game.focus();
    loadGames();
  },'Try again'));
  const activeText=el('span');
  const activeBar=el('div','xp-note',activeText,button('xp-link',()=>{reset();game.focus();},'Reset'));

  function setGame(slug) {
    state.game=slug;
    game.value=slug;
    loadListings();
    load('posts');
  }
  function reset() {
    const reload=state.game || filters.budget;
    Object.assign(filters,blank);
    state.game=game.value='';
    query.value='';
    searchBar.hidden=true;
    searchButton.setAttribute('aria-expanded','false');
    if (reload) {
      loadListings();
      load('posts');
    } else refresh();
  }

  // Filter sheet. Values are only applied on submit, so closing discards them.
  const controls={
    budget:select([['','Any price'],...[500,1000,2000,5000].map(n=>[String(n),'Up to '+money(n)])]),
    verified:Object.assign(el('input'),{type:'checkbox'}),
    open:Object.assign(el('input'),{type:'checkbox'}),
    post:select([['','All posts'],['need_player','Teams looking for players'],['need_team','Players looking for teams']]),
    role:select([['','Any role'],...Object.entries(roles)]),
    rank:select([['','Any rank'],...Object.entries(ranks)]),
  };
  const field=(text,input)=>el('label',input.type==='checkbox'?'xp-check':'xp-field',el('span',null,text),input);
  const dialog=el('dialog','xp-sheet');
  dialog.setAttribute('aria-labelledby','xp-filter-title');
  const sheetTitle=el('h2',null,'Filters');
  sheetTitle.id='xp-filter-title';
  const submit=el('button','xp-solid','Show results');
  submit.type='submit';
  const form=el('form',null,
    el('fieldset',null,el('legend',null,'Pros and coaches'),field('Max price including fees',controls.budget),
      field('Verified only',controls.verified),field('Has open times',controls.open)),
    el('fieldset',null,el('legend',null,'Recruitment'),field('Post type',controls.post),
      field('Role',controls.role),field('Rank',controls.rank)),
    el('div','xp-sheet-actions',button('xp-outline',()=>{dialog.close();reset();},'Reset all'),submit));
  dialog.append(el('div','xp-sheet-head',sheetTitle,iconButton('Close filters','close',()=>dialog.close())),form);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const budget=filters.budget;
    for (const [key,input] of Object.entries(controls)) {
      filters[key]=input.type==='checkbox'?input.checked:input.value;
    }
    dialog.close();
    if (budget!==filters.budget) loadListings();
    else refresh();
  });
  function openFilters() {
    for (const [key,input] of Object.entries(controls)) {
      if (input.type==='checkbox') input.checked=filters[key];
      else input.value=filters[key];
    }
    dialog.showModal();
  }

  // Sections
  function section(key,title,target,noun,cls) {
    const heading=el('h2',null,title);
    heading.id='xp-'+key;
    heading.tabIndex=-1;
    const all=button('xp-all',()=>act(target),'See all',icon('out'));
    all.setAttribute('aria-label','See all: '+title);
    const body=el('div','xp-body');
    const node=el('section',cls,el('div','xp-head',heading,all),body);
    node.setAttribute('aria-labelledby',heading.id);
    sections[key]={noun,heading,body,node,status:'loading',items:[],more:false,token:0};
    return node;
  }
  const pro=section('pro','Play with a pro','pro','pros','xp-hero');
  const coaches=section('coaches','Find a coach','coaches','coaches','xp-coaches');
  const posts=section('posts','Recruitment','teammates','recruitment posts','xp-recruit');
  const monthly=el('div','xp-monthly');
  sections.monthly={noun:'monthly plans',heading:sections.pro.heading,body:monthly,
    status:'loading',items:[],more:false,token:0};
  pro.prepend(el('div','xp-art',
    svg('0 0 452 388','xp-mark','M184 0h88l180 388H336L156 284 108 388H0ZM228 124l64 156H156Z'),
    picture('aegi-yellow.webp','xp-mascot',512)));
  pro.append(monthly);
  posts.append(button('xp-create',()=>act('create'),icon('plus'),'Post a tryout'));

  const status=el('p','xp-hidden');
  status.setAttribute('role','status');

  const requests={
    pro:()=>browse('match_pack'), coaches:()=>browse('session'), monthly:()=>browse('monthly_plan'),
    posts:async()=>{
      const data=await api('explore_posts',{game:state.game||''});
      return {items:data.posts};
    },
  };
  async function browse(kind) {
    const input={kind,limit:12};
    if (state.game) input.game=state.game;
    if (filters.budget) input.budget=Number(filters.budget);
    const data=await api('browse',input);
    const percent=data.fees?.player||0;
    const items=data.coaches.map(c=>({...c,total:c.price+fee(c.price,percent)}))
      .filter(c=>!filters.budget || c.total<=Number(filters.budget));
    return {items,more:Boolean(data.next)};
  }
  async function load(key) {
    const target=sections[key], token=++target.token;
    target.status='loading';
    render(key);
    updateActive();
    try {
      const result=await requests[key]();
      if (disposed || token!==target.token) return;
      if (!Array.isArray(result.items)) throw new Error();
      Object.assign(target,{more:false},result,{status:'ready'});
    } catch(error) {
      if (disposed || token!==target.token) return;
      Object.assign(target,{status:'error',items:[],error:error?.message||''});
    }
    render(key);
    announce();
  }
  function loadListings() {
    for (const key of ['pro','coaches','monthly']) load(key);
  }

  const narrowed=key=>Boolean(filters.query.trim() || (key==='posts'?
    filters.post||filters.role||filters.rank:filters.verified||filters.open));
  function visible(key) {
    const term=filters.query.trim().toLocaleLowerCase('en-IN');
    const has=values=>!term || values.some(value=>String(value||'').toLocaleLowerCase('en-IN').includes(term));
    if (key==='posts') return sections.posts.items.filter(p=>(!filters.post || p.kind===filters.post)
      && (!filters.role || p.roles?.includes(filters.role)) && (!filters.rank || p.rankBand===filters.rank)
      && has([p.tag,postGame(p),p.note,p.schedule,tryoutTitle(p)]));
    return sections[key].items.filter(c=>(!filters.verified || c.verified===true)
      && (!filters.open || openSlots(c).length)
      && has([c.tag,c.specialty,c.language,nameOf(c.offer_game)]));
  }

  function announce() {
    const main=['pro','coaches','posts'];
    if (main.some(key=>sections[key].status==='loading')) return;
    status.textContent=main.map(key=>sections[key].status==='error'?
      sections[key].noun+' could not load':visible(key).length+' '+sections[key].noun).join(', ')+'.';
  }
  function updateActive() {
    const count=['budget','verified','open','post','role','rank'].filter(key=>filters[key]).length;
    filterText.textContent=count?'Filters ('+count+')':'Filters';
    const parts=[state.game && gameName(state.game,games),
      filters.query.trim() && '“'+filters.query.trim()+'”',
      count && count+(count===1?' filter':' filters')].filter(Boolean);
    activeBar.hidden=!parts.length;
    activeText.textContent='Showing '+parts.join(' · ');
  }
  function refresh() {
    for (const key of Object.keys(sections)) render(key);
    updateActive();
    announce();
  }

  function render(key) {
    const target=sections[key], {body}=target;
    const focused=body.contains(document.activeElement)?document.activeElement.dataset.key:null;
    body.setAttribute('aria-busy',String(target.status==='loading'));
    body.replaceChildren(...content(key));
    if (focused) [...body.querySelectorAll('[data-key]')].find(node=>node.dataset.key===focused)?.focus();
  }
  function content(key) {
    const target=sections[key];
    if (target.status==='loading') {
      return key==='monthly'?[]:Array.from({length:key==='coaches'?2:1},()=>el('div','xp-skeleton'));
    }
    if (target.status==='error') {
      const retry=button('xp-link',()=>{
        target.heading.focus({preventScroll:true});
        load(key);
        if (meFailed) loadMe();
      },'Try again');
      const error=el('div','xp-message',
        el('p',null,"Couldn't load "+target.noun+'.'+(target.error?' '+target.error:'')),retry);
      error.setAttribute('role','alert');
      return [error];
    }
    const items=visible(key);
    if (key==='monthly') return items.length?[monthlyLink()]:[];
    if (!items.length) return [empty(key)];
    if (key==='posts' || key==='coaches') {
      const all=narrowed(key), limit=all?6:key==='posts'?3:4;
      const rows=list(items.slice(0,limit).map((item,i)=>key==='posts'?postRow(item):coachRow(item,i,key)));
      if (!all) rows.classList.add('xp-short');
      return [rows];
    }
    const lead=items.find(c=>openSlots(c).some(isTonight)) || items.find(c=>openSlots(c).length) || items[0];
    const rest=narrowed(key)?items.filter(c=>c!==lead).slice(0,3):[];
    return [hero(lead),...(rest.length?[list(rest.map((c,i)=>coachRow(c,i,'pro')))]:[])];
  }
  function list(rows) {
    const node=el('ul','xp-list',...rows.map(row=>el('li',null,row)));
    node.setAttribute('role','list');
    return node;
  }
  function empty(key) {
    const {noun,items,more}=sections[key];
    let text='No '+noun+' yet.';
    if (narrowed(key) && items.length) {
      text=more?'No match in the latest '+items.length+' '+noun+'. See all to keep looking.':
        'No '+noun+' match your search and filters.';
    } else if (key!=='posts' && filters.budget) text='No '+noun+' at this price.';
    else if (state.game) text='No '+noun+' for '+gameName(state.game,games)+' yet.';
    return el('div','xp-message',el('p',null,text));
  }

  function person(tag,name,verified) {
    const node=el(tag,'xp-name',el('span',null,name));
    if (verified===true) {
      node.append(svg('0 0 24 24','xp-verified',
        'm12 1.500 2.900 2.100 3.600 0 1.100 3.400 2.900 2.100L21.400 12.500l1.100 3.400-2.900 2.100-1.100 3.400H14.900L12 23.500l-2.900-2.100H5.500L4.400 18l-2.900-2.100 1.100-3.400L1.500 9.100 4.400 7l1.100-3.400h3.600Z','m8 12.500 2.800 2.800L16.200 10'),
        el('span','xp-hidden',' Verified'));
    }
    return node;
  }

  function hero(coach) {
    const open=openSlots(coach).length>0;
    const book=button('xp-solid xp-book',()=>act('pro',{coach}),open?'Book '+money(coach.total):'View profile');
    book.dataset.key='pro:'+coach.id;
    book.setAttribute('aria-label',book.textContent+', '+coach.tag);
    return el('div','xp-lead',
      el('p','xp-available'+(open?' on':''),availability(coach)),
      el('div','xp-who',person('h3',coach.tag,coach.verified),
        el('p',null,[nameOf(coach.offer_game),duration(coach.units)].filter(Boolean).join(' · '))),
      book,open?null:el('p','xp-fee',money(coach.total)));
  }
  function monthlyLink() {
    const link=button('xp-pass',()=>act('monthly'),el('span',null,'Monthly plans'),icon('out'));
    link.dataset.key='monthly';
    return link;
  }
  function coachRow(coach,index,target) {
    if (!portraits.has(coach.id)) portraits.set(coach.id,avatars[index%avatars.length]);
    const detail=target==='pro'?nameOf(coach.offer_game):coach.specialty||nameOf(coach.offer_game);
    const row=button('xp-coach',()=>act(target,{coach}),
      picture(portraits.get(coach.id),'xp-avatar',256),
      el('span','xp-who',person('strong',coach.tag,coach.verified),el('span','xp-detail',detail),
        coach.fullyBooked?el('span','xp-detail','Fully booked'):null),
      el('span','xp-price',el('strong',null,money(coach.total)),
        el('small',null,duration(coach.units))),
      icon('right'));
    row.dataset.key=target+':'+coach.id;
    return row;
  }

  const postGame=post=>legacy.has(post.slug) || post.slug==='other'?'':post.game;
  function postRow(post) {
    const mine=me?.username && me.username.toLowerCase()===post.tag?.toLowerCase();
    let action=el('span','xp-own','Your post');
    if (!mine) {
      action=button('xp-outline',()=>act('apply',{post}),post.kind==='need_team'?'Invite':'Apply');
      action.dataset.key='post:'+post.id;
      action.setAttribute('aria-label',action.textContent+': '+tryoutTitle(post)+', @'+post.tag);
    }
    const play=times.filter((_,i)=>post.times&(1<<i)).join(', ');
    return el('article','xp-post',el('div',null,el('h3',null,tryoutTitle(post)),
      el('p',null,['@'+post.tag,postGame(post)].filter(Boolean).join(' · ')),
      post.note?el('p','xp-quote',post.note):
        el('p',null,[ranks[post.rankBand] && ranks[post.rankBand]+' rank',play].filter(Boolean).join(' · '))),action);
  }

  // Account and games
  async function loadMe() {
    meFailed=false;
    try {
      const result=await api('me');
      if (disposed) return;
      me=result||null;
    } catch {
      if (disposed) return;
      meFailed=true;
    }
    accountButton.classList.add('ready');
    accountButton.textContent=me?.username?'@'+me.username:me===null?'Sign in':'Account';
    const avatar='aegi-'+me?.mascot+'.webp';
    if (avatars.includes(avatar)) {
      accountButton.classList.add('xp-personal');
      accountButton.replaceChildren(picture(avatar,'xp-own-mascot',28),el('span',null,accountButton.textContent));
    }
    if (sections.posts.status==='ready') render('posts');
    stopInbox?.();
    if (me?.adult) stopInbox=watchInbox(nav,api,me.username,me.inboxActivity);
  }
  async function loadGames() {
    const token=++gamesToken;
    gamesError.hidden=true;
    let loaded=false;
    try {
      const data=await api('games');
      if (disposed || token!==gamesToken) return;
      games=data.games.filter(g=>!legacy.has(g.slug));
      loaded=true;
    } catch {
      if (disposed || token!==gamesToken) return;
      gamesError.hidden=false;
    }
    const known=games.some(g=>g.slug===state.game);
    const options=[['','All games'],...games.map(g=>[g.slug,g.name])];
    if (state.game && !known && !loaded) options.push([state.game,gameName(state.game)]);
    game.replaceChildren(...options.map(([value,text])=>new Option(text,value)));
    if (state.game && !known && loaded) return setGame('');
    game.value=state.game;
    updateActive();
    for (const key of ['pro','coaches','posts']) if (sections[key].status==='ready') render(key);
  }

  const nav=marketplaceNav('Explore',{
    explore:()=>root.scrollIntoView({block:'start'}),recruit:()=>act('teammates'),
    bookings:()=>act('sessions'),inbox:()=>act('inbox'),profile:openAccount,
  });

  root.replaceChildren(header,searchBar,bar,gamesError,activeBar,
    el('main','xp-main',el('h1','xp-hidden','Explore'),pro,el('div','xp-columns',coaches,posts)),
    status,nav,dialog);
  loadMe();
  loadGames();
  loadListings();
  load('posts');

  return ()=>{
    if (disposed) return;
    disposed=true;
    stopInbox?.();
    if (dialog.open) dialog.close();
    root.replaceChildren();
  };
}
