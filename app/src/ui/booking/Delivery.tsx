import {router} from 'expo-router';
import {useState} from 'react';
import {Linking, View} from 'react-native';
import {DAY, ask, canReplace, failure, hasProposal, isReview, otherSide, unitNoun, useUnit, type Order} from '@/lib/booking';
import {when} from '@/lib/format';
import {Button, Field, Problem, T} from '@/ui/kit';
import {color} from '@/ui/theme';
import {Fact, Glyph, Heading, Panel, TextLink} from './parts';

export const Recording = ({url}: {url: string}) => (
  <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
    <Glyph name="link" /><View style={{flex: 1}}><TextLink title="Watch the recording" onPress={() => void Linking.openURL(url).catch(() => {})} />
      <T v="small" numberOfLines={1} selectable>{url}</T></View>
  </View>
);

/** What happens next on an accepted booking. */
export function Delivery({r, now}: {r: Order; now: number}) {
  return isReview(r) ? <Gameplay r={r} now={now} /> : <Schedule r={r} now={now} />;
}

function Schedule({r, now}: {r: Order; now: number}) {
  const unit = useUnit(r);
  const other = otherSide(r), noun = unitNoun(r), seller = r.incoming;
  const op = unit.isPending ? unit.variables?.op : undefined;
  const started = r.slot != null && r.slot <= now;
  const missed = canReplace(r, now);
  const mine = seller ? r.seller_done : r.player_done;
  const confirms = [['Player', r.player_done], [r.offer_kind === 'match_pack' ? 'Pro' : 'Coach', r.seller_done]] as const;
  const number = `${noun} ${Math.min(r.units_done + 1, r.units_total)} of ${r.units_total}`;
  const done = () => ask(noun === 'match' ? 'Did you play this match?' : 'Is this session done?', `It counts once ${other} confirms too. You can’t undo this.`,
    'Yes, confirm', () => unit.mutate({op: 'done'}), false);
  const release = () => ask('Cancel this time?', `Your booking stays open, and you and ${other} can agree on a new time.`, 'Cancel time', () => unit.mutate({op: 'cancel'}));
  return (
    <Panel>
      {started ? <>
        <Heading title={number} text={`You and ${other} both need to confirm.`} />
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 16}}>
          {confirms.map(([who, yes]) => (
            <View key={who} style={{flexDirection: 'row', gap: 8, alignItems: 'center'}}>
              <Glyph name={yes ? 'check' : 'clock'} size={20} tint={yes ? color.yellow : color.muted} /><T>{who} · {yes ? 'Confirmed' : 'Waiting'}</T>
            </View>
          ))}
        </View>
        {!mine && <Button title={noun === 'match' ? 'Match played' : 'Session done'} busy={op === 'done'} disabled={unit.isPending} onPress={done} />}
      </> : r.slot != null ? <>
        <Heading title={'Next ' + noun} />
        <Fact icon="calendar">{when(r.slot)}</Fact>
        {!r.paid && (r.slot >= now + DAY
          ? <><T v="small">You can cancel this time and pick another until 24 hours before it starts.</T>
            <Button outline title="Cancel time" busy={op === 'cancel'} disabled={unit.isPending} onPress={release} /></>
          : <T v="small">It starts in less than 24 hours, so this time can’t be cancelled. Message {other} if something comes up.</T>)}
      </> : <Heading title={'Next ' + noun} text={hasProposal(r, now) ? undefined : `Suggest a time. It’s set once ${other} accepts.`} />}
      {(r.slot == null || missed) && (hasProposal(r, now) ? <>
        <Fact icon="calendar" tint={color.yellow}>{(r.proposed_by_seller === seller ? 'You proposed ' : other + ' proposed ') + when(r.proposal ?? 0)}</Fact>
        {missed && <T v="small">Accepting replaces the old time and clears confirmations for it.</T>}
        {r.proposed_by_seller !== seller && <Button title="Accept time" busy={op === 'accept'} disabled={unit.isPending} onPress={() => unit.mutate({op: 'accept'})} />}
        <Button outline title={r.proposed_by_seller === seller ? 'Withdraw proposal' : 'Decline time'} busy={op === 'dismiss'} disabled={unit.isPending}
          onPress={() => unit.mutate({op: 'dismiss'})} />
      </> : <>
        {missed && <T v="small">Missed it? Pick a new time. It changes only if {other} accepts.</T>}
        <Button outline={missed} title={missed ? 'Propose new time' : 'Propose a time'} disabled={unit.isPending}
          onPress={() => router.push({pathname: '/booking/time', params: {id: r.id}})} />
      </>)}
      <Problem text={failure(unit.error)} />
    </Panel>
  );
}

function Gameplay({r, now}: {r: Order; now: number}) {
  const unit = useUnit(r, () => setLink(''));
  const [link, setLink] = useState('');
  const [wrong, setWrong] = useState('');
  const seller = r.incoming, other = otherSide(r);
  const overdue = !r.feedback && (r.due ?? 0) < now;
  const days = r.turnaround_days === 1 ? '1 day' : r.turnaround_days + ' days';
  function submit() {
    if (!/^https:\/\/\S+$/i.test(link.trim())) return setWrong('Enter an HTTPS recording link.');
    setWrong('');
    unit.mutate({op: 'submit', recording: link.trim()});
  }
  const last = r.units_total - r.units_done === 1;
  if (!r.recording) {
    return (
      <Panel>
        <Heading title={seller ? 'Waiting for the recording' : 'Share your gameplay'} text={`Feedback is due within ${days} of sending it.`} />
        {!seller && <>
          <Field label="Recording link" value={link} onChangeText={text => {setLink(text); setWrong('');}} placeholder="https://…" keyboardType="url" inputMode="url"
            autoCapitalize="none" autoCorrect={false} maxLength={512} returnKeyType="send" onSubmitEditing={submit} />
          <T v="small">Use YouTube, Twitch or a Google Drive file. Only you and {other} can see the link here. Check who can open the video before sending.</T>
          <Problem text={wrong || failure(unit.error)} />
          <Button title="Send recording" busy={unit.isPending} onPress={submit} />
        </>}
      </Panel>
    );
  }
  return (
    <Panel>
      <Heading title={r.feedback ? 'Coach feedback' : seller ? 'Review the recording' : 'Recording sent'}
        text={r.feedback ? seller ? `Delivered. Waiting for ${other} to confirm.` : 'Read it, then confirm you got it.' : overdue ? 'Feedback is overdue.' : 'Feedback due ' + when(r.due ?? 0)} />
      <Recording url={r.recording} />
      {r.feedback && <T selectable>{r.feedback}</T>}
      <Problem text={failure(unit.error)} />
      {r.feedback ? !seller && <Button title="Confirm receipt" busy={unit.isPending}
          onPress={() => ask('Confirm you got this feedback?', 'This review then counts as delivered. You can’t undo this.', 'Confirm', () => unit.mutate({op: 'confirm'}), false)} />
        : overdue ? !seller && !r.paid && <Button outline title="Cancel overdue review" busy={unit.isPending}
            onPress={() => ask('Cancel this review?', last ? 'This ends the booking.' : 'You can send another recording afterwards.', 'Cancel review', () => unit.mutate({op: 'cancel'}))} />
        : seller && <Button title="Write feedback" onPress={() => router.push({pathname: '/booking/feedback', params: {id: r.id}})} />}
    </Panel>
  );
}
