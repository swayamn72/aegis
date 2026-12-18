export function draftStorage() {
  return window.sessionStorage;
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
