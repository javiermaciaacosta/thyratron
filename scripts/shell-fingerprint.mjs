// The "shell" is what only a DMG can change: the Electron code, Electron itself and playwright-core.
//   node scripts/shell-fingerprint.mjs --check       fails if the shell changed without being recorded
//   node scripts/shell-fingerprint.mjs --compatible  shell changed, but old installs can still run new updates
//   node scripts/shell-fingerprint.mjs --bump        old installs must download the new DMG
import crypto from 'node:crypto';
import fs from 'node:fs';

const FILE = 'electron/shell.json';
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf-8')).packages;
const hash = crypto.createHash('sha256');
for (const f of ['main.ts', 'preload.ts', 'updater.ts', 'updateConfig.ts']) hash.update(fs.readFileSync(`electron/${f}`));
for (const p of ['electron', 'playwright-core']) hash.update(`${p}@${lock[`node_modules/${p}`].version}`);
const fingerprint = hash.digest('hex').slice(0, 16);

const saved = JSON.parse(fs.readFileSync(FILE, 'utf-8'));
const mode = process.argv[2];
if (mode === '--bump' || mode === '--compatible') {
  const shell = saved.shell + (mode === '--bump' ? 1 : 0);
  fs.writeFileSync(FILE, `${JSON.stringify({ shell, fingerprint }, null, 2)}\n`);
  console.log(`Cascarón ${shell} registrado.`);
} else if (saved.fingerprint !== fingerprint) {
  console.error(
    'Has cambiado el cascarón (carpeta electron/, Electron o playwright-core). Elige una opción:\n' +
      '  npm run shell:compatible   las apps ya instaladas pueden seguir actualizándose solas\n' +
      '  npm run shell:bump         la novedad obliga a todos a descargar el DMG nuevo',
  );
  process.exit(1);
}
