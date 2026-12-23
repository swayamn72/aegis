import {marketAPI as api, socketURL, coachDrafts, openExternalSignIn, canDownload} from './storage.js';
import {mountDirectory} from './coaches.js';
import {mountSignIn} from './signin.js';
import {mountAccount} from './account.js';
import {mountPlayerProfile} from './player-profile.js';
import {mountApplication,mountRequests} from './coach-tools.js';
import {mountSessionChat,mountChatHistory} from './session-chat.js';
import {icon,noticeDot,checkNotices} from './offers.js';
import {enter} from './motion.js';
import {renewAlerts} from './push.js';

for (const name of ['coaches','coach-tools','session-chat','account']) {
  const link=document.createElement('link');
  link.rel='stylesheet';
  link.href='./'+name+'.css';
  document.head.append(link);
}

// Keep the cursor on a failed page so a write limit doesn't restart a long export.
function downloadPart(after=null,number=1) {
  return {after,number,size:0,pages:0,parts:{requests:[],messages:[],reports:[],reviews:[],blocks:[],team_invites:[],team_messages:[],team_posts:[],offers:[],payments:[],refunds:[],disputes:[],waitlist:[],notices:[]}};
}

async function downloadData(username,status,part) {
  const {parts,number}=part;
  do {
    status.textContent='Preparing download · page '+(part.pages+1);
    const page=await api('export',{username,after:part.after});
    if (!status.isConnected) return;
    if (!part.pages) part.header=JSON.stringify({account:page.account,recovery:page.recovery,coach:page.coach,
      player_profile:page.player_profile,player_card:page.player_card,usage:page.usage}).slice(0,-1);
    for (const [key,chunks] of Object.entries(parts)) {
      if (!page[key]?.length) continue;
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

const recoveryHint='If you forget your password, one code lets you back in. Each code works once.';

export function normalizeCode(code) {
  return code.replace(/[\s-]/g,'').toUpperCase();
}

export function formatCode(code) {
  return normalizeCode(code).replace(/^(.{5})(?=.)/,'$1-');
}

export function recoveryText(username,codes) {
  return ['Aegis recovery codes for @'+username,'',...codes.map(formatCode),'',recoveryHint,
    'Keep these codes private. Creating new codes cancels this set.',''].join('\n');
}

// The page that starts a Google sign-in keeps a secret; only this tab can finish it.
async function googleStart(purpose,input={},then) {
  const bytes=crypto.getRandomValues(new Uint8Array(32));
  const binding=btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const {url}=await api('google_start',{...input,purpose,binding});
  sessionStorage.setItem('aegis.google',JSON.stringify({binding,purpose,then}));
  openExternalSignIn(url);
}

let googleEnabled;
function googleOptions() {
  return googleEnabled??=api('google_options').then(o=>o.google).catch(()=>{googleEnabled=undefined;return false;});
}

function birthField() {
  const today=new Date().toISOString().slice(0,10);
  return `<label>Date of birth<input class="ds-input" name="birthDate" type="date" required min="1900-01-01" max="${today}" autocomplete="off" aria-describedby="birth-hint"></label>
    <p id="birth-hint">You must be 18 or older. We only keep confirmation that you are, not your birth date.</p>
    <label class="terms-consent"><input type="checkbox" name="acceptTerms" required>
      <span>I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a>, the <a href="rules.html" target="_blank" rel="noopener">Community rules</a> and the <a href="privacy.html" target="_blank" rel="noopener">Privacy notice</a>.</span></label>`;
}

function accountChanged() {
  const event=new CustomEvent('aegis-account',{detail:{}});
  document.dispatchEvent(event);
  return event.detail.reload;
}

function accountErrors(form) {
  const alert=form.querySelector('[role=alert]');
  alert.id='account-error';
  function show(message='',field) {
    for (const input of form.querySelectorAll('[aria-invalid]')) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-errormessage');
    }
    alert.textContent=message;
    if (!message) return;
    const fields=field?[field]:[
      /birth|18 and older/i.test(message) && form.elements.birthDate,
      /username/i.test(message) && form.elements.username,
      /email/i.test(message) && (form.elements.email || form.elements.username),
      /code/i.test(message) && form.elements.code,
      /password/i.test(message) && form.elements.password,
    ].filter(Boolean);
    for (const input of fields) {
      input.setAttribute('aria-invalid','true');
      input.setAttribute('aria-errormessage',alert.id);
    }
    fields[0]?.focus();
    alert.scrollIntoView({block:'nearest'});
  }
  form.oninput=()=>show();
  form.addEventListener('invalid',event=>{
    event.preventDefault();
    const field=event.target;
    if (field!==form.querySelector(':invalid')) return;
    let hint=field.validationMessage;
    if (field.validity.patternMismatch && field.name==='username') hint='Use 3–20 letters, numbers or underscores.';
    if (field.pattern==='DELETE') hint='Type DELETE to confirm.';
    show(hint,field);
  },true);
  return show;
}

export function mountMarket(root,profile,{start,initialGame,initialKind,initialCoach,teams,onExplore}={}) {
  let user=null, leave, closed=false, googleOnly=false, opened=false;
  root.dataset.directory??=start==='pro'?'pro':'coach';
  const bar=document.createElement('div');
  bar.className='market-bar';
  let panel=document.createElement('div');
  root.replaceChildren(bar,panel);
  root.addEventListener('notices-read',event=>noticeDot(event.detail));
  function show(mount,request,transition) {
    if (closed) return;
    leave?.();
    checkNotices(api,user);
    renewAlerts(api,user?.adult===false?null:user?.username).catch(()=>{}); // Home tries again.
    const fresh=document.createElement('div');
    panel.replaceWith(fresh);
    panel=fresh;
    enter(panel,transition || (!opened?'fade':mount===mountDirectory?'back':'forward'));
    opened=true;
    window.scrollTo(0,0);
    bar.replaceChildren();
    const title=document.createElement('button');
    title.textContent='Coaches';
    title.onclick=openDirectory;
    bar.append(title);
    if (user) {
      // One compact chip opens the account page; bookings live in the page's own tabs.
      const account=document.createElement('button');
      account.className='market-account';
      account.setAttribute('aria-label','Account');
      account.append(Object.assign(document.createElement('span'),{textContent:'@'+user.username}));
      if (user.verified) {
        const badge=document.createElement('span');
        badge.className='verified ds-badge success';
        badge.append(icon('verified'),'Verified');
        account.append(badge);
      }
      account.onclick=()=>show(settings);
      bar.append(account);
    }
    const sign=document.createElement('button');
    if (user) {
      sign.className='market-sign-out';
      sign.setAttribute('aria-label','Sign out');
      sign.title='Sign out';
      sign.append(icon('logout'));
    } else sign.textContent='Sign in';
    sign.onclick=async ()=>{
      if (!user) return openAccount();
      sign.disabled=true;
      try { await api('logout');user=null;await accountChanged();afterSignIn(); }
      catch (error) {
        sign.replaceChildren('Retry sign out');
        sign.setAttribute('aria-label','Retry sign out');
        sign.disabled=false;
        const host=sign.parentElement;
        if (!host) return;
        let alert=host.querySelector('[role=alert]');
        if (!alert) {
          alert=document.createElement('p');
          alert.setAttribute('role','alert');
          host.append(alert);
        }
        alert.textContent=error.message;
      }
    };
    bar.append(sign);
    if (user?.adult===false && mount!==settings) {
      leave=null;
      return confirmAge(panel,()=>show(mount,request));
    }
    const cleanup=mount(panel,{api,user,mascot:profile.mascot,openDirectory,openApplication,openRequests,openAccount,
      nav:accountNav(),
      openChat:r=>show(chat,r),openHistory:r=>show(history,r),socketURL,request,initialGame,initialKind,onExplore,
      openDetail:detail=>show(mountDirectory,{detail},'forward'),
      initialDetail:mount===mountDirectory?request?.detail:undefined,
      initialCoach:mount===mountDirectory?request?.coach:undefined,
      pendingBooking:mount===mountDirectory?request?.booking:undefined,
      directoryReturn:mount===mountDirectory?request?.directoryReturn:undefined,
      signInFromList:(directoryReturn,next)=>{
        const resume=()=>show(mountDirectory,{directoryReturn});
        openAccount(next || resume,undefined,resume);
      },
      signInToBook:(coach,booking,directoryReturn)=>{
        const resume=()=>show(mountDirectory,{coach,booking,directoryReturn});
        const cancel=()=>show(mountDirectory,{coach,directoryReturn,booking:{profileOnly:true,id:booking.id}});
        openAccount(resume,undefined,directoryReturn?cancel:afterSignIn);
      }});
    leave=typeof cleanup==='function'?cleanup:null;
  }
  function accountNav() {
    return {
      explore:onExplore || (()=>location.assign('./')),
      recruit:()=>show(teammates,{initialTab:'posts'}),
      bookings:()=>openRequests(),
      inbox:()=>show(teammates,{initialTab:'invites'}),
      profile:()=>show(settings),
    };
  }
  const openDirectory=()=>show(mountDirectory);
  const afterSignIn=onExplore || openDirectory;
  const openApplication=tab=>user?show(mountApplication,tab==='availability'?tab:undefined):openAccount(openApplication);
  const openTeammates=()=>user?show(teammates):openAccount(openTeammates);
  // Alerts and the Inbox button open one tab, and keep it through sign-in.
  const inboxStarts={inbox:'invites',chats:'chats'};
  function openInbox(name) {
    if (user) show(teammates,{initialTab:inboxStarts[name]});
    else openAccount(()=>openInbox(name),undefined,afterSignIn,name);
  }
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
      if (!closed) leave=mountTeammates(target,{...options,...(options.request??teams),onExplore:options.nav.explore,openProfile:()=>show(settings)});
    }).catch(error=>{target.textContent=error.message;});
    return ()=>{closed=true;leave?.();};
  }
  const openRequests=id=>user?show(requests,id):openAccount(()=>openRequests(id));
  function staff(target) {
    if (!user?.staff || window.Capacitor?.isNativePlatform?.()) return;
    const back=document.createElement('button'), workspace=document.createElement('div');
    target.className='staff-host';
    const top=document.createElement('div'),logo=document.createElement('div');
    top.className='staff-top';
    logo.className='staff-brand';
    logo.append(Object.assign(document.createElement('img'),{alt:'Aegis',src:'./logo.webp'}));
    back.className='text-link';
    back.append(icon('arrow-left'),'Back to account');
    back.onclick=()=>show(settings);
    top.append(logo,back);
    target.append(top,workspace);
    back.focus({preventScroll:true});
    import('./staff.js').then(({mountStaff})=>{
      if (target.isConnected) mountStaff(workspace,api);
    }).catch(()=>{workspace.textContent='Could not open staff tools. Go back and try again.';});
  }
  function requests(target,options) {
    return mountRequests(target,{...options,selectedId:options.request});
  }
  function conversation(target,options,readOnly) {
    const {request:r}=options;
    const home=target.closest('#home');
    const previousTitle=document.title;
    const back=()=>r.returnDashboard?show(mountApplication,r.returnDashboard):
      openRequests(r.returnBooking ?? (r.incoming?undefined:r.id));
    const mount=readOnly?mountChatHistory:mountSessionChat;
    let active=true;
    home?.classList.add('chat-open');
    document.title='Aegis · Chat with '+(r.incoming?r.player:r.coach);
    const cleanup=mount(target,{...options,openRequests:back,api:async (action,input)=>{
      const data=await api(action,input);
      if (active && !readOnly && data.readOnly && target.isConnected) show(history,r);
      return data;
    }});
    return ()=>{
      active=false;
      cleanup?.();
      home?.classList.remove('chat-open');
      document.title=previousTitle;
    };
  }
  function chat(target,options) {
    const r=options.request;
    return conversation(target,options,[r.coach,r.player].includes('Deleted account'));
  }
  function history(target,options) {
    return conversation(target,options,true);
  }
  function confirmAge(target,next) {
    target.className='ds-card account-form';
    target.innerHTML=`<form>
      <h2 tabindex="-1">Confirm your age</h2>
      ${birthField()}
      <p class="ds-error" role="alert"></p>
      <button class="ds-btn primary">Confirm</button>
      <button type="button" class="text-link" hidden>Delete my account</button>
    </form>`;
    const form=target.querySelector('form');
    const errorMessage=accountErrors(form);
    const [confirm,remove]=form.querySelectorAll('button');
    form.querySelector('h2').focus();
    remove.onclick=()=>show(settings,'delete');
    form.onsubmit=async event=>{
      event.preventDefault();
      if (confirm.disabled) return;
      confirm.disabled=true;
      remove.hidden=true;
      errorMessage();
      try {
        await api('confirm_age',{birthDate:form.elements.birthDate.value});
        if (!target.isConnected) return;
        user.adult=true;
        next();
      } catch (error) {
        errorMessage(error.message);
        remove.hidden=error.message!=='Aegis accounts are for players 18 and older.';
        confirm.disabled=false;
      }
    };
  }
  function saveCodes(codes,next) {
    show(target=>{
      bar.replaceChildren();
      target.className='ds-card account-form';
      target.innerHTML=`
        <h2 tabindex="-1">Save your recovery codes</h2>
        <p>${recoveryHint}</p>
        <div class="recovery-grid"></div>
        <p class="account-hint">Keep these private. You won’t see them again.</p>
        <div class="code-actions"><button class="ds-btn">Copy</button><button class="ds-btn">Download .txt</button></div>
        <p role="status"></p>
        <label class="saved-codes"><input type="checkbox" required>I saved them</label>
        <button class="ds-btn primary" disabled>Continue</button>`;
      const grid=target.querySelector('.recovery-grid');
      for (const code of codes) {
        const item=document.createElement('code');
        item.textContent=formatCode(code);
        grid.append(item);
      }
      const [copy,download,done]=target.querySelectorAll('button');
      const status=target.querySelector('[role=status]');
      const saved=target.querySelector('input');
      const text=recoveryText(user.username,codes);
      download.hidden=!canDownload;
      copy.onclick=async ()=>{
        try {
          await navigator.clipboard.writeText(text);
          status.textContent='Codes copied. Paste them somewhere safe.';
        } catch { status.textContent='Could not copy. Select the codes or write them down.'; }
      };
      download.onclick=()=>{
        const link=document.createElement('a');
        link.download='aegis-recovery-codes.txt';
        link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        status.textContent='Check that the file was saved before continuing.';
      };
      saved.onchange=()=>{done.disabled=!saved.checked;};
      done.onclick=()=>{if (saved.checked) next();};
      target.querySelector('h2').focus();
    });
  }
  function regenerate(target,{user:{username},request}) {
    target.className='ds-card account-form';
    target.innerHTML=`<form>
      <h2 tabindex="-1">Create new codes</h2>
      <p>This replaces all your old recovery codes.</p>
      <label>Current password<input class="ds-input" name="password" type="password" required autocomplete="current-password"></label>
      <p class="ds-error" role="alert"></p>
      <button class="ds-btn primary">Create new codes</button>
      <button type="button" class="text-link">Cancel</button>
    </form>`;
    const form=target.querySelector('form');
    const [submit,cancel]=form.querySelectorAll('button');
    const errorMessage=accountErrors(form);
    target.querySelector('h2').focus();
    cancel.onclick=()=>show(settings,'security');
    const confirmed=request==='google-codes';
    if (confirmed || googleOnly) {
      const field=form.elements.password;
      field.disabled=field.parentElement.hidden=true;
      if (!confirmed) {
        submit.textContent='Confirm with Google';
        form.onsubmit=async event=>{
          event.preventDefault();
          submit.disabled=cancel.disabled=true;
          try { await googleStart('confirm',{},'codes'); }
          catch (error) { errorMessage(error.message); }
          // On phones the app stays open behind the browser.
          finally { submit.disabled=cancel.disabled=false; }
        };
        return;
      }
    }
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled=cancel.disabled=true;
      errorMessage();
      try {
        const data=await api('recovery_regenerate',confirmed?{username,google:true}:{username,password:form.elements.password.value});
        if (target.isConnected) saveCodes(data.recoveryCodes,()=>show(settings,'security'));
      } catch (error) {
        errorMessage(error.message);
        submit.disabled=cancel.disabled=false;
        (confirmed?submit:form.elements.password).focus();
      } finally { form.elements.password.value=''; }
    };
  }
  // A block hides the coach from discovery, so the player needs a way back
  // even if the pair never had a session or a chat.
  function blockedPlayers() {
    const details=document.createElement('details');
    details.innerHTML=`<summary>Blocked players</summary>
      <div class="block-list"></div><p role="status"></p>
      <button class="text-link">Show more</button><p role="alert" class="ds-error"></p>`;
    const list=details.querySelector('.block-list');
    const status=details.querySelector('[role=status]');
    const error=details.querySelector('[role=alert]');
    const more=details.querySelector('button');
    let after;
    function row(player) {
      const item=document.createElement('div');
      const name=document.createElement('strong');
      name.textContent='@'+player.username;
      name.id='blocked-'+player.id;
      const button=document.createElement('button');
      button.className='text-link';
      button.textContent='Unblock';
      button.setAttribute('aria-describedby',name.id);
      button.onclick=()=>{
        const cancel=document.createElement('button');
        cancel.className='text-link';
        cancel.textContent='Cancel';
        cancel.dataset.cancel='';
        const confirm=document.createElement('button');
        confirm.className='ds-btn';
        confirm.textContent='Confirm unblock';
        confirm.setAttribute('aria-describedby',name.id);
        cancel.onclick=()=>{item.replaceChildren(name,button);button.focus();};
        confirm.onclick=async()=>{
          cancel.disabled=confirm.disabled=true;
          error.textContent='';
          try {
            await api('unblock',{targetId:player.id});
            item.remove();
            status.textContent=player.username+' unblocked.';
            details.querySelector('summary').focus();
          } catch(e) {
            error.textContent=e.message;
            cancel.disabled=confirm.disabled=false;
            confirm.focus();
          }
        };
        item.replaceChildren(name,cancel,confirm);
        cancel.focus();
      };
      item.append(name,button);
      return item;
    }
    more.onclick=async()=>{
      const focused=document.activeElement===more;
      let next=more;
      more.disabled=true;
      status.textContent='Loading…';
      error.textContent='';
      try {
        const page=await api('blocks',after?{after}:{});
        const items=page.blocks.map(row);
        list.append(...items);
        next=items[0]?.querySelector('button') ?? details.querySelector('summary');
        after=page.next;
        more.hidden=!after;
        more.textContent='Show more';
        status.textContent=list.childElementCount?'':'No blocked players.';
      } catch(e) {
        status.textContent='';
        error.textContent=e.message;
        more.textContent='Try again';
      } finally {
        more.disabled=false;
        // Disabling the button drops its focus. Leave focus alone if it has moved on.
        if (focused && [more,document.body,null].includes(document.activeElement)) next.focus();
      }
    };
    details.addEventListener('toggle',()=>more.click(),{once:true});
    return details;
  }
  function accountSafety(section) {
    section.innerHTML=`<h3>Recovery codes</h3>
      <p class="code-banner" hidden>Create recovery codes so you never get locked out.</p>
      <button class="text-link">Create new codes</button>
      <p class="ds-error" role="alert"></p>
      <h3>Signed-in devices</h3>
      <p>Signing out everywhere ends this session and all other browser and phone sessions.</p>
      <div class="device-list">Checking phones…</div>
      <button class="text-link sign-out-all">Sign out of all devices</button>
      <p class="ds-error" role="alert"></p>`;
    const [create,all]=section.querySelectorAll('button');
    const [codeError,deviceError]=section.querySelectorAll('[role=alert]');
    const list=section.querySelector('.device-list');
    // Retrying removes the focused button, so focus moves to the heading above it.
    const [codeTitle,deviceTitle]=section.querySelectorAll('h3');
    codeTitle.tabIndex=deviceTitle.tabIndex=-1;
    create.onclick=()=>show(regenerate);
    const google=document.createElement('div');
    google.className='google-account';
    section.append(google);
    function recovery() {
      codeError.textContent='';
      Promise.all([api('recovery_status'),googleOptions()]).then(([{remaining,google:linked},enabled])=>{
        codeTitle.textContent='Recovery codes · '+remaining+' left';
        section.querySelector('.code-banner').hidden=remaining!==0;
        googleOnly=!!linked && !linked.passwordSet;
        section.dispatchEvent(new Event('google-status'));
        if (linked || enabled) googleSection(google,linked);
      }).catch(error=>{
        const retry=document.createElement('button');
        retry.className='text-link';
        retry.textContent='Retry recovery status';
        retry.onclick=()=>{codeTitle.focus();recovery();};
        codeError.replaceChildren(error.message,' ',retry);
      });
    }
    recovery();
    async function signOut(device) {
      const buttons=[...section.querySelectorAll('button')].filter(button=>!button.disabled);
      const setBusy=busy=>{for (const button of buttons) button.disabled=busy;};
      setBusy(true);
      deviceError.textContent='';
      try {
        if (device) await api('device_revoke',{family:device.family});
        else await api('logout_all');
        if (device && !device.current) {
          if (!section.isConnected) return;
          setBusy(false);
          confirmation.hidden=true;
          deviceTitle.focus();
          return devices();
        }
        user=null;
        await accountChanged();
        afterSignIn();
      } catch (error) {
        deviceError.textContent=error.message;
        setBusy(false);
        confirmation.querySelector('.ds-btn').focus();
      }
    }
    const confirmation=document.createElement('div');
    confirmation.className='device-confirm';
    confirmation.setAttribute('role','group');
    confirmation.setAttribute('aria-labelledby','device-confirm-prompt');
    confirmation.hidden=true;
    all.after(confirmation);
    function confirmSignOut(trigger,device) {
      deviceError.textContent='';
      const prompt=document.createElement('p');
      prompt.id='device-confirm-prompt';
      prompt.textContent=device?'Sign out of '+device.label+'?':'Sign out everywhere, including this session?';
      const cancel=document.createElement('button');
      cancel.textContent='Cancel';
      cancel.className='text-link';
      cancel.dataset.cancel='';
      const confirm=document.createElement('button');
      confirm.textContent='Confirm sign out';
      confirm.className='ds-btn';
      cancel.onclick=()=>{deviceError.textContent='';confirmation.hidden=true;trigger.focus();};
      confirm.onclick=()=>signOut(device);
      confirmation.replaceChildren(prompt,cancel,confirm);
      confirmation.hidden=false;
      cancel.focus();
    }
    all.onclick=()=>confirmSignOut(all);
    function devices() {
      deviceError.textContent='';
      list.textContent='Checking phones…';
      list.setAttribute('aria-busy','true');
      api('devices').then(({devices})=>{
        list.textContent=devices.length?'':'No phones signed in.';
        for (const [index,device] of devices.entries()) {
          const row=document.createElement('div');
          const label=document.createElement('strong');
          label.id='device-'+index;
          label.textContent=device.label+(device.current?' · This device':'');
          const times=document.createElement('small');
          times.textContent='Signed in '+new Date(device.created*1000).toLocaleDateString()+
            ' · Last used '+new Date(device.lastUsed*1000).toLocaleString();
          const button=document.createElement('button');
          button.textContent='Sign out';
          button.className='text-link';
          button.setAttribute('aria-describedby',label.id);
          button.onclick=()=>confirmSignOut(button,device);
          row.append(label,times,button);
          list.append(row);
        }
      }).catch(error=>{
        deviceError.textContent=error.message;
        const retry=document.createElement('button');
        retry.className='text-link';
        retry.textContent='Retry devices';
        retry.onclick=()=>{deviceTitle.focus();devices();};
        list.replaceChildren(retry);
      }).finally(()=>list.removeAttribute('aria-busy'));
    }
    devices();
  }
  function googleSection(box,linked) {
    box.innerHTML=`<h3>Google sign-in</h3><p></p>
      <form hidden><label>Current password<input class="ds-input" name="password" type="password" required autocomplete="current-password"></label>
      <p class="ds-error" role="alert"></p><button class="ds-btn"></button> <button type="button" class="text-link">Cancel</button></form>
      <button class="text-link" hidden></button>`;
    const note=box.querySelector('p'), form=box.querySelector('form'), open=box.querySelector(':scope > button');
    const [submit,cancel]=form.querySelectorAll('button');
    const errorMessage=accountErrors(form);
    form.querySelector('[role=alert]').id='google-error';
    const username=user.username;
    if (!linked) {
      note.textContent='Sign in with your Google account as well as your password. Aegis stores only an ID from Google, not your email.';
      open.textContent=submit.textContent='Link Google account';
    } else if (linked.passwordSet) {
      note.textContent='Linked. You can sign in with Google or your password.';
      open.textContent=submit.textContent='Remove Google sign-in';
    } else {
      note.textContent='You sign in with Google. To also use a password, choose "Forgot password?" on the sign-in screen and use a recovery code.';
      return;
    }
    open.hidden=false;
    open.onclick=()=>{form.hidden=false;open.hidden=true;form.elements.password.focus();};
    cancel.onclick=()=>{form.reset();errorMessage();form.hidden=true;open.hidden=false;open.focus();};
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled=cancel.disabled=true;
      errorMessage();
      const password=form.elements.password.value;
      try {
        if (linked) {
          await api('google_unlink',{username,password});
          if (box.isConnected) show(settings,'google-removed');
        } else {
          await googleStart('link',{username,password},'link');
          submit.disabled=cancel.disabled=false;
        }
      } catch (error) {
        errorMessage(error.message);
        submit.disabled=cancel.disabled=false;
        form.elements.password.focus();
      } finally { form.elements.password.value=''; }
    };
  }
  function settings(target,{user:{username},request}) {
    const security=document.createElement('section');
    security.className='account-safety';
    const data=document.createElement('section');
    data.innerHTML=`<p>Your download includes private marketplace data, including any coach evidence.</p>
      <button class="ds-btn">Download my data</button>
      <p class="account-status" role="status"></p>
      <p class="ds-error" role="alert"></p>
      <button class="text-link" aria-expanded="false" aria-controls="delete-account">Delete account</button>
      <form id="delete-account" hidden>
        <p id="delete-warning">This permanently deletes your marketplace account and listing, signs you out everywhere,
        cancels pending and future sessions and removes your chat text. Others keep their own messages.
        Limited report and verification records remain. Your username is reserved for 90 days.
        This does not delete your training data.</p>
        <label>Current password<input class="ds-input" name="password" type="password" required autocomplete="current-password" aria-describedby="delete-warning"></label>
        <label>Type DELETE to confirm<input class="ds-input" name="confirm" required pattern="DELETE" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
        <p class="ds-error" role="alert"></p>
        <button class="ds-btn primary">Permanently delete account</button>
        <button type="button" class="text-link">Cancel</button>
      </form>`;
    const [download,remove,submit,cancel]=data.querySelectorAll('button');
    const status=data.querySelector('.account-status');
    const downloadError=data.querySelector('[role=alert]');
    const form=data.querySelector('form');
    const errorMessage=accountErrors(form);
    let unmount;
    if (user.adult) {
      accountSafety(security);
      security.append(blockedPlayers());
      unmount=mountAccount(target,{
        api,user,request,security,data,sign:bar.querySelector('.market-sign-out'),
        openProfile:()=>openPlayerProfile(()=>show(settings),true),
        openCard:()=>show(teammates,{initialTab:'edit',onCardReturn:saved=>show(settings,saved?'card-saved':undefined)}),
        openSeller:()=>openApplication(),openStaff:()=>show(staff),
        nav:accountNav(),
      });
    } else {
      // A pending age confirmation allows only export and deletion.
      target.className='ds-card account-form';
      target.innerHTML='<h2 tabindex="-1">Account</h2>';
      target.append(data);
      target.querySelector('h2').focus();
    }
    let part=downloadPart();
    download.onclick=async ()=>{
      downloadError.textContent='';
      if (!canDownload) {status.textContent='Sign in to Aegis in a web browser to download your data.';return;}
      download.disabled=remove.disabled=true;
      try {
        part=await downloadData(username,status,part);
        if (part) download.textContent=part.after?'Download next part':'Download my data';
      } catch (error) {
        status.textContent='';
        downloadError.textContent=error.message;
        if (part.after) download.textContent='Resume download';
      }
      finally { download.disabled=remove.disabled=false; }
    };
    remove.onclick=()=>{
      form.reset();
      downloadError.textContent='';
      errorMessage();
      form.hidden=!form.hidden;
      remove.setAttribute('aria-expanded',String(!form.hidden));
      download.disabled=!form.hidden;
      (form.hidden?remove:form.elements.password).focus();
    };
    cancel.onclick=remove.onclick;
    const googleDelete=request==='google-delete';
    if (request==='delete' || googleDelete) remove.click();
    const done={'google-linked':'Google sign-in linked.','google-removed':'Google sign-in removed.'}[request];
    if (done || request?.error) {
      const message=document.createElement('p');
      message.setAttribute('role',done?'status':'alert');
      message.textContent=done || request.error;
      (user.adult?security:data).prepend(message);
    }
    // Accounts without a known password confirm deletion with Google instead.
    function useGoogle() {
      const field=form.elements.password;
      field.disabled=field.parentElement.hidden=true;
      if (googleDelete) {
        const confirmed=document.createElement('p');
        confirmed.textContent='Confirmed with Google.';
        field.parentElement.after(confirmed);
        return;
      }
      submit.textContent='Confirm with Google';
      form.dataset.google='start';
    }
    if (googleDelete) useGoogle();
    else security.addEventListener('google-status',()=>{if (googleOnly) useGoogle();});
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled || form.elements.confirm.value!=='DELETE') return;
      if (form.dataset.google==='start') {
        submit.disabled=cancel.disabled=true;
        try { await googleStart('confirm',{},'delete'); }
        catch (error) { errorMessage(error.message); }
        finally { submit.disabled=cancel.disabled=false; }
        return;
      }
      submit.disabled=cancel.disabled=remove.disabled=true;
      const controls=[...bar.querySelectorAll('button'),...target.querySelectorAll('.ac-row,.ac-back,.market-sign-out,.xp-nav button')].filter(b=>!b.disabled);
      for (const button of controls) button.disabled=true;
      status.textContent='Deleting account…';
      errorMessage();
      try {
        await api('delete_account',googleDelete?{username,google:true}:{username,password:form.elements.password.value});
      } catch (error) {
        errorMessage(error.message);
        status.textContent='';
        submit.disabled=cancel.disabled=remove.disabled=false;
        for (const button of controls) button.disabled=false;
        form.elements.password.focus();
        return;
      } finally { form.elements.password.value=''; }
      user=null;
      await accountChanged();
      let draftError=false;
      try { await coachDrafts.remove('aegis.coach.'+username.toLowerCase()); }
      catch { draftError=true; }
      show(done=>{
        done.className='ds-card account-form';
        done.tabIndex=-1;
        done.textContent='Marketplace account deleted.';
        if (draftError) {
          const alert=document.createElement('p');
          alert.setAttribute('role','alert');
          alert.textContent='Could not clear the coach draft on this device.';
          done.append(alert);
        }
        done.focus();
      });
    };
    return unmount;
  }
  function accountScreen(title,mount) {
    show(target=>{
      const home=root.closest('#home');
      const previousTitle=document.title;
      home?.classList.add('auth-open');
      document.title='Aegis · '+title;
      const cleanup=mount(target);
      return ()=>{
        cleanup?.();
        home?.classList.remove('auth-open');
        document.title=previousTitle;
      };
    },undefined,'fade');
  }
  function openPlayerProfile(next,editing=false) {
    accountScreen('Player profile',target=>mountPlayerProfile(target,{
      api,user,editing,onSkip:next,onSave:editing?()=>show(settings,'profile-saved'):next,
    }));
  }
  function signupCodes(codes,next) {
    // Keep one-time recovery codes first. Resume the original booking or tryout after setup.
    saveCodes(codes,()=>openPlayerProfile(next));
  }
  function openAccount(next=openDirectory,startError,onClose=afterSignIn,resume) {
    accountScreen('Sign in',target=>mountSignIn(target,{
      api,profile,startError,birthField,accountErrors,normalizeCode,googleOptions,
      startGoogle:()=>googleStart('signin',{},resume),
      onClose,
      async onSuccess({recoveryCodes,...account}) {
        if (closed || !target.isConnected) return;
        user=account;
        await accountChanged();
        if (closed || !target.isConnected) return;
        if (recoveryCodes) signupCodes(recoveryCodes,next);
        else next();
      },
    }));
  }
  function googleSignup(ticket,binding,next) {
    show(target=>{
      target.className='ds-card account-form';
      target.innerHTML=`<form>
        <h2 tabindex="-1">Finish creating your account</h2>
        <p>Your Google account isn't linked to Aegis yet. Choose a username to create a new account.
        Already have one? Sign in with your password, then link Google from Account.</p>
        <label>Username<input class="ds-input" name="username" required pattern="[a-zA-Z0-9_]{3,20}" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
        ${birthField()}
        <p class="ds-error" role="alert"></p>
        <button class="ds-btn primary">Create account</button>
        <button type="button" class="text-link">Cancel</button>
      </form>`;
      const form=target.querySelector('form');
      const [submit,cancel]=form.querySelectorAll('button');
      const errorMessage=accountErrors(form);
      form.elements.username.value=profile.handle;
      target.querySelector('h2').focus();
      cancel.onclick=()=>{sessionStorage.removeItem('aegis.google');openAccount();};
      form.onsubmit=async event=>{
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled=cancel.disabled=true;
        errorMessage();
        try {
          const {recoveryCodes,...account}=await api('google_register',{ticket,binding,
            username:form.elements.username.value,birthDate:form.elements.birthDate.value,
            acceptTerms:form.elements.acceptTerms.checked});
          sessionStorage.removeItem('aegis.google');
          user=account;
          await accountChanged();
          if (target.isConnected) signupCodes(recoveryCodes,next);
        } catch (error) {
          errorMessage(error.message);
          submit.disabled=cancel.disabled=false;
        }
      };
    });
  }
  async function finishGoogle() {
    const ticket=sessionStorage.getItem('aegis.google.ticket');
    sessionStorage.removeItem('aegis.google.ticket');
    let pending=null;
    try { pending=JSON.parse(sessionStorage.getItem('aegis.google')); } catch {}
    const tab=pending?.purpose==='signin' && Object.hasOwn(inboxStarts,pending.then)?pending.then:undefined;
    const next=tab?()=>openInbox(tab):afterSignIn;
    const failed=message=>{
      sessionStorage.removeItem('aegis.google');
      if (user && pending?.purpose!=='signin') show(settings,{error:message});
      else openAccount(next,message,afterSignIn,tab);
    };
    if (!ticket || ticket==='failed' || !pending?.binding) return failed('Google sign-in was cancelled or did not finish. Please try again.');
    try {
      const data=await api('google_finish',{ticket,binding:pending.binding});
      if (data.needsAccount) return googleSignup(ticket,pending.binding,next);
      sessionStorage.removeItem('aegis.google');
      if (data.linked) return show(settings,'google-linked');
      if (data.confirmed) return pending.then==='codes'?show(regenerate,'google-codes'):show(settings,'google-delete');
      user=data;
      await accountChanged();
      next();
    } catch (error) { failed(error.message); }
  }
  // The first account lookup can fail before the requested screen mounts.
  // Retry the same destination unless the player has left this screen.
  function loadAccount() {
    panel.className='ds-skeleton market-loading';
    panel.textContent='Opening marketplace…';
    api('me').then(openStart,error=>{
      if (closed) return;
      panel.className='ds-card account-form';
      panel.setAttribute('role','alert');
      const retry=document.createElement('button');
      retry.type='button';
      retry.className='ds-btn primary';
      retry.textContent='Try again';
      retry.onclick=()=>{
        panel.removeAttribute('role');
        loadAccount();
      };
      panel.replaceChildren(error.message,retry);
    });
  }
  function openStart(me) {
    if (closed) return;
    user=me;
    if (start==='google') return finishGoogle();
    if (start==='apply') openApplication();
    else if (start==='account' || start==='signin') user?show(settings):openAccount(afterSignIn);
    else if (start==='bookings' || start==='requests' || start==='sessions') user?openRequests():openAccount(openRequests);
    else if (start==='logout') {
      if (!user) return openDirectory();
      api('logout').then(async ()=>{user=null;await accountChanged();openDirectory();})
        .catch(error=>{openDirectory();panel.prepend(Object.assign(document.createElement('p'),{role:'alert',textContent:error.message}));});
    }
    else if (start==='teammates') openTeammates();
    else if (start==='inbox' || start==='chats') openInbox(start);
    else if (initialCoach) show(mountDirectory,{coach:initialCoach});
    else openDirectory();
  }
  loadAccount();
  return ()=>{closed=true;leave?.();root.remove();};
}
