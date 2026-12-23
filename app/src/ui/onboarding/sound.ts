import {createAudioPlayer, setAudioModeAsync, type AudioPlayer} from 'expo-audio';
import {isMuted} from '@/lib/onboarding';

const files = {
  pick: require('@assets/sounds/pick.wav'), step: require('@assets/sounds/step.wav'), win: require('@assets/sounds/win.wav'),
  retry: require('@assets/sounds/retry.wav'), ready: require('@assets/sounds/ready.wav'),
};
type Sound = keyof typeof files;
let players: Partial<Record<Sound, AudioPlayer>> = {};

/** Effects stay quiet, respect the silent switch and never stop someone’s music. */
export function openSounds() {
  setAudioModeAsync({playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false}).catch(() => {});
  return () => {
    for (const player of Object.values(players)) player.release();
    players = {};
  };
}
export function play(name: Sound) {
  if (isMuted()) return;
  try {
    const player = players[name] ??= createAudioPlayer(files[name]);
    player.volume = 0.45;
    player.seekTo(0).catch(() => {});
    player.play();
  } catch {}
}
