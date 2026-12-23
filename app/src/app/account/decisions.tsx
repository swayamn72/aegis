import {useInfiniteQuery} from '@tanstack/react-query';
import {View} from 'react-native';
import {decisionReason, decisionTitle, decisionsQuery, fullDate, openPage} from '@/lib/account';
import type {Me} from '@/lib/types';
import {usePull} from '@/ui/Screen';
import {Failed, Gate, Loading, Page} from '@/ui/account/parts';
import {Button, Icon, Problem, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

function Decisions({me}: {me: Me}) {
  const q = useInfiniteQuery(decisionsQuery(me.username));
  const refresh = usePull(() => q.refetch());
  const rows = q.data?.pages.flatMap(p => p.decisions) ?? [];
  return (
    <Page title="Decisions and appeals" refresh={refresh}>
      <T tint={color.muted}>These are past decisions and may not show your current status.</T>
      {q.isPending ? <Loading /> : !q.data ? <Failed q={q} /> : !rows.length ? <T v="title">No decisions yet</T> : rows.map(d => (
        <View key={d.id} style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 16, paddingBottom: 6, gap: 4}}>
          <T v="strong">{decisionTitle(d)}</T>
          <T tint={color.muted}>{decisionReason(d)}</T>
          <T v="small" selectable>{fullDate(d.at)} · Reference {d.id}</T>
          <Tap accessibilityLabel={'Ask for a review of decision ' + d.id} onPress={() => openPage('grievance')} style={{minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6}}>
            <T tint={color.yellow} style={{fontFamily: font.semi}}>Ask for a review</T><Icon name="out" size={15} tint={color.yellow} />
          </Tap>
        </View>
      ))}
      {q.isFetchNextPageError && <Problem text={q.error?.message} />}
      {q.hasNextPage && <Button outline title="Show more" busy={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />}
      <View style={{gap: 6}}>
        <T v="strong" accessibilityRole="header">How to appeal</T>
        <T tint={color.muted}>Email the Grievance Officer with your username (@{me.username}), the decision reference, what you think we missed and the change you want. Someone who wasn’t involved will review it. The original decision stays in place until then.</T>
      </View>
    </Page>
  );
}
export default function DecisionsScreen() {
  return <Gate title="Decisions and appeals">{me => <Decisions me={me} />}</Gate>;
}
