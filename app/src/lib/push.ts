import * as Notifications from 'expo-notifications';
import {router, type Href} from 'expo-router';
import {useEffect} from 'react';
import {Platform} from 'react-native';
import {api} from './api';
import {useMe} from './queries';

// Where the server's `open` hint leads.
const places: Record<string, string> = {sessions: '/bookings', teammates: '/teammates', team_chats: '/inbox'};

/** Whether the server can reach this kind of phone. */
export async function pushReady() {
  if (Platform.OS === 'web') return false;
  const options = await api<Record<string, unknown>>('push_options');
  return options[Platform.OS] === true;
}
/** Registers this phone for alerts. Only `ask` may show the system question. False means alerts are off. */
export async function registerPush(ask: boolean) {
  if (!await pushReady()) return false;
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('updates', {name: 'Bookings and messages', importance: Notifications.AndroidImportance.HIGH});
  let allowed = await Notifications.getPermissionsAsync();
  if (!allowed.granted && allowed.canAskAgain && ask) allowed = await Notifications.requestPermissionsAsync({ios: {allowAlert: true, allowSound: true, allowBadge: false}});
  if (!allowed.granted) return false;
  const {data} = await Notifications.getDevicePushTokenAsync();
  await api('push_register', {platform: Platform.OS, token: data});
  return true;
}

export async function pushState(): Promise<'on' | 'off' | 'unavailable'> {
  if (!await pushReady()) return 'unavailable';
  return (await Notifications.getPermissionsAsync()).granted ? 'on' : 'off';
}

function open(response: Notifications.NotificationResponse | null) {
  const request = response?.notification.request;
  const trigger = request?.trigger as {payload?: Record<string, unknown>} | null | undefined;
  const to = places[String(request?.content.data?.open ?? trigger?.payload?.open ?? '')];
  if (to) router.navigate(to as Href);
}
/** Keeps this phone registered while someone is signed in, and opens the right page from an alert. */
export function usePush() {
  const me = useMe().data;
  const name = me?.adult ? me.username : '';
  // A build without Firebase or Apple push simply stays unregistered.
  useEffect(() => {if (name) registerPush(false).catch(() => {});}, [name]);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Notifications.setNotificationHandler({handleNotification: async () => ({shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false})});
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}
