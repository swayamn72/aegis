import {mountSessionChat,reportMenu} from './session-chat.js';

import {icon,avatarPath} from './offers.js';
import {marketplaceNav,tryoutTitle,watchInbox} from './explore.js';

const times=['Mornings','Afternoons','Evenings','Late'];
const roles=['entry','support','flex','shotcaller'];
const ranks=['new','mid','high','top'];
const sites={instagram:'Instagram',youtube:'YouTube',twitch:'Twitch',x:'X'};
const kinds={need_player:'Find a team',need_team:'Find players'};
const inboxTabs={invites:'Incoming',sent:'Sent',chats:'Chats'};
const quick=['Duo tonight?','Want to scrim this week?','Need a teammate for ranked?'];
const quickApply=['I’d like to try out.','When can we play?'];
const hint='Hiding also hides your posts, except public tryouts. Close those to remove them. Players with an open request or chat can still see your profile.';
const publicNotice='Anyone, including guests who aren’t signed in, can see your username, post type, game, roles, rank, play times, headline, schedule and message until the tryout expires or you close it. Leave out personal details.';

export function timeLabels(mask) {
  return times.filter((_,i)=>mask & (1<<i));
}

export function timeMask(labels) {
  return times.reduce((bits,label,i)=>labels.includes(label)?bits|(1<<i):bits,0);
}

export function validNote(text,max=140) {
  return typeof text==='string' && !/\p{Cc}/u.test(text) && [...text].length<=max;
}

export function validPostNote(text) {
  if (typeof text!=='string') return false;
  const value=text.replaceAll('\r\n','\n');
  return [...value].length<=2000 && !/\p{Cc}/u.test(value.replaceAll('\n',''));
}

export function relativeTime(at,now=Date.now()/1000) {
  const age=now-at;
  if (age<60) return 'Just now';
  if (age<3600) return Math.floor(age/60)+'m ago';
  if (age<86400) return Math.floor(age/3600)+'h ago';
  return Math.floor(age/86400)+'d ago';
}

export function expiryText(expires,now=Date.now()/1000) {
  const left=expires-now;
  // Posts last 14 days. The limit covers a device clock slightly behind the server.
  const [count,unit]=left>82800?[Math.min(14,Math.ceil(left/86400)),'day']:[Math.max(1,Math.ceil(left/3600)),'hour'];
  return 'Expires in '+count+' '+unit+(count===1?'':'s');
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
  if (tab!=='matches') return tab;
  if (!card) return 'missing';
  return card.visible?'matches':'hidden';
}

export function filterMatches(matches,{role,rankBand,shared,vibe,voice,language,region}) {
  return matches.filter(p=>(!role || p.role===role) && (!rankBand || p.rankBand===rankBand)
    && (!shared || p.reasons.includes(shared)) && (!vibe || p.vibe===vibe) && (!voice || p.voice)
    && (!language || p.points?.language>0) && (!region || p.points?.region>0));
}

function playTimes(labels) {
  const parts=labels.map((label,i)=>i?label.toLowerCase():label);
  return parts.length<3?parts.join(' & '):parts.slice(0,-1).join(', ')+' & '+parts.at(-1);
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

const cardArt=colour=>colour==='blue'?'aegi-play.webp':avatarPath(colour);

function postAvatar(p) {
  const face=node('span',p.mascot?'':p.tag[0].toUpperCase(),'rc-avatar');
  if (p.mascot) face.append(image(cardArt(p.mascot)));
  face.setAttribute('aria-hidden','true');
  return face;
}

function title(s) { return s[0].toUpperCase()+s.slice(1); }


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

function cardChoice(label,name,choices,value,placeholder) {
  const field=node('label',label,'team-field');
  const select=node('select');
  select.name=name;
  select.required=!placeholder;
  select.append(new Option(placeholder || 'Choose',''));
  for (const item of choices) select.append(new Option(title(item),item));
  select.value=value || '';
  field.append(select);
  return field;
}

function cardSection(label,symbol) {
  const section=node('details','','pc-section');
  const summary=node('summary');
  const text=node('span',label);
  summary.append(icon(symbol),text,icon('chevron-down'));
  section.append(summary);
  return section;
}

function matchingPreferences(card,options) {
  const section=cardSection('Teammate preferences','sliders');
  const summary=node('small');
  section.querySelector('summary span').append(summary);
  const group=node('div','','team-preferences');
  group.append(
    cardChoice('Role you want to play with','preferredRole',roles,card?.preferredRole,'Automatic for this game'),
    cardChoice('Team language','language',options.languages,card?.language,'No preference'),
    cardChoice('Server region','region',options.regions,card?.region,'No preference'),
    node('p','Leave the role on automatic to use game-specific pairings. Choose the region you play on. Other players can see points for shared preferences.','team-hint'));
  group.onchange=()=>{
    const selected=[...group.querySelectorAll('select')].filter(s=>s.value).map(s=>title(s.value));
    summary.textContent=selected.join(' · ') || 'Automatic role pairing';
  };
  group.onchange();
  section.append(group);
  section.open=matchMedia('(min-width: 900px)').matches;
  return section;
}

function cardIdentity(name,card) {
  const hero=node('div','','pc-identity');
  const copy=node('div');
  copy.append(node('h1',card?'Edit player card':'Create player card'),node('span','@'+name));
  const art=image(cardArt(card?.mascot || 'blue'));
  const edit=button('',()=>expand(picker.hidden),'pc-mascot');
  edit.setAttribute('aria-label','Change player card mascot');
  edit.setAttribute('aria-controls','pc-choices');
  edit.setAttribute('aria-expanded','false');
  edit.append(art,icon('edit'));
  const picker=chips('Player card mascot','mascot',['blue','orange','yellow','red'],card?.mascot || 'blue');
  picker.id='pc-choices';
  picker.hidden=true;
  for (const radio of picker.querySelectorAll('input')) radio.after(image(cardArt(radio.value)));
  picker.onchange=event=>{art.src='./'+cardArt(event.target.value);};
  function expand(open) {
    picker.hidden=!open;
    edit.setAttribute('aria-expanded',String(open));
    if (open) picker.querySelector(':checked').focus();
    else edit.focus();
  }
  picker.onkeydown=event=>{
    if (event.key==='Escape') expand(false);
  };
  hero.append(copy,edit,picker);
  return hero;
}

// Detail views share their caller's marketplace entry. Keep it while Back
// closes a sheet or returns to the originating list.
function handleDetailBack(element,back,listen) {
  const {state}=history;
  const url=location.href;
  if (state?.market) element.closest('#market')?.addEventListener('market-back',event=>{
    event.preventDefault();
    history.pushState(state,'',url);
    back();
  },listen);
  document.addEventListener('aegis-back',event=>{
    event.preventDefault();
    event.stopImmediatePropagation();
    back();
  },listen);
}

function protectCard(form,cancel) {
  const snapshot=()=>JSON.stringify([...new FormData(form)]);
  const original=snapshot();
  const controller=new AbortController();
  const listen={capture:true,signal:controller.signal};
  const dialog=node('dialog','','ds-sheet pc-confirm');
  const question=node('h2','Discard changes?');
  question.id='pc-question';
  dialog.setAttribute('aria-labelledby',question.id);
  const keep=button('Keep editing',()=>dialog.close(),'ds-btn');
  const discard=button('Discard changes',null,'primary');
  dialog.append(question,node('p','Your edits haven’t been saved.'),keep,discard);
  form.after(dialog);
  function leave(next) {
    if (form.inert || dialog.open) return;
    // Explore itself calls history.back(). Release our Back handler first.
    const proceed=()=>{controller.abort();next();};
    if (snapshot()===original) return proceed();
    discard.onclick=()=>{dialog.close();proceed();};
    dialog.showModal();
    keep.focus();
  }
  function back() {
    if (dialog.open) return dialog.close();
    const edit=form.querySelector('.pc-mascot[aria-expanded=true]');
    if (edit) return edit.click();
    leave(cancel);
  }
  handleDetailBack(form,back,listen);
  document.addEventListener('aegis-open',event=>{
    if (snapshot()===original) return;
    event.stopImmediatePropagation();
    leave(()=>document.dispatchEvent(new CustomEvent('aegis-open',{detail:event.detail})));
  },listen);
  window.addEventListener('beforeunload',event=>{
    if (snapshot()===original) return;
    event.preventDefault();
    event.returnValue=true;
  },listen);
  return {leave,stop:()=>{controller.abort();dialog.close();}};
}

function editor(games,card,save,username,options) {
  const form=node('form','','team-form pc-form');
  const main=node('div','','pc-main');
  const settings=node('div','','pc-settings');
  const game=gameField(games,card?.game);
  const select=game.querySelector('select');
  const unavailable=card && !select.value;
  if (unavailable) select.append(new Option(card.game+' (unavailable)',card.game,true,true));
  const gameHint=node('p','','team-error');
  const fields=node('div','','pc-fields');
  fields.append(game,cardChoice('Your role','role',roles,card?.role),
    cardChoice('Rank band','rankBand',ranks,card?.rankBand),
    cardChoice('Vibe','vibe',['casual','focused','competitive'],card?.vibe));
  const hours=chips('Play times','times',times,card?.times);
  hours.className='pc-times';
  hours.querySelector('legend').append(node('span','Pick one or more'));
  const timeError=warning();
  timeError.id='pc-time-error';
  hours.setAttribute('aria-describedby',timeError.id);
  hours.onchange=()=>{timeError.textContent='';};
  main.append(cardIdentity(username,card),fields,gameHint,hours,timeError,toggle('Voice chat','voice',card?.voice));

  if (options) settings.append(matchingPreferences(card,options));
  const extras=cardSection('Achievements & links','trophy');
  const achievements=node('fieldset');
  const awardsError=warning();
  awardsError.id='pc-award-error';
  achievements.append(node('legend','Achievements (up to 3)'),node('p','One line per achievement, up to 60 characters each.','team-hint'));
  for (let i=0;i<3;i++) achievements.append(field('Achievement '+(i+1),'achievement',card?.achievements?.[i]));
  achievements.append(awardsError);
  achievements.oninput=event=>{
    awardsError.textContent='';
    event.target.removeAttribute('aria-invalid');
  };
  const links=node('fieldset');
  links.append(node('legend','Links'),node('p','Only add profiles you want other players to see.','team-hint'));
  for (const [key,label] of Object.entries(sites)) {
    const row=field(label,key,card?.links?.[key],'https://…');
    const input=row.querySelector('input');
    input.inputMode='url';
    input.autocapitalize='none';
    input.spellcheck=false;
    const issue=warning();
    issue.id='pc-'+key+'-error';
    input.setAttribute('aria-describedby',issue.id);
    input.oninput=()=>{
      const invalid=input.value && !profileUrl(key,input.value);
      input.setAttribute('aria-invalid',String(!!invalid));
      issue.textContent=invalid?'Use a full '+label+' profile link without extra paths, queries or fragments.':'';
    };
    links.append(row,issue);
  }
  extras.append(achievements,links);
  const visible=toggle('Visible to players','visible',card?.visible);
  const privacy=node('p','','team-hint');
  privacy.id='pc-privacy';
  const show=visible.querySelector('input');
  show.setAttribute('aria-describedby',privacy.id);
  const error=warning();
  const submit=node('button',card?'Save changes':'Create card','primary');
  submit.type='submit';
  function explain() {
    const inactive=unavailable && select.value===card.game;
    gameHint.textContent=inactive?'This game is unavailable. Choose another game or save your card as hidden.':
      games.length?'':'No games available.';
    select.setAttribute('aria-describedby','pc-game-error');
    privacy.textContent=show.checked?'Signed-in players can find your card.':
      card?hint:'Your card stays hidden until you switch this on. You can still browse tryouts.';
  }
  gameHint.id='pc-game-error';
  select.onchange=show.onchange=explain;
  explain();
  settings.append(extras,visible,privacy,error,submit);
  form.append(main,settings);
  // Use the same select affordance for required fields and optional preferences.
  for (const input of form.querySelectorAll('select')) {
    const wrap=node('span','','pc-select');
    input.replaceWith(wrap);
    wrap.append(input,icon('chevron-down'));
  }

  form.oninput=()=>{error.textContent='';};
  form.onsubmit=async event=>{
    event.preventDefault();
    if (form.inert) return;
    const data=new FormData(form);
    if (unavailable && select.value===card.game && show.checked) {
      select.focus();
      return;
    }
    const mask=timeMask(data.getAll('times'));
    if (!mask) {
      timeError.textContent='Pick at least one play time.';
      hours.querySelector('input').focus();
      return;
    }
    const awards=data.getAll('achievement').map(s=>s.trim());
    const bad=awards.findIndex(s=>!validNote(s,60) || /[\u2028\u2029]/.test(s));
    if (bad!==-1) {
      extras.open=true;
      const input=achievements.querySelectorAll('input')[bad];
      awardsError.textContent='Use one line of up to 60 characters per achievement.';
      input.setAttribute('aria-invalid','true');
      input.setAttribute('aria-describedby',awardsError.id);
      input.focus();
      return;
    }
    const urls={};
    for (const key of Object.keys(sites)) {
      const value=data.get(key);
      if (!value) continue;
      urls[key]=profileUrl(key,value);
      if (!urls[key]) {
        extras.open=true;
        form.elements[key].oninput();
        form.elements[key].focus();
        return;
      }
    }
    error.textContent='';
    form.inert=true;
    submit.textContent='Saving…';
    try {
      const preferences=options?{preferredRole:data.get('preferredRole') || null,
        language:data.get('language') || null,region:data.get('region') || null}:{};
      await save({...preferences,game:data.get('game'),role:data.get('role'),rankBand:data.get('rankBand'),vibe:data.get('vibe'),
        times:mask,voice:data.has('voice'),visible:data.has('visible'),mascot:data.get('mascot'),achievements:awards.filter(Boolean),links:urls});
    } catch (e) {
      if (!form.isConnected) return;
      form.inert=false;
      submit.textContent=card?'Save changes':'Create card';
      error.textContent=e.message;
      submit.focus();
    }
  };
  return form;
}

// Display server-awarded points without scoring a second time in the browser.
function scoreDetails(p,score) {
  const panel=node('section','','ft-breakdown');
  panel.hidden=true;
  panel.id='ft-points-'+p.tag;
  panel.setAttribute('aria-label','Match breakdown for @'+p.tag);
  panel.append(node('strong','How you match'));
  const list=node('dl');
  for (const [key,label,limit] of [
    ['rank','Rank band',25],['time','Shared play times',25],['role','Role compatibility',20],
    ['vibe','Same vibe',10],['language','Same language',5],['voice','Both use voice',5],
    ['region','Same server region',10],
  ]) {
    list.append(node('dt',label),node('dd',p.points[key]+' / '+limit));
  }
  panel.append(list,node('p','Each shared time adds 10 points, up to 25. Each player’s role choice or automatic pairing adds up to 10. Language and region count only when both players select the same option.'));
  score.setAttribute('aria-controls',panel.id);
  score.setAttribute('aria-label',p.score+'% match with @'+p.tag+' · '+(score.classList.contains('tp-score')?'How you match':'Score breakdown'));
  score.setAttribute('aria-expanded','false');
  score.onclick=()=>{
    panel.hidden=!panel.hidden;
    score.setAttribute('aria-expanded',String(!panel.hidden));
    if (!panel.hidden) {
      const row=score.closest('.tp-match,article');
      row.scrollIntoView({block:row.offsetHeight>innerHeight-100?'start':'nearest'});
    }
  };
  score.onkeydown=event=>{
    if (event.key==='Escape' && !panel.hidden) {
      event.stopPropagation();
      score.click();
    }
  };
  return panel;
}

function player(p,open,action) {
  const item=node('article','','ft-player');
  const name=node('h3','@'+p.tag);
  name.id='ft-'+p.tag;
  item.setAttribute('aria-labelledby',name.id);
  const info=node('div','','ft-info');
  info.append(name,node('div',title(p.role)+' · '+title(p.rankBand)+' rank'));
  const score=p.points?button('',null,'ft-score'):node('div','','ft-score');
  score.append(node('strong',p.score+'%'),node('span','match'));
  // Only server reasons describe shared preferences. The card's times include unshared slots.
  const shared=times.filter(time=>p.reasons.includes(time));
  const when=node('div','','ft-time');
  when.append(icon('clock'),node('span',playTimes(shared) || 'No shared play times'));
  const tags=node('div','','ft-tags');
  for (const reason of ['Similar rank',title(p.vibe),'Voice']) {
    if (p.reasons.includes(reason)) tags.append(node('span',reason));
  }
  if (!tags.childElementCount && p.reasons.includes('Same game')) tags.append(node('span','Same game'));
  const actions=node('div','','ft-actions');
  const view=button('View profile',open,'ft-view');
  view.append(icon('chevron-right'));
  actions.append(view,action);
  item.append(postAvatar(p),info,score,when,tags);
  if (p.points) item.append(scoreDetails(p,score));
  item.append(actions);
  return item;
}

// A player can edit their card between the two responses. Never pair a score with a different card.
function currentMatch(q,matches,game) {
  if (q.game!==game) return null;
  const match=matches.find(m=>m.tag===q.tag);
  if (!match?.points || ['role','rankBand','vibe','voice','times'].some(key=>match[key]!==q[key])) return null;
  return match;
}

function matchSummary(match) {
  const section=node('section','','tp-match');
  const score=button('',null,'tp-score');
  const total=node('span');
  total.append(node('strong',match.score+'%'),' match');
  const how=node('span','How you match');
  how.append(icon('chevron-down'));
  score.append(total,how);
  const both=playTimes(times.filter(time=>match.reasons.includes(time)));
  const shared=node('div','','tp-shared');
  shared.append(icon('clock'),node('span',both?'You both play '+both.toLowerCase():'No shared play times'));
  section.append(score,shared,scoreDetails(match,score));
  return section;
}

function profileCard(q,match,action,report) {
  const view=node('article','','team-profile tp-profile');
  const main=node('div','','tp-main');
  const side=node('div','','tp-side');
  const hero=node('div','','tp-hero');
  const copy=node('div');
  const name=node('h1','@'+q.tag);
  name.id='tp-name';
  view.setAttribute('aria-labelledby',name.id);
  copy.append(name,node('strong',q.game),node('p',title(q.role)+' · '+title(q.rankBand)+' rank'));
  hero.append(copy,image(cardArt(q.mascot)));
  main.append(hero);
  if (match) main.append(matchSummary(match));

  const style=node('section','','tp-style');
  const list=node('dl');
  for (const [symbol,label,value] of [
    ['clock','Play times',playTimes(timeLabels(q.times))],['gamepad','Vibe',title(q.vibe)],
    ['mic','Voice chat',q.voice?'On':'Off'],
  ]) {
    const row=node('div');
    const term=node('dt',label);
    term.prepend(icon(symbol));
    row.append(term,node('dd',value));
    list.append(row);
  }
  style.append(node('h2','Play style'),list);
  side.append(style);
  if (q.achievements.length) {
    const awards=node('section','','tp-awards');
    const header=node('header');
    const heading=node('h2','Achievements');
    heading.prepend(icon('trophy'));
    header.append(heading,node('small','Added by player'));
    const items=node('ul');
    items.append(...q.achievements.map(text=>node('li',text)));
    awards.append(header,items);
    side.append(awards);
  }
  const links=node('section','','tp-links');
  for (const [key,label] of Object.entries(sites)) {
    const url=profileUrl(key,q.links[key]);
    if (!url) continue;
    const link=node('a',label+' ↗');
    link.href=url;
    link.target='_blank';
    link.rel='noopener noreferrer';
    links.append(link);
  }
  if (links.childElementCount) {
    links.prepend(node('h2','Links'));
    side.append(links);
  }
  const actions=node('div','','tp-actions');
  actions.append(action);
  if (['Connect','Apply','Invite to tryout','Waiting'].includes(action.textContent)) {
    const privacy=node('p','','tp-privacy');
    privacy.append(icon('lock'),node('span','Chat opens after they accept.'));
    actions.append(privacy);
  }
  actions.append(report);
  side.append(actions);
  view.append(main,side);
  return view;
}

export function postTitle(p) {
  return p.roles.map(title).join(', ')+' · '+title(p.rankBand);
}

function postMessage(note) {
  const message=node('div','','rc-message');
  // A short line leading a paragraph can act as a heading. All copy remains plain text.
  for (const paragraph of note.split(/\n{2,}/)) {
    const part=node('p',paragraph);
    const split=paragraph.indexOf('\n');
    if (split>0 && split<=44) part.replaceChildren(node('strong',paragraph.slice(0,split)),paragraph.slice(split));
    message.append(part);
  }
  return message;
}

// Retain inbox order, including when a post is no longer in the author's active listings.
export function incomingGroups(requests,posts) {
  const groups=new Map();
  for (const request of requests) {
    const id=request.postId;
    if (!groups.has(id)) groups.set(id,{post:posts.find(p=>p.id===id),requests:[]});
    groups.get(id).requests.push(request);
  }
  return [...groups.values()];
}

function tryoutSummary(p,menu) {
  const summary=node('section','','ta-summary');
  const author=node('div','','ta-author');
  author.append(postAvatar(p),node('strong','@'+p.tag),node('span','· '+p.game));
  menu.querySelector('summary').setAttribute('aria-label','Report or block @'+p.tag);
  const schedule=node('div','','rc-time');
  schedule.append(icon('clock'),node('span',p.schedule || timeLabels(p.times).join(', ')));
  const post=node('details','','ta-post');
  const toggle=node('summary');
  toggle.append(node('span','View full post'),node('span','Hide full post'),icon('chevron-down'));
  const context=[postTitle(p)+' rank'];
  if (p.schedule) context.push(timeLabels(p.times).join(', '));
  post.append(toggle,node('p',context.join(' · ')));
  if (p.note) post.append(node('p',p.note,'team-note'));
  summary.append(author,menu,node('h3',tryoutTitle(p)),schedule,post);
  return summary;
}

function postEditor(games,filter,card,save,cancel) {
  const form=node('form','','team-form rc-editor');
  const head=node('header','','nt-head');
  const close=button('',cancel,'nt-close');
  close.setAttribute('aria-label','Cancel');
  close.append(icon('close'));
  head.append(node('h2','New tryout'),close);

  const kind=node('label','Post type');
  const select=node('select');
  select.name='kind';
  select.append(new Option('Need a player','need_player'),new Option('Need a team','need_team'));
  select.value=filter.kind;
  kind.append(select);
  const selects=node('div','','nt-selects');
  selects.append(kind,gameField(games,filter.game));

  // Roles have no default, so the choices start open.
  const options=node('details','','nt-options');
  options.open=true;
  const summary=node('summary');
  const chosen=node('span');
  summary.append(icon('sliders'),chosen,icon('chevron-down'));
  const choices=node('div','','nt-choices');
  choices.append(chips('Roles · Pick one or more','roles',roles),
    chips('Rank band','rankBand',ranks,card?.rankBand),chips('Play times','times',times,card?.times));
  options.append(summary,choices);
  function summarize() {
    const picked=name=>[...choices.querySelectorAll('[name='+name+']:checked')].map(input=>title(input.value)).join(', ');
    chosen.textContent=[picked('roles') || 'Pick roles',picked('rankBand') || 'Pick rank',
      picked('times') || 'Pick play times'].join(' · ');
    summary.setAttribute('aria-label','Roles, rank and play times: '+chosen.textContent);
  }
  choices.onchange=summarize;
  summarize();
  // Native validation cannot focus a control inside closed details.
  form.addEventListener('invalid',event=>{
    if (options.contains(event.target)) options.open=true;
  },true);
  const setup=node('div','','nt-setup');
  setup.append(selects,options);

  const submit=node('button','Post tryout','primary');
  submit.append(icon('arrow'));
  const error=warning();
  const consent=toggle('Show publicly on Explore','public',false);
  const visibility=consent.querySelector('input');
  const notice=node('p','','team-hint');
  notice.id='team-public-notice';
  notice.setAttribute('aria-live','polite');
  visibility.setAttribute('aria-describedby',notice.id);
  visibility.onchange=()=>{
    notice.textContent=visibility.checked?publicNotice:card?.visible?'Only signed-in players can see this post.':
      'Posting only to signed-in players needs a visible player card. Turn this on to post publicly without one.';
  };
  visibility.onchange();
  const privacy=node('div','','nt-privacy');
  privacy.append(consent,notice);

  function optional(label) {
    label.firstChild.after(' ',node('span','(optional)'));
    return label;
  }
  const label=optional(node('label','Recruitment message'));
  const message=node('textarea');
  label.htmlFor=message.id='nt-note';
  message.name='note';
  message.rows=7;
  message.placeholder='Describe your play style, what you need and your team’s achievements.';
  const count=node('small');
  count.id='rc-count';
  message.setAttribute('aria-describedby',count.id);
  message.oninput=()=>{
    count.textContent=[...message.value].length+' / 2,000';
    message.setAttribute('aria-invalid',String(!validPostNote(message.value)));
  };
  message.oninput();
  const caption=node('div','','nt-caption');
  caption.append(label,count);
  const recruit=node('div','','nt-message');
  recruit.append(caption,message);
  const copy=node('div','','nt-copy');
  copy.append(optional(field('Headline','headline','','Need 1 flex player for scrims')),
    optional(field('Schedule','schedule','','1 PM – 10 PM IST · Mon–Sat')),recruit);
  const foot=node('footer','','nt-foot');
  foot.append(error,node('p','Expires after 14 days · 2 active posts max','nt-limit'),submit);
  form.append(head,setup,copy,privacy,foot);
  // Editing the rejected field clears its error. Server errors belong to no field, so they stay.
  let rejected='';
  form.addEventListener('input',event=>{
    if (!rejected || event.target.name!==rejected) return;
    rejected=error.textContent='';
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    const data=new FormData(form);
    const post={kind:data.get('kind'),game:data.get('game'),roles:data.getAll('roles'),
      headline:data.get('headline'),schedule:data.get('schedule'),
      rankBand:data.get('rankBand'),times:timeMask(data.getAll('times')),note:data.get('note')};
    function invalid(name,text) {
      rejected=name;
      error.textContent=text;
      const input=form.querySelector('[name='+name+']');
      if (options.contains(input)) options.open=true;
      input.focus();
    }
    if (!post.roles.length) return invalid('roles','Pick at least one role.');
    if (!post.times) return invalid('times','Pick at least one play time.');
    if (!validNote(post.headline,100)) return invalid('headline','Use a one-line headline up to 100 characters.');
    if (!validNote(post.schedule,80)) return invalid('schedule','Use a one-line schedule up to 80 characters.');
    if (!validPostNote(post.note)) return invalid('note','Use up to 2,000 characters with line breaks.');
    if (data.has('public')) post.public=true;
    else if (!card?.visible) return invalid('public','Turn on public visibility to post without a visible player card.');
    rejected=error.textContent='';
    submit.disabled=close.disabled=true;
    try {await save(post);}
    catch (e) {error.textContent=e.message;}
    finally {submit.disabled=close.disabled=false;}
  };
  return form;
}

export function mountTeammates(root,{api,user,socketURL,onExplore,openDirectory,openRequests,openProfile,nav:accountNav,
  initialTab='matches',initialGame='',createPost=false,applyTo=null,onCardReturn,onMatchBack}) {
  root.className='teammates';
  const home=root.closest('#home');
  const previousTitle=document.title;
  let stopComposer,stopInbox,stopFilters,stopDetail;
  function recruitment(active,page='Recruit',view='carbon-recruit') {
    stopDetail?.();
    stopDetail=null;
    stopFilters?.();
    stopFilters=null;
    stopInbox?.();
    stopInbox=null;
    stopComposer?.();
    stopComposer=null;
    root.classList.remove('carbon-recruit','nt-open','ft-open','pc-open','tp-open');
    if (active) root.classList.add(view);
    home?.classList.toggle('recruit-open',active);
    if (active) document.title='Aegis · '+page;
    else if (['Recruit','My tryouts','Find teammates','Inbox','New tryout','Edit player card','Create player card','Teammate profile'].some(name=>document.title==='Aegis · '+name)) document.title=previousTitle;
  }
  const first=createPost||applyTo||initialTab==='posts'?'posts':initialTab==='edit'||Object.hasOwn(inboxTabs,initialTab)?initialTab:'matches';
  let card,games,inbox,chats,chat,revision=0,closed=false,timer,clock,tab=first;
  // A list requested before a close finishes can still include that post.
  const closedPosts=new Set();
  // An unavailable game falls back to the card's game in load().
  let filter={kind:applyTo?.kind || 'need_player',
    game:applyTo?.slug || initialGame || (first==='posts'?'valorant':undefined)};
  let start={createPost,applyTo};
  let matchBack=onMatchBack || (()=>load('posts'));
  let matchFilters={};
  let boardPages=1;
  function display(...items) {
    recruitment(false);
    chat?.();
    chat=null;
    clearTimeout(timer);
    clearTimeout(clock);
    root.replaceChildren(...items);
    window.scrollTo(0,0);
  }

  function connect(p,board=false) {
    const chat=chats.find(c=>c.tag===p.tag);
    if (chat) return button('Chat',()=>openChat(chat),'primary');
    if (inbox.incoming.some(c=>c.tag===p.tag)) return button('Review request',()=>load('invites'),'primary');
    if (inbox.outgoing.some(c=>c.tag===p.tag)) return node('strong','Waiting','team-context');
    if (p.roles) {
      const inviting=p.kind==='need_team';
      if (p.public===false && !card?.visible) {
        return button(inviting?'Show your player card to invite':'Show your player card to apply',()=>load('edit'));
      }
      const label=inviting?'Invite to tryout':board?'Apply for tryout':'Apply';
      return button(label,()=>sheet(p,true),'primary');
    }
    if (!card?.visible) return node('p','Show your card to connect.');
    const invite=button('Connect',()=>sheet(p,true),'primary');
    invite.prepend(icon('user-plus'));
    return invite;
  }

  function openApplication(p) {
    const own=p.tag===user?.username;
    if (!own && ![...chats,...inbox.incoming,...inbox.outgoing].some(c=>c.tag===p.tag)) return sheet(p,true);
    if (own) return load('mine');
    // Existing conversations take priority over starting another application.
    if (chats.some(c=>c.tag===p.tag)) return load('chats');
    load(inbox.outgoing.some(c=>c.tag===p.tag)?'sent':'invites');
  }

  function compose() {
    const current=++revision;
    const origin=tab;
    display(postEditor(games,filter,card,async data=>{
      await api('team_post_create',data);
      if (current!==revision) return;
      filter={kind:data.kind,game:data.game};
      load('mine','Tryout posted!');
    },()=>load(origin)));
    recruitment(true,'New tryout','nt-open');
    // The desktop layout always shows the choices, even after collapsing them on a narrow screen.
    const options=root.querySelector('.nt-options');
    const desktop=globalThis.matchMedia?.('(min-width: 900px)');
    const expand=()=>{if (desktop?.matches) options.open=true;};
    options.ontoggle=expand;
    desktop?.addEventListener('change',expand);
    stopComposer=()=>desktop?.removeEventListener('change',expand);
    root.querySelector('select').focus({preventScroll:true});
  }

  async function profile(p,expanded=false) {
    const current=++revision;
    const fromInbox=Object.hasOwn(inboxTabs,tab);
    const leave=()=>load(tab,'',{player:p.tag,id:p.id,expanded});
    display();
    recruitment(true,'Teammate profile');
    root.classList.add('tp-open');
    const controller=new AbortController();
    stopDetail=()=>controller.abort();
    handleDetailBack(root,()=>{
      const dialog=root.querySelector('dialog[open]');
      if (!dialog) return leave();
      // The sheet refuses to cancel while it is sending.
      if (dialog.dispatchEvent(new Event('cancel',{cancelable:true}))) dialog.close();
    },{capture:true,signal:controller.signal});
    const head=teamHeader();
    const back=button(fromInbox?'Inbox':tab==='posts'?'Tryouts':'Find teammates',leave,'tp-back');
    back.setAttribute('aria-label','Back to '+back.textContent);
    back.prepend(icon('arrow-left'));
    head.append(back);
    const status=node('p','Loading profile…','ds-skeleton tp-status');
    status.setAttribute('role','status');
    // Explore itself calls history.back(). Release our Back handler first.
    const dock=teamNav(fromInbox?'Inbox':'Recruit',go=>{controller.abort();go();});
    root.append(head,status,dock);
    back.focus({preventScroll:true});
    let person=p;
    const report=button('Report or block',()=>sheet(person,false),'tp-report');
    try {
      // Refresh the relationship too. An incoming request or acceptance changes the action.
      const [{profile:q},{matches},mine,invites,threads]=await Promise.all([
        api('team_profile',{tag:p.tag}),p.points?api('team_matches').catch(()=>({matches:[]})):{matches:[]},
        api('team_card_get'),api('team_invites'),api('team_chats'),
      ]);
      if (current!==revision) return;
      card=mine.card;
      inbox=invites;
      chats=threads.chats;
      const game=card?.visible && games.find(g=>g.slug===card.game);
      // Sheets show the refreshed card. A tryout keeps its own post for the application.
      person={...p,...q};
      const view=profileCard(q,currentMatch(q,matches,game?.name),connect(p.roles?p:person),report);
      keepFocusVisible(view,dock);
      status.replaceWith(view);
      if (document.activeElement===back) {
        const heading=view.querySelector('h1');
        heading.tabIndex=-1;
        heading.focus({preventScroll:true});
      }
    } catch (e) {
      if (current!==revision) return;
      const failed=node('section','','tp-status');
      failed.append(warning(e.message));
      if (e.status!==404) failed.append(button('Try again',()=>profile(p,expanded)));
      failed.append(report);
      status.replaceWith(failed);
    }
  }

  function sheet(p,invite) {
    const application=invite && !!p.roles;
    const recruiting=application && p.kind==='need_team';
    const dialog=node('dialog','','team-sheet ds-sheet ta-sheet'+(application?'':invite?' connect-sheet':' report-sheet'));
    const current=revision;
    const busy=()=>safety.menu.hasAttribute('data-busy');
    const close=button('Close',()=>{if (!busy()) dialog.close();});
    const heading=node('div','','heading');
    const action=recruiting?'Invite to tryout':'Apply for tryout';
    const name=node('h2',application?action:invite?'Connect with @'+p.tag:'Report or block');
    name.id='team-player-name';
    dialog.setAttribute('aria-labelledby',name.id);
    heading.append(name,close);
    dialog.append(heading);
    const safety=reportMenu(api,p.tag,{target:p.tag},blocked=>{
      // The browser can force a sheet closed. Still refresh the view it came from.
      if (!blocked || current!==revision) return;
      dialog.close();
      load(tab);
    });
    safety.menu.querySelector('summary').addEventListener('click',event=>{if (busy()) event.preventDefault();});
    dialog.oncancel=event=>{
      if (close.disabled || busy()) event.preventDefault();
      else if (invite && safety.menu.open) {
        event.preventDefault();
        safety.menu.open=false;
        safety.menu.querySelector('summary').focus();
      }
    };
    heading.className='ta-head';
    close.className='ta-close';
    close.setAttribute('aria-label','Close');
    close.replaceChildren(icon('close'));
    if (application) dialog.append(tryoutSummary(p,safety.menu));
    else {
      const context=node('section','','ta-summary');
      const author=node('div','','ta-author');
      const identity=node('div','','connect-identity');
      identity.append(node('strong','@'+p.tag));
      const detail=[p.game,p.role && title(p.role)].filter(Boolean).join(' · ');
      if (detail) identity.append(node('span',detail));
      author.append(postAvatar(p),identity);
      context.append(author);
      if (invite) {
        safety.menu.querySelector('summary').setAttribute('aria-label','Report or block @'+p.tag);
        context.append(safety.menu);
      }
      dialog.append(context);
    }
    if (invite) {
      const form=node('form');
      const input=node('textarea');
      input.rows=3;
      input.placeholder='Up to 140 characters';
      const label=node('label');
      const choices=node('div','','team-quick');
      const replies=recruiting?['Want to try out?',quickApply[1]]:application?quickApply:quick;
      for (const text of replies) choices.append(button(text,()=>{
        input.value=text;
        input.oninput();
        input.focus();
      },'ds-chip'));
      const count=node('small');
      const error=warning();
      const send=node('button',application && !recruiting?'Send application':'Send invitation','primary');
      const left=inbox.remaining;
      form.className='ta-form';
      label.replaceChildren('Your message ',node('span','(optional)'));
      label.htmlFor=input.id='ta-message';
      count.id='ta-count';
      const caption=node('div','','ta-caption');
      caption.append(label,count);
      const privacy=node('p','','ta-privacy');
      privacy.id='ta-privacy';
      privacy.append(icon('lock'),node('span','@'+p.tag+' will see your username'+
        (card?.visible?', player card':'')+' and message. Chat opens if they accept.'));
      const allowance=node('p',left+' of 5 requests left'+(left?'':'. Each request resets after 24 hours.'),'ta-left');
      allowance.id='ta-left';
      error.id='ta-error';
      input.setAttribute('aria-describedby','ta-count ta-error ta-privacy');
      send.setAttribute('aria-describedby','ta-left');
      send.append(icon('arrow'));
      form.append(caption,input,choices,privacy,error,allowance,send);
      input.oninput=()=>{
        const size=[...input.value].length;
        const valid=validNote(input.value);
        count.textContent=size+' / 140';
        error.textContent=valid?'':'Use up to 140 characters on one line.';
        input.setAttribute('aria-invalid',String(!valid));
        send.disabled=!left || !valid;
      };
      input.oninput();
      form.onsubmit=async event=>{
        event.preventDefault();
        if (send.disabled || input.disabled || safety.menu.open) return;
        error.textContent='';
        input.disabled=close.disabled=true;
        form.querySelectorAll('button').forEach(b=>b.disabled=true);
        safety.menu.hidden=true;
        try {
          await api('team_invite',{recipient:p.tag,note:input.value,post:application?p.id:undefined});
          if (current!==revision) return;
          dialog.close();
          load(tab,application && !recruiting?'Application sent!':'Invite sent!');
        } catch (e) {
          error.textContent=e.message;
          input.disabled=close.disabled=false;
          form.querySelectorAll('button').forEach(b=>b.disabled=false);
          safety.menu.hidden=false;
          // Disabling Send dropped its focus.
          if (dialog.open && [document.body,dialog,send].includes(document.activeElement)) send.focus();
        }
      };
      safety.menu.addEventListener('toggle',()=>{form.hidden=safety.menu.open;});
      dialog.append(form);
    } else {
      safety.menu.open=true;
      safety.menu.querySelector('summary').hidden=true;
    }
    if (!invite) dialog.append(safety.menu);
    root.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.showModal();
  }

  function openChat(p) {
    revision++;
    display();
    const pageTitle=document.title;
    home?.classList.add('chat-open');
    document.title='Aegis · Chat with '+p.tag;
    const leave=mountSessionChat(root,{api,user:{...user,mascot:user.mascot ?? card?.mascot},socketURL,
      request:p,team:true,openRequests:()=>load('chats')});
    chat=()=>{
      leave();
      home?.classList.remove('chat-open');
      document.title=pageTitle;
    };
  }

  function requestRow(p,incoming) {
    const item=node('article','','inbox-request');
    const header=node('div','','rc-byline');
    const name=node('strong','@'+p.tag);
    name.id='request-'+p.id;
    item.setAttribute('aria-labelledby',name.id);
    header.append(postAvatar(p),name);
    if (p.role) {
      const view=button('View card',()=>profile(p),'inbox-view');
      view.dataset.profile=p.id;
      view.append(icon('chevron-right'));
      header.append(view);
    }
    const menu=button('',()=>sheet(p,false),'rc-menu');
    menu.setAttribute('aria-label','Report or block @'+p.tag);
    menu.append(icon('more'));
    header.append(menu);
    item.append(header);
    if (!incoming && p.post) item.append(node('p','Tryout · '+postTitle(p.post)+' rank','inbox-context'));
    if (p.note) item.append(node('p',p.note,'inbox-note'));
    else item.append(node('p','No message added.','inbox-context'));
    if (!incoming) {
      item.append(node('strong','Waiting','inbox-waiting'));
      return item;
    }
    const controls=node('div','','inbox-actions');
    const error=warning();
    async function answer(status) {
      const buttons=item.querySelectorAll('button');
      buttons.forEach(b=>b.disabled=true);
      error.textContent='';
      try {
        await api('team_respond',{id:p.id,status});
        if (item.isConnected) load(status==='accepted'?'chats':'invites');
      } catch (e) {
        error.textContent=e.message;
        buttons.forEach(b=>b.disabled=false);
      }
    }
    controls.append(button(p.post?'Reject':'Decline',()=>answer('declined'),'inbox-decline'),
      button('Accept',()=>answer('accepted'),'inbox-accept'));
    item.append(controls,error);
    return item;
  }

  function requestGroup({post,requests}) {
    const section=node('section','','inbox-group');
    const header=node('div','','inbox-heading');
    const listing=requests[0].post;
    if (listing) {
      const kind=post?.kind==='need_team'?'Tryout invitations':'Tryout applications';
      const context=node('div','','inbox-kind');
      context.append(icon('gamepad'),node('span',post?post.game+' · '+kind:kind));
      header.append(context,node('h2',post?tryoutTitle(post):postTitle(listing)+' rank'));
      if (post) {
        const schedule=node('div','','rc-time');
        schedule.append(icon('clock'),node('span',post.schedule || timeLabels(post.times).join(', ')));
        header.append(schedule);
      }
    } else header.append(node('h2','Teammate requests'));
    section.append(header,...requests.map(p=>requestRow(p,true)));
    return section;
  }

  function accountButton() {
    const self=button('',openProfile,'inbox-self');
    self.append(node('strong','@'+user.username),postAvatar({tag:user.username,mascot:card?.mascot}));
    return self;
  }

  function showInbox(state,posts) {
    display();
    recruitment(true,'Inbox');
    const head=teamHeader();
    head.append(accountButton());
    const tabs=node('div','','rc-tabs inbox-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Inbox');
    for (const [key,label] of Object.entries(inboxTabs)) {
      const choice=button(label,()=>load(key),'rc-tab');
      choice.setAttribute('aria-pressed',String(key===state));
      const unread=key==='chats' && chats.filter(c=>c.unread).length;
      if (unread) {
        choice.setAttribute('aria-label','Chats ('+unread+' unread)');
        choice.append(node('span',' •','team-dot'));
      }
      tabs.append(choice);
    }
    const list=node('section','','inbox-list');
    list.setAttribute('aria-label',inboxTabs[state]);
    if (state==='chats') {
      list.append(...chats.map(chatRow));
      if (!chats.length) list.append(empty('No chats yet.'));
    } else if (state==='sent') {
      list.append(...inbox.outgoing.map(p=>requestRow(p,false)));
      if (!inbox.outgoing.length) list.append(empty('No sent requests yet.'));
    } else if (inbox.incoming.length) {
      const privacy=node('p','','inbox-privacy');
      privacy.append(icon('lock'),node('span','Accepting unlocks a private chat.'));
      list.append(...incomingGroups(inbox.incoming,posts).map(requestGroup),privacy);
    } else list.append(empty('No incoming requests yet.'));
    root.append(head,tabs,list,teamNav('Inbox'));
    tabs.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  }

  function chatRow(p) {
    const row=node('article','','team-thread');
    const who=p.mascot?button('',()=>profile(p),'team-who'):node('span','','team-who');
    if (p.mascot) who.setAttribute('aria-label','View profile of '+p.tag);
    who.dataset.profile=p.id;
    who.append(postAvatar(p));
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

  function postCard(p,expanded=false) {
    const item=node('article','','rc-post');
    const header=node('div','','rc-byline');
    const author=p.mascot?button('',()=>profile(p,expanded),'rc-author'):node('span','','rc-author');
    author.dataset.profile=p.id;
    author.append(postAvatar(p),node('strong','@'+p.tag));
    const menu=button('',()=>sheet(p,false),'rc-menu');
    menu.setAttribute('aria-label','Report or block @'+p.tag);
    menu.append(icon('more'));
    header.append(author,node('small','· '+relativeTime(p.created)),menu);
    const schedule=node('div','','rc-time');
    schedule.append(icon('clock'),node('span',p.schedule || timeLabels(p.times).join(', ')));
    item.append(header,node('h2',tryoutTitle(p)),schedule);

    const actions=node('div','','rc-actions');
    const note=p.note || '';
    const long=[...note].length>140 || note.split('\n').length>2;
    if (note) {
      const message=postMessage(note);
      item.append(message);
      if (long) {
        const preview=node('p',note.split('\n')[0],'rc-preview');
        const toggle=button('',()=>expand(message.hidden),'rc-expand');
        function expand(show) {
          expanded=show;
          message.hidden=!show;
          preview.hidden=show;
          item.classList.toggle('rc-collapsed',!show);
          toggle.setAttribute('aria-expanded',String(show));
          toggle.replaceChildren(show?'Show less':'Read more',icon('chevron-down'));
          if (!show && item.isConnected && item.getBoundingClientRect().top<0) item.scrollIntoView({block:'start'});
        }
        item.append(preview);
        actions.append(toggle);
        expand(expanded);
      }
    }
    actions.append(connect(p,true));
    item.append(actions);
    return item;
  }

  function ownPost(p) {
    const item=node('article','','rc-post');
    const name=node('h2',tryoutTitle(p));
    name.id='mt-title-'+p.id;
    item.setAttribute('aria-labelledby',name.id);
    const header=node('div','','rc-byline');
    const posted=node('small');
    header.append(node('strong',p.game),posted);
    function row(symbol,text,label) {
      const line=node('div','','rc-time');
      if (label) {
        line.setAttribute('role','group');
        line.setAttribute('aria-label',label);
      }
      line.append(icon(symbol),node('span',text));
      return line;
    }
    item.append(header,name);
    if (p.schedule) item.append(row('clock',p.schedule,'Schedule'));
    item.append(row('sliders',postTitle(p)+' · '+timeLabels(p.times).join(', '),'Roles, rank and play times'));
    if (p.note) item.append(postMessage(p.note));

    const facts=node('div','','mt-facts');
    const expiry=row('calendar','');
    facts.append(p.public?row('users','Public on Explore'):
      row('lock',card?.visible?'Only signed-in players can see this post':'Hidden while your player card is hidden'),expiry);

    const actions=node('div','','mt-actions');
    const close=button('Close tryout',()=>ask(true),'mt-close');
    close.setAttribute('aria-describedby',name.id);
    const view=button('View applications',()=>load('invites'),'mt-view');
    view.append(icon('arrow'));
    actions.append(close,view);

    const confirm=node('div','','mt-actions mt-confirm');
    confirm.hidden=true;
    confirm.setAttribute('role','group');
    const question=node('p','Close this tryout?');
    question.id='mt-confirm-'+p.id;
    confirm.setAttribute('aria-labelledby',question.id+' '+name.id);
    const keep=button('Keep tryout',()=>ask(false),'mt-close');
    const accept=button('Confirm close',closePost,'mt-view');
    confirm.append(question,keep,accept);
    const error=warning();
    function ask(show) {
      error.textContent='';
      actions.hidden=show;
      confirm.hidden=!show;
      (show?keep:close).focus();
    }
    confirm.onkeydown=event=>{
      if (event.key!=='Escape' || keep.disabled) return;
      event.preventDefault();
      ask(false);
    };
    async function closePost() {
      if (accept.disabled) return;
      error.textContent='';
      // Closing reloads the list, so only one post can close at a time.
      const buttons=[...item.parentElement.querySelectorAll('.rc-post button')];
      buttons.forEach(b=>b.disabled=true);
      try {
        await api('team_post_close',{id:p.id});
        closedPosts.add(p.id);
        // The player may have left and come back while this was closing.
        if (root.querySelector('.rc-mine')) load('mine','Tryout closed.');
      } catch (e) {
        buttons.forEach(b=>b.disabled=false);
        if (!item.isConnected) return;
        error.textContent=e.message;
        const focused=document.activeElement;
        if (focused===document.body || item.contains(focused)) accept.focus();
      }
    }
    item.append(facts,actions,confirm,error);
    return {post:p,item,update(now) {
      posted.textContent='· Posted '+relativeTime(p.created,now).toLowerCase();
      expiry.lastChild.textContent=expiryText(p.expires,now);
    }};
  }

  function teamHeader() {
    const head=node('header','','rc-head');
    const logo=node('div','','brand');
    const mark=image('logo.webp');
    mark.alt='Aegis';
    logo.append(mark);
    head.append(logo);
    return head;
  }

  function teamNav(active,leave) {
    const actions=active==='Profile'?accountNav:{
      explore:onExplore || openDirectory,
      recruit:()=>!leave && active==='Recruit' && tab==='posts'?window.scrollTo(0,0):load('posts'),
      bookings:()=>openRequests(),inbox:()=>load('invites'),profile:openProfile,
    };
    const nav=marketplaceNav(active,leave?
      Object.fromEntries(Object.entries(actions).map(([key,go])=>[key,()=>leave(go)])):actions);
    const activity=inbox?inbox.incoming.length>0 || chats.some(chat=>chat.unread):user.inboxActivity;
    stopInbox=watchInbox(nav,api,user.username,activity);
    return nav;
  }

  function editCard(options) {
    const origin=tab;
    const label=onCardReturn?'Account':origin==='mine'?'My tryouts':origin==='posts'?'Tryouts':'Find teammates';
    const cancel=onCardReturn?()=>onCardReturn(false):()=>load(origin,'',{editor:true});
    display();
    recruitment(true,card?'Edit player card':'Create player card');
    root.classList.add('pc-open');
    const head=teamHeader();
    const form=editor(games,card,data=>save(data,origin,{editor:true}),user.username,options);
    root.append(head,form);
    const guard=protectCard(form,cancel);
    stopDetail=guard.stop;
    const back=button(label,()=>guard.leave(cancel),'pc-back');
    back.prepend(icon('arrow-left'));
    head.append(back);
    if (!card && !onCardReturn) {
      form.querySelector('.pc-settings').append(button('Browse tryouts without a card',()=>guard.leave(()=>load('posts'))));
    }
    const dock=teamNav(onCardReturn?'Profile':'Recruit',guard.leave);
    root.append(dock);
    keepFocusVisible(form,dock);
    const heading=form.querySelector('h1');
    heading.tabIndex=-1;
    heading.focus({preventScroll:true});
  }

  // Edge can consider a keyboard control visible when the fixed dock covers it.
  function keepFocusVisible(container,dock) {
    container.addEventListener('focusin',event=>{
      const field=event.target;
      if (field.matches(':is(input,select,summary,button,a):focus-visible') &&
          field.getBoundingClientRect().bottom>dock.getBoundingClientRect().top-6) {
        field.scrollIntoView({block:'center',behavior:'instant'});
      }
    });
  }

  function recruitHeader(mine,active) {
    const head=teamHeader();
    if (mine) {
      const toggle=button('My tryouts',()=>load('posts'),'rc-my');
      toggle.prepend(icon('list'));
      toggle.setAttribute('aria-pressed','true');
      head.append(toggle);
    }
    const create=button('Post',compose,'rc-create');
    create.prepend(icon('plus'));
    create.disabled=active>=2 || !games.length;
    head.append(create);
    return head;
  }

  function findTeammates(origin) {
    matchBack=()=>load(origin);
    load('matches');
  }

  function recruitTabs() {
    const tabs=node('div','','team-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Recruit');
    for (const [key,label] of [['posts','Tryouts'],['matches','Find teammates'],['mine','My tryouts']]) {
      const choice=button(label,()=>{
        if (key===tab) return window.scrollTo(0,0);
        if (key==='matches') findTeammates(tab);
        else load(key);
      },'rc-tab');
      choice.setAttribute('aria-pressed',String(key===tab));
      tabs.append(choice);
    }
    return tabs;
  }

  function myTryouts(posts) {
    display();
    recruitment(true,'My tryouts');
    let active=posts.filter(p=>!closedPosts.has(p.id)).map(ownPost);
    const head=recruitHeader(true,active.length);
    const section=node('section','','rc-mine');
    section.setAttribute('aria-label','My tryouts');
    const bar=node('div','','mt-bar');
    const back=button('Back to board',()=>load('posts'),'mt-back');
    back.prepend(icon('arrow-left'));
    const count=node('p','','mt-count');
    count.setAttribute('aria-live','polite');
    bar.append(back,count);
    const limit=node('p','Close a tryout to make room for another.','mt-limit');
    const none=empty('No active tryouts.');
    const links=node('div','','mt-links');
    for (const [text,target] of [['Find teammates','matches'],[card?'Edit player card':'Create player card','edit']]) {
      const link=button(text,()=>target==='matches'?findTeammates('mine'):load(target),'mt-link');
      link.append(icon('chevron-right'));
      links.append(link);
    }
    section.append(bar,limit,none,...active.map(row=>row.item),links);
    root.append(head,section,teamNav('Recruit'));
    // Keep times current and drop posts that expire while this view stays open.
    function refresh() {
      const now=Date.now()/1000;
      active=active.filter(({post,item,update})=>{
        if (post.expires>now) {
          update(now);
          return true;
        }
        if (item.contains(document.activeElement)) back.focus({preventScroll:true});
        item.remove();
        return false;
      });
      const text=active.length+' of 2 active posts';
      if (count.textContent!==text) count.textContent=text;
      limit.hidden=active.length<2;
      none.hidden=active.length>0;
      head.querySelector('.rc-create').disabled=active.length>=2 || !games.length;
      if (active.length) clock=setTimeout(refresh,Math.max(1,Math.min(60,...active.map(row=>row.post.expires-now)))*1000);
    }
    refresh();
    head.querySelector('.rc-my').focus({preventScroll:true});
  }

  function board(mine,focus) {
    // Returning from a profile reloads up to as many pages as were open, looking for its post.
    let restore=focus?.id;
    const pages=boardPages;
    display();
    recruitment(true);
    const head=recruitHeader(false,mine.length);
    const tabs=node('div','','rc-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Post type');
    for (const [kind,label] of Object.entries(kinds)) {
      const choice=button(label,()=>{
        if (kind===filter.kind) return;
        filter.kind=kind;
        for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab===choice));
        page();
      },'rc-tab');
      choice.setAttribute('aria-pressed',String(kind===filter.kind));
      tabs.append(choice);
    }
    function dropdown(name,label,symbol,options) {
      const wrap=node('label','','rc-select');
      const select=node('select');
      select.name=name;
      select.setAttribute('aria-label',label);
      for (const [value,text] of options) select.append(new Option(text,value));
      select.value=filter[name] || '';
      const text=node('span',select.selectedOptions[0]?.text || label);
      text.setAttribute('aria-hidden','true');
      select.onchange=()=>{
        filter[name]=select.value || undefined;
        text.textContent=select.selectedOptions[0].text;
        page();
      };
      wrap.append(icon(symbol),text,icon('chevron-down'),select);
      return wrap;
    }
    const filters=node('div','','rc-filters');
    filters.append(dropdown('game','Game','gamepad',games.map(g=>[g.slug,g.name])),
      dropdown('role','Role','sliders',[['','All roles'],...roles.map(r=>[r,title(r)])]));
    const feed=node('section','','rc-feed');
    feed.setAttribute('aria-label','Tryouts');
    root.append(head,recruitTabs(),tabs,filters,feed,teamNav('Recruit'));
    const selected=tabs.querySelector('[aria-pressed=true]');
    selected.focus({preventScroll:true});
    let latest=0;
    async function page(after) {
      const call=++latest;
      // Changing a filter starts a new list.
      if (!after && call>1) restore=null;
      const status=node('p','Loading tryouts…','ds-skeleton');
      if (!after) feed.replaceChildren();
      feed.append(status);
      try {
        const {posts,next}=await api('team_posts',{...filter,after});
        if (call!==latest || !feed.isConnected) return;
        status.remove();
        const cards=posts.map(post=>postCard(post,post.id===restore && focus.expanded));
        feed.append(...cards);
        if (!feed.childElementCount) feed.append(empty('No tryouts yet. Try another game or role.'));
        boardPages=after?boardPages+1:1;
        if (restore) {
          const opener=feed.querySelector('[data-profile="'+restore+'"]');
          if (!opener && next && boardPages<pages) return page(next);
          restore=null;
          // Leave focus alone if the player has already moved on.
          if (opener && [selected,document.body].includes(document.activeElement)) {
            opener.focus({preventScroll:true});
            opener.scrollIntoView({block:'center'});
          }
        } else if (after && cards.length) cards[0].querySelector('button')?.focus();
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
    if (games.length) page();
    else feed.append(empty('No games available.'));
  }

  function notify(sent) {
    if (!sent) return;
    const toast=node('div','','team-toast');
    toast.setAttribute('role','status');
    toast.append(icon('check'),node('strong',sent));
    root.prepend(toast);
    timer=setTimeout(()=>toast.remove(),5000);
  }

  function summary(game) {
    const panel=node('section','','ft-card');
    const top=node('div','','ft-bar');
    const edit=button(card?'Edit card':'Create player card',()=>load('edit'),'ft-edit');
    edit.prepend(icon('edit'));
    top.append(node('h2','Your player card'));
    panel.append(top);
    if (!card) {
      panel.append(node('p','Create a card and make it visible to get recommendations. You can browse public tryouts without one.'),edit);
      return panel;
    }
    top.append(edit);
    const line=node('div','','ft-game');
    line.append(icon('gamepad'),node('span',[game?.name || card.game,title(card.role),title(card.rankBand)+' rank'].join(' · ')));
    const style=[playTimes(timeLabels(card.times)),title(card.vibe),card.voice?'Voice':'No voice'];
    const visible=toggle('Visible to players','visible',card.visible);
    const input=visible.querySelector('input');
    const error=warning();
    const privacy=node('p',hint,card.visible?'ft-sr':'ft-hint');
    privacy.id='ft-hint';
    input.setAttribute('aria-describedby',privacy.id);
    input.disabled=!game && !card.visible;
    input.onchange=async ()=>{
      input.disabled=edit.disabled=true;
      error.textContent='';
      try {
        await save({...card,visible:input.checked},'matches',{visibility:true});
      } catch (e) {
        if (!input.isConnected) return;
        input.checked=card.visible;
        input.disabled=edit.disabled=false;
        error.textContent=e.message;
        input.focus();
      }
    };
    panel.append(line,node('div',style.join(' · '),'ft-style'));
    const prefs=[card.preferredRole && 'Seeking '+title(card.preferredRole),card.language,card.region].filter(Boolean);
    if (prefs.length) panel.append(node('div',prefs.join(' · '),'ft-preferences'));
    panel.append(visible,privacy,error);
    return panel;
  }

  function recommendations(state,result,game,focus) {
    display();
    recruitment(true,'Find teammates');
    root.classList.add('ft-open');
    const head=teamHeader();
    const back=button('',matchBack,'ft-back');
    back.setAttribute('aria-label','Back');
    back.append(icon('arrow-left'));
    head.prepend(back);
    head.append(accountButton());
    const tabs=recruitTabs();
    const layout=node('div','','ft-layout');
    const side=node('div','','ft-side');
    side.append(summary(game));
    const section=node('section','','ft-results');
    const heading=node('div','','ft-bar');
    heading.append(node('h2','Recommended players'));
    section.append(heading);
    layout.append(side,section);
    root.append(head,node('h1','Find teammates','ft-sr'),tabs,layout,teamNav('Recruit'));
    if (state==='missing') section.append(empty('No player card yet.'));
    else if (!game) section.append(empty('That game is unavailable. Edit your card to choose another.'));
    else if (state==='hidden') section.append(empty('Your card is hidden. Show it to see matches.'));
    else if (result.error) {
      section.append(warning(result.error),button('Try again',()=>load('matches')));
    } else if (!result.matches.length) {
      section.append(empty('No matches yet. Check back later.'),button('Refresh',()=>load('matches')));
    } else {
      showMatches(result.matches,side,section,heading);
    }
    const selected=tabs.querySelector('[aria-pressed=true]');
    const target=focus?.visibility?side.querySelector('input:enabled'):
      focus?.player && document.getElementById('ft-'+focus.player)?.closest('article')?.querySelector('.ft-view');
    (target || selected).focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  }

  function showMatches(matches,side,section,heading) {
    const form=node('div','','ft-filters');
    form.id='ft-filters';
    form.setAttribute('role','group');
    form.setAttribute('aria-label','Filters');
    const toggleFilters=button('',()=>expand(form.hidden),'ft-toggle');
    toggleFilters.setAttribute('aria-controls',form.id);
    const label=node('span','Filters');
    toggleFilters.append(icon('sliders'),label);
    heading.append(toggleFilters);
    const status=node('p','','ft-count');
    status.setAttribute('role','status');
    const grid=node('div','','ft-grid');
    const note=node('p','','inbox-privacy ft-privacy');
    note.append(icon('lock'),node('span','Chat opens after they accept.'));
    section.append(grid,note);

    function render() {
      const filtered=filterMatches(matches,matchFilters);
      const count=Object.values(matchFilters).filter(Boolean).length;
      label.textContent=count?'Filters ('+count+')':'Filters';
      clear.disabled=!count;
      status.textContent=filtered.length+' of '+matches.length+' recommendation'+(matches.length===1?'':'s')+' · Up to 20 per game';
      grid.replaceChildren(...filtered.map(p=>player(p,()=>profile(p),connect(p))));
      if (!filtered.length) grid.append(empty('No recommendations match these filters.'),button('Clear filters',reset));
      note.hidden=!filtered.length;
    }
    function reset() {
      matchFilters={};
      for (const select of form.querySelectorAll('select')) select.value='';
      for (const input of form.querySelectorAll('input')) input.checked=false;
      render();
      if (form.hidden) toggleFilters.focus();
      else form.querySelector('select').focus();
    }
    const clear=button('Clear filters',reset);
    const bar=node('div','','ft-bar');
    bar.append(node('h2','Filters'),clear);
    form.append(bar,status);
    for (const [key,text,values] of [
      ['role','Role',roles],['rankBand','Rank band',ranks],['shared','Shared time',times],
      ['vibe','Vibe',['casual','focused','competitive']],
    ]) {
      const field=node('label',text);
      const select=node('select','','ds-input');
      select.name=key;
      select.append(new Option('Any',''));
      for (const value of values) select.append(new Option(title(value),value));
      select.value=matchFilters[key] || '';
      select.onchange=()=>{matchFilters[key]=select.value;render();};
      field.append(select);
      form.append(field);
    }
    for (const [key,text] of [['voice','Uses voice chat'],['language','Same language'],['region','Same server region']]) {
      if (key!=='voice' && !card[key]) {
        delete matchFilters[key];
        continue;
      }
      const control=toggle(text,key,!!matchFilters[key]);
      control.onchange=event=>{matchFilters[key]=event.target.checked;render();};
      form.append(control);
    }
    const desktop=matchMedia('(min-width: 900px)');
    function expand(open) {
      form.hidden=!open;
      toggleFilters.setAttribute('aria-expanded',String(open));
    }
    function place() {
      toggleFilters.hidden=desktop.matches;
      expand(desktop.matches);
      if (desktop.matches) side.append(form);
      else heading.after(form);
    }
    form.onkeydown=event=>{
      if (event.key==='Escape' && !desktop.matches) {
        expand(false);
        toggleFilters.focus();
      }
    };
    place();
    desktop.addEventListener('change',place);
    stopFilters=()=>desktop.removeEventListener('change',place);
    render();
  }

  function list(state,result,sent,game,focus) {
    if (state==='posts') board(result.posts,focus);
    else if (state==='mine') myTryouts(result.posts);
    else if (Object.hasOwn(inboxTabs,state)) showInbox(state,result.posts);
    else recommendations(state,result,game,focus);
    notify(sent);
  }

  async function save(data,tab='matches',focus) {
    const current=revision;
    await api('team_card_save',data);
    if (current!==revision) return;
    if (onCardReturn) onCardReturn(true);
    else await load(tab,'',focus);
  }

  async function load(target='matches',sent='',focus) {
    if (closed) return;
    const current=++revision;
    display(node('p','Loading teammates…','ds-skeleton'));
    try {
      const refresh=!games || target==='edit' || target==='matches';
      const [mine,catalog]=await Promise.all([api('team_card_get'),refresh?api('games'):{games}]);
      if (current!==revision) return;
      card=mine.card;
      games=catalog.games;
      // Only player matching needs a card.
      const state=viewState(card,target);
      if (state==='edit') return editCard(mine.matchingOptions);
      tab=target;
      const game=games.find(g=>g.slug===card?.game);
      if (!games.some(g=>g.slug===filter.game)) filter.game=game?.slug || games[0]?.slug;
      // A failed lookup of optional listing details must not hide incoming applications.
      let details={};
      if (state==='posts' || state==='mine') details=api('team_my_posts');
      if (state==='invites') details=api('team_my_posts').catch(()=>({posts:[]}));
      if (state==='matches' && game) details=api('team_matches').catch(e=>({error:e.message}));
      const [invites,threads,result]=await Promise.all([api('team_invites'),api('team_chats'),details]);
      if (current!==revision) return;
      inbox=invites;
      chats=threads.chats;
      const initial=start;
      start=null;
      // At the limit, a new tryout starts by closing one of the active posts.
      if (state==='posts' && initial?.createPost && result.posts.length>1) {
        tab='mine';
        return list('mine',result,sent,game);
      }
      list(state,result,sent,game,focus);
      if (focus?.editor) root.querySelector('.ft-edit,.mt-links .mt-link:last-child')?.focus();
      if (focus?.id && Object.hasOwn(inboxTabs,state)) root.querySelector('[data-profile="'+focus.id+'"]')?.focus();
      if (state!=='posts' || !initial) return;
      if (initial.applyTo) openApplication(initial.applyTo);
      else if (initial.createPost && games.length) compose();
    } catch (e) {
      if (current!==revision) return;
      games=null;
      display(warning(e.message),button('Try again',()=>load(target,sent,focus)));
      if (onCardReturn) root.append(button('Back to account',()=>onCardReturn(false)));
      else if (target==='matches') root.append(button('Back',matchBack));
      else if (target==='edit') root.append(button('Back',()=>load(tab)));
      else if (card && target!=='invites') root.append(button('Requests',()=>load('invites')));
    }
  }

  load(first);
  return ()=>{closed=true;revision++;clearTimeout(timer);clearTimeout(clock);chat?.();root.querySelector('dialog')?.close();recruitment(false);};
}
