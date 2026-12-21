import {mountSessionChat,reportMenu} from './session-chat.js';

import {icon,avatarPath} from './offers.js';

const times=['Mornings','Afternoons','Evenings','Late'];
const roles=['entry','support','flex','shotcaller'];
const ranks=['new','mid','high','top'];
const sites={instagram:'Instagram',youtube:'YouTube',twitch:'Twitch',x:'X'};
const kinds={need_player:'Teams looking for players',need_team:'Players looking for teams'};
const quick=['Duo tonight?','Want to scrim this week?','Need a teammate for ranked?'];
const showLabel='Show me to other players';
const hint='Hiding also hides your posts. Players with an open request or chat can still see your profile.';

export function timeLabels(mask) {
  return times.filter((_,i)=>mask & (1<<i));
}

export function timeMask(labels) {
  return times.reduce((bits,label,i)=>labels.includes(label)?bits|(1<<i):bits,0);
}

export function validNote(text,max=140) {
  return typeof text==='string' && !/\p{Cc}/u.test(text) && [...text].length<=max;
}

export function relativeTime(at,now=Date.now()/1000) {
  const age=now-at;
  if (age<60) return 'Just now';
  if (age<3600) return Math.floor(age/60)+'m ago';
  if (age<86400) return Math.floor(age/3600)+'h ago';
  return Math.floor(age/86400)+'d ago';
}

export function profileUrl(site,url) {
  if (typeof url!=='string' || url.length>256 || /[^\x21-\x7e]/.test(url)) return null;
  const match=/^https?:\/\/(?:www\.|m\.)?([^/]+)\/(.+?)\/?$/i.exec(url);
  if (!match || !Object.hasOwn(sites,site)) return null;
  const host=match[1].toLowerCase(), path=match[2];
  const domain={instagram:'instagram.com',youtube:'youtube.com',twitch:'twitch.tv',x:'x.com'}[site];
  if (host!==domain && !(site==='x' && host==='twitter.com')) return null;
  const handle=site==='youtube'?/^(?:@|c\/|channel\/|user\/)(.+)$/.exec(path)?.[1]:path;
  if (!handle || !/^[a-z0-9_.-]+$/i.test(handle) || !/[a-z0-9_]/i.test(handle)) return null;
  const canonical='https://'+domain+'/'+path;
  return canonical.length<=256?canonical:null;
}

export function viewState(card,tab='matches') {
  if (!card || tab==='edit') return 'edit';
  if (['posts','invites','chats'].includes(tab)) return tab;
  return card.visible?'matches':'hidden';
}

function node(tag,text,cls) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  if (cls) el.className=cls;
  if (cls==='primary') el.classList.add('ds-btn');
  if (tag==='select'||tag==='textarea') el.classList.add('ds-input');
  return el;
}

function button(text,click,cls='text-link') {
  const el=node('button',text,cls);
  el.type='button';
  el.onclick=click;
  return el;
}

function image(path) {
  const img=node('img');
  img.alt='';
  img.src='./'+path;
  return img;
}

function avatar(mascot) {
  return image(avatarPath(mascot));
}

function title(s) { return s[0].toUpperCase()+s.slice(1); }

function banner(edit) {
  const header=node('header','','team-greeting ds-aegi');
  const bubble=node('div','','ds-bubble');
  bubble.append(node('h2',edit?'Your player card':'Find teammates'),
    node('p',edit?'Who do you want to play with?':'Chat opens when you both agree.'));
  header.append(image('aegi-play.webp'),bubble);
  return header;
}

function empty(text) {
  return node('p',text,'team-empty');
}

function toggle(label,name,checked) {
  const row=node('label',label,'team-toggle');
  const input=node('input');
  input.type='checkbox';
  input.setAttribute('role','switch');
  input.name=name;
  input.checked=checked;
  row.append(input);
  return row;
}

function chips(label,name,options,selected) {
  const group=node('fieldset');
  group.append(node('legend',label));
  const list=node('div','','team-chips');
  for (const value of options) {
    const item=node('label');
    const input=node('input');
    input.name=name;
    input.value=value;
    input.type=name==='times'||name==='roles'?'checkbox':'radio';
    input.required=input.type==='radio';
    input.checked=name==='times'?timeLabels(selected).includes(value):selected===value;
    item.append(input,node('span',title(value),'ds-chip'));
    list.append(item);
  }
  group.append(list);
  return group;
}

function gameField(games,current) {
  const game=node('label','Game');
  const select=node('select');
  select.name='game';
  select.required=true;
  select.append(new Option('Choose a game',''));
  for (const {name,slug} of games) select.append(new Option(name,slug));
  select.value=games.some(g=>g.slug===current)?current:'';
  game.append(select);
  return game;
}

function warning(text='') {
  const error=node('p',text,'team-error ds-error');
  error.setAttribute('role','alert');
  return error;
}

function field(text,name,value='',placeholder='') {
  const label=node('label',text,'team-field');
  const input=node('input','','ds-input');
  input.name=name;
  input.value=value;
  input.placeholder=placeholder;
  label.append(input);
  return label;
}

function editor(games,card,mascot,save,cancel) {
  const form=node('form','','ds-card team-form');
  const achievements=node('fieldset');
  achievements.append(node('legend','Achievements (up to 3)'));
  for (let i=0;i<3;i++) achievements.append(field('Achievement '+(i+1),'achievement',card?.achievements?.[i]));
  const links=node('fieldset');
  links.append(node('legend','Links'),node('p',"Shown on your profile when you're visible.",'team-hint'));
  for (const [key,label] of Object.entries(sites)) {
    const row=field(label,key,card?.links?.[key],'https://…');
    const input=row.querySelector('input');
    input.inputMode='url';
    input.autocapitalize='none';
    input.spellcheck=false;
    const issue=warning();
    input.oninput=()=>issue.textContent=!input.value || profileUrl(key,input.value)?'':
      'Use a full '+label+' profile link without extra paths, queries or fragments.';
    links.append(row,issue);
  }
  const buddy=node('div','','team-buddy');
  buddy.append(node('strong',title(mascot)+' Aegi'),node('small','From your profile'));
  const error=warning();
  const submit=node('button','Save','primary');
  form.append(gameField(games,card?.game),
    chips('Role','role',roles,card?.role),
    chips('Rank band','rankBand',ranks,card?.rankBand),
    chips('When do you play? Pick one or more','times',times,card?.times),
    chips('Vibe','vibe',['casual','focused','competitive'],card?.vibe),
    toggle('Voice chat','voice',card?.voice),buddy,achievements,links,toggle(showLabel,'visible',card?.visible),
    node('p',hint,'team-hint'),error,submit);
  if (card) form.append(button('Cancel',cancel));
  form.onsubmit=async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    const data=new FormData(form);
    const mask=timeMask(data.getAll('times'));
    if (!mask) {
      error.textContent='Pick at least one play time.';
      form.querySelector('[name=times]').focus();
      return;
    }
    const awards=data.getAll('achievement').map(s=>s.trim()).filter(Boolean);
    if (awards.some(s=>!validNote(s,60) || /[\u2028\u2029]/.test(s))) {
      error.textContent='Use one line of up to 60 characters per achievement.';
      achievements.querySelector('input').focus();
      return;
    }
    const urls={};
    for (const key of Object.keys(sites)) {
      const value=data.get(key);
      if (!value) continue;
      urls[key]=profileUrl(key,value);
      if (!urls[key]) {
        form.elements[key].oninput();
        form.elements[key].focus();
        return;
      }
    }
    error.textContent='';
    submit.disabled=true;
    try {
      await save({game:data.get('game'),role:data.get('role'),rankBand:data.get('rankBand'),vibe:data.get('vibe'),
        times:mask,voice:data.has('voice'),visible:data.has('visible'),mascot,achievements:awards,links:urls});
    } catch (e) {error.textContent=e.message;}
    finally {submit.disabled=false;}
  };
  return form;
}

function player(p,open) {
  const card=node('article','','ds-card team-player');
  const top=button('',open,'team-person');
  const info=node('span');
  info.append(node('strong','@'+p.tag),
    node('small',[title(p.role),title(p.rankBand),timeLabels(p.times).join(', ')].join(' · ')));
  top.append(avatar(p.mascot),info);
  card.append(top);
  if (p.reasons) {
    top.append(node('strong',p.score+'%','team-score'));
    const why=node('div','','team-reasons');
    for (const reason of p.reasons) why.append(node('span',reason,'ds-badge'));
    card.append(why);
  } else {
    info.append(node('small',title(p.vibe)+(p.voice?' · Voice':'')));
    if (p.post) card.append(node('strong',(p.incoming?'About your post: ':'About their post: ')+postTitle(p.post),'team-context'));
    if (p.note) card.append(node('p',p.note,'team-note'));
  }
  return card;
}

export function postTitle(p) {
  return p.roles.map(title).join(', ')+' · '+title(p.rankBand);
}

function postEditor(games,filter,card,save,cancel) {
  const form=node('form','','ds-card team-form');
  const kind=node('label','Post type');
  const select=node('select');
  select.name='kind';
  select.append(new Option('My team needs…','need_player'),new Option("I'm looking for a team",'need_team'));
  select.value=filter.kind;
  kind.append(select);
  const submit=node('button','Post','primary');
  const error=warning();
  form.append(node('h2','New post'),node('p','Posts expire after 14 days. You can have 2 at a time.'),
    kind,gameField(games,filter.game),chips('Roles · Pick one or more','roles',roles),
    chips('Rank band','rankBand',ranks,card.rankBand),chips('Play times','times',times,card.times),
    field('Note (optional, up to 280 characters)','note'),error,submit,button('Cancel',cancel));
  form.onsubmit=async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    const data=new FormData(form);
    const post={kind:data.get('kind'),game:data.get('game'),roles:data.getAll('roles'),
      rankBand:data.get('rankBand'),times:timeMask(data.getAll('times')),note:data.get('note')};
    function invalid(name,text) {
      error.textContent=text;
      form.querySelector('[name='+name+']').focus();
    }
    if (!post.roles.length) return invalid('roles','Pick at least one role.');
    if (!post.times) return invalid('times','Pick at least one play time.');
    if (!validNote(post.note,280)) return invalid('note','Use up to 280 characters on one line.');
    error.textContent='';
    submit.disabled=true;
    try {await save(post);}
    catch (e) {error.textContent=e.message;}
    finally {submit.disabled=false;}
  };
  return form;
}

export function mountTeammates(root,{api,user,socketURL,mascot}) {
  root.className='teammates';
  let card,games,inbox,chats,chat,revision=0,closed=false,timer,tab='matches';
  let filter={kind:'need_player'};
  function display(...items) {
    chat?.();
    chat=null;
    clearTimeout(timer);
    root.replaceChildren(...items);
    window.scrollTo(0,0);
  }

  function connect(p) {
    const chat=chats.find(c=>c.tag===p.tag);
    if (chat) return button('Chat',()=>openChat(chat),'primary');
    if (inbox.incoming.some(c=>c.tag===p.tag)) return button('Review request',()=>load('invites'),'primary');
    if (inbox.outgoing.some(c=>c.tag===p.tag)) return node('strong','Waiting','team-context');
    if (!card.visible) return node('p','Show your card to connect.');
    return button('Connect',()=>sheet(p,true),'primary');
  }

  async function profile(p) {
    const current=++revision;
    const back=button('Back',()=>load(tab));
    back.prepend(icon('arrow-left'));
    display(back,node('p','Loading profile…','ds-skeleton'));
    back.focus();
    try {
      const {profile:q}=await api('team_profile',{tag:p.tag});
      if (current!==revision) return;
      const view=node('article','','ds-card team-profile');
      view.append(avatar(q.mascot),node('h2','@'+q.tag),node('strong',[q.game,title(q.role),title(q.rankBand)].join(' · ')),
        node('p',timeLabels(q.times).join(', ')+' · '+title(q.vibe)+(q.voice?' · Voice':' · No voice')));
      if (q.achievements.length) {
        const awards=node('div','','team-awards');
        for (const text of q.achievements) {
          const chip=node('span');
          chip.append(image('icon-pro.webp'),node('strong',text));
          awards.append(chip);
        }
        view.append(awards);
      }
      const links=node('div','','team-links');
      for (const [key,label] of Object.entries(sites)) {
        const url=profileUrl(key,q.links[key]);
        if (!url) continue;
        const link=node('a',label+' ↗');
        link.href=url;
        link.target='_blank';
        link.rel='noopener noreferrer';
        links.append(link);
      }
      if (links.childElementCount) view.append(links);
      view.append(connect(p),button('Report or block',()=>sheet(p,false)));
      root.lastChild.replaceWith(view);
    } catch (e) {
      if (current===revision) root.lastChild.replaceWith(warning(e.message));
    }
  }

  function sheet(p,invite) {
    const dialog=node('dialog','','team-sheet ds-sheet');
    const close=button('Close',()=>dialog.close());
    const heading=node('div','','heading');
    const name=node('h3',(invite?'Invite ':'')+'@'+p.tag);
    name.id='team-player-name';
    dialog.setAttribute('aria-labelledby',name.id);
    heading.append(name,close);
    dialog.append(heading);
    const safety=reportMenu(api,p.tag,{target:p.tag},blocked=>{
      if (!blocked || !dialog.isConnected) return;
      dialog.close();
      load(tab);
    });
    if (invite) {
      const form=node('form');
      if (p.roles) form.append(node('strong','About their post: '+postTitle(p),'team-context'));
      const label=node('label','Note (optional)');
      const input=node('textarea');
      input.rows=3;
      input.placeholder='Up to 140 characters';
      label.append(input);
      const choices=node('div','','team-quick');
      for (const text of quick) choices.append(button(text,()=>{
        input.value=text;
        input.oninput();
        input.focus();
      },'ds-chip'));
      const count=node('small');
      const error=warning();
      const send=node('button','Send','primary');
      const left=inbox.remaining;
      input.oninput=()=>{
        count.textContent=[...input.value].length+'/140 · '+left+(left===1?' invite':' invites')+' left today';
        error.textContent=validNote(input.value)?'':'Use up to 140 characters on one line.';
        send.disabled=!left || !validNote(input.value);
      };
      input.oninput();
      form.append(choices,label,count,error,send);
      form.onsubmit=async event=>{
        event.preventDefault();
        if (send.disabled) return;
        send.disabled=input.disabled=close.disabled=true;
        form.querySelectorAll('button').forEach(b=>b.disabled=true);
        safety.menu.hidden=true;
        try {
          await api('team_invite',{recipient:p.tag,note:input.value,post:p.roles?p.id:undefined});
          if (!dialog.isConnected) return;
          dialog.close();
          load(tab,'Invite sent!');
        } catch (e) {
          error.textContent=e.message;
          input.disabled=close.disabled=false;
          form.querySelectorAll('button').forEach(b=>b.disabled=false);
          safety.menu.hidden=false;
        }
      };
      dialog.append(form);
    } else safety.menu.open=true;
    dialog.append(safety.menu);
    root.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.showModal();
  }

  function openChat(p) {
    revision++;
    display();
    chat=mountSessionChat(root,{api,user,socketURL,request:p,team:true,openRequests:()=>load('chats')});
    root.querySelector('.back').focus();
  }

  function inviteCard(p,incoming) {
    const item=player({...p,incoming},()=>profile(p));
    const controls=node('div','','team-actions');
    const error=warning();
    async function answer(status) {
      const buttons=controls.querySelectorAll('button');
      buttons.forEach(b=>b.disabled=true);
      try {
        await api('team_respond',{id:p.id,status});
        if (item.isConnected) load(status==='accepted'?'chats':'invites');
      } catch (e) {
        error.textContent=e.message;
        buttons.forEach(b=>b.disabled=false);
      }
    }
    controls.append(button('Report or block',()=>sheet(p,false)));
    if (incoming) controls.append(button('Decline',()=>answer('declined')),
      button('Accept',()=>answer('accepted'),'primary'));
    else controls.append(node('strong','Waiting'));
    item.append(controls,error);
    return item;
  }

  function chatRow(p) {
    const row=node('article','','ds-card team-thread');
    const who=button('',()=>profile(p),'team-who');
    who.setAttribute('aria-label','View profile of '+p.tag);
    who.append(avatar(p.mascot));
    const open=button('',()=>openChat(p),'team-preview');
    const name=node('strong','@'+p.tag);
    if (p.unread) {
      name.append(node('span',' •','team-dot'));
      open.setAttribute('aria-label','Unread chat with '+p.tag);
    }
    open.append(name,node('small',relativeTime(p.at)),node('span',p.text || 'Say hello!'));
    row.append(who,open);
    return row;
  }

  function postCard(p) {
    const item=node('article','','ds-card team-player');
    const header=node('div','','heading');
    header.append(node('span',p.kind==='need_team'?'Looking for a team':'Needs players','team-kind ds-badge success'),
      node('small',relativeTime(p.created)));
    item.append(header);
    if (p.tag) {
      const author=button('',()=>profile(p),'team-person');
      author.append(avatar(p.mascot),node('strong','@'+p.tag));
      item.append(author);
    }
    item.append(node('h3',postTitle(p)),node('p',p.game+' · '+timeLabels(p.times).join(', ')));
    if (p.note) item.append(node('p',p.note,'team-note'));
    if (p.tag) item.append(connect(p));
    else {
      const error=warning();
      const close=button('Close',async ()=>{
        close.disabled=true;
        try {
          await api('team_post_close',{id:p.id});
          if (item.isConnected) load('posts');
        } catch (e) {error.textContent=e.message;close.disabled=false;}
      });
      item.append(close,error);
    }
    return item;
  }

  function board(mine) {
    const head=node('div','','team-settings');
    const mineList=node('details');
    mineList.append(node('summary','My posts ('+mine.length+')'),...mine.map(postCard));
    if (!mine.length) mineList.append(node('p','No active posts.'));
    const create=button('New post',()=>{
      const current=++revision;
      display(postEditor(games,filter,card,async data=>{
        await api('team_post_create',data);
        if (current!==revision) return;
        filter={kind:data.kind,game:data.game};
        load('posts','Post published!');
      },()=>load('posts')));
      root.querySelector('select').focus();
    },'primary');
    create.disabled=!card.visible || mine.length>=2 || !games.length;
    head.append(mineList,create);
    root.append(head);
    if (!card.visible) root.append(node('p','Show your card to publish posts and connect.'));
    else if (mine.length>=2) root.append(node('p','Close a post to make room for another.'));
    const feed=node('div','','team-grid');
    const groups=[];
    function filters(name,label,options,cls) {
      const row=node('div','',cls);
      row.setAttribute('role','group');
      row.setAttribute('aria-label',label);
      for (const [value,text] of options) {
        const option=button(text,()=>{
          filter[name]=value;
          groups.forEach(update=>update());
          page();
        },'ds-chip');
        const update=()=>option.setAttribute('aria-pressed',String(filter[name]===value));
        update();
        groups.push(update);
        row.append(option);
      }
      root.append(row);
      const active=row.querySelector('[aria-pressed=true]');
      if (active) row.scrollLeft=active.offsetLeft-row.offsetLeft;
    }
    let latest=0;
    async function page(after) {
      const call=++latest;
      const status=node('p','Loading posts…','ds-skeleton');
      if (!after) feed.replaceChildren();
      feed.append(status);
      try {
        const {posts,next}=await api('team_posts',{...filter,after});
        if (call!==latest || !feed.isConnected) return;
        status.remove();
        const cards=posts.map(postCard);
        feed.append(...cards);
        if (!feed.childElementCount) feed.append(empty('No posts yet. Try another game or role.'));
        if (after && cards.length) cards[0].querySelector('button').focus();
        if (next) {
          const more=button('Show more',()=>{more.remove();page(next);});
          feed.append(more);
        }
      } catch (e) {
        if (call!==latest || !feed.isConnected) return;
        const error=warning(e.message);
        const retry=button('Try again',()=>{error.remove();retry.remove();page(after);});
        status.replaceWith(error,retry);
      }
    }
    filters('kind','Post type',Object.entries(kinds),'team-tabs team-kinds');
    filters('game','Game',games.map(g=>[g.slug,g.name]),'team-filter');
    filters('role','Role',[[undefined,'All roles'],...roles.map(r=>[r,title(r)])],'team-filter');
    root.append(feed);
    if (games.length) page();
    else feed.append(empty('No games available.'));
  }

  function list(state,result,sent,game) {
    const head=node('div','','team-settings');
    const visible=toggle(showLabel,'visible',card.visible);
    const edit=button('Edit my card',()=>load('edit'));
    const input=visible.querySelector('input');
    input.disabled=!game && !card.visible;
    const error=warning();
    input.onchange=async ()=>{
      input.disabled=edit.disabled=true;
      try {
        await save({...card,visible:input.checked},tab);
      } catch (e) {
        input.checked=card.visible;
        input.disabled=edit.disabled=false;
        error.textContent=e.message;
      }
    };
    head.append(visible,edit);
    const tabs=node('div','','team-tabs');
    const unread=chats.filter(p=>p.unread).length;
    for (const [key,label,count] of [['matches','Players'],['posts','Posts'],
      ['invites','Requests',inbox.incoming.length],['chats','Chats',unread]]) {
      const buttonTab=button(label+(count?' ('+count+')':''),()=>load(key),'ds-chip');
      buttonTab.setAttribute('aria-pressed',String(tab===key));
      tabs.append(buttonTab);
    }
    display(banner(false),head,error,tabs);
    const selected=tabs.querySelector('[aria-pressed=true]');
    selected.focus({preventScroll:true});
    selected.scrollIntoView({block:'nearest',inline:'nearest'});
    if (sent) {
      const toast=node('div','','team-toast');
      toast.setAttribute('role','status');
      toast.append(icon('check'),node('strong',sent));
      root.append(toast);
      timer=setTimeout(()=>toast.remove(),5000);
    }
    if (state==='posts') board(result.posts);
    else if (state==='chats') {
      if (chats.length) root.append(...chats.map(chatRow));
      else root.append(empty('No chats yet'));
    } else if (state==='invites') {
      const groups=[['Incoming',inbox.incoming,true],['Sent',inbox.outgoing,false]];
      for (const [label,players,incoming] of groups) {
        if (players.length) {
          const grid=node('div','','team-grid');
          grid.append(...players.map(p=>inviteCard(p,incoming)));
          root.append(node('h3',label,'team-group'),grid);
        }
      }
      if (!inbox.incoming.length && !inbox.outgoing.length) root.append(empty('No requests yet.'));
    } else if (!game) root.append(empty('That game is unavailable. Edit your card to choose another.'));
    else if (state==='hidden') root.append(empty('Your card is hidden. Show it to see matches.'));
    else if (!result.matches.length) root.append(empty('No matches yet. Check back later.'));
    else {
      const grid=node('div','','team-grid');
      for (const p of result.matches) {
        const item=player(p,()=>profile(p));
        item.append(connect(p));
        grid.append(item);
      }
      root.append(grid);
    }
  }

  async function save(data,tab='matches') {
    const current=revision;
    await api('team_card_save',data);
    if (current===revision) await load(tab);
  }

  async function load(target='matches',sent='') {
    if (closed) return;
    const current=++revision;
    display(node('p','Loading teammates…','ds-skeleton'));
    try {
      const [mine,catalog]=await Promise.all([api('team_card_get'),games && target!=='edit'?{games}:api('games')]);
      if (current!==revision) return;
      card=mine.card;
      games=catalog.games;
      const state=viewState(card,target);
      if (state==='edit') {
        display(banner(true),editor(games,card,mascot,data=>save(data,tab),()=>load(tab)));
        return;
      }
      tab=target;
      const game=games.find(g=>g.slug===card.game);
      if (!games.some(g=>g.slug===filter.game)) filter.game=game?.slug || games[0]?.slug;
      const [invites,threads,result]=await Promise.all([api('team_invites'),api('team_chats'),
        state==='posts'?api('team_my_posts'):game && state==='matches'?api('team_matches'):{}]);
      if (current!==revision) return;
      inbox=invites;
      chats=threads.chats;
      list(state,result,sent,game);
    } catch (e) {
      if (current!==revision) return;
      games=null;
      display(warning(e.message),button('Try again',()=>load(target)));
      if (card && target!=='invites') root.append(button('Requests',()=>load('invites')));
    }
  }

  load();
  return ()=>{closed=true;revision++;clearTimeout(timer);chat?.();root.querySelector('dialog')?.close();};
}
