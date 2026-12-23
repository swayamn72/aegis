import {useMutation, useQuery} from '@tanstack/react-query';
import {useLocalSearchParams} from 'expo-router';
import {Share, View} from 'react-native';
import {receiptQuery, receiptRows, receiptState, receiptText, refundTotals, rupees} from '@/lib/payments';
import {usePull} from '@/ui/Screen';
import {Failed, Loading, Page} from '@/ui/account/parts';
import {Button, Problem, T} from '@/ui/kit';
import {Pair, PayGate, TestNote} from '@/ui/payments/parts';
import {color, font} from '@/ui/theme';

function Receipt({id, mode}: {id: string; mode: string}) {
  const q = useQuery(receiptQuery(id));
  const refresh = usePull(() => q.refetch());
  const r = q.data;
  const share = useMutation({mutationFn: async () => {
    if (!r) return;
    await Share.share({title: r.heading, message: receiptText(r)}).catch(e => {if (e?.name !== 'AbortError') throw new Error('Couldn’t open the share sheet. You can select and copy the text above.');});
  }});
  if (!r) return <Page title="Receipt">{q.isError ? <Failed q={q} /> : <Loading />}</Page>;
  const {refunded, net} = refundTotals(r);
  return (
    <Page title={r.heading} refresh={refresh}>
      <TestNote mode={r.mode || mode} />
      <View style={{gap: 2}}>
        <T tint={color.muted}>{refunded ? 'Net total after refunds' : 'Total paid'}</T>
        <T v="display">{rupees(net)}</T>
        <T tint={color.yellow} style={{fontFamily: font.semi}}>{receiptState(r.status)}</T>
      </View>
      <View style={{gap: 12, backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 16}}>
        {receiptRows(r).map(([left, right], i) => <Pair key={i} left={left} right={right} />)}
      </View>
      <Problem text={share.error?.message} />
      <Button title="Share receipt" icon="up" busy={share.isPending} onPress={() => share.mutate()} />
    </Page>
  );
}
export default function ReceiptScreen() {
  const {id} = useLocalSearchParams<{id: string}>();
  return <PayGate title="Receipt">{(me, mode) => <Receipt id={id} mode={mode} />}</PayGate>;
}
