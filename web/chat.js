import {snapshot, changePlan, recordTurn, maxChats, maxTurns} from './training.js';
import {localReply} from './assistant.js';
import {askClaude} from './storage.js';
import {enter} from './motion.js';

// Only share a short summary with the model. Keep tags, notes and codes private.
function summary({settings, tasks, weekCount, homework}) {
  return {
    settings, weekCount, tasks:tasks.map(({title,minutes,start,done})=>({title,minutes,start,done})),
    homework:homework.filter(h=>!h.done).slice(0,5).map(({due,minutes})=>({due,minutes})),
  };
}

export function openChat({body,get,commit,cloud,warn}) {
  const scroll=body.querySelector('#chat-scroll');
  const el=id=>body.querySelector('#'+id);
  const threads=el('threads'), log=el('chat-log'), prompts=el('prompts'), composer=el('composer');
  const input=composer.elements.message;
  const opt=el('use-cloud');
  el('cloud-label').hidden=!cloud;
  opt.checked=cloud && get().cloud;
  let id=get().threads.at(-1)?.id;
  let pending=false;
  function button(label,click) {
    const b=document.createElement('button');
    b.className='ds-chip';
    b.textContent=label;
    b.onclick=click;
    return b;
  }
  function bubble(text,role) {
    const item=document.createElement('p');
    item.className=role;
    if (role==='assistant') {
      const avatar=document.createElement('img');
      avatar.src='./aegi.webp';
      avatar.alt='Aegi';
      const content=document.createElement('span');
      content.textContent=text;
      item.append(avatar,content);
    } else item.textContent=text;
    log.append(item);
    return item;
  }
  function draw() {
    if (!body.contains(log)) return;
    const state=get();
    const thread=state.threads.find(t=>t.id===id);
    const remaining=maxChats-state.threads.length;
    const messages=thread?.messages??[];
    const full=messages.length>=2*maxTurns;
    threads.replaceChildren(...state.threads.map((t,i)=>new Option('Chat '+(i+1)+' · '+t.messages[0].content.slice(0,28),t.id)));
    if (!thread) threads.add(new Option('New conversation',''));
    threads.value=id??'';
    el('new-chat').disabled=pending || !remaining || !thread;
    threads.disabled=pending || !state.threads.length;
    opt.disabled=pending;
    el('quota').textContent=remaining+' of '+maxChats+' new chats left · Resets at midnight';
    log.replaceChildren();
    if (!messages.length) bubble('What would help with training today? I can adjust your plan or suggest a drill.','assistant');
    for (const message of messages) {
      bubble(message.content,message.role);
      if (message.source==='fallback') bubble('Claude was unavailable. Aegi answered locally.','meta');
      if (message.applied) bubble('Plan updated','meta');
    }
    const last=messages.at(-1);
    if (last?.change && !last.applied) {
      const text=last.change.days ? 'Apply changes' : 'Apply for today';
      const apply=button(text, async ()=>{
        apply.disabled=true;
        try {
          await commit(s=>{
            changePlan(s,last.change,true);
            s.threads.find(t=>t.id===id).messages.at(-1).applied=true;
          });
          draw();
        } catch(error) {warn(error);apply.disabled=false;}
      });
      apply.className='ds-btn';
      log.append(apply);
    }
    prompts.replaceChildren();
    if (!messages.length) {
      for (const text of ['What’s next?', 'I only have 20 minutes', 'Suggest a drill', 'Weekly progress']) {
        prompts.append(button(text,()=>{input.value=text;composer.requestSubmit();}));
      }
    }
    composer.hidden=full;
    if (full) bubble(remaining ? 'This chat is full. Start a new conversation to continue.' :
      'That’s all for today. Your next three chats open at midnight.','meta');
    el('chat-mode').textContent=(opt.checked ? 'Cloud replies on' : 'Aegi replies locally')+' · '+(maxTurns-messages.length/2)+' of '+maxTurns+' replies left';
    scroll.scrollTop=messages.length ? scroll.scrollHeight : 0;
  }
  threads.onchange=()=>{id=threads.value||undefined;input.value='';draw();};
  el('new-chat').onclick=()=>{id=undefined;input.value='';draw();input.focus();};
  opt.onchange=async ()=>{
    try {await commit(s=>{s.cloud=opt.checked;});}
    catch(error) {opt.checked=get().cloud;warn(error);}
    draw();
  };
  composer.onsubmit=async event=>{
    event.preventDefault();
    const text=input.value.trim();
    if (!text || pending) return;
    const state=get();
    const start=state.today.key;
    const current=state.threads.find(t=>t.id===id);
    if (!current && state.threads.length>=maxChats) return;
    const history=current?.messages??[];
    if (history.length>=2*maxTurns) return;
    pending=true;
    const threadId=id??crypto.randomUUID();
    const controls=[...composer.elements,threads,el('new-chat'),opt,...prompts.children,...log.querySelectorAll('button')];
    controls.forEach(c=>{c.disabled=true;});
    enter(bubble(text,'user'),'up');
    const thinking=bubble('Thinking…','assistant');
    thinking.classList.add('thinking');
    thinking.firstElementChild.src='./aegi-think.webp';
    scroll.scrollTop=scroll.scrollHeight;
    try {
      const context=snapshot(state);
      const reply=localReply(text,context,history);
      reply.source='local';
      if (opt.checked && cloud && !reply.change) {
        const messages=history.map(({role,content})=>({role,content}));
        messages.push({role:'user',content:text});
        try {
          reply.text=await askClaude({id:threadId, messages, offset:new Date().getTimezoneOffset(), context:summary(context)});
          reply.source='claude';
        } catch(error) {
          reply.source='fallback';
          if (error.message.startsWith('Sign in')) warn(error);
        }
      }
      // The chat is unmounted on account changes and at the local day boundary.
      if (!body.contains(log)) return;
      await commit(s=>{
        if (start!==s.today.key) throw new Error('Start a new chat for today.');
        recordTurn(s,threadId,text,reply);
      });
      id=threadId;
      input.value='';
    } catch(error) {warn(error);}
    finally {
      pending=false;
      controls.forEach(c=>{c.disabled=false;});
      draw();
      enter([...log.querySelectorAll('.assistant')].at(-1),'up');
    }
  };
  draw();
}
