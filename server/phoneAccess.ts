import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { PHONE_FILE as FILE } from './paths.ts';
import { lanAddresses } from './security.ts';

/**
 * Use of the app from a phone outside home, over the person's own Tailscale network (private and encrypted).
 * The server listens on the Tailscale address only, and each phone is paired once with a QR code.
 */
const CLIS = process.env.THYRATRON_TAILSCALE_CLI
  ? [process.env.THYRATRON_TAILSCALE_CLI]
  : ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];
const PAIRING_MS = 10 * 60_000;
const CHECK_MS = 15_000;

interface Device {
  id: string;
  name: string;
  hash: string;
  createdAt: string;
  lastSeenAt: string;
}
interface Saved {
  enabled: boolean;
  keepAwake: boolean;
  devices: Device[];
}
export interface TailscaleState {
  installed: boolean;
  ip: string | null;
  /** The person already has a phone in the same Tailscale account. */
  phone: boolean;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const random = () => crypto.randomBytes(32).toString('base64url');

export async function tailscaleState(): Promise<TailscaleState> {
  const cli = CLIS.find((c) => fs.existsSync(c));
  if (!cli) return { installed: false, ip: null, phone: false };
  const out = await new Promise<string>((resolve) =>
    execFile(
      cli,
      ['status', '--json'],
      { timeout: 5000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, TAILSCALE_BE_CLI: '1' } },
      (_err, stdout) => resolve(stdout),
    ),
  );
  try {
    const s = JSON.parse(out) as {
      BackendState?: string;
      Self?: { TailscaleIPs?: string[] };
      Peer?: Record<string, { OS?: string }> | null;
    };
    const ip = s.BackendState === 'Running' ? s.Self?.TailscaleIPs?.find((a) => a.includes('.')) : undefined;
    return {
      installed: true,
      ip: ip && lanAddresses().includes(ip) ? ip : null,
      phone: Object.values(s.Peer || {}).some((p) => /^(ios|android)$/i.test(p.OS || '')),
    };
  } catch {
    return { installed: true, ip: null, phone: false };
  }
}

function deviceName(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent)) return 'iPad';
  if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? 'Móvil Android' : 'Tableta Android';
  return 'Navegador';
}

export class PhoneAccess {
  private saved: Saved = { enabled: false, keepAwake: true, devices: [] };
  private pairing: { hash: string; expiresAt: number } | null = null;
  private listener: http.Server | null = null;
  private ip: string | null = null;
  private error = '';
  private awake: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly sockets = new Map<Duplex, string>();
  private createListener: (() => http.Server) | null = null;

  constructor(
    private readonly port: number,
    /** The main server already listens on every address (Wi-Fi access is on). */
    private readonly listeningEverywhere: boolean,
  ) {
    try {
      this.saved = { ...this.saved, ...(JSON.parse(fs.readFileSync(FILE, 'utf-8')) as Partial<Saved>) };
    } catch {}
  }

  public start(createListener: () => http.Server): void {
    this.createListener = createListener;
    this.timer = setInterval(() => void this.sync(), CHECK_MS);
    this.timer.unref();
    void this.sync();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.awake?.kill();
    this.listener?.close();
  }

  /** `ip:port` on which phones may talk to us right now. */
  public host(): string | null {
    return this.saved.enabled && this.ip ? `${this.ip}:${this.port}` : null;
  }

  public async status() {
    const tailscale = await tailscaleState();
    return {
      enabled: this.saved.enabled,
      keepAwake: this.saved.keepAwake,
      installed: tailscale.installed,
      connected: Boolean(tailscale.ip),
      phone: tailscale.phone,
      ready: Boolean(this.host()),
      error: this.error,
      devices: this.saved.devices.map(({ hash: _hash, ...d }) => d),
    };
  }

  public async configure(patch: { enabled?: unknown; keepAwake?: unknown }): Promise<void> {
    if (typeof patch.enabled === 'boolean') this.saved.enabled = patch.enabled;
    if (typeof patch.keepAwake === 'boolean') this.saved.keepAwake = patch.keepAwake;
    this.save();
    if (!this.saved.enabled) {
      this.pairing = null;
      this.disconnect();
    }
    await this.sync();
  }

  // ---- Pairing ----
  public newPairing(): { url: string; expiresAt: number } | null {
    const host = this.host();
    if (!host) return null;
    const code = random();
    this.pairing = { hash: sha(code), expiresAt: Date.now() + PAIRING_MS };
    return { url: `http://${host}/pair?code=${code}`, expiresAt: this.pairing.expiresAt };
  }

  public pairingValid(code: string): boolean {
    return Boolean(this.saved.enabled && this.pairing && Date.now() < this.pairing.expiresAt && sha(code) === this.pairing.hash);
  }

  /** Uses up the code and returns the phone's own key. */
  public pair(code: string, userAgent: string, previousKey: string): string | null {
    if (!this.pairingValid(code)) return null;
    this.pairing = null;
    const previous = this.deviceFor(previousKey);
    if (previous) this.saved.devices = this.saved.devices.filter((d) => d.id !== previous);
    const key = random();
    const now = new Date().toISOString();
    this.saved.devices.push({ id: crypto.randomUUID(), name: deviceName(userAgent), hash: sha(key), createdAt: now, lastSeenAt: now });
    this.save();
    this.keepAwake();
    return key;
  }

  public deviceFor(key: string): string | null {
    if (!key || !this.saved.enabled) return null;
    const hash = sha(key);
    const device = this.saved.devices.find((d) => d.hash === hash);
    if (!device) return null;
    if (Date.now() - Date.parse(device.lastSeenAt) > 5 * 60_000) {
      device.lastSeenAt = new Date().toISOString();
      this.save();
    }
    return device.id;
  }

  public forget(id: string): void {
    this.saved.devices = this.saved.devices.filter((d) => d.id !== id);
    this.save();
    this.disconnect(id);
    this.keepAwake();
  }

  /** Remembers a phone's live connections so that removing the phone cuts them at once. */
  public track(socket: Duplex, device: string): void {
    this.sockets.set(socket, device);
    socket.once('close', () => this.sockets.delete(socket));
  }

  private disconnect(device?: string): void {
    for (const [socket, owner] of this.sockets) if (!device || owner === device) socket.destroy();
  }

  private save(): void {
    const tmp = `${FILE}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.saved, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  }

  // ---- Listening ----
  private sync(): Promise<void> {
    this.queue = this.queue.then(() => this.apply()).catch((err) => console.error('[phone]', err));
    return this.queue;
  }

  private async apply(): Promise<void> {
    this.keepAwake();
    if (!this.saved.enabled) return this.close();
    if (this.ip && lanAddresses().includes(this.ip)) return;
    this.close();
    const { ip } = await tailscaleState();
    if (!ip) return;
    if (!this.listeningEverywhere) {
      const listener = this.createListener!();
      try {
        await new Promise<void>((resolve, reject) => {
          listener.once('error', reject);
          listener.listen(this.port, ip, resolve);
        });
      } catch (err) {
        this.error = `No se ha podido abrir la conexión: ${err instanceof Error ? err.message : String(err)}`;
        return;
      }
      listener.on('error', (err) => console.error('[phone]', err));
      this.listener = listener;
    }
    this.error = '';
    this.ip = ip;
  }

  private close(): void {
    this.listener?.close();
    this.listener?.closeAllConnections();
    this.listener = null;
    this.ip = null;
    this.error = '';
  }

  /** -s only applies while plugged in, so it never drains the battery. */
  private keepAwake(): void {
    const wanted = this.saved.enabled && this.saved.keepAwake && this.saved.devices.length > 0;
    if (wanted && !this.awake) {
      const p = spawn('/usr/bin/caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' });
      p.on('error', () => {});
      p.on('exit', () => {
        if (this.awake === p) this.awake = null;
      });
      this.awake = p;
    } else if (!wanted && this.awake) {
      this.awake.kill();
      this.awake = null;
    }
  }
}
