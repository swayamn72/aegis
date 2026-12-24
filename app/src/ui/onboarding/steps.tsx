import {useQuery} from '@tanstack/react-query';
import {Image} from 'expo-image';
import {View} from 'react-native';
import {goalKinds, type Goal, type Picks} from '@/lib/onboarding';
import {gamesQuery} from '@/lib/queries';
import {Bone, T} from '@/ui/kit';
import {cast, characters, type Character} from '@/ui/mascot/characters';
import {color, font} from '@/ui/theme';
import {ALL_GAMES, gameLook, goals, pickedGame} from './content';
import {Enter, Pop} from './motion';
import {GameArt, Glyph, Option, Quiet} from './parts';
import type {Plan} from './plan';

type Look = {compact: boolean; wide: boolean; from?: number};
const strong = (size: number) => ({fontFamily: font.bold, fontSize: size, lineHeight: size * 1.25, letterSpacing: -0.3});

export function GoalOptions({value, onPick, compact, wide, from}: Look & {value: Goal | null; onPick: (goal: Goal) => void}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Your goal" style={{gap: compact ? 9 : 12}}>
      {goalKinds.map((kind, i) => {
        const g = goals[kind], on = value === kind;
        return (
          <Enter key={kind} from={from} delay={i * 45}>
            <Option tone={on ? 'on' : 'plain'} label={g.title} hint={g.detail} compact={compact} onPress={() => onPick(kind)} style={{minHeight: compact ? 62 : wide ? 84 : 74}}>
              <Pop beat={on} from={on ? 0.75 : 1}><Image source={g.art} style={{width: compact ? 42 : wide ? 58 : 50, height: compact ? 42 : wide ? 58 : 50}} contentFit="contain" accessible={false} /></Pop>
              <View style={{flex: 1, minWidth: 0, gap: 1}}>
                <T maxFontSizeMultiplier={1.25} style={strong(compact ? 16.5 : wide ? 20 : 18)}>{g.title}</T>
                <T v="small" maxFontSizeMultiplier={1.25} tint={on ? '#ddd9bf' : color.muted} style={wide ? {fontSize: 16, lineHeight: 21} : compact ? {fontSize: 13, lineHeight: 17, letterSpacing: -0.1} : null}>{g.detail}</T>
              </View>
            </Option>
          </Enter>
        );
      })}
    </View>
  );
}

const GRID = 10;
/** Equal columns without measuring: half the gap sits on each side of a cell. */
const Grid = ({children}: {children: React.ReactNode}) => <View style={{flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -GRID / 2, rowGap: GRID}}>{children}</View>;
const cell = (columns: number) => ({width: `${100 / columns}%`, paddingHorizontal: GRID / 2} as const);

export function GameOptions({value, onPick, compact, wide, from}: Look & {value: string | null; onPick: (slug: string, name: string) => void}) {
  const games = useQuery(gamesQuery);
  const waiting = games.isPending && games.fetchStatus !== 'paused';
  const failed = !games.data && !waiting;
  const titles = games.data?.filter(g => !gameLook(g.slug).style) ?? [], styles = games.data?.filter(g => gameLook(g.slug).style) ?? [];
  const tile = (slug: string, name: string, i: number) => (
    <Enter key={slug} from={from} delay={Math.min(i, 6) * 35} style={cell(wide ? 3 : 2)}>
      <Option tile tone={value === slug ? 'on' : 'plain'} label={name} compact={compact} onPress={() => onPick(slug, name)} style={{minHeight: compact ? 78 : wide ? 112 : 94}}>
        <Pop beat={value === slug} from={value === slug ? 0.7 : 1}><GameArt look={gameLook(slug)} size={compact ? 32 : wide ? 42 : 38} /></Pop>
        <T numberOfLines={2} maxFontSizeMultiplier={1.2} style={{...strong(compact ? 14.5 : wide ? 17 : 15.5), textAlign: 'center'}}>{name}</T>
      </Option>
    </Enter>
  );
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Your game" style={{gap: 14}}>
      <Grid>
        {titles.map((g, i) => tile(g.slug, g.name, i))}
        {waiting && [1, 2, 3, 4, 5].map(i => <View key={i} style={cell(wide ? 3 : 2)}><Bone height={compact ? 78 : 94} style={{borderRadius: 17, marginBottom: 4}} /></View>)}
        {tile('', ALL_GAMES, titles.length)}
      </Grid>
      {!!styles.length && <T v="small" accessibilityRole="header" style={{fontFamily: font.semi, marginTop: 4}}>Or pick a style</T>}
      {!!styles.length && <Grid>
        {styles.map((g, i) => {
          const on = value === g.slug;
          return (
            <Enter key={g.slug} from={from} delay={200 + i * 25} style={cell(wide ? 3 : 2)}>
              <Option tone={on ? 'on' : 'plain'} label={g.name} dense compact onPress={() => onPick(g.slug, g.name)} style={{minHeight: 54, paddingHorizontal: 9, gap: 7}}>
                <GameArt look={gameLook(g.slug)} size={24} />
                <T numberOfLines={2} maxFontSizeMultiplier={1.2} style={{...strong(14), flex: 1}}>{g.name}</T>
              </Option>
            </Enter>
          );
        })}
      </Grid>}
      {failed && (
        <View style={{gap: 2, alignItems: 'center'}}>
          <T v="small" accessibilityLiveRegion="polite" style={{textAlign: 'center'}}>We couldn’t load the games. You can start with all games and pick one later.</T>
          <Quiet title="Try again" tint={color.yellow} onPress={() => void games.refetch()} />
        </View>
      )}
    </View>
  );
}

export function CompanionOptions({value, onPick, compact, wide, from}: Look & {value: Character | null; onPick: (who: Character) => void}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Your Aegi">
      <Grid>
        {characters.map((who, i) => {
          const on = value === who, size = compact ? 62 : wide ? 104 : 84;
          return (
            <Enter key={who} from={from} delay={i * 35} style={cell(3)}>
              <Option tile tone={on ? 'on' : 'plain'} label={cast[who].name} hint={cast[who].trait} compact={compact} onPress={() => onPick(who)} style={{paddingTop: compact ? 15 : 18}}>
                <Pop beat={on} from={on ? 0.75 : 1}><Image source={cast[who].art} style={{width: size, height: size}} contentFit="contain" accessible={false} /></Pop>
                <T numberOfLines={1} maxFontSizeMultiplier={1.2} style={strong(compact ? 14.5 : wide ? 17 : 15.5)}>{cast[who].name}</T>
              </Option>
            </Enter>
          );
        })}
      </Grid>
    </View>
  );
}

export type Check = 'open' | 'almost' | 'right';
export function WarmUp({goal, answer, check, onPick, compact, wide, from}: Look & {goal: Goal; answer: number | null; check: Check; onPick: (answer: number) => void}) {
  const g = goals[goal];
  return (
    <View style={{gap: compact ? 12 : 18}}>
      <T maxFontSizeMultiplier={1.25} style={{fontFamily: font.medium, fontSize: compact ? 16.5 : wide ? 21 : 19, lineHeight: compact ? 23 : wide ? 30 : 27}}>{g.question}</T>
      <View accessibilityRole="radiogroup" accessibilityLabel="Your answer" style={{gap: compact ? 9 : 12}}>
        {g.answers.map((text, i) => {
          const on = answer === i;
          return (
            <Enter key={text} from={from} delay={i * 60}>
              <Option tone={!on ? 'plain' : check === 'open' ? 'on' : check} label={text} compact={compact} disabled={check === 'right'} onPress={() => onPick(i)} style={{minHeight: compact ? 64 : 76}}>
                <View style={{width: 36, height: 36, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center'}}>
                  <T maxFontSizeMultiplier={1.2} style={strong(16)}>{i ? 'B' : 'A'}</T></View>
                <T maxFontSizeMultiplier={1.25} style={{...strong(compact ? 16 : wide ? 19 : 17), flex: 1}}>{text}</T>
              </Option>
            </Enter>
          );
        })}
      </View>
      <View accessibilityLiveRegion="polite" style={{flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24}}>
        {check !== 'open' && <>
          <Glyph name={check === 'right' ? 'check' : 'again'} size={19} tint={check === 'right' ? '#6ff5c2' : '#ffb35c'} weight={2.8} />
          <T maxFontSizeMultiplier={1.25} tint={check === 'right' ? '#6ff5c2' : '#ffb35c'} style={{fontFamily: font.bold, flex: 1}}>{check === 'right' ? 'Warm-up complete' : 'Have another go. There’s no limit.'}</T>
        </>}
      </View>
    </View>
  );
}

const Chip = ({children, label}: {children: React.ReactNode; label: string}) => (
  <View style={{flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.07)', paddingLeft: 7, paddingRight: 11, minHeight: 34}}>
    {children}<T maxFontSizeMultiplier={1.2} style={{fontFamily: font.semi, fontSize: 14, lineHeight: 18}}>{label}</T>
  </View>
);
export function Reveal({picks, plan, solved, compact, wide, from}: Look & {picks: Picks & {goal: Goal; companion: Character}; plan: Plan | null; solved: boolean}) {
  const g = goals[picks.goal];
  return (
    <Enter from={from} delay={60}>
      <View style={{borderRadius: 20, borderCurve: 'continuous', borderWidth: 2, borderColor: '#35363b', backgroundColor: '#17181c', boxShadow: '0 4px 0 #28292d', padding: compact ? 12 : wide ? 24 : 16, gap: compact ? 8 : wide ? 16 : 11}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 14}}>
          <Image source={g.art} style={{width: compact ? 42 : 56, height: compact ? 42 : 56}} contentFit="contain" accessible={false} />
          <View style={{flex: 1, minWidth: 0}}>
            <T maxFontSizeMultiplier={1.2} tint={color.yellow} style={{fontFamily: font.bold, fontSize: 15, lineHeight: 20}}>{pickedGame(picks)}</T>
            <T v="title" maxFontSizeMultiplier={1.2} style={{fontSize: compact ? 19 : 22, lineHeight: compact ? 24 : 27, letterSpacing: -0.4}}>{g.result}</T>
          </View>
        </View>
        <T maxFontSizeMultiplier={1.25} tint="#d3d2cf" style={{fontSize: compact ? 15 : wide ? 18 : 16, lineHeight: compact ? 20 : wide ? 26 : 22}}>{g.tip}</T>
        {!compact && (!plan?.note || plan.open) && <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          <Chip label={cast[picks.companion].name + ' is in'}><Image source={cast[picks.companion].art} style={{width: 25, height: 25}} contentFit="contain" accessible={false} /></Chip>
          {solved && <Chip label="Warm-up cleared"><Glyph name="check" size={18} tint="#6ff5c2" weight={3} /></Chip>}
        </View>}
        {!!plan?.note && (
          <View style={{flexDirection: 'row', gap: 9, borderTopWidth: 1, borderColor: 'rgba(245,241,232,0.12)', paddingTop: compact ? 8 : 11}}>
            <View style={{width: 9, height: 9, borderRadius: 5, marginTop: 5, backgroundColor: plan.open ? '#6ff5c2' : '#ffb35c'}} />
            <T v="small" maxFontSizeMultiplier={1.25} tint={color.ivory} style={{flex: 1}}>{plan.note}</T>
          </View>
        )}
      </View>
    </Enter>
  );
}
