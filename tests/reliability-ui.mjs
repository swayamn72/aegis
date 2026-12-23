// Run with scripts/check-market.ps1 -Test reliability-ui. The shared fixture requires
// loopback, a disposable database and payments off before opening the browser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {account,api,browser,button,errors} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const slot=(Math.floor(Date.now()/86400000)+2)*86400+13*3600;

try {
  assert.ok(process.env.AEGIS_TEST_BIN);
  const coach=await account('Mira'), buyer=await account('Zoya'), staff=await account('Kabir');
  execFileSync(process.env.AEGIS_TEST_BIN,['staff-add','Kabir'],{stdio:'pipe',windowsHide:true});
  await api(coach,'apply',{game:'VALORANT',language:'English',specialty:'Aim practice',bio:'Practice',
    achievement:'Finalist',slots:[slot]});
  const coachId=(await api(coach,'mine')).application.id;
  const offerId=(await api(coach,'offer',{kind:'session',title:'Aim practice',game:'valorant',format:'solo',
    units:1,price:475,valid_days:30})).id;

  // The staff member is neither party, and uses the same signed-in action as the staff page.
  async function uphold(requestId) {
    const {reports}=await api(staff,'staff_reports');
    assert.equal(reports.length,1);
    const [report]=reports;
    assert.deepEqual([report.reporterName,report.targetName,report.reason,report.request_id,report.conflict],
      ['Zoya','Mira','no_show',requestId,false]);
    await api(staff,'staff_resolve',{id:report.id,outcome:'upheld',note:'Checked independently'});
  }

  async function checkPublic(count) {
    const listed=(await api(buyer,'browse')).coaches.find(c=>c.id===coachId);
    assert.equal(listed.noShows,count);
    assert.equal((await api(buyer,'detail',{coachId})).noShows,count);
    for (const [width,height] of [[390,844],[1440,900]]) {
      const at=count+' public no-shows at '+width;
      await buyer.setViewportSize({width,height});
      await buyer.goto(base);
      await button(buyer,'See all: Find a coach').click();
      const card=buyer.locator('#home.directory-open .carbon-directory .dir-card',{hasText:'Mira'});
      await card.waitFor();
      assert.equal(await card.locator('.dir-reliability').textContent(),
        '0 sessions completed'+(count?' · 1 no-show':''),at);
      const badge=card.locator('.dir-reliability .ds-badge.gold');
      assert.equal(await badge.count(),count,at);
      if (count) assert.ok(await badge.isVisible(),at);

      await card.click();
      const details=buyer.locator('#home.coach-open .carbon-coach');
      await details.locator('.pp-facts').waitFor();
      const warning=details.locator('.pp-facts .pp-warning');
      assert.deepEqual(await warning.allTextContents(),count?['1 no-show']:[],at);
      if (count) assert.ok(await warning.isVisible(),at);
      else assert.doesNotMatch(await details.locator('.pp-facts').textContent(),/no-show/i,at);
    }
  }

  // An upheld report without a booking stays on the staff record only.
  await api(buyer,'report',{targetId:coachId,reason:'no_show',note:'No booking attached'});
  await uphold(null);
  assert.equal((await api(staff,'staff_account',{username:'Mira'})).upheldNoShows,1);
  await checkPublic(0);

  // The same decision on the buyer's own booking counts once. The general one still does not.
  const {id}=await api(buyer,'request',{coachId,offerId,slot});
  await api(coach,'respond',{id,status:'accepted'});
  await api(buyer,'problem',{requestId:id,reason:'no_show',note:'Coach did not join'});
  await checkPublic(0);
  await uphold(id);
  assert.equal((await api(staff,'staff_account',{username:'Mira'})).upheldNoShows,2);
  await checkPublic(1);

  assert.deepEqual(errors,[]);
  console.log('Public no-shows passed at 390 and 1440: general report hidden, matching booking report shown once.');
} finally {
  await browser.close();
}
