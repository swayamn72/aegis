import { readFile, writeFile } from 'node:fs/promises';

// Capacitor generates Swift package paths with the host's directory separator.
if (process.platform === 'win32') {
  const manifest = 'ios/App/CapApp-SPM/Package.swift';
  const source = await readFile(manifest, 'utf8');
  const normalized = source.replace(/path: "[^"]+"/g, path => path.replaceAll('\\', '/'));
  if (source !== normalized) await writeFile(manifest, normalized);
}
