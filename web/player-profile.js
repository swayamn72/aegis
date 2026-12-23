// Private marketplace preferences: mascot, games and ranks. This is not training setup, a player card or a recruitment post.
// The screen shares its shell with Sign in, so signin.css must be loaded too.
const icon=(id,cls='')=>`<svg class="si-icon ${cls}" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const eyeOff='<svg class="si-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M1.500 12S5 5 12 5s10.500 7 10.500 7S19 19 12 19 1.500 12 1.500 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM4 21 20 3"/></svg>';
const mascots={play:'Blue',yellow:'Yellow',orange:'Orange',red:'Red'};
const maxGames=10;

export function mountPlayerProfile(target,{api,user,onSave,onSkip,editing=false}) {
  const {username}=user;
  let disposed=false, busy=false, catalog=[];
  target.classList.add('account-form','carbon-signin','carbon-profile');
  // Static markup only. Account data is set through .value, textContent and Option.
  target.innerHTML=`<header class="si-top">
      <div class="si-logo"><img src="./logo.webp" alt="Aegis"></div>
      <button type="button" class="pp-skip">${editing?'Cancel':'Skip for now'}</button>
    </header>
    <div class="si-body">
      <div class="si-hero"><div class="si-stage">
        <div class="si-art" aria-hidden="true">
          <svg class="si-mark" viewBox="0 0 431 345"><path d="M196 0h68l167 283h-70L235 69 78 345H0Z"/></svg>
          <img class="pp-hero" alt="" width="512" height="512">
        </div>
        <h2 tabindex="-1"><span>Player</span> <span>profile</span></h2>
      </div></div>
      <div class="si-panel">
        <div class="pp-load">
          <p role="status">Loading your profile…</p>
          <p class="si-error" role="alert"></p>
          <button type="button" class="pp-retry" hidden>Try again</button>
        </div>
        <form autocomplete="off" hidden>
          <fieldset>
            <legend class="pp-label">Choose your mascot</legend>
            <div class="pp-mascots">${Object.entries(mascots).map(([value,name])=>`<label class="pp-mascot">
              <input type="radio" name="mascot" value="${value}" aria-label="${name}">
              <img src="./aegi-${value}.webp" alt="" width="256" height="256">
              <span class="pp-check" aria-hidden="true">${icon('check')}</span></label>`).join('')}</div>
          </fieldset>
          <label class="pp-tag"><span class="pp-label">Gamer tag</span>
            <span class="pp-control"><input name="username" type="text" readonly>${icon('lock')}</span></label>
          <section aria-labelledby="pp-games-title">
            <div class="pp-games-head"><h3 class="pp-label" id="pp-games-title">Your games</h3>
              <button type="button" class="pp-add">${icon('plus')}Add game</button></div>
            <div class="pp-games"></div>
          </section>
          <p class="pp-note">${eyeOff}<span>Saving won’t list you on the recruitment board.</span></p>
          <p class="si-error" id="pp-error" role="alert"></p>
          <button class="primary">Save profile</button>
        </form>
      </div>
    </div>`;
  const find=selector=>target.querySelector(selector);
  const title=find('h2'), hero=find('.pp-hero'), skip=find('.pp-skip');
  const loading=find('.pp-load'), retry=find('.pp-retry');
  const form=find('form'), list=find('.pp-games'), add=find('.pp-add'), save=find('.primary'), alert=find('#pp-error');
  const controls=row=>({game:row.querySelector('[name=game]'),rank:row.querySelector('[name=rank]')});

  function showError(message='',field) {
    for (const input of form.querySelectorAll('[aria-invalid]')) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
    alert.textContent=message;
    if (!message) return;
    field?.setAttribute('aria-invalid','true');
    field?.setAttribute('aria-describedby',alert.id);
    (field||save).focus({preventScroll:true});
    alert.scrollIntoView({block:'nearest'});
  }

  function showMascot(value) {
    form.elements.mascot.value=value;
    hero.src=`./aegi-${value}.webp`;
  }

  function fillRanks({game,rank},value='') {
    const ranks=catalog.find(g=>g.slug===game.value)?.ranks||[];
    rank.replaceChildren(new Option('Select',''),...ranks.map(name=>new Option(name,name)));
    rank.value=ranks.includes(value)?value:'';
    rank.disabled=!game.value;
  }

  function addRow(saved) {
    const row=document.createElement('div');
    row.className='pp-game';
    row.innerHTML=['Game','Rank'].map(name=>`<label class="pp-cell"><span>${name}</span>
      <span class="pp-control"><select name="${name.toLowerCase()}"></select>${icon('chevron-down')}</span></label>`).join('')+
      `<button type="button" class="pp-remove">${icon('close')}</button>`;
    const fields=controls(row);
    // A title that has since been hidden is only offered in the row that already has it.
    fields.game.append(new Option('Select',''),
      ...catalog.filter(g=>!g.hidden || g.slug===saved?.slug).map(g=>new Option(g.name,g.slug)));
    fields.game.value=saved?.slug||'';
    fillRanks(fields,saved?.rank);
    fields.game.addEventListener('change',()=>{fillRanks(fields);refresh();});
    fields.rank.addEventListener('change',refresh);
    row.querySelector('.pp-remove').addEventListener('click',()=>{
      const next=row.nextElementSibling||row.previousElementSibling;
      row.remove();
      showError();
      controls(next||addRow()).game.focus();
      refresh();
    });
    list.append(row);
    return row;
  }

  function refresh() {
    const rows=[...list.children], chosen=rows.map(row=>controls(row).game.value);
    rows.forEach((row,i)=>{
      const {game,rank}=controls(row), remove=row.querySelector('.pp-remove');
      for (const option of game.options) {
        option.disabled=option.value!=='' && option.value!==game.value && chosen.includes(option.value);
      }
      for (const [name,input] of [['Game',game],['Rank',rank]]) {
        input.setAttribute('aria-label',name+' '+(i+1));
        // Lets a long name take a full line instead of being cut off.
        input.closest('.pp-cell').style.setProperty('--chars',input.selectedOptions[0]?.text.length||0);
      }
      remove.setAttribute('aria-label','Remove '+(game.value?game.selectedOptions[0].text:'game '+(i+1)));
      remove.hidden=rows.length===1 && !game.value;
    });
    add.disabled=rows.length>=maxGames || catalog.every(g=>g.hidden || chosen.includes(g.slug));
  }

  async function load() {
    const status=loading.querySelector('[role=status]'), error=loading.querySelector('[role=alert]');
    status.hidden=false;
    retry.hidden=true;
    error.textContent='';
    try {
      const data=await api('player_profile');
      if (disposed) return;
      if (data.username!==username) throw new Error('You’re signed in to a different account now. Reload the page to continue.');
      catalog=data.catalog;
      form.elements.username.value='@'+username;
      showMascot(Object.hasOwn(mascots,data.mascot)?data.mascot:'play');
      list.replaceChildren();
      for (const saved of data.games) addRow(saved);
      if (!data.games.length) addRow();
      refresh();
      loading.hidden=true;
      form.hidden=false;
    } catch (problem) {
      if (disposed) return;
      status.hidden=true;
      retry.hidden=false;
      error.textContent=problem.message||'Couldn’t load your profile.';
    }
  }

  function setBusy(on) {
    busy=form.inert=skip.disabled=on;
    form.setAttribute('aria-busy',String(on));
    save.textContent=on?'Saving…':'Save profile';
  }

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (busy) return;
    const rows=[...list.children].map(controls).filter(({game})=>game.value);
    const unranked=rows.find(({rank})=>!rank.value);
    if (unranked) return showError('Choose a rank for '+unranked.game.selectedOptions[0].text+'.',unranked.rank);
    const profile={mascot:form.elements.mascot.value,games:rows.map(({game,rank})=>({slug:game.value,rank:rank.value}))};
    showError();
    setBusy(true);
    try { await api('player_profile_save',{username,...profile}); }
    catch (error) {
      if (disposed) return;
      setBusy(false);
      return showError(error.message||'Couldn’t save your profile. Try again.');
    }
    if (disposed) return;
    try { await onSave(); }
    catch {
      if (disposed) return;
      setBusy(false);
      showError('Your profile is saved, but this page couldn’t continue. Close it or reload to carry on.');
    }
  });
  form.addEventListener('change',event=>{
    showError();
    if (event.target.name==='mascot') showMascot(event.target.value);
  });
  add.addEventListener('click',()=>{
    const row=[...list.children].find(item=>!controls(item).game.value)||addRow();
    refresh();
    controls(row).game.focus();
  });
  retry.addEventListener('click',()=>{title.focus({preventScroll:true});load();});
  skip.addEventListener('click',()=>onSkip());

  title.focus({preventScroll:true});
  load();
  return ()=>{disposed=true;};
}
