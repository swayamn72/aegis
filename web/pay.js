// The payment window the phone app opens over itself. It knows only the order to pay, never who is paying,
// and hands Razorpay's signed answer back to the app. The server checks that signature before booking anything.
const HOME='app.aegis.play://pay';

export function readOrder(hash) {
  const v=Object.fromEntries(new URLSearchParams(hash.replace(/^#/,'')));
  return /^order_\w{6,40}$/.test(v.order) && /^rzp_(test|live)_\w{6,40}$/.test(v.key) && /^[1-9]\d{2,9}$/.test(v.amount)?
    {order_id:v.order,key:v.key,amount:Number(v.amount)}:null;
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
  if (!order) {
    status.textContent='This payment link isn’t valid. Nothing was charged.';
    return;
  }
  const script=document.createElement('script');
  script.src='https://checkout.razorpay.com/v1/checkout.js';
  script.onerror=()=>{status.textContent='Could not open the payment window. Nothing was charged.';};
  script.onload=()=>new window.Razorpay({...order,currency:'INR',name:'Aegis',timeout:300,theme:{color:'#0B0C0E'},
    modal:{ondismiss:()=>leave('Payment closed.')},
    handler:r=>leave('Payment sent. Going back to Aegis…',r)}).open();
  document.head.append(script);
}
if (typeof document!=='undefined') start();
