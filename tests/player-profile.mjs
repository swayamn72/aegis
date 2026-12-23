// Run only via scripts/check-market.ps1 -Test player-profile on its disposable server.
// Fits the default budget: 3 registrations and fewer than 60 writes.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

assert.equal(process.env.AEGIS_PORT,'4198');
assert.match(new URL(process.env.DATABASE_URL).pathname,/^\/aegis_check_[a-f0-9]{32}$/);
const url='http://127.0.0.1:4198/api/market';
const binary=process.env.AEGIS_TEST_BIN ?? fileURLToPath(new URL('../target/debug/aegis.exe',import.meta.url));
const admin=(...args)=>execFileSync(binary,args,{stdio:'pipe',windowsHide:true});
const run=randomUUID().slice(0,8);
const adult={birthDate:'1995-05-05',acceptTerms:true};
const refused='4xx';

function client() {
  let token='';
  return async (action,input={},expected=200)=>{
    const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',
      'x-aegis-client':'native',authorization:'Bearer '+token},body:JSON.stringify({action,...input})});
    const data=await res.json();
    const label=action+' '+res.status+' '+(data?.error||'');
    // A rate limit must not pass for a validation error.
    if (expected===refused) assert.ok(res.status>=400 && res.status<500 && res.status!==429,label);
    else assert.equal(res.status,expected,label);
    if (data?.token) token=data.token;
    return data;
  };
}
async function saved(api) {
  const {mascot,games}=await api('player_profile');
  return {mascot,games};
}

const owner=client(), other=client(), guest=client();
const account={username:'Prof'+run,password:randomUUID(),email:'prof-'+run+'@example.test',...adult};
const {username}=account, otherName='Else'+run;
await owner('register',account);
await other('register',{username:otherName,password:randomUUID(),...adult});
const save=(input,expected)=>owner('player_profile_save',{username,...input},expected);

await guest('player_profile',{},401);
await guest('player_profile_save',{username,mascot:'red',games:[]},401);

// A new account starts empty and can only pick real, active titles.
const fresh=await owner('player_profile');
assert.deepEqual(Object.keys(fresh).sort(),['catalog','games','mascot','username']);
assert.equal(fresh.username,username);
assert.equal(fresh.mascot,'play');
assert.deepEqual(fresh.games,[]);
const legacy=['tactical-fps','battle-royale','moba','fighting','sports','racing','card-battler','other'];
for (const game of fresh.catalog) {
  assert.ok(!legacy.includes(game.slug),game.slug+' is not a title');
  assert.ok(!game.hidden,game.slug+' is hidden');
  assert.ok(game.name);
  assert.equal(game.ranks[0],'Unranked',game.slug);
}
const ranksOf=slug=>fresh.catalog.find(g=>g.slug===slug).ranks;
assert.ok(ranksOf('valorant').includes('Diamond 2'));
assert.ok(ranksOf('bgmi').includes('Gold'));

// Save, restore in another session, reorder and clear.
const valorant={slug:'valorant',rank:'Diamond 2'}, bgmi={slug:'bgmi',rank:'Gold'};
assert.deepEqual(await save({mascot:'yellow',games:[valorant,bgmi]}),{ok:true});
assert.deepEqual(await owner('me'),{username,verified:false,adult:true,mascot:'yellow'});
assert.equal((await other('me')).mascot,undefined);
const again=client();
await again('login',{username,password:account.password});
assert.deepEqual(await saved(again),{mascot:'yellow',games:[valorant,bgmi]});
const changed={mascot:'orange',games:[bgmi,{...valorant,rank:'Unranked'}]};
await save(changed);
assert.deepEqual(await saved(again),changed);
await save({mascot:'play',games:[]});
assert.deepEqual(await saved(owner),{mascot:'play',games:[]});

// Every refused save leaves the stored profile alone.
const kept={mascot:'yellow',games:[valorant,bgmi]};
await save(kept);
const foreignRank=ranksOf('valorant').find(rank=>!ranksOf('bgmi').includes(rank));
assert.ok(foreignRank);
for (const bad of [
  {mascot:'blue'},
  {mascot:null},
  {games:null},
  {games:'bgmi'},
  {games:[{slug:'bgmi'}]},
  {games:[{slug:'bgmi',rank:'No such rank'}]},
  {games:[{slug:'bgmi',rank:foreignRank}]},
  {games:[{slug:'no-such-game',rank:'Unranked'}]},
  {games:[{slug:'moba',rank:'Unranked'}]},
  {games:[{slug:'other',rank:'Unranked'}]},
  {games:[bgmi,{slug:'bgmi',rank:'Unranked'}]},
  {username:otherName},
  {username:username.toLowerCase()},
  {username:null},
]) {
  await save({mascot:'red',games:[bgmi],...bad},refused);
  assert.deepEqual(await saved(owner),kept,'changed by '+JSON.stringify(bad));
}

// Private to its owner, included in their download, and never a public card.
assert.deepEqual(await saved(other),{mascot:'play',games:[]});
const download=await owner('export');
assert.equal(download.player_card,null);
assert.deepEqual(download.player_profile,kept);
assert.equal((await other('export')).player_profile,null);
assert.equal((await owner('team_card_get')).card,null);
await other('team_profile',{tag:username},404);
assert.ok(!(await guest('explore_posts')).posts.some(post=>post.tag===username));

// An existing public card keeps its own game, rank and mascot.
await other('team_card_save',{game:'valorant',role:'support',rankBand:'mid',times:4,vibe:'focused',
  voice:true,mascot:'blue',visible:true});
const {card}=await other('team_card_get');
await other('player_profile_save',{username:otherName,mascot:'red',games:[bgmi]});
assert.deepEqual((await other('team_card_get')).card,card);
assert.ok(!(await other('team_matches')).matches.some(player=>player.tag===username));

// Ten titles fit and eleven do not.
const added=Array.from({length:6},(_,i)=>'profile-'+run+'-'+i);
for (const slug of added) admin('game-add',slug,'Profile test '+slug);
const {catalog}=await owner('player_profile');
const titles=catalog.map(({slug})=>({slug,rank:'Unranked'}));
assert.ok(titles.length>=11);
await save({mascot:'yellow',games:titles.slice(0,11)},refused);
assert.deepEqual(await saved(owner),kept);
await save({mascot:'yellow',games:titles.slice(0,10)});
assert.equal((await saved(owner)).games.length,10);

// A title hidden later stays with whoever saved it, but nobody can pick it again.
const retired={slug:added[0],rank:'Unranked'};
await save({mascot:'yellow',games:[retired,bgmi]});
admin('game-hide',retired.slug);
const listed=async api=>(await api('player_profile')).catalog.find(g=>g.slug===retired.slug);
assert.deepEqual((await saved(owner)).games,[retired,bgmi]);
assert.equal((await listed(owner)).hidden,true);
assert.equal(await listed(other),undefined);
await other('player_profile_save',{username:otherName,mascot:'red',games:[retired]},refused);
await save({mascot:'red',games:[retired,bgmi]});
assert.deepEqual(await saved(owner),{mascot:'red',games:[retired,bgmi]});
await save({mascot:'red',games:[bgmi]});
assert.equal(await listed(owner),undefined);
await save({mascot:'red',games:[bgmi,retired]},refused);
assert.deepEqual(await saved(owner),{mascot:'red',games:[bgmi]});

// Deletion removes the profile. Reusing the email starts from an empty one.
assert.equal((await owner('delete_account',{username,password:account.password})).deleted,true);
await again('player_profile',{},401);
const next=client();
await next('register',{...account,username:'Next'+run});
assert.deepEqual(await saved(next),{mascot:'play',games:[]});
assert.deepEqual(await saved(other),{mascot:'red',games:[bgmi]});

console.log('Passed player profile save, restore, clearing, validation, privacy, export, hidden titles and deletion.');
