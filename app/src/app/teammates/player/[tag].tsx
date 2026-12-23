import {useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import * as Linking from 'expo-linking';
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ApiError} from '@/lib/api';
import {mascotFor} from '@/lib/format';
import {gamesQuery, useMe} from '@/lib/queries';
import {
  cardGame, cardQuery, currentMatch, invitesQuery, joinTimes, maskTimes, matchesQuery, openCard, openConnect, openRequests, openSafety, openTeamChat,
  playerQuery, profileUrl, refreshTeam, roleRank, sharedTimes, sites, teamChatsQuery, title, type Player, type Site,
} from '@/lib/teammates';
import {usePull} from '@/ui/Screen';
import {AMark, Aegi, Bone, Button, Icon, Notice, T, Tap} from '@/ui/kit';
import {Breakdown, Glyph, Private} from '@/ui/teammates/parts';
import {color, edge, font} from '@/ui/theme';

function Action({p, post, kind}: {p: Player; post?: string; kind?: string}) {
  const mine = useQuery(cardQuery), games = useQuery(gamesQuery).data;
  const invites = useQuery(invitesQuery), chats = useQuery(teamChatsQuery);
  const same = (x: {tag: string}) => x.tag === p.tag;
  const yellow = {backgroundColor: color.yellow};
  if (!invites.data || !chats.data || !mine.data) {
    const failed = invites.error ?? chats.error ?? mine.error;
    return failed ? <Button outline title="Try again" onPress={() => void refreshTeam()} /> : <Bone height={52} />;
  }
  const card = mine.data.card;
  const chat = chats.data.find(same);
  if (chat) return <Button title="Open chat" style={yellow} onPress={() => openTeamChat(chat.id, chat.tag)} />;
  if (invites.data.incoming.some(same)) return <Button title="Review request" style={yellow} onPress={openRequests} />;
  if (invites.data.outgoing.some(same)) return <><T v="strong" style={{textAlign: 'center'}}>Waiting for their reply</T><Private text="Chat opens after they accept." /></>;
  // A public tryout is open to everyone. Anything else needs two visible cards for the same game.
  if (!post && !card?.visible) return <Button outline title={card ? 'Show your card to connect' : 'Create a card to connect'} onPress={openCard} />;
  if (!post && card && games && cardGame(card, games) !== p.game) return <T v="small" style={{textAlign: 'center'}}>Your card is for {cardGame(card, games)}. Switch it to {p.game} to connect.</T>;
  return <>
    <Button title={!post ? 'Connect' : kind === 'need_team' ? 'Invite to tryout' : 'Apply for tryout'} style={yellow} onPress={() => openConnect({tag: p.tag, detail: `${p.game} · ${title(p.role)}`, post, kind})} />
    <Private text="Chat opens after they accept." />
  </>;
}

export default function PlayerProfile() {
  const {tag, post, kind} = useLocalSearchParams<{tag: string; post?: string; kind?: string}>();
  const {bottom} = useSafeAreaInsets();
  const me = useMe();
  const q = useQuery({...playerQuery(tag), enabled: !!me.data});
  const card = useQuery({...cardQuery, enabled: !!me.data}).data?.card;
  const games = useQuery(gamesQuery).data;
  const matches = useQuery({...matchesQuery, enabled: !!card?.visible});
  const [open, setOpen] = useState(false);
  const refresh = usePull(refreshTeam);
  const p = q.data;
  const match = p && card && cardGame(card, games) === p.game ? currentMatch(p, matches.data) : undefined;
  const shared = match ? sharedTimes(match) : '';
  const report = <Tap onPress={() => openSafety({name: '@' + (p?.tag ?? tag), tag: p?.tag ?? tag, leave: '1'})} style={{minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 16}}>
    <T style={{fontFamily: font.semi}}>Report or block</T></Tap>;
  const header = <Stack.Screen options={{title: 'Player card'}} />;
  if (me.isSuccess && !me.data) return <>{header}<Notice title="Player cards are private" text="Sign in to see other players." action="Sign in" onPress={() => router.push('/sign-in')} /></>;
  if (!p) return <>{header}{q.isError
    ? <><Notice title="Couldn’t open this card" text={q.error.message} {...(!(q.error instanceof ApiError && q.error.status === 404) && {action: 'Try again', onPress: () => void q.refetch()})} />{report}</>
    : <View style={{padding: edge, gap: 16}}><Bone height={170} /><Bone height={90} /><Bone height={150} /></View>}</>;
  const links = (Object.keys(sites) as Site[]).flatMap(k => {
    const url = profileUrl(k, p.links[k]);
    return url ? [{k, url}] : [];
  });
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: Math.max(bottom, 24), gap: 18}}>
      {header}
      <View style={{flexDirection: 'row', alignItems: 'center', minHeight: 170}}>
        <View style={{position: 'absolute', right: 0, top: 4}}><AMark width={190} height={160} /></View>
        <View style={{flex: 1, minWidth: 0}}>
          <T v="slant" accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={{fontSize: 46, lineHeight: 52}}>@{p.tag}</T>
          <T v="strong">{p.game}</T><T tint={color.muted}>{roleRank(p)}</T>
        </View>
        <Aegi who={mascotFor(p.tag)} size={150} />
      </View>
      {match && <View style={{borderTopWidth: 1, borderBottomWidth: 1, borderColor: color.line, paddingVertical: 12, gap: 8}}>
        <Tap accessibilityLabel={`${match.score}% match. How you match`} accessibilityState={{expanded: open}} onPress={() => setOpen(!open)} style={{flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44}}>
          <T v="slant" tint={color.yellow}>{match.score}%</T><T v="title" style={{flex: 1}}>match</T>
          <T v="small" tint={color.ivory}>How you match</T><View style={{transform: [{rotate: open ? '180deg' : '0deg'}]}}><Glyph name="down" size={18} /></View>
        </Tap>
        <View style={{flexDirection: 'row', gap: 8, alignItems: 'center'}}><Icon name="clock" size={18} tint={color.muted} />
          <T v="small">{shared ? 'You both play ' + shared.toLowerCase() : 'No shared play times'}</T></View>
        {open && <Breakdown match={match} />}
      </View>}
      <View>
        <T v="title" accessibilityRole="header">Play style</T>
        {([[<Icon key="i" name="clock" />, 'Play times', joinTimes(maskTimes(p.times))], [<Icon key="i" name="game" />, 'Vibe', title(p.vibe)], [<Glyph key="i" name="mic" />, 'Voice chat', p.voice ? 'On' : 'Off']] as const).map(([icon, label, value]) => (
          <View key={label} accessible accessibilityLabel={label + ', ' + value} style={{flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line}}>
            {icon}<T tint={color.muted}>{label}</T><T style={{flex: 1, textAlign: 'right'}}>{value}</T>
          </View>))}
      </View>
      {p.achievements.length > 0 && <View style={{gap: 8}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}><Glyph name="trophy" /><T v="title" accessibilityRole="header" style={{flex: 1}}>Achievements</T><T v="small">Added by player</T></View>
        {p.achievements.map((a, i) => <T key={i} style={{paddingLeft: 32}}>{a}</T>)}
      </View>}
      {links.length > 0 && <View style={{flexDirection: 'row', flexWrap: 'wrap', columnGap: 22}}>
        {links.map(({k, url}) => <Tap key={k} accessibilityRole="link" onPress={() => {Linking.openURL(url).catch(() => {});}} style={{flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44}}>
          <T style={{fontFamily: font.semi}}>{sites[k]}</T><Icon name="out" size={16} /></Tap>)}
      </View>}
      <View style={{gap: 12, alignItems: 'stretch'}}><Action p={p} post={post} kind={kind} />{report}</View>
    </ScrollView>
  );
}
