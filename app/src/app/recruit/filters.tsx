import {useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {gamesQuery} from '@/lib/queries';
import {cap, ranks, roles, setFilters, useFilters} from '@/lib/recruit';
import {Button, Choice, T} from '@/ui/kit';
import {edge} from '@/ui/theme';

export default function FilterSheet() {
  const {bottom} = useSafeAreaInsets();
  const f = useFilters();
  const games = useQuery(gamesQuery);
  const group = (title: string, key: 'game' | 'role' | 'rank', any: string, options: [string, string][]) => (
    <View style={{gap: 10}}>
      <T v="strong" accessibilityRole="header">{title}</T>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {[['', any], ...options].map(([value, label]) => <Choice key={value} on={f[key] === value} label={label} onPress={() => setFilters({[key]: value})} />)}
      </View>
    </View>
  );
  return <>
    <Stack.Screen options={{presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.7, 1], sheetGrabberVisible: true}} />
    <ScrollView contentContainerStyle={{padding: edge, paddingBottom: Math.max(bottom, 16), gap: 22, paddingTop: 24}}>
      <T v="slant" accessibilityRole="header" style={{fontSize: 30, lineHeight: 34}}>Filters</T>
      {group('Game', 'game', 'All games', (games.data ?? []).map(g => [g.slug, g.name]))}
      {group('Role', 'role', 'All roles', roles.map(r => [r, cap(r)]))}
      {group('Rank', 'rank', 'Any rank', ranks.map(r => [r, cap(r)]))}
      <View style={{gap: 10}}>
        <Button title="Show tryouts" onPress={() => router.back()} />
        <Button outline title="Clear filters" onPress={() => setFilters({game: '', role: '', rank: ''})} />
      </View>
    </ScrollView>
  </>;
}
