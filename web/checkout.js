import {money,icon,indiaDate,releaseText} from './offers.js';
import {zoneName} from './my-bookings.js';
import {handleBack,testNotice} from './receipt.js';

const OFFLINE='Unable to check payment status. Retrying…';
const UNCONFIRMED='Your payment is still being confirmed. Check My bookings before paying again.';
const dayFormat=new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
const clockFormat=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});

export function breakdown({price,playerFee,total}) {
  return [['Offer price',money(price/100)],['Service fee (5%)',money(playerFee/100)],['Total',money(total/100)]];
}
export function othersLine(count) {
  if (!count) return '';
  return count+(count===1?' other is':' others are')+' booking this slot right now';
}
// Only a booking for a specific time holds one. Packs, plans and reviews don't.
export function requestText(amount,tag,slot) {
  return 'Request sent. '+(slot?'This time is held for you while @'+tag+' decides. ':'')+
    money(amount/100)+' is reserved, and Aegis collects it only if @'+tag+' accepts within 24 hours. '+
    'Cancel before they accept and you pay nothing, not even the service fee. '+
    'If the booking doesn’t go ahead, your bank or payment app may take several days to return the money.';
}
export function returnText(seconds,timed=true) {
  return (timed?'This slot was booked a moment before your payment was confirmed.':"This booking couldn't be confirmed.")+
    ' Aegis collects nothing. If your bank or payment app shows a debit or hold, expect the money back by '+indiaDate(seconds)+'.';
}
// Delivered feedback can't be handed back, so a review has no start time to count from.
export function refundTerms({tag,request,review}) {
  return (request?'After @'+tag+' accepts, cancel':'Cancel')+(review?
    ' before feedback is delivered for a refund minus the service fee. Once it’s delivered, report a problem instead.':
    ' before scheduling or at least 24 hours ahead for a refund minus the service fee. Inside 24 hours you get 50% of the offer price.')+
    ' Partly delivered orders are refunded for unused units.';
}
// The server also fails an order nobody tried to pay.
export function failureText(mode,tried) {
  if (!tried) return 'This checkout expired. Nothing was charged. Please start again.';
  return 'Payment failed. '+(mode==='fake'?'Nothing was charged.':'Any money taken is returned automatically.')+' Please try again.';
}
export function confirmingText(elapsed) {
  return elapsed<30000?'Confirming your payment…':
    'Still confirming. You can close this and check My bookings. Please do not pay again.';
}

function element(tag,text,cls='') {
  const el=document.createElement(tag);
  el.className=cls;
  if (text) el.textContent=text;
  return el;
}
function button(text,fn,cls='') {
  const b=element('button',text,'ds-btn '+cls);
  b.type='button';
  b.onclick=fn;
  return b;
}
// Polling must not make a screen reader repeat an unchanged message.
function say(node,text) {
  if (node.textContent!==text) node.textContent=text;
}
let loading;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!loading) loading=new Promise((resolve,reject)=>{
    const script=element('script');
    script.src='https://checkout.razorpay.com/v1/checkout.js';
    script.onload=resolve;
    script.onerror=()=>{
      loading=null;
      script.remove();
      reject(new Error('Could not load checkout. Please try again.'));
    };
    document.head.append(script);
  });
  return loading;
}

function whenText(offer,tag,slot) {
  if (slot) {
    const date=new Date(slot*1000);
    return dayFormat.format(date)+' · '+clockFormat.format(date).toUpperCase()+' '+zoneName(date);
  }
  return offer.kind==='gameplay_review'?'No time slot needed. Send your recording from My bookings.':
    'Arrange times with @'+tag+' in My bookings.';
}

export async function checkout({api,mode,tag,offer,slot,form,message,openRequests,restore}) {
  if (!document.querySelector('link[href="checkout.css"]')) {
    document.head.append(Object.assign(element('link'),{rel:'stylesheet',href:'checkout.css'}));
  }
  const consent=form.elements.namedItem('checkoutTerms');
  if (!consent?.checked) throw new Error('Accept the payment and refund terms to continue.');
  const order=await api('checkout_start',{offerId:offer.id,revision:offer.revision,slot,checkoutTerms:consent.value});
  if (!form.isConnected) return;
  const {paymentId}=order;
  const action=order.request?'Reserve':'Pay';
  const opened=Date.now();
  let finished=false, confirming=false, polling=false, simulating=false, tried=false;
  let gateway, signed, since;

  const dialog=element('dialog',null,'ds-sheet pay-sheet checkout');
  dialog.setAttribute('aria-label','Checkout');
  const title=element('h2','Checkout','ds-title');
  title.tabIndex=-1;
  const header=element('header',null,'pay-head');
  header.append(title,button('Close',()=>close()));

  const when=element('p',null,'checkout-when');
  when.append(icon(slot?'calendar':'info'),element('span',whenText(offer,tag,slot)));
  const item=element('section',null,'checkout-item');
  item.append(element('strong',offer.title),element('span','with @'+tag),when);
  const bill=element('section',null,'checkout-bill');
  for (const [key,value] of breakdown(order.breakdown)) {
    const row=element('div',null,'checkout-row'+(key==='Total'?' checkout-total':''));
    row.append(element('span',key),element('strong',value));
    bill.append(row);
  }
  bill.append(element('small','GST included','ds-muted'));
  const policy=element('a','Refund policy');
  policy.href='refunds.html';
  policy.target='_blank';
  policy.rel='noopener';
  const terms=element('section',null,'checkout-terms');
  if (slot) terms.append(element('p','The first payment we verify reserves this time. Opening checkout doesn’t hold it.'));
  if (order.request) terms.append(element('p','@'+tag+' has 24 hours to accept. Your money is reserved, and Aegis collects it only if they do. '+
    'Cancel before they accept and you pay nothing, not even the service fee. Your bank or payment app may take several days to return the money.'));
  terms.append(element('p',refundTerms({tag,request:order.request,review:offer.kind==='gameplay_review'})),policy);
  const body=element('div',null,'pay-body');
  body.append(testNotice(mode),item,bill,terms);

  const live=element('p',slot?othersLine(order.others):'','checkout-live');
  live.setAttribute('role','status');
  const error=element('p','','ds-error');
  error.setAttribute('role','alert');
  const pay=button(action+' '+money(order.amount/100),launch,'primary');
  const retry=button('Check again',()=>confirm(signed),'primary');
  const fakePay=button(action,()=>simulate(false),'primary');
  const fakeFail=button('Fail',()=>simulate(true));
  const choices=element('div',null,'pay-actions');
  choices.append(fakePay,fakeFail,button('Back',leaveFake,'ghost'));
  const fake=element('section',null,'checkout-fake');
  fake.setAttribute('aria-label','Test payment');
  fake.append(element('h3','Test payment'),element('p','Choose how the simulated payment ends.'),choices);
  const footer=element('footer',null,'pay-foot');
  footer.append(live,error,pay,fake,retry);
  dialog.append(header,body,footer);

  show('pay');
  form.append(dialog);
  const stopBack=handleBack(dialog,back);
  dialog.oncancel=event=>{event.preventDefault();back();};
  // A browser can close the dialog itself if Escape is pressed again.
  dialog.onclose=()=>{if (!gateway && !dialog.open) close();};
  dialog.showModal();
  title.focus();
  const timer=setInterval(poll,3000);

  function show(step) {
    pay.hidden=step!=='pay';
    fake.hidden=step!=='fake';
    retry.hidden=step!=='retry';
  }
  function leaveFake() {
    show('pay');
    pay.disabled=false;
    pay.focus();
  }
  // Back leaves the payment window or test step first, then checkout. The booking form stays open.
  function back() {
    if (gateway) {
      gateway.close();
      resume();
    } else if (!fake.hidden && !simulating) leaveFake();
    else close();
  }
  function close(text=confirming?UNCONFIRMED:'') {
    if (finished) return;
    finished=true;
    stopBack();
    clearInterval(timer);
    gateway?.close();
    dialog.close();
    dialog.remove();
    restore();
    message.textContent=text;
    form.querySelector('.bk-submit')?.focus({preventScroll:true});
  }
  function expired() {
    // The server closes unpaid orders after 30 minutes. Don't take money for one about to close.
    if (Date.now()-opened<=20*60000) return false;
    close('This checkout expired. Please start again.');
    return true;
  }
  function update(result) {
    if (finished) return;
    if (result.state==='booked') {
      close('');
      openRequests({id:result.requestId,invoice:result.invoice});
    } else if (result.state==='pending') {
      close('');
      openRequests({id:result.requestId,confirmation:requestText(order.amount,tag,slot)});
    } else if (result.state==='slot_taken') close(result.message?
      result.message+' '+releaseText(order.amount,result.returnBy):returnText(result.returnBy,!!slot));
    else if (result.review) close('Your payment needs review. Please contact Aegis before paying again.');
    else if (result.state==='failed') close(failureText(mode,tried));
    else if (result.state==='voided') close(result.returnBy?releaseText(order.amount,result.returnBy):'Payment voided. The booking was cancelled.');
    else if (result.processing || confirming) {
      since??=Date.now();
      // The server has the payment, so there is nothing left to send again.
      if (result.processing) say(error,'');
      if (result.processing || retry.hidden) show('confirm');
      say(live,confirmingText(Date.now()-since));
    } else if (result.taken) close('This slot was just booked or held by another player.');
    else say(live,slot?othersLine(result.others):'');
  }
  async function poll() {
    if (!form.isConnected) return close();
    if (polling || finished) return;
    polling=true;
    try {
      const result=await api('checkout_status',{paymentId});
      // Keep errors from paying on screen. Only clear the one set below.
      if (error.textContent===OFFLINE) error.textContent='';
      update(result);
    } catch (e) {
      if (finished) return;
      if (e.status===401) close(confirming?'Sign in again and check My bookings before paying again.':'Sign in again to finish booking.');
      else if (!error.textContent) error.textContent=OFFLINE;
    } finally { polling=false; }
  }
  function resume() {
    gateway=null;
    if (finished || !form.isConnected) return;
    if (!dialog.open) dialog.showModal();
    if (!confirming) leaveFake();
  }
  // Sending the same signed result again is safe. The server books it once.
  async function confirm(result) {
    signed=result;
    confirming=true;
    say(error,'');
    resume();
    show('confirm');
    update({state:'open'});
    title.focus();
    try { update(await api('checkout_confirm',result)); }
    catch (e) {
      if (finished) return;
      error.textContent=e.message+' Checking payment status. Please do not pay again.';
      show('retry');
      retry.focus();
    }
  }
  async function simulate(fail) {
    if (simulating || expired()) return;
    simulating=tried=true;
    fakePay.disabled=fakeFail.disabled=true;
    say(error,'');
    try {
      const result=await api('checkout_fake',{paymentId,fail});
      if (finished) return;
      if (fail) update(result);
      else await confirm(result);
    } catch (e) {
      if (finished) return;
      error.textContent=e.message;
    } finally {
      simulating=false;
      fakePay.disabled=fakeFail.disabled=false;
    }
    if (!finished && !fake.hidden) (fail?fakeFail:fakePay).focus();
  }
  async function launch() {
    if (expired()) return;
    pay.disabled=true;
    say(error,'');
    if (mode==='fake') {
      show('fake');
      fakePay.focus();
      return;
    }
    say(live,'Opening Razorpay…');
    try {
      await loadCheckout();
      if (finished) return;
      gateway=new window.Razorpay({
        key:order.keyId, order_id:order.orderId, amount:order.amount, currency:'INR',
        name:'Aegis', timeout:300, modal:{ondismiss:resume},
        handler:r=>confirm({paymentId,providerPayment:r.razorpay_payment_id,signature:r.razorpay_signature}),
      });
      // The provider mounts its own iframe outside this modal's focus scope.
      dialog.close();
      gateway.open();
      tried=true;
    } catch {
      if (finished) return;
      resume();
      error.textContent='Could not open checkout. Please try again.';
    }
  }
}
