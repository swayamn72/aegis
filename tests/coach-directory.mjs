// Run with scripts/check-market.ps1 -Test coach-directory. The shared fixture requires
// loopback, a disposable database and payments off before opening the browser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
// 18:30 India time, a number of days from now.
const evening=days=>(Math.floor((Date.now()/1000+19800)/86400)+days)*86400+13*3600;
const day=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'});
const staff=(op,name)=>execFileSync(process.env.AEGIS_TEST_BIN??'target/debug/aegis.exe',[op,name],{windowsHide:true});
const openings=[evening(2),evening(3)];

const session={kind:'session',format:'solo',units:1,price:475,valid_days:30,description:'A live session.'};
const match={kind:'match_pack',title:'One match together',game:'valorant',format:'duo',units:1,price:761,
  focus:['communication'],description:'One match with live comms.'};

// Ratings, totals and newest-first order from the approved design.
function seedListing() {
  const db=new URL(process.env.DATABASE_URL), now=Math.floor(Date.now()/1000);
  execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-X','-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
      '-v','ON_ERROR_STOP=1','-c',`UPDATE coach_profiles p SET updated=v.updated,review_count=v.reviews,
        rating_sum=v.stars,units_completed=v.units
        FROM (VALUES ('Mira',${now-60},12,59,24),('Rishi',${now-120},8,38,16),('Rift',${now-180},6,30,10))
          v(username,updated,reviews,stars,units) WHERE p.username=v.username`],
    {windowsHide:true});
}

try {
  const guest=await browser.newPage({viewport:{width:390,height:844},locale:'en-IN',timezoneId:'Asia/Kolkata',
    reducedMotion:'reduce',deviceScaleFactor:shots?2:1});
  guest.setDefaultTimeout(10000);
  guest.on('pageerror',e=>errors.push(e.message));

  const {games}=await api(guest,'games');
  const bgmi=games.find(g=>/BGMI|Battlegrounds Mobile/i.test(g.name));
  assert.ok(bgmi,'BGMI is in the game list');
  const coaches=[
    {name:'Mira',game:'valorant',label:'VALORANT',language:'English, Hindi',specialty:'Aim & mechanics',focus:'aim',
      bio:'Warm-up drills for your next match.',achievement:'Immortal 3 peak',slots:[openings[0]]},
    {name:'Rishi',game:bgmi.slug,label:bgmi.name,language:'Hindi, English',specialty:'Game sense',focus:'game_sense',
      bio:'Rotations and late circles.',achievement:'Conqueror finish',slots:[openings[1]]},
    {name:'Rift',game:'valorant',label:'VALORANT',language:'English, Hindi',specialty:'Duelist & entry',focus:'aim',
      bio:'I explain every decision.',achievement:'Regional finalist',slots:[]},
  ];
  for (const c of coaches) {
    const p=await account(c.name);
    await api(p,'apply',{game:c.label,language:c.language,specialty:c.specialty,bio:c.bio,achievement:c.achievement,slots:c.slots});
    staff('verify',c.name);
    if (c.name==='Rift') {
      await api(p,'pro_apply',{proof:'Regional final bracket.'});
      staff('pro-approve','Rift');
      await api(p,'offer',match);
      // The coach has no open times, but can still accept an untimed review.
      await api(p,'offer',{...session,kind:'gameplay_review',game:c.game,title:'Recording review',
        price:600,turnaround_days:2,description:'Send a recording for feedback.'});
    }
    await api(p,'offer',{...session,title:c.specialty,game:c.game,focus:[c.focus]});
  }
  seedListing();

  const list=guest.locator('#home.directory-open #market .carbon-directory');
  const cards=list.locator('.dir-card');
  const card=name=>list.locator('.dir-card',{hasText:name});
  const chip=slug=>list.locator('.dir-games button[value="'+slug+'"]');
  const query=list.locator('.dir-search input');
  const focused=target=>target.evaluate(el=>document.activeElement===el);
  async function settled(count,label=count===1?' coach':' coaches') {
    await guest.waitForFunction(n=>document.querySelectorAll('.carbon-directory .dir-card').length===n
      && !document.querySelector('.carbon-directory .dir-grid .ds-skeleton'),count);
    assert.equal(await list.locator('.dir-count').textContent(),count+label);
  }
  async function open() {
    await guest.goto(base);
    await button(guest,'See all: Find a coach').click();
    await list.waitFor();
    await settled(3);
  }

  await open();
  assert.ok(await guest.locator('.market-bar').isHidden());
  assert.equal(await list.locator('.dir-beta').textContent(),'Free during beta');
  assert.equal(await list.getByRole('heading',{level:2}).textContent(),'Find a coach');
  const expected=[['4.9 (12)','24 sessions completed','Available '+day.format(openings[0]*1000)],
    ['4.8 (8)','16 sessions completed','Available '+day.format(openings[1]*1000)],
    ['5.0 (6)','10 sessions completed','No open times']];
  for (const [i,c] of coaches.entries()) {
    const row=cards.nth(i), text=await row.textContent();
    for (const value of [c.name,'Verified',c.label+' · '+c.language,c.specialty,...expected[i],'View profile']) {
      assert.ok(text.includes(value),c.name+' is missing '+value);
    }
    assert.ok(!text.includes(c.bio) && !text.includes(c.achievement) && !text.includes('₹'));
    assert.equal(await row.locator('.ds-badge.gold').count(),c.name==='Rift'?1:0);
    assert.deepEqual(await row.evaluate(el=>[...el.children].map(n=>n.classList[0])),['dir-avatar','dir-who','dir-between']);
  }
  await guest.waitForFunction(()=>[...document.querySelectorAll('.carbon-directory img')].every(img=>img.naturalWidth));
  assert.equal(new Set(await list.locator('.dir-avatar').evaluateAll(all=>all.map(img=>img.src))).size,3);

  for (const [width,height,shot] of [[320,720],[390,844,'mobile'],[740,360],[1440,900,'desktop']]) {
    await guest.setViewportSize({width,height});
    await guest.mouse.move(1,1);
    await guest.evaluate(async()=>{
      document.activeElement?.blur();
      await document.fonts.ready;
      window.scrollTo(0,0);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    const layout=await list.evaluate(el=>{
      const box=sel=>el.querySelector(sel).getBoundingClientRect();
      const search=box('.dir-search input'), icon=box('.dir-search svg');
      const controls=[...el.querySelectorAll('.dir-top > button,.dir-menu summary,.dir-tabs button,.dir-filter,.dir-card,.xp-nav button')];
      const small=controls.filter(n=>n.offsetParent!==null || n.closest('.xp-nav')).filter(n=>{
        const r=n.getBoundingClientRect();
        return r.width<43 || r.height<43 || r.left<0 || r.right>innerWidth+.5;
      }).map(n=>n.className||n.textContent);
      return {small,overflow:document.documentElement.scrollWidth>innerWidth,
        iconInside:icon.top>=search.top && icon.bottom<=search.bottom,
        rowsFit:box('.dir-grid').bottom<=box('.xp-nav').top,
        games:box('.dir-games').right<=innerWidth,
        nav:getComputedStyle(el.querySelector('.xp-nav')).position,navBottom:Math.round(box('.xp-nav').bottom),
        sidebar:Boolean(el.querySelector('.dir-column form')),column:getComputedStyle(el.querySelector('.dir-column')).position,
        beside:box('.dir-column').right<=box('.dir-results').left && box('.dir-column').width>0};
    });
    assert.deepEqual(layout.small,[],'tap targets at '+width);
    assert.ok(layout.iconInside,'search icon inside input at '+width);
    if (shot) assert.ok(layout.rowsFit,'all three example profiles fit above navigation at '+width);
    assert.equal(layout.overflow,false,'overflow at '+width);
    assert.ok(layout.games,'game chips scroll at '+width);
    assert.deepEqual([layout.nav,layout.navBottom],['fixed',height]);
    assert.equal(layout.sidebar,width>=1024);
    if (width>=1024) assert.deepEqual([layout.column,layout.beside],['sticky',true]);
    if (shot && shots) await guest.screenshot({path:join(shots,'24-Find-a-coach-'+shot+'.png'),animations:'disabled'});
  }
  await guest.setViewportSize({width:390,height:844});

  // Menu and navigation.
  const nav=list.locator('.xp-nav');
  assert.deepEqual(await nav.locator('button').allTextContents(),['Explore','Recruit','Bookings','Inbox','Profile']);
  assert.equal(await nav.locator('[aria-current=page]').textContent(),'Explore');
  const more=list.locator('.dir-menu summary'), popover=list.locator('.dir-popover');
  await more.click();
  await button(popover,'Coach dashboard').waitFor();
  assert.equal(await popover.locator('a').getAttribute('href'),'?training');
  await guest.keyboard.press('Escape');
  await popover.waitFor({state:'hidden'});
  assert.ok(await focused(more));
  await more.click();
  await popover.waitFor();
  await list.locator('.dir-count').click();
  await popover.waitFor({state:'hidden'});

  // Search still covers the bio and achievement that the rows leave out.
  for (const [text,name] of [['rishi','Rishi'],['warm-up','Mira'],['regional finalist','Rift']]) {
    await query.fill(text);
    await settled(1);
    await card(name).waitFor();
  }
  await query.fill('nobody by this name');
  await settled(0);
  await list.locator('.dir-empty .dir-art').waitFor();
  await button(list.locator('.dir-empty'),'Clear filters').click();
  await settled(3);
  assert.equal(await query.inputValue(),'');
  assert.ok(await focused(query));

  // Game chips.
  assert.equal(await chip('counter-strike-2').textContent(),'CS2');
  await chip(bgmi.slug).click();
  await settled(1);
  await card('Rishi').waitFor();
  assert.equal(await chip(bgmi.slug).getAttribute('aria-pressed'),'true');
  assert.equal(await chip('').getAttribute('aria-pressed'),'false');
  await chip('counter-strike-2').click();
  await settled(0);
  await chip('').click();
  await settled(3);

  // Filters survive a visit to a profile, and focus returns to the row.
  const filters=list.locator('.dir-filter'), sheet=list.locator('dialog.ds-sheet');
  await filters.click();
  await sheet.locator('select').nth(3).selectOption('game_sense');
  await button(sheet,'Apply filters').click();
  await sheet.waitFor({state:'hidden'});
  await settled(1);
  assert.equal(await filters.textContent(),'Filters (1)');
  await card('Rishi').click();
  await guest.locator('#home.coach-open .carbon-coach').waitFor();
  assert.equal(await guest.locator('.directory-open,.carbon-directory').count(),0);
  await button(guest,'Back').click();
  await list.waitFor();
  await settled(1);
  assert.equal(await filters.textContent(),'Filters (1)');
  assert.ok(await focused(card('Rishi')));
  await filters.click();
  await button(sheet,'Clear filters').click();
  await settled(3);

  // Pro tab, with a Pro profile and back.
  const tab=name=>button(list.locator('.dir-tabs'),name);
  await tab('Play with a pro').click();
  await settled(1,' Pro');
  assert.equal(await list.getByRole('heading',{level:2}).textContent(),'Play with a pro');
  await card('Rift').click();
  await guest.locator('#home.pro-open .carbon-pro').waitFor();
  assert.equal(await guest.locator('.directory-open').count(),0);
  await button(guest,'Back').click();
  await list.waitFor();
  assert.ok(await focused(card('Rift')));
  assert.equal(await tab('Play with a pro').getAttribute('aria-pressed'),'true');
  await tab('Find a coach').click();
  await settled(3);
  assert.equal(await tab('Find a coach').getAttribute('aria-pressed'),'true');

  await button(list.locator('.dir-top'),'Back to Explore').click();
  await guest.locator('#explore .xp-coaches').waitFor();
  assert.equal(await guest.locator('.directory-open').count(),0);
  await open();
  await chip(bgmi.slug).click();
  await settled(1);
  await query.fill('Rish');
  await button(list.locator('.dir-top'),'Sign in').click();
  await guest.locator('.carbon-signin').waitFor();
  assert.equal(await guest.locator('.directory-open').count(),0);
  await button(guest.locator('.carbon-signin'),'Close').click();
  await settled(1);
  assert.equal(await query.inputValue(),'Rish');
  assert.equal(await chip(bgmi.slug).getAttribute('aria-pressed'),'true');
  for (const destination of ['Profile','Bookings','Recruit','Inbox']) {
    await button(nav,destination).click();
    await button(guest.locator('.carbon-signin'),'Close').click();
    await settled(1);
    assert.equal(await query.inputValue(),'Rish');
  }
  assert.deepEqual(errors,[]);
  console.log('Coach directory passed at four sizes, including menu, search, games, filters, tabs and returning from profiles.');
} finally {
  await browser.close();
}
