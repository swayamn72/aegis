import {useQuery} from '@tanstack/react-query';
import {Stack} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {cardQuery, countFilters, filterMatches, leave, matchesQuery, ranks, roles, setFilters, times, title, useFilters, vibes} from '@/lib/teammates';
import {Button, T, Tap} from '@/ui/kit';
import {Pick, Toggle} from '@/ui/teammates/parts';
import {color, edge, font} from '@/ui/theme';

export default function FilterSheet() {
  const {bottom} = useSafeAreaInsets();
  const f = useFilters();
  const card = useQuery({...cardQuery, enabled: false}).data?.card;
  const n = filterMatches(useQuery({...matchesQuery, enabled: false}).data ?? [], f).length;
  return (
    <ScrollView contentContainerStyle={{padding: edge, paddingTop: 24, paddingBottom: Math.max(bottom, 16), gap: 20}}>
      <Stack.Screen options={{presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, headerShown: false, contentStyle: {backgroundColor: color.surface}}} />
      <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
        <T v="slant" accessibilityRole="header">Filters</T>
        <Tap disabled={!countFilters(f)} onPress={() => setFilters({})} style={{minHeight: 44, justifyContent: 'center'}}><T tint={color.yellow} style={{fontFamily: font.semi}}>Clear</T></Tap>
      </View>
      <Pick any="Any" label="Role" options={roles} name={title} value={f.role} onPick={role => setFilters({...f, role})} />
      <Pick any="Any" label="Rank" options={ranks} name={title} value={f.rankBand} onPick={rankBand => setFilters({...f, rankBand})} />
      <Pick any="Any" label="Time you both play" options={times} value={f.shared} onPick={shared => setFilters({...f, shared})} />
      <Pick any="Any" label="Vibe" options={vibes} name={title} value={f.vibe} onPick={vibe => setFilters({...f, vibe})} />
      <View>
        <Toggle label="Uses voice chat" on={!!f.voice} onChange={voice => setFilters({...f, voice})} />
        {card?.language && <Toggle label="Same language" on={!!f.language} onChange={language => setFilters({...f, language})} />}
        {card?.region && <Toggle label="Same server region" on={!!f.region} onChange={region => setFilters({...f, region})} />}
      </View>
      <Button title={n === 1 ? 'Show 1 player' : `Show ${n} players`} onPress={() => leave()} />
    </ScrollView>
  );
}
