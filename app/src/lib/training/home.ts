import {clockLabel, dayKey, weekDays, type Preferences} from './planner';
import type {Snapshot, State, Work} from './training';

export type Session = {status: string; offer_kind?: string; slot: number | null; title?: string; incoming?: boolean; coach: string; player: string};
export type Next = {to: 'profile' | 'sessions' | 'week' | 'work' | 'coaches'; label: string; title: string; detail: string; button: string; assignment?: Work};

// Only today's full plan is stored. Past days record individual completions.
export function weekSummary({log}: Pick<State, 'log'>, {tasks, homework}: Pick<Snapshot, 'tasks' | 'homework'>, date=new Date()) {
  const done=weekDays(date).reduce((sum,key)=>sum+Object.keys(log[key]?.tasks??{}).length,0);
  const remaining=tasks.filter(t=>!t.done).length;
  const open=homework.filter(item=>!item.done).length;
  return {done, remaining, open, completed:homework.length-open};
}

export function nextAction(profile: Preferences | null | undefined, {tasks, homework}: Pick<Snapshot, 'tasks' | 'homework'>, requests: Session[]=[], now=new Date()): Next {
  if (!profile?.handle || !profile.goal || !profile.pace || !profile.time) {
    return {to:'profile',label:'Your profile',title:'Finish setting up',detail:'Choose how you like to play.',button:'Continue'};
  }
  const session=requests.filter(r=>r.status==='accepted' && r.offer_kind!=='gameplay_review' &&
    Number.isInteger(r.slot) && Number(r.slot)*1000>now.getTime()).sort((a,b)=>Number(a.slot)-Number(b.slot))[0];
  if (session?.slot) {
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
