import {canAlert,alertsOn,turnOn} from './push.js';

// Offer alerts at the moment they help. Stays hidden when they are already on or unavailable.
export function alertNudge(api,username,text) {
  const box=document.createElement('section');
  box.className='ds-card ds-row alert-nudge';
  box.hidden=true;
  const copy=document.createElement('p');
  copy.textContent=text;
  const button=document.createElement('button');
  button.type='button';
  button.className='ds-btn';
  button.textContent='Turn on alerts';
  box.append(copy,button);
  (async ()=>{
    const options=await api('push_options');
    if (!await canAlert(options) || await alertsOn(username)) return;
    button.onclick=async ()=>{
      button.disabled=true;
      copy.setAttribute('role','status');
      try {
        await turnOn(api,options,username);
        copy.textContent='Alerts are on for this device.';
        button.remove();
      } catch(error) {
        copy.textContent=error.message;
        button.disabled=false;
      }
    };
    box.hidden=false;
  })().catch(()=>{}); // Booking works the same without alerts.
  return box;
}
