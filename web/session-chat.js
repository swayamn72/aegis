// Private text chat for one accepted session. Messages live on the server.
// A WebSocket only says "refresh"; fallback polling covers outages.
import {enter} from './motion.js';
import {icon,timezone} from './offers.js';

const maxLength=1000;
const pollEvery=15000;
const maxBackoff=30000;
const mascots=['yellow','play','red','orange'];
const deletedName='Deleted account';

function make(tag,className,text) {
  const node=document.createElement(tag);
  if (className) node.className=className;
  if (text!==undefined) node.textContent=text;
  return node;
}

function when(seconds,options) {
  return new Date(seconds*1000).toLocaleString([],options);
}

let questionId=0;
export function reportMenu(api,other,target,onBlock) {
  const menu=make('details','safety');
  const summary=make('summary','',onBlock?'Report or block':'Report');
  summary.prepend(icon('more'));
  const form=make('form');
  const reason=make('select','ds-input');
  reason.required=true;
  for (const [value,label] of [
    ['','Choose a reason'],['harassment','Harassment'],['scam_or_payment','Scam or payment issue'],
    ['inappropriate','Inappropriate conduct'],['no_show','No-show'],['other','Other'],
  ]) reason.append(new Option(label,value));
  const why=make('label','','Reason for reporting '+other);
  why.append(reason);
  const note=make('textarea','ds-input');
  note.rows=3;
  note.maxLength=500;
  const label=make('label','','Note (optional, up to 500 characters)');
  const counter=make('small','safety-count');
  counter.setAttribute('aria-hidden','true');
  note.oninput=()=>{counter.textContent=note.value.length+' / '+note.maxLength;};
  note.oninput();
  label.append(note,counter);
  const report=make('button','safety-action ds-btn primary','Review report');
  report.type='submit';
  const privacy=make('p','safety-privacy');
  privacy.append(icon('lock'),'Staff review reports privately. Leave out personal and financial details.');
  form.append(why,label,privacy,report);

  const block=make('button','safety-block ds-btn ghost','Block '+other);
  const review=make('div','safety-review');
  const prompt=make('p');
  const confirm=make('button','safety-action ds-btn primary');
  const cancel=make('button','ds-btn','Cancel');
  prompt.id='safety-question-'+(++questionId);
  confirm.setAttribute('aria-describedby',prompt.id);
  block.type=confirm.type=cancel.type='button';
  review.hidden=true;
  review.append(prompt,confirm,cancel);
  const result=make('p','safety-result');
  result.setAttribute('role','status');
  result.tabIndex=-1;
  menu.append(summary,form);
  if (onBlock) menu.append(block);
  const exit=make('button','safety-exit ds-btn','Done');
  exit.type='button';
  exit.hidden=true;
  exit.onclick=()=>{
    if (menu.closest('.report-sheet')) return menu.closest('dialog').close();
    menu.open=false;
    summary.focus();
  };
  menu.append(review,result,exit);

  let blocked=false;
  function setBlocked(value) {
    if (blocked===value) return;
    blocked=value;
    block.textContent=(blocked?'Unblock ':'Block ')+other;
    onBlock(blocked);
  }

  function ask(action,message,button) {
    form.hidden=block.hidden=true;
    review.hidden=false;
    result.textContent='';
    exit.hidden=true;
    prompt.textContent=message;
    confirm.textContent=button;
    confirm.focus();
    function restore() {
      review.hidden=true;
      form.hidden=block.hidden=false;
      confirm.disabled=cancel.disabled=false;
      menu.removeAttribute('data-busy');
    }
    cancel.onclick=()=>{
      restore();
      (action==='report'?report:block).focus();
    };
    confirm.onclick=async ()=>{
      if (confirm.disabled) return;
      confirm.disabled=cancel.disabled=true;
      // A sheet stays open until the outcome is known.
      menu.setAttribute('data-busy','');
      try {
        if (action==='report') {
          const {duplicate}=await api(action,{...target,reason:reason.value,note:note.value.trim()});
          result.textContent=duplicate?'You already have an open report for this.':'Report sent for review.';
          form.reset();
          note.oninput();
          exit.hidden=false;
        } else {
          const {blocked}=await api(action,target);
          setBlocked(blocked);
          exit.hidden=false;
          result.textContent=other+(blocked?' blocked.':' unblocked.');
        }
      } catch (err) {
        result.textContent=err?.message || 'Please try again.';
      }
      restore();
      if (menu.open) result.focus();
    };
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const reasonText=reason.selectedOptions[0].text;
    ask('report','Report '+other+' for '+reasonText+'?'+(note.value.trim()?'\n'+note.value.trim():''),'Send report');
  };
  block.onclick=()=>blocked
    ? ask('unblock','Remove your block on '+other+'?','Unblock')
    : ask('block','Block '+other+'? You won’t be able to message each other or send new requests. '+
        'Pending free bookings between you will be cancelled. Accepted sessions stay on your schedule.'+
        (target.target?' You’ll disappear from each other’s matches and invites.':''),'Block');
  return {menu,setBlocked};
}

function sessionDetail(request) {
  const parts=[request.gameLabel];
  if (request.slot) {
    const date=new Date(request.slot*1000);
    const day=date.toDateString()===new Date().toDateString()?'Today':
      date.toLocaleDateString([],{day:'numeric',month:'short',...(date.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})});
    const time=date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    const zone=new Intl.DateTimeFormat('en-IN',{timeZoneName:'short'}).formatToParts(date)
      .find(part=>part.type==='timeZoneName')?.value;
    parts.push(day+', '+time.toUpperCase()+' '+(zone || timezone(date)));
  } else if (request.title) parts.push(request.title);
  return parts.filter(Boolean).join(' · ');
}

// A private mascot preference is only available to its owner. The other side
// gets a role icon here, even when the account has a recruitment card.
function profileIcon(user,asCoach,mine,author) {
  const own=mascots.includes(user.mascot)?user.mascot:(asCoach?'yellow':'play');
  const other=asCoach?'play':'yellow';
  return chatAvatar(author,mine?own:other===own?(asCoach?'yellow':'play'):other);
}

// The server only sends a teammate's mascot when their card may be seen.
function teamIcon(user,peer,mine,author) {
  const chosen=mine?user.mascot:peer.mascot;
  const colour=chosen==='blue'?'play':chosen;
  return chatAvatar(author,mascots.includes(colour)?colour:mine?'play':null);
}

function chatAvatar(author,colour) {
  const avatar=make('span','sc-avatar');
  avatar.setAttribute('aria-hidden','true');
  const initial=(author || '?').slice(0,1).toUpperCase();
  if (author===deletedName) avatar.textContent='?';
  else if (!colour) avatar.textContent=initial;
  else {
    const image=make('img');
    image.alt='';
    image.width=image.height=30;
    image.onerror=()=>avatar.replaceChildren(initial);
    image.src='./aegi-'+colour+'.webp';
    avatar.append(image);
  }
  return avatar;
}

function chatBubble({author,text,at},user,request,team) {
  const mine=author===user.username;
  const item=make('div','message'+(mine?' mine':''));
  const date=new Date(at*1000);
  const previousDay=date.toDateString()!==new Date().toDateString();
  const meta=make('time','meta',when(at,{...(previousDay?{day:'numeric',month:'short'}:{}),hour:'numeric',minute:'2-digit'}));
  meta.dateTime=date.toISOString();
  meta.title=date.toLocaleString();
  const avatar=team?teamIcon(user,request,mine,author):profileIcon(user,request.incoming,mine,author);
  item.append(avatar,make('span','hidden',mine?'You':author),make('p','bubble',text),meta);
  return item;
}

export function mountChatHistory(root,options) {
  return mountSessionChat(root,{...options,historyOnly:true});
}

export function mountSessionChat(root,{api,user,request,openRequests,socketURL,team=false,historyOnly=false}) {
  const other=team ? request.tag : request.incoming ? request.player : request.coach;
  const action=name=>team?'team_'+name:name;
  const shownName=team && other!==deletedName?'@'+other:other;
  const wrap=make('section','session-chat carbon-chat');
  wrap.setAttribute('aria-label',(team?'Teammate':'Session')+' chat with '+other);

  const back=make('button','back',team?'Back to chats':'Back to bookings');
  back.prepend(icon('arrow-left'));
  back.type='button';
  back.onclick=()=>openRequests();
  const title=make('h2','',shownName);
  const detail=make('p','detail',team?'Private teammate chat':sessionDetail(request));
  const status=make('p','status');
  status.setAttribute('role','status');
  const log=make('div','log');
  log.setAttribute('role','log');
  log.setAttribute('aria-live','polite');
  log.setAttribute('aria-label','Messages');
  log.tabIndex=0;
  const bubble=message=>chatBubble(message,user,request,team);
  const header=make('div','sc-header');
  const who=make('div','sc-who');
  title.tabIndex=-1;
  title.setAttribute('aria-label','Chat with '+other);
  if (!team && (request.incoming?request.playerVerified:request.coachVerified)) {
    title.append(icon('verified'));
    title.setAttribute('aria-description','Verified');
  }
  who.append(title,detail);
  header.append(back,who);
  if (historyOnly) {
    status.textContent='Loading messages…';
    wrap.append(header,status,log);
    root.replaceChildren(wrap);
    title.focus({preventScroll:true});
    api('messages',{id:request.id}).then(({messages})=>{
      if (!wrap.isConnected) return;
      status.textContent=messages.length?'Read only · Last 100 messages':'No messages.';
      log.append(...messages.map(bubble));
      log.scrollTop=log.scrollHeight;
    }).catch(err=>{status.textContent=err.message;});
    return ()=>wrap.remove();
  }
  const error=make('p','error ds-error');
  error.setAttribute('role','alert');

  const form=make('form','composer');
  const label=make('label','hidden','Message '+other);
  label.htmlFor='session-chat-input';
  const input=make('textarea','ds-input');
  input.id='session-chat-input';
  input.rows=1;
  // maxlength counts UTF-16 units, so it would stop a teammate at 500 emoji.
  if (!team) input.maxLength=maxLength;
  input.placeholder='Message '+shownName+'…';
  input.autocomplete='off';
  const send=make('button','send ds-btn primary','Send');
  send.type='submit';
  send.prepend(icon('arrow'));
  const hint=make('p','hint','Enter to send · Shift+Enter for a new line');
  const notice=make('p','detail sc-notice');
  notice.hidden=true;
  notice.textContent='You blocked '+other+'. Unblock them under Report or block to send messages.';
  let latest=0, shown=[], sending=false, live=false, blockRevision=0;
  const safety=reportMenu(api,other,team?{target:other}:{requestId:request.id},blocked=>{
    if (team && blocked && !closed) return openRequests();
    blockRevision++;
    input.disabled=blocked;
    send.disabled=sending || blocked;
    form.hidden=hint.hidden=blocked;
    notice.hidden=!blocked;
    error.textContent='';
  });
  form.append(label,input,send);
  header.append(safety.menu);
  const summary=safety.menu.querySelector('summary');
  summary.setAttribute('aria-label','Report or block');
  wrap.addEventListener('keydown',event=>{
    if (event.key==='Escape' && safety.menu.open) {
      safety.menu.open=false;
      summary.focus();
    }
  });
  const dismiss=event=>{
    if (safety.menu.open && !safety.menu.contains(event.target)) safety.menu.open=false;
  };
  document.addEventListener('pointerdown',dismiss);
  wrap.append(header,status,log,error,form,hint,notice);
  root.replaceChildren(wrap);
  title.focus({preventScroll:true});

  let closed=false, socket=null, retryTimer=0, pollTimer=0, attempt=0;

  function setStatus(state,text) {
    status.dataset.state=state;
    status.textContent=text;
  }

  function same(a,b) {
    return a.author===b.author && a.text===b.text && a.at===b.at;
  }

  function render(messages,stick) {
    const near=log.scrollHeight-log.scrollTop-log.clientHeight<60;
    const prefix=shown.length<=messages.length && shown.every((m,i)=>same(m,messages[i]));
    if (prefix && shown.length===messages.length && log.childElementCount) return;
    if (prefix && shown.length) {
      const added=messages.slice(shown.length).map(bubble);
      log.append(...added);
      enter(added,'up');
    }
    else if (messages.length) log.replaceChildren(...messages.map(bubble));
    else log.replaceChildren(make('p','empty',team?'Say hello and plan a game together.':'No messages yet. Say hello and plan your session.'));
    const first=!shown.length;
    shown=messages;
    if (stick || near || first) log.scrollTop=log.scrollHeight;
  }

  async function load(stick=false) {
    // team_messages marks the returned messages read.
    if (team && document.hidden) return;
    const call=++latest;
    const revision=blockRevision;
    try {
      const {messages,blocked}=await api(action('messages'),{id:request.id});
      if (closed || call!==latest) return;
      if (revision===blockRevision) safety.setBlocked(!!blocked);
      render(Array.isArray(messages) ? messages : [],stick);
      if (status.dataset.state==='failed') {
        if (live) setStatus('live','Live');
        else setStatus('offline','Reconnecting… messages still update');
      }
    } catch {
      if (closed || call!==latest) return;
      setStatus('failed','Couldn’t load messages. Trying again shortly.');
    }
  }

  function startPolling() {
    if (!pollTimer) pollTimer=setInterval(load,pollEvery);
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer=0;
  }

  function drop() {
    live=false;
    if (!socket) return;
    socket.onopen=socket.onmessage=socket.onclose=socket.onerror=null;
    socket.close();
    socket=null;
  }

  function retry() {
    if (closed || retryTimer) return;
    drop();
    startPolling();
    setStatus('offline','Reconnecting… messages still update');
    const delay=Math.min(maxBackoff,1000*2**attempt++)+Math.random()*500;
    retryTimer=setTimeout(()=>{retryTimer=0;connect();},delay);
  }

  async function connect() {
    if (closed) return;
    setStatus('connecting','Connecting…');
    let ticket;
    try {({ticket}=await api(action('ticket'),{id:request.id}));}
    catch {retry();return;}
    if (closed) return;
    let ws;
    try {ws=new WebSocket(socketURL);}
    catch {retry();return;}
    socket=ws;
    ws.onopen=()=>{if (!closed && ws===socket) ws.send(ticket);};
    ws.onmessage=event=>{
      if (closed || ws!==socket) return;
      const frame=String(event.data).trim();
      if (frame==='ready') {
        attempt=0;
        live=true;
        stopPolling();
        setStatus('live','Live');
        load();
      } else if (frame==='refresh') load();
    };
    ws.onclose=ws.onerror=()=>{if (!closed && ws===socket) retry();};
  }

  input.onkeydown=event=>{
    if (event.key==='Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  };
  input.oninput=()=>{error.textContent='';};

  form.onsubmit=async event=>{
    event.preventDefault();
    const text=input.value.trim();
    if (sending || input.disabled || !text) return;
    if ((team?[...text].length:text.length)>maxLength) {error.textContent='Messages can be up to '+maxLength+' characters.';return;}
    sending=true;
    send.disabled=true;
    error.textContent='';
    try {
      await api(action('post'),{id:request.id,text});
      if (closed) return;
      if (input.value.trim()===text) input.value='';
      await load(true);
    } catch(problem) {
      if (!closed) error.textContent=problem?.message || 'Message not sent. Please try again.';
    } finally {
      sending=false;
      send.disabled=input.disabled;
      if (!closed && !input.disabled) input.focus();
    }
  };

  const resume=()=>{if (!document.hidden) load();};
  if (team) document.addEventListener('visibilitychange',resume);
  load(true);
  connect();

  return function cleanup() {
    if (closed) return;
    closed=true;
    document.removeEventListener('visibilitychange',resume);
    document.removeEventListener('pointerdown',dismiss);
    clearTimeout(retryTimer);
    stopPolling();
    drop();
    root.replaceChildren();
  };
}
