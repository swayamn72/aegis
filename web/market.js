import {marketAPI as api, socketURL, coachDrafts} from './storage.js';
import {mountDirectory} from './coaches.js';
import {mountApplication,mountRequests} from './coach-tools.js';
import {mountSessionChat} from './session-chat.js';

for (const name of ['coaches','coach-tools','session-chat']) {
  const link=document.createElement('link');
  link.rel='stylesheet';
  link.href='./'+name+'.css';
  document.head.append(link);
}

// Keep the cursor on a failed page so a write limit doesn't restart a long export.
function downloadPart(after=null,number=1) {
  return {after,number,size:0,pages:0,parts:{requests:[],messages:[],reports:[],reviews:[],blocks:[]}};
}

async function downloadData(username,status,part) {
  const {parts,number}=part;
  do {
    status.textContent='Preparing download · page '+(part.pages+1);
    const page=await api('export',{username,after:part.after});
    if (!status.isConnected) return;
    if (!part.pages) part.header=JSON.stringify({account:page.account,coach:page.coach,usage:page.usage}).slice(0,-1);
    for (const [key,chunks] of Object.entries(parts)) {
      if (!page[key].length) continue;
      const chunk=new Blob([chunks.length?',':'',JSON.stringify(page[key]).slice(1,-1)]);
      part.size+=chunk.size;
      chunks.push(chunk);
    }
    part.pages++;
    part.after=page.next;
  } while (part.after && part.size<16*1024*1024);
  // Bound browser memory and require a user gesture for each additional file.
  const file=[part.header];
  for (const [key,chunks] of Object.entries(parts)) file.push(',"'+key+'":[',new Blob(chunks),']');
  file.push('}');
  const link=document.createElement('a');
  link.download=number===1 && !part.after?'aegis-marketplace.json':'aegis-marketplace-'+number+'.json';
  link.href=URL.createObjectURL(new Blob(file,{type:'application/json'}));
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  status.textContent=part.after?'Part '+number+' requested. Download the next part to continue.':
    'Download requested. Keep your files private.';
  return part.after?downloadPart(part.after,number+1):downloadPart();
}

function birthField() {
  const today=new Date().toISOString().slice(0,10);
  return `<label>Date of birth<input name="birthDate" type="date" required min="1900-01-01" max="${today}" autocomplete="off" aria-describedby="birth-hint"></label>
    <p id="birth-hint">You must be 18 or older. We only keep confirmation that you are, not your birth date.</p>`;
}

export function mountMarket(root,profile,{start}={}) {
  let user=null, leave, closed=false;
  const bar=document.createElement('div');
  bar.className='market-bar';
  let panel=document.createElement('div');
  root.replaceChildren(bar,panel);
  function show(mount,request) {
    if (closed) return;
    leave?.();
    const fresh=document.createElement('div');
    panel.replaceWith(fresh);
    panel=fresh;
    window.scrollTo(0,0);
    bar.replaceChildren();
    const title=document.createElement('button');
    title.textContent='Coaches';
    title.onclick=openDirectory;
    bar.append(title);
    if (user) {
      const tag=document.createElement('span');
      tag.textContent='@'+user.username;
      if (user.verified) {
        const badge=document.createElement('span');
        badge.className='verified';
        badge.textContent='✓ Aegis Verified';
        tag.append(badge);
      }
      const account=document.createElement('button');
      account.textContent='Account';
      account.onclick=()=>show(settings);
      bar.append(tag,account);
    }
    const sign=document.createElement('button');
    sign.textContent=user?'Sign out':'Sign in';
    sign.onclick=async ()=>{
      if (!user) return openAccount();
      sign.disabled=true;
      try { await api('logout');user=null;openDirectory(); }
      catch (error) {sign.textContent='Retry sign out';sign.disabled=false;}
    };
    bar.append(sign);
    if (user?.adult===false && mount!==settings) {
      leave=null;
      return confirmAge(panel,()=>show(mount,request));
    }
    const cleanup=mount(panel,{api,user,openDirectory,openApplication,openRequests,openAccount,
      openChat:r=>show(chat,r),socketURL,request});
    leave=typeof cleanup==='function'?cleanup:null;
  }
  const openDirectory=()=>show(mountDirectory);
  const openApplication=()=>user?show(mountApplication):openAccount(openApplication);
  const openTeammates=()=>user?show(teammates):openAccount(openTeammates);
  function teammates(target,options) {
    let leave,closed=false;
    if (!document.querySelector('link[href="./teammates.css"]')) {
      const link=document.createElement('link');
      link.rel='stylesheet';
      link.href='./teammates.css';
      document.head.append(link);
    }
    target.textContent='Opening teammates…';
    import('./teammates.js').then(({mountTeammates})=>{
      if (!closed) leave=mountTeammates(target,{...options,mascot:profile.mascot});
    }).catch(error=>{target.textContent=error.message;});
    return ()=>{closed=true;leave?.();};
  }
  const openRequests=()=>user?show(requests):openAccount(openRequests);
  function requests(target,options) {
    // The shared list only offers chat on accepted sessions. It replaces its
    // section on every render, including after a failed accept or decline.
    let cancelled=[];
    const observer=new MutationObserver(()=>{
      for (const r of cancelled) {
        const row=target.querySelector('#coach-request-'+CSS.escape(r.id));
        if (!row) continue;
        const button=document.createElement('button');
        button.textContent='View chat history';
        button.className='outline';
        button.onclick=()=>show(history,r);
        row.append(button);
      }
    });
    observer.observe(target,{childList:true});
    mountRequests(target,{...options,api:async (action,input)=>{
      const data=await api(action,input);
      if (action==='mine') cancelled=data.requests.filter(r=>r.status==='cancelled');
      return data;
    }});
    return ()=>observer.disconnect();
  }
  function chat(target,options) {
    const r=options.request;
    if ([r.coach,r.player].includes('Deleted account')) return history(target,options);
    return mountSessionChat(target,{...options,api:async (action,input)=>{
      const data=await api(action,input);
      if (data.readOnly && target.isConnected) show(history,r);
      return data;
    }});
  }
  function history(target,{request}) {
    target.className='session-chat';
    target.innerHTML=`<button class="back">Back to sessions</button>
      <h2 tabindex="-1">Chat with Deleted account</h2>
      <p role="status">Loading messages…</p><ol class="log" tabindex="0" aria-label="Messages"></ol>`;
    target.querySelector('button').onclick=openRequests;
    target.querySelector('h2').focus();
    const status=target.querySelector('[role=status]');
    api('messages',{id:request.id}).then(({messages})=>{
      status.textContent=messages.length?'Read only · Last 100 messages':'No messages.';
      for (const m of messages) {
        const item=document.createElement('li');
        item.className='bubble';
        item.textContent=m.author+' · '+new Date(m.at*1000).toLocaleString()+' · '+m.text;
        target.querySelector('ol').append(item);
      }
    }).catch(error=>{status.textContent=error.message;});
  }
  function confirmAge(target,next) {
    target.className='tile account-form';
    target.innerHTML=`<form>
      <h2 tabindex="-1">Confirm your age</h2>
      ${birthField()}
      <p role="alert"></p>
      <button class="primary">Confirm</button>
      <button type="button" class="text-link" hidden>Delete my account</button>
    </form>`;
    const form=target.querySelector('form');
    const alert=form.querySelector('[role=alert]');
    const [confirm,remove]=form.querySelectorAll('button');
    form.querySelector('h2').focus();
    remove.onclick=()=>show(settings,'delete');
    form.onsubmit=async event=>{
      event.preventDefault();
      if (confirm.disabled) return;
      confirm.disabled=true;
      remove.hidden=true;
      alert.textContent='';
      try {
        await api('confirm_age',{birthDate:form.elements.birthDate.value});
        if (!target.isConnected) return;
        user.adult=true;
        next();
      } catch (error) {
        alert.textContent=error.message;
        remove.hidden=error.message!=='Aegis accounts are for players 18 and older.';
        confirm.disabled=false;
      }
    };
  }
  function settings(target,{user:{username},request}) {
    target.className='tile account-form';
    target.innerHTML=`<h2 tabindex="-1">Account</h2>
      <p>Your download includes private marketplace data, including any coach evidence.</p>
      <button class="primary">Download my data</button>
      <p role="status"></p>
      <button class="text-link" aria-expanded="false" aria-controls="delete-account">Delete account</button>
      <form id="delete-account" hidden>
        <p id="delete-warning">This permanently deletes your marketplace account and listing, signs you out everywhere,
        cancels pending and future sessions and removes your chat text. Others keep their own messages.
        Limited report and verification records remain. Your username is reserved for 90 days.
        This does not delete your training data.</p>
        <label>Current password<input name="password" type="password" required autocomplete="current-password" aria-describedby="delete-warning"></label>
        <label>Type DELETE to confirm<input name="confirm" required pattern="DELETE" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
        <p role="alert"></p>
        <button class="primary">Permanently delete account</button>
        <button type="button" class="text-link">Cancel</button>
      </form>`;
    const [download,remove,submit,cancel]=target.querySelectorAll('button');
    const status=target.querySelector('[role=status]');
    const alert=target.querySelector('[role=alert]');
    const form=target.querySelector('form');
    target.querySelector('h2').focus();
    let part=downloadPart();
    download.onclick=async ()=>{
      download.disabled=remove.disabled=true;
      try {
        part=await downloadData(username,status,part);
        if (part) download.textContent=part.after?'Download next part':'Download my data';
      } catch (error) {
        status.textContent=error.message;
        if (part.after) download.textContent='Resume download';
      }
      finally { download.disabled=remove.disabled=false; }
    };
    remove.onclick=()=>{
      form.reset();
      alert.textContent='';
      form.hidden=!form.hidden;
      remove.setAttribute('aria-expanded',String(!form.hidden));
      download.disabled=!form.hidden;
      (form.hidden?remove:form.elements.password).focus();
    };
    cancel.onclick=remove.onclick;
    if (request==='delete') remove.click();
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled || form.elements.confirm.value!=='DELETE') return;
      submit.disabled=cancel.disabled=remove.disabled=true;
      for (const button of bar.querySelectorAll('button')) button.disabled=true;
      status.textContent='Deleting account…';
      alert.textContent='';
      try {
        await api('delete_account',{username,password:form.elements.password.value});
      } catch (error) {
        alert.textContent=error.message;
        status.textContent='';
        submit.disabled=cancel.disabled=remove.disabled=false;
        for (const button of bar.querySelectorAll('button')) button.disabled=false;
        form.elements.password.focus();
        return;
      } finally { form.elements.password.value=''; }
      user=null;
      let notice='Marketplace account deleted.';
      try { await coachDrafts.remove('aegis.coach.'+username.toLowerCase()); }
      catch { notice+=' Could not clear the coach draft on this device.'; }
      show(done=>{
        done.className='tile';
        done.tabIndex=-1;
        done.textContent=notice;
        done.focus();
      });
    };
  }
  function openAccount(next=openDirectory) {
    show(target=>{
      let register=false;
      target.className='tile account-form';
      target.innerHTML=`<form>
        <h2>Sign in</h2>
        <p>One account for playing and coaching. Training progress stays on this device.</p>
        <label>Username<input name="username" required pattern="[a-zA-Z0-9_]{3,20}" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
        <label>Password<input type="password" name="password" required minlength="10" maxlength="128" autocomplete="current-password"></label>
        <div hidden></div>
        <p role="alert"></p>
        <button class="primary">Sign in</button>
        <button type="button" class="text-link">Create an account</button>
      </form>`;
      const form=target.querySelector('form');
      const button=form.querySelector('.primary');
      const swap=form.querySelector('.text-link');
      const alert=form.querySelector('[role=alert]');
      const password=form.elements.password;
      const birth=form.querySelector('div');
      form.elements.username.value=profile.handle;
      swap.onclick=()=>{
        register=!register;
        button.textContent=register?'Create account':'Sign in';
        form.querySelector('h2').textContent=button.textContent;
        swap.textContent=register?'I already have an account':'Create an account';
        password.autocomplete=register?'new-password':'current-password';
        birth.hidden=!register;
        birth.innerHTML=register?birthField():'';
        alert.textContent=register?'Use 3–20 letters, numbers or underscores and a password of at least 10 characters.':'';
      };
      form.onsubmit=async event=>{
        event.preventDefault();
        button.disabled=swap.disabled=true;
        alert.textContent='';
        try {
          user=await api(register?'register':'login',Object.fromEntries(new FormData(form)));
          password.value='';
          next();
        } catch(error) {
          alert.textContent=error.message;
          button.disabled=swap.disabled=false;
        }
      };
    });
  }
  api('me').then(me=>{
    user=me;
    if (start==='apply') openApplication();
    else if (start==='teammates') openTeammates();
    else openDirectory();
  }).catch(error=>{
    panel.className='tile';
    panel.textContent=error.message;
  });
  return ()=>{closed=true;leave?.();root.remove();};
}
