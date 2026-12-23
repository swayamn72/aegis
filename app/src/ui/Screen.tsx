import type {ReactElement, ReactNode} from 'react';
import {useState} from 'react';
import {RefreshControl, ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {T} from './kit';
import {color, edge} from './theme';

/** Shows the spinner only for a pull, never for quiet background updates. */
export function usePull(reload: () => Promise<unknown>): ReactElement<any> {
  const [on, setOn] = useState(false);
  const pull = () => {
    setOn(true);
    reload().finally(() => setOn(false));
  };
  return <RefreshControl refreshing={on} onRefresh={pull} tintColor={color.yellow} colors={[color.yellow]} progressBackgroundColor={color.surface} />;
}

export function TabScreen({title, refresh, children}: {title?: string; refresh?: ReactElement<any>; children: ReactNode}) {
  const {top} = useSafeAreaInsets();
  return (
    <View style={{flex: 1, backgroundColor: color.ink, paddingTop: top}}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh}
        contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 110, gap: 12}}>
        {title && <T v="display" accessibilityRole="header" style={{marginTop: 12}}>{title}</T>}
        {children}
      </ScrollView>
    </View>
  );
}
