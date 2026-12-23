import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {router, type Href} from 'expo-router';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {saveDraft, size, useDraft, useSellerAction, type Seller, type SellerProfile} from '@/lib/coach-tools';
import {Button, Line, Problem, T, Verified} from '@/ui/kit';
import {color, edge} from '@/ui/theme';
import {Gate, Glyph, HIDDEN, LimitField} from '@/ui/coach-tools/parts';

const STATUS = {none: 'Not applied', pending: 'In review', approved: 'Approved', rejected: 'Not approved'};
function note(p: SellerProfile | null) {
  if (!p) return 'You need a published coach profile first.';
  if (p.status === 'rejected') return HIDDEN;
  if (p.status !== 'approved') return 'Your coach profile is still in review.';
  return {none: 'Pro approval lets you offer match packs.', pending: 'Aegis staff are reviewing your application. Check back here for the answer.',
    approved: 'You can offer match packs.', rejected: 'You can update your proof and apply again.'}[p.pro_status];
}

function Verification({data, p, user}: {data: Seller; p: SellerProfile | null; user: string}) {
  const {bottom} = useSafeAreaInsets();
  const draft = useDraft(user);
  const apply = useSellerAction('pro_apply');
  const status = p?.pro_status ?? 'none', proof = draft.proof ?? p?.proof ?? '';
  const open = p?.status === 'approved' && (status === 'none' || status === 'rejected');
  const title = (left: string, right: string, badge?: boolean) => (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}><T v="strong" accessibilityRole="header" style={{flex: 1}}>{left}</T>{badge && <Verified />}<T tint={color.muted}>{right}</T></View>
  );
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 12}}>
      {title('Account verification', data.accountVerified ? 'Verified' : 'Not verified', data.accountVerified)}
      <T tint={color.muted}>Aegis staff give this badge separately from Pro approval.{data.accountVerified ? '' : ' You can’t request it here.'}</T>
      <Line gap={8} />
      {title(status === 'none' ? 'Apply to be a Pro' : status === 'approved' ? 'Pro status' : 'Pro application', STATUS[status])}
      <T tint={color.muted}>{note(p)}</T>
      {!p && <Button title="Create profile" onPress={() => router.push('/coach-tools/profile' as Href)} />}
      {open && <>
        <LimitField label="Private proof" max={1000} multiline value={proof} onChangeText={t => {apply.reset(); saveDraft(user, {proof: t});}} autoCorrect={false} placeholder="Add your rank, achievements or links to results." error={size(proof) > 1000 ? 'Use up to 1000 characters.' : ''} />
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}><Glyph name="lock" size={18} tint={color.muted} /><T v="small">Only you and Aegis staff can see this proof.</T></View>
        <Problem text={apply.error?.message} />
        <Button title="Submit for Pro review" busy={apply.isPending} disabled={!size(proof) || size(proof) > 1000}
          onPress={() => apply.mutate({username: user, proof: proof.trim()}, {onSuccess: () => saveDraft(user, {proof: undefined})})} />
      </>}
    </KeyboardAwareScrollView>
  );
}

export default function VerificationScreen() {
  return <Gate title="Verification">{(data, me) => <Verification data={data} p={data.application} user={me.username} />}</Gate>;
}
