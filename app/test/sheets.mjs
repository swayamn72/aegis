// Every sheet or modal must also be declared in the root layout, or iOS pushes it as a full page.
// Usage: node test/sheets.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', 'src');
const files = dir => fs.readdirSync(path.join(root, dir), {recursive: true}).filter(f => f.endsWith('.tsx')).map(f => path.join(dir, f).replaceAll('\\', '/'));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
/** The text of the object that starts at the first brace from `at`. */
function object(text, at) {
  const start = text.indexOf('{', at);
  for (let i = start, depth = 0; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && !--depth) return text.slice(start, i + 1);
  }
  return '';
}
const keys = ['presentation', 'headerShown', 'sheetAllowedDetents', 'sheetGrabberVisible'];
const pick = text => Object.fromEntries(keys.map(key => [key, new RegExp(key + String.raw`:\s*(\[[^\]]*\]|'[^']*'|\w+)`).exec(text)?.[1].replaceAll(' ', '')]).filter(([, value]) => value));
/** Options set with <Stack.Screen options={{...}} /> that name a presentation. */
const sheets = text => [...text.matchAll(/<Stack\.Screen\s+options=\{/g)].map(m => ({at: m.index, options: pick(object(text, m.index + m[0].length))})).filter(s => s.options.presentation);

const layout = read('app/_layout.tsx');
const declared = new Map();
for (const m of layout.matchAll(/^ {2}'([^']+)': (?=[{(])/gm)) declared.set(m[1], pick(layout.slice(m.index, layout.indexOf('\n', m.index))));
for (const m of layout.matchAll(/<Stack\.Screen name="([^"]+)" options=\{/g)) declared.set(m[1], pick(object(layout, m.index + m[0].length)));

// Shared components such as SheetScreen set the presentation for the routes that render them.
const shared = new Map();
for (const file of files('ui')) {
  const text = read(file);
  for (const s of sheets(text)) {
    const name = [...text.slice(0, s.at).matchAll(/export (?:default )?(?:const|function) (\w+)/g)].at(-1)?.[1];
    if (name) shared.set(name, s.options);
  }
}

const problems = [];
let count = 0;
for (const file of files('app')) {
  const route = file.slice(4, -4);
  if (route.startsWith('(tabs)/') || route.endsWith('_layout')) continue;
  const text = read(file);
  const wanted = sheets(text).map(s => s.options);
  for (const [name, options] of shared) if (new RegExp(`<${name}\\b`).test(text)) wanted.push(options);
  const have = declared.get(route);
  if (!have) problems.push(`${route}: not declared in _layout.tsx, so its raw name shows as the title`);
  for (const want of wanted) {
    count++;
    for (const key of keys) if (want[key] !== have?.[key]) problems.push(`${route}: ${key} is ${want[key] ?? 'unset'} in the screen but ${have?.[key] ?? 'unset'} in _layout.tsx`);
  }
}
if (problems.length || !count) {
  console.error(problems.join('\n') || 'No sheets found. Has the way screens set options changed?');
  process.exit(1);
}
console.log(`${count} sheets and modals match _layout.tsx`);
