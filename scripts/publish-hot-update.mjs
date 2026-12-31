import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
const notes = process.argv.slice(2).join(' ').trim() || 'Actualización de interfaz y motor agéntico';
const now = new Date();
const buildId = `${pkg.version}-${now.toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}`;

console.log(`[update] Compilando web + server (${buildId})...`);
execSync('npm run build:web && npm run build:server', { cwd: root, stdio: 'inherit' });

const manifest = {
  version: pkg.version,
  buildId,
  builtAt: now.toISOString(),
  notes,
};

// Also save manifest inside dist-server so fresh DMG builds know their embedded buildId
fs.writeFileSync(path.join(root, 'dist-server', 'manifest.json'), JSON.stringify(manifest, null, 2));

const runtimeDir = path.join(os.homedir(), '.thyratron', 'runtime');
const stageDir = path.join(os.homedir(), '.thyratron', `runtime-stage-${Date.now()}`);
fs.mkdirSync(path.join(stageDir, 'server'), { recursive: true });
fs.cpSync(path.join(root, 'dist'), path.join(stageDir, 'web-dist'), { recursive: true });
fs.copyFileSync(path.join(root, 'dist-server', 'server.cjs'), path.join(stageDir, 'server', 'server.cjs'));
fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

const backupDir = path.join(os.homedir(), '.thyratron', `runtime-old-${Date.now()}`);
if (fs.existsSync(runtimeDir)) {
  fs.renameSync(runtimeDir, backupDir);
}
fs.renameSync(stageDir, runtimeDir);
if (fs.existsSync(backupDir)) {
  fs.rmSync(backupDir, { recursive: true, force: true });
}

console.log(`[update] ¡Actualización en caliente publicada en ${runtimeDir}!`);
console.log(`[update] Thyratron detectará la versión ${manifest.version} (${manifest.buildId}) y mostrará "Reiniciar y actualizar".`);
