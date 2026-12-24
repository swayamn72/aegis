import {useMutation} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ApiError, api} from '@/lib/api';
import {profileText, refreshSeller, saveDraft, textConflicts, textProblems, useDraft, type Seller, type SellerProfile} from '@/lib/coach-tools';
import {nowSeconds} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {Face} from '@/ui/Face';
import {AMark, Button, Icon, Line, Problem, T, Verified} from '@/ui/kit';
import {color, edge} from '@/ui/theme';
import {Gate} from '@/ui/coach-tools/parts';

function Preview({data, p, user}: {data: Seller; p: SellerProfile | null; user: string}) {
  const {bottom} = useSafeAreaInsets();
  const draft = useDraft(user);
  const text = profileText(p, draft);
  const send = useMutation({
    // Only the text changes here. Published times are sent back as they are.
    mutationFn: () => api<{status: string}>('apply', {...text, username: user, slots: (p?.slots ?? []).filter(s => s > nowSeconds()), profileRevision: data.profileRevision}),
    onSuccess: async () => {
      haptic.success();
      await refreshSeller();
      saveDraft(user, {text: undefined, textBase: undefined});
      router.dismissTo('/coach-tools' as Href);
    },
    onError: error => {
      haptic.error();
      if (error instanceof ApiError && error.status === 409) void refreshSeller();
    },
  });
  const clash = !send.isPending && !send.isSuccess && textConflicts(p, draft).length > 0;
  const stale = send.error instanceof ApiError && send.error.status === 409;
  return (
    <View style={{flex: 1}}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 24, gap: 14}}>
        <T v="small">This is what players will see.</T>
        <View style={{minHeight: 176, justifyContent: 'center'}}>
          <View pointerEvents="none" style={{position: 'absolute', right: -edge, top: 0}}><AMark width={190} height={174} /><View style={{position: 'absolute', right: 16, bottom: 4}}><Face name={user} size={146} /></View></View>
          <View style={{width: '58%', gap: 4}}>
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}><T v="slant" accessibilityRole="header" adjustsFontSizeToFit minimumFontScale={0.5} numberOfLines={1} style={{fontSize: 48, lineHeight: 52, flexShrink: 1}}>{user}</T>{data.accountVerified && <Verified size={20} />}</View>
            <T v="strong">{text.game.trim()}</T><T tint={color.muted}>{[text.achievement, text.specialty].map(t => t.trim()).filter(Boolean).join(' · ')}</T>
          </View>
        </View>
        <View style={{flexDirection: 'row', gap: 10, alignItems: 'center'}}><Icon name="chat" size={20} /><T style={{flex: 1}}>{text.language.trim()}</T></View>
        <T>{text.bio.trim()}</T>
        <Line />
        <T v="small">{p ? 'Your offers, open times and confirmed bookings stay the same.' : 'After publishing, add an offer and your open times so players can book you.'}</T>
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line}}>
        <Problem text={clash ? 'This profile changed on another device. Go back to compare.' : stale ? 'Your profile changed on another device. We loaded the latest. Check it and publish again.' : send.error?.message} />
        <Button title="Publish profile" busy={send.isPending} disabled={clash || Object.values(textProblems(text)).some(Boolean)} onPress={() => send.mutate()} />
      </View>
    </View>
  );
}

export default function PreviewScreen() {
  return <Gate title="Check your profile">{(data, me) => <Preview data={data} p={data.application} user={me.username} />}</Gate>;
}
