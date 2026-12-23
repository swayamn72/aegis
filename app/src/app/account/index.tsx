import {router} from 'expo-router';
import {useEffect} from 'react';

/** The account menu is the Profile tab. */
export default function Account() {
  useEffect(() => router.dismissTo('/profile'), []);
  return null;
}
