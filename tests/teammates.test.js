import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timeLabels,timeMask,validNote,validPostNote,viewState,relativeTime,expiryText,profileUrl,postTitle,incomingGroups,filterMatches} from '../web/teammates.js';
import {avatarPath} from '../web/offers.js';

test('play times preserve all four bits in display order',()=>{
  assert.deepEqual(timeLabels(5),['Mornings','Evenings']);
  assert.deepEqual(timeLabels(10),['Afternoons','Late']);
  for (let mask=0;mask<=15;mask++) assert.equal(timeMask(timeLabels(mask)),mask);
  assert.equal(timeMask(['Late','Late','unknown']),8);
});

test('notes allow 140 Unicode characters and no controls',()=>{
  for (const note of ['', 'Duo tonight?', '🎮'.repeat(140)]) assert.ok(validNote(note));
  for (const note of [null,42,'x'.repeat(141),'a\n','\tb','\r','\0','\x7f','\u0085']) assert.ok(!validNote(note));
  assert.ok(validNote('🎮'.repeat(280),280));
  assert.ok(!validNote('🎮'.repeat(281),280));
});

test('tryouts allow 2,000 Unicode characters with line breaks',()=>{
  assert.ok(validPostNote('🎮'.repeat(1998)+'\r\nX'));
  assert.ok(validPostNote('Our achievements\nTop 4\n\nTryouts on Sunday'));
  for (const note of [null,42,'🎮'.repeat(2001),'a\tb','\r','\0','\x7f','\u0085']) assert.ok(!validPostNote(note));
});

test('only matching requires a visible card and creating one is optional',()=>{
  assert.equal(viewState(null),'missing');
  assert.equal(viewState({visible:false}),'hidden');
  assert.equal(viewState({visible:false},'invites'),'invites');
  for (const tab of ['posts','mine','invites','sent','chats','edit']) {
    assert.equal(viewState(null,tab),tab);
    for (const visible of [false,true]) assert.equal(viewState({visible},tab),tab);
  }
  assert.equal(viewState({visible:true}),'matches');
  assert.equal(viewState({visible:true},'edit'),'edit');
});

test('filters preserve returned order, distinguish shared hours and never recompute scores',()=>{
  const first={role:'flex',rankBand:'mid',vibe:'focused',voice:true,times:12,reasons:['Late'],score:40};
  const second={...first,role:'entry',voice:false,reasons:['Late','Evenings'],score:30};
  const matches=[first,second];
  assert.deepEqual(filterMatches(matches,{shared:'Late'}),matches);
  assert.deepEqual(filterMatches(matches,{shared:'Evenings'}),[second]);
  assert.deepEqual(filterMatches(matches,{role:'entry',voice:true}),[]);
  assert.deepEqual(filterMatches(matches,{rankBand:'high'}),[]);
  assert.deepEqual(filterMatches(matches,{vibe:'casual'}),[]);
  assert.deepEqual(filterMatches(matches,{rankBand:'mid',vibe:'focused',voice:true}),[first]);
});

test('shared language and server region filters need positive server points',()=>{
  const both={points:{language:5,region:10}},lang={points:{language:5,region:0}};
  const region={points:{region:10,language:0}},old={};
  const matches=[lang,region,both,old];
  assert.deepEqual(filterMatches(matches,{language:true}),[lang,both]);
  assert.deepEqual(filterMatches(matches,{region:true}),[region,both]);
  assert.deepEqual(filterMatches(matches,{language:true,region:true}),[both]);
  assert.deepEqual(filterMatches(matches,{}),matches);
});

test('inbox groups by listing ID in request order and retains direct and closed requests',()=>{
  const first={id:'one',headline:'Need 1 player'},second={...first,id:'two'};
  const a={postId:'two',tag:'Aman'},b={postId:'two',tag:'Mira'},c={postId:'one',tag:'Nox'};
  const direct={tag:'Kai'},closed={postId:'closed',tag:'Ari'};
  assert.deepEqual(incomingGroups([a,direct,c,b,closed],[first,second]),[
    {post:second,requests:[a,b]},{post:undefined,requests:[direct]},
    {post:first,requests:[c]},{post:undefined,requests:[closed]},
  ]);
  assert.deepEqual(incomingGroups([],[]),[]);
});

test('relative time rounds down and tolerates clock skew',()=>{
  for (const [age,expected] of [[-20,'Just now'],[59,'Just now'],[60,'1m ago'],[3599,'59m ago'],
    [3600,'1h ago'],[86399,'23h ago'],[86400,'1d ago'],[180000,'2d ago']]) {
    assert.equal(relativeTime(1000,1000+age),expected);
  }
});

test('expiry text rounds up, caps new posts at 14 days and tolerates clock skew',()=>{
  const day=86400;
  for (const [left,expected] of [[14*day,'14 days'],[14*day+20,'14 days'],[14*day-20,'14 days'],
    [1.5*day,'2 days'],[day,'1 day'],[5400,'2 hours'],[3600,'1 hour'],[60,'1 hour']]) {
    assert.equal(expiryText(1000+left,1000),'Expires in '+expected);
  }
});

test('profile links preserve handles and require the exact site and path',()=>{
  assert.equal(profileUrl('instagram','http://WWW.Instagram.com/Pro.1_/'),'https://instagram.com/Pro.1_');
  assert.equal(profileUrl('x','https://m.twitter.com/Pro'),'https://x.com/Pro');
  assert.equal(profileUrl('twitch','https://twitch.tv/Pro'),'https://twitch.tv/Pro');
  for (const path of ['@Pro','c/Pro','channel/UC_Pro-1','user/Pro']) {
    assert.equal(profileUrl('youtube','https://m.youtube.com/'+path+'/'),'https://youtube.com/'+path);
  }
  for (const url of [null,'http://instagram.com.evil.io/pro','http://instagram.com@evil.io/pro',
    'https://evil@instagram.com/pro','https://instagram.com:443/pro','https://instagram.com/p/a',
    'https://instagram.com/..','https://instagram.com/a%2fb','https://instagram.com/pro?',
    'https://instagram.com/pro#abc','https://instagram.com/pro\n','https://instagram。com/pro',
    'https://instagram.com/p\u202eo','https://x.com/pro','javascript://instagram.com/pro']) {
    assert.equal(profileUrl('instagram',url),null,url);
  }
  for (const path of ['@','watch?v=x','channel/..','user/','p','@p/a']) {
    assert.equal(profileUrl('youtube','https://youtube.com/'+path),null,path);
  }
});


test('player avatars use only bundled colours and default to blue',()=>{
  for (const colour of ['red','yellow','orange']) assert.equal(avatarPath(colour),'aegi-'+colour+'.webp');
  for (const other of ['blue',undefined,'../../unknown']) assert.equal(avatarPath(other),'aegi.webp');
});

test('post and invitation headings preserve the roles and rank band',()=>{
  assert.equal(postTitle({roles:['support','shotcaller'],rankBand:'mid'}),'Support, Shotcaller · Mid');
});
