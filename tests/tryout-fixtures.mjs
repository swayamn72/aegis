// Shared by recruitment and Account browser tests, only on a disposable database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';

const db=new URL(process.env.DATABASE_URL);
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(db.hostname,'127.0.0.1');
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS);
const base='http://127.0.0.1:4198/';
const shots=process.env.AEGIS_UI_SHOTS;
if (shots) mkdirSync(shots,{recursive:true});
function ageRecord(id,seconds,invite) {
  assert.match(id,/^[a-f0-9-]{36}$/);
  assert.ok(Number.isInteger(seconds));
  const query=invite?'UPDATE team_invites SET created=created-'+seconds:
    'UPDATE team_posts SET created=created-'+seconds+',expires=expires-'+seconds;
  execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
      '-v','ON_ERROR_STOP=1','-c',query+" WHERE id='"+id+"'"],
    {stdio:'pipe',windowsHide:true});
}
const agePost=(id,seconds)=>ageRecord(id,seconds,false);
export const ageInvite=(id,seconds)=>ageRecord(id,seconds,true);
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||'msedge'});
const errors=[];
const button=(root,name)=>root.getByRole('button',{name,exact:true});
async function api(p,action,body={},status=200) {
  const res=await p.request.post(base+'api/market',{data:{action,...body}});
  const data=await res.json();
  assert.equal(res.status(),status,action+' '+(data?.error||''));
  return data;
}
async function account(username,mascot) {
  const p=await browser.newPage({viewport:{width:390,height:844},locale:'en-IN',timezoneId:'Asia/Kolkata',
    reducedMotion:'reduce',deviceScaleFactor:shots?2:1});
  p.setDefaultTimeout(10000);
  p.on('pageerror',e=>errors.push(e.message));
  await api(p,'register',{username,password:randomUUID(),birthDate:'1996-05-05',acceptTerms:true});
  if (mascot) await api(p,'team_card_save',{game:'valorant',role:'support',rankBand:'high',times:6,
    vibe:'focused',voice:true,mascot,visible:true});
  return p;
}
async function recruit(p) {
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Recruit').click();
  await p.locator('.carbon-recruit .xp-nav [aria-current=page]').getByText('Recruit').waitFor();
}

const headline='Need 1 flex player for scrims';
const schedule='1 PM – 10 PM IST · Mon–Sat';
const note=['We’re a Diamond+ team on the Mumbai server getting ready for our next tournament.',
  'We need someone who takes calls, stays calm after a loss and can switch between smokes and initiator. We review our games together after scrims.',
  'Our achievements\nWon the Monsoon Cup and placed top 4 in two community tournaments.',
  'Tryouts this Sunday. Tell us your rank and the agents you play.'].join('\n\n');

export {account,agePost,api,browser,button,errors,headline,note,recruit,schedule,shots};
