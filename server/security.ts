import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { authTokenFile } from './paths.ts';
import type { AppSettings } from './types.ts';

const DEV_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173'];

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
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
 *  - Every request needs the per-launch token, as an HttpOnly SameSite=Strict cookie or a Bearer header.
 */
export class ServerSecurity {
  public readonly token = crypto.randomBytes(32).toString('hex');
  private readonly cookieName: string;

  constructor(
    private readonly port: number,
    private readonly remoteAccess: boolean,
    private readonly dev: boolean,
  ) {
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
    return names.map((n) => `${n}:${this.port}`);
  }

  private isTrustedSource(req: IncomingMessage): boolean {
    const hosts = this.allowedHosts();
    if (!hosts.includes((req.headers.host || '').toLowerCase())) return false;
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    return hosts.some((h) => origin === `http://${h}`) || (this.dev && DEV_ORIGINS.includes(origin));
  }

  private hasSession(req: IncomingMessage): boolean {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';
    return safeEqual(bearer || readCookie(req, this.cookieName), this.token);
  }

  public allowUpgrade(req: IncomingMessage): boolean {
    // Browsers always send Origin on WebSocket handshakes.
    return req.headers.origin !== undefined && this.isTrustedSource(req) && this.hasSession(req);
  }

  public middleware = (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (!this.isTrustedSource(req)) {
      res.status(403).json({ error: 'Origen no permitido.' });
      return;
    }
    if (req.path === '/healthz') return next();

    if (req.path === '/auth' && req.method === 'GET') {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (safeEqual(token, this.token)) {
        res.cookie(this.cookieName, this.token, { httpOnly: true, sameSite: 'strict', path: '/' });
        res.setHeader('Cache-Control', 'no-store');
        res.redirect(303, '/');
        return;
      }
    }

    if (this.hasSession(req)) return next();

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
        '<!doctype html><html lang="es"><meta charset="utf-8"><title>Acceso necesario</title><body style="font-family:system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1>Acceso necesario</h1><p>Abre el enlace de acceso que muestra la app en Ajustes → Voz y Red, o el que imprime el servidor en la terminal. El enlace cambia cada vez que se reinicia.</p></body></html>',
      );
  };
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
