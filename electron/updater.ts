import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * Updates the server and UI without a new DMG:
 *  1. Download update.json from the latest GitHub release and check its signature.
 *  2. Download update.bin, check its hash and unpack it into runtime-next/.
 *  3. On the next launch runtime-next/ becomes runtime/, keeping the old one as runtime-prev/.
 *  4. If the new version does not start, go back to the previous one.
 */
export interface UpdateManifest {
  version: string;
  buildId: string;
  builtAt: string;
  notes?: string;
  /** Lowest shell (DMG) generation that can run this update. */
  minShell: number;
  size: number;
  sha256: string;
}

export interface UpdaterOptions {
  dataDir: string;
  /** Folder URL that contains update.json and update.bin. */
  baseUrl: string;
  downloadPage: string;
  publicKey: string;
  shell: number;
  currentVersion: string;
}

const MAX_UPDATE_BYTES = 100 * 1024 * 1024;

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch {
    return null;
  }
}

const dirs = (dataDir: string) => ({
  current: path.join(dataDir, 'runtime'),
  next: path.join(dataDir, 'runtime-next'),
  previous: path.join(dataDir, 'runtime-prev'),
  staging: path.join(dataDir, 'runtime-staging'),
  failed: path.join(dataDir, 'update-failed.json'),
  installer: path.join(dataDir, 'update-installer.json'),
});

const remove = (target: string) => fs.rmSync(target, { recursive: true, force: true });

export function verifyManifest(text: string, publicKey: string): UpdateManifest {
  const { payload, signature } = JSON.parse(text) as { payload: string; signature: string };
  const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (!crypto.verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))) {
    throw new Error('La firma de la actualización no es válida.');
  }
  return JSON.parse(payload) as UpdateManifest;
}

export function unpackBundle(bundle: Buffer, target: string): void {
  const files = JSON.parse(gunzipSync(bundle).toString('utf-8')) as Record<string, string>;
  for (const [name, content] of Object.entries(files)) {
    const file = path.resolve(target, name);
    if (!/^(server|web-dist)\//.test(name) || !file.startsWith(target + path.sep)) {
      throw new Error(`Archivo inesperado en la actualización: ${name}`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(content, 'base64'));
  }
  if (!fs.existsSync(path.join(target, 'server', 'server.cjs')) || !fs.existsSync(path.join(target, 'web-dist', 'index.html'))) {
    throw new Error('La actualización está incompleta.');
  }
}

async function download(url: string, timeoutMs: number): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${url}`);
  if (Number(res.headers.get('content-length') || 0) > MAX_UPDATE_BYTES) throw new Error('Actualización demasiado grande.');
  return Buffer.from(await res.arrayBuffer());
}

export type UpdateResult = 'up-to-date' | 'staged' | 'needs-installer';

export async function checkForUpdate(opts: UpdaterOptions): Promise<UpdateResult> {
  const d = dirs(opts.dataDir);
  const manifest = verifyManifest((await download(`${opts.baseUrl}/update.json`, 15_000)).toString('utf-8'), opts.publicKey);

  // Compare with the newest version we already have, so an old release can never replace a newer one.
  const known = [d.current, d.next]
    .map((dir) => readJson<UpdateManifest>(path.join(dir, 'manifest.json'))?.version || '0')
    .concat(opts.currentVersion);
  const isNew = known.every((v) => compareVersions(manifest.version, v) > 0);
  const failed = readJson<{ buildId: string }>(d.failed);
  if (!isNew || failed?.buildId === manifest.buildId) return 'up-to-date';

  if (manifest.minShell > opts.shell) {
    fs.writeFileSync(
      d.installer,
      JSON.stringify({ version: manifest.version, notes: manifest.notes, url: opts.downloadPage }),
    );
    return 'needs-installer';
  }

  const bundle = await download(`${opts.baseUrl}/update.bin`, 10 * 60_000);
  const hash = crypto.createHash('sha256').update(bundle).digest('hex');
  if (bundle.length !== manifest.size || hash !== manifest.sha256) {
    throw new Error('El archivo descargado no coincide con el publicado.');
  }

  remove(d.staging);
  fs.mkdirSync(d.staging, { recursive: true });
  unpackBundle(bundle, d.staging);
  fs.writeFileSync(path.join(d.staging, 'manifest.json'), JSON.stringify(manifest, null, 2));
  remove(d.next);
  fs.renameSync(d.staging, d.next);
  return 'staged';
}

/** Call before starting the server: never swaps files under a running app. */
export function applyStagedUpdate(dataDir: string, appVersion: string): void {
  const d = dirs(dataDir);
  const installer = readJson<{ version: string }>(d.installer);
  if (installer && compareVersions(appVersion, installer.version) >= 0) remove(d.installer);
  if (!fs.existsSync(path.join(d.next, 'manifest.json'))) return;
  remove(d.previous);
  if (fs.existsSync(d.current)) fs.renameSync(d.current, d.previous);
  fs.renameSync(d.next, d.current);
}

/** The current version did not start: remember it as bad and restore the previous one. */
export function rollBack(dataDir: string): void {
  const d = dirs(dataDir);
  const bad = readJson<UpdateManifest>(path.join(d.current, 'manifest.json'));
  if (bad) fs.writeFileSync(d.failed, JSON.stringify({ buildId: bad.buildId, version: bad.version }));
  remove(d.current);
  if (fs.existsSync(d.previous)) fs.renameSync(d.previous, d.current);
}

export function autoUpdateEnabled(dataDir: string): boolean {
  return readJson<{ autoUpdateEnabled?: boolean }>(path.join(dataDir, 'settings.json'))?.autoUpdateEnabled !== false;
}

/** One-time copy of the data from the app's previous name. The old folder is left untouched. */
export function importLegacyData(legacyDir: string, dataDir: string): boolean {
  if (fs.existsSync(dataDir) || !fs.existsSync(legacyDir)) return false;
  const staging = `${dataDir}-import`;
  remove(staging);
  fs.cpSync(legacyDir, staging, {
    recursive: true,
    // Skip old app code, session tokens and Chrome's lock files.
    filter: (src) => !/^(runtime|auth-token|Singleton|update-)/.test(path.basename(src)) || src === legacyDir,
  });
  // Saved chats and projects point at files by absolute path.
  const rewrite = (file: string) => {
    const text = fs.readFileSync(file, 'utf-8');
    const updated = text.split(`${legacyDir}/`).join(`${dataDir}/`);
    if (updated !== text) fs.writeFileSync(file, updated);
  };
  for (const dir of ['', 'conversations']) {
    const full = path.join(staging, dir);
    if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full)) if (name.endsWith('.json')) rewrite(path.join(full, name));
  }
  fs.chmodSync(staging, 0o700);
  fs.renameSync(staging, dataDir);
  return true;
}
