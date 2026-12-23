import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import {API_URL, ApiError, api} from './api';
import type {Me} from './types';

const RETURN = 'app.aegis.play://google';
type Proof = {ticket: string; binding: string};
export type GoogleResult = {me: Me} | Proof | null;

/**
 * Google runs in the system sign-in sheet and comes back with a one-time ticket.
 * The ticket only works together with `binding`, which never leaves this phone and our server.
 * Null means the person closed the sheet.
 */
async function openGoogle(purpose: 'signin' | 'link' | 'confirm', input: object = {}): Promise<Proof | null> {
  const {google} = await api<{google: boolean}>('google_options');
  if (!google) throw new ApiError('Google sign-in isn’t available here yet.' + (purpose === 'signin' ? ' Use your email or username.' : ''));
  const bytes = await Crypto.getRandomBytesAsync(32);
  const binding = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const {url} = await api<{url: string}>('google_start', {...input, purpose, binding});
  const result = await WebBrowser.openAuthSessionAsync(url.startsWith('/') ? API_URL + url : url, RETURN);
  if (result.type !== 'success') return null;
  const ticket = /[?&]ticket=([^&#]+)/.exec(result.url)?.[1];
  if (!ticket) throw new ApiError('Google sign-in did not finish. Please try again.');
  return {ticket, binding};
}

export async function signInWithGoogle(): Promise<GoogleResult> {
  const proof = await openGoogle('signin');
  if (!proof) return null;
  const data = await api<any>('google_finish', proof);
  return data.needsAccount ? proof : {me: data};
}
/** Add Google to the signed-in account. False when the sheet was closed. */
export async function linkGoogle(username: string, password: string) {
  const proof = await openGoogle('link', {username, password});
  if (proof) await api('google_finish', proof);
  return !!proof;
}
/** Stands in for the password on this session for 10 minutes. False when the sheet was closed. */
export async function confirmWithGoogle() {
  const proof = await openGoogle('confirm');
  if (proof) await api('google_finish', proof);
  return !!proof;
}
