import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

// Bundle only the native storage adapter. All screens and assets are shared with the web app.
const files = [
  'index.html', 'style.css', 'app.js',
  'dm-sans.woff2', 'dm-sans-LICENSE.txt', 'controls.ttf', 'controls-LICENSE.txt',
  'logo.png', 'aegi.png', 'aegi-orange.png', 'aegi-yellow.png', 'aegi-red.png',
];

await mkdir('dist', { recursive: true });
await Promise.all(files.map(file => copyFile('web/' + file, 'dist/' + file)));
await build({
  entryPoints: ['mobile/storage.js'],
  outfile: 'dist/storage.js',
  bundle: true,
  format: 'esm',
  target: ['safari15', 'chrome100'],
});
