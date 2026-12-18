import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const key = 'aegis.profile';

export function draftStorage() {
  return window.localStorage;
}

export async function loadProfile() {
  const { value } = await Preferences.get({ key });
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    // Keep a damaged value untouched until the player saves a replacement.
    return null;
  }
}

export async function saveProfile(profile) {
  await Preferences.set({ key, value: JSON.stringify(profile) });
  return profile;
}

if (Capacitor.getPlatform() === 'android') {
  App.addListener('backButton', () => {
    const back = document.querySelector('#back');
    if (back.hidden) App.minimizeApp();
    else back.click();
  });
}
