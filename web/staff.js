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
const when=at=>new Date(at*1000).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});

export function orderSummary(order) {
  if (!order) return '';
  return [order.title,kinds[order.kind] || label(order.kind),label(order.status),
    order.slot && when(order.slot),money(order.price)].filter(Boolean).join(' · ');
}

export function confirmation(action,username) {
  switch (action) {
    case 'Upheld': return 'Uphold this report against @'+username+'? Upheld no-shows appear publicly for 180 days.';
    case 'Revoke pro':
    case 'Reject': return 'Reject @'+username+' for pro play? Any active match packs will pause.';
    case 'Hide listing': return 'Hide @'+username+' from the coach directory?';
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

function audit(item) {
  return box('staff-event',row(badge(label(item.action.replaceAll('-',' '))),
    el('strong','',item.staff_name+(item.target_name?' → '+item.target_name:'')),muted(when(item.at))),
    item.detail && copy(/^[a-z_]+$/.test(item.detail)?'Status: '+label(item.detail.replaceAll('_',' ')):item.detail));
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
  const panel=box('ds-stack');
  root.replaceChildren(row(icon('lock'),el('h2','ds-title','Staff')),bar,alert,status,panel);
  let busy=false;

  async function run(task) {
    if (busy || !root.isConnected) return;
    busy=true;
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
    }
  }

  // The second click belongs to this specific account and operation.
  function controls(username,items) {
    const buttons=row(), confirm=box('staff-confirm ds-stack');
    function reset() {
      buttons.hidden=false;
      confirm.replaceChildren();
    }
    for (const [name,save,ask] of items) {
      const start=button(name,()=>{
        if (busy) return;
        const prompt=ask?.() ?? confirmation(name,username);
        if (!prompt) return run(save);
        buttons.hidden=true;
        const reason=name==='Suspend'?input('Required reason',200,'textarea'):null;
        const commit=button('Confirm '+name.toLowerCase(),()=>run(async()=>{
          if (reason && !reason.value.trim()) {
            reason.focus();
            throw new Error('Enter a suspension reason.');
          }
          const message=await save(reason?.value.trim());
          reset();
          return message;
        }),'ds-btn staff-danger');
        confirm.replaceChildren(copy(prompt));
        if (reason) confirm.append(reason);
        confirm.append(row(commit,button('Cancel',()=>{reset();start.focus();})));
        (reason || commit).focus();
      },'ds-btn'+(prompt?' staff-danger':name==='Approve'?' primary':''));
      buttons.append(start);
    }
    return box('ds-stack',buttons,confirm);
  }

  function application(a) {
    const note=input('Review note (optional)',500,'textarea');
    const review=decision=>async()=>{
      await api('staff_pro_review',{username:a.username,decision,note:note.value});
      card.replaceChildren(heading('@'+a.username),badge(decision==='approve'?'Approved':'Rejected'));
    };
    const card=box('ds-card ds-stack',row(heading('@'+a.username),muted(when(a.applied))),
      copy(a.game+' · '+a.specialty),copy(a.achievement),
      box('staff-proof',row(icon('lock'),el('strong','','Private proof')),copy(a.proof)),note,
      controls(a.username,[['Approve',review('approve')],['Reject',review('reject')]]));
    return card;
  }

  function reportCard(item) {
    const note=input('Resolution note (optional)',500);
    const refund=el('select','ds-input');
    refund.setAttribute('aria-label','Refund if upheld');
    refund.append(new Option('Full refund','full'));
    if (item.partial) refund.append(new Option('Units not delivered','partial'));
    refund.append(new Option('No refund','none'));
    const resolve=outcome=>async()=>{
      await api('staff_resolve',{id:item.id,outcome,note:note.value,
        refund:item.paidCoachReport && outcome==='upheld'?refund.value:undefined});
      card.replaceChildren(badge(label(outcome)+' #'+item.id,'success'));
    };
    const actions=controls(item.targetName,[['Upheld',resolve('upheld'),()=>item.paidCoachReport?
      confirmation('Upheld',item.targetName)+' Refund to the player: '+refund.selectedOptions[0].text.toLowerCase()+'.':undefined],['Dismissed',resolve('dismissed')]]);
    if (item.targetName!=='Deleted account') {
      actions.append(button('Open account',()=>open(3,item.targetName)));
    }
    const card=box('ds-card ds-stack',report(item),item.paidCoachReport && muted('Refund if upheld'),
      item.paidCoachReport && refund,note,actions);
    return card;
  }

  function payment(item) {
    const {id,paymentId,kind}=item;
    const card=box('ds-card ds-stack',heading(item.title),copy('@'+(item.player || 'Deleted account')+
      ' → @'+(item.coach || 'Deleted account')),copy(money(item.amount/100)+' · '+paymentId));
    if (!item.captureReview) card.append(button('View receipt',()=>viewReceipt(card,api,paymentId)));
    const act=(text,decision,fields=()=>({}))=>button(text,()=>run(async()=>{
      await api('staff_payment',{id,paymentId,decision,...fields()});
      await queue(6);
      return 'Payment action saved.';
    }));
    if (kind==='review') {
      const coach=el('input');
      coach.type='checkbox';
      const option=el('label','ds-row');
      option.append(coach,'Pay the coach if denied');
      card.append(badge('Refund waiting for review','gold'),copy(label(item.reason)),muted(when(item.at)));
      if (item.reason==='player_cancel_late') card.append(option);
      const decide=(decision,fields=()=>({}))=>async()=>{
        await api('staff_payment',{id,paymentId,decision,...fields()});
        await queue(6);
        return 'Payment action saved.';
      };
      card.append(controls('',[
        ['Approve',decide('approve'),()=>'Refund '+money(item.amount/100)+' to the player?'],
        ['Deny',decide('deny',()=>({payCoach:coach.checked})),()=>'Deny this '+money(item.amount/100)+' refund?'+(coach.checked?' The coach will be paid.':'')],
      ]));
    } else if (kind==='dispute') {
      const chat=box('staff-proof ds-stack');
      card.append(badge('Open dispute','gold'),copy(item.dispute+' · '+item.reason),
        copy(item.respondBy?'Respond in Razorpay by '+when(item.respondBy):'Check the response deadline in Razorpay.'),
        muted([item.status,'Booked '+when(item.created),item.slot && 'Start '+when(item.slot),
          item.expires && 'Expiry '+when(item.expires),item.completed && 'Completed '+when(item.completed),
          (item.done ?? 'Unknown')+' of '+item.units+' delivered'].filter(Boolean).join(' · ')),
        heading('Report history'));
      if (!item.reports.length) card.append(muted('No reports.'));
      for (const r of item.reports) card.append(copy([when(r.created),label(r.reason),r.status,r.note,r.response].filter(Boolean).join(' · ')));
      if (item.requestId) card.append(button('View booking chat',()=>run(async()=>{
        const {messages}=await api('staff_dispute_chat',{paymentId});
        chat.replaceChildren(muted(messages.length?'Latest '+messages.length+' messages':'No messages.'),
          ...messages.map(m=>copy(when(m.at)+' · '+m.author+' · '+m.text)));
      })),chat);
    } else if (item.needsRecovery || item.captureReview) {
      const note=input('Required reconciliation note',440,'textarea');
      card.append(badge(item.captureReview?'Capture review':'Needs recovery','gold'),
        muted('Reconcile in Razorpay before marking this handled.'),note,
        act('Mark handled','handled',()=>({note:note.value.trim()})));
    } else {
      const step={reverse:'Reversal',refund:'Refund',release:'Release'}[item.failure];
      card.append(badge(step+' failed','staff-danger'),act('Retry','retry'));
    }
    return card;
  }

  function payout(item) {
    const account=el('input','ds-input');
    account.value=item.providerAccount || '';
    account.placeholder='acc_…';
    account.maxLength=18;
    account.autocomplete='off';
    account.setAttribute('aria-label','Razorpay linked account ID');
    const state=el('select','ds-input');
    state.setAttribute('aria-label','Payout status');
    for (const kyc of ['pending','active','rejected','suspended']) {
      const option=el('option','',label(kyc));
      option.value=kyc;
      option.selected=item.kyc===kyc;
      state.append(option);
    }
    const save=button('Save payouts',()=>run(async()=>{
      await api('staff_payout',{id:item.id,providerAccount:account.value.trim(),kyc:state.value});
      await queue(5);
      return 'Payouts updated for @'+item.username+'.';
    }),'ds-btn primary');
    return box('ds-card ds-stack staff-payout',row(el('strong','','@'+item.username),badge(label(item.kyc))),
      muted(when(item.updated)),el('span','','Razorpay account ID'),account,el('span','','Status'),state,save);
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
        if (result.status==='failed') details.append(muted('Check the provider report manually before retrying.'));
      } else details.lastElementChild.remove();
      const value=n=>n==null?'Missing':money(n/100);
      for (const item of result.items) {
        const card=box('ds-card ds-stack',row(badge(label(item.kind)),copy(item.note)),
          copy('Aegis '+value(item.ours)+' · Provider '+value(item.theirs)),
          item.provider_id && muted(item.provider_id),item.payment_id && muted(item.payment_id));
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
      box('ds-card ds-stack',heading('Monthly payments'),muted('Choose a month in India time.'),row(month,download)),
      box('ds-card ds-stack',heading('Reconciliation'),muted('Select a day to see differences. Yesterday is checked daily after 06:00 IST.'),
        row(date,check),days,details));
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
      list.append(...data[field].map(render));
      if (!list.childElementCount) list.append(muted(empty));
      next=data.next;
      more.hidden=!next;
    }
    await load();
    panel.replaceChildren(list,more);
    if (tab===6) panel.append(await records());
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
      if (hit) hit.replaceWith(summary(a));
      for (const [name,node] of hits) node.setAttribute('aria-pressed',String(name===username));
      const change=(op,fields)=>async reason=>{
        await api('staff_'+op,{username,...fields,reason});
        await show(username);
      };
      const actions=[[a.verified?'Unverify':'Verify',change('verify',{verified:!a.verified})]];
      if (a.seller) {
        const hidden=a.seller==='approved';
        actions.push([hidden?'Hide listing':'Restore listing',change('listing',{hidden})]);
      }
      if (a.pro==='approved') actions.push(['Revoke pro',change('pro_review',{decision:'reject'})]);
      if (!a.staff) actions.push(a.suspended?['Unsuspend',change('unsuspend')]:['Suspend',change('suspend')]);
      detail.replaceChildren(
        box('ds-card ds-stack',heading('@'+a.username),muted('Joined '+when(a.created)),badges(a),
          row(badge('Upheld no-shows: '+a.upheldNoShows),badge('Upheld reports: '+a.upheldReports)),
          a.suspended && copy(when(a.suspendedAt)+' · '+a.reason),controls(username,actions)),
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
      if (tab!==0) return queue(tab);
      const totals=await api('staff_overview');
      if (totals.payments && bar.children.length===tabs.length) {
        bar.append(button('Payouts',()=>open(5),'ds-chip'));
        bar.append(button('Payments',()=>open(6),'ds-chip'));
      }
      const grid=box('staff-grid staff-metrics');
      for (const [key,title,symbol,to] of metrics) {
        const card=button('',()=>open(to),'ds-card staff-metric');
        card.append(row(icon(symbol),el('strong','',totals[key])),el('span','',title));
        grid.append(card);
      }
      panel.append(grid);
      if (totals.coachReview?.length) panel.append(box('ds-card ds-stack',heading('Coaches to review'),
        muted('At least 3 cancellations or upheld no-shows in 90 days.'),
        ...totals.coachReview.map(tag=>button('@'+tag,()=>open(3,tag)))));
    });
  }
  tabs.forEach((name,i)=>bar.append(button(name,()=>open(i),'ds-chip')));
  open(0);
}
