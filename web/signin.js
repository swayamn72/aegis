// Sign in, create account and password recovery. The host owns the session, recovery codes and navigation.
const line=d=>`<svg class="si-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const icons={
  close:line('M4 4l16 16M4 20 20 4'),
  mail:line('M4 4.500h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Zm-1.500 2L12 13l9.500-6.500'),
  lock:line('M5 10h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Zm2 0V7a5 5 0 0 1 10 0v3'),
  user:line('M12 3a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9ZM3.500 21.500a8.500 8.500 0 0 1 17 0'),
  key:line('M8 11a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm3.600 1.400L21 3m-5 5 3.500 3.500'),
  eye:line('M1.500 12S5 5 12 5s10.500 7 10.500 7S19 19 12 19 1.500 12 1.500 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'),
  hide:line('M1.500 12S5 5 12 5s10.500 7 10.500 7S19 19 12 19 1.500 12 1.500 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM4 21 20 3'),
  arrow:line('M3 12h18m-7-7 7 7-7 7'),
  google:`<svg class="si-google" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.500c3.540 0 6.710 1.220 9.210 3.600l6.850-6.850C35.900 2.380 30.470 0 24 0 14.620 0 6.510 5.380 2.560 13.220l7.980 6.190C12.430 13.720 17.740 9.500 24 9.500z"/>
    <path fill="#4285F4" d="M46.980 24.550c0-1.570-.15-3.090-.38-4.550H24v9.020h12.940c-.58 2.960-2.260 5.480-4.780 7.180l7.730 6c4.510-4.180 7.090-10.360 7.090-17.650z"/>
    <path fill="#FBBC05" d="M10.530 28.590c-.48-1.450-.76-2.990-.76-4.590s.27-3.140.76-4.590l-7.980-6.190C.92 16.460 0 20.120 0 24c0 3.880.92 7.540 2.560 10.780l7.970-6.190z"/>
    <path fill="#34A853" d="M24 48c6.480 0 11.930-2.130 15.890-5.810l-7.730-6c-2.150 1.450-4.920 2.300-8.160 2.300-6.260 0-11.570-4.220-13.470-9.910l-7.980 6.190C6.510 42.620 14.620 48 24 48z"/></svg>`,
};

// Static markup only. Anything the player typed is set through .value.
function field(name,label,glyph,attributes) {
  const secret=name==='password' || name==='confirm';
  return `<div class="si-field${secret?' secret':''}"><label>${icons[glyph]}<span class="si-hidden">${label}</span>
    <input name="${name}" type="${secret?'password':name==='email'?'email':'text'}" placeholder="${label}" required ${attributes}></label>
    ${secret?`<button type="button" class="si-reveal" aria-label="Show ${label.toLowerCase()}">${icons.eye}</button>`:''}</div>`;
}
const plain='autocapitalize="none" autocorrect="off" spellcheck="false"';
const identifier=()=>field('username','Email or username','mail',`maxlength="254" inputmode="email" autocomplete="username" ${plain}`);
const newPassword=label=>field('password',label,'lock','minlength="10" maxlength="128" autocomplete="new-password" aria-describedby="si-hint"');

const modes={
  login:{
    title:['Welcome','back'], submit:'Sign in', busy:'Signing in…',
    question:'New to Aegis?', swap:'Create account', to:'register',
    fields:()=>identifier()+field('password','Password','lock','maxlength="128" autocomplete="current-password"')+
      '<button type="button" class="si-forgot">Forgot password?</button>',
  },
  register:{
    title:['Join','Aegis'], submit:'Create account', busy:'Creating account…',
    question:'Already have an account?', swap:'Sign in', to:'login',
    fields:birthField=>field('username','Username','user',`pattern="[a-zA-Z0-9_]{3,20}" maxlength="20" autocomplete="username" aria-describedby="si-hint" ${plain}`)+
      field('email','Email address','mail',`maxlength="254" autocomplete="email" aria-describedby="si-hint" ${plain}`)+
      newPassword('Password')+
      `<p id="si-hint">Use 3–20 letters, numbers or underscores for your username and at least 10 characters for your password. Your email stays private.</p>
      <div class="si-birth">${birthField()}</div>`,
  },
  recover:{
    title:['Reset','password'], submit:'Reset password', busy:'Resetting password…',
    question:'Remembered it?', swap:'Sign in', to:'login',
    fields:()=>`<p id="si-hint">Enter one of your saved recovery codes and a new password of at least 10 characters. We don’t send reset emails.
      Resetting signs you out everywhere and removes a Google account you linked later.</p>`+
      identifier()+
      field('code','Recovery code','key','maxlength="40" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"')+
      newPassword('New password')+
      field('confirm','Confirm new password','lock','maxlength="128" autocomplete="new-password"'),
  },
};

export function mountSignIn(target,{profile,api,onSuccess,onClose,startError,birthField,accountErrors,normalizeCode,googleOptions,startGoogle}) {
  let mode, form, showError, busy=false;
  const typed={login:'',username:profile?.handle||'',email:''};
  target.classList.add('account-form','carbon-signin');
  target.innerHTML=`<header class="si-top">
      <div class="si-logo"><img src="./logo.webp" alt="Aegis"></div>
      <button type="button" class="si-close" aria-label="Close">${icons.close}</button>
    </header>
    <div class="si-body">
      <div class="si-hero"><div class="si-stage">
        <div class="si-art" aria-hidden="true">
          <svg class="si-mark" viewBox="0 0 431 345"><path d="M196 0h68l167 283h-70L235 69 78 345H0Z"/></svg>
          <img src="./aegi-yellow.webp" alt="" width="512" height="512">
        </div>
        <h2 tabindex="-1"><span></span> <span></span></h2>
      </div></div>
      <div class="si-panel">
        <div class="google-signin">
          <button type="button" class="si-google-button">${icons.google}<span>Continue with Google</span></button>
          <p class="si-error" role="alert"></p>
        </div>
        <p class="si-or">or</p>
        <form></form>
        <p class="si-switch"><span></span> <button type="button"></button></p>
        <div class="si-guest"><button type="button">Continue as guest ${icons.arrow}</button></div>
      </div>
    </div>`;
  const find=selector=>target.querySelector(selector);
  const title=find('h2'), google=find('.google-signin'), googleButton=find('.si-google-button');
  const googleError=google.querySelector('[role=alert]'), swap=find('.si-switch button');
  form=find('form');

  function setBusy(on) {
    busy=on;
    for (const button of target.querySelectorAll('button')) button.disabled=on;
    form.setAttribute('aria-busy',String(on));
  }

  function remember() {
    const {username,email}=form.elements;
    if (mode==='register') {
      typed.username=username.value.trim();
      typed.email=email.value.trim();
      typed.login=typed.email||typed.username;
    } else {
      typed.login=username.value.trim();
      if (typed.login) typed[typed.login.includes('@')?'email':'username']=typed.login;
    }
  }

  // Each state gets a new form, so passwords, codes and old errors never carry over.
  function change(next) {
    if (busy) return;
    if (mode) remember();
    mode=next;
    const view=modes[mode], fresh=document.createElement('form');
    fresh.innerHTML=view.fields(birthField)+`<p class="si-error" role="alert"></p><button class="primary">${view.submit}</button>`;
    form.replaceWith(fresh);
    form=fresh;
    target.dataset.mode=mode;
    title.querySelectorAll('span').forEach((span,i)=>{span.textContent=view.title[i];});
    find('.si-switch span').textContent=view.question;
    swap.textContent=view.swap;
    google.hidden=find('.si-or').hidden=mode==='recover';
    googleError.textContent='';

    const {username,email}=form.elements;
    username.value=mode==='register'?typed.username:typed.login;
    if (email) email.value=typed.email;
    showError=accountErrors(form);
    form.querySelector('.si-forgot')?.addEventListener('click',()=>change('recover'));
    for (const button of form.querySelectorAll('.si-reveal')) {
      button.addEventListener('click',()=>reveal(button,button.parentElement.querySelector('input').type==='password'));
    }
    form.addEventListener('submit',submit);
    title.focus({preventScroll:true});
    if (target.closest('#home.browsing')) window.scrollTo(0,0);
    else title.scrollIntoView({block:'nearest'});
  }

  function reveal(button,on) {
    const input=button.parentElement.querySelector('input');
    input.type=on?'text':'password';
    button.setAttribute('aria-label',(on?'Hide ':'Show ')+input.placeholder.toLowerCase());
    button.innerHTML=on?icons.hide:icons.eye;
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const {username,email,password,code,confirm,birthDate,acceptTerms}=form.elements;
    if (confirm && password.value!==confirm.value) return showError('Passwords don’t match.',confirm);
    const input={username:username.value.trim(),password:password.value};
    if (mode==='register') Object.assign(input,{email:email.value.trim(),birthDate:birthDate.value,acceptTerms:acceptTerms.checked});
    if (mode==='recover') input.code=normalizeCode(code.value);
    const button=form.querySelector('.primary');
    for (const toggle of form.querySelectorAll('.si-reveal')) reveal(toggle,false);
    showError();
    googleError.textContent='';
    setBusy(true);
    button.textContent=modes[mode].busy;
    let result;
    try { result=await api(mode,input); }
    catch (error) {
      setBusy(false);
      button.textContent=modes[mode].submit;
      if (!target.isConnected) return;
      button.focus({preventScroll:true}); // The error helper moves focus on when it knows the field.
      showError(error.message==='Wrong username or password.'?'Check your email or username and password.':error.message);
      return;
    }
    for (const secret of [password,confirm,code]) if (secret) secret.value='';
    // The session exists now, so the host must hear about it even if this screen has gone.
    try { await onSuccess(result); }
    catch {
      if (!target.isConnected) return;
      find('.si-close').disabled=false;
      showError('You’re signed in, but this page couldn’t continue. Close it or reload to carry on.');
    }
  }

  googleButton.addEventListener('click',async ()=>{
    if (busy) return;
    googleError.textContent='';
    showError();
    setBusy(true);
    let problem='';
    try {
      if (await googleOptions()) await startGoogle();
      else problem='Google sign-in isn’t available here yet. Use your email or username below.';
    } catch (error) { problem=error.message; }
    setBusy(false);
    if (!target.isConnected) return;
    googleError.textContent=problem;
    googleButton.focus({preventScroll:true});
  });
  swap.addEventListener('click',()=>change(modes[mode].to));
  for (const button of [find('.si-close'),find('.si-guest button')]) button.addEventListener('click',()=>onClose());

  change('login');
  if (startError) showError(startError);
}
