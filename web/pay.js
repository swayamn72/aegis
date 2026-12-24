// The payment window the phone app opens over itself. It knows only the order to pay, never who is paying.
// Razorpay's signed answer goes back to the app, and the server checks that signature before booking anything.
// Cashfree comes back here without proof, and the server asks Cashfree whether the order was paid.
const HOME='app.aegis.play://pay';

export function readOrder(hash) {
  const v=Object.fromEntries(new URLSearchParams(hash.replace(/^#/,'')));
  return /^order_\w{6,40}$/.test(v.order) && /^rzp_(test|live)_\w{6,40}$/.test(v.key) && /^[1-9]\d{2,9}$/.test(v.amount)?
    {order_id:v.order,key:v.key,amount:Number(v.amount)}:null;
}
export function readSession(hash) {
  const session=new URLSearchParams(hash.replace(/^#/,'')).get('session');
  return /^session_[\w=-]{8,390}$/.test(session)?session:null;
}
export const homeLink=r=>r?HOME+'?'+new URLSearchParams({payment:r.razorpay_payment_id,signature:r.razorpay_signature}):HOME;

function start() {
  const status=document.querySelector('#status'), back=document.querySelector('#back');
  const order=readOrder(location.hash);
  const leave=(text,result)=>{
    status.textContent=text;
    back.href=homeLink(result);
    location.href=back.href;
  };
  const load=(src,run)=>{
    const script=document.createElement('script');
    script.src=src;
    script.onerror=()=>{status.textContent='Could not open the payment window. Nothing was charged.';};
    script.onload=run;
    document.head.append(script);
  };
  if (new URLSearchParams(location.search).get('done')==='1') return leave('Going back to Aegis…');
  const paymentSessionId=readSession(location.hash);
  if (paymentSessionId) {
    return load('https://sdk.cashfree.com/js/v3/cashfree.js',()=>
      window.Cashfree({mode:'sandbox'}).checkout({paymentSessionId,redirectTarget:'_self'}));
  }
  if (!order) {
    status.textContent='This payment link isn’t valid. Nothing was charged.';
    return;
  }
  load('https://checkout.razorpay.com/v1/checkout.js',()=>new window.Razorpay({...order,currency:'INR',name:'Aegis',timeout:300,theme:{color:'#0B0C0E'},
    modal:{ondismiss:()=>leave('Payment closed.')},
    handler:r=>leave('Payment sent. Going back to Aegis…',r)}).open());
}
if (typeof document!=='undefined') start();
