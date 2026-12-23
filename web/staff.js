import {icon, label, money, kinds} from './offers.js';
import {viewReceipt} from './receipt.js';

const tabs=['Overview','Pro applications','Reports','Accounts','Log'];
const metrics=[
  ['pendingPros','Pending applications','trophy',1],
  ['openReports','Open reports','flag',2],
  ['suspended','Suspended accounts','lock',3],
  ['sellers','Sellers','gamepad',3],
  ['newPlayers','Signups · 7 days','users',3],
];
const explanations={
  proof:'Proof couldn’t be confirmed',
  profile:'Profile details need correction',
  conduct:'Conduct broke the rules',
  booking:'Booking terms weren’t met',
  insufficient:'Not enough evidence to uphold the report',
  other:'Other · No further details shared',
};
// Players see only these fixed explanations, never the staff note.
const publicReasons={
  Reject:['proof','profile','conduct','other'],
  'Revoke pro':['proof','profile','conduct','other'],
  'Hide listing':['profile','conduct','other'],
  Upheld:['booking','conduct','other'],
  Dismissed:['insufficient','other'],
};
const when=at=>new Date(at*1000).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});

export function orderSummary(order) {
  if (!order) return '';
  return [order.title,kinds[order.kind] || label(order.kind),label(order.status),
    order.slot && when(order.slot),money(order.price)].filter(Boolean).join(' · ');
}

export function confirmation(action,username) {
  switch (action) {
    case 'Upheld': return 'Uphold this report against @'+username+'? A seller no-show reported by the buyer on a booking appears publicly for 180 days.';
    case 'Revoke pro':
    case 'Reject': return 'Reject @'+username+' for pro play? Active match packs will pause and pending free match pack requests will be cancelled.';
    case 'Hide listing': return 'Hide @'+username+' from the coach directory? Pending free bookings with this seller will be cancelled. Accepted bookings stay open.';
    case 'Suspend': return 'Suspend @'+username+'? This signs them out everywhere, pauses offers and cancels pending bookings. Accepted bookings stay open.';
    default: return '';
  }
}

function el(tag,cls='',text) {
  const node=document.createElement(tag);
  node.className=cls;
  if (text!=null) node.textContent=text;
  return node;
}
function box(cls,...children) {
  const result=el('div',cls);
  result.append(...children.filter(Boolean));
  return result;
}
function button(text,click,cls='ds-btn') {
  const b=el('button',cls,text);
  b.type='button';
  b.onclick=click;
  return b;
}
function input(title,max,tag='input') {
  const field=el(tag,'ds-input');
  field.placeholder=title;
  field.setAttribute('aria-label',title);
  field.maxLength=max;
  return field;
}
const muted=text=>el('p','ds-muted',text);
const badge=(text,cls='')=>el('span','ds-badge '+cls,text);
const row=(...items)=>box('staff-row',...items);
const heading=text=>el('h3','ds-h2',text);
const copy=text=>el('div','staff-copy',text);
const rupees=paise=>money(paise/100);
const tag=name=>name?'@'+name:'Deleted account';

function facts(pairs) {
  const list=el('dl','staff-facts');
  for (const [key,value] of pairs) if (value) list.append(el('dt','',key),el('dd','',value));
  return list;
}
function steps(title,items,ordered) {
  const list=el(ordered?'ol':'ul');
  list.append(...items.filter(Boolean).map(text=>el('li','',text)));
  return box('staff-proof',el('strong','',title),list);
}
function field(title,control) {
  const wrap=el('label','staff-field');
  wrap.append(el('span','',title),control);
  return wrap;
}
function need(control,message,valid=value=>value) {
  const value=control.value.trim();
  if (valid(value)) return value;
  control.focus();
  throw new Error(message);
}

// These actions reach a player's Decisions and appeals, which quotes the same row ID.
const appealable=['resolve','reject','pro-reject'];
const environments={fake:'Simulator',test:'Razorpay test'};
const payoutDetail=text=>text.replace(/^([a-z_]+)(?: · (fake|test))?(?= · |$)/,(_,status,env)=>
  'Status: '+label(status)+(env?' · '+environments[env]:''));
function audit(item) {
  const reference=appealable.includes(item.action) && item.id?' · Reference '+item.id:'';
  const name=item.action==='payment-handled'?'Payment acknowledged':label(item.action.replaceAll('-',' '));
  return box('staff-event',row(badge(name),
    el('strong','',item.staff_name+(item.target_name?' → '+item.target_name:'')),muted(when(item.at)+reference)),
    item.detail && copy(item.action==='payout'?payoutDetail(item.detail):item.detail));
}

function report(item) {
  return box('ds-stack',row(badge(label(item.reason),'gold'),badge(label(item.outcome || item.status)),
    muted('#'+item.id+' · '+when(item.created))),
    heading(item.reporterName+' → '+item.targetName),item.note && copy(item.note),
    item.response && box('staff-proof',el('strong','','Response from '+item.targetName),copy(item.response)),
    item.order && box('staff-context',icon('calendar'),copy(orderSummary(item.order))));
}

function badges(a) {
  return row(a.staff && badge('Staff'),badge(a.verified?'Verified':'Unverified',a.verified?'success':''),
    a.seller && badge(a.seller==='approved'?'Seller':'Listing hidden'),
    a.pro && a.pro!=='none' && badge('Pro · '+a.pro,'gold'),
    a.suspended && badge('Suspended','staff-danger'),
    badge(a.openReports+' open report'+(a.openReports===1?'':'s')));
}

export function mountStaff(root,api) {
  if (globalThis.Capacitor?.isNativePlatform?.()) {
    root.replaceChildren();
    return;
  }
  if (!document.querySelector('link[href="staff.css"]')) {
    const link=el('link');
    link.rel='stylesheet';
    link.href='staff.css';
    document.head.append(link);
  }
  root.className='staff ds-stack';
  const bar=box('staff-tabs');
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','Staff tools');
  const alert=el('div','ds-error');
  alert.setAttribute('role','alert');
  const status=el('div','ds-muted');
  status.setAttribute('role','status');
  const panel=box('ds-stack staff-panel');
  panel.tabIndex=-1;
  const buddy=Object.assign(el('img'),{alt:'',src:'./aegi-yellow.webp'});
  const hero=box('staff-hero',box('staff-heading',row(icon('lock'),el('span','','Staff only')),
    el('h2','ds-title','Staff dashboard')),box('staff-art',buddy));
  root.replaceChildren(hero,bar,alert,status,panel);
  let busy=false, paymentMode;
  const modeNote=()=>paymentMode && box('staff-mode',icon('flag'),
    el('span','',(paymentMode==='fake'?'Simulator':'Razorpay test mode')+'. No real money moves.'));

  async function run(task) {
    if (busy || !root.isConnected) return;
    busy=true;
    const held=root.contains(document.activeElement);
    alert.textContent='';
    status.textContent='Loading…';
    root.setAttribute('aria-busy','true');
    try {
      const message=await task();
      status.textContent=message || '';
    } catch (error) {
      status.textContent='';
      alert.textContent=error.message;
      if (error.message==='Access denied.') panel.replaceChildren();
      alert.scrollIntoView({block:'nearest'});
    } finally {
      busy=false;
      root.removeAttribute('aria-busy');
      // Keep keyboard users in place when the control they used was removed or hidden.
      const at=document.activeElement;
      if (held && root.isConnected && (at===document.body || !at?.getClientRects().length)) panel.focus({preventScroll:true});
    }
  }

  // The change is already saved. If the view can't refresh, drop its controls so it isn't sent twice.
  async function settle(refresh,tab,username) {
    try { await refresh(); }
    catch (error) {
      if (error.message==='Access denied.') throw error;
      panel.replaceChildren(button('Reload',()=>open(tab,username)));
      throw new Error('Saved, but this page could not refresh. Reload to see the result.');
    }
  }

  const recusal=()=>muted('Another staff member must make this decision.');

  // Keep each reason with the decision being confirmed.
  function controls(username,items,limit=500) {
    const buttons=row(), confirm=box('staff-confirm ds-stack');
    function reset() {
      buttons.hidden=false;
      confirm.replaceChildren();
    }
    for (const [name,save,ask] of items) {
      const warning=confirmation(name,username);
      const start=button(name,()=>{
        if (busy) return;
        const prompt=ask?.() ?? warning;
        buttons.hidden=true;
        const codes=publicReasons[name];
        const noteTitle=codes?'Private staff note (required)':'Decision reason (required)';
        const reason=input(noteTitle,name==='Suspend'?200:limit,'textarea');
        let shared;
        if (codes) {
          shared=el('select','ds-input');
          shared.setAttribute('aria-label','Reason to share (required)');
          shared.required=true;
          shared.append(new Option('Choose a reason',''),...codes.map(code=>new Option(explanations[code],code)));
        }
        const commit=button('Confirm '+name.toLowerCase(),()=>run(async()=>{
          if (shared && !shared.value) {
            shared.focus();
            throw new Error('Choose a reason to share.');
          }
          const text=need(reason,shared?'Enter a private staff note.':'Enter a reason for this decision.');
          const message=await save(text,shared?{publicReason:shared.value}:{});
          reset();
          return message;
        }),'ds-btn '+(prompt?'staff-danger':'primary'));
        confirm.replaceChildren(copy(prompt || name+' @'+username+'?'));
        if (shared) {
          reason.placeholder='';
          confirm.append(el('span','','Reason to share (required)'),shared,el('span','',noteTitle));
        }
        reason.required=true;
        confirm.append(reason,row(commit,button('Cancel',()=>{
          if (busy) return;
          alert.textContent='';
          reset();
          start.focus();
        })));
        (shared || reason).focus();
      },'ds-btn'+(warning?' staff-danger':name.startsWith('Approve')?' primary':''));
      buttons.append(start);
    }
    return box('ds-stack',buttons,confirm);
  }

  function application(a) {
    const review=(decision,fields)=>async (note,shared)=>{
      await api('staff_pro_review',{username:a.username,decision,...fields,note,...shared});
      card.replaceChildren(heading('@'+a.username),badge(decision==='approve'?'Approved':'Rejected'));
    };
    const card=box('ds-card ds-stack',row(heading('@'+a.username),muted(when(a.applied))),
      copy(a.game+' · '+a.specialty),copy(a.achievement),
      box('staff-proof',row(icon('lock'),el('strong','','Private proof')),copy(a.proof)),
      // A stale card must not revoke Pro status that someone else has just approved.
      a.conflict?recusal():controls(a.username,[['Approve',review('approve')],
        ['Reject',review('reject',{expectedStatus:'pending'})]]));
    return card;
  }

  function reportCard(item) {
    const refund=el('select','ds-input');
    refund.setAttribute('aria-label','Refund if upheld');
    refund.append(new Option('Full refund','full'));
    if (item.partial) refund.append(new Option('Units not delivered','partial'));
    refund.append(new Option('No refund','none'));
    const resolve=outcome=>async (note,shared)=>{
      await api('staff_resolve',{id:item.id,outcome,note,...shared,
        refund:item.paidCoachReport && outcome==='upheld'?refund.value:undefined});
      card.replaceChildren(badge(label(outcome)+' #'+item.id,'success'));
    };
    const actions=controls(item.targetName,[['Upheld',resolve('upheld'),()=>item.paidCoachReport?
      confirmation('Upheld',item.targetName)+' Refund to the player: '+refund.selectedOptions[0].text.toLowerCase()+'.':undefined],
      ['Dismissed',resolve('dismissed'),()=>'Dismiss report #'+item.id+'?']]);
    if (item.targetName!=='Deleted account') {
      actions.append(button('Open account',()=>open(3,item.targetName)));
    }
    const card=box('ds-card ds-stack',report(item),item.paidCoachReport && muted('Refund if upheld'),
      item.paidCoachReport && refund,actions);
    return card;
  }

  function payment(item) {
    const {id,paymentId,kind}=item, amount=rupees(item.amount);
    const unconfirmed=item.transfer==='pending', paid=item.transfer==='released';
    const card=box('ds-card ds-stack');
    const intro=(title,tone,...details)=>card.append(row(badge(title,tone),muted(when(item.at))),
      heading(item.title),copy(tag(item.player)+' → '+tag(item.coach)),
      facts([...details,['Razorpay payment',item.providerPayment],
        ['Razorpay transfer',item.providerTransfer],['Aegis payment',paymentId]]));
    const send=async(decision,message,fields)=>{
      const saved=await api('staff_payment',{id,paymentId,decision,...fields});
      await settle(()=>queue(6),6);
      return saved?.queued?'Saved. Aegis will finish settlement automatically.':message;
    };
    const booking=()=>[['Booking',label(item.status || 'archived')],['Booked',when(item.created)],
      ['Start',item.slot && when(item.slot)],['Expiry',item.expires && when(item.expires)],
      ['Completed',item.completed && when(item.completed)],['Delivered',(item.done ?? 'Unknown')+' of '+item.units]];
    function history() {
      card.append(el('strong','','Report history'));
      if (!item.reports?.length) card.append(muted('No reports.'));
      for (const r of item.reports || []) card.append(copy([when(r.created),label(r.reason),label(r.status),r.note,
        r.response && 'Response: '+r.response].filter(Boolean).join(' · ')));
    }
    // Clears the alert only. Keep the wording clear that no money or record changes.
    function acknowledge() {
      const note=input('What you checked and changed in Razorpay (required)',440,'textarea');
      note.placeholder='';
      card.append(box('staff-confirm ds-stack',el('strong','','Acknowledge only'),
        muted('This clears the alert. It does not move money or change the Aegis ledger, and automatic settlement stays stopped for this payment.'),
        field('What you checked and changed in Razorpay (required)',note),
        row(button('Acknowledge',()=>run(()=>send('handled','Acknowledged. The Aegis ledger did not change.',
          {note:need(note,'Enter what you checked in Razorpay.')}))))));
    }
    if (kind==='review') {
      const coach=el('input');
      coach.type='checkbox';
      const option=el('label','ds-row staff-check');
      option.append(coach,'Pay the coach if denied');
      intro('Refund review','gold',['Refund',amount],['Reason',label(item.reason)],...booking());
      card.append(muted('This player already had 3 cancellation refunds in 30 days. Check the booking before deciding.'));
      history();
      if (item.reason==='player_cancel_late') card.append(option);
      card.append(controls('',[
        ['Approve refund',note=>send('approve','Refund approved. If Razorpay rejects it, it returns here.',{note}),
          ()=>'Refund '+amount+' to the player?'],
        ['Deny refund',note=>send('deny','Refund denied.',{note,payCoach:coach.checked}),
          ()=>'Deny this '+amount+' refund?'+(coach.checked?' The coach will be paid.':'')],
      ],420));
    } else if (kind==='dispute') {
      const chat=box('ds-stack');
      const late=item.respondBy && item.respondBy*1000<Date.now();
      intro(item.disputeStatus==='under_review'?'Bank dispute · Under review':'Bank dispute · Reply needed','gold',
        ['Disputed',amount],['Bank reason',label(item.reason) || 'Not given'],['Razorpay dispute',item.dispute],
        ['Reply by',item.respondBy?when(item.respondBy):'Check in Razorpay'],...booking());
      if (late) card.append(badge('Reply date has passed','staff-danger'));
      card.append(steps('Evidence to send in Razorpay',[
        'Receipt with the amount, date and booking.',
        'Delivery record: '+(item.done ?? 'unknown')+' of '+item.units+' delivered'+(item.completed?', completed '+when(item.completed):'')+'.',
        item.reports?.length?'Report history and the other side’s response.':'',
        item.requestId?'Booking chat that shows the session was arranged or held.':'The booking and its chat are no longer stored.',
      ]),muted((paid?'The coach was already paid. ':'The coach’s payout stays frozen. ')+
        'Reply in Razorpay. This closes only when Razorpay reports the outcome.'));
      history();
      if (item.requestId) card.append(row(button('View booking chat',()=>run(async()=>{
        const {messages}=await api('staff_dispute_chat',{paymentId});
        chat.className='staff-proof ds-stack';
        chat.replaceChildren(muted(messages.length?'Latest '+messages.length+' messages':'No messages.'),
          ...messages.map(m=>copy(when(m.at)+' · '+m.author+' · '+m.text)));
        return 'Chat opened. This is recorded in the log.';
      }))),chat);
    } else if (unconfirmed) {
      const share=rupees(item.transferAmount);
      intro('Unconfirmed transfer','staff-danger',['Paid',amount],['Coach share',share]);
      card.append(copy('Aegis does not know whether Razorpay made this transfer. Sending it again could pay the coach twice, so retry is off.'),
        steps('Check in Razorpay',[
          'Open the Razorpay payment above and look for a transfer of exactly '+share+'.',
          'If it is there, confirm it is on hold and goes to this coach’s linked account. Run Reconciliation for its date, then record its ID here.',
          'If it is not there, create one transfer on hold for the exact amount in Razorpay. Aegis matches it when Razorpay confirms it.',
        ],true),row(button('Open reconciliation',()=>open(7))));
      if (item.needsRecovery) {
        const transfer=input('Razorpay transfer ID (required)',100);
        transfer.placeholder='trf_…';
        transfer.autocomplete='off';
        const note=input('What you confirmed in Razorpay (required)',340,'textarea');
        note.placeholder='';
        card.append(box('staff-confirm ds-stack',el('strong','','Correct the ledger'),
          muted('This records the transfer as held in Aegis. It works only when reconciliation found this ID for the exact amount.'),
          field('Razorpay transfer ID (required)',transfer),field('What you confirmed in Razorpay (required)',note),
          row(button('Record held transfer',()=>run(()=>send('record','Ledger corrected. The transfer is recorded as held.',{
            providerTransfer:need(transfer,'Enter the ID that starts with trf_.',value=>/^trf_[\w-]+$/.test(value)),
            note:need(note,'Enter what you confirmed in Razorpay.')})),'ds-btn primary'))));
      } else card.append(muted('Aegis is still checking this transfer. Come back later.'));
    } else if (item.captureReview) {
      intro('Payment without a booking','staff-danger',['Paid',amount],['Booking',item.status && label(item.status)]);
      card.append(copy('Razorpay took this payment, but Aegis has no valid booking for it.'),
        steps('Before you acknowledge',['Open the Razorpay payment above and confirm it was captured.',
          'Refund the player in Razorpay if the money was taken.','Note the Razorpay refund ID below.']));
      acknowledge();
    } else if (item.needsRecovery) {
      intro('Manual check needed','staff-danger',['Paid',amount],['Coach share',item.transferAmount!=null && rupees(item.transferAmount)],
        ['Returned by coach',item.transferReversed && rupees(item.transferReversed)],['Payout',label(item.transfer)]);
      card.append(copy(item.reversing?'Razorpay did not confirm that the coach’s share was taken back.':
        paid?'The coach was already paid, so Aegis could not take the money back automatically.':
        'Razorpay reported a problem with this payment’s transfer.'));
      if (item.reversing) card.append(muted('Checking again only asks Razorpay what happened. It does not send the reversal twice.'),
        row(button('Check with Razorpay',()=>run(()=>send('recheck','Checked. If Razorpay still can’t confirm it, it returns here.')),'ds-btn primary')));
      card.append(steps('Before you acknowledge',['Compare the payment, transfer and refund in Razorpay with the amounts above.',
        'Make any correction in Razorpay.','Note the Razorpay IDs below.']));
      acknowledge();
    } else {
      const step={reverse:'Reversal',refund:'Refund',release:'Payout release'}[item.failure] || 'Payment step';
      intro(step+' failed','staff-danger',['Paid',amount],['Payout',label(item.transfer)]);
      card.append(muted('Aegis retries this automatically. You can also retry now. It uses the same request, so it can’t refund or pay twice.'),
        row(button('Retry '+step.toLowerCase(),()=>run(()=>send('retry','Retry sent. If it fails again, it returns here.')),'ds-btn primary')));
    }
    if (!item.captureReview) card.append(row(button('View receipt',()=>viewReceipt(card,api,paymentId))));
    return card;
  }

  function payout(item) {
    const requested=item.kyc==='created';
    const top=row(el('strong','','@'+item.username),
      badge(requested?'Requested':label(item.kyc),item.kyc==='active'?'success':requested?'gold':''));
    if (item.conflict) return box('ds-card ds-stack staff-payout',top,muted(when(item.updated)),recusal());
    const account=el('input','ds-input');
    account.value=item.providerAccount || '';
    account.placeholder='acc_…';
    account.maxLength=18;
    account.autocomplete='off';
    account.setAttribute('aria-label','Razorpay linked account ID');
    const state=el('select','ds-input');
    state.setAttribute('aria-label','Payout status');
    for (const [kyc,text] of [requested && ['','Choose a status'],['pending','Pending · details missing'],
      ['active','Active · can take paid bookings'],['rejected','Rejected'],['suspended','Suspended']].filter(Boolean)) {
      const option=el('option','',text);
      option.value=kyc;
      option.selected=item.kyc===kyc || !kyc;
      state.append(option);
    }
    const note=input('What you checked in Razorpay (required)',400,'textarea');
    note.placeholder='';
    const save=button('Save payout status',()=>run(async()=>{
      const kyc=need(state,'Choose a payout status.');
      const providerAccount=need(account,'Enter the 18-character Razorpay account ID that starts with acc_.',
        value=>(!value && kyc!=='active') || /^acc_[A-Za-z0-9]{14}$/.test(value));
      await api('staff_payout',{id:item.id,providerAccount,kyc,updated:item.updated,
        note:need(note,'Enter what you checked in Razorpay.')});
      await settle(()=>queue(5),5);
      return 'Payouts updated for @'+item.username+'.';
    }),'ds-btn primary');
    return box('ds-card ds-stack staff-payout',top,muted('Updated '+when(item.updated)),
      steps('Before you choose Active',['The linked account in Razorpay belongs to this coach.',
        'Razorpay shows the account as activated.','The account ID below matches it exactly.']),
      field('Razorpay account ID',account),field('Status',state),
      field('What you checked in Razorpay (required)',note),row(save));
  }

  async function records() {
    const days=box('staff-days');
    const details=box('ds-stack staff-detail');
    const month=input('Export month (India time)',7);
    month.type='month';
    const date=input('Reconciliation date (India time)',10);
    date.type='date';
    const check=button('Check date',()=>run(async()=>{
      const chosen=date.value;
      await api('staff_reconcile',{day:chosen});
      await refresh();
      await show(chosen);
    }));
    date.oninput=()=>{check.textContent='Check '+(date.value || 'date');};
    const download=button('Download CSV',()=>run(async()=>{
      const period=month.value;
      const chunks=[];
      let after;
      do {
        const page=await api('staff_export',{month:period,after});
        if (!panel.isConnected) return;
        chunks.push(page.csv);
        after=page.next;
        status.textContent='Preparing CSV · page '+chunks.length;
      } while (after);
      const link=el('a');
      link.href=URL.createObjectURL(new Blob(chunks,{type:'text/csv;charset=utf-8'}));
      link.download='aegis-'+period+'.csv';
      panel.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      return 'CSV ready for '+period+'.';
    }),'ds-btn primary');
    const describe=r=>r.counts?.limited?'Failed · 5,000 item limit':
      r.counts?.interrupted?'Checking or interrupted':
      r.status==='mismatch'?r.counts.mismatches+(r.counts.mismatches===1?' mismatch':' mismatches'):
      r.status==='ok'?'OK':label(r.status || 'not_checked');
    async function show(day,after) {
      const result=await api('staff_recon',{day,after});
      if (!after) {
        details.replaceChildren(heading(day+' · '+describe(result)));
        if (result.counts.theirs!=null) details.append(muted('Aegis '+result.counts.ours+' · Provider '+result.counts.theirs));
        if (result.status==='failed') details.append(muted('This check did not finish, so it proves nothing. Look at the Razorpay report before checking again.'));
        if (result.status==='ok') details.append(muted('Every record matched on this date.'));
      } else details.lastElementChild.remove();
      const value=n=>n==null?'Missing':rupees(n);
      const next=item=>item.note==='Missing in Aegis'?(item.kind==='transfer'?
        'If this belongs to an unconfirmed transfer, copy its ID and record it in Payments.':
        'Find this ID in Razorpay and confirm which booking it belongs to.'):
        item.note==='Missing at provider'?'Razorpay did not list this on this date. Check the next day before acting.':
        'Compare the amounts in Razorpay before acting.';
      for (const item of result.items) {
        const card=box('ds-card ds-stack',row(badge(label(item.kind),'gold'),el('strong','',item.note)),
          facts([['Aegis',value(item.ours)],['Razorpay',value(item.theirs)],
            ['Razorpay ID',item.provider_id],['Aegis payment',item.payment_id]]),muted(next(item)));
        if (item.payment_id) card.append(button('View receipt',()=>viewReceipt(card,api,item.payment_id)));
        details.append(card);
      }
      if (result.next) details.append(button('Load more',()=>run(()=>show(day,result.next))));
      if (!after) details.scrollIntoView({block:'nearest'});
    }
    async function refresh() {
      const result=await api('staff_recon');
      date.max=result.days[0].day;
      if (!month.value) month.value=date.max.slice(0,7);
      if (!date.value) date.value=result.days[1].day;
      date.oninput();
      days.replaceChildren();
      for (const r of result.days) {
        const choose=button(r.day,()=>run(async()=>{
          date.value=r.day;
          date.oninput();
          if (r.status) await show(r.day);
          else { details.replaceChildren(); check.focus(); }
        }),'ds-btn ghost');
        days.append(row(choose,badge(describe(r),r.status==='ok'?'success':r.status?'gold':'')));
      }
    }
    await refresh();
    return box('ds-stack staff-records',
      box('ds-card ds-stack',heading('Reconciliation'),
        muted('Checks provider IDs and amounts for one day. Unmatched entries are checked up to five days either side. Yesterday is checked daily after 06:00 IST.'),
        row(date,check),days,details),
      box('ds-card ds-stack',heading('Monthly payments'),muted('Choose a month in India time.'),row(month,download)));
  }

  async function queue(tab) {
    const [op,field,render,empty]={
      1:['staff_pros','pros',application,'No pending applications.'],
      2:['staff_reports','reports',reportCard,'No open reports.'],
      5:['staff_payouts','payouts',payout,'No payout requests.'],
      6:['staff_payments','items',payment,'No payment issues.'],
      4:['staff_log','actions',audit,'No actions recorded.'],
    }[tab];
    const list=box(tab===4?'ds-card staff-log':'staff-grid');
    const more=button('Load more',()=>run(()=>load(next)));
    let next;
    async function load(cursor) {
      const data=await api(op,{[tab===1 || tab===5 || tab===6?'after':'before']:cursor});
      // An older server may still return reports that involve this reviewer.
      const rows=tab===2?data[field].filter(item=>!item.conflict):data[field];
      list.append(...rows.map(render));
      if (!list.childElementCount && !data.next) list.append(muted(empty));
      next=data.next;
      more.hidden=!next;
    }
    await load();
    panel.replaceChildren(list,more);
    // Shown to every reviewer, so it never hints that a hidden report exists.
    if (tab===2) panel.prepend(muted('Reports involving you never appear here. Another staff member must review them.'));
    if (tab===5 || tab===6) panel.prepend(...[modeNote(),
      muted(tab===5?'Payout accounts for this payment mode only. Your own account needs another staff member.':
        'Oldest first. Payments involving you never appear here. Another staff member must review them.')].filter(Boolean));
  }

  async function accounts(initial) {
    const query=input('Username starts with…',20);
    query.type='search';
    query.minLength=2;
    query.required=true;
    const form=el('form','staff-search');
    const submit=button('Search',null,'ds-btn primary');
    submit.type='submit';
    submit.prepend(icon('search'));
    form.append(query,submit);
    const results=box('ds-stack'), detail=box('ds-stack staff-detail');
    panel.replaceChildren(box('staff-accounts',box('ds-stack',form,results),detail));
    const hits=new Map();
    function summary(a) {
      const hit=button('',()=>run(()=>show(a.username)),'ds-card ds-stack staff-result');
      hit.append(el('strong','','@'+a.username),muted('Joined '+when(a.created)),badges(a));
      hits.set(a.username,hit);
      return hit;
    }
    async function search() {
      const data=await api('staff_accounts',{query:query.value.trim()});
      hits.clear();
      detail.replaceChildren();
      results.replaceChildren(...data.accounts.map(summary));
      if (!hits.size) results.append(muted('No matching accounts.'));
      if (hits.size===20) results.append(muted('Showing the first 20. Type more to narrow the results.'));
    }
    form.onsubmit=event=>{event.preventDefault();run(search);};
    async function show(username) {
      const a=await api('staff_account',{username});
      const hit=hits.get(username);
      if (hit) {
        const focused=hit===document.activeElement, fresh=summary(a);
        hit.replaceWith(fresh);
        if (focused) fresh.focus({preventScroll:true});
      }
      for (const [name,node] of hits) node.setAttribute('aria-pressed',String(name===username));
      const change=(op,fields)=>async (reason,shared)=>{
        await api('staff_'+op,{username,...fields,...(op==='suspend'?{reason}:{note:reason}),...shared});
        await settle(()=>show(username),3,username);
      };
      const actions=[[a.verified?'Unverify':'Verify',change('verify',{verified:!a.verified})]];
      if (a.seller) {
        const hidden=a.seller==='approved';
        actions.push([hidden?'Hide listing':'Restore listing',change('listing',{hidden})]);
      }
      if (a.pro==='approved') actions.push(['Revoke pro',change('pro_review',{decision:'reject',expectedStatus:'approved'})]);
      if (!a.staff) actions.push(a.suspended?['Unsuspend',change('unsuspend')]:['Suspend',change('suspend')]);
      detail.replaceChildren(
        box('ds-card ds-stack',heading('@'+a.username),muted('Joined '+when(a.created)),badges(a),
          row(badge('Upheld no-shows: '+a.upheldNoShows),badge('Upheld reports: '+a.upheldReports)),
          a.suspended && copy(when(a.suspendedAt)+' · '+a.reason),a.conflict?recusal():controls(username,actions)),
        box('ds-card ds-stack',heading('Recent reports'),...a.reports.map(report),!a.reports.length && muted('No reports.')),
        box('ds-card ds-stack',heading('Account history'),...a.history.map(audit),!a.history.length && muted('No actions recorded.')));
      detail.scrollIntoView({block:'start'});
    }
    if (initial) {
      query.value=initial;
      await show(initial);
    } else query.focus({preventScroll:true});
  }

  function open(tab,username) {
    return run(async()=>{
      panel.replaceChildren();
      Array.from(bar.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===tab)));
      bar.children[tab].scrollIntoView({block:'nearest',inline:'nearest'});
      if (tab===3) return accounts(username);
      if (tab===7) {
        const view=await records();
        panel.replaceChildren(...[modeNote(),view].filter(Boolean));
        return;
      }
      if (tab!==0) return queue(tab);
      let totals;
      try { totals=await api('staff_overview'); }
      catch (error) {
        if (error.message!=='Access denied.') panel.append(button('Retry overview',()=>open(0)));
        throw error;
      }
      paymentMode=totals.paymentMode;
      if (totals.payments && bar.children.length===tabs.length) {
        bar.className='staff-tabs staff-tabs-wide';
        addTab('Payouts',5);
        addTab('Payments',6);
        addTab('Reconciliation',7,'Reconcile');
      }
      const grid=box('staff-grid staff-metrics');
      for (const [key,title,symbol,to] of metrics) {
        const card=button('',()=>open(to),'ds-card staff-metric');
        card.append(row(icon(symbol),el('strong','',totals[key])),el('span','',title));
        grid.append(card);
      }
      const guide=box('staff-guide',icon('flag'),box('ds-stack',heading('Independent review'),
        muted('Leave cases involving you to another staff member. Keep evidence and audit notes private.')),
        button('View reports',()=>open(2),'ds-btn primary'));
      panel.append(grid,guide);
      if (totals.coachReview?.length) panel.append(box('ds-card ds-stack',heading('Coaches to review'),
        muted('At least 3 cancellations or upheld no-shows in 90 days.'),
        ...totals.coachReview.map(tag=>button('@'+tag,()=>open(3,tag)))));
    });
  }
  function addTab(name,i,short) {
    const tab=button(name,()=>open(i),'ds-chip');
    if (short) {
      tab.setAttribute('aria-label',name);
      tab.replaceChildren(el('span','staff-long',name),el('span','staff-short',short));
    }
    bar.append(tab);
  }
  tabs.forEach((name,i)=>addTab(name,i,name==='Pro applications' && 'Pros'));
  open(0);
}
