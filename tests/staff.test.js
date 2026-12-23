import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {confirmation,mountStaff,orderSummary} from '../web/staff.js';

test('staff confirmations identify the affected account and consequences',()=>{
  for (const action of ['Reject','Revoke pro','Hide listing','Suspend']) assert.match(confirmation(action,'Sky'),/@Sky/);
  assert.match(confirmation('Suspend','Sky'),/pending bookings/);
  assert.match(confirmation('Hide listing','Sky'),/Pending free bookings.*cancelled.*Accepted bookings stay open/);
  assert.match(confirmation('Revoke pro','Sky'),/pending free match pack requests will be cancelled/);
  for (const action of ['Approve','Restore listing','Unsuspend']) assert.equal(confirmation(action,'Sky'),'');
});

test('report context includes the quote and handles orders without slots',()=>{
  assert.equal(orderSummary(null),'');
  const order={title:'<Aim>',kind:'gameplay_review',price:1250,status:'accepted',slot:null};
  assert.equal(orderSummary(order),'<Aim> · Gameplay review · Accepted · ₹1,250');
  assert.match(orderSummary({...order,slot:1800000000}),/2027/);
});

// The staff workspace is web-only. Mount it with the same API shapes as the
// disposable staff-conflicts suite and inspect the actions sent by each card.
class Element {
  constructor(tag) { this.tag=tag; }
  children=[];
  value='';
  isConnected=true;
  get childElementCount() { return this.children.length; }
  append(...nodes) {
    for (const node of nodes) {node.parent=this;this.children.push(node);}
  }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children=[];this.append(...nodes); }
  replaceWith(node) {
    node.parent=this.parent;
    this.parent.children[this.parent.children.indexOf(this)]=node;
  }
  setAttribute(key,value) { this[key]=value; }
  removeAttribute(key) { delete this[key]; }
  contains(node) { return this.visible().includes(node); }
  getClientRects() { return this.hidden?[]:[{}]; }
  scrollIntoView() {}
  focus() { document.activeElement=this; }
  visible() { return this.hidden?[]:[this,...this.children.flatMap(child=>child.visible())]; }
}

class Option extends Element {
  constructor(text,value) {
    super('option');
    this.textContent=text;
    this.value=value;
  }
}
const standing='Reports involving you never appear here. Another staff member must review them.';

async function workspace(t,conflict) {
  globalThis.document={createElement:tag=>new Element(tag),querySelector:()=>true};
  globalThis.Option=Option;
  t.after(()=>{delete globalThis.document;delete globalThis.Option;});
  const root=new Element('main'),writes=[];
  const account={username:'Mira',seller:'approved',pro:'approved',history:[],reports:[],conflict};
  const report={id:8,reporterName:'Ari',targetName:'Mira',reason:'other',status:'open',note:'Reporter note',conflict};
  mountStaff(root,async(op,input)=>{
    if (op==='staff_overview') return {};
    if (op==='staff_pros') return {pros:[{...account,proof:'Private proof'}]};
    if (op==='staff_reports') return {reports:[report]};
    if (op==='staff_accounts') return {accounts:[account]};
    if (op==='staff_account') return account;
    writes.push({op,...input});
  });
  const find=text=>root.visible().find(node=>node.textContent===text);
  const click=async text=>{
    const button=find(text);
    assert.equal(button?.tag,'button',text);
    button.onclick();
    await setImmediate();
  };
  const showAccount=async()=>{
    await click('Accounts');
    root.visible().find(n=>n.tag==='input').value='Mira';
    root.visible().find(n=>n.tag==='form').onsubmit({preventDefault(){}});
    await setImmediate();
    find('@Mira').parent.onclick();
    await setImmediate();
    assert.ok(!root.visible().find(n=>n.role==='alert')?.textContent);
  };
  await setImmediate();
  const labelled=name=>root.visible().find(node=>node['aria-label']===name);
  return {find,click,showAccount,writes,labelled};
}

test('conflicted staff see a referral instead of their own application and account controls',async t=>{
  const {find,click,showAccount,writes}=await workspace(t,true);
  for (const [tab,actions] of [['Pro applications',['Approve','Reject']],
    ['Accounts',['Verify','Hide listing','Revoke pro']]]) {
    if (tab==='Accounts') await showAccount();
    else await click(tab);
    assert.ok(find('Another staff member must make this decision.'),tab);
    for (const name of actions) assert.equal(find(name),undefined,name);
  }
  assert.deepEqual(writes,[]);
});

test('the Reports referral is always shown and conflicted rows never render',async t=>{
  for (const conflict of [true,false]) {
    const {find,click,writes}=await workspace(t,conflict);
    await click('Reports');
    assert.ok(find(standing));
    for (const text of ['Ari → Mira','Reporter note','Upheld','Dismissed','Open account']) {
      assert.equal(Boolean(find(text)),!conflict,text);
    }
    assert.equal(Boolean(find('No open reports.')),conflict);
    assert.deepEqual(writes,[]);
  }
});

test('independent decisions require their own reason, preserve focus on cancel and send trimmed notes',async t=>{
  const {find,click,showAccount,writes,labelled}=await workspace(t,false);
  const shareLabel='Reason to share (required)', privateLabel='Private staff note (required)';
  await click('Pro applications');
  await click('Reject');
  labelled(shareLabel).value='proof';
  labelled(privateLabel).value='Discarded reason';
  await click('Cancel');
  assert.equal(document.activeElement,find('Reject'));
  // Negative decisions need a fixed reason to share and a separate private note.
  async function decide(name,codes,code,note) {
    const confirm='Confirm '+name.toLowerCase(), before=writes.length;
    await click(name);
    const select=labelled(shareLabel), field=labelled(privateLabel);
    assert.equal(document.activeElement,select);
    assert.ok(find(privateLabel),'The private label stays visible while typing');
    assert.deepEqual(select.children.map(option=>option.value),['',...codes]);
    assert.ok(select.children.every(option=>option.textContent));
    assert.equal(select.value,'');
    assert.equal(field.value,'');
    assert.equal(field.maxLength,500);
    assert.ok(select.required && field.required);
    field.value='  '+note+'  ';
    await click(confirm);
    assert.ok(find('Choose a reason to share.'));
    assert.equal(document.activeElement,select);
    select.value=code;
    field.value=' \n ';
    await click(confirm);
    assert.ok(find('Enter a private staff note.'));
    assert.equal(document.activeElement,field);
    assert.equal(writes.length,before);
    field.value='  '+note+'  ';
    await click(confirm);
  }
  async function submit(name,note) {
    await click(name);
    const field=document.activeElement;
    assert.equal(labelled(shareLabel),undefined,name);
    assert.equal(field['aria-label'],'Decision reason (required)');
    assert.equal(field.required,true);
    assert.equal(field.maxLength,name==='Suspend'?200:500);
    assert.equal(field.value,'');
    field.value='  '+note+'  ';
    await click('Confirm '+name.toLowerCase());
  }
  await submit('Approve','  ');
  assert.ok(find('Enter a reason for this decision.'));
  assert.equal(writes.length,0);
  document.activeElement.value='Proof reviewed';
  await click('Confirm approve');
  const pro=['proof','profile','conduct','other'];
  await click('Pro applications');
  await decide('Reject',pro,'proof','Link is dead');
  await click('Reports');
  await decide('Upheld',['booking','conduct','other'],'booking','Chat reviewed');
  await click('Reports');
  await decide('Dismissed',['insufficient','other'],'insufficient','Reviewed response');
  await showAccount();
  await submit('Verify','Identity checked');
  await decide('Hide listing',['profile','conduct','other'],'profile','Outdated listing');
  await decide('Revoke pro',pro,'other','Private concern');
  await submit('Suspend','Repeated misconduct');
  assert.deepEqual(writes,[
    {op:'staff_pro_review',username:'Mira',decision:'approve',note:'Proof reviewed'},
    {op:'staff_pro_review',username:'Mira',decision:'reject',expectedStatus:'pending',note:'Link is dead',publicReason:'proof'},
    {op:'staff_resolve',id:8,outcome:'upheld',note:'Chat reviewed',publicReason:'booking',refund:undefined},
    {op:'staff_resolve',id:8,outcome:'dismissed',note:'Reviewed response',publicReason:'insufficient',refund:undefined},
    {op:'staff_verify',username:'Mira',verified:true,note:'Identity checked'},
    {op:'staff_listing',username:'Mira',hidden:true,note:'Outdated listing',publicReason:'profile'},
    {op:'staff_pro_review',username:'Mira',decision:'reject',expectedStatus:'approved',note:'Private concern',publicReason:'other'},
    {op:'staff_suspend',username:'Mira',reason:'Repeated misconduct'},
  ]);
});

test('native does not mount the staff workspace or request staff data',t=>{
  globalThis.Capacitor={isNativePlatform:()=>true};
  t.after(()=>{delete globalThis.Capacitor;});
  const root=new Element('main');
  root.append(new Element('p'));
  mountStaff(root,()=>assert.fail('native staff API call'));
  assert.equal(root.childElementCount,0);
});

test('a failed overview can be retried without replaying a decision',async t=>{
  globalThis.document={createElement:tag=>new Element(tag),querySelector:()=>true};
  t.after(()=>{delete globalThis.document;});
  const root=new Element('main'),calls=[];
  mountStaff(root,async op=>{
    calls.push(op);
    if (calls.length===1) throw new Error('Offline');
    return {openReports:2};
  });
  await setImmediate();
  const find=text=>root.visible().find(n=>n.textContent===text);
  assert.ok(find('Offline'));
  await find('Retry overview').onclick();
  assert.ok(find('View reports'));
  assert.ok(!find('Payouts'));
  assert.deepEqual(calls,['staff_overview','staff_overview']);
});
