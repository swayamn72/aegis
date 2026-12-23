import {useState} from 'react';
import {View} from 'react-native';
import {letters, otherSide, useAct, type Order} from '@/lib/booking';
import {when} from '@/lib/format';
import {Button, Problem, T} from '@/ui/kit';
import {color, font} from '@/ui/theme';
import {Area, Panel, Stars} from './parts';

export function Reviews({r}: {r: Order}) {
  const other = otherSide(r);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState('');
  const save = useAct<void>('review', () => ({id: r.id, rating, text: text.trim()}));
  function submit() {
    if (!rating) return setWrong('Choose a rating from 1 to 5 stars.');
    if (letters(text) > 600) return setWrong('Enter up to 600 characters.');
    setWrong('');
    save.mutate();
  }
  const deadline = r.reviewDeadline ? when(r.reviewDeadline) : '';
  if (r.canReview && !r.myReview) {
    return (
      <View style={{gap: 12}}>
        <T v="title" accessibilityRole="header">Rate {other}</T>
        <Stars value={rating} onChange={n => {setRating(n); setWrong('');}} />
        <Area label="Comment (optional)" max={600} value={text} onChangeText={setText} />
        <T v="small">{r.incoming
          ? `Reviews stay hidden until you both review, or until ${deadline}. Your comment is shared with ${other}. Other coaches see only their average and review count.`
          : `Your tag, rating and comment appear on ${other}’s profile once you both review, or on ${deadline}.`} You can review once.</T>
        <Problem text={wrong || save.error?.message} />
        <Button title="Submit review" busy={save.isPending} onPress={submit} />
      </View>
    );
  }
  const shown = [['Your review', r.myReview], [other + '’s review', r.theirReview]] as const;
  if (!r.myReview && !r.theirReview) return r.status === 'completed' ? <T v="small">Reviews are closed for this booking.</T> : null;
  return (
    <Panel>
      {shown.map(([name, review]) => review && (
        <View key={name} style={{gap: 2}}>
          <T style={{fontFamily: font.semi}}>{name} <T tint={color.yellow} accessibilityLabel={review.rating + ' out of 5 stars'}>{'★'.repeat(review.rating)}</T></T>
          {!!review.text && <T tint={color.muted}>{review.text}</T>}
        </View>
      ))}
      {r.myReview && r.myReview.revealedAt == null && <T v="small">Your review is saved. Reviews appear when both of you have written one, or on {deadline}.</T>}
    </Panel>
  );
}
