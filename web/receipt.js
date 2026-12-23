import {icon,indiaDate,label,money} from './offers.js';

const amount=paise=>paise%100?'₹'+(paise/100).toLocaleString('en-IN',{minimumFractionDigits:2}):money(paise/100);
const username=name=>name==='deleted user'?name:'@'+name;
const STATUS={captured:'Paid',disputed:'Disputed with the bank'};
const REFUND={pending:'Processing',review:'Waiting for staff review',failed:'Delayed'};

// Payments only run in fake or test mode. Say so wherever an amount could pass for real money.
export function testText(mode) {
  return (mode==='fake'?'Simulated payment.':'Test payment.')+' No real money moves.';
}

// A denied refund never reduces the total. One still on its way is shown apart from the net.
export function refundTotals(r) {
  const sum=list=>list.reduce((total,f)=>total+f.amount,0);
  const refunded=sum(r.refunds.filter(f=>f.status==='processed'));
  const waiting=sum(r.refunds.filter(f=>f.status in REFUND));
  return {refunded,waiting,net:r.total-refunded};
}

export function receiptRows(r) {
  const rows=[
    ['Receipt number',r.number],['Date',indiaDate(r.date)],
    ['Booking',r.title],['Coach',username(r.coach)],['Player',username(r.player)],
    ['Offer price',amount(r.price)],['Service fee',amount(r.serviceFee)],['Total paid',amount(r.total)],
    ['Aegis fee '+amount(r.fee)+' includes GST '+amount(r.gst)],
    ['Payment status',STATUS[r.status] || label(r.status)],
  ];
  if (r.business) rows.unshift([r.business.name],[r.business.address],['GSTIN',r.business.gstin]);
  for (const f of r.refunds) rows.push(['Refund · '+indiaDate(f.date),amount(f.amount)+' · '+(REFUND[f.status] || label(f.status))]);
  if (r.refunds.length) {
    const {refunded,waiting,net}=refundTotals(r);
    rows.push(['Total refunded',amount(refunded)]);
    if (waiting) rows.push(['Refund pending',amount(waiting)]);
    rows.push(['Net total',amount(net)]);
  }
  return rows;
}

export function receiptText(r,mode=r.mode) {
  return [r.heading,...receiptRows(r).map(row=>row.join('  ')),testText(mode)].join('\n');
}

export function receiptFile(r) {
  return 'aegis-test-receipt-'+r.number.replace(/[^\w-]+/g,'-')+'.txt';
}

function node(tag,text,cls='') {
  const element=document.createElement(tag);
  element.className=cls;
  if (text) element.textContent=text;
  return element;
}
function button(text,cls='') {
  const element=node('button',text,'ds-btn '+cls);
  element.type='button';
  return element;
}

export function testNotice(mode) {
  const note=node('p',null,'pay-test');
  const text=node('span');
  text.append(node('strong','Test mode'),' '+testText(mode));
  note.append(icon('info'),text);
  return note;
}

// Back closes the open sheet and keeps the screen under it, in the app and in a browser.
export function handleBack(dialog,back) {
  const controller=new AbortController();
  const listen={capture:true,signal:controller.signal};
  const {state}=history,url=globalThis.location?.href;
  function handle(event) {
    // Leaving the screen removes the sheet without a close event.
    if (!dialog.isConnected) return controller.abort();
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type==='market-back') history.pushState(state,'',url);
    back();
  }
  if (state?.market) dialog.closest('#market')?.addEventListener('market-back',handle,listen);
  document.addEventListener('aegis-back',handle,listen);
  return ()=>controller.abort();
}

export function viewReceipt(host,api,paymentId,{mode}={}) {
  if (!document.querySelector('link[href="receipt.css"]')) {
    document.head.append(Object.assign(node('link'),{rel:'stylesheet',href:'receipt.css'}));
  }
  const dialog=node('dialog',null,'ds-sheet pay-sheet receipt');
  dialog.setAttribute('aria-label','Booking receipt');
  const close=button('Close');
  close.onclick=()=>dialog.close();
  const title=node('h2','Receipt','ds-title');
  title.tabIndex=-1;
  const header=node('header',null,'pay-head');
  header.append(title,close);
  let notice=testNotice(mode);
  const content=node('div',null,'receipt-content');
  const body=node('div',null,'pay-body');
  body.append(notice,content);
  const status=node('p',null,'ds-muted');
  status.setAttribute('role','status');
  const error=node('p',null,'ds-error');
  error.setAttribute('role','alert');
  const plain=node('textarea',null,'ds-input');
  plain.readOnly=true;
  plain.hidden=true;
  plain.setAttribute('aria-label','Receipt text');
  const retry=button('Try again','primary');
  retry.hidden=true;
  const copy=button('Copy receipt','primary');
  const save=button('Save receipt');
  copy.disabled=save.disabled=true;
  const actions=node('div',null,'pay-actions');
  actions.append(retry,copy,save);
  const footer=node('footer',null,'pay-foot');
  footer.append(status,error,plain,actions);
  dialog.append(header,body,footer);
  host.append(dialog);
  const stopBack=handleBack(dialog,()=>dialog.close());
  dialog.onclose=()=>{stopBack();dialog.remove();};
  dialog.showModal();
  title.focus();

  function show(receipt,canDownload) {
    const text=receiptText(receipt,receipt.mode ?? mode);
    if (receipt.mode && receipt.mode!==mode) {
      const current=testNotice(receipt.mode);
      notice.replaceWith(current);
      notice=current;
    }
    title.textContent=receipt.heading;
    const {refunded,net}=refundTotals(receipt);
    const summary=node('div',null,'receipt-summary');
    summary.append(node('span',refunded?'Net total after refunds':'Total paid'),node('strong',amount(net)),
      node('span',STATUS[receipt.status] || label(receipt.status),'ds-badge'));
    content.replaceChildren(summary);
    for (const [key,value] of receiptRows(receipt)) {
      const line=node('div',null,'receipt-line');
      line.append(node('span',key));
      if (value!=null) line.append(node('strong',value));
      if (['Total paid','Net total'].includes(key)) line.classList.add('receipt-total');
      content.append(line);
    }
    copy.disabled=save.disabled=false;
    // The phone apps can't save files from a web view. Share the text there instead.
    const canShare=typeof navigator.share==='function';
    save.hidden=!canDownload && !canShare;
    if (!canDownload) save.textContent='Share receipt';
    copy.onclick=async()=>{
      error.textContent=status.textContent='';
      try {
        await navigator.clipboard.writeText(text);
        plain.hidden=true;
        status.textContent='Receipt copied.';
      } catch {
        plain.value=text;
        plain.hidden=false;
        status.textContent='Couldn’t copy automatically. Copy the selected text.';
        plain.focus();
        plain.select();
      }
    };
    save.onclick=async()=>{
      error.textContent=status.textContent='';
      try {
        if (!canDownload) return await navigator.share({title:receipt.heading,text});
        const link=node('a');
        link.download=receiptFile(receipt);
        link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
        dialog.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        status.textContent='Download requested. Check your downloads.';
      } catch (failure) {
        if (failure.name!=='AbortError') error.textContent='Could not save the receipt. Copy it instead.';
      }
    };
  }

  async function load() {
    const [receipt,{canDownload}]=await Promise.all([api('receipt',{paymentId}),import('./storage.js')]);
    while (receipt.next && dialog.open) {
      const page=await api('receipt',{paymentId,after:receipt.next});
      receipt.refunds.push(...page.refunds);
      receipt.next=page.next;
    }
    if (dialog.open) show(receipt,canDownload);
  }
  async function start() {
    const focused=document.activeElement===retry;
    retry.hidden=true;
    copy.hidden=save.hidden=false;
    error.textContent='';
    status.textContent='Loading receipt…';
    if (focused) title.focus();
    try {
      await load();
    } catch (failure) {
      error.textContent=failure.message;
      retry.hidden=false;
      copy.hidden=save.hidden=true;
    }
    status.textContent='';
  }
  retry.onclick=start;
  start();
}
