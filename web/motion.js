// Short, decorative movement. It runs after the page has changed, so it never delays a tap,
// and it does nothing where the browser lacks support or the player prefers less motion.
const ease='cubic-bezier(.2, .8, .2, 1)';
const calm=()=>Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const from={fade:'none',forward:'translateX(24px)',back:'translateX(-24px)',up:'translateY(12px)'};

function play(el,frames,duration) {
  if (el?.animate && !calm()) el.animate(frames,{duration,easing:ease});
}

export function enter(els,way='fade') {
  for (const el of [els].flat()) play(el,[{opacity:0,transform:from[way]},{opacity:1,transform:'none'}],way==='fade'?180:240);
}

// Move an element from where its smaller copy was on the last screen.
export function glide(el,start) {
  const end=start && el?.getBoundingClientRect?.();
  if (!end?.width || !start.width) return;
  play(el,[
    {transformOrigin:'0 0',transform:`translate(${start.left-end.left}px,${start.top-end.top}px) scale(${start.width/end.width})`},
    {transformOrigin:'0 0',transform:'none'},
  ],280);
}

export function wave(el) {
  play(el,[0,-9,7,-6,3,0].map(turn=>({transform:`rotate(${turn}deg)`})),900);
}

export function cheer(el) {
  play(el,['none','translateY(-14px) scale(1.06)','none','translateY(-7px)','none'].map(transform=>({transform})),800);
}
