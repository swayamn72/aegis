import {Stack} from 'expo-router';
import type {ComponentType, ReactNode} from 'react';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {T} from '@/ui/kit';
import {color, edge} from '@/ui/theme';
import {Gate, type Ready} from './parts';

/** A short form in a sheet that is only as tall as it needs to be. */
export const SheetScreen = ({of}: {of: ComponentType<Ready>}) => <>
  <Stack.Screen options={{presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, headerShown: false, contentStyle: {backgroundColor: color.ink}}} />
  <Gate of={of} />
</>;
export function SheetBody({title, children}: {title: string; children: ReactNode}) {
  const {bottom} = useSafeAreaInsets();
  return <View style={{padding: edge, paddingTop: 28, paddingBottom: Math.max(bottom, 20), gap: 16}}><T v="title" accessibilityRole="header">{title}</T>{children}</View>;
}
