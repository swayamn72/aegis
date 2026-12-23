import {carbonLayout} from './carbon-layout.mjs';
// scripts/check-market.ps1 -Test match-complete. Only the disposable database's clock fixtures change.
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
const admin=(...args)=>execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',args,{stdio:'pipe',windowsHide:true});
function setTime(id,field,epoch) {
  assert.match(id,/^[a-f0-9-]+$/i);
  assert.ok(['slot','completed_at'].includes(field) && Number.isInteger(epoch));
  execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
      '-v','ON_ERROR_STOP=1','-c',"UPDATE coach_requests SET "+field+"="+epoch+" WHERE id='"+id+"'"],
    {stdio:'pipe',windowsHide:true});
}
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined});
const errors=[];
async function api(p,action,body={},expected=200) {
  const res=await p.request.post(base+'api/market',{data:{action,...body}});
  const data=await res.json();
  assert.equal(res.status(),expected,action+' '+(data.error||''));
  return data;
}
async function account(username) {
  const p=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:shots?2:1,
    locale:'en-IN',timezoneId:'Asia/Kolkata',reducedMotion:'reduce'});
  p.setDefaultTimeout(6500);
  p.on('pageerror',e=>errors.push(e.message));
  await api(p,'register',{username,password:randomUUID(),birthDate:'1996-05-05',acceptTerms:true});
  return p;
}
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const card=(p,id)=>p.locator('#coach-request-'+id);
const complete=p=>p.locator('#home.bookings-open #market .carbon-complete');
const form=p=>complete(p).locator('.session-review form');
const star=(p,n)=>form(p).getByRole('radio',{name:n+' stars'});
const order=async(p,id)=>(await api(p,'mine')).requests.find(r=>r.id===id);
async function bookings(p) {
  await p.goto(base);
  await button(p.locator('.xp-nav'),'Bookings').click();
  await p.locator('.request').first().waitFor();
}
async function fits(p,width,height,name) {
  await p.setViewportSize({width,height});
  await p.mouse.move(0,0);
  const bad=await complete(p).evaluate(async root=>{
    document.activeElement?.blur();
    window.scrollTo(0,0);
    await document.fonts.ready;
    await Promise.all([...root.querySelectorAll('img')].map(img=>img.decode()));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const problems=[];
    for (const node of [document.documentElement,root,...root.querySelectorAll('h2,h3,legend,time,p,form,fieldset,button,textarea,label')]) {
      if (node.scrollWidth>node.clientWidth+1) problems.push(node.tagName+' '+node.className);
    }
    for (const el of root.querySelectorAll('button,input[type=radio]')) {
      const {width,height}=el.getBoundingClientRect();
      if (width<44 || height<44) problems.push(el.outerHTML);
    }
    const title=root.querySelector('h2');
    if (title.clientHeight>parseFloat(getComputedStyle(title).lineHeight)+2) problems.push('wrapped title');
    if (!document.fonts.check('italic 800 40px "Barlow Condensed"')) problems.push('headline font');
    return problems;
  });
  assert.deepEqual(bad,[],'layout at '+width+'px');
  if (name && shots) await p.screenshot({path:join(shots,'09-Match-complete-'+name+'.png'),fullPage:true,animations:'disabled'});
}
async function submit(p,rating,text) {
  await star(p,rating).check();
  await form(p).locator('textarea').fill(text);
  await button(form(p),'Submit review').click();
  await complete(p).getByText(/Your review ·/).waitFor();
  assert.equal(await form(p).count(),0);
}
try {
  const rift=await account('Rift'), player=await account('Aman');
  const day=86400, now=Math.floor(Date.now()/1000);
  const evening=Math.floor((now+19800)/day)*day+15*3600; // 8:30 PM IST
  const slots=Array.from({length:6},(_,i)=>evening+(i+1)*day);
  await api(rift,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo queue',
    achievement:'Regional finalist',slots:[]});
  admin('verify','Rift');
  await api(rift,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  admin('pro-approve','Rift');
  await api(rift,'availability_save',{username:'Rift',slots});
  const book=async units=>{
    const {id:offerId}=await api(rift,'offer',{kind:'match_pack',format:'duo',game:'valorant',price:761,
      title:units===1?'Duo match':'Duo match pack',units,valid_days:90});
    const [{id:coachId}]=(await api(player,'browse',{kind:'match_pack'})).coaches;
    // Free beta schedules the first match on request, then the remaining matches in Bookings.
    const {id}=await api(player,'request',{coachId,offerId,slot:slots[units===1?0:1]});
    await api(rift,'respond',{id,status:'accepted'});
    return id;
  };

  // Single match, pro first. Only the second confirmation completes the booking.
  const one=await book(1);
  await bookings(player);
  assert.equal(await button(player,'Match played').count(),0);
  await api(player,'post',{id:one,text:'Good game!'});
  setTime(one,'slot',evening-day);
  await api(rift,'unit',{id:one,op:'done'});
  await button(player,'Refresh').click();
  await card(player,one).getByText(/Pro · Confirmed/).waitFor();
  assert.equal(await complete(player).count(),0);
  await button(player,'Match played').click();
  await complete(player).getByRole('heading',{name:'Match complete',exact:true}).waitFor();
  assert.equal(await complete(player).locator('.mc-summary use[href="#i-verified"]').count(),1);
  assert.match(await complete(player).locator('time').innerText(),/8:30 PM IST/);
  assert.equal(await form(player).locator(':checked').count(),0);
  assert.equal(await form(player).locator('textarea').inputValue(),'');
  await button(form(player),'Submit review').click();
  await form(player).getByText(/Choose a rating/).waitFor();
  const draft='Rift gave me room to call plays and kept comms clear.';
  await star(player,4).check();
  await form(player).locator('textarea').fill(draft);
  assert.equal(await form(player).locator('.filled').count(),4);
  await fits(player,320,700);
  await fits(player,390,844,'mobile');
  await fits(player,1440,900,'desktop');
  await button(complete(player),'Chat history').click();
  await player.locator('.carbon-chat').getByText('Good game!').waitFor();
  assert.equal(await player.locator('#session-chat-input').count(),0);
  await button(player,'Back to bookings').click();
  assert.equal(await form(player).locator('textarea').inputValue(),draft);
  assert.ok(await star(player,4).isChecked());
  await button(complete(player),'Report a problem').click();
  const issue=complete(player).locator('.problem-form'),report='We started 35 minutes after our agreed time.';
  await button(issue,'Send report').click();
  await issue.getByText('Choose a reason.').waitFor();
  await issue.getByRole('radio',{name:'Very late'}).check();
  await issue.locator('textarea').fill(report);
  // Closing the form keeps the unsent report.
  await issue.locator('textarea').press('Escape');
  assert.equal(await issue.count(),0);
  await button(complete(player),'Report a problem').click();
  assert.equal(await issue.locator('textarea').inputValue(),report);
  assert.ok(await issue.getByRole('radio',{name:'Very late'}).isChecked());
  await carbonLayout(player,issue,'34-Booking-problem',{align:'center',fullPage:true});
  await button(issue,'Send report').click();
  await complete(player).getByText('Reported. Staff will review it.').waitFor();
  assert.equal(await form(player).locator('textarea').inputValue(),draft);
  await submit(player,4,draft);
  await complete(player).getByText(/Your review is saved/).waitFor();
  await button(complete(player),'Back').click();
  await button(card(player,one),'View reviews').waitFor();
  await bookings(rift);
  await button(card(rift,one),'View booking').click();
  await button(card(rift,one),'Review match').click();
  await form(rift).getByText(/Other sellers see only/).waitFor();
  assert.equal(await complete(rift).getByText(draft).count(),0);
  await complete(rift).locator('.order-problem textarea').fill('I was late.');
  await button(complete(rift),'Add your side').click();
  await complete(rift).getByText('Your side',{exact:true}).waitFor();
  await submit(rift,5,'Good calls');
  await complete(rift).getByText(draft).waitFor();
  await button(player,'Refresh').click();
  await button(card(player,one),'View reviews').click();
  await complete(player).getByText('Good calls',{exact:true}).waitFor();
  console.log('Single match, layouts, history, draft, problem, reply and blind reviews passed.');

  // Five scheduled matches, player first. Never offer a per-match review on either side.
  const id=await book(5);
  for (let n=1;n<=5;n++) {
    if (n>1) {
      await api(player,'unit',{id,op:'propose',slot:slots[n]});
      await api(rift,'unit',{id,op:'accept'});
    }
    setTime(id,'slot',evening-(7-n)*day);
    if (n===1) {
      await bookings(player);
      await bookings(rift);
      await button(card(rift,id),'View booking').click();
    } else await button(player,'Refresh').click();
    if (n===2) {
      const delivery=card(player,id).locator('.delivery');
      await delivery.getByText('Match 2 of 5').waitFor();
      assert.ok(await button(delivery,'Match played').evaluate(b=>b.classList.contains('primary')));
      assert.ok(!await button(delivery,'Propose new time').evaluate(b=>b.classList.contains('primary')));
      await carbonLayout(player,delivery,'29-Session-delivery',{align:'center',fullPage:true});
    }
    await button(card(player,id),'Match played').click();
    await card(player,id).getByText(/Waiting for the other person/).waitFor();
    assert.equal(await complete(player).count(),0);
    assert.equal((await order(player,id)).units_done,n-1);
    await button(rift,'Refresh').click();
    await card(rift,id).getByText(/Player · Confirmed/).waitFor();
    await button(card(rift,id),'Match played').click();
    if (n<5) await button(card(rift,id),'Propose time').waitFor();
    else await complete(rift).waitFor();
    await button(player,'Refresh').click();
    for (const p of [player,rift]) {
      const r=await order(p,id);
      assert.equal(r.units_done,n);
      assert.equal(r.canReview,n===5);
      if (n<5) {
        await button(card(p,id),'Propose time').waitFor();
        assert.match(await card(p,id).innerText(),new RegExp('Matches '+n+' of 5'));
        assert.equal(await p.locator('.carbon-complete,.session-review').count(),0);
        assert.equal(await card(p,id).getByRole('button',{name:/Review (match|pack)/}).count(),0);
        await api(p,'review',{id,rating:5},403);
      } else {
        await complete(p).getByText('All 5 matches confirmed.').waitFor();
        assert.equal(await complete(p).locator('h2').textContent(),'Pack complete');
        assert.equal(await form(p).getByRole('radiogroup').count(),1);
      }
    }
  }
  await fits(player,320,700);
  assert.match(await complete(player).locator('time').innerText(),/^Completed /);
  assert.equal(await form(player).locator(':checked').count(),0);
  await fits(player,390,844,'pack-mobile');
  await fits(player,1440,900,'pack-desktop');
  await button(complete(player),'Back').click();
  await button(card(player,id),'Review pack').click();
  await star(player,4).check();
  await form(player).locator('textarea').fill('Clear calls throughout all five matches. The rotations made a real difference.');
  await carbonLayout(player,complete(player),'32-Ratings');
  await submit(player,5,'All five matches');
  await api(player,'review',{id,rating:2},409);
  setTime(id,'completed_at',now-15*day);
  await button(complete(rift),'Back').click();
  await button(rift,'Refresh').click();
  await card(rift,id).getByRole('button',{name:/View (summary|reviews)/}).click();
  await complete(rift).waitFor();
  assert.equal(await form(rift).count(),0);
  assert.equal(await button(complete(rift),'Report a problem').count(),0);
  await api(rift,'review',{id,rating:5},403);
  assert.deepEqual(errors,[]);
  console.log('Both sides passed matches 1–4 without a review, one review per side after 5, duplicate and deadline checks.');
} finally {
  await browser.close();
}
