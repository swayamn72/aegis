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
    assert.equal(res.status,status,action+' '+(data.error || res.status));
    if (action==='register') token=data.token;
    return data;
  };
}

const a=client(), b=client(), outsider=client();
assert.deepEqual((await a('games')).games.map(g=>g.name),
  ['Tactical FPS','Battle royale','MOBA','Fighting','Sports','Racing','Card battler','Other']);
await a('team_card_get',{},401);
for (const [api,username] of [[a,'TeamSky'],[b,'TeamNova'],[outsider,'TeamMira']]) {
  await api('register',{username,password:randomUUID(),birthDate:'1995-05-05'});
}
const card={game:'moba',role:'support',rankBand:'mid',times:15,vibe:'focused',voice:true,mascot:'orange'};
const invite={recipient:'teamnova',note:'Duo tonight?'};
assert.equal((await a('team_card_get')).card,null);
await a('team_card_save',card,400);
await a('team_card_save',{...card,visible:false});
await a('team_matches',{},403);
await b('team_card_save',{...card,visible:true});
assert.deepEqual((await b('team_matches')).matches,[]);
await b('team_invite',{recipient:'TeamSky'},403);
await a('team_card_save',{...card,visible:true,game:'sports'});
assert.deepEqual((await a('team_matches')).matches,[]);
await a('team_card_save',{...card,visible:true});
assert.deepEqual((await a('team_card_get')).card,{...card,visible:true});
const [first]=(await a('team_matches')).matches;
assert.equal(first.score,100);
assert.equal(first.tag,'TeamNova');
assert.equal(first.account_id,undefined);
assert.deepEqual(first.reasons,['Same game','Mornings','Afternoons','Evenings','Late','Voice','Focused','Similar rank']);
await a('team_invite',{...invite,note:'bad\n'},400);
await a('team_invite',{...invite,note:'🎮'.repeat(141)},400);
const {id}=await a('team_invite',invite);
await b('team_invite',{recipient:'TeamSky'},409);
assert.deepEqual((await a('team_matches')).matches,[]);
const [incoming]=(await b('team_invites')).incoming;
assert.deepEqual(incoming,{id,tag:'TeamSky',status:'pending',note:invite.note,role:card.role,
  rankBand:card.rankBand,times:card.times,vibe:card.vibe,voice:card.voice,mascot:card.mascot});
await a('team_respond',{id,status:'accepted'},403);
for (const op of ['team_post','team_ticket','team_messages']) await b(op,{id,text:'early'},403);
await b('team_respond',{id,status:'declined'});
await b('team_respond',{id,status:'accepted'},403);
assert.equal((await a('team_invites')).outgoing[0].status,'pending');
assert.deepEqual((await a('team_matches')).matches,[]);
assert.deepEqual((await b('team_invites')).incoming,[]);
await a('team_messages',{id},403);

// A decline frees the live-pair index, but still spends an invite.
for (let n=1;n<5;n++) {
  const retry=await a('team_invite',invite);
  await b('team_respond',{id:retry.id,status:'declined'});
}
assert.equal((await a('team_invites')).remaining,0);
await a('team_invite',invite,429);
const accepted=await b('team_invite',{recipient:'TeamSky'});
await a('team_respond',{id:accepted.id,status:'accepted'});
for (const api of [a,b]) {
  assert.ok((await api('team_invites')).outgoing.some(p=>p.id===accepted.id && p.status==='accepted'));
  assert.ok((await api('team_ticket',accepted)).ticket.startsWith('t:'+accepted.id+'.'));
}
for (const op of ['team_post','team_ticket','team_messages']) await outsider(op,{...accepted,text:'no'},403);
await a('team_post',{...accepted,text:'hello <b>'});
await b('team_post',{...accepted,text:'hi'});
assert.deepEqual((await a('team_messages',accepted)).messages.map(m=>[m.author,m.text]),
  [['TeamSky','hello <b>'],['TeamNova','hi']]);
assert.equal((await b('report',{target:'TeamSky',reason:'harassment',note:'test'})).reported,true);
await b('block',{target:'TeamSky'});
for (const api of [a,b]) {
  assert.deepEqual((await api('team_invites')).outgoing,[]);
  for (const op of ['team_post','team_ticket','team_messages']) await api(op,{...accepted,text:'blocked'},403);
}
await b('team_invite',{recipient:'TeamSky'},403);
await outsider('team_card_save',{...card,visible:true});
await b('block',{target:'TeamMira'});
assert.ok(!(await b('team_matches')).matches.some(p=>p.tag==='TeamMira'));
assert.ok(!(await outsider('team_matches')).matches.some(p=>p.tag==='TeamNova'));
console.log('Passed teammate cards, matching, invites, limits, silent decline, acceptance, private chat, reports and blocks.');
