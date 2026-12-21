import { copyFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';

// Only native storage, reminders and vibration differ from the browser.
const files = [
  'index.html', 'tokens.css', 'style.css', 'app.js',
  'home.js', 'home.css', 'sky.webp',
  'aegi-play.webp', 'aegi-sleep.webp', 'aegi-think.webp', 'aegi-cheer.webp',
  'icon-teammates.webp', 'icon-coaching.webp', 'icon-pro.webp', 'icon-teach.webp',
  'time-morning.webp', 'time-afternoon.webp', 'time-evening.webp', 'time-night.webp',
  'dashboard.css', 'dashboard.js', 'training.js', 'planner.js', 'chat.js', 'assistant.js', 'homework.js', 'motion.js', 'alerts.js',
  'market.js', 'coaches.js', 'offers.js', 'checkout.js', 'checkout.css', 'coaches.css', 'coach-tools.js', 'coach-tools.css', 'session-chat.js', 'session-chat.css',
  'teammates.js', 'teammates.css', 'receipt.js', 'receipt.css',
  'legal.css', 'terms.html', 'privacy.html', 'rules.html', 'refunds.html', 'grievance.html',
  'dm-sans.woff2', 'dm-sans-LICENSE.txt', 'controls.ttf', 'controls-LICENSE.txt',
  'logo.webp', 'aegi.webp', 'aegi-orange.webp', 'aegi-yellow.webp', 'aegi-red.webp',
];

await mkdir('dist', { recursive: true });
await Promise.all(files.map(file => copyFile('web/' + file, 'dist/' + file)));
const api = process.env.AEGIS_API_URL || '';
if (api && (new URL(api).protocol !== 'https:' || new URL(api).origin !== api)) {
  throw new Error('AEGIS_API_URL must be an HTTPS origin without a trailing slash.');
}
await build({
  entryPoints: ['mobile/storage.js', 'mobile/reminders.js', 'mobile/haptics.js', 'mobile/push.js'],
  outdir: 'dist',
  // Android crashes if it asks Firebase for a token without this file in the build.
  define: { AEGIS_API_URL: JSON.stringify(api), AEGIS_FIREBASE: String(existsSync('android/app/google-services.json')) },
  bundle: true,
  format: 'esm',
  target: ['safari15', 'chrome100'],
});
