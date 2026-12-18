import {marketAPI as api, socketURL} from './storage.js';
import {mountDirectory} from './coaches.js';
import {mountApplication,mountRequests} from './coach-tools.js';
import {mountSessionChat} from './session-chat.js';

for (const name of ['coaches','coach-tools','session-chat']) {
  const link=document.createElement('link');
  link.rel='stylesheet';
  link.href='./'+name+'.css';
  document.head.append(link);
}

export function mountMarket(root,profile) {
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
      bar.append(tag);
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
    const cleanup=mount(panel,{api,user,openDirectory,openApplication,openRequests,openAccount,
      openChat:r=>show(mountSessionChat,r),socketURL,request});
    leave=typeof cleanup==='function'?cleanup:null;
  }
  const openDirectory=()=>show(mountDirectory);
  const openApplication=()=>user?show(mountApplication):openAccount(openApplication);
  const openRequests=()=>user?show(mountRequests):openAccount(openRequests);
  function openAccount(next=openDirectory) {
    show(target=>{
      let register=false;
      target.className='tile account-form';
      target.innerHTML=`<form>
        <h2>Sign in</h2>
        <p>One account for playing and coaching. Training progress stays on this device.</p>
        <label>Username<input name="username" required pattern="[a-zA-Z0-9_]{3,20}" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
        <label>Password<input type="password" name="password" required minlength="10" maxlength="128" autocomplete="current-password"></label>
        <p role="alert"></p>
        <button class="primary">Sign in</button>
        <button type="button" class="text-link">Create an account</button>
      </form>`;
      const form=target.querySelector('form');
      const button=form.querySelector('.primary');
      const swap=form.querySelector('.text-link');
      const alert=form.querySelector('[role=alert]');
      const password=form.elements.password;
      form.elements.username.value=profile.handle;
      swap.onclick=()=>{
        register=!register;
        button.textContent=register?'Create account':'Sign in';
        form.querySelector('h2').textContent=button.textContent;
        swap.textContent=register?'I already have an account':'Create an account';
        password.autocomplete=register?'new-password':'current-password';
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
  api('me').then(me=>{user=me;openDirectory();}).catch(error=>{
    panel.className='tile';
    panel.textContent=error.message;
  });
  return ()=>{closed=true;leave?.();root.remove();};
}
