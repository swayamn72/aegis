import {indiaDate,label,money} from './offers.js';

const amount=paise=>money(paise/100);
const username=name=>name==='deleted user'?name:'@'+name;

export function receiptRows(r) {
  const rows=[
    ['Receipt number',r.number],['Date',indiaDate(r.date)],
    ['Booking',r.title],['Coach',username(r.coach)],['Player',username(r.player)],
    ['Offer price',amount(r.price)],['Service fee',amount(r.serviceFee)],['Total paid',amount(r.total)],
    ['Aegis fee '+amount(r.fee)+' includes GST '+amount(r.gst)],
    ['Payment status',label(r.status)],
  ];
  if (r.business) rows.unshift([r.business.name],[r.business.address],['GSTIN',r.business.gstin]);
  for (const f of r.refunds) rows.push(['Refund · '+indiaDate(f.date),amount(f.amount)+' · '+label(f.status)]);
  return rows;
}

export function receiptText(r) {
  return [r.heading,...receiptRows(r).map(row=>row.join('  '))].join('\n');
}

function node(tag,text,cls='') {
  const element=document.createElement(tag);
  element.className=cls;
  if (text) element.textContent=text;
  return element;
}

export function viewReceipt(host,api,paymentId) {
  if (!document.querySelector('link[href="receipt.css"]')) {
    document.head.append(Object.assign(node('link'),{rel:'stylesheet',href:'receipt.css'}));
  }
  const dialog=node('dialog',null,'ds-sheet receipt');
  dialog.setAttribute('aria-label','Booking receipt');
  const close=node('button','Close','ds-btn');
  close.type='button';
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  const title=node('h2','Receipt','ds-title');
  const header=node('header');
  header.append(title,close);
  const content=node('div',null,'ds-stack');
  const status=node('p','Loading…','ds-muted');
  status.setAttribute('role','status');
  const copy=node('button','Copy receipt','ds-btn primary');
  copy.type='button';
  copy.disabled=true;
  dialog.append(header,content,status,copy);
  host.append(dialog);
  dialog.showModal();
  async function load() {
    const receipt=await api('receipt',{paymentId});
    while (receipt.next && dialog.open) {
      const page=await api('receipt',{paymentId,after:receipt.next});
      receipt.refunds.push(...page.refunds);
      receipt.next=page.next;
    }
    if (!dialog.open) return;
    title.textContent=receipt.heading;
    for (const [key,value] of receiptRows(receipt)) {
      const line=node('div',null,'receipt-line');
      line.append(node('span',key));
      if (value!=null) line.append(node('strong',value));
      if (key==='Total paid') line.classList.add('receipt-total');
      content.append(line);
    }
    status.textContent='';
    copy.disabled=false;
    copy.onclick=async()=>{
      try {
        await navigator.clipboard.writeText(receiptText(receipt));
        status.textContent='Receipt copied.';
      } catch {
        const plain=node('textarea',null,'ds-input');
        plain.readOnly=true;
        plain.value=receiptText(receipt);
        plain.setAttribute('aria-label','Receipt text');
        status.textContent='Copy the selected text.';
        status.append(plain);
        plain.select();
      }
    };
  }
  load().catch(error=>{status.textContent=error.message;});
}
