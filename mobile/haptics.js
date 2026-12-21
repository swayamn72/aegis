import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

// Some phones have no vibration motor. That must never affect the action itself.
export const tap = () => { Haptics.impact({ style: ImpactStyle.Light }).catch(() => {}); };
export const success = () => { Haptics.notification({ type: NotificationType.Success }).catch(() => {}); };
