import {router} from 'expo-router';
import type {ReactNode} from 'react';
import {View} from 'react-native';
import {receiptHref, rupees, testText, type Order} from '@/lib/payments';
import type {Me} from '@/lib/types';
import {Gate, Page} from '@/ui/account/parts';
import {haptic} from '@/lib/haptics';
import {Icon, Line, Notice, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

/** Money screens open only while the server takes payments. */
export const PayGate = ({title, children}: {title: string; children: (me: Me, mode: string) => ReactNode}) => (
  <Gate title={title}>{me => me.payments && me.payments !== 'off' ? children(me, me.payments)
    : <Page title={title}><Notice title="No payments yet" text="Aegis is free during the beta, so there is nothing to pay and there are no receipts." action="Go back"
        onPress={() => router.canGoBack() ? router.back() : router.replace('/profile')} /></Page>}</Gate>
);
export const TestNote = ({mode}: {mode?: string}) => (
  <View style={{backgroundColor: color.surface, borderRadius: 12, borderCurve: 'continuous', padding: 12}}>
    <T v="small"><T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>Test mode</T>  {testText(mode)}</T>
  </View>
);
export const Pair = ({left, right, strong}: {left: string; right?: string; strong?: boolean}) => (
  <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 16}}>
    <T v={strong ? 'title' : 'body'} tint={strong || !right ? undefined : color.muted} style={{flexShrink: 1}}>{left}</T>
    {right != null && <T v={strong ? 'title' : 'body'} selectable style={{flexShrink: 1, textAlign: 'right'}}>{right}</T>}
  </View>
);
export const Bill = ({price, playerFee, total}: Order['breakdown']) => (
  <View style={{gap: 10}}>
    <Pair left="Offer price" right={rupees(price)} /><Pair left="Service fee (5%)" right={rupees(playerFee)} />
    <Line />
    <Pair strong left="Total" right={rupees(total)} />
    <T v="small">GST included</T>
  </View>
);

/** One payment or payout. It opens the receipt once there is one. */
export function Entry({title, total, from, state, tint, receipt, children}: {
  title: string; total: number; from: string; state: string; tint?: string; receipt?: string | false | null; children?: ReactNode;
}) {
  const style = {flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderColor: color.line} as const;
  const body = (
    <View style={{flex: 1, minWidth: 0, gap: 3}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}><T v="strong" numberOfLines={1} style={{flexShrink: 1}}>{title}</T><T v="strong">{rupees(total)}</T></View>
      <T v="small">{from}</T>
      <T v="small" tint={tint ?? color.ivory} style={{fontFamily: font.semi}}>{state}</T>
      {children}
    </View>
  );
  if (!receipt) return <View style={style}>{body}</View>;
  return (
    <Tap accessibilityLabel={`${title}, ${rupees(total)}, ${state}. View receipt`} onPress={() => {haptic.tap(); router.push(receiptHref(receipt || ''));}} style={style}>
      {body}<Icon name="right" size={18} tint={color.muted} />
    </Tap>
  );
}
