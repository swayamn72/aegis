import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import {API_URL, ApiError, api} from './api';
import type {Me} from './types';

const RETURN = 'app.aegis.play://google';
export type GoogleResult = {me: Me} | {ticket: string; binding: string} | null;

/**
 * Google runs in the system sign-in sheet and comes back with a one-time ticket.
 * The ticket only works together with `binding`, which never leaves this phone and our server.
 */
export async function signInWithGoogle(): Promise<GoogleResult> {
  const {google} = await api<{google: boolean}>('google_options');
  if (!google) throw new ApiError('Google sign-in isn’t available here yet. Use your email or username.');
  const bytes = await Crypto.getRandomBytesAsync(32);
  const binding = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const {url} = await api<{url: string}>('google_start', {purpose: 'signin', binding});
  const result = await WebBrowser.openAuthSessionAsync(url.startsWith('/') ? API_URL + url : url, RETURN);
  if (result.type !== 'success') return null;
  const ticket = /[?&]ticket=([^&#]+)/.exec(result.url)?.[1];
  if (!ticket) throw new ApiError('Google sign-in did not finish. Please try again.');
  const data = await api<any>('google_finish', {ticket, binding});
  return data.needsAccount ? {ticket, binding} : {me: data};
}
