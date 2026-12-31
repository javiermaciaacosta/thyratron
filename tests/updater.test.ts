import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { applyStagedUpdate, autoUpdateEnabled, checkForUpdate, importLegacyData, rollBack } from '../electron/updater.ts';

const keys = crypto.generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
let dataDir = '';
let served: Record<string, Buffer | string> = {};
let baseUrl = '';
const server = http.createServer((req, res) => {
  const body = served[(req.url || '').slice(1)];
  res.statusCode = body === undefined ? 404 : 200;
  res.end(body);
});

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'));
});

function publish(version: string, opts: { minShell?: number; files?: Record<string, string>; key?: crypto.KeyObject } = {}) {
  const contents = opts.files || { 'server/server.cjs': version, 'web-dist/index.html': version };
  const bundle = gzipSync(
    JSON.stringify(Object.fromEntries(Object.entries(contents).map(([k, v]) => [k, Buffer.from(v).toString('base64')]))),
  );
  const payload = JSON.stringify({
    version,
    buildId: `b-${version}`,
    minShell: opts.minShell ?? 1,
    size: bundle.length,
    sha256: crypto.createHash('sha256').update(bundle).digest('hex'),
  });
  const signature = crypto.sign(null, Buffer.from(payload), opts.key || keys.privateKey).toString('base64');
  served = { 'update.json': JSON.stringify({ payload, signature }), 'update.bin': bundle };
}
const check = () =>
  checkForUpdate({ dataDir, baseUrl, publicKey, downloadPage: 'https://x', shell: 1, currentVersion: '1.0.0' });
const running = () => {
  try {
    return fs.readFileSync(path.join(dataDir, 'runtime', 'server', 'server.cjs'), 'utf-8');
  } catch {
    return null;
  }
};

test('downloads in the background and applies on the next launch', async () => {
  publish('1.1.0');
  assert.equal(await check(), 'staged');
  assert.equal(running(), null);
  applyStagedUpdate(dataDir, '1.0.0');
  assert.equal(running(), '1.1.0');
  assert.equal(await check(), 'up-to-date');
});

test('a broken version is rolled back and not retried; the next one is installed', async () => {
  for (const v of ['1.1.0', '1.2.0']) {
    publish(v);
    await check();
    applyStagedUpdate(dataDir, '1.0.0');
  }
  rollBack(dataDir);
  assert.equal(running(), '1.1.0');
  assert.equal(await check(), 'up-to-date');
  publish('1.2.1');
  assert.equal(await check(), 'staged');
});

test('older versions are ignored', async () => {
  publish('0.9.0');
  assert.equal(await check(), 'up-to-date');
});

test('forged, altered or unexpected content is refused', async () => {
  publish('1.1.0', { key: crypto.generateKeyPairSync('ed25519').privateKey });
  await assert.rejects(check(), /firma/);

  publish('1.1.0');
  served['update.bin'] = Buffer.concat([served['update.bin'] as Buffer, Buffer.from('x')]);
  await assert.rejects(check(), /no coincide/);

  publish('1.1.0', { files: { 'server/../../evil': 'x' } });
  await assert.rejects(check(), /inesperado/);

  applyStagedUpdate(dataDir, '1.0.0');
  assert.equal(running(), null);
});

test('updates that need a new DMG only leave a notice', async () => {
  publish('2.0.0', { minShell: 2 });
  assert.equal(await check(), 'needs-installer');
  assert.ok(fs.existsSync(path.join(dataDir, 'update-installer.json')));
  applyStagedUpdate(dataDir, '2.0.0');
  assert.equal(fs.existsSync(path.join(dataDir, 'update-installer.json')), false);
});

test('automatic updates can be turned off', () => {
  assert.equal(autoUpdateEnabled(dataDir), true);
  fs.writeFileSync(path.join(dataDir, 'settings.json'), '{"autoUpdateEnabled":false}');
  assert.equal(autoUpdateEnabled(dataDir), false);
});

test('data from the previous app name is copied once, without its code or tokens', () => {
  const legacy = path.join(dataDir, 'old');
  const fresh = path.join(dataDir, 'new');
  fs.mkdirSync(path.join(legacy, 'conversations'), { recursive: true });
  fs.mkdirSync(path.join(legacy, 'runtime'));
  fs.writeFileSync(path.join(legacy, 'settings.json'), '{"a":1}');
  fs.writeFileSync(path.join(legacy, 'auth-token-1'), 'x');
  fs.writeFileSync(path.join(legacy, 'conversations', 'c.json'), JSON.stringify({ p: `${legacy}/a.png` }));
  assert.equal(importLegacyData(legacy, fresh), true);
  assert.deepEqual(fs.readdirSync(fresh).sort(), ['conversations', 'settings.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(fresh, 'conversations', 'c.json'), 'utf-8')).p, `${fresh}/a.png`);
  assert.ok(fs.existsSync(path.join(legacy, 'runtime')));
  assert.equal(importLegacyData(legacy, fresh), false);
});
