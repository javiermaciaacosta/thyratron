// Builds release/update.bin and the signed release/update.json that installed apps download.
// Needs UPDATE_SIGNING_KEY (PEM text) or UPDATE_SIGNING_KEY_FILE. Run after `npm run build`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const pem = process.env.UPDATE_SIGNING_KEY || fs.readFileSync(process.env.UPDATE_SIGNING_KEY_FILE || '', 'utf-8');
const key = crypto.createPrivateKey(pem);
const config = fs.readFileSync('electron/updateConfig.ts', 'utf-8');
const publicKey = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
if (!config.includes(publicKey)) throw new Error('La clave privada no corresponde a UPDATE_PUBLIC_KEY.');

const files = {};
const add = (dir, prefix) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) add(full, `${prefix}/${e.name}`);
    else files[`${prefix}/${e.name}`] = fs.readFileSync(full).toString('base64');
  }
};
add('dist', 'web-dist');
files['server/server.cjs'] = fs.readFileSync('dist-server/server.cjs').toString('base64');

const bundle = gzipSync(JSON.stringify(files), { level: 9 });
const payload = JSON.stringify({
  ...JSON.parse(fs.readFileSync('dist-server/manifest.json', 'utf-8')),
  notes: process.env.UPDATE_NOTES || undefined,
  minShell: JSON.parse(fs.readFileSync('electron/shell.json', 'utf-8')).shell,
  size: bundle.length,
  sha256: crypto.createHash('sha256').update(bundle).digest('hex'),
});
const signature = crypto.sign(null, Buffer.from(payload), key).toString('base64');

fs.mkdirSync('release', { recursive: true });
fs.writeFileSync('release/update.bin', bundle);
fs.writeFileSync('release/update.json', JSON.stringify({ payload, signature }));
console.log(`Actualización firmada: ${(bundle.length / 1e6).toFixed(1)} MB`);
