import type {Goal, Picks} from '@/lib/onboarding';
import type {Kind} from '@/lib/types';
import type {Character} from '@/ui/mascot/characters';

type GoalInfo = {
  title: string; detail: string; art: number; buddy: Character; line: string; hint: string; result: string; tip: string;
  question: string; answers: [string, string]; best: 0 | 1; retry: string; why: string;
  /** What to suggest while nobody lists this kind of session. */
  other: {kind: Goal; text: string; action: string};
  people: [string, string]; none: string;
};
export const goals: Record<Goal, GoalInfo> = {
  match_pack: {
    title: 'Play with a pro', detail: 'Team up for live matches.', art: require('@assets/images/crew/goal-pad.webp'), buddy: 'mint',
    line: 'Let’s queue up!', hint: 'We’ll look for pros to play with.',
    question: 'Your duo is watching the wrong lane. Two opponents are pushing left. What’s your call?',
    answers: ['“Watch out!”', '“Two pushing left!”'], best: 1,
    retry: 'So close. Give your duo a number and a direction.', why: 'They know how many to expect and where to look.',
    result: 'Play with a pro', tip: 'Ask your pro to call out one decision each round. Then try making the next call yourself.',
    other: {kind: 'session', text: 'A coaching session is a good way to start.', action: 'Find a coach'},
    people: ['pro to play with', 'pros to play with'], none: 'No pros',
  },
  session: {
    title: 'Find a coach', detail: 'Work on a skill one-on-one.', art: require('@assets/images/crew/goal-target.webp'), buddy: 'violet',
    line: 'I’m taking notes!', hint: 'We’ll start with one skill.',
    question: 'You keep losing close fights. Which request gives your coach a better starting point?',
    answers: ['“Can we check my positioning?”', '“How can I win more?”'], best: 0,
    retry: 'Good goal! Now name one part of the fight to practice.', why: 'One specific skill gives your coach a clear place to start.',
    result: 'Coaching session', tip: 'Think of one close fight you lost. Ask your coach where you could have stood, then practice it together.',
    other: {kind: 'match_pack', text: 'You could play a match with a pro instead.', action: 'Play with a pro'},
    people: ['coach to choose from', 'coaches to choose from'], none: 'No coaches',
  },
  weekly_plan: {
    title: 'Train every week', detail: 'Build a routine with a coach.', art: require('@assets/images/crew/goal-cup.webp'), buddy: 'berry',
    line: 'One week at a time!', hint: 'A little practice adds up.',
    question: 'You have 15 minutes a day this week. Which plan makes it easier to see progress?',
    answers: ['Try a new drill every day', 'Repeat one drill and track it'], best: 1,
    retry: 'Variety is fun! But what could you compare on Sunday?', why: 'Repeating one drill lets you compare your first run with your last.',
    result: 'Weekly plan', tip: 'Pick one drill you can repeat. Agree with your coach on a number to compare at the end of the week.',
    other: {kind: 'session', text: 'Start with one session and ask your coach about a weekly routine.', action: 'Find a coach'},
    people: ['coach with a weekly plan', 'coaches with weekly plans'], none: 'No weekly plans',
  },
  gameplay_review: {
    title: 'Review my gameplay', detail: 'Get feedback on a recording.', art: require('@assets/images/crew/goal-whistle.webp'), buddy: 'blaze',
    line: 'Let’s rewind!', hint: 'We’ll look at your key decisions.',
    question: 'A fight went sideways. Which clip helps a reviewer understand your decision?',
    answers: ['The setup and the fight', 'Just the final second'], best: 0,
    retry: 'Nearly! Think about what happened before the fight.', why: 'The lead-up shows the options you had before you committed.',
    result: 'Gameplay review', tip: 'Choose one turning point. Include the lead-up in your recording and ask what else you could have done.',
    other: {kind: 'session', text: 'You could talk it through with a coach in a session.', action: 'Find a coach'},
    people: ['coach reviewing recordings', 'coaches reviewing recordings'], none: 'No gameplay reviews',
  },
};
export const goalOf = (kind: Kind): Goal => kind === 'monthly_plan' ? 'weekly_plan' : kind;

const c = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const box = (x: number, y: number) => `M${x + 3} ${y}h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3Z`;
type GameLook = {tint: string; line: string; fill: string; stroke?: string; style?: boolean};
/** Original line art, drawn on a 32 point grid. `fill` is also washed with colour. */
const looks: Record<string, GameLook> = {
  valorant: {tint: '#ff7182', line: 'Crosshair up!', fill: c(16, 16, 10), stroke: 'M16 2v8m0 12v8M2 16h8m12 0h8M16 16h.1'},
  bgmi: {tint: '#ffaf62', line: 'Pick a landing spot!', fill: 'M3 17a13 13 0 1 1 26 0q-4-4-8 0-5-4-10 0-4-4-8 0Z', stroke: 'm3 17 13 10 13-10m-8 0-5 10-5-10m5 10v3M11 16c0-7 2-10 5-12 3 2 5 5 5 12'},
  'counter-strike-2': {tint: '#82bbff', line: 'Plant or defend?', fill: c(13, 19, 10), stroke: 'm19 11 3-3m-1-3q4-4 6 1M8 18q.5-3 4-4m15-1v5m-2.500-2.500h5'},
  'mobile-legends': {tint: '#bb98ff', line: 'Meet you mid!', fill: 'M27 4h-5L9 18l4 4L27 8Z', stroke: 'm6 15 10 10m-6-4-6 6M5 4h5l5 5m-5 5-5-5V4m21 11-4 4m-1 1 7 7m-4 1 5-5'},
  'free-fire-max': {tint: '#ffda59', line: 'Drop in hot!', fill: 'M10 12q6-3 5-10c16 12 13 26 1 27C4 29 2 17 8 9Z', stroke: 'M16 29q-9-4 0-12 9 9 0 12Z'},
  'tactical-fps': {tint: '#ff9a8b', line: 'Check your corners!', style: true, fill: 'm16 3 11 4v8c0 7-5 12-11 14C10 27 5 22 5 15V7Z', stroke: 'm11 16 4 4 7-8'},
  'battle-royale': {tint: '#8fdcff', line: 'Mind the zone!', style: true, fill: c(16, 16, 6), stroke: 'M16 3a13 13 0 0 1 11 6m2 7a13 13 0 0 1-6 11m-7 2A13 13 0 0 1 5 23m-2-7A13 13 0 0 1 9 5M16 16h.1'},
  moba: {tint: '#c8a6ff', line: 'Push that lane!', style: true, fill: 'M10 28V14L7 11V5h4v3h3V5h4v3h3V5h4v6l-3 3v14Z', stroke: 'M14 28v-5a2 2 0 0 1 4 0v5M10 15h12'},
  fighting: {tint: '#ff8fc0', line: 'Round one!', style: true, fill: 'm16 3 3 7 7-3-3 7 6 3-7 2 2 8-8-4-7 5 1-8-7-2 6-4-3-7 7 2Z'},
  sports: {tint: '#8ee38b', line: 'Game on!', style: true, fill: c(16, 16, 12), stroke: 'm16 11 5 4-2 5h-6l-2-5Zm0 0V4m5 11 6-3m-8 8 4 5m-10-5-4 5m2-10-6-3'},
  racing: {tint: '#ffd27a', line: 'Green light!', style: true, fill: 'M7 5q5-3 9 0t9 0v13q-5 3-9 0t-9 0Z', stroke: 'M7 3v26M16 5v13M7 11.500q5-3 9 0t9 0'},
  'card-battler': {tint: '#7fe0c4', line: 'Good hand!', style: true, fill: 'm15 6 10 3q2 .6 1.400 2.600l-4 13q-.6 2-2.600 1.400l-9-3q-2-.6-1.400-2.600l4-13Q13 5.400 15 6Z', stroke: 'M9 7 7 7.500q-2 .5-1.700 2.500L8 21m9-7 3 3-2 4-3-3Z'},
};
const allLook: GameLook = {tint: '#69edcf', line: 'I like your range!', fill: box(4, 4) + box(18, 4) + box(4, 18) + box(18, 18)};
const newLook: GameLook = {tint: '#a9c8ff', line: 'Good pick!', fill: 'M9 9h14a7 7 0 0 1 6.700 7.800l-.8 5.500a3.300 3.300 0 0 1-5.900 1.700L20 20.500h-8L9 24a3.300 3.300 0 0 1-5.900-1.700l-.8-5.500A7 7 0 0 1 9 9Z', stroke: 'M10 13v4m-2-2h4m8-.5h.1m2.900 2h.1'};
export const gameLook = (slug: string) => slug ? looks[slug] ?? newLook : allLook;
export const ALL_GAMES = 'All games';
export const pickedGame = (picks: Pick<Picks, 'game' | 'gameName'>) => picks.game ? picks.gameName : ALL_GAMES;
