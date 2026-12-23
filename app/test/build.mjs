// Export the browser build for one test lane: node test/build.mjs <lane>
// At most two exports run at once on this computer; others wait for a free slot.
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('..', import.meta.url)), root = path.join(app, '..');
const lane = Number(process.argv[2]);
if (!Number.isInteger(lane) || lane < 1 || lane > 9) throw new Error('Give a lane from 1 to 9.');
mkdirSync(path.join(root, '.aegis'), {recursive: true});
const slots = [1, 2].map(n => path.join(root, '.aegis', `app-build-slot-${n}`));
const running = pid => {try {process.kill(pid, 0); return true;} catch {return false;}};
function claim() {
  for (const slot of slots) {
    try {writeFileSync(slot, String(process.pid), {flag: 'wx'}); return slot;}
    catch {
      try {if (!running(Number(readFileSync(slot, 'utf8')))) rmSync(slot, {force: true});} catch {}
    }
  }
}
let slot;
while (!(slot = claim())) await new Promise(done => setTimeout(done, 1000));
try {
  const run = spawnSync('npx expo export --platform web --no-minify --max-workers 3 --output-dir ../target/app-dist-' + lane,
    {cwd: app, shell: true, encoding: 'utf8', env: {...process.env, CI: '1'}});
  console.log((run.stdout + run.stderr).trim().split('\n').slice(run.status ? -40 : -1).join('\n'));
  process.exitCode = run.status ?? 1;
} finally {rmSync(slot, {force: true});}
