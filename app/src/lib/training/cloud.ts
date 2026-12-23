import AsyncStorage from '@react-native-async-storage/async-storage';
import {queryOptions} from '@tanstack/react-query';
import {randomUUID} from 'expo-crypto';
import {signedFetch} from '@/lib/api';
import type {ChatMessage, Snapshot} from './training';

/** Whether this server offers cloud replies to the signed-in player. */
export const cloudQuery = (username?: string) => queryOptions({
  queryKey: ['training-cloud', username], enabled: !!username, staleTime: 10 * 60_000,
  queryFn: async () => {
    const {status, data} = await signedFetch('/api/training');
    return status === 200 && data?.cloud === true;
  },
});

/** Only a short summary leaves the phone. Tags, notes and codes stay private. */
export const summary = ({settings, tasks, weekCount, homework}: Snapshot) => ({
  settings, weekCount, tasks: tasks.map(({title, minutes, start, done}) => ({title, minutes, start, done})),
  homework: homework.filter(h => !h.done).slice(0, 5).map(({due, minutes}) => ({due, minutes})),
});

export async function askClaude(id: string, history: ChatMessage[], text: string, data: Snapshot): Promise<string> {
  const key = 'aegis.installation';
  let device = await AsyncStorage.getItem(key);
  if (!device) {
    device = randomUUID();
    await AsyncStorage.setItem(key, device);
  }
  const messages = [...history.map(({role, content}) => ({role, content})), {role: 'user', content: text}];
  const reply = await signedFetch('/api/chat', {
    body: {id, messages, offset: new Date().getTimezoneOffset(), context: summary(data)},
    headers: {'x-aegis-device': device}, timeout: 30_000,
  });
  if (reply.status === 401) throw new Error('Sign in to use cloud replies.');
  if (reply.status !== 200 || !reply.data?.text) throw new Error('Cloud reply unavailable.');
  return reply.data.text;
}
