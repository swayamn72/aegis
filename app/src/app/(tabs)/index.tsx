import {useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View, useWindowDimensions} from 'react-native';
import {availability, duration, fee, gameName, isTonight, money, openSlots} from '@/lib/format';
import {browseQuery, client, gamesQuery, useMe} from '@/lib/queries';
import type {Kind} from '@/lib/types';
import {CoachRow, openCoach, warm} from '@/ui/CoachRow';
import {LatestPosts} from '@/ui/recruit/LatestPosts';
import {TabScreen, usePull} from '@/ui/Screen';
import {AMark, Aegi, Bone, Button, Choice, Icon, Line, Logo, Problem, T, Tap, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

function Heading({title, slant, onAll}: {title: string; slant?: boolean; onAll: () => void}) {
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
      <T v={slant ? 'slant' : 'display'} accessibilityRole="header" style={{flexShrink: 1}}>{title}</T>
      <Tap hitSlop={10} accessibilityLabel={'See all: ' + title} onPress={onAll} style={{flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44}}>
        <T style={{fontFamily: font.medium}}>See all</T><Icon name="out" size={20} />
      </Tap>
    </View>
  );
}

export default function Explore() {
  const {width} = useWindowDimensions();
  const [game, setGame] = useState('');
  const me = useMe();
  const games = useQuery(gamesQuery);
  const pros = useQuery(browseQuery('match_pack', game));
  const coaches = useQuery(browseQuery('session', game));
  const monthly = useQuery(browseQuery('monthly_plan', game));
  const refresh = usePull(() => Promise.all([
    client.refetchQueries({type: 'active'}),
  ]));
  const all = (kind: Kind) => router.push({pathname: '/coaches', params: {kind, game}});

  const found = pros.data?.coaches ?? [];
  const lead = found.find(c => openSlots(c).some(isTonight)) ?? found.find(c => openSlots(c).length) ?? found[0];
  const leadOpen = !!lead && openSlots(lead).length > 0;
  const none = (noun: string) => <T tint={color.muted} style={{paddingVertical: 12}}>{`No ${noun}${game ? ' for ' + gameName(game, games.data) : ''} yet.`}</T>;
  const retry = (q: {error: Error | null; refetch: () => void}) => (
    <View style={{gap: 8, paddingVertical: 8}}><Problem text={q.error?.message} /><Button outline title="Try again" onPress={q.refetch} style={{alignSelf: 'flex-start'}} /></View>
  );

  return (
    <TabScreen refresh={refresh}>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52}}>
        <Logo />
        {me.isSuccess && (me.data
          ? <Tap hitSlop={8} onPress={() => router.navigate('/profile')} style={{maxWidth: width * 0.45}}><T numberOfLines={1} style={{fontFamily: font.semi}}>@{me.data.username}</T></Tap>
          : <Button outline title="Sign in" onPress={() => router.push('/sign-in')} style={{minHeight: 42, paddingHorizontal: 14, borderRadius: 8}} />)}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginHorizontal: -edge, flexGrow: 0}} contentContainerStyle={{gap: 8, paddingHorizontal: edge}}>
        <Choice on={!game} label="All games" onPress={() => setGame('')} />
        {games.data?.map(g => <Choice key={g.slug} on={game === g.slug} label={g.name} onPress={() => setGame(g.slug)} />)}
      </ScrollView>

      <View style={{marginTop: 8}}>
        <View pointerEvents="none" style={{position: 'absolute', right: -edge, top: 22, width: width * 0.56, height: 226}}>
          <View style={{position: 'absolute', right: -14}}><AMark width={width * 0.6} height={222} /></View>
          <View style={{position: 'absolute', right: 6, bottom: 0}}><Aegi who="yellow" size={Math.min(width * 0.5, 220)} /></View>
        </View>
        <Heading slant title="Play with a pro" onAll={() => all('match_pack')} />
        <View style={{minHeight: 208, width: '54%', gap: 12, paddingTop: 8}}>
          {pros.isPending ? <><Bone height={20} style={{width: '80%'}} /><Bone height={52} /><Bone height={50} /></>
            : pros.isError ? retry(pros)
            : !lead ? none('pros')
            : <>
              <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
                <View style={{width: 8, height: 8, borderRadius: 4, backgroundColor: leadOpen ? color.yellow : '#77767a'}} />
                <T style={{fontSize: 15, flexShrink: 1}}>{availability(lead)}</T>
              </View>
              <Tap onPressIn={() => warm(lead.id)} onPress={() => openCoach(lead)} style={{borderLeftWidth: 1, borderColor: color.line, paddingLeft: 12}}>
                <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                  <T v="title" numberOfLines={1} style={{flexShrink: 1}}>{lead.tag}</T>{lead.verified && <Verified />}
                </View>
                <T v="small">{[gameName(lead.offer_game, games.data), duration(lead.units)].filter(Boolean).join(' · ')}</T>
              </Tap>
              <Button title={(leadOpen ? 'Book ' : 'View · ') + money(lead.price + fee(lead.price, pros.data!.fees.player))} onPress={() => openCoach(lead)} />
            </>}
          {!!monthly.data?.coaches.length && (
            <Tap onPress={() => all('monthly_plan')} style={{flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44}}>
              <T style={{fontFamily: font.medium, textDecorationLine: 'underline'}}>Monthly plans</T><Icon name="out" size={20} />
            </Tap>
          )}
        </View>
      </View>

      <Line />
      <View>
        <Heading title="Find a coach" onAll={() => all('session')} />
        {coaches.isPending ? <View style={{gap: 10}}><Bone height={76} /><Bone height={76} /><Bone height={76} /></View>
          : coaches.isError ? retry(coaches)
          : !coaches.data.coaches.length ? none('coaches')
          : coaches.data.coaches.slice(0, 8).map(c => <CoachRow key={c.id} coach={c} kind="session" percent={coaches.data.fees.player} />)}
      </View>
      <LatestPosts game={game} />
    </TabScreen>
  );
}
