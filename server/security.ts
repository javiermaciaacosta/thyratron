import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { authTokenFile } from './paths.ts';
import type { PhoneAccess } from './phoneAccess.ts';
import type { AppSettings } from './types.ts';

const DEV_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173'];

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Logo and name for the home screen: phones ask for them without the session cookie. */
const PUBLIC_FILES = new Set(['/manifest.webmanifest', '/favicon.png', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png']);

const PAGE_STYLE = 'font-family:system-ui;max-width:32rem;margin:15vh auto;padding:0 1.25rem;line-height:1.5';
function page(title: string, body: string): string {
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${title}</title><link rel="icon" href="/favicon.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="apple-mobile-web-app-title" content="Thyratron"><body style="${PAGE_STYLE}"><h1>${title}</h1>${body}</body></html>`;
}

function readCookie(req: IncomingMessage, name: string): string {
  for (const part of (req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

export function lanAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((entries) => entries || [])
    .filter((e) => e.family === 'IPv4' && !e.internal)
    .map((e) => e.address);
}

/** 100.64.0.0/10, the range Tailscale gives to devices. */
export function isTailscaleAddress(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b >= 64 && b < 128;
}

/** Short-lived tokens that can only call the workflow endpoint (handed to Python workflow scripts). */
const workflowTokens = new Set<string>();
export function issueWorkflowToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  workflowTokens.add(token);
  return token;
}
export function revokeWorkflowToken(token: string): void {
  workflowTokens.delete(token);
}

/**
 * Guards the local server, which can run shell commands and holds API keys:
 *  - Host must be ours (blocks DNS rebinding).
 *  - Origin, when present, must be ours (blocks other websites).
 *  - Every request needs the per-launch token, as an HttpOnly SameSite=Strict cookie or a Bearer header,
 *    or the key of a paired phone, as the same kind of cookie.
 */
export class ServerSecurity {
  public readonly token = crypto.randomBytes(32).toString('hex');
  private readonly cookieName: string;
  private readonly phoneCookie: string;

  constructor(
    private readonly port: number,
    private readonly remoteAccess: boolean,
    private readonly dev: boolean,
    private readonly phone: PhoneAccess,
  ) {
    this.phoneCookie = `agy_phone_${port}`;
    this.cookieName = `agy_session_${port}`;
  }

  /** Written once the port is ours, so the desktop shell (same user) can sign itself in. */
  public persistToken(): void {
    const file = authTokenFile(this.port);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, this.token, { encoding: 'utf-8', mode: 0o600 });
  }

  public loginPath(): string {
    return `/auth?token=${this.token}`;
  }

  private allowedHosts(): string[] {
    const names = ['127.0.0.1', 'localhost', ...(this.remoteAccess ? lanAddresses() : [])];
    const phoneHost = this.phone.host();
    return [...names.map((n) => `${n}:${this.port}`), ...(phoneHost ? [phoneHost] : [])];
  }

  private isTrustedSource(req: IncomingMessage): boolean {
    const hosts = this.allowedHosts();
    if (!hosts.includes((req.headers.host || '').toLowerCase())) return false;
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    return hosts.some((h) => origin === `http://${h}`) || (this.dev && DEV_ORIGINS.includes(origin));
  }

  /** Id of the paired phone making the request, if any. */
  public phoneOf(req: IncomingMessage): string | null {
    return this.phone.deviceFor(readCookie(req, this.phoneCookie));
  }

  /** The app on the Mac itself, as opposed to a paired phone. */
  public hasSession(req: IncomingMessage): boolean {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';
    return safeEqual(bearer || readCookie(req, this.cookieName), this.token);
  }

  public allowUpgrade(req: IncomingMessage): boolean {
    // Browsers always send Origin on WebSocket handshakes.
    return req.headers.origin !== undefined && this.isTrustedSource(req) && (this.hasSession(req) || this.phoneOf(req) !== null);
  }

  public middleware = (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (!this.isTrustedSource(req)) {
      res.status(403).json({ error: 'Origen no permitido.' });
      return;
    }
    if (req.path === '/healthz') return next();
    if (req.method === 'GET' && PUBLIC_FILES.has(req.path)) return next();

    if (req.path === '/auth' && req.method === 'GET') {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (safeEqual(token, this.token)) {
        res.cookie(this.cookieName, this.token, { httpOnly: true, sameSite: 'strict', path: '/' });
        res.setHeader('Cache-Control', 'no-store');
        res.redirect(303, '/');
        return;
      }
    }

    if (req.path === '/pair') return this.pairPage(req, res);

    if (this.hasSession(req) || this.phoneOf(req)) return next();

    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (bearer && workflowTokens.has(bearer) && req.method === 'POST' && req.path === '/api/workflows/agent-turn') {
      return next();
    }

    if (req.path.startsWith('/api/')) {
      res.status(401).json({ error: 'Sesión no válida. Vuelve a abrir la app desde su enlace de acceso.' });
      return;
    }
    res
      .status(401)
      .type('html')
      .send(
        page(
          'Conecta este dispositivo',
          '<p>En tu Mac, abre Thyratron, entra en <b>Ajustes → Móvil</b>, pulsa <b>Conectar un móvil</b> y escanea el código con la cámara.</p>',
        ),
      );
  };

  /** Opening the link only shows a button, so that link previews cannot use up the code. */
  private pairPage(req: Request, res: Response): void {
    const code = typeof req.query.code === 'string' && /^[\w-]{43}$/.test(req.query.code) ? req.query.code : '';
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'POST') {
      const key = code && this.phone.pair(code, req.headers['user-agent'] || '', readCookie(req, this.phoneCookie));
      if (key) {
        res.cookie(this.phoneCookie, key, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 400 * 86_400_000 });
        res.redirect(303, '/');
        return;
      }
    }
    if (!code || !this.phone.pairingValid(code)) {
      res
        .status(410)
        .type('html')
        .send(page('Este código ya no vale', '<p>Cada código sirve una sola vez y caduca a los 10 minutos. Pide otro en tu Mac: <b>Ajustes → Móvil</b>.</p>'));
      return;
    }
    // With no-referrer the browser would send "Origin: null" and the form would be refused.
    res.setHeader('Referrer-Policy', 'same-origin');
    res
      .type('html')
      .send(
        page(
          'Conectar con tu Mac',
          `<p>Desde este dispositivo podrás usar Thyratron y todo lo que hace en tu Mac. Conéctalo solo si es tuyo.</p><form method="post" action="/pair?code=${code}"><button style="font:inherit;font-weight:600;width:100%;padding:.9rem;border:0;border-radius:.8rem;background:#2563eb;color:#fff">Conectar este dispositivo</button></form>`,
        ),
      );
  }
}

// ================= API keys never leave the server in full =================
export const SECRET_KEYS = ['omlxApiKey', 'anthropicApiKey', 'geminiApiKey', 'openaiApiKey', 'searchApiKey'] as const;
const MASK = '••••';

export function redactSettings(settings: AppSettings): AppSettings {
  const out = { ...settings };
  for (const k of SECRET_KEYS) {
    const value = settings[k];
    out[k] = value ? `${MASK}${value.length >= 16 ? value.slice(-4) : ''}` : '';
  }
  return out;
}

/** Keeps known settings only, and ignores masked secrets echoed back by the UI. */
export function sanitizeSettingsPatch(body: unknown, defaults: AppSettings): Partial<AppSettings> {
  if (!body || typeof body !== 'object') return {};
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (!Object.hasOwn(defaults, k)) continue;
    if ((SECRET_KEYS as readonly string[]).includes(k) && (typeof v !== 'string' || v.includes(MASK))) continue;
    patch[k] = v;
  }
  return patch as Partial<AppSettings>;
}
