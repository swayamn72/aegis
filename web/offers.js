export const kinds = {
  session:'Coaching session', weekly_plan:'Weekly plan', monthly_plan:'Monthly plan',
  gameplay_review:'Gameplay review', match_pack:'Match pack',
};
export const kindIcons = {
  session:'target', weekly_plan:'calendar', monthly_plan:'calendar',
  gameplay_review:'book', match_pack:'gamepad',
};

export function icon(name) {
  if (!document.createElementNS) return document.createElement('span');
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const use=document.createElementNS(ns,'use');
  use.setAttribute('href','#i-'+name);
  svg.setAttribute('class','ds-icon');
  svg.setAttribute('aria-hidden','true');
  svg.append(use);
  return svg;
}

export function label(value) {
  if (!value) return '';
  if (value==='vod_review') return 'VOD review';
  return value[0].toUpperCase()+value.slice(1).replaceAll('_',' ');
}

export function avatarPath(colour) {
  return ['red','yellow','orange'].includes(colour)?'aegi-'+colour+'.png':'aegi.png';
}

export function gameName(game,games=[]) {
  return games.find(g=>g.slug===game)?.name || label(game?.replaceAll('-',' '));
}

export function timezone(date) {
  const offset=-date.getTimezoneOffset();
  const minutes=Math.abs(offset);
  return 'GMT'+(offset<0?'-':'+')+Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0');
}

const day=new Intl.DateTimeFormat(undefined,{weekday:'long',month:'short',day:'numeric'});
export function slotDays(slots,validDays,now=Date.now()/1000) {
  const days=new Map();
  for (const slot of slots) {
    if (!Number.isInteger(slot) || slot<=now || slot>=now+validDays*86400) continue;
    const key=day.format(slot*1000);
    if (!days.has(key)) days.set(key,[]);
    days.get(key).push(slot);
  }
  return days;
}

export const formats = ['solo','duo','squad','team'];
export const focuses = ['aim','positioning','game_sense','communication','mindset','vod_review'];

export const money = value => '₹'+value.toLocaleString('en-IN');
export const fee = (price,percent) => Math.floor((price*percent+50)/100);
export function units(kind) {
  return kind==='match_pack'?'Matches':kind==='gameplay_review'?'Reviews':'Sessions';
}
export function tracker(order) {
  return units(order.offer_kind)+' '+order.units_done+' of '+order.units_total;
}
export function summary(f,games) {
  const unit=units(f.kind).toLowerCase();
  const count=f.units+' '+(f.units===1?(unit==='matches'?'match':unit.slice(0,-1)):unit);
  return [gameName(f.game,games),label(f.format),count,f.kind==='gameplay_review'?'':'1 hr each',f.valid_days+' days',
    f.turnaround_days?'Feedback within '+f.turnaround_days+(f.turnaround_days===1?' day':' days'):''].filter(Boolean).join(' · ');
}
