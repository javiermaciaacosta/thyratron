import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SEARCH_ACCOUNT_FILE as FILE } from './paths.ts';

/** Optional sign-in with the person's own Exa account, for higher search limits. OAuth with PKCE; no key to copy. */
const ISSUER = process.env.THYRATRON_SEARCH_AUTH || 'https://auth.exa.ai';
const RESOURCE = 'https://mcp.exa.ai';
const WAIT_MS = 5 * 60_000;

interface Account {
  clientId: string;
  access: string;
  refresh?: string;
  expiresAt: number;
}

const random = () => crypto.randomBytes(32).toString('base64url');

function load(): Account | undefined {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf-8')) as Account;
  } catch {
    return undefined;
  }
}

function save(account: Account) {
  const tmp = `${FILE}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(account), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

async function post<T>(url: string, body: Record<string, unknown>, form: boolean): Promise<T> {
  const res = await fetch(ISSUER + url, {
    method: 'POST',
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', Accept: 'application/json' },
    body: form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const err = new Error(`Exa ha respondido con un error (${res.status}).`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

async function requestTokens(clientId: string, params: Record<string, string>, previous?: string) {
  const t = await post<{ access_token: string; refresh_token?: string; expires_in?: number }>(
    '/api/oauth/token',
    { client_id: clientId, resource: RESOURCE, ...params },
    true,
  );
  if (!t.access_token) throw new Error('Exa no ha completado el inicio de sesión.');
  save({ clientId, access: t.access_token, refresh: t.refresh_token || previous, expiresAt: Date.now() + (t.expires_in || 3600) * 1000 });
}

let cancelPending: (() => void) | undefined;

/** Opens the sign-in page in the browser. Resolves once the person has finished. */
export async function connectSearchAccount(
  openUrl: (url: string) => void = (url) => execFile('open', [url], () => {}),
): Promise<void> {
  cancelPending?.();
  const state = random();
  const verifier = random();
  let finish!: (code: string) => void;
  let fail!: (err: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  code.catch(() => {});

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) return void res.writeHead(404).end();
    const received = url.searchParams.get('code');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
    res.end(
      `<meta charset="utf-8"><title>Thyratron</title><p style="font:18px -apple-system,sans-serif;text-align:center;margin-top:30vh">${
        received ? 'Buscador conectado. Ya puedes volver a Thyratron.' : 'No se ha conectado el buscador. Puedes cerrar esta pestaña.'
      }</p>`,
    );
    if (received) finish(received);
    else fail(new Error('Has cancelado el inicio de sesión.'));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const cancel = () => fail(new Error('Se ha empezado otro inicio de sesión.'));
  cancelPending = cancel;
  const timer = setTimeout(() => fail(new Error('Se ha agotado el tiempo para iniciar sesión.')), WAIT_MS);

  try {
    const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
    const { client_id: clientId } = await post<{ client_id: string }>(
      '/api/oauth/register',
      {
        client_name: 'Thyratron',
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      false,
    );
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirect,
      scope: 'mcp:tools',
      state,
      resource: RESOURCE,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    openUrl(`${ISSUER}/oauth/authorize?${query}`);
    await requestTokens(clientId, {
      grant_type: 'authorization_code',
      code: await code,
      redirect_uri: redirect,
      code_verifier: verifier,
    });
  } finally {
    clearTimeout(timer);
    if (cancelPending === cancel) cancelPending = undefined;
    server.close();
  }
}

export const searchAccountConnected = () => Boolean(load());

export async function disconnectSearchAccount(): Promise<void> {
  const account = load();
  fs.rmSync(FILE, { force: true });
  if (!account) return;
  await fetch(`${ISSUER}/api/oauth/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: account.clientId, token: account.refresh || account.access }).toString(),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
}

let refreshing: Promise<void> | undefined;

/** Undefined when there is no account or its session has ended; the free access is used then. */
export async function searchAccountToken(): Promise<string | undefined> {
  const account = load();
  if (!account) return undefined;
  if (account.expiresAt > Date.now() + 60_000) return account.access;
  if (!account.refresh) {
    fs.rmSync(FILE, { force: true });
    return undefined;
  }
  // Refresh tokens can be used once: share the request between simultaneous searches.
  refreshing ??= requestTokens(account.clientId, { grant_type: 'refresh_token', refresh_token: account.refresh }, account.refresh)
    .catch((err: Error & { status?: number }) => {
      if (err.status === 400 || err.status === 401) fs.rmSync(FILE, { force: true });
    })
    .finally(() => {
      refreshing = undefined;
    });
  await refreshing;
  const fresh = load();
  return fresh && fresh.expiresAt > Date.now() ? fresh.access : undefined;
}
