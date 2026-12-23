// Run via scripts/check-market.ps1 -Test my-tryouts with the disposable database only.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,agePost,api,browser,button,errors,headline,recruit,schedule,shots} from './tryout-fixtures.mjs';

const DAY=86400;
const draft=['We’re a Diamond+ team on the Mumbai server. We need someone who takes calls, stays calm after a loss and can flex between smokes and initiator.',
  'Our achievements\nWon the Monsoon Cup and placed top 4 in two community tournaments.',
  'Tryouts this Sunday.'].join('\n\n');
const picked='Flex · High · Afternoons, Evenings';
const privateLabel='Only signed-in players can see this post';
const publicLabel='Public on Explore';
const hiddenLabel='Hidden while your player card is hidden';
const limit='Close a tryout to make room for another.';
const base={kind:'need_player',game:'valorant',roles:['flex'],rankBand:'high',times:6};

const posts=p=>p.locator('.rc-mine article.rc-post');
const post=(p,title)=>posts(p).filter({has:p.getByRole('heading',{name:title,exact:true})});
const main=(p,name)=>button(p.locator('.carbon-recruit .xp-nav'),name);
const filter=(p,name)=>p.getByRole('combobox',{name,exact:true});
const flat=value=>value.replace(/\s+/g,' ').trim();
const text=async locator=>flat(await locator.innerText());
const focused=locator=>locator.evaluate(el=>el===document.activeElement);
const active=async p=>(await api(p,'team_my_posts')).posts;

async function openMine(p) {
  await button(p,'My tryouts').click();
  await button(p,'Back to board').waitFor();
}
// The owner view shows only the owner's posts and the controls that match their number.
async function checkMine(p,count) {
  await p.getByText(count+' of 2 active posts',{exact:true}).waitFor();
  assert.equal(await posts(p).count(),count);
  assert.equal(await button(p,'Post').isDisabled(),count===2,'Post is disabled only at the limit');
  assert.equal(await p.getByText(limit).isVisible(),count===2);
  assert.equal(await p.getByText('No active tryouts.').isVisible(),count===0);
  assert.equal(await main(p,'Recruit').getAttribute('aria-current'),'page');
  assert.ok(await button(p,'My tryouts').evaluate(el=>['aria-current','aria-pressed','aria-expanded']
    .some(name=>['true','page'].includes(el.getAttribute(name)))),'My tryouts is announced as active');
  for (const part of ['.rc-tabs','.rc-filters','.rc-feed'])
    assert.equal(await p.locator(part).filter({visible:true}).count(),0,part+' is hidden');
  assert.equal(await button(p,'Read more').count(),0,'messages are shown in full');
}
async function checkBoard(p,{tab,game='valorant',role}) {
  await p.locator('.rc-tab[aria-pressed=true]').filter({hasText:tab}).waitFor();
  assert.equal(await button(p,'Back to board').count(),0);
  assert.equal(await posts(p).filter({visible:true}).count(),0);
  assert.equal(await filter(p,'Game').inputValue(),game);
  if (role!==undefined) assert.equal(await filter(p,'Role').inputValue(),role);
}

async function fits(p,width,height,name) {
  const size=width+'x'+height+': ';
  await p.setViewportSize({width,height});
  await p.mouse.move(0,0);
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.carbon-recruit img')].map(img=>img.decode()));
    document.activeElement?.blur();
    window.scrollTo(0,0);
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width,size+'page width');
  const nav=await p.locator('.carbon-recruit .xp-nav').boundingBox();
  assert.equal(Math.round(nav.y+nav.height),height,size+'navigation is at the bottom');
  const problems=await p.locator('.carbon-recruit').evaluate(root=>{
    const kinds='button,h1,h2,h3,p,span,small';
    const label=el=>el.textContent.trim().slice(0,40);
    // Compare the innermost pieces of text, with each button as one piece.
    const parts=[...root.querySelectorAll(kinds)].filter(el=>!el.closest('.xp-nav') && el.checkVisibility()
      && el.getBoundingClientRect().width>2 && el.textContent.trim() && !el.parentElement.closest('button') && (el.matches('button') || !el.querySelector(kinds)));
    const boxes=parts.map(el=>el.getBoundingClientRect());
    const found=[];
    parts.forEach((el,i)=>{
      const a=boxes[i];
      if (a.left<-1 || a.right>innerWidth+1) found.push('off screen: '+label(el));
      if (el.clientWidth && el.scrollWidth>el.clientWidth+1) found.push('clipped: '+label(el));
      if (el.matches('button') && !el.closest('.rc-head') && a.height<43.5) found.push('under 44 px: '+label(el));
      for (let j=i+1;j<parts.length;j++) {
        const b=boxes[j];
        if (Math.min(a.right,b.right)-Math.max(a.left,b.left)>2 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2)
          found.push('overlap: '+label(el)+' / '+label(parts[j]));
      }
    });
    return found;
  });
  assert.deepEqual(problems,[],size+'layout');
  if (name) {
    const own=post(p,headline);
    const rows=[button(p,'Back to board'),own.getByRole('heading',{name:headline}),own.getByText(schedule),
      own.getByText(picked),own.getByText('Tryouts this Sunday.'),own.getByText(privateLabel),
      own.getByText('Expires in 14 days'),button(own,'View applications'),button(p,'Edit player card')];
    let bottom=0;
    for (const row of rows) {
      const box=await row.boundingBox();
      assert.ok(box.y>=bottom-2,size+'reading order');
      bottom=box.y+box.height;
    }
    assert.ok(bottom<=nav.y,size+'everything fits above the navigation');
    assert.equal(await button(p,'My tryouts').evaluate(el=>getComputedStyle(el).color),'rgb(255, 232, 26)');
    assert.equal(await p.locator('.team-toast').count(),0,size+'no toast');
    if (shots) await p.screenshot({path:join(shots,'15-My-tryouts-'+name+'.png'),animations:'disabled'});
  }
  // Focus must scroll each control clear of the fixed navigation.
  const covered=await p.locator('.carbon-recruit').evaluate(root=>[...root.querySelectorAll('button')].filter(el=>{
    if (el.disabled || el.closest('.xp-nav') || !el.checkVisibility()) return false;
    el.focus();
    const box=el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
  }).map(el=>el.textContent));
  assert.deepEqual(covered,[],size+'unobstructed focus');
}

try {
  const zoya=await account('Zoya','blue'),nox=await account('Nox','orange'),aman=await account('Aman');
  const others='Nox needs an entry player';
  await api(nox,'team_post_create',{...base,roles:['entry'],headline:others,public:true});
  const reference=await api(zoya,'team_post_create',{...base,headline,schedule,note:draft});
  agePost(reference.id,720);

  // One private post, shown in full.
  await recruit(zoya);
  await zoya.locator('.rc-feed').getByText(others).waitFor();
  await openMine(zoya);
  await checkMine(zoya,1);
  assert.equal(await zoya.getByText(others).filter({visible:true}).count(),0);
  const own=post(zoya,headline);
  const shown=await text(own);
  assert.match(shown,/valorant\W*posted 12m ago/i);
  for (const part of [schedule,picked,flat(draft),privateLabel,'Expires in 14 days'])
    assert.ok(shown.includes(part),part);
  assert.ok(!shown.includes(publicLabel));
  assert.match(await own.innerText(),/Our achievements\n+Won the Monsoon Cup/);
  await own.locator('strong').getByText('Our achievements',{exact:true}).waitFor();
  await fits(zoya,320,720);
  await fits(zoya,740,360);
  await fits(zoya,390,844,'mobile');
  await fits(zoya,1440,900,'desktop');
  await zoya.setViewportSize({width:390,height:844});

  // Every way back keeps the board's type, game and role.
  await button(zoya,'Back to board').click();
  await checkBoard(zoya,{tab:'Find a team',role:''});
  await button(zoya,'Find players').click();
  await filter(zoya,'Game').selectOption('bgmi');
  await filter(zoya,'Role').selectOption('entry');
  const chosen={tab:'Find players',game:'bgmi',role:'entry'};
  for (const leave of [button(zoya,'Back to board'),main(zoya,'Recruit'),button(zoya,'My tryouts')]) {
    await openMine(zoya);
    await checkMine(zoya,1);
    await leave.click();
    await checkBoard(zoya,chosen);
  }

  // Cancel returns to wherever composing started.
  const form=zoya.locator('form.rc-editor');
  await button(zoya,'Post').click();
  await button(form,'Cancel').click();
  await checkBoard(zoya,chosen);
  await openMine(zoya);
  await button(zoya,'Post').click();
  await button(form,'Cancel').click();
  await checkMine(zoya,1);

  // Guests see only the public post, and its owner is told so.
  const guest=await browser.newPage({viewport:{width:390,height:844}});
  guest.on('pageerror',e=>errors.push(e.message));
  const explore=guest.locator('#explore');
  await guest.goto(new URL('/',zoya.url()).href);
  await explore.getByText(others).waitFor();
  assert.equal(await explore.getByText(headline).count(),0);
  const open='Flex player looking for a team';
  await button(zoya,'Post').click();
  await form.locator('[name=kind]').selectOption('need_team');
  await form.locator('[name=game]').selectOption('valorant');
  await form.locator('[name=roles][value=flex]').check();
  await form.getByLabel('Headline').fill(open);
  await form.getByRole('switch',{name:'Show publicly on Explore'}).check();
  await button(form,'Post tryout').click();
  await zoya.getByText('Tryout posted!').waitFor();
  await checkMine(zoya,2);
  const shared=post(zoya,open);
  await shared.getByText(publicLabel).waitFor();
  assert.equal(await shared.getByText(privateLabel).count(),0);
  assert.match(await text(shared),/posted just now/i);
  await own.getByText(privateLabel).waitFor();
  await guest.reload();
  await explore.getByText(open).waitFor();
  assert.equal(await explore.getByText(headline).count(),0);
  assert.deepEqual((await api(guest,'explore_posts')).posts.map(p=>p.headline).sort(),[open,others].sort());
  await fits(zoya,320,720);
  await zoya.setViewportSize({width:390,height:844});
  await button(zoya,'Back to board').click();
  await checkBoard(zoya,{tab:'Find players'});
  assert.equal(await button(zoya,'Post').isDisabled(),true);

  // Closing asks first. Keeping changes nothing and hands focus back.
  await button(zoya,'My tryouts').press('Enter');
  await checkMine(zoya,2);
  const question=zoya.getByText('Close this tryout?').filter({visible:true});
  const keep=button(own,'Keep tryout'),confirm=button(own,'Confirm close');
  await button(own,'Close tryout').press('Enter');
  await own.getByText('Close this tryout?').waitFor();
  assert.equal(await question.count(),1,'only the chosen post asks');
  assert.ok(await focused(keep) || await focused(confirm),'focus moves to the question');
  await fits(zoya,320,720);
  await zoya.setViewportSize({width:390,height:844});
  await keep.press('Space');
  await own.getByText('Close this tryout?').waitFor({state:'hidden'});
  assert.ok(await focused(button(own,'Close tryout')),'focus returns to Close tryout');
  assert.equal((await active(zoya)).length,2);

  // A failed close can be retried, and a double click sends one request.
  let attempts=0,release;
  const held=new Promise(done=>release=done);
  await zoya.route('**/api/market',async route=>{
    if (route.request().postDataJSON().action!=='team_post_close') return route.continue();
    if (++attempts===1) return route.abort();
    await held;
    await route.continue();
  });
  await button(own,'Close tryout').click();
  await confirm.press('Enter');
  await own.getByRole('alert').getByText('Could not reach the marketplace.').waitFor();
  assert.equal(attempts,1);
  assert.equal((await active(zoya)).length,2);
  assert.equal(await keep.isEnabled(),true);
  assert.ok(await own.evaluate(el=>el.contains(document.activeElement)),'focus stays with the failed post');
  await confirm.dblclick();
  release();
  await zoya.getByText('Tryout closed.').waitFor();
  assert.equal(attempts,2);
  await zoya.unroute('**/api/market');
  await checkMine(zoya,1);
  await shared.waitFor();
  assert.ok(await zoya.evaluate(()=>document.activeElement!==document.body),'focus is not lost');
  assert.deepEqual((await active(zoya)).map(p=>p.headline),[open]);

  // Applications open in the existing Inbox.
  const [{id}]=await active(zoya);
  await api(aman,'team_invite',{recipient:'Zoya',post:id,note:'Can I join on Sunday?'});
  await button(shared,'View applications').click();
  const incoming=zoya.getByRole('region',{name:'Incoming',exact:true});
  await incoming.getByRole('article',{name:'@Aman',exact:true}).getByText('Can I join on Sunday?').waitFor();
  assert.equal(await main(zoya,'Inbox').getAttribute('aria-current'),'page');
  await main(zoya,'Recruit').click();
  await checkBoard(zoya,{tab:'Find players'});

  // Expiry follows the post, then the post leaves the list.
  agePost(id,10*DAY);
  await recruit(zoya);
  await openMine(zoya);
  await shared.getByText('Expires in 4 days').waitFor();
  agePost(id,3*DAY+3600);
  await recruit(zoya);
  await openMine(zoya);
  assert.match(await text(shared),/Expires (today|in (1 day|less than a day|\d+ hours?))(?!\w)/);
  agePost(id,DAY);
  await recruit(zoya);
  await openMine(zoya);
  await checkMine(zoya,0);
  await fits(zoya,320,720);
  await zoya.setViewportSize({width:390,height:844});
  await api(zoya,'player_profile_save',{username:'Zoya',mascot:'yellow',games:[]});
  const original={...(await api(zoya,'team_card_get')).card,mascot:'orange'};
  await api(zoya,'team_card_save',original);
  await recruit(zoya);
  await openMine(zoya);
  await button(zoya,'Edit player card').click();
  await zoya.getByRole('heading',{name:/^Edit player card$/i}).waitFor();
  assert.equal(await zoya.locator('.team-form [name=mascot]:checked').inputValue(),'orange');
  assert.equal(await zoya.locator('.pc-mascot img').getAttribute('src'),'./aegi-orange.webp');
  for (const [width,height,label] of [[320,720],[1440,900,'desktop'],[390,844,'mobile']]) {
    await zoya.setViewportSize({width,height});
    const overflow=await zoya.locator('.team-form').evaluate(async form=>{
      await document.fonts.ready;
      return [document.documentElement,form,form.querySelector('[name=mascot]').closest('fieldset')]
        .some(node=>node.scrollWidth>node.clientWidth+1);
    });
    assert.equal(overflow,false,'player card width '+width);
    if (shots && label) await zoya.screenshot({path:join(shots,'Player-card-'+label+'.png'),fullPage:true,animations:'disabled'});
  }
  await button(zoya.locator('.team-form'),'Save changes').click();
  await button(zoya,'Back to board').waitFor();
  assert.deepEqual((await api(zoya,'team_card_get')).card,original,'saving unchanged must preserve the public card');
  assert.equal((await api(zoya,'me')).mascot,'yellow');
  await recruit(zoya);
  await openMine(zoya);
  await button(zoya,'Find teammates').click();
  await zoya.getByRole('heading',{name:'Find teammates',exact:true}).waitFor();

  // Without a card, posts can omit every optional field or hold a long message with markup and an unbroken word.
  const markup='<img src=x onerror="document.title=1"> <b>Bold</b> & plain';
  const word='W'.repeat(400);
  const start=[markup,word,'Line one\nLine two\nLine three','🎮 '].join('\n\n');
  // The limit counts Unicode characters, so the emoji is one. End on a full stop because the server trims spaces.
  const long=start+'We review every round together. '.repeat(70).slice(0,1999-[...start].length)+'.';
  assert.equal([...long].length,2000);
  await api(aman,'team_post_create',{...base,roles:['support','shotcaller'],rankBand:'mid',times:8,public:true});
  await api(aman,'team_post_create',{...base,kind:'need_team',headline:'🎮'.repeat(100),schedule:'W'.repeat(80),note:long,public:true});
  assert.ok((await active(aman)).some(p=>p.note===long),'all 2,000 characters are saved');
  await recruit(aman);
  await openMine(aman);
  await checkMine(aman,2);
  const bare=post(aman,'Support / Shotcaller needed');
  const bareText=await text(bare);
  assert.ok(bareText.includes('Support, Shotcaller · Mid · Late'),bareText);
  assert.doesNotMatch(bareText,/undefined|null|NaN/);
  const full=post(aman,'🎮'.repeat(100));
  const fullText=await text(full);
  assert.ok(fullText.includes(flat(long)));
  assert.ok(fullText.includes('W'.repeat(80)));
  assert.match(await full.innerText(),/Line one\n+Line two\n+Line three/);
  assert.equal(await full.locator('img,b').count(),0,'markup stays plain text');
  await fits(aman,320,720);
  await fits(aman,740,360);
  await fits(aman,1440,900);
  await button(aman,'Create player card').click();
  await aman.getByRole('heading',{name:/^Create player card$/i}).waitFor();
  assert.equal(await aman.locator('.team-form [name=mascot]:checked').inputValue(),'blue');
  await button(aman,'Change player card mascot').click();
  await aman.locator('.team-form').getByRole('radio',{name:'Yellow',exact:true}).check();
  assert.equal(await aman.locator('.team-form [name=mascot]:checked').inputValue(),'yellow');
  assert.equal(await aman.locator('.pc-mascot img').getAttribute('src'),'./aegi-yellow.webp');

  // Hiding the player card hides signed-in-only posts from everyone else. Public posts stay public.
  const mira=await account('Mira','red');
  const membersOnly='Mira needs a flex for scrims',everyone='Mira needs a flex for a public cup';
  await api(mira,'team_post_create',{...base,headline:membersOnly});
  await api(mira,'team_post_create',{...base,headline:everyone,public:true});
  const {card}=await api(mira,'team_card_get');
  for (const visible of [true,false,true]) {
    await api(mira,'team_card_save',{...card,visible});
    await recruit(mira);
    await openMine(mira);
    await checkMine(mira,2);
    const limited=await text(post(mira,membersOnly)),shared=await text(post(mira,everyone));
    assert.equal(limited.includes(hiddenLabel),!visible,limited);
    assert.equal(limited.includes(privateLabel),visible,limited);
    assert.ok(!limited.includes(publicLabel),limited);
    assert.ok(shared.includes(publicLabel) && !shared.includes(hiddenLabel),shared);
    // Nox has a visible card and Aman has none.
    for (const viewer of [nox,aman]) {
      const seen=(await api(viewer,'team_posts',{kind:base.kind,game:base.game})).posts.map(p=>p.headline);
      assert.equal(seen.includes(membersOnly),visible,'signed-in players follow the card');
      assert.ok(seen.includes(everyone),'the public post stays on the board');
    }
    const open=(await api(guest,'explore_posts')).posts.map(p=>p.headline);
    assert.ok(open.includes(everyone) && !open.includes(membersOnly),'guests see only the public post');
    if (!visible) await fits(mira,320,720);
  }
  assert.deepEqual((await api(mira,'team_card_get')).card,card,'the player card is restored');

  assert.deepEqual(errors,[]);
  console.log('Passed My tryouts at 320, 390, 740 and 1440 px, zero to two posts, filters, cancel, privacy, hidden card, close, retry, applications, expiry, optional fields, long text and keyboard.');
} finally {
  await browser.close();
}
