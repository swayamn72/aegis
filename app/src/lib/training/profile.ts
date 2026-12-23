import {TAG_PATTERN} from './homework';

export type Profile = {goal: string; pace: string; time: string; handle: string};
export type Option = {value: string; label: string; detail: string};
export type Step = {key: 'goal' | 'pace' | 'time'; title: string; summary: string; hint: string; options: Option[]};

export const steps: Step[] = [
  {key: 'goal', title: 'What brings you here?', summary: 'Your goal', hint: 'Let’s get you set up.', options: [
    {value: 'teammates', label: 'Find teammates', detail: 'Meet players who fit your style.'},
    {value: 'coach', label: 'Get coaching', detail: 'Improve with a coach.'},
    {value: 'pro', label: 'Play with a pro', detail: 'Book a practice session.'},
    {value: 'teach', label: 'Offer my skills', detail: 'Earn as a coach or pro.'},
  ]},
  {key: 'pace', title: 'How do you like to play?', summary: 'Play style', hint: 'Pick what feels like you.', options: [
    {value: 'casual', label: 'Casual', detail: 'I play to unwind and hang out.'},
    {value: 'focused', label: 'Focused', detail: 'I want to improve every session.'},
    {value: 'competitive', label: 'Competitive', detail: 'I train to compete and win.'},
  ]},
  {key: 'time', title: 'When do you play?', summary: 'Usual play time', hint: 'Use your local time.', options: [
    {value: 'morning', label: 'Morning', detail: '6 am – noon'},
    {value: 'afternoon', label: 'Afternoon', detail: 'Noon – 5 pm'},
    {value: 'evening', label: 'Evening', detail: '5 pm – 10 pm'},
    {value: 'night', label: 'Late night', detail: '10 pm – 6 am'},
    {value: 'flexible', label: 'Flexible', detail: 'It changes day to day.'},
  ]},
];
export const TAG_HELP = 'Choose a tag with 3–20 letters, numbers or underscores.';

/** A clean profile, or null when the data can’t be trusted. */
export function readProfile(data: any): Profile | null {
  if (!data || typeof data !== 'object') return null;
  if (!steps.every(step => step.options.some(o => o.value === data[step.key]))) return null;
  if (typeof data.handle !== 'string' || !TAG_PATTERN.test(data.handle)) return null;
  return {goal: data.goal, pace: data.pace, time: data.time, handle: data.handle};
}
