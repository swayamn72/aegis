// The phone apps can't save files from a web view.
export const canDownload=true;

export function draftStorage() {
  return window.sessionStorage;
}

export const coachDrafts = {
  get: key => window.localStorage.getItem(key),
  set: (key, value) => window.localStorage.setItem(key, value),
  remove: key => window.localStorage.removeItem(key),
};

// Google sign-in leaves the page and comes back to /?google=<ticket>.
export function openExternalSignIn(url) {
  location.assign(url);
}

let revision;
export const socketURL = location.origin.replace(/^http/,'ws')+'/api/live';
export async function marketAPI(action, input={}) {
  const offline='Could not reach the marketplace.';
  const res=await fetch('/api/market',{method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...input,action})}).catch(()=>{throw new Error(offline);});
  const data=await res.json().catch(()=>undefined);
  if (!res.ok || data===undefined) throw Object.assign(new Error(data?.error || offline),{status:res.status});
  return data;
}
export async function loadTraining() {
  const res = await fetch('/api/training');
  if (!res.ok) throw new Error('Could not open your training records.');
  const doc = await res.json();
  revision = doc.revision;
  return doc;
}

export async function saveTraining(data) {
  const res = await fetch('/api/training', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({revision, data}),
  });
  if (res.status === 409) throw new Error('Another tab saved changes. Reload to see them.');
  if (!res.ok) throw new Error('Training changes could not be saved. Please retry.');
  revision = (await res.json()).revision;
}

export async function askClaude(body) {
  const res = await fetch('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status===401) throw new Error('Sign in to use cloud replies.');
  if (!res.ok) throw new Error('Cloud reply unavailable.');
  return (await res.json()).text;
}

export async function loadProfile() {
  const result = await fetch('/api/profile');
  if (!result.ok) throw new Error('Could not load your profile.');
  return result.json();
}

export async function saveProfile(profile) {
  const result = await fetch('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!result.ok) throw new Error('Could not save your profile.');
  return result.json();
}
