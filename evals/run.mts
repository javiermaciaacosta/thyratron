/**
 * Exam with a real model: everyday tasks, graded automatically.
 *   MODEL=qwen4 npm run eval            all tasks
 *   MODEL=qwen4 npm run eval -- web-    only the ones whose name contains "web-"
 *   MEMORY=16000 npm run eval ...       with that many tokens of memory, to test compression
 * Uses the servers and keys of the installed app, in a throwaway home folder.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import type { Conversation } from '../server/types.ts';
import { tasks, type Result, type Task } from './tasks.mts';

const real = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.thyratron', 'settings.json'), 'utf-8'));
const model = process.env.MODEL || real.defaultModel;
const filter = process.argv.slice(2);
const PARALLEL = Number(process.env.PARALLEL || 2);
const LIMIT_MS = Number(process.env.LIMIT_S || 300) * 1000;
const PORT = 5390;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'examen-')));
const data = path.join(home, '.thyratron');
fs.mkdirSync(data, { recursive: true });
const keys = ['omlxBaseUrl', 'omlxApiKey', 'anthropicApiKey', 'geminiApiKey', 'openaiApiKey', 'openaiBaseUrl', 'searchApiKey'];
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...Object.fromEntries(keys.map((k) => [k, real[k]])), defaultModel: model, autoCompactThreshold: Number(process.env.MEMORY) || 0 }), { mode: 0o600 });

const forms: string[] = [];
const site = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (req.url!.startsWith('/ok')) {
    forms.push(req.url!);
    return res.end('<h1>Gracias</h1><p>Tu código es QX-7731</p>');
  }
  res.end('<title>Alta</title><h1>Alta de cliente</h1><form action="/ok"><label>Nombre <input name="nombre"></label><label>Plan <select name="plan"><option value="basico">Básico</option><option value="pro">Pro</option></select></label><button>Enviar</button></form>');
});
await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
const siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;

const chosen = tasks.filter((t) => filter.length === 0 || filter.some((f) => t.id.includes(f)));
const folders = new Map<string, string>();
const chromePath = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`).find((p) => fs.existsSync(p));
const chrome = chosen.some((t) => t.documents) ? await chromium.launch({ executablePath: chromePath }) : undefined;
for (const t of chosen) {
  const ws = path.join(home, 'examen', t.id);
  fs.mkdirSync(ws, { recursive: true });
  folders.set(t.id, ws);
  for (const [name, content] of Object.entries(t.files || {})) {
    fs.mkdirSync(path.dirname(path.join(ws, name)), { recursive: true });
    fs.writeFileSync(path.join(ws, name), content);
  }
  for (const [name, html] of Object.entries(t.documents || {})) {
    const page = await chrome!.newPage();
    await page.setContent(html);
    if (name.endsWith('.pdf')) await page.pdf({ path: path.join(ws, name) });
    else await page.screenshot({ path: path.join(ws, name) });
    await page.close();
  }
}
await chrome?.close();
fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify(chosen.map((t) => ({ id: t.id, name: t.id, path: folders.get(t.id), createdAt: '', updatedAt: '' }))));

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: { ...process.env, HOME: home, THYRATRON_PORT: String(PORT), ELECTRON_DEV: '' },
  stdio: 'ignore',
});
const stop = () => {
  server.kill();
  site.close();
  fs.rmSync(path.join(data, 'settings.json'), { force: true });
};
process.on('SIGINT', () => (stop(), process.exit(1)));
process.on('SIGTERM', () => (stop(), process.exit(1)));
for (let i = 0; i < 150 && !(await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)); i++) await sleep(100);
const headers = {
  'content-type': 'application/json',
  cookie: `agy_session_${PORT}=${fs.readFileSync(path.join(data, `auth-token-${PORT}`), 'utf-8')}`,
};
const api = async <T,>(method: string, url: string, body?: unknown): Promise<T> =>
  (await (await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined })).json()) as T;

// The person would be there to accept; commands still run inside the sandbox.
const approver = setInterval(async () => {
  for (const a of await api<{ toolCall?: { id: string }; id?: string }[]>('GET', '/api/approvals').catch(() => [])) {
    const id = a.toolCall?.id || a.id;
    if (id) await api('POST', `/api/approvals/${id}`, { decision: 'allow' }).catch(() => {});
  }
}, 500);

interface Row { id: string; ok: boolean; why: string; seconds: number; calls: number; failed: number; prompt: number; compacted: boolean; answer: string; steps: string[] }

async function run(t: Task): Promise<Row> {
  const start = Date.now();
  const { id } = await api<Conversation>('POST', '/api/conversations', { projectId: t.id, model });
  let conv!: Conversation;
  let late = false;
  for (const prompt of t.prompts) {
    await api('POST', `/api/conversations/${id}/messages`, { content: prompt.replaceAll('{SITE}', siteUrl), modelOverride: model });
    do {
      await sleep(400);
      conv = await api<Conversation>('GET', `/api/conversations/${id}`);
      // Answers like a person who takes the first option.
      const asked = conv.turns.map((x) => x.pendingQuestion).find((q) => q && !q.answered);
      if (asked) {
        const answers = Object.fromEntries(asked.questions.map((q) => [q.question, q.isMultiSelect ? [q.options[0]] : q.options[0]]));
        await api('POST', `/api/questions/${asked.id}`, { answers });
      }
      late = Date.now() - start > LIMIT_MS;
    } while (conv.runState !== 'idle' && !late);
    if (late) await api('POST', `/api/conversations/${id}/cancel`);
  }
  const calls = conv.turns.flatMap((x) => x.toolCalls || []);
  const answer = conv.turns.at(-1)?.role === 'assistant' ? conv.turns.at(-1)!.content : '';
  let why = '';
  if (late) why = 'fuera de tiempo';
  else if (!answer || conv.turns.at(-1)!.kind === 'error') why = `sin respuesta: ${answer.slice(0, 200)}`;
  else {
    const result: Result = { ws: folders.get(t.id)!, answer, calls, conv, forms, automations: await api('GET', '/api/automations') };
    try {
      why = t.check(result) || '';
    } catch (err) {
      why = String(err instanceof Error ? err.message : err).slice(0, 200);
    }
  }
  return {
    id: t.id, ok: !why, why, seconds: Math.round((Date.now() - start) / 1000), calls: calls.length,
    failed: calls.filter((c) => c.status !== 'done').length,
    prompt: Math.max(0, ...conv.turns.map((x) => x.usage?.promptTokens || 0)), compacted: Boolean(conv.compaction), answer,
    steps: calls.map((c) => `${c.status === 'done' ? '✓' : '✗'} ${c.name} ${JSON.stringify(c.args).slice(0, 200)}${c.status === 'done' ? '' : ` → ${(c.error || '').slice(0, 200)}`}`),
  };
}

const rows: Row[] = [];
const pending = [...chosen];
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let t = pending.shift(); t; t = pending.shift()) {
      const row = await run(t).catch((err): Row => ({ id: t!.id, ok: false, why: String(err), seconds: 0, calls: 0, failed: 0, prompt: 0, compacted: false, answer: '', steps: [] }));
      rows.push(row);
      console.log(`${row.ok ? '✔' : '✖'} ${row.id} · ${row.seconds} s · ${row.calls} llamadas${row.failed ? ` (${row.failed} fallidas)` : ''} · ${row.prompt} tokens${row.compacted ? ' · comprimida' : ''}${row.why ? ` · ${row.why}` : ''}`);
    }
  }),
);
clearInterval(approver);
stop();
const version = JSON.parse(fs.readFileSync('package.json', 'utf-8')).version;
const passed = rows.filter((r) => r.ok).length;
console.log(`\n${passed}/${rows.length} aprobadas · ${model} · versión ${version}`);
fs.mkdirSync('release', { recursive: true });
fs.writeFileSync('release/examen.json', JSON.stringify({ version, model, passed, total: rows.length, rows }, null, 1));
fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
process.exit(passed / rows.length >= 0.9 ? 0 : 1);
