import {fee as service,money,avatarPath} from './offers.js';
import {dayKey, weekDays, clockLabel} from './planner.js';

export function icon(name) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const use=document.createElementNS(ns,'use');
  svg.setAttribute('class','ds-icon');
  svg.setAttribute('aria-hidden','true');
  use.setAttribute('href','#i-'+name);
  svg.append(use);
  return svg;
}

export function goalArt(value) {
  return './icon-'+(value==='coach'?'coaching':value)+'.webp';
}

// Only today's full plan is stored. Past days record individual completions.
export function weekSummary({log}, {tasks, homework}, date=new Date()) {
  const done=weekDays(date).reduce((sum,key)=>sum+Object.keys(log[key]?.tasks??{}).length,0);
  const remaining=tasks.filter(t=>!t.done).length;
  const open=homework.filter(item=>!item.done).length;
  return {done, remaining, open, completed:homework.length-open};
}

export function nextAction(profile, {tasks, homework}, requests=[], now=new Date()) {
  if (!profile?.handle || !profile.goal || !profile.pace || !profile.time) {
    return {to:'profile',label:'Your profile',title:'Finish setting up',detail:'Choose how you like to play.',button:'Continue'};
  }
  const session=requests.filter(r=>r.status==='accepted' && r.offer_kind!=='gameplay_review' &&
    Number.isInteger(r.slot) && r.slot*1000>now.getTime()).sort((a,b)=>a.slot-b.slot)[0];
  if (session) {
    const name=session.incoming ? session.player : session.coach;
    return {to:'sessions',label:'Upcoming session',title:(session.title||'Session')+(name?' with '+name:''),
      detail:new Date(session.slot*1000).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}),button:'My bookings'};
  }
  const next=tasks.find(t=>!t.done);
  if (next) {
    return {to:'week',label:'Today’s training',title:next.title,detail:clockLabel(next.start)+' · '+next.minutes+' min',
      button:tasks.some(t=>t.done)?'Continue':'View plan'};
  }
  const soon=new Date(now);
  soon.setDate(now.getDate()+2);
  const assignment=homework.find(h=>!h.done && h.due<=dayKey(soon));
  if (assignment) {
    return {to:'work',label:'Homework',title:assignment.title,detail:'Due '+new Date(assignment.due+'T12:00').toLocaleDateString(undefined,{month:'short',day:'numeric'})+' · '+assignment.minutes+' min',
      button:'View task',assignment};
  }
  return {to:'coaches',label:'Coaching',title:'Find your coach',detail:'Explore coaches for your game.',button:'Browse'};
}

export function pose(mascot, hour = new Date().getHours()) {
  if (mascot !== 'blue') return './aegi-' + mascot + '.webp';
  return hour >= 23 || hour < 5 ? './aegi-sleep.webp' : './aegi-play.webp';
}

export function goalTiles(options, saved) {
  return options.map(({value,label,detail})=>({
    value, label, detail, selected:value===saved,
    icon:goalArt(value),
  }));
}

export function coachPreview({tag,verified,reviewCount,rating,solo,team,price:offerPrice}) {
  const price=offerPrice??Math.min(...[solo,team].filter(n=>n>0));
  return {
    tag, verified,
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
  root.replaceChildren(...goalTiles(options,saved).map(({value,label,detail,icon:src,selected})=>{
    const button=node('button');
    button.className='ds-card';
    button.dataset.goal=value;
    button.title=detail;
    button.onclick=()=>choose(value);
    const image=node('img');
    image.alt='';
    image.src=src;
    image.className='ds-art';
    const well=node('span','','art-well');
    well.append(image);
    // The chosen goal swaps its chevron for a small pill, so the corner holds one thing.
    button.append(well,node('strong',label),selected?node('span','Your goal','goal-flag ds-badge'):icon('chevron-right'));
    button.classList.toggle('chosen',Boolean(selected));
    return button;
  }));
}

function card(coach,open,fees) {
  const {tag,verified,stars,fee}=coachPreview(coach);
  const button=node('button');
  button.className='ds-card';
  button.onclick=open;
  const avatar=node('img','','avatar');
  avatar.alt='';
  avatar.src='./'+avatarPath(coach.mascot);
  button.append(avatar,node('strong',tag));
  if (coach.game) button.append(node('small',coach.game));
  if (verified) button.append(node('small','✓ Verified','verified'));
  if (stars) button.append(node('span',stars,'stars'));
  if (coach.pro) button.append(node('small','Pro','pro'));
  if (fee) button.append(node('span',fee+(fees && coach.price?' + '+money(service(coach.price,fees.player))+' fee':''),'fee'));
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
