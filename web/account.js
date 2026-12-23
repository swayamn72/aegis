import {marketplaceNav} from './explore.js';
import {coachTitle,icon,indiaDate,money} from './offers.js';
import {viewReceipt} from './receipt.js';
import {alertsOn,canAlert,turnOff,turnOn} from './push.js';

function el(tag,cls,...children) {
  const element=document.createElement(tag);
  if (cls) element.className=cls;
  element.append(...children);
  return element;
}

function row(key,label,graphic,hint,action) {
  const subtitle=el('span','ac-hint',hint);
  subtitle.id='ac-hint-'+key;
  const control=el('button','ac-row',icon(graphic),
    el('span','ac-copy',el('strong','',label),subtitle),icon('chevron-right'));
  control.type='button';
  control.setAttribute('aria-label',label);
  control.setAttribute('aria-describedby',subtitle.id);
  control.onclick=action;
  return {control,subtitle};
}

// Never prompt for OS permission on page load. Keep the switch tied to this
// device's actual registration, including when a provider call fails.
function alertRow(api,username) {
  const {control,subtitle}=row('alerts','Alerts','bell','Checking this device…');
  control.lastChild.replaceWith(el('span','ac-track'));
  control.setAttribute('role','switch');
  control.setAttribute('aria-checked','false');
  subtitle.setAttribute('aria-live','polite');
  // Disabling the switch drops its focus. Restore it unless focus has moved on.
  function hold() {
    const focused=document.activeElement===control;
    control.disabled=true;
    return ()=>{
      control.disabled=false;
      if (focused && [control,document.body,null].includes(document.activeElement)) control.focus();
    };
  }
  async function setup() {
    const release=hold();
    subtitle.textContent='Checking this device…';
    try {
      const options=await api('push_options');
      if (!await canAlert(options)) {
        subtitle.textContent='Unavailable on this device';
        return;
      }
      const refresh=async()=>{
        const on=await alertsOn(username);
        control.setAttribute('aria-checked',String(on));
        if (!subtitle.textContent) subtitle.textContent=on?'On for this device':'Off for this device';
      };
      subtitle.textContent='';
      await refresh();
      control.onclick=async()=>{
        const release=hold();
        subtitle.textContent='';
        try {
          if (control.getAttribute('aria-checked')==='true') await turnOff(api);
          else await turnOn(api,options,username);
          await refresh();
        } catch (error) {
          subtitle.textContent=error.message;
          await refresh().catch(()=>{control.onclick=setup;subtitle.textContent='Check failed. Tap to retry.';});
        } finally {release();}
      };
    } catch {
      subtitle.textContent='Check failed. Tap to retry.';
      control.onclick=setup;
    }
    release();
  }
  setup();
  return control;
}

const DECISIONS=new Map([
  ['pro_rejected','Pro status declined or removed'],
  ['listing_hidden','Coach profile hidden'],
  ['report_upheld:reporter','Your report was upheld'],
  ['report_dismissed:reporter','Your report was dismissed'],
  ['report_upheld:subject','A booking problem reported about you was upheld'],
  ['report_dismissed:subject','A booking problem reported about you was dismissed'],
]);
const NO_DETAIL='We can’t share further details about this decision.';
const DECISION_REASONS=new Map([
  ['proof','We couldn’t confirm the proof provided.'],
  ['profile','Some profile details need to be corrected.'],
  ['conduct','The conduct broke our community rules.'],
  ['booking','The booking terms weren’t met.'],
  ['insufficient','There wasn’t enough evidence to uphold the report.'],
]);

// Show fixed text only. An unknown code must never reach the page.
function decisionItem({id,at,kind,reason,role}) {
  const title=DECISIONS.get(kind) ?? DECISIONS.get(kind+':'+role) ?? 'Staff decision';
  const appeal=el('a','','Ask for a review',icon('chevron-right'));
  appeal.href='./grievance.html';
  appeal.target='_blank';
  appeal.rel='noopener';
  appeal.setAttribute('aria-label','Ask for a review of decision '+Number(id));
  const item=el('li','',el('strong','',title),
    el('p','',DECISION_REASONS.get(reason) ?? NO_DETAIL),
    el('small','',new Date(at*1000).toLocaleDateString(undefined,{dateStyle:'medium'})+' · Reference '+Number(id)),
    appeal);
  item.tabIndex=-1;
  return item;
}

function decisionHistory(api,username) {
  const list=el('ol','ac-decisions');
  const status=el('p');
  status.setAttribute('role','status');
  const alert=el('p');
  alert.setAttribute('role','alert');
  const more=el('button','text-link');
  more.type='button';
  const panel=el('div','ac-support',
    el('p','','Past decisions, which may not show your current status. To appeal, ask for an independent review and quote the reference.'),
    list,status,alert,more);
  panel.id='ac-decisions';
  panel.hidden=true;
  const toggle=el('button','ac-support-toggle','Decisions and appeals',icon('chevron-right'));
  toggle.type='button';
  toggle.setAttribute('aria-expanded','false');
  toggle.setAttribute('aria-controls',panel.id);
  let version=0, busy=false, before=null;

  async function load() {
    if (busy) return;
    const current=version;
    busy=true;
    status.textContent='Loading decisions…';
    alert.textContent='';
    try {
      const {decisions,next}=await api('support_decisions',before?{username,before}:{username});
      if (current!==version) return;
      const items=decisions.map(decisionItem);
      const moveFocus=document.activeElement===more;
      list.append(...items);
      before=next;
      more.hidden=!next;
      more.textContent='Show more';
      status.textContent=list.childElementCount?'':'No decisions yet.';
      if (moveFocus) (items[0] ?? toggle).focus();
    } catch (error) {
      if (current!==version) return;
      status.textContent='';
      alert.textContent=error.message;
      more.textContent='Try again';
      more.hidden=false;
    }
    busy=false;
  }
  // Closing drops the history and makes any response still on its way stale.
  function close() {
    version++;
    busy=false;
    before=null;
    list.replaceChildren();
    status.textContent=alert.textContent='';
    more.hidden=true;
    panel.hidden=true;
    toggle.setAttribute('aria-expanded','false');
  }
  close();
  more.onclick=load;
  toggle.onclick=()=>{
    if (!panel.hidden) return close();
    panel.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    load();
  };
  return {nodes:[toggle,panel],close};
}

function policies() {
  const box=el('div','ac-policies');
  for (const [slug,label] of [['terms','Terms'],['rules','Community rules'],['privacy','Privacy notice'],
    ['refunds','Refunds & disputes'],['grievance','Grievances']]) {
    const link=el('a','',label,icon('chevron-right'));
    link.href='./'+slug+'.html';
    link.target='_blank';
    link.rel='noopener';
    box.append(link);
  }
  return box;
}

function paymentHistory(api,mode) {
  const list=el('ol','ac-transactions');
  const notice=el('p');
  notice.setAttribute('role','status');
  const more=el('button','text-link');
  more.type='button';
  const panel=el('section','ac-history',el('p','ac-private',icon('lock'),
    (mode==='fake'?'Simulated payments':'Razorpay test mode')+' · No real money moves.'),list,notice,more);
  const states={authorised:'Reserved',captured:'Paid',failed:'Failed',voided:'Voided',
    partly_refunded:'Partly refunded',refunded:'Refunded',disputed:'Disputed',review:'Payment under review'};
  let cursor,version=0;
  function item(r) {
    const coach=r.coach==='deleted user'?r.coach:'@'+r.coach;
    const card=el('li','',el('div','ac-amount',el('strong','',r.title),el('strong','',money(r.total/100))),
      el('p','',coach+' · '+indiaDate(r.at)),el('span','ac-state',states[r.status] || 'Checking status'));
    card.tabIndex=-1;
    if (r.refunded) card.append(el('p','','Returned '+money(r.refunded/100)));
    if (r.pending) card.append(el('p','','Refund in progress · '+money(r.pending/100)));
    if (r.refundReview) card.append(el('p','','Refund under review'));
    if (r.status==='review') card.append(el('p','','Contact support before trying to pay again.'));
    if (r.number) {
      const button=el('button','text-link','View receipt ',icon('chevron-right'));
      button.type='button';
      button.onclick=()=>viewReceipt(panel,api,r.id,{mode});
      card.append(el('div','ac-amount',el('small','',r.number),button));
    }
    return card;
  }
  async function load() {
    const current=++version;
    more.disabled=true;
    notice.textContent='Loading payments…';
    try {
      const {items,next}=await api('payment_history',{before:cursor});
      if (current!==version || panel.hidden || !panel.isConnected) return;
      const rows=items.map(item);
      list.append(...rows);
      cursor=next;
      notice.textContent=list.childElementCount?'':'No payments yet.';
      more.hidden=!next;
      more.textContent='Show more';
      if (rows.length && list.childElementCount>rows.length) rows[0].focus();
    } catch (error) {
      if (current!==version) return;
      notice.textContent=error.message;
      more.textContent='Try again';
      more.hidden=false;
    } finally {
      if (current===version) more.disabled=false;
    }
  }
  more.onclick=load;
  return {panel,load,close() {
    version++;
    panel.querySelector('dialog[open]')?.close();
    list.replaceChildren();
    cursor=null;
    more.hidden=true;
  }};
}

function accountPage(root,title,action,identity) {
  const home=root.closest('#home');
  const previousTitle=document.title;
  home?.classList.add('account-open');
  root.className='account-form carbon-account';
  document.title='Aegis · '+title;
  const heading=el('h2','',title);
  heading.tabIndex=-1;
  const logo=Object.assign(el('img'),{alt:'Aegis',src:'./logo.webp'});
  const buddy=Object.assign(el('img'),{alt:'',src:'./aegi-yellow.webp'});
  const header=el('header','ac-top',el('div','ac-logo',logo),action);
  const hero=el('div','ac-hero',el('div','ac-who',heading,identity),el('div','ac-art',buddy));
  const wrap=el('div','ac-wrap',header,hero);
  return {heading,wrap,leave() {
    root.onkeydown=null;
    home?.classList.remove('account-open');
    document.title=previousTitle;
  }};
}

export function mountAccount(root,{api,user,sign,security,data,request,openProfile,openCard,openSeller,openStaff,nav}) {
  const tag=el('div','ac-tag',el('span','','@'+user.username));
  if (user.verified) {
    const badge=el('span','ac-verified',icon('verified'));
    badge.setAttribute('role','img');
    badge.setAttribute('aria-label','Verified');
    tag.append(badge);
  }
  sign.append('Sign out');
  const {heading,wrap,leave}=accountPage(root,'Account',sign,tag);
  const message=el('p','ac-result');
  message.setAttribute('role','status');
  if (request==='profile-saved') message.textContent='Player profile saved.';
  if (request==='card-saved') message.textContent='Player card saved.';
  const profile=row('profile','Player profile','private-profile','Private · Games and ranks',openProfile);
  const card=row('card','Player card','player-card','Checking visibility…',openCard);
  api('team_card_get').then(({card:value})=>{
    card.subtitle.textContent=!value?'Create a card to find teammates':
      value.visible?'Visible to signed-in players':'Hidden from player search';
  }).catch(()=>{card.subtitle.textContent='Open to check visibility';});
  const seller=row('seller',coachTitle(user.pro),'case','Offers, availability and requests',openSeller);
  const middle=el('div','ac-group',seller.control);
  const alerts=alertRow(api,user.username);
  const notifications=el('section','ac-preferences',alerts,
    el('p','ac-private',icon('lock'),'Alerts use this device’s permission. You can switch them off here at any time.'),
    el('h3','','Where alerts open'),
    el('div','ac-route',icon('calendar'),el('div','',el('strong','','Bookings'),el('p','','Requests, session updates and booking messages.'))),
    el('div','ac-route',icon('message'),el('div','',el('strong','','Inbox'),el('p','','Teammate requests open Incoming. Accepted invites and messages open Chats.'))),
    el('p','ac-footnote','If you’re signed out, sign in to open an alert. Manage training reminders in Training.'));
  if (user.staff && !window.Capacitor?.isNativePlatform?.()) {
    middle.append(row('staff','Staff tools','settings','Reports and verification',openStaff).control);
  }
  const settings=el('div','ac-group ac-settings');
  const back=el('button','cd-back ac-back',icon('arrow-left'),'Account');
  back.type='button';
  back.hidden=true;
  sign.before(back);
  const session=new AbortController();
  let expanded;
  function closePanel() {
    if (!expanded || expanded.control.disabled) return;
    const {control}=expanded;
    expanded.close();
    control.focus();
    control.scrollIntoView({block:'nearest'});
  }
  back.onclick=closePanel;
  const market=root.closest('#market');
  const origin=history.state,href=location.href;
  const listen={capture:true,signal:session.signal};
  if (origin?.market) market?.addEventListener('market-back',event=>{
    if (!expanded) return;
    event.preventDefault();
    history.pushState(origin,'',href);
    closePanel();
  },listen);
  document.addEventListener('aegis-back',event=>{
    if (!expanded || root.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closePanel();
  },listen);
  function disclosure(key,label,graphic,hint,content,onClose,onOpen) {
    content.id='ac-'+key;
    content.hidden=true;
    content.classList.add('ac-panel');
    const {control}=row(key,label,graphic,hint,()=>{
      const opening=content.hidden;
      expanded?.close();
      if (!opening) return;
      content.hidden=false;
      onOpen?.();
      root.classList.add('ac-detail');
      sign.hidden=true;
      back.hidden=false;
      heading.textContent=label;
      document.title='Aegis · '+label;
      control.setAttribute('aria-expanded','true');
      expanded={control,close() {
        content.hidden=true;
        root.classList.remove('ac-detail');
        heading.textContent='Account';
        document.title='Aegis · Account';
        back.hidden=true;
        sign.hidden=false;
        // Cancel open confirmations. A request still running keeps its disabled buttons.
        for (const cancel of content.querySelectorAll('[data-cancel]')) cancel.click();
        // Leaving a panel must never retain a typed password or DELETE confirmation.
        // The input event also clears that form's old error.
        for (const input of content.querySelectorAll('input[type=password],input[name=confirm]')) {
          input.value='';
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        control.setAttribute('aria-expanded','false');
        onClose?.();
        expanded=null;
      }};
      heading.focus({preventScroll:true});
      window.scrollTo(0,0);
    });
    control.setAttribute('aria-expanded','false');
    control.setAttribute('aria-controls',content.id);
    settings.append(control,content);
    return control;
  }
  if (user.payments) {
    const history=paymentHistory(api,user.payments);
    disclosure('payments','Payment history','chart','Transactions, refunds and receipts',history.panel,history.close,history.load);
  }
  disclosure('notifications','Notifications','bell','Booking and teammate alerts',notifications);
  const safety=disclosure('safety','Security & privacy','shield','Devices, recovery and blocked players',security);
  const personal=disclosure('data','Your data','download','Download or delete your account',data);
  const decisions=decisionHistory(api,user.username);
  const help=policies();
  const grievance=help.querySelector('a[href="./grievance.html"]');
  grievance.remove();
  const policiesList=el('div','ac-policy-list',el('h3','','Policies'),...help.children);
  const support=el('section','ac-guidance',el('h3','','Get help'),
    el('p','','Report a booking problem from Bookings. For an independent review, email the Grievance Officer and include your decision reference.'),
    grievance,
    ...decisions.nodes);
  help.append(support,policiesList);
  disclosure('help','Help & policies','help','',help,decisions.close);
  const navigation=marketplaceNav('Profile',{...nav,profile:()=>{
    expanded?.close();
    heading.focus({preventScroll:true});
    window.scrollTo(0,0);
  }});
  wrap.append(message,el('div','ac-group',profile.control,card.control),middle,settings);
  root.replaceChildren(wrap,navigation);
  root.onkeydown=event=>{
    if (event.key==='Escape' && expanded && !root.querySelector('dialog[open]') && !expanded.control.disabled && !event.defaultPrevented) {
      closePanel();
    }
  };
  heading.focus({preventScroll:true});
  if (request==='delete' || request==='google-delete') personal.click();
  if (['security','google-linked','google-removed'].includes(request) || request?.error) {
    safety.click();
  }
  return ()=>{
    session.abort();
    expanded?.close();
    decisions.close();
    leave();
  };
}

function limitSummary(profile) {
  const limits=[];
  if (profile.max_per_day) limits.push(profile.max_per_day+' per day');
  if (profile.max_per_week) limits.push(profile.max_per_week+' per week');
  if (profile.max_active_orders) limits.push(profile.max_active_orders+' without a time');
  return limits.join(' · ') || 'No limits set';
}

function dashboardMetric(label,count,partial,action,primary=false) {
  const total=String(count)+(partial?'+':'');
  const control=el('button',primary?'cd-metric cd-pending':'cd-metric',
    el('strong','',total),el('span','',label),icon(primary?'arrow':'chevron-right'));
  control.type='button';
  control.setAttribute('aria-label',label);
  control.setAttribute('aria-description',total);
  control.onclick=action;
  return control;
}

// Keep the dashboard's navigation, including while a page loads or retries.
function mountDashboardPage(host,screen,{nav,back,backLabel,title,summary='',content,focusSelector}) {
  const action=el('button','cd-back',icon('arrow-left'),backLabel);
  action.type='button';
  action.onclick=back;
  const root=el('section');
  host.replaceChildren(root);
  const {heading,wrap,leave}=accountPage(root,title,action,el('div','cd-identity',summary));
  root.classList.add('coach-dashboard');
  root.classList.add(screen);
  wrap.append(content);
  root.append(wrap,marketplaceNav('Profile',nav));
  const target=focusSelector && root.querySelector(focusSelector);
  if (target) target.focus();
  else {
    window.scrollTo(0,0);
    heading.focus({preventScroll:true});
  }
  return leave;
}

export function mountBookingRequests(host,{detail,...page}) {
  return mountDashboardPage(host,'booking-requests',{...page,
    title:detail?'Booking details':'Booking requests',backLabel:detail?'All requests':'Dashboard'});
}

// The offer list and its editor. The summary can be a node the caller keeps updating.
export function mountManageOffers(host,{title='Manage offers',...page}) {
  return mountDashboardPage(host,'manage-offers',{...page,title,
    backLabel:title==='Manage offers'?'Dashboard':'Back'});
}

export function mountAvailability(host,{backLabel='Dashboard',...page}) {
  return mountDashboardPage(host,'availability',{...page,title:'Availability',backLabel});
}

// The coach or Pro profile form, and the preview shown before publishing it.
export function mountProfileEditor(host,{preview=false,...page}) {
  return mountDashboardPage(host,'profile-editor',{...page,backLabel:preview?'Back':'Dashboard'});
}

export const APPEAL_PATH=' For the reason or to appeal, open Account → Help & policies → Decisions and appeals.';
const PROOF_LIMIT=1000;
const PRO_STATUS={pending:'Pending review',approved:'Approved',rejected:'Not approved'};

// What stands between this account and the proof form, if anything.
function proNote(profile,status) {
  if (!profile) return 'You need a published coach profile first.';
  if (profile.status==='rejected') {
    if (status==='pending') return 'Staff can’t approve your application while your coach profile is hidden.'+APPEAL_PATH;
    if (status==='approved') return 'Your Pro status is active, but players can’t book while your profile is hidden.'+APPEAL_PATH;
    return 'Staff have hidden your coach profile. Pro applications are unavailable.'+APPEAL_PATH;
  }
  if (profile.status!=='approved') return 'Your coach profile is still under review.';
  if (status==='pending') return 'Aegis staff are reviewing your application.';
  if (status==='approved') return 'You can offer match packs from your Pro dashboard.';
  if (status==='rejected') return 'You can update your proof and apply again.'+APPEAL_PATH;
  return 'Pro approval lets you offer match packs.';
}

// The caller keeps the typed proof in memory and rerenders after a submission.
export function mountVerification(host,{nav,back,verified,profile,proof='',onInput,onSubmit,onProfile,submitted=false}) {
  let closed=false;
  const status=profile?.pro_status ?? 'none';

  function proofForm() {
    const field=el('textarea','ds-input');
    field.id='vp-proof';
    field.name='proof';
    field.autocomplete='off';
    field.rows=4;
    field.required=true;
    field.placeholder='Add your rank, achievements or links to results.';
    field.value=proof;
    field.setAttribute('aria-describedby','vp-error vp-count vp-privacy');
    const name=el('label','',el('span','','Private proof'));
    name.htmlFor=field.id;
    const count=el('span','vp-count');
    count.id='vp-count';
    const error=el('p','vp-error');
    error.id='vp-error';
    error.setAttribute('role','alert');
    const privacy=el('div','vp-privacy',icon('lock'),el('p','','Only you and Aegis staff can see this proof.'));
    privacy.id='vp-privacy';
    const submit=el('button','ds-btn primary','Submit for Pro review');
    submit.type='submit';
    const form=el('form','vp-form',el('div','vp-row',name,count),field,error,privacy,submit);
    form.noValidate=true;

    // The server trims, then counts code points. A maxlength would count UTF-16 units.
    const size=()=>[...field.value.trim()].length;
    function refresh() {
      const total=size(), over=total>PROOF_LIMIT;
      count.textContent=total+'/'+PROOF_LIMIT;
      count.className=over?'vp-count over':'vp-count';
      field.setAttribute('aria-invalid',String(over));
      const problem=over?'Use up to '+PROOF_LIMIT+' characters.':'';
      if (error.textContent!==problem) error.textContent=problem;
    }
    refresh();
    field.addEventListener('input',()=>{
      refresh();
      onInput(field.value);
    });

    let busy=false;
    function setBusy(on) {
      busy=on;
      submit.disabled=on;
      const dashboard=host.querySelector('.cd-back');
      if (dashboard) dashboard.disabled=on;
      submit.textContent=on?'Submitting…':'Submit for Pro review';
      field.readOnly=on;
      form.setAttribute('aria-busy',String(on));
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if (busy || closed) return;
      refresh();
      if (!field.value.trim()) error.textContent='Enter your proof before submitting.';
      if (error.textContent) {
        field.setAttribute('aria-invalid','true');
        field.focus();
        return;
      }
      setBusy(true);
      try {
        await onSubmit(field.value);
      } catch (failure) {
        if (closed) return;
        setBusy(false);
        error.textContent=failure?.message || 'Something went wrong. Please try again.';
        // Disabling the button drops its focus. Leave focus alone if it has moved on.
        if ([submit,document.body,null].includes(document.activeElement)) submit.focus();
      }
    });
    return form;
  }

  const badge=el('span',verified?'vp-status vp-verified':'vp-status');
  if (verified) badge.append(icon('verified'));
  badge.append(verified?'Verified':'Not verified');
  const progress=el('span','vp-status',PRO_STATUS[status] ?? 'Not applied');
  progress.id='vp-pro-status';
  progress.tabIndex=-1;
  const heading=status==='none'?'Apply to be a Pro':status==='approved'?'Pro status':'Pro application';
  const pro=el('section','vp-section',
    el('div','vp-row',el('h3','',heading),progress),
    el('p','',proNote(profile,status)));
  if (!profile) {
    const open=el('button','ds-btn primary','Go to profile');
    open.type='button';
    open.onclick=()=>onProfile();
    pro.append(open);
  } else if (profile.status==='approved' && ['none','rejected'].includes(status)) pro.append(proofForm());

  const leave=mountDashboardPage(host,'verification-page',{nav,back,backLabel:'Dashboard',title:'Verification',
    focusSelector:submitted?'#vp-pro-status':null,
    content:el('div','vp-content',
      el('section','vp-section',
        el('div','vp-row',el('h3','','Account verification'),badge),
        el('p','','Aegis staff grant this badge separately from Pro approval.'+
          (verified?'':' You can’t request it here.'))),
      pro)});
  return ()=>{
    closed=true;
    leave();
  };
}

// Monday to Sunday around one local day. Days are plain YYYY-MM-DD values, so the
// arithmetic runs in UTC and a clock change can never skip or repeat a date.
export function availabilityWeek({day,min,max,select}) {
  const clamp=value=>value<min?min:value>max?max:value;
  const shift=(value,days)=>new Date(Date.parse(value+'T00:00:00Z')+days*864e5).toISOString().slice(0,10);
  const format=(value,options)=>new Date(value+'T00:00:00Z').toLocaleDateString(undefined,{...options,timeZone:'UTC'});
  const selected=clamp(day);
  const monday=shift(selected,-((new Date(selected+'T00:00:00Z').getUTCDay()+6)%7));
  const sunday=shift(monday,6);
  const monthYear={month:'short',year:'numeric'};
  const title=monday.slice(0,7)===sunday.slice(0,7)?format(monday,{month:'long',year:'numeric'}):
    format(monday,monday.slice(0,4)===sunday.slice(0,4)?{month:'short'}:monthYear)+' – '+format(sunday,monthYear);
  const page=(label,graphic,days,disabled)=>{
    const control=el('button','av-page',icon(graphic));
    control.type='button';
    control.disabled=disabled;
    control.setAttribute('aria-label',label);
    control.onclick=()=>select(clamp(shift(selected,days)),label);
    return control;
  };
  const week=el('div','av-week');
  for (let index=0;index<7;index++) {
    const value=shift(monday,index);
    const control=el('button','av-day',el('span','',format(value,{weekday:'short'})),
      el('strong','',String(Number(value.slice(8)))));
    control.type='button';
    control.disabled=value<min || value>max;
    control.setAttribute('data-day',value);
    control.setAttribute('aria-pressed',String(value===selected));
    control.setAttribute('aria-label',format(value,{weekday:'long',day:'numeric',month:'long',year:'numeric'}));
    control.onclick=()=>select(value);
    week.append(control);
  }
  return el('div','av-calendar',
    el('div','av-month',el('h3','',title),
      page('Previous week','chevron-left',-7,monday<=min),
      page('Next week','chevron-right',7,sunday>=max)),
    week);
}

// A single workspace for coaches and approved Pros. The form and tab actions
// stay owned by coach-tools so a dashboard visit never replaces a saved draft.
export function mountCoachDashboard(host,{data,user,nav,go,nextOpen,settings,payouts,saved}) {
  const {application:profile,requests=[],offers=[]}=data;
  const pro=profile?.pro_status==='approved';
  const back=el('button','cd-back',icon('arrow-left'),'Account');
  back.onclick=nav.profile;
  const who=el('div','cd-identity','@'+user.username+(profile?.game?' · '+profile.game:''));
  const count=profile?.review_count;
  if (Number.isInteger(count)) {
    const rating=el('div','cd-rating');
    if (count && Number.isFinite(profile.rating_sum)) {
      rating.append(icon('star'),(profile.rating_sum/count).toFixed(1)+' · ');
    }
    rating.append(count===0?'No reviews yet':count+(count===1?' review':' reviews'));
    who.append(rating);
  }
  const root=el('section');
  host.replaceChildren(root);
  const {heading,wrap,leave}=accountPage(root,coachTitle(pro),back,who);
  root.classList.add('coach-dashboard');
  const notice=text=>{
    const note=el('p','cd-note',text);
    note.setAttribute('role','status');
    wrap.append(note);
  };
  if (data.strikeWarning) notice('3 cancellations or no-shows in 90 days. Staff will review your account.');
  if (saved) notice('Booking limits saved.');
  if (!profile) {
    notice('Start with a profile so players can get to know you.');
    wrap.append(row('setup','Create coach profile','user','Game, specialty and experience',()=>go('Profile')).control);
  } else if (profile.status!=='approved') {
    notice(profile.status==='rejected'?'Staff have hidden this profile.'+APPEAL_PATH:'Profile pending approval.');
  }
  if (profile || requests.some(r=>r.incoming)) {
    const incoming=status=>requests.filter(r=>r.incoming && r.status===status).length;
    wrap.append(dashboardMetric('Pending requests',incoming('pending'),data.next,()=>go('Requests','pending'),true),
      el('div','cd-totals',
        dashboardMetric('Active bookings',incoming('accepted'),data.next,()=>go('Requests','accepted')),
        dashboardMetric('Active offers',offers.filter(o=>o.active).length,data.afterOffer,()=>go('Offers'))));
    if (data.next || data.afterOffer) notice('Counts marked + cover only the first page.');
  }
  if (profile?.status==='approved') {
    const slot=row('availability','Availability','calendar-clock',nextOpen?'Next open · '+nextOpen:'No open times',()=>go('Availability'));
    const panel=el('div','coach-tools cd-settings',settings);
    panel.id='cd-settings';
    panel.hidden=true;
    const limits=row('limits','Booking limits','sliders',limitSummary(profile),()=>{
      panel.hidden=!panel.hidden;
      limits.control.setAttribute('aria-expanded',String(!panel.hidden));
      if (!panel.hidden) panel.scrollIntoView({block:'nearest'});
    });
    limits.control.setAttribute('aria-controls',panel.id);
    limits.control.setAttribute('aria-expanded','false');
    panel.onkeydown=event=>{
      if (event.key==='Escape') {
        limits.control.click();
        limits.control.focus();
      }
    };
    wrap.append(el('div','ac-group',slot.control,limits.control,panel));
  }
  const details=el('div','ac-group');
  if (profile) {
    const status=profile.status==='approved'?'Published':profile.status==='rejected'?'Hidden':'Pending approval';
    details.append(row('coach-profile',coachTitle(pro,'profile'),'user',status,()=>go('Profile')).control);
  }
  details.append(row('verification','Verification','shield',user.verified?'Verified':'Not verified',()=>go('Verification')).control);
  if (data.payments) {
    details.append(row('earnings','Earnings','chart','Payments and transfers',()=>go('Earnings')).control);
    if (payouts) details.append(payouts);
  }
  wrap.append(details);
  root.append(wrap,marketplaceNav('Profile',nav));
  window.scrollTo(0,0);
  heading.focus({preventScroll:true});
  return leave;
}
