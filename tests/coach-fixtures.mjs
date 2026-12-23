// The imported fixture restricts every run to a disposable database on loopback.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {api} from './tryout-fixtures.mjs';

export async function setupDashboard(p,buyer,secondBuyer=buyer) {
  // Finish a real order in the isolated fixture, then reveal reviews on both sides.
  const tomorrowIST=(Math.floor((Date.now()/1000+19800)/86400)+1)*86400-19800;
  const slots=[9,10,11,12,13,14,15,16,43].map(hour=>tomorrowIST+3600*hour);
  await api(p,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo practice',
    achievement:'Regional finalist',slots});
  const coachId=(await api(p,'mine')).application.id;
  const spec={kind:'session',game:'valorant',format:'solo',price:300,units:1,valid_days:30};
  const offers=[];
  for (const title of ['Aim practice','Agent skills','Ranked coaching']) {
    offers.push((await api(p,'offer',{...spec,title})).id);
  }
  const book=async index=>{
    const {id}=await api(index===6?secondBuyer:buyer,'request',{coachId,offerId:offers[index%3],slot:slots[index]});
    if (index<5) await api(p,'respond',{id,status:'accepted'});
    return id;
  };
  const id=await book(0);
  assert.match(id,/^[a-f0-9-]{36}$/);
  const db=new URL(process.env.DATABASE_URL);
  execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-X','-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
     '-v','ON_ERROR_STOP=1','-c',"UPDATE coach_requests SET slot="+(Math.floor(Date.now()/3600000)-2)*3600+" WHERE id='"+id+"'"],{windowsHide:true});
  await api(buyer,'review',{id,rating:5,text:'Early'},403);
  for (const who of [buyer,p]) await api(who,'unit',{id,op:'done'});
  for (const who of [buyer,p]) await api(who,'review',{id,rating:5,text:'Great session'});
  for (let index=1;index<=6;index++) await book(index);
  await api(p,'booking_settings',{max_per_day:4,max_per_week:16});
  const next=(await api(p,'mine',{dashboard:true})).nextOpen;
  assert.equal(next,slots[8],'four active bookings fill the first day');
  assert.equal(next,(await api(buyer,'detail',{coachId})).slots[0]);
  return {next,coachId};
}
