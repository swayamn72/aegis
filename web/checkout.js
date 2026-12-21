import {money,indiaDate,releaseText} from './offers.js';

export function breakdown({price,playerFee,total}) {
  return [['Offer price',money(price/100)],['Service fee (5%)',money(playerFee/100)],['Total',money(total/100)]];
}
export function othersLine(count) {
  if (!count) return '';
  return count+(count===1?' other is':' others are')+' booking this slot right now';
}
export function requestText(amount,tag) {
  return "Request sent. "+money(amount/100)+" is reserved, not charged. If @"+tag+" doesn't accept within 24 hours it's released automatically.";
}
export function returnText(seconds) {
  const date=indiaDate(seconds);
  return "This slot was booked a moment before your payment. You haven't been charged. Your money will be returned automatically by "+date+'.';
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

export async function checkout({api,mode,tag,offer,slot,form,message,openRequests,restore}) {
  if (!document.querySelector('link[href="checkout.css"]')) {
    document.head.append(Object.assign(element('link'),{rel:'stylesheet',href:'checkout.css'}));
  }
  const order=await api('checkout_start',{offerId:offer.id,revision:offer.revision,slot});
  if (!form.isConnected) return;
  const {paymentId}=order;
  const dialog=element('dialog',null,'ds-sheet checkout');
  dialog.setAttribute('aria-label','Checkout');
  const body=element('div',null,'ds-stack');
  const header=element('div',null,'checkout-row');
  const error=element('div','','ds-error');
  error.setAttribute('role','alert');
  const live=element('p',slot?othersLine(order.others):'','checkout-live');
  live.setAttribute('role','status');
  const policy=element('a','Refund policy');
  policy.href='refunds.html';
  policy.target='_blank';
  policy.rel='noopener';
  const fake=element('div',null,'ds-card ds-stack');
  const pay=button((order.request?'Reserve ':'Pay ')+money(order.amount/100),launch,'primary');
  const opened=Date.now();
  let finished=false, confirming=false, polling=false, gateway;
  header.append(element('h2','Checkout','ds-title'),button('Close',()=>close()));
  body.append(header,element('strong',offer.title));
  for (const [key,value] of breakdown(order.breakdown)) {
    const row=element('div',null,'checkout-row'+(key==='Total'?' checkout-total':''));
    row.append(element('span',key),element('strong',value));
    body.append(row);
  }
  if (order.request) body.append(element('p','Your money is reserved, not charged, until @'+tag+' accepts (up to 24 hours).'));
  body.append(element('small','GST included','ds-muted'),
    element('p','Cancel before scheduling or at least 24 hours ahead for a refund minus the service fee. Inside 24 hours you get 50% of the offer price. Partly delivered orders are refunded for unused units.','ds-muted'),
    policy,live,error,pay);
  dialog.append(body);
  form.append(dialog);
  dialog.oncancel=event=>{event.preventDefault();close();};
  dialog.showModal();
  const timer=setInterval(poll,3000);

  // The phone's Back button closes the payment window, not the whole screen.
  function back(event) {
    if (!gateway) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    gateway.close();
    resume();
  }
  document.addEventListener('aegis-back',back,true);

  function close(text=confirming?'Your payment is still being confirmed. Check My bookings before paying again.':'') {
    if (finished) return;
    document.removeEventListener('aegis-back',back,true);
    finished=true;
    clearInterval(timer);
    gateway?.close();
    dialog.close();
    dialog.remove();
    restore();
    message.textContent=text;
  }
  function update(result) {
    if (finished) return;
    if (result.state==='booked') {
      close('');
      openRequests({id:result.requestId,invoice:result.invoice});
    } else if (result.state==='pending') {
      close('');
      openRequests({id:result.requestId,confirmation:requestText(order.amount,tag)});
    } else if (result.state==='slot_taken') close(result.message?
      result.message+' '+releaseText(order.amount,result.returnBy):returnText(result.returnBy));
    else if (result.review) close('Your payment needs review. Please contact Aegis before paying again.');
    else if (result.state==='failed') close('Payment failed. Any money taken is returned automatically. Please try again.');
    else if (result.state==='voided') close(result.returnBy?releaseText(order.amount,result.returnBy):'Payment voided. The booking was cancelled.');
    else if (result.processing || confirming) {
      pay.disabled=true;
      fake.remove();
      live.textContent='Confirming your payment…';
    } else if (result.taken) close('This slot was just booked.');
    else live.textContent=slot?othersLine(result.others):'';
  }
  async function poll() {
    if (!form.isConnected) return close();
    if (polling || finished) return;
    polling=true;
    try {
      const result=await api('checkout_status',{paymentId});
      if (!confirming) error.textContent='';
      update(result);
    }
    catch { error.textContent='Unable to check payment status. Retrying…'; }
    finally { polling=false; }
  }
  function resume() {
    gateway=null;
    if (finished || !form.isConnected) return;
    if (!dialog.open) dialog.showModal();
    if (!confirming) pay.disabled=false;
  }
  async function confirm(result) {
    confirming=true;
    resume();
    update({state:'open'});
    try { update(await api('checkout_confirm',result)); }
    catch (e) {
      error.textContent=e.message+' Checking payment status. Please do not pay again.';
    }
  }
  async function simulate(fail) {
    fake.querySelectorAll('button').forEach(b=>b.disabled=true);
    try {
      const result=await api('checkout_fake',{paymentId,fail});
      if (finished) return;
      if (fail) update(result);
      else await confirm(result);
    } catch (e) {
      error.textContent=e.message;
      fake.querySelectorAll('button').forEach(b=>b.disabled=false);
    }
  }
  async function launch() {
    // The server closes unpaid orders after 30 minutes. Don't take money for one about to close.
    if (Date.now()-opened>20*60000) return close('This checkout expired. Please start again.');
    pay.disabled=true;
    error.textContent='';
    if (mode==='fake') {
      fake.replaceChildren(element('h3','Test payment'),button(order.request?'Reserve':'Pay',()=>simulate(false),'primary'),button('Fail',()=>simulate(true)));
      body.append(fake);
      fake.querySelector('button').focus();
      return;
    }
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
    } catch {
      resume();
      error.textContent='Could not open checkout. Please try again.';
    }
  }
}
