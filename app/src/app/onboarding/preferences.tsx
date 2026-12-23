import {Stack, router, type Href} from 'expo-router';
import {useEffect, useState} from 'react';
import {ScrollView, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {savePicks, setMuted, useOnboarding} from '@/lib/onboarding';
import {useMe} from '@/lib/queries';
import {Group, Row} from '@/ui/account/parts';
import {T} from '@/ui/kit';
import type {Mood} from '@/ui/mascot/Mascot';
import {cast} from '@/ui/mascot/characters';
import {color, edge} from '@/ui/theme';
import {goals} from '@/ui/onboarding/content';
import {Bubble, Go, Scene} from '@/ui/onboarding/parts';
import {openSounds, play} from '@/ui/onboarding/sound';
import {CompanionOptions, GameOptions, GoalOptions} from '@/ui/onboarding/steps';

const go = (to: string) => router.push(to as Href);
const Heading = ({text}: {text: string}) => <T v="slant" accessibilityRole="header" style={{fontSize: 30, lineHeight: 34, marginTop: 16}}>{text}</T>;

/** Everything the intro asked, saved on this phone as soon as it is tapped. */
export default function Preferences() {
  const {picks, muted, status} = useOnboarding();
  const {width} = useWindowDimensions();
  const {bottom} = useSafeAreaInsets();
  const me = useMe().data;
  const [act, setAct] = useState<{mood: Mood; beat: number}>({mood: 'wave', beat: 0});
  useEffect(openSounds, []);
  if (status !== 'ready') return <Stack.Screen options={{title: 'Your Aegi and picks'}} />;
  const {goal, game} = picks;
  const who = picks.companion ?? (goal ? goals[goal].buddy : 'mint');
  const column = Math.min(width, 600) - edge * 2;
  const compact = width < 371;
  const cheer = () => {play('pick'); setAct(a => ({mood: 'cheer', beat: a.beat + 1}));};
  return <>
    <Stack.Screen options={{title: 'Your Aegi and picks'}} />
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{width: column, alignSelf: 'center', paddingBottom: bottom + 32, gap: 14}}>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, marginLeft: -10, marginVertical: 8}}>
        <Scene who={who} size={column * 0.5} mood={act.mood} beat={act.beat} />
        <Bubble tail="left" title={act.beat ? cast[who].line : `I’m ${cast[who].name}!`} text={act.beat ? cast[who].hint : `${cast[who].trait}, right here on this phone.`} style={{flexShrink: 1, maxWidth: 270}} />
      </View>
      <CompanionOptions compact={compact} wide={false} value={who} onPick={companion => {savePicks({companion}); cheer();}} />
      {me?.adult && <Group note="Your Aegi here guides you on this phone. Other players see your account mascot, which stays the same."><Row title="Change account mascot" onPress={() => go('/account/player-profile')} /></Group>}
      <Heading text="Your goal" />
      <GoalOptions compact={compact} wide={false} value={goal} onPick={next => {savePicks({goal: next}); play('pick');}} />
      <Heading text="Your game" />
      <GameOptions compact={compact} wide={false} value={game} onPick={(slug, name) => {savePicks({game: slug, gameName: slug ? name : ''}); play('pick');}} />
      {goal && <View style={{flexDirection: 'row', marginTop: 14}}><Go title="See my picks" onPress={() => router.push({pathname: '/coaches', params: {kind: goal, game: game ?? ''}})} /></View>}
      <Group>
        <Row title="Sound effects" value={muted ? 'Off' : 'On'} onPress={() => {setMuted(!muted); play('pick');}} />
        <Row title="Replay the intro" onPress={() => go('/onboarding?replay=1')} />
      </Group>
      <T v="small" tint={color.dim} style={{textAlign: 'center'}}>Saved on this phone.</T>
    </ScrollView>
  </>;
}
