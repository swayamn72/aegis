// Run via check-market.ps1 on a disposable database. Scores always come from PostgreSQL.
import assert from 'node:assert/strict';
import {account,api,browser} from './tryout-fixtures.mjs';

const base={game:'valorant',role:'entry',rankBand:'top',times:7,vibe:'focused',
  voice:true,visible:true,mascot:'blue'};
const prefs={language:'Hindi',region:'South Asia',preferredRole:'support'};
const maxima={rank:25,time:25,role:20,vibe:10,language:5,voice:5,region:10};
const save=(who,patch,status)=>api(who,'team_card_save',{...base,...patch},status);
const mine=async who=>(await api(who,'team_card_get')).card;
const matches=async who=>(await api(who,'team_matches')).matches;

try {
  const a=await account('MatchEntry'),b=await account('MatchSupport'),c=await account('MatchFlex');
  const pair=async (left,right,changes)=>{
    await save(a,left);
    await save(b,right);
    const expected={...maxima,...changes};
    for (const who of [a,b]) {
      const [m]=await matches(who);
      assert.deepEqual(m.points,expected);
      assert.equal(m.score,Object.values(expected).reduce((sum,n)=>sum+n,0));
      assert.equal(m.reasons.includes('Role match'),expected.role===20);
      assert.equal(m.reasons.includes('Same language'),expected.language===5);
      assert.equal(m.reasons.includes('Same server region'),expected.region===10);
      for (const key of ['language','region','preferredRole','play_language','server_region','preferred_role'])
        assert.ok(!(key in m),key);
    }
  };
  const other={...prefs,role:'support',preferredRole:'entry'};
  await pair(prefs,other,{});
  assert.deepEqual(await mine(a),{...base,...prefs,achievements:[],links:{}});
  const {player_card:exported}=await api(a,'export');
  assert.deepEqual([exported.preferred_role,exported.play_language,exported.server_region],
    [prefs.preferredRole,prefs.language,prefs.region]);
  const {profile}=await api(b,'team_profile',{tag:'MatchEntry'});
  for (const key in prefs) assert.ok(!(key in profile));
  for (const patch of [{language:'Invented'},{region:' '},{preferredRole:'tank'},{region:['Europe']}])
    await save(a,patch,400);
  await save(a,{visible:false}); // A pre-0038 client must not erase preferences.
  assert.deepEqual(await mine(a),{...base,...prefs,visible:false,achievements:[],links:{}});
  await api(a,'team_matches',{},403);
  const unset={language:null,region:null,preferredRole:null};
  const neither={language:0,region:0};
  await pair(unset,{...unset,role:'support'},neither);
  assert.deepEqual(await mine(a),{...base,achievements:[],links:{}});
  await pair(prefs,{...unset,role:'entry',rankBand:'new',times:8,vibe:'casual',voice:false},
    {...neither,rank:0,time:0,role:0,vibe:0,voice:0});
  await pair(prefs,{...other,language:'English',rankBand:'high',times:9,preferredRole:'flex'},
    {language:0,rank:15,time:10,role:10});
  await pair(prefs,{...other,region:'Europe',rankBand:'mid',times:3,voice:false},
    {region:0,rank:5,time:20,voice:0});
  await pair({...prefs,preferredRole:'flex'},{...other,role:'flex',preferredRole:null},{role:15});
  for (const [game,role,points] of [
    ['valorant','support',20],['counter-strike-2','flex',10],['bgmi','shotcaller',20],
    ['free-fire-max','support',10],['mobile-legends','flex',20],['moba','entry',0],
    ['other','support',20],
  ]) await pair({...unset,game},{...unset,game,role},{...neither,role:points});
  await save(a,{...prefs,times:15});
  await save(b,{...other,times:15});
  await save(c,{...other,role:'flex',times:15});
  assert.deepEqual((await matches(a)).map(m=>[m.tag,m.score]),[['MatchSupport',100],['MatchFlex',90]]);
  await save(a,{...prefs,preferredRole:'flex'});
  assert.deepEqual((await matches(a)).map(m=>[m.tag,m.score]),[['MatchFlex',100],['MatchSupport',90]]);
  console.log('Seven factors passed, 0–100, both directions, game pairs, privacy, clears, old writes and reranking.');
} finally {
  await browser.close();
}
