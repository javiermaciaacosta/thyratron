import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'search-')));
const file = path.join(home, '.thyratron', 'auth-token-search.json');
let account: typeof import('../server/searchAccount.ts');
let challenge = '';
let rejectRefresh = false;
const grants: string[] = [];

/** A sign-in service with the same rules as the real one. */
const auth = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    if (req.url === '/api/oauth/register') return res.end(JSON.stringify({ client_id: 'cliente' }));
    const form = new URLSearchParams(raw);
    grants.push(form.get('grant_type') || req.url!);
    if (form.get('grant_type') === 'authorization_code') {
      const sent = crypto.createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
      if (form.get('code') !== 'bueno' || sent !== challenge) return res.writeHead(400).end();
      return res.end(JSON.stringify({ access_token: 'a1', refresh_token: 'r1', expires_in: 1 }));
    }
    if (form.get('grant_type') === 'refresh_token') {
      if (rejectRefresh || form.get('refresh_token') !== 'r1') return res.writeHead(400).end();
      return res.end(JSON.stringify({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600 }));
    }
    res.end('{}');
  });
});

before(async () => {
  await new Promise<void>((r) => auth.listen(0, '127.0.0.1', r));
  process.env.HOME = home;
  process.env.THYRATRON_SEARCH_AUTH = `http://127.0.0.1:${(auth.address() as AddressInfo).port}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  account = await import('../server/searchAccount.ts');
});
after(() => auth.close());

/** Plays the person's part in the browser. */
const browser = (answer: (state: string) => string) => (address: string) => {
  const q = new URL(address).searchParams;
  challenge = q.get('code_challenge')!;
  const back = q.get('redirect_uri')!;
  void (async () => {
    assert.equal((await fetch(`${back}?code=malo&state=otro`)).status, 404);
    await fetch(`${back}?${answer(q.get('state')!)}`);
  })();
};

test('signing in saves a private token, renews it once and can be undone', async () => {
  await account.connectSearchAccount(browser((s) => `code=bueno&state=${s}`));
  assert.ok(account.searchAccountConnected());
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const { isSensitivePath } = await import('../server/paths.ts');
  assert.ok(isSensitivePath(file));

  assert.deepEqual(await Promise.all([account.searchAccountToken(), account.searchAccountToken()]), ['a2', 'a2']);
  assert.equal(grants.filter((g) => g === 'refresh_token').length, 1);
  await account.disconnectSearchAccount();
  assert.equal(account.searchAccountConnected(), false);
  assert.equal(await account.searchAccountToken(), undefined);
});

test('cancelling or an ended session goes back to the free search', async () => {
  await assert.rejects(account.connectSearchAccount(browser((s) => `error=access_denied&state=${s}`)), /cancelado/);
  assert.equal(account.searchAccountConnected(), false);
  await account.connectSearchAccount(browser((s) => `code=bueno&state=${s}`));
  rejectRefresh = true;
  assert.equal(await account.searchAccountToken(), undefined);
  assert.equal(account.searchAccountConnected(), false);
});
