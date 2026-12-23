// Run only via scripts/check-market.ps1 -Test teammates on its disposable server.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

assert.equal(process.env.AEGIS_PORT,'4198');
const url='http://127.0.0.1:4198/api/market';

function client() {
  let token='';
  return async (action,input={},status=200)=>{
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',
      'X-Aegis-Client':'native',Authorization:'Bearer '+token},body:JSON.stringify({action,...input})});
    const data=await res.json();
    assert.ok([status].flat().includes(res.status),action+' '+res.status+' '+(data.error || ''));
    if (action==='register') token=data.token;
    return data;
  };
}

const a=client(), b=client(), outsider=client();
// The roles drill shares one database across tests: only count this test's players.
const ours=list=>list.filter(p=>/^Team/.test(p.tag));
const password=randomUUID();
assert.deepEqual((await a('games')).games.map(g=>g.name),
  ['VALORANT','BGMI','Counter-Strike 2','Mobile Legends','Free Fire MAX',
    'Tactical FPS','Battle royale','MOBA','Fighting','Sports','Racing','Card battler','Other']);
await a('team_card_get',{},401);
await a('team_profile',{tag:'TeamNova'},401);
for (const [api,username] of [[a,'TeamSky'],[b,'TeamNova'],[outsider,'TeamMira']]) {
  await api('register',{username,password:api===a?password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
}
const card={game:'moba',role:'support',rankBand:'mid',times:15,vibe:'focused',voice:true,mascot:'orange'};
const links={instagram:'https://instagram.com/TeamSky',youtube:'https://youtube.com/@TeamSky',
  twitch:'https://twitch.tv/TeamSky',x:'https://x.com/TeamSky'};
const sky={...card,achievements:['League MVP','Cup finalist'],links,visible:true};
const profile={tag:'TeamSky',...card,game:'MOBA',achievements:sky.achievements,links};
const target={tag:'teamsky'};
const invite={recipient:'teamnova',note:'Duo tonight?'};
assert.equal((await a('team_card_get')).card,null);
await a('team_card_save',card,400);
await a('team_card_save',{...card,visible:false});
await a('team_matches',{},403);
await b('team_profile',target,404);
await a('team_card_save',{...sky,links:{instagram:'https://instagram.com.evil.io/TeamSky'}},400);
await b('team_card_save',{...card,visible:true});
assert.deepEqual(ours((await b('team_matches')).matches),[]);
await b('team_invite',{recipient:'TeamSky'},403);
await a('team_card_save',{...card,visible:true,game:'sports'});
assert.deepEqual(ours((await a('team_matches')).matches),[]);
await a('team_card_save',{...sky,links:{...links,x:'http://m.twitter.com/TeamSky/'}});
assert.deepEqual((await a('team_card_get')).card,sky);
assert.deepEqual((await b('team_profile',target)).profile,profile);
await a('team_profile',target,404);
const [first]=ours((await a('team_matches')).matches);
// Same role with no regional or language preferences earns only the four shared traits.
assert.equal(first.score,65);
assert.deepEqual(first.points,{rank:25,time:25,role:0,vibe:10,voice:5,language:0,region:0});
assert.equal(first.tag,'TeamNova');
assert.equal(first.account_id,undefined);
assert.deepEqual(first.reasons,['Same game','Mornings','Afternoons','Evenings','Late','Voice','Focused','Similar rank']);
await a('team_invite',{...invite,note:'bad\n'},400);
await a('team_invite',{...invite,note:'🎮'.repeat(141)},400);
const {id}=await a('team_invite',invite);
await b('team_invite',{recipient:'TeamSky'},409);
assert.deepEqual(ours((await a('team_matches')).matches),[]);
const [incoming]=(await b('team_invites')).incoming;
assert.deepEqual(incoming,{id,tag:'TeamSky',status:'pending',note:invite.note,role:card.role,
  rankBand:card.rankBand,times:card.times,vibe:card.vibe,voice:card.voice,mascot:card.mascot});
await a('team_card_save',{...sky,visible:false});
assert.deepEqual((await b('team_profile',target)).profile,profile);
await outsider('team_profile',target,404);
assert.deepEqual((await b('team_chats')).chats,[]);
await a('team_respond',{id,status:'accepted'},403);
for (const op of ['team_post','team_ticket','team_messages']) await b(op,{id,text:'early'},403);
await b('team_respond',{id,status:'declined'});
await b('team_profile',target,404);
await a('team_card_save',sky);
await b('team_respond',{id,status:'accepted'},403);
assert.equal((await a('team_invites')).outgoing[0].status,'pending');
assert.deepEqual(ours((await a('team_matches')).matches),[]);
assert.deepEqual((await b('team_invites')).incoming,[]);
await a('team_messages',{id},403);

// A decline frees the live-pair index, but still spends an invite.
for (let n=1;n<5;n++) {
  const retry=await a('team_invite',invite);
  await b('team_respond',{id:retry.id,status:'declined'});
}
assert.equal((await a('team_invites')).remaining,0);
await a('team_invite',invite,429);

const filter={kind:'need_player',game:'moba'};
const post={...filter,roles:['support','flex'],rankBand:'high',times:5,note:'Sky needs two!'};
await a('team_post_create',{...post,roles:[]},400);
const firstPost=await a('team_post_create',post);
const guest=client();
assert.ok(!(await guest('explore_posts')).posts.some(p=>p.id===firstPost.id));
// Compete for the last slot. Only one insert can commit.
const attempts=await Promise.all([1,2].map(()=>a('team_post_create',{...post,kind:'need_team'},[200,409])));
assert.equal(attempts.filter(p=>p.id).length,1);
const secondPost=attempts.find(p=>p.id);
const mine=(await a('team_my_posts')).posts;
assert.equal(mine.length,2);
assert.ok(mine.every(p=>p.expires-p.created===14*86400));
assert.deepEqual(ours((await a('team_posts',filter)).posts),[]);
const page=await b('team_posts',{...filter,role:'support'});
assert.equal(page.next,null);
assert.equal(ours(page.posts).length,1);
const [listing]=ours(page.posts);
assert.equal(listing.id,firstPost.id);
assert.equal(listing.tag,'TeamSky');
assert.equal(listing.author,undefined);
assert.equal(listing.note,post.note);
assert.deepEqual(ours((await b('team_posts',{...filter,after:{created:listing.created,id:listing.id}})).posts),[]);
for (const extra of [{role:'entry'},{game:'sports'}]) {
  assert.deepEqual(ours((await b('team_posts',{...filter,...extra})).posts),[]);
}
await b('team_posts',{...filter,role:'tank'},400);
assert.equal(ours((await b('team_posts',{...filter,kind:'need_team'})).posts)[0].id,secondPost.id);
await b('team_post_close',secondPost,403);
await a('team_post_close',secondPost);
assert.equal((await a('team_my_posts')).posts.length,1);
assert.deepEqual(ours((await b('team_posts',{...filter,kind:'need_team'})).posts),[]);
const exported=await a('export');
assert.equal(exported.team_posts.length,2);
assert.deepEqual(exported.player_card.achievements,sky.achievements);
assert.deepEqual(exported.player_card.links,links);
assert.deepEqual((await b('export')).team_posts,[]);
await b('team_invite',{recipient:'TeamSky',post:secondPost.id},403);
await outsider('team_card_save',{...card,visible:true});
await b('team_invite',{recipient:'TeamMira',post:listing.id},403);
const accepted=await b('team_invite',{recipient:'TeamSky',post:listing.id});
const requests=await a('team_invites');
assert.deepEqual(requests.incoming[0].post,{roles:post.roles,rankBand:post.rankBand});
assert.equal((await b('team_invites')).remaining,4);
await a('team_respond',{id:accepted.id,status:'accepted'});
for (const api of [a,b]) {
  assert.deepEqual((await api('team_invites')).outgoing,[]);
  const [chat]=(await api('team_chats')).chats;
  assert.equal(chat.id,accepted.id);
  assert.equal(chat.unread,false);
  assert.equal(chat.text,null);
  assert.ok((await api('team_ticket',accepted)).ticket.startsWith('t:'+accepted.id+'.'));
}
assert.deepEqual((await outsider('team_chats')).chats,[]);
await a('team_card_save',{...sky,visible:false});
assert.deepEqual((await b('team_profile',target)).profile,profile);
assert.deepEqual(ours((await b('team_posts',filter)).posts),[]);
await a('team_card_save',sky);
for (const op of ['team_post','team_ticket','team_messages']) await outsider(op,{...accepted,text:'no'},403);
await a('team_post',{...accepted,text:'hello <b>'});
assert.equal((await a('team_chats')).chats[0].unread,false);
assert.equal((await b('team_chats')).chats[0].unread,true);
await b('team_messages',accepted);
assert.equal((await b('team_chats')).chats[0].unread,false);
await b('team_post',{...accepted,text:'hi'});
const [latest]=(await a('team_chats')).chats;
assert.equal(latest.tag,'TeamNova');
assert.equal(latest.text,'hi');
assert.equal(latest.unread,true);
assert.deepEqual((await a('team_messages',accepted)).messages.map(m=>[m.author,m.text]),
  [['TeamSky','hello <b>'],['TeamNova','hi']]);
assert.equal((await a('team_chats')).chats[0].unread,false);
const other=await outsider('team_invite',{recipient:'TeamNova'});
await b('team_respond',{...other,status:'accepted'});
await outsider('team_post',{...other,text:'First game?'});
assert.deepEqual((await b('team_chats')).chats.map(c=>c.id),[other.id,accepted.id]);
await a('team_post',{...accepted,text:'Ready'});
assert.deepEqual((await b('team_chats')).chats.map(c=>c.id),[accepted.id,other.id]);
await b('block',{target:'TeamMira'});
assert.equal((await b('report',{target:'TeamSky',reason:'harassment',note:'test'})).reported,true);
await b('block',{target:'TeamSky'});
for (const api of [a,b]) {
  assert.deepEqual((await api('team_invites')).outgoing,[]);
  assert.deepEqual((await api('team_chats')).chats,[]);
  for (const op of ['team_post','team_ticket','team_messages']) await api(op,{...accepted,text:'blocked'},403);
}
await b('team_invite',{recipient:'TeamSky'},403);
await b('team_profile',target,404);
await a('team_profile',{tag:'TeamNova'},404);
assert.deepEqual(ours((await b('team_posts',filter)).posts),[]);
assert.equal(ours((await outsider('team_posts',filter)).posts).length,1);
assert.ok(!(await b('team_matches')).matches.some(p=>p.tag==='TeamMira'));
assert.ok(!(await outsider('team_matches')).matches.some(p=>p.tag==='TeamNova'));
assert.equal((await a('delete_account',{username:'TeamSky',password})).deleted,true);
assert.deepEqual(ours((await outsider('team_posts',filter)).posts),[]);
assert.deepEqual((await b('export')).team_messages,[]);
await outsider('team_profile',target,404);
console.log('Passed profiles, matching, recruitment, exports, invite limits, silent declines, private chats, unread, reports and blocks.');
