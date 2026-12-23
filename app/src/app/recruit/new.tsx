import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {useState} from 'react';
import {Alert, Platform, Switch, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {haptic} from '@/lib/haptics';
import {client, gamesQuery, useMe} from '@/lib/queries';
import {cardQuery} from '@/lib/teammates';
import {MAX_POSTS, cap, myPostsQuery, oneLine, paragraphs, ranks, recruitChanged, roles, setFilters, times, useFilters, type PostKind} from '@/lib/recruit';
import {Bone, Button, Choice, Field, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export default function NewTryout() {
  const {bottom} = useSafeAreaInsets();
  const f = useFilters();
  const me = useMe();
  const on = {enabled: !!me.data};
  const games = useQuery(gamesQuery);
  const card = useQuery({...cardQuery, ...on});
  const mine = useQuery({...myPostsQuery, ...on});
  const [kind, setKind] = useState<PostKind>(f.kind);
  const [edits, setEdits] = useState<{game?: string; rankBand?: string; times?: number}>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [headline, setHeadline] = useState('');
  const [schedule, setSchedule] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState('');

  const known = (slug?: string) => games.data?.some(g => g.slug === slug) ? slug : undefined;
  const game = edits.game ?? known(f.game) ?? known(card.data?.card?.game) ?? '';
  const rankBand = edits.rankBand ?? card.data?.card?.rankBand ?? '';
  const mask = edits.times ?? card.data?.card?.times ?? 0;
  const visible = !!card.data?.card?.visible;
  const dirty = !!(picked.length || headline || schedule || note);

  const post = useMutation({
    mutationFn: () => api<{id: string}>('team_post_create', {
      kind, game, roles: picked, rankBand, times: mask, headline: headline.trim(), schedule: schedule.trim(), note: note.trim(), public: open,
    }),
    onSuccess: async () => {
      haptic.success();
      setFilters({kind, game});
      recruitChanged();
      await client.refetchQueries({queryKey: myPostsQuery.queryKey});
      router.dismissTo('/recruit/mine');
    },
    onError: () => haptic.error(),
  });
  function submit() {
    const problem = !game ? 'Choose a game.' : !picked.length ? 'Pick at least one role.' : !rankBand ? 'Pick a rank.' : !mask ? 'Pick at least one play time.'
      : !open && !visible ? 'Turn on public visibility to post without a visible player card.' : '';
    setHint(problem);
    if (problem) haptic.error();
    else post.mutate();
  }
  const cancel = () => !dirty || Platform.OS === 'web' ? router.back() : Alert.alert('Discard this tryout?', 'What you wrote won’t be saved.', [
    {text: 'Keep writing', style: 'cancel'}, {text: 'Discard', style: 'destructive', onPress: () => router.back()},
  ]);
  const group = (title: string, options: [string, string][], chosen: (value: string) => boolean, pick: (value: string) => void) => (
    <View style={{gap: 8}}>
      <T v="small" style={{fontFamily: font.semi}}>{title}</T>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {options.map(([value, label]) => <Choice key={value} on={chosen(value)} label={label} onPress={() => {setHint(''); pick(value);}} />)}
      </View>
    </View>
  );
  const full = !post.isPending && !post.isSuccess && (mine.data?.length ?? 0) >= MAX_POSTS;
  const failed = games.isError ? games : card.isError ? card : null;
  return <>
    <Stack.Screen options={{title: 'New tryout', presentation: 'modal', gestureEnabled: !dirty,
      headerLeft: () => <Tap hitSlop={12} onPress={cancel} style={{minHeight: 36, justifyContent: 'center', paddingHorizontal: 6}}><T>Cancel</T></Tap>}} />
    {me.isSuccess && !me.data ? <Notice title="Sign in to post" text="Find players for your team, or a team to play for." action="Sign in" onPress={() => router.replace('/sign-in')} />
      : failed && !failed.data ? <Notice title="Couldn’t open this" text={failed.error?.message} action="Try again" onPress={() => void failed.refetch()} />
      : !games.data || card.isPending || mine.isPending ? <View style={{padding: edge, gap: 14}}><Bone height={70} /><Bone height={120} /><Bone height={120} /></View>
      : full ? <Notice title="You have 2 active tryouts" text="Close one to make room for another." action="See my tryouts" onPress={() => router.dismissTo('/recruit/mine')} />
      : <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{padding: edge, paddingBottom: Math.max(bottom, 16) + 8, gap: 20}}>
        {group('Post type', [['need_player', 'Need a player'], ['need_team', 'Need a team']], v => v === kind, v => setKind(v as PostKind))}
        {group('Game', games.data.map(g => [g.slug, g.name]), v => v === game, v => setEdits({...edits, game: v}))}
        {group('Roles · pick one or more', roles.map(r => [r, cap(r)]), v => picked.includes(v), v => setPicked(picked.includes(v) ? picked.filter(r => r !== v) : [...picked, v]))}
        {group('Rank', ranks.map(r => [r, cap(r)]), v => v === rankBand, v => setEdits({...edits, rankBand: v}))}
        {group('Play times', times.map((t, i) => [String(1 << i), t]), v => !!(mask & Number(v)), v => setEdits({...edits, times: mask ^ Number(v)}))}
        <Field label="Headline (optional)" value={headline} onChangeText={t => setHeadline(oneLine(t))} maxLength={100} placeholder="Need 1 flex player for scrims" returnKeyType="done" />
        <Field label="Schedule (optional)" value={schedule} onChangeText={t => setSchedule(oneLine(t))} maxLength={80} placeholder="1 PM – 10 PM IST · Mon–Sat" returnKeyType="done" />
        <View style={{gap: 6}}>
          <Field label="Message (optional)" value={note} onChangeText={t => setNote(paragraphs(t))} maxLength={2000} multiline scrollEnabled={false}
            placeholder="Describe your play style, what you need and your team’s achievements." style={{minHeight: 150, textAlignVertical: 'top'}} />
          <T v="small" style={{alignSelf: 'flex-end'}}>{note.length.toLocaleString('en-IN')} / 2,000</T>
        </View>
        <View style={{gap: 6}}>
          <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44}}>
            <T v="strong" style={{flexShrink: 1}}>Show publicly on Explore</T>
            <Switch accessibilityLabel="Show publicly on Explore" value={open} onValueChange={v => {haptic.select(); setHint(''); setOpen(v);}}
              trackColor={{false: '#5c5b58', true: color.yellow}} ios_backgroundColor="#5c5b58" thumbColor={color.ivory} />
          </View>
          <T v="small">{open ? 'Anyone, including guests, can see your username and everything in this post until it expires or you close it. Leave out personal details.'
            : visible ? 'Only signed-in players can see this post.' : 'Posting only to signed-in players needs a visible player card. Turn this on to post without one.'}</T>
        </View>
        <View style={{gap: 10}}>
          <Problem text={hint || post.error?.message} />
          <T v="small" style={{textAlign: 'center'}}>Expires after 14 days · 2 active posts max</T>
          <Button title="Post tryout" icon="arrow" busy={post.isPending} onPress={submit} />
        </View>
      </KeyboardAwareScrollView>}
  </>;
}
