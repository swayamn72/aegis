import {fee as service,money} from './offers.js';
export function pose(mascot, hour = new Date().getHours()) {
  if (mascot !== 'blue') return './aegi-' + mascot + '.png';
  return hour >= 23 || hour < 5 ? './aegi-sleep.webp' : './aegi-play.webp';
}

export function goalTiles(options, saved) {
  return options.map(({value,label,detail})=>({
    value, label, detail, selected:value===saved,
    icon:'./icon-'+(value==='coach'?'coaching':value)+'.webp',
  }));
}

export function coachPreview({tag,verified,reviewCount,rating,solo,team,price:offerPrice}) {
  const price=offerPrice??Math.min(...[solo,team].filter(n=>n>0));
  return {
    tag, verified, initials:tag.replaceAll('_','').slice(0,2).toUpperCase() || '?',
    stars:reviewCount ? '★ '+rating : '',
    fee:Number.isFinite(price) ? 'From ₹'+price.toLocaleString('en-IN') : '',
  };
}

function node(tag,text,cls) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  if (cls) el.className=cls;
  return el;
}

export function showGoals(root,options,saved,choose) {
  root.replaceChildren(...goalTiles(options,saved).map(({value,label,detail,icon,selected})=>{
    const button=node('button');
    button.dataset.goal=value;
    button.onclick=()=>choose(value);
    const image=node('img');
    image.alt='';
    image.src=icon;
    button.append(image,node('strong',label),node('small',detail));
    if (selected) {
      button.className='selected';
      button.append(node('span','Your goal'));
    }
    return button;
  }));
}

function card(coach,open,fees) {
  const {tag,initials,verified,stars,fee}=coachPreview(coach);
  const button=node('button');
  button.onclick=open;
  const avatar=node('span',initials,'avatar');
  avatar.setAttribute('aria-hidden','true');
  button.append(avatar,node('strong',tag));
  if (verified) button.append(node('small','✓ Verified','verified'));
  if (stars) button.append(node('span',stars,'stars'));
  if (coach.pro) button.append(node('small','Pro','verified'));
  if (fee) button.append(node('span',fee+(fees?' + '+money(service(coach.price,fees.player))+' fee':''),'fee'));
  return button;
}

// A late response must not repopulate Home after an account or view change.
export function showCoaches(section,api,open) {
  let active=true;
  section.hidden=true;
  requestAnimationFrame(()=>requestAnimationFrame(async ()=>{
    if (!active) return;
    try {
      const {coaches,fees}=await api('browse',{limit:3});
      if (!active || !coaches.length) return;
      section.querySelector('#previews').replaceChildren(...coaches.map(c=>card(c,open,fees)));
      section.hidden=false;
    } catch {} // Training also works offline.
  }));
  return ()=>{
    active=false;
    section.hidden=true;
    section.querySelector('#previews').replaceChildren();
  };
}
