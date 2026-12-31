import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';

const PORT = 5000 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'sk-ant-secret-value-1234567890';
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'home-')));
const data = path.join(home, '.thyratron');
let proc: ChildProcess;
let token = '';
let cookie = '';

const json = { 'content-type': 'application/json' };
const get = (url: string, headers: Record<string, string> = {}) =>
  fetch(BASE + url, { headers, redirect: 'manual' });

// Stands in for Tailscale, answering with a real address of this machine.
const address = Object.values(os.networkInterfaces())
  .flatMap((e) => e || [])
  .find((e) => e.family === 'IPv4' && !e.internal)?.address;
const tailscale = path.join(home, 'tailscale');

before(async () => {
  const state = { BackendState: 'Running', Self: { TailscaleIPs: [address] }, Peer: { a: { OS: 'iOS' } } };
  fs.writeFileSync(tailscale, `#!/bin/sh\necho '${JSON.stringify(state)}'\n`, { mode: 0o755 });
  proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, HOME: home, THYRATRON_PORT: String(PORT), ELECTRON_DEV: '', THYRATRON_TAILSCALE_CLI: tailscale },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    if (await get('/healthz').then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  token = fs.readFileSync(path.join(data, `auth-token-${PORT}`), 'utf-8');
  cookie = `agy_session_${PORT}=${token}`;
});
after(() => {
  proc.kill();
});

test('nothing but the health check works without the token', async () => {
  assert.equal((await get('/healthz')).status, 200);
  for (const url of ['/api/settings', '/api/files/content?path=/etc/hosts', '/', '/auth?token=wrong']) {
    assert.equal((await get(url)).status, 401, url);
  }
  const res = await fetch(`${BASE}/api/terminals`, { method: 'POST', headers: json, body: '{}' });
  assert.equal(res.status, 401);
});

test('other origins and hosts are refused even with a valid session', async () => {
  for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173']) {
    const res = await get('/api/settings', { cookie, origin });
    assert.equal(res.status, 403, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
  const rebound = await new Promise<number>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: '/api/settings', headers: { host: `evil.example:${PORT}`, cookie } }, (r) => {
        r.resume();
        resolve(r.statusCode || 0);
      })
      .on('error', reject);
  });
  assert.equal(rebound, 403);
});

test('phones can fetch the home screen logo and name without the session', async () => {
  for (const url of ['/manifest.webmanifest', '/apple-touch-icon.png', '/icon-512.png']) {
    const res = await get(url);
    assert.notEqual(res.status, 401, url);
  }
  assert.equal((await get('/apple-touch-icon.png/../api/settings')).status, 401);
  assert.match(await (await get('/')).text(), /apple-touch-icon/);
});

test('the access link sets a protected cookie', async () => {
  const res = await get(`/auth?token=${token}`);
  assert.equal(res.status, 303);
  const set = res.headers.get('set-cookie') || '';
  assert.match(set, /HttpOnly/i);
  assert.match(set, /SameSite=Strict/i);
  assert.equal((await get('/api/settings', { cookie, origin: BASE })).status, 200);
});

function openSocket(url: string, headers: Record<string, string>): Promise<WebSocket | null> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${url}`, { headers });
    ws.on('open', () => resolve(ws));
    ws.on('error', () => resolve(null));
  });
}

test('sockets need both our origin and the session', async () => {
  assert.equal(await openSocket('/ws/events', { origin: 'https://evil.example', cookie }), null);
  assert.equal(await openSocket('/ws/events', { origin: BASE }), null);
  assert.equal(await openSocket('/ws/events', { cookie }), null);
  const ws = await openSocket('/ws/events', { origin: BASE, cookie });
  assert.ok(ws);
  ws.close();
});

test('the signed-in app can still use the terminal', async () => {
  const res = await fetch(`${BASE}/api/terminals`, { method: 'POST', headers: { ...json, cookie }, body: '{}' });
  const { id } = (await res.json()) as { id: string };
  const ws = await openSocket(`/ws/terminal/${id}`, { origin: BASE, cookie });
  assert.ok(ws);
  const seen = await new Promise<boolean>((resolve) => {
    let out = '';
    ws.on('message', (m) => {
      out += (JSON.parse(m.toString()) as { data?: string }).data || '';
      if (out.includes('OK_42')) resolve(true);
    });
    setTimeout(() => ws.send(JSON.stringify({ type: 'input', data: 'echo OK_$((40+2))\r' })), 500);
    setTimeout(() => resolve(false), 8000);
  });
  ws.close();
  await fetch(`${BASE}/api/terminals/${id}`, { method: 'DELETE', headers: { cookie } });
  assert.equal(seen, true);
});

test('API keys are stored privately and never returned', async () => {
  const patch = (body: unknown) =>
    fetch(`${BASE}/api/settings`, { method: 'PATCH', headers: { ...json, cookie }, body: JSON.stringify(body) });
  const saved = await (await patch({ anthropicApiKey: SECRET, unknownKey: 1 })).text();
  assert.ok(!saved.includes(SECRET));
  const masked = (JSON.parse(saved) as { anthropicApiKey: string }).anthropicApiKey;
  assert.equal(masked, '••••7890');

  await patch({ anthropicApiKey: masked, themeId: 'default-dark' });
  const file = path.join(data, 'settings.json');
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf-8'));
  assert.equal(onDisk.anthropicApiKey, SECRET);
  assert.equal(onDisk.unknownKey, undefined);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(data, `auth-token-${PORT}`)).mode & 0o777, 0o600);

  await patch({ anthropicApiKey: '' });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).anthropicApiKey, '');
});

test('a fresh install starts with safe permissions', async () => {
  const s = (await (await get('/api/settings', { cookie })).json()) as Record<string, unknown>;
  assert.equal(s.executionPolicy, 'ask');
  assert.equal(s.sandboxMode, true);
  assert.equal(s.nonWorkspaceAccess, 'ask');
  assert.equal(s.remoteAccessEnabled, false);
});

test('a phone is paired once, cannot manage access, and loses it when removed', { skip: !address }, async () => {
  const remote = `http://${address}:${PORT}`;
  const post = (url: string, body: unknown, headers: Record<string, string> = { cookie }) =>
    fetch(BASE + url, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(body) });
  const reachable = () => fetch(`${remote}/healthz`).then((r) => r.ok, () => false);

  assert.equal(await reachable(), false, 'closed until the person turns it on');
  assert.equal((await post('/api/phone/pair', {})).status, 409);
  const on = (await (await post('/api/phone', { enabled: true, keepAwake: false })).json()) as { ready: boolean; phone: boolean };
  assert.deepEqual([on.ready, on.phone], [true, true]);
  assert.equal((await fetch(`${remote}/api/settings`)).status, 401);

  const { url } = (await (await post('/api/phone/pair', {})).json()) as { url: string };
  const pairWith = (u: string, origin = remote) =>
    fetch(u, { method: 'POST', redirect: 'manual', headers: { origin, 'user-agent': 'Mozilla/5.0 (iPhone)' } });
  // Looking at the link, as a message preview does, must not use it up.
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url)).headers.get('referrer-policy'), 'same-origin');
  assert.equal((await pairWith(url, 'https://evil.example')).status, 403);
  assert.equal((await pairWith(`${remote}/pair?code=${'x'.repeat(43)}`)).status, 410);
  const paired = await pairWith(url);
  assert.equal(paired.status, 303);
  const set = paired.headers.get('set-cookie') || '';
  assert.match(set, /HttpOnly/i);
  assert.match(set, /SameSite=Strict/i);
  const phone = { cookie: set.split(';')[0] };
  assert.equal((await pairWith(url)).status, 410, 'single use');

  assert.equal((await fetch(`${remote}/api/settings`, { headers: phone })).status, 200);
  for (const [method, path_] of [['POST', '/api/phone'], ['POST', '/api/phone/pair'], ['DELETE', '/api/phone/devices/x']]) {
    assert.equal((await fetch(remote + path_, { method, headers: { ...phone, origin: remote } })).status, 403, path_);
  }
  const saved = fs.readFileSync(path.join(data, 'auth-token-phone.json'), 'utf-8');
  assert.ok(!saved.includes(phone.cookie.split('=')[1]), 'only a hash is stored');
  assert.equal(fs.statSync(path.join(data, 'auth-token-phone.json')).mode & 0o777, 0o600);

  const ws = new WebSocket(`ws://${address}:${PORT}/ws/events`, { headers: { ...phone, origin: remote } });
  await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
  const closed = new Promise((resolve) => ws.on('close', resolve).on('error', () => {}));
  const { devices } = (await (await get('/api/phone', { cookie })).json()) as { devices: { id: string; name: string }[] };
  assert.deepEqual(devices.map((d) => d.name), ['iPhone']);
  await fetch(`${BASE}/api/phone/devices/${devices[0].id}`, { method: 'DELETE', headers: { cookie } });
  await closed;
  assert.equal((await fetch(`${remote}/api/settings`, { headers: phone })).status, 401);

  await post('/api/phone', { enabled: false });
  assert.equal(await reachable(), false);
});

test('sandboxed commands can write the workspace but not read credentials', { skip: process.platform !== 'darwin' }, () => {
  const script = `
    import { spawnSync } from 'node:child_process';
    import { buildSandboxedSpawnArgs } from './server/sandbox.ts';
    const ws = process.env.HOME + '/project';
    const run = (command) => {
      const s = buildSandboxedSpawnArgs({ command, workspacePath: ws, artifactsDir: ws, sandboxEnabled: true, allowNetwork: true });
      const r = spawnSync(s.bin, s.args, { cwd: ws }); s.cleanup(); return r.status;
    };
    console.log(JSON.stringify([
      run('echo hi > in.txt && cat in.txt'),
      run('cat ../.thyratron/settings.json'),
      run('cat ../.thyratron/auth-token-${PORT}'),
      run('cat ../.thyratron/auth-token-search.json'),
      run('cat ../.thyratron/auth-token-phone.json'),
      run('echo x > ../.thyratron/settings.json'),
      run('echo x > ../outside.txt'),
    ]));`;
  // Outside the system temp folder, which the sandbox leaves writable.
  const base = fs.mkdtempSync(path.join(os.homedir(), 'Library', 'Caches', 'sandbox-test-'));
  try {
    fs.mkdirSync(path.join(base, 'project'));
    fs.mkdirSync(path.join(base, '.thyratron'));
    fs.writeFileSync(path.join(base, '.thyratron', 'settings.json'), '{}');
    fs.writeFileSync(path.join(base, '.thyratron', `auth-token-${PORT}`), 'x');
    fs.writeFileSync(path.join(base, '.thyratron', 'auth-token-search.json'), 'x');
    fs.writeFileSync(path.join(base, '.thyratron', 'auth-token-phone.json'), 'x');
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      env: { ...process.env, HOME: base, THYRATRON_PORT: String(PORT) },
      encoding: 'utf-8',
    });
    const codes = JSON.parse(r.stdout) as number[];
    assert.equal(codes[0], 0, r.stderr);
    assert.ok(codes.slice(1).every((c) => c !== 0), r.stdout);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
