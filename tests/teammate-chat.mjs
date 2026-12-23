// Run via scripts/check-market.ps1 -Test teammate-chat on the disposable database.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,api,browser,button,errors,headline,note,recruit,schedule,shots} from './tryout-fixtures.mjs';

const lines=[
  'Hey Aman! Still free for a trial on Sunday?',
  'Yes! Any time after 4 works.',
  '6 PM IST? We’ll play two scrim maps.',
  'Perfect. Omen or Sova?',
  'Omen first, then Sova. We need a flex.',
  'Got it. See you Sunday at 6!',
];
const chat=p=>p.locator('.session-chat.carbon-chat');
const input=p=>chat(p).locator('.composer textarea');
const message=(p,text)=>chat(p).locator('.log').getByText(text,{exact:true});
const tab=(p,name)=>button(p.locator('.inbox-tabs'),name);
const chatList=p=>p.locator('.inbox-list[aria-label=Chats]');

// Returns the live socket so a test can wait for its next refresh.
async function openChat(p) {
  const [socket]=await Promise.all([p.waitForEvent('websocket'),chatList(p).locator('.team-preview').click()]);
  await chat(p).locator('.status[data-state=live]').waitFor({state:'attached'});
  return socket;
}
async function closed(p) {
  await chatList(p).waitFor();
  assert.equal(await p.locator('.session-chat, #home.chat-open').count(),0);
}
// The composer is ready for the next message once a send has fully finished.
const settled=p=>p.waitForFunction(()=>{
  const field=document.querySelector('.carbon-chat .composer textarea');
  return field===document.activeElement && !field.value && !document.querySelector('.carbon-chat .send').disabled;
});

async function checkLayout(p,width,height,name) {
  await p.setViewportSize({width,height});
  await p.mouse.move(0,0);
  await p.evaluate(async()=>{
    document.activeElement?.blur();
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.carbon-chat img')].map(img=>img.decode()));
    const log=document.querySelector('.carbon-chat .log');
    log.scrollTop=log.scrollHeight;
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
  const problems=await chat(p).evaluate((root,all)=>{
    const found=[];
    const log=root.querySelector('.log');
    if (document.documentElement.scrollWidth>innerWidth) found.push('page overflow');
    if (all && log.scrollHeight>log.clientHeight+1) found.push('messages need scrolling');
    for (const name of ['.sc-header','.sc-who h2','.sc-who .detail','.log','.message','.sc-avatar','.bubble','.meta','.composer']) {
      for (const el of root.querySelectorAll(name)) {
        const b=el.getBoundingClientRect();
        if (!b.width || !b.height || b.left<-.5 || b.right>innerWidth+.5) found.push(name+' is off screen');
        if (el.scrollWidth>el.clientWidth+1) found.push(name+' is clipped');
      }
    }
    // Every control must be on screen, on top and large enough to tap.
    for (const name of ['.back','.safety summary','.composer textarea','.send']) {
      const el=root.querySelector(name), b=el.getBoundingClientRect();
      const top=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
      if (!el.contains(top) || b.top<-.5 || b.bottom>innerHeight+.5) found.push(name+' is covered or off screen');
      if (b.width<43.5 || b.height<43.5) found.push(name+' is too small to tap');
    }
    for (const el of root.querySelectorAll('.message')) {
      const a=el.querySelector('.sc-avatar').getBoundingClientRect(), b=el.querySelector('.bubble').getBoundingClientRect();
      if (el.classList.contains('mine')?a.left<b.right:a.right>b.left) found.push('avatar on the wrong side');
    }
    return found;
  },!!name);
  assert.deepEqual(problems,[],'teammate chat at '+width+'px');
  if (shots && name) await p.screenshot({path:join(shots,'13-Teammate-chat-'+name+'.png'),animations:'disabled'});
}

try {
  const zoya=await account('Zoya','blue'),aman=await account('Aman');
  await api(zoya,'player_profile_save',{username:'Zoya',mascot:'play',games:[]});
  // Aman's card has its own mascot but stays hidden. The public post lets him apply without showing it.
  const card={game:'valorant',role:'flex',rankBand:'high',times:6,vibe:'focused',voice:true,mascot:'orange',visible:false};
  await api(aman,'team_card_save',card);
  const post=await api(zoya,'team_post_create',{game:'valorant',kind:'need_player',roles:['flex'],rankBand:'high',
    times:6,public:true,headline,schedule,note});
  const {id}=await api(aman,'team_invite',{recipient:'Zoya',post:post.id,note:'I play Omen and Sova.'});
  await api(zoya,'team_respond',{id,status:'accepted'});
  const say=text=>api(aman,'team_post',{id,text});
  const unread=async()=>(await api(zoya,'team_chats')).chats[0].unread;

  await recruit(zoya);
  await button(zoya.locator('.carbon-recruit .xp-nav'),'Inbox').click();
  await tab(zoya,'Chats').click();
  await chatList(zoya).locator('.team-preview').getByText('@Aman').waitFor();
  assert.equal(await chatList(zoya).locator('.rc-avatar').innerText(),'A');
  assert.equal(await chatList(zoya).locator('img').count(),0);
  await openChat(zoya);
  assert.equal(await chat(zoya).locator('.sc-header .sc-who h2').textContent(),'@Aman');
  assert.equal(await chat(zoya).locator('.sc-header .detail').textContent(),'Private teammate chat');
  assert.ok(await zoya.locator('.market-bar').isHidden());

  // Zoya types in the app and Aman's replies arrive live. The second send fails once and keeps its draft.
  await input(zoya).fill(lines[0]);
  await input(zoya).press('Enter');
  await message(zoya,lines[0]).waitFor();
  await settled(zoya);
  await say(lines[1]);
  await message(zoya,lines[1]).waitFor();

  let failed=false;
  await zoya.route('**/api/market',async route=>{
    if (failed || route.request().postDataJSON().action!=='team_post') return route.continue();
    failed=true;
    await route.abort();
  });
  await input(zoya).fill(lines[2]);
  await button(chat(zoya),'Send').click();
  await chat(zoya).getByRole('alert').getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await input(zoya).inputValue(),lines[2]);
  assert.equal(await message(zoya,lines[2]).count(),0);
  await button(chat(zoya),'Send').click();
  await message(zoya,lines[2]).waitFor();
  await settled(zoya);
  assert.equal(await chat(zoya).locator('.error').textContent(),'');
  await zoya.unroute('**/api/market');
  await say(lines[3]);
  await message(zoya,lines[3]).waitFor();

  await input(zoya).fill(lines[4]);
  await input(zoya).press('Shift+Enter');
  assert.equal(await input(zoya).inputValue(),lines[4]+'\n');
  await input(zoya).press('Enter');
  await message(zoya,lines[4]).waitFor();
  await settled(zoya);
  await say(lines[5]);
  await message(zoya,lines[5]).waitFor();

  assert.deepEqual((await api(zoya,'team_messages',{id})).messages.map(m=>[m.author,m.text]),
    lines.map((text,i)=>[i%2?'Aman':'Zoya',text]));
  assert.deepEqual(await chat(zoya).locator('.message').evaluateAll(items=>items.map(el=>({
    mine:el.classList.contains('mine'),
    text:el.querySelector('.bubble').textContent,
    avatar:el.querySelector('.sc-avatar img')?.getAttribute('src') ?? el.querySelector('.sc-avatar').textContent,
    timed:/\d{1,2}:\d{2}/.test(el.querySelector('.meta').textContent),
  }))),lines.map((text,i)=>({mine:i%2===0,text,avatar:i%2?'A':'./aegi-play.webp',timed:true})));
  // Agreeing on a time in chat never creates a booking.
  assert.deepEqual((await api(zoya,'mine')).requests,[]);

  await checkLayout(zoya,320,620);
  await checkLayout(zoya,740,360);
  await checkLayout(zoya,390,844,'mobile');
  await checkLayout(zoya,1440,900,'desktop');
  await zoya.setViewportSize({width:390,height:844});

  // Back returns to Chats. A new message is unread until it is opened, and stays literal text.
  await button(chat(zoya),'Back to chats').press('Enter');
  await closed(zoya);
  assert.equal(await unread(),false);
  await say('<b>Bring notes</b>');
  await api(aman,'team_card_save',{...card,visible:true});
  await tab(zoya,'Chats').click();
  await tab(zoya,'Chats (1 unread)').waitFor();
  await button(chatList(zoya),'Unread chat with Aman').waitFor();
  const socket=await openChat(zoya);
  await message(zoya,'<b>Bring notes</b>').waitFor();
  assert.equal(await chat(zoya).locator('.log b').count(),0);
  assert.equal(await unread(),false);
  // Aman's card is visible now, so his chosen mascot replaces the initial.
  assert.deepEqual(await chat(zoya).locator('.message:not(.mine) .sc-avatar').evaluateAll(items=>
    [...new Set(items.map(el=>el.querySelector('img')?.getAttribute('src')))]),['./aegi-orange.webp']);

  // The limit counts characters, not UTF-16 units. One too many keeps the draft.
  const emoji='🙂'.repeat(1000);
  await input(zoya).fill(emoji+'🙂');
  await input(zoya).press('Enter');
  await chat(zoya).getByRole('alert').getByText('Messages can be up to 1000 characters.').waitFor();
  assert.equal(await input(zoya).inputValue(),emoji+'🙂');
  await input(zoya).fill(emoji);
  await input(zoya).press('Enter');
  await message(zoya,emoji).waitFor();
  await settled(zoya);

  // Report from the menu, then close it with the keyboard.
  const menu=chat(zoya).locator('.safety');
  await menu.locator('summary').click();
  await menu.getByRole('combobox').selectOption('harassment');
  await button(menu,'Review report').click();
  await button(menu,'Send report').click();
  await menu.getByText('Report sent for review.',{exact:true}).waitFor();
  await zoya.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('open'),null);

  // A message that arrives while the app is in the background stays unread until Zoya returns.
  const background=hidden=>zoya.evaluate(hidden=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  await background(true);
  await Promise.all([
    socket.waitForEvent('framereceived',frame=>String(frame.payload).trim()==='refresh'),
    say('On my way.'),
  ]);
  await zoya.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.equal(await message(zoya,'On my way.').count(),0);
  assert.equal(await unread(),true);
  await background(false);
  await message(zoya,'On my way.').waitFor();
  assert.equal(await unread(),false);

  // While tickets fail, polling still delivers messages. The page clock skips the 15 and 30 second waits.
  await button(chat(zoya),'Back to chats').click();
  await closed(zoya);
  await zoya.clock.install();
  let down=true,sockets=0;
  zoya.on('websocket',()=>sockets++);
  await zoya.route('**/api/market',route=>
    down && route.request().postDataJSON().action==='team_ticket'?route.abort():route.continue());
  await chatList(zoya).locator('.team-preview').click();
  // The first load has finished, so only a poll can bring the next message.
  await message(zoya,'On my way.').waitFor();
  const offline=chat(zoya).locator('.status[data-state=offline]');
  await offline.waitFor();
  await say('Can you see this?');
  await zoya.clock.fastForward(15000);
  await message(zoya,'Can you see this?').waitFor();
  assert.equal(sockets,0);
  await offline.waitFor();
  const reconnected=zoya.waitForEvent('websocket');
  down=false;
  await zoya.clock.fastForward(31000);
  const restored=await reconnected;
  await chat(zoya).locator('.status[data-state=live]').waitFor({state:'attached'});
  await Promise.all([
    restored.waitForEvent('framereceived',frame=>String(frame.payload).trim()==='refresh'),
    say('Back live.'),
  ]);
  await message(zoya,'Back live.').waitFor();
  await zoya.unroute('**/api/market');

  // Blocking asks first, then removes the conversation for both players.
  await menu.locator('summary').click();
  await button(menu,'Block Aman').click();
  await button(menu,'Cancel').click();
  await button(menu,'Block Aman').click();
  await button(menu,'Block').click();
  await chatList(zoya).getByText('No chats yet.').waitFor();
  await closed(zoya);
  await api(aman,'team_post',{id,text:'Hello?'},403);
  await api(zoya,'team_messages',{id},403);
  assert.deepEqual((await api(aman,'team_chats')).chats,[]);
  assert.deepEqual(errors,[]);
  console.log('Teammate chat passed at 320, 390, 740 and 1440 px, live messages, failed send, keyboard, unread, mascot, limit, background, report, reconnect, block and Back.');
} finally {
  await browser.close();
}
