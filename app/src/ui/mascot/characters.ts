export const characters = ['mint', 'violet', 'berry', 'blaze', 'pixel', 'sunny', 'frost', 'shadow', 'lime', 'royal', 'rosie', 'cosmo'] as const;
export type Character = typeof characters[number];

/** `fit` evens out the empty margin around each picture. */
export const cast: Record<Character, {name: string; art: number; glow: string; fit: number; trait: string; line: string; hint: string}> = {
  mint: {name: 'Mint', art: require('@assets/images/crew/mint.webp'), glow: '#26dfc1', fit: 1, trait: 'Your hype friend', line: 'Mic check!', hint: 'I’ll keep the good vibes going.'},
  violet: {name: 'Violet', art: require('@assets/images/crew/violet.webp'), glow: '#9e79ff', fit: 1, trait: 'Your note taker', line: 'Got my pencil!', hint: 'Let’s study your next move.'},
  berry: {name: 'Berry', art: require('@assets/images/crew/berry.webp'), glow: '#ff3b8c', fit: 1, trait: 'Your biggest fan', line: 'We’re winning this!', hint: 'I saved room for more trophies.'},
  blaze: {name: 'Blaze', art: require('@assets/images/crew/blaze.webp'), glow: '#ff7d34', fit: 1, trait: 'Your game planner', line: 'Game plan ready!', hint: 'Stick with me. I’ve got a play.'},
  pixel: {name: 'Pixel', art: require('@assets/images/crew/pixel.webp'), glow: '#3a8fff', fit: 1, trait: 'Your player two', line: 'Player two here!', hint: 'One more game? Always.'},
  sunny: {name: 'Sunny', art: require('@assets/images/aegi-yellow.webp'), glow: '#ffd500', fit: 1.04, trait: 'Your bright side', line: 'High five!', hint: 'Good game or bad game, I’m in.'},
  frost: {name: 'Frost', art: require('@assets/images/crew/frost.webp'), glow: '#8fd0ff', fit: 1, trait: 'Your cool head', line: 'Stay frosty!', hint: 'Deep breath. We’ve got this round.'},
  shadow: {name: 'Shadow', art: require('@assets/images/crew/shadow.webp'), glow: '#8a5cff', fit: 1, trait: 'Your silent flank', line: 'They won’t hear us!', hint: 'Quiet steps, loud plays.'},
  lime: {name: 'Lime', art: require('@assets/images/crew/lime.webp'), glow: '#9bf01e', fit: 1, trait: 'Your lookout', line: 'All clear ahead!', hint: 'I’ll keep an eye on the map.'},
  royal: {name: 'Royal', art: require('@assets/images/crew/royal.webp'), glow: '#3f6bff', fit: 1, trait: 'Your team captain', line: 'Crown’s ready!', hint: 'Lead the way. I’ll back your call.'},
  rosie: {name: 'Rosie', art: require('@assets/images/crew/rosie.webp'), glow: '#ff8f86', fit: 1, trait: 'Your support main', line: 'Love your work!', hint: 'I’ll cheer through every overtime.'},
  cosmo: {name: 'Cosmo', art: require('@assets/images/crew/cosmo.webp'), glow: '#18c9b4', fit: 1, trait: 'Your big dreamer', line: 'Ready for lift-off!', hint: 'Next stop, the finals.'},
};
