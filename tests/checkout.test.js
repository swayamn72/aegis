import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {breakdown,checkout,confirmingText,failureText,othersLine,refundTerms,returnText} from '../web/checkout.js';

test('checkout converts the quoted paise to display prices',()=>{
  assert.deepEqual(breakdown({price:101000,playerFee:5100,total:106100}),
    [['Offer price','₹1,010'],['Service fee (5%)','₹51'],['Total','₹1,061']]);
});
test('other checkouts are silent at zero and agree with the count',()=>{
  assert.equal(othersLine(0),'');
  assert.equal(othersLine(1),'1 other is booking this slot right now');
  assert.equal(othersLine(3),'3 others are booking this slot right now');
});
test('return date uses the Indian calendar date, including across midnight',()=>{
  const text=returnText(Date.parse('2026-12-31T19:00:00Z')/1000);
  assert.match(text,/Aegis collects nothing/);
  assert.match(text,/debit or hold/);
  assert.match(text,/1 January 2027\.$/);
});
test('refund terms follow the offer: recordings end at delivery, sessions at the start',()=>{
  const review=refundTerms({tag:'Nova',review:true});
  assert.match(review,/^Cancel before feedback is delivered/);
  assert.match(review,/report a problem instead/);
  assert.doesNotMatch(review,/24 hours|50%/);
  assert.match(refundTerms({tag:'Nova',request:true}),/^After @Nova accepts, cancel before scheduling or at least 24 hours ahead/);
});
test('an unpaid checkout that expires is not called a failed payment',()=>{
  assert.match(failureText('fake',false),/expired\. Nothing was charged/);
  assert.match(failureText('fake',true),/^Payment failed\. Nothing was charged\./);
  assert.match(failureText('test',true),/returned automatically/);
  assert.equal(confirmingText(0),'Confirming your payment…');
  assert.match(confirmingText(30000),/check My bookings.*do not pay again/);
});

// Only what the checkout sheet uses.
class Element extends EventTarget {
  children=[];
  hidden=false;
  isConnected=true;
  textContent='';
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node==='string') this.textContent+=node;
      else this.children.push(node);
    }
  }
  setAttribute(key,value) { this[key]=value; }
  querySelector() { return null; }
  closest() { return null; }
  focus() { document.activeElement=this; }
  showModal() { this.open=true; }
  close() { this.open=false; }
  remove() { this.removed=true; }
  visible() { return this.hidden?[]:[this,...this.children.flatMap(child=>child.visible())]; }
}

async function open(t,answers,{request=false}={}) {
  t.mock.timers.enable({apis:['setInterval']});
  globalThis.document=Object.assign(new EventTarget(),{createElement:()=>new Element(),querySelector:()=>({})});
  globalThis.history={state:null};
  t.after(()=>{
    delete globalThis.document;
    delete globalThis.history;
  });
  const calls=[],opened=[],message={textContent:''},form=new Element();
  form.elements={namedItem:key=>key==='checkoutTerms'?{checked:true,value:'2026-12-23'}:null};
  let restored=0;
  const api=async (action,input)=>{
    calls.push([action,input]);
    if (action==='checkout_start') return {paymentId:'p1',amount:31500,request,others:0,
      breakdown:{price:30000,playerFee:1500,total:31500}};
    const answer=answers[action]?.(input) ?? {state:'open',others:0};
    if (answer instanceof Error) throw answer;
    return answer;
  };
  await checkout({api,mode:'fake',tag:'Nova',offer:{id:'o1',revision:1,title:'Aim',kind:'session'},slot:1800000000,
    form,message,openRequests:value=>opened.push(value),restore:()=>{restored++;}});
  const dialog=form.children[0];
  assert.equal(calls[0][1].checkoutTerms,'2026-12-23');
  const find=text=>dialog.visible().find(node=>node.onclick && node.textContent===text);
  return {calls,opened,message,dialog,find,restored:()=>restored,
    text:()=>dialog.visible().map(node=>node.textContent).join(' '),
    async press(text) {
      const button=find(text);
      assert.ok(button,'Missing button '+text);
      button.onclick();
      await setImmediate();
    },
    async back() {
      const event=new Event('aegis-back',{cancelable:true});
      document.dispatchEvent(event);
      await setImmediate();
      return event.defaultPrevented;
    },
  };
}

test('a lost confirmation resends the same signed payment instead of paying twice',async t=>{
  const signed={paymentId:'p1',providerPayment:'pay_fake_p1',signature:'s'};
  let attempts=0;
  const page=await open(t,{
    checkout_fake:()=>signed,
    checkout_confirm:()=>++attempts===1?new Error('Could not reach the marketplace.'):{state:'booked',requestId:'r1',invoice:'AEG/1'},
  });
  assert.match(page.text(),/Test mode/);
  await page.press('Pay ₹315');
  await page.press('Pay');
  assert.match(page.text(),/Could not reach the marketplace\. Checking payment status\. Please do not pay again\./);
  assert.ok(!page.find('Pay ₹315') && !page.find('Pay'));
  // A status check that finds nothing keeps the error and the way to try again.
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.match(page.text(),/Could not reach the marketplace/);
  await page.press('Check again');
  assert.deepEqual(page.calls.filter(([action])=>action==='checkout_confirm').map(([,input])=>input),[signed,signed]);
  assert.equal(page.calls.filter(([action])=>action==='checkout_fake').length,1);
  assert.deepEqual(page.opened,[{id:'r1',invoice:'AEG/1'}]);
  assert.equal(page.restored(),1);
});

test('Back leaves the test step, then checkout, without paying',async t=>{
  const page=await open(t,{},{request:true});
  await page.press('Reserve ₹315');
  assert.ok(page.find('Reserve') && page.find('Fail'));
  assert.equal(await page.back(),true);
  assert.ok(page.find('Reserve ₹315') && !page.find('Fail'));
  assert.equal(await page.back(),true);
  assert.ok(page.dialog.removed);
  assert.equal(page.restored(),1);
  assert.equal(await page.back(),false,'Back returns to the app after checkout closes');
  assert.deepEqual(page.calls.map(([action])=>action),['checkout_start']);
});

test('a failed test payment closes with a clear reason, and a failed request can be retried',async t=>{
  let offline=true;
  const page=await open(t,{checkout_fake:()=>offline?new Error('Offline'):{state:'failed'}});
  await page.press('Pay ₹315');
  await page.press('Fail');
  assert.match(page.text(),/Offline/);
  offline=false;
  await page.press('Fail');
  assert.equal(page.message.textContent,'Payment failed. Nothing was charged. Please try again.');
  assert.deepEqual(page.opened,[]);
});
