// Run with scripts/check-market.ps1 -Test coach-details. The shared fixture requires
// loopback, a disposable database and payments off before opening the browser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const slot=(Math.floor((Date.now()/1000+19800)/86400)+2)*86400+13*3600;
const profile={game:'VALORANT',language:'English, Hindi',specialty:'Aim & mechanics',achievement:'Immortal 3 peak',
  bio:'I’ll help you spot why you miss and give you a warm-up for your next match.',slots:[slot,slot+3600]};
const live={kind:'session',title:profile.specialty,game:'valorant',format:'solo',units:1,price:475,valid_days:30,
  focus:['aim'],description:'A live session followed by a practice plan.'};
const vod={...live,kind:'gameplay_review',title:'Gameplay review',turnaround_days:2,price:600,
  description:'Send a link to your match for feedback.'};
const proof='Private application evidence for staff only';
const staff=op=>execFileSync(process.env.AEGIS_TEST_BIN??'target/debug/aegis.exe',[op,'Mira'],{windowsHide:true});
const page=p=>p.locator('#home.coach-open .carbon-coach');
const offer=(p,title)=>page(p).locator('label.offer-card',{hasText:title});
const booking=p=>p.locator('.carbon-booking.dir-request');
const open=async p=>{
  await p.goto(base);
  await p.locator('.xp-coaches .xp-coach',{hasText:'Mira'}).click();
  await page(p).waitFor();
};

// Exercise real review cursors, including two unrevealed reviews excluded from the profile.
function seedReviews(coachId) {
  assert.match(coachId,/^[a-f0-9-]{36}$/);
  const db=new URL(process.env.DATABASE_URL);
  const then=(Math.floor(Date.now()/3600000)-2)*3600;
  execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-X','-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
      '-v','ON_ERROR_STOP=1','-c',`WITH fixture AS (
        INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created)
        SELECT gen_random_uuid()::text,'${coachId}',u.id,${then}-i*7200,'solo',475,'accepted',${then}-i*7200
          FROM account_users u CROSS JOIN generate_series(1,24) i WHERE u.username='Zoya'
        RETURNING id,coach_id,player_id,slot
      ), written AS (
        INSERT INTO reviews(request_id,coach,player,rating,text,created,revealed_at)
        SELECT id,coach_id,player_id,CASE WHEN slot=${then}-14400 THEN 4 ELSE 5 END,
          CASE WHEN slot=${then}-7200 THEN 'Mira caught my wide peeks and gave me a drill I still use.'
               WHEN slot<${then}-86400 THEN 'Unrevealed comment'
               ELSE '<b>Practice</b> ' || slot END,
          slot+3600,CASE WHEN slot>=${then}-86400 THEN slot+3600 END
        FROM fixture WHERE slot>=${then}-100800 RETURNING rating
      )
      UPDATE coach_profiles SET units_completed=24,review_count=12,rating_sum=59 WHERE account_id='${coachId}'`],
    {windowsHide:true});
}

async function checkSize(p,width,height,shot) {
  await p.setViewportSize({width,height});
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all(Array.from(document.querySelectorAll('.carbon-coach img'),img=>img.decode()));
    window.scrollTo(0,0);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const layout=await page(p).evaluate(el=>{
    const box=sel=>el.querySelector(sel).getBoundingClientRect();
    const controls=[...el.querySelectorAll('.pp-back,.safety > summary,.offer-card,.pp-link,.pp-cta,.pp-review-row')];
    return {
      overflow:document.documentElement.scrollWidth>innerWidth,
      outside:controls.filter(n=>!n.hidden).some(n=>{
        const r=n.getBoundingClientRect();
        return r.width<43 || r.height<43 || r.left<0 || r.right>innerWidth+0.5;
      }),
      split:box('.pp-intro').right<=box('.pp-panel').left,
      footer:getComputedStyle(el.querySelector('.pp-foot')).position,
      cta:box('.pp-cta').bottom,
    };
  });
  assert.equal(layout.overflow,false,'overflow at '+width);
  assert.equal(layout.outside,false,'tap targets at '+width);
  assert.equal(layout.split,width>=960);
  assert.equal(layout.footer,height<600?'static':'sticky');
  if (height>=600) assert.ok(layout.cta<=height+1);
  if (shot && shots) await p.screenshot({path:join(shots,'23-Coach-details-'+shot+'.png'),animations:'disabled'});
}

try {
  const mira=await account('Mira'), zoya=await account('Zoya');
  await api(mira,'apply',profile);
  const coachId=(await api(mira,'mine')).application.id;
  await api(mira,'pro_apply',{proof});
  staff('verify');
  const session=await api(mira,'offer',live);
  await api(mira,'offer',vod);
  seedReviews(coachId);
  const publicPage=await api(zoya,'detail',{coachId});
  assert.deepEqual([publicPage.profile.verified,publicPage.profile.pro,publicPage.reviewCount],[true,false,12]);
  assert.ok(!JSON.stringify(publicPage).includes(proof));
  await open(zoya);
  const screen=page(zoya);
  assert.equal(await screen.locator('.pp-kicker').textContent(),'Coach');
  assert.equal(await screen.locator('h2 use[href="#i-verified"]').count(),1);
  assert.ok(await offer(zoya,live.title).locator('input').isChecked());
  assert.match(await screen.textContent(),/Free during beta.*Mira caught my wide peeks/s);
  assert.doesNotMatch(await screen.textContent(),/₹|Private application|Unrevealed comment|Pro player/);
  for (const size of [[320,720],[390,844,'mobile'],[740,360],[1440,900,'desktop']]) await checkSize(zoya,...size);
  await button(screen,'Offer details').click();
  await screen.getByText(live.description).waitFor();
  await button(screen,'More reviews').click();
  assert.equal(await screen.locator('.pp-reviews li').count(),10);
  await button(screen,'More reviews').click();
  await screen.locator('.pp-reviews li').nth(11).waitFor();
  assert.equal(await screen.locator('.pp-reviews li').count(),12);
  assert.equal(await screen.locator('.pp-reviews b').count(),0);
  assert.doesNotMatch(await screen.textContent(),/Unrevealed comment/);

  // Arrow keys switch offers, and the footer follows the selection both ways.
  await zoya.setViewportSize({width:390,height:844});
  const liveRadio=offer(zoya,live.title).locator('input'), reviewRadio=offer(zoya,vod.title).locator('input');
  const checkFooter=async(radio,name,value,action)=>{
    assert.ok(await radio.isChecked());
    assert.ok(await radio.evaluate(el=>document.activeElement===el));
    assert.equal(await screen.locator('.pp-opening span').textContent(),name);
    assert.match(await screen.locator('.pp-opening strong').textContent(),value);
    assert.equal(await screen.locator('.pp-cta span').textContent(),action);
    assert.ok(await screen.locator('.pp-cta').isEnabled());
  };
  await liveRadio.focus();
  await checkFooter(liveRadio,'Next opening',/\d:\d\d/,'Choose a time');
  await zoya.keyboard.press('ArrowDown');
  await checkFooter(reviewRadio,'No time slot needed',/^Feedback in 2 days$/,'Continue to booking');
  assert.equal(await liveRadio.isChecked(),false);
  await zoya.keyboard.press('ArrowUp');
  await checkFooter(liveRadio,'Next opening',/\d:\d\d/,'Choose a time');
  assert.equal(await reviewRadio.isChecked(),false);

  // Reviews collapse and reopen from the keyboard without losing the loaded pages.
  const reviewToggle=screen.locator('.pp-reviews > summary'), firstReview=screen.locator('.pp-reviews li').first();
  await reviewToggle.focus();
  assert.ok(await firstReview.isVisible());
  await zoya.keyboard.press('Enter');
  await firstReview.waitFor({state:'hidden'});
  await zoya.keyboard.press('Enter');
  await firstReview.waitFor();
  assert.match(await firstReview.textContent(),/Mira caught my wide peeks/);
  assert.equal(await screen.locator('.pp-reviews li').count(),12);
  assert.ok(await reviewToggle.evaluate(el=>document.activeElement===el));
  await zoya.setViewportSize({width:1440,height:900});
  await button(screen,'Back').click();

  // Enter via the filtered directory. Preserve the quoted offer, query and card focus on Back.
  await button(zoya,'See all: Find a coach').click();
  const input=zoya.locator('.dir-search input');
  await input.fill('Mir');
  await zoya.locator('.dir-filters select').nth(1).selectOption('gameplay_review');
  await button(zoya,'Apply filters').click();
  const card=zoya.locator('.dir-card',{hasText:'Mira'});
  await card.click();
  assert.ok(await offer(zoya,vod.title).locator('input').isChecked());
  await button(screen,'Continue to booking').click();
  await booking(zoya).getByText('Share your gameplay').waitFor();
  assert.equal(await booking(zoya).locator('[name=dir-slot]').count(),0);
  await button(booking(zoya),'Back to profile').click();
  await button(screen,'Back').click();
  assert.equal(await input.inputValue(),'Mir');
  assert.equal(await zoya.locator('.dir-filters select').nth(1).inputValue(),'gameplay_review');
  assert.ok(await card.evaluate(el=>document.activeElement===el));

  // A stale selection cannot book. Joining and leaving the waitlist still require explicit actions.
  await open(zoya);
  await api(mira,'availability_save',{username:'Mira',slots:[]});
  await button(screen,'Choose a time').click();
  await screen.getByRole('alert').filter({hasText:'Availability changed'}).waitFor();
  await button(screen,'Join waitlist').click();
  await button(screen,'Leave waitlist').click();
  await button(screen,'Join waitlist').waitFor();
  await api(mira,'availability_save',{username:'Mira',slots:profile.slots});
  await open(mira);
  assert.equal(await page(mira).locator('.safety').count(),0);
  await button(page(mira),'Edit availability').waitFor();

  // Sign-in can restore a time but never submits it.
  const guest=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  guest.setDefaultTimeout(8000);
  const password=randomUUID();
  await api(guest,'register',{username:'Aman',password,birthDate:'1996-05-05',acceptTerms:true});
  await api(guest,'logout');
  await open(guest);
  await button(page(guest),'Choose a time').click();
  const time=booking(guest).locator('[name=dir-slot][value="'+slot+'"]');
  await time.check();
  await button(booking(guest),'Request booking').click();
  await button(booking(guest),'Sign in to book').click();
  await guest.locator('.carbon-signin input[name=username]').fill('Aman');
  await guest.locator('.carbon-signin input[name=password]').fill(password);
  await button(guest.locator('.carbon-signin'),'Sign in').click();
  assert.ok(await time.isChecked());
  assert.deepEqual((await api(guest,'mine')).requests,[]);
  await button(booking(guest),'Request booking').click();
  await guest.locator('.carbon-sent').waitFor();
  const [order]=(await api(guest,'mine')).requests;
  assert.deepEqual([order.offer_id,order.slot,order.status],[session.id,slot,'pending']);

  await open(zoya);
  await screen.locator('.safety summary').click();
  await button(screen,'Block Mira').click();
  await screen.getByText(/Pending free bookings between you will be cancelled/).waitFor();
  await button(screen,'Block').click();
  await screen.getByText('Mira blocked.',{exact:true}).waitFor();
  assert.ok(await screen.locator('.pp-foot').isHidden());
  assert.ok(await screen.locator('.pp-booking').isHidden());
  await api(zoya,'detail',{coachId},404);
  assert.equal((await api(guest,'mine')).requests[0].status,'pending','unrelated request survives');
  assert.deepEqual(errors,[]);
  console.log('Coach Details passed at four widths, including reviews, filtered return, waitlist, sign-in, booking and blocking.');
} finally {
  await browser.close();
}
