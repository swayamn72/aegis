import {mountSessionChat,reportMenu} from './session-chat.js';

const times=['Mornings','Afternoons','Evenings','Late'];
const quick=['Duo tonight?','Want to scrim this week?','Need a teammate for ranked?'];
const showLabel='Show me to other players';
const hint='Only your tag, Aegi and the choices above. You can hide again any time.';

export function timeLabels(mask) {
  return times.filter((_,i)=>mask & (1<<i));
}

export function timeMask(labels) {
  return times.reduce((bits,label,i)=>labels.includes(label)?bits|(1<<i):bits,0);
}

export function validNote(text) {
  return typeof text==='string' && !/\p{Cc}/u.test(text) && [...text].length<=140;
}

export function viewState(card,tab='matches') {
  if (!card || tab==='edit') return 'edit';
  if (tab==='invites') return 'invites';
  return card.visible?'matches':'hidden';
}

function node(tag,text,cls) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  if (cls) el.className=cls;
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
  return image(mascot==='blue'?'aegi.png':'aegi-'+mascot+'.png');
}

function title(s) { return s[0].toUpperCase()+s.slice(1); }

function banner(edit) {
  const header=node('header','','team-sky');
  const bubble=node('div','','speech');
  bubble.append(node('h2',edit?'Your player card':'Find teammates'),
    node('p',edit?'Who do you want to play with?':'Chat opens when you both agree.'));
  header.append(image('aegi-think.webp'),bubble);
  return header;
}

function empty(text) {
  const box=node('div','','team-empty');
  box.append(image('aegi-sleep.webp'),node('p',text));
  return box;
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
    input.type=name==='times'?'checkbox':'radio';
    input.required=name!=='times';
    input.checked=name==='times'?timeLabels(selected).includes(value):selected===value;
    item.append(input,node('span',title(value)));
    list.append(item);
  }
  group.append(list);
  return group;
}

function editor(games,card,mascot,save,cancel) {
  const form=node('form','','tile team-form');
  const game=node('label','Game');
  const select=node('select');
  select.name='game';
  select.required=true;
  select.append(new Option('Choose a game',''));
  for (const {name,slug} of games) select.append(new Option(name,slug));
  select.value=games.some(g=>g.slug===card?.game)?card.game:'';
  game.append(select);
  const buddy=node('div','','team-buddy');
  buddy.append(avatar(mascot),node('strong',title(mascot)+' Aegi'),node('small','From your profile'));
  const error=node('p','','team-error');
  error.setAttribute('role','alert');
  const submit=node('button','Save','primary');
  form.append(game,
    chips('Role','role',['entry','support','flex','shotcaller'],card?.role),
    chips('Rank band','rankBand',['new','mid','high','top'],card?.rankBand),
    chips('When do you play? Pick one or more','times',times,card?.times),
    chips('Vibe','vibe',['casual','focused','competitive'],card?.vibe),
    toggle('Voice chat','voice',card?.voice),buddy,toggle(showLabel,'visible',card?.visible),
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
    error.textContent='';
    submit.disabled=true;
    try {
      await save({...Object.fromEntries(data),times:mask,voice:data.has('voice'),visible:data.has('visible'),mascot});
    } catch (e) {error.textContent=e.message;}
    finally {submit.disabled=false;}
  };
  return form;
}

function player(p) {
  const card=node('article','','tile team-player');
  const top=node('div','','team-person');
  const info=node('div');
  info.append(node('h3','@'+p.tag),
    node('p',[title(p.role),title(p.rankBand),timeLabels(p.times).join(', ')].join(' · ')));
  top.append(avatar(p.mascot),info);
  card.append(top);
  if (p.reasons) {
    top.append(node('strong',p.score+'%','team-score'));
    const why=node('div','','team-reasons');
    for (const reason of p.reasons) why.append(node('span',reason));
    card.append(why);
  } else {
    info.append(node('p',title(p.vibe)+(p.voice?' · Voice':'')));
    if (p.note) card.append(node('p',p.note,'team-note'));
  }
  return card;
}

export function mountTeammates(root,{api,user,socketURL,mascot}) {
  root.className='teammates';
  let card,games,inbox,chat,revision=0,closed=false,timer;
  function display(...items) {
    chat?.();
    chat=null;
    clearTimeout(timer);
    root.replaceChildren(...items);
    window.scrollTo(0,0);
  }

  function sheet(p,invite) {
    const dialog=node('dialog','','team-sheet');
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
      load(invite?'matches':'invites');
    });
    if (invite) {
      const form=node('form');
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
      },''));
      const count=node('small');
      const error=node('p','','team-error');
      error.setAttribute('role','alert');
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
          await api('team_invite',{recipient:p.tag,note:input.value});
          if (!dialog.isConnected) return;
          dialog.close();
          load('matches',true);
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
    chat=mountSessionChat(root,{api,user,socketURL,request:p,team:true,openRequests:()=>load('invites')});
  }

  function inviteCard(p,incoming) {
    const item=player(p);
    const controls=node('div','','team-actions');
    const error=node('p','','team-error');
    error.setAttribute('role','alert');
    async function answer(status) {
      const buttons=controls.querySelectorAll('button');
      buttons.forEach(b=>b.disabled=true);
      try {
        await api('team_respond',{id:p.id,status});
        if (item.isConnected) load('invites');
      } catch (e) {
        error.textContent=e.message;
        buttons.forEach(b=>b.disabled=false);
      }
    }
    controls.append(button('Report or block',()=>sheet(p,false)));
    if (incoming) controls.append(button('Decline',()=>answer('declined')),
      button('Accept',()=>answer('accepted'),'primary'));
    else if (p.status==='accepted') controls.append(button('Chat',()=>openChat(p),'primary'));
    else controls.append(node('strong','Waiting'));
    item.append(controls,error);
    return item;
  }

  function list(state,rows,sent,game) {
    const head=node('div','','team-settings');
    const visible=toggle(showLabel,'visible',card.visible);
    const edit=button('Edit my card',()=>load('edit'));
    const input=visible.querySelector('input');
    input.disabled=!game && !card.visible;
    const error=node('p','','team-error');
    error.setAttribute('role','alert');
    input.onchange=async ()=>{
      input.disabled=edit.disabled=true;
      try {
        await save({...card,visible:input.checked},state==='invites'?'invites':'matches');
      } catch (e) {
        input.checked=card.visible;
        input.disabled=edit.disabled=false;
        error.textContent=e.message;
      }
    };
    head.append(visible,edit);
    const tabs=node('div','','team-tabs');
    const invites=state==='invites';
    const first=button('Matches',()=>load('matches'),'');
    const second=button('Invites ('+inbox.incoming.length+')',()=>load('invites'),'');
    first.setAttribute('aria-pressed',String(!invites));
    second.setAttribute('aria-pressed',String(invites));
    tabs.append(first,second);
    display(banner(false),head,error,tabs);
    if (sent) {
      const toast=node('div','','team-toast');
      toast.setAttribute('role','status');
      toast.append(image('aegi-cheer.webp'),node('strong',"Invite sent! I'll tell you when they reply."));
      root.append(toast);
      timer=setTimeout(()=>toast.remove(),5000);
    }
    if (invites) {
      const groups=[['Incoming',inbox.incoming,true],['Teammates',inbox.outgoing.filter(p=>p.status==='accepted')],
        ['Sent',inbox.outgoing.filter(p=>p.status==='pending')]];
      for (const [label,players,incoming] of groups) {
        if (players.length) root.append(node('h3',label,'team-group'),...players.map(p=>inviteCard(p,incoming)));
      }
      if (!inbox.incoming.length && !inbox.outgoing.length) root.append(empty('No invites yet.'));
    } else if (!game) root.append(empty('That game is unavailable. Edit your card to choose another.'));
    else if (state==='hidden') root.append(empty('Your card is hidden. Show it to see matches.'));
    else if (!rows.length) root.append(empty('No matches yet. Check back later.'));
    else for (const p of rows) {
      const item=player(p);
      item.append(button('Invite',()=>sheet(p,true),'primary'));
      root.append(item);
    }
  }

  async function save(data,tab='matches') {
    const current=revision;
    await api('team_card_save',data);
    if (current===revision) await load(tab);
  }

  async function load(tab='matches',sent=false) {
    if (closed) return;
    const current=++revision;
    display(node('p','Loading teammates…'));
    try {
      const [mine,catalog]=await Promise.all([api('team_card_get'),games && tab!=='edit'?{games}:api('games')]);
      if (current!==revision) return;
      card=mine.card;
      games=catalog.games;
      const state=viewState(card,tab);
      if (state==='edit') {
        display(banner(true),editor(games,card,mascot,save,()=>load()));
        return;
      }
      const game=games.find(g=>g.slug===card.game);
      const [invites,result]=await Promise.all([api('team_invites'),game && state==='matches'?api('team_matches'):{}]);
      if (current!==revision) return;
      inbox=invites;
      list(state,result.matches,sent,game);
    } catch (e) {
      if (current!==revision) return;
      games=null;
      display(node('p',e.message,'team-error'),button('Try again',()=>load(tab)));
      if (card && tab!=='invites') root.append(button('Invites',()=>load('invites')));
    }
  }

  load();
  return ()=>{closed=true;revision++;clearTimeout(timer);chat?.();root.querySelector('dialog')?.close();};
}
