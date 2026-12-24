import {useQuery} from '@tanstack/react-query';
import {router, useFocusEffect, type Href} from 'expo-router';
import {useCallback, useEffect, useRef, useState, type ComponentRef} from 'react';
import {AccessibilityInfo, BackHandler, Platform, ScrollView, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';
import {saveMascot} from '@/lib/faces';
import {haptic} from '@/lib/haptics';
import {finish, saveDraft, setMuted, skip, useOnboarding, type Draft} from '@/lib/onboarding';
import {gamesQuery, useMe} from '@/lib/queries';
import {Logo, Tap} from '@/ui/kit';
import type {Mood} from '@/ui/mascot/Mascot';
import {cast} from '@/ui/mascot/characters';
import {color} from '@/ui/theme';
import {gameLook, goals, pickedGame} from './content';
import {Confetti, Enter} from './motion';
import {Back, Bubble, Glyph, Go, Meter, Quiet, Scene, Title} from './parts';
import {usePlan} from './plan';
import {openSounds, play} from './sound';
import {CompanionOptions, GameOptions, GoalOptions, Reveal, WarmUp, type Check} from './steps';

const home = () => router.dismissTo('/');
const titles = [['What’s your', 'goal?'], ['Pick your', 'game'], ['Pick your', 'Aegi'], ['Make the', 'call'], ['Your first', 'session']] as const;

export function Flow({again, welcome}: {again: boolean; welcome: boolean}) {
  // Finishing marks onboarding as done, which must not change this run half way.
  const [replay] = useState(again);
  const saved = useOnboarding();
  const {width, height: full} = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [draft, setDraft] = useState<Draft>(() => !replay && saved.draft ? saved.draft : {...saved.picks, step: 0, solved: false});
  const [from, setFrom] = useState(24);
  const [answer, setAnswer] = useState<number | null>(() => draft.solved && draft.goal ? goals[draft.goal].best : null);
  const [check, setCheck] = useState<Check>(draft.solved ? 'right' : 'open');
  const [touched, setTouched] = useState(false);
  const [act, setAct] = useState<{mood: Mood; beat: number}>({mood: 'wave', beat: 0});
  const [party, setParty] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const leaving = useRef(false);
  const me = useMe().data;
  const signedIn = !!me;
  // The Aegi they picked is the one other players see.
  const wear = () => {if (me?.adult && draft.companion) saveMascot(draft.companion).catch(() => {});};
  useQuery(gamesQuery);

  const {step, goal, game} = draft;
  const g = goal && goals[goal];
  const plan = usePlan(goal, game ?? '', draft.gameName, step >= 2);
  useEffect(openSounds, []);

  const change = (next: Partial<Draft>) => {
    const now = {...draft, ...next};
    setDraft(now);
    saveDraft(now);
  };
  const react = (mood: Mood) => setAct(a => ({mood, beat: a.beat + 1}));
  const go = (to: number, extra: Partial<Draft> = {}) => {
    setFrom(to > step ? 26 : -26);
    setTouched(false);
    change({step: to, ...extra});
    scroll.current?.scrollTo({y: 0, animated: false});
    if (to < step) return react('think');
    play(to === 4 ? 'ready' : 'step');
    if (to === 4) {
      haptic.success();
      setParty(n => n + 1);
    }
    react(to === 4 ? 'cheer' : to === 3 ? 'think' : 'wave');
  };
  const leave = (to: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    to();
  };
  const explore = () => leave(() => {
    skip(draft, !signedIn);
    wear();
    if (replay && router.canGoBack()) router.back();
    else home();
  });
  const signIn = () => leave(() => {
    // They may turn out to need a new account, which starts with the onboarding.
    skip(draft, false);
    home();
    router.push('/sign-in');
  });
  const done = () => leave(() => {
    haptic.success();
    finish(draft, !signedIn);
    wear();
    if (!plan || plan.action === 'Look around') return home();
    router.replace({pathname: '/coaches', params: {kind: plan.kind, game: plan.game}} as Href);
  });
  const back = () => go(step - 1);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step > 0) back();
      else if (replay) return false;
      else BackHandler.exitApp();
      return true;
    });
    return () => sub.remove();
  }, [step, draft, replay]));

  const who = step < 2 ? g ? g.buddy : 'mint' : draft.companion ?? g?.buddy ?? 'mint';
  const buddy = cast[who];
  const [title, text] =
    step === 0 ? touched && g ? [g.line, g.hint] : ['Hey, I’m Aegi!', 'I’ll help you find a session.']
    : step === 1 ? game === null ? ['What are we playing?', 'Pick one and I’ll warm up.'] : [gameLook(game).line, game ? `${pickedGame(draft)} it is.` : 'We’ll look across every game.']
    : step === 2 ? touched ? [buddy.line, buddy.hint] : [`I’m ${buddy.name}!`, 'Take me along, or meet the others.']
    : step === 3 ? check === 'right' ? ['Nice call!', g?.why ?? ''] : check === 'almost' ? ['Almost!', g?.retry ?? ''] : answer === null ? ['One quick play!', 'Try as many times as you like.'] : ['Ooh, good thinking.', 'Lock it in when you’re ready.']
    : ['You’re ready!', 'Here’s what to try in your first session.'];
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(`${title} ${text}`, {queue: true});
  }, [title, text]);

  const wide = width >= 850;
  const height = full - inset.top - inset.bottom;
  const compact = !wide && (height < 740 || width < 371);
  const side = compact ? 16 : 20;
  const column = Math.min(width, wide ? 1330 : 600) - side * 2;
  const reveal = step === 4;
  const stage = wide ? Math.min(column * 0.42, height * 0.52, 470)
    : reveal ? Math.min(column * 0.66, height * (compact ? 0.21 : 0.265))
    : Math.min(column * (step === 2 ? 0.56 : 0.5), height * (step === 2 ? compact ? 0.24 : 0.27 : compact ? 0.215 : 0.235));
  const look = {compact, wide, from};

  const talk = <Bubble title={title} text={text} tail={wide || reveal ? 'down' : 'left'} large={wide} style={wide || reveal ? {maxWidth: '94%'} : {flexShrink: 1, maxWidth: 270}} />;
  const guide = wide || reveal
    ? <View style={{alignItems: 'center', gap: wide ? 22 : 14, marginTop: reveal && !wide ? 8 : 0}}>{talk}<Scene who={who} size={stage} mood={act.mood} beat={act.beat} /></View>
    : <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, marginLeft: -10, marginVertical: compact ? 2 : 10}}>
      <Scene who={who} size={stage} mood={act.mood} beat={act.beat} />{talk}</View>;

  const question = (
    <Enter key={step} from={from} style={{gap: compact ? 13 : wide ? 26 : 20}}>
      <Title lead={titles[step][0]} accent={titles[step][1]} center={reveal && !wide} size={wide ? Math.min(66, width * 0.046) : compact ? 34 : Math.min(48, width * 0.106)} />
      {step === 0 && <GoalOptions {...look} value={goal} onPick={to => {
        play('pick');
        setTouched(true);
        // A new goal brings its own Aegi and warm-up, unless the player chose their Aegi already.
        const own = draft.companion && (!g || draft.companion !== g.buddy);
        if (to !== goal) {
          setAnswer(null);
          setCheck('open');
        }
        change({goal: to, solved: to === goal && draft.solved, companion: own ? draft.companion : goals[to].buddy});
        react('cheer');
      }} />}
      {step === 1 && <GameOptions {...look} value={game} onPick={(slug, name) => {
        play('pick');
        change({game: slug, gameName: slug ? name : ''});
        react('cheer');
      }} />}
      {step === 2 && <CompanionOptions {...look} value={who} onPick={to => {
        play('pick');
        setTouched(true);
        change({companion: to});
        react('cheer');
      }} />}
      {step === 3 && goal && <WarmUp {...look} goal={goal} answer={answer} check={check} onPick={to => {
        play('pick');
        setAnswer(to);
        setCheck('open');
        react('think');
      }} />}
      {reveal && goal && <Reveal {...look} picks={{...draft, goal, companion: who}} plan={plan} solved={draft.solved} />}
    </Enter>
  );

  const answered = () => {
    if (!g || answer === null) return;
    if (check === 'right') return go(4);
    if (check === 'almost') {
      setAnswer(null);
      setCheck('open');
      return react('wave');
    }
    if (answer !== g.best) {
      setCheck('almost');
      play('retry');
      return react('oops');
    }
    setCheck('right');
    change({solved: true});
    play('win');
    haptic.success();
    setParty(n => n + 1);
    react('cheer');
  };
  const primary = [
    <Go key="0" small={compact} title="Continue" disabled={!goal} onPress={() => go(1)} />,
    <Go key="1" small={compact} title="Continue" disabled={game === null} onPress={() => go(2, {companion: draft.companion ?? who})} />,
    <Go key="2" small={compact} title="Try a warm-up" onPress={() => go(3, {companion: who})} />,
    <Go key="3" small={compact} disabled={answer === null} onPress={answered} tone={check === 'open' ? 'yellow' : check} icon={check === 'almost' ? 'again' : 'arrow'}
      title={check === 'right' ? 'See my session' : check === 'almost' ? 'Try again' : 'Check answer'} />,
    <Go key="4" small={compact} title={plan?.action ?? 'See my picks'} onPress={done} />,
  ][step];
  const footer = (
    <View style={{gap: compact ? 0 : 4, paddingTop: wide ? 26 : 6}}>
      <View style={{flexDirection: 'row', gap: 14}}>{step > 0 && <Back small={compact} onPress={back} />}{primary}</View>
      {step === 0 ? signedIn || replay ? null : <Quiet title="I already have an account" onPress={signIn} />
        : step === 2 ? <Quiet title="Skip the warm-up" onPress={() => go(4, {companion: who})} />
        : step === 3 ? check === 'right' ? <View style={{height: 44}} /> : <Quiet title="Skip the warm-up" onPress={() => go(4)} />
        : step === 4 && plan?.action !== 'Look around' ? <Quiet title="Just look around" onPress={() => leave(() => {finish(draft, !signedIn); wear(); home();})} /> : null}
    </View>
  );

  return (
    <View style={{flex: 1, backgroundColor: color.ink, paddingTop: inset.top + (wide ? 26 : 6), paddingBottom: Math.max(inset.bottom, wide ? 24 : 12)}}>
      <View style={{width: column, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: compact ? 12 : 18, minHeight: 48, zIndex: 2}}>
        <View style={wide ? {flex: 1} : null}><Logo width={wide ? 116 : compact ? 74 : 84} /></View>
        <View style={wide ? {width: 420} : {flex: 1}}>{!reveal && <Meter at={step + 1} of={4} />}</View>
        <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, ...(wide && {flex: 1})}}>
          <Tap accessibilityLabel="Sound effects" accessibilityRole="switch" accessibilityState={{checked: !saved.muted}} aria-checked={!saved.muted} style={{width: 44, height: 44, alignItems: 'center', justifyContent: 'center'}}
            onPress={() => {haptic.select(); setMuted(!saved.muted); play('pick');}}>
            <Glyph name={saved.muted ? 'mute' : 'loud'} size={21} tint={saved.muted ? color.dim : color.ivory} weight={2} />
          </Tap>
          {!reveal && <Quiet title={replay && !welcome ? 'Close' : 'Skip'} tint={color.muted} onPress={explore} />}
        </View>
      </View>
      {wide ? (
        <View style={{flex: 1, width: column, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: column * 0.05}}>
          <View style={{flex: 46, alignItems: 'center'}}>{guide}</View>
          <View style={{flex: 48, height: '100%', justifyContent: 'center', alignItems: 'center'}}>
            <ScrollView ref={scroll} style={{width: '100%', maxWidth: 548, flexGrow: 0, flexShrink: 1}} showsVerticalScrollIndicator={false} contentContainerStyle={{padding: 4}}>{question}</ScrollView>
            <View style={{width: '100%', maxWidth: 548, paddingHorizontal: 4}}>{footer}</View>
          </View>
        </View>
      ) : <>
        <ScrollView ref={scroll} style={{flex: 1}} showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow: 1, width: column, alignSelf: 'center', paddingBottom: 18}}>
          {guide}
          <View style={{flex: 1, justifyContent: 'center', marginTop: reveal ? compact ? 8 : 14 : compact ? 6 : 10}}>{question}</View>
        </ScrollView>
        <View style={{width: column, alignSelf: 'center'}}>
          <Svg pointerEvents="none" width="100%" height={26} style={{position: 'absolute', top: -26, left: 0}}>
            <Defs><LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={color.ink} stopOpacity={0} /><Stop offset="1" stopColor={color.ink} stopOpacity={1} /></LinearGradient></Defs>
            <Rect width="100%" height={26} fill="url(#fade)" />
          </Svg>
          {footer}
        </View>
      </>}
      <Confetti beat={party} />
    </View>
  );
}
