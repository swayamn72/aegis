import {useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {kindNames, plural, words, type Profile} from '@/lib/booking';
import {amount, fee, gameName, money} from '@/lib/format';
import {detailQuery} from '@/lib/queries';
import {Bone, Notice, T} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export default function OfferDetails() {
  const {coachId, offerId} = useLocalSearchParams<{coachId: string; offerId: string}>();
  const {bottom} = useSafeAreaInsets();
  const q = useQuery(detailQuery(coachId));
  const d = q.data as Profile | undefined;
  const o = d?.offers.find(x => x.id === offerId);
  const rows = o && d ? [
    ['Type', kindNames[o.kind]], ['Includes', amount(o.kind, o.units)], ['Game', o.game === 'other' ? d.profile.game : gameName(o.game)], ['Format', words(o.format)],
    ['Focus', o.focus?.map(words).join(', ')], ['Valid for', plural(o.valid_days, 'day')], ['Feedback', o.turnaround_days && 'Within ' + plural(o.turnaround_days, 'day')],
    ['Price with service fee', money(o.price + fee(o.price, d.fees.player))],
  ].filter(([, value]) => value) : [];
  return (
    <View style={{padding: edge, paddingTop: 32, paddingBottom: bottom + 24, gap: 12}}>
      <Stack.Screen options={{title: '', headerShown: false, presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true}} />
      {o ? <>
        <T v="title" accessibilityRole="header">{o.title}</T>
        {!!o.description && <T tint={color.muted}>{o.description}</T>}
        {rows.map(([name, value]) => (
          <View key={name} style={{flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 8, borderTopWidth: 1, borderColor: color.line}}>
            <T tint={color.muted}>{name}</T><T style={{fontFamily: font.semi, flexShrink: 1, textAlign: 'right'}}>{value}</T>
          </View>
        ))}
      </> : q.isPending ? <Bone height={220} /> : <Notice title={q.isError ? 'Couldn’t load this offer' : 'This offer has changed'} text={q.error?.message}
        action={q.isError ? 'Try again' : 'Close'} onPress={() => q.isError ? void q.refetch() : router.back()} />}
    </View>
  );
}
