import * as Haptics from 'expo-haptics';
import {Platform} from 'react-native';

const run = (go: () => Promise<void>) => () => {if (Platform.OS !== 'web') go().catch(() => {});};
export const haptic = {
  select: run(() => Haptics.selectionAsync()),
  tap: run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  success: run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  error: run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
