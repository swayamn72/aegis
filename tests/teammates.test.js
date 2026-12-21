import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timeLabels,timeMask,validNote,viewState,relativeTime,profileUrl,postTitle} from '../web/teammates.js';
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

test('new players edit first and hidden cards keep access to invites',()=>{
  assert.equal(viewState(null),'edit');
  assert.equal(viewState(null,'invites'),'edit');
  assert.equal(viewState({visible:false}),'hidden');
  assert.equal(viewState({visible:false},'invites'),'invites');
  for (const tab of ['posts','invites','chats']) {
    assert.equal(viewState(null,tab),'edit');
    for (const visible of [false,true]) assert.equal(viewState({visible},tab),tab);
  }
  assert.equal(viewState({visible:true}),'matches');
  assert.equal(viewState({visible:true},'edit'),'edit');
});

test('relative time rounds down and tolerates clock skew',()=>{
  for (const [age,expected] of [[-20,'Just now'],[59,'Just now'],[60,'1m ago'],[3599,'59m ago'],
    [3600,'1h ago'],[86399,'23h ago'],[86400,'1d ago'],[180000,'2d ago']]) {
    assert.equal(relativeTime(1000,1000+age),expected);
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
