import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { summariseTurns } from '../server/conversationMemory.ts';
import { contextNumbers, explainError, isTransient, ProviderError } from '../server/modelErrors.ts';
import type { Conversation, ConversationTurn } from '../server/types.ts';

/** Long conversations and unreliable model servers. */
const PORT = 5400 + Math.floor(Math.random() * 70);
const BASE = `http://127.0.0.1:${PORT}`;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'memory-')));
const data = path.join(home, '.thyratron');

interface Request {
  model: string;
  messages: { role: string; content: string | null; tool_calls?: { id: string }[]; tool_call_id?: string }[];
  tools?: unknown[];
}
type Reply = { delta?: Record<string, unknown>; status?: number; error?: string; raw?: string; finish?: string };

let proc: ChildProcess;
let headers: Record<string, string>;
let summaries = 0;
let failSummaries = false;
let toolChars = 0;
let requests: Request[] = [];
let script: ((body: Request, n: number) => Reply) | undefined;

const LIMITS: Record<string, number> = { listed: 40_000, hidden: 40_000 };
const content = (delta: string): Reply => ({ delta: { content: delta } });
const call = (id: string, name: string, args: string): Reply => ({
  delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: args } }] },
  finish: 'tool_calls',
});

const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    if (req.url!.endsWith('/models')) {
      return res.end(JSON.stringify({ data: [{ id: 'listed', max_model_len: LIMITS.listed }, { id: 'hidden' }] }));
    }
    const body = JSON.parse(raw) as Request;
    toolChars = Math.max(toolChars, JSON.stringify(body.tools || []).length);
    let reply: Reply;
    if (Math.ceil(raw.length / 3) > LIMITS[body.model]) {
      reply = { status: 400, error: `Prompt is too long: ${Math.ceil(raw.length / 3)} tokens > ${LIMITS[body.model]}` };
    } else if (String(body.messages[0].content).startsWith('Eres la memoria')) {
      summaries++;
      reply = failSummaries ? { status: 400, error: 'no' } : content(`RESUMEN-${summaries}`);
    } else {
      requests.push(body);
      reply = script!(body, requests.length);
    }
    if (reply.status) return res.writeHead(reply.status).end(JSON.stringify({ error: { message: reply.error } }));
    res.setHeader('content-type', 'text/event-stream');
    if (reply.raw !== undefined) return res.end(reply.raw);
    res.end(`data: ${JSON.stringify({ choices: [{ delta: reply.delta, finish_reason: reply.finish || 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
});

const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  assert.ok(res.ok, `${method} ${url}: ${res.status}`);
  return (await res.json()) as T;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const create = async () => (await api<Conversation>('POST', '/api/conversations', {})).id;

async function say(id: string, text: string, model = 'listed'): Promise<Conversation> {
  await api('POST', `/api/conversations/${id}/messages`, { content: text, modelOverride: model });
  for (let i = 0; i < 400; i++) {
    await sleep(50);
    const conv = await api<Conversation>('GET', `/api/conversations/${id}`);
    if (conv.runState === 'idle') return conv;
  }
  throw new Error('El agente no ha terminado');
}

/** The rules every provider enforces. */
function assertValid(body: Request) {
  assert.deepEqual(body.messages.map((m) => m.role === 'system').indexOf(true, 1), -1, 'un solo mensaje de sistema');
  assert.equal(body.messages[1].role, 'user');
  const asked = new Set<string>();
  for (const m of body.messages) {
    for (const c of m.tool_calls || []) asked.add(c.id);
    if (m.role === 'tool') assert.ok(asked.delete(m.tool_call_id!), 'resultado sin llamada');
  }
  assert.equal(asked.size, 0, 'llamada sin resultado');
}

function reset(next: typeof script) {
  requests = [];
  summaries = 0;
  failSummaries = false;
  script = next;
}

before(async () => {
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;
  fs.mkdirSync(path.join(data, 'workspace'), { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ omlxBaseUrl: url, defaultModel: 'listed', executionPolicy: 'full', autoCompactThreshold: 85_000 }));
  proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, HOME: home, THYRATRON_PORT: String(PORT), ELECTRON_DEV: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const token = fs.readFileSync(path.join(data, `auth-token-${PORT}`), 'utf-8');
  headers = { 'content-type': 'application/json', cookie: `agy_session_${PORT}=${token}` };
});
after(() => {
  proc.kill();
  fake.close();
  fake.closeAllConnections();
});

for (const model of ['listed', 'hidden']) {
  test(`a long chat is compressed by itself and stays visible (${model} size)`, async () => {
    reset(() => content('respuesta '.repeat(500)));
    const id = await create();
    let conv!: Conversation;
    for (let i = 0; i < 14; i++) conv = await say(id, `PREGUNTA-${i} ${'dato '.repeat(1200)}`, model);
    assert.ok(summaries >= 1);
    assert.equal(conv.turns.length, 28, 'no se pierde ningún mensaje');
    assert.ok(conv.turns.every((t) => t.kind !== 'error'));
    const last = requests.at(-1)!;
    requests.forEach(assertValid);
    assert.match(String(last.messages[1].content), /RESUMEN-\d+[\s\S]*PREGUNTA-0/);
    assert.match(String(last.messages.at(-1)!.content), /PREGUNTA-13/);

    // A fork from before the summary starts with the original messages.
    const fork = await api<Conversation>('POST', `/api/conversations/${id}/fork`, { turnIndex: 1 });
    await say(fork.id, 'sigue', model);
    assert.doesNotMatch(String(requests.at(-1)!.messages[1].content), /RESUMEN/);
  });
}

test('one very long task is compressed halfway without losing the request', async () => {
  reset((_body, n) => (n <= 30 ? call('call_0', 'run_command', JSON.stringify({ CommandLine: `echo ${n}; yes dato | head -n 2500` })) : content('Hecho.')));
  const conv = await say(await create(), 'ENCARGO-ORIGINAL');
  assert.equal(conv.turns.at(-1)!.content, 'Hecho.');
  assert.equal(conv.turns.flatMap((t) => t.toolCalls || []).length, 30);
  assert.ok(summaries >= 2);
  for (const body of requests) {
    assertValid(body);
    assert.ok(body.messages.some((m) => m.role === 'user' && String(m.content).endsWith('ENCARGO-ORIGINAL')));
  }
});

test('if the summary fails, an extract is kept', async () => {
  reset(() => content('respuesta '.repeat(500)));
  failSummaries = true;
  const id = await create();
  let conv!: Conversation;
  for (let i = 0; i < 12; i++) conv = await say(id, `PREGUNTA-${i} ${'dato '.repeat(1200)}`);
  assert.ok(conv.compaction!.summary.includes('PREGUNTA-0'));
  assert.ok(conv.turns.every((t) => t.kind !== 'error'));
});

test('/compact works on request and explains when there is nothing to do', async () => {
  reset(() => content('respuesta '.repeat(300)));
  const id = await create();
  await say(id, 'uno '.repeat(400));
  await say(id, 'dos');
  let conv = await say(id, '/compact');
  assert.equal(conv.compaction!.summary, 'RESUMEN-1');
  assert.equal(conv.turns.length, 4);
  conv = await say(id, '/compact');
  assert.equal(conv.turns.at(-1)!.kind, 'notice');
  await say(id, 'tres');
  assert.doesNotMatch(JSON.stringify(requests.at(-1)!.messages), /hace falta comprimirla/);
});

test('temporary failures, cut streams and empty replies are retried', async () => {
  const cases: [string, Reply][] = [
    ['503', { status: 503, error: 'loading' }],
    ['cortado', { raw: `data: ${JSON.stringify({ choices: [{ delta: { content: 'A medias' } }] })}\n\n` }],
    ['error dentro', { raw: 'data: {"error":{"message":"server overloaded, try again","code":503}}\n\n' }],
    ['vacío', content('')],
    ['solo pensamiento', content('<think>hmm</think>')],
  ];
  for (const [name, bad] of cases) {
    reset((_b, n) => (n === 1 ? bad : content('Bien.')));
    const conv = await say(await create(), 'hola');
    assert.deepEqual(conv.turns.map((t) => t.content), ['hola', 'Bien.'], name);
  }
});

test('broken tool arguments are not executed and the model can correct them', async () => {
  reset((_b, n) =>
    n === 1
      ? call('a', 'write_file', '{"Path":"x.txt","Content":"hola')
      : n === 2
        ? call('b', 'write_file', '{"Path":"x.txt","Content":"hola"}')
        : content('Hecho.'),
  );
  const conv = await say(await create(), 'escribe');
  assert.deepEqual(conv.turns.flatMap((t) => t.toolCalls || []).map((c) => c.status), ['error', 'done']);
  for (const m of requests[1].messages) for (const c of (m.tool_calls || []) as unknown as { function: { arguments: string } }[]) JSON.parse(c.function.arguments);
});

test('an answer cut by length is continued', async () => {
  reset((_b, n) => (n === 1 ? { ...content('Primera parte'), finish: 'length' } : content(' y segunda.')));
  const conv = await say(await create(), 'cuenta');
  assert.deepEqual(conv.turns.map((t) => t.content), ['cuenta', 'Primera parte', ' y segunda.']);
});

test('a model without tools still answers, and permanent errors are explained once', async () => {
  reset((b) => (b.tools?.length ? { status: 400, error: 'x does not support tools' } : content('Hola.')));
  assert.equal((await say(await create(), 'hola')).turns.at(-1)!.content, 'Hola.');

  reset(() => ({ status: 401, error: 'bad key' }));
  const conv = await say(await create(), 'hola');
  assert.equal(requests.length, 1);
  assert.equal(conv.turns.at(-1)!.kind, 'error');
  assert.match(conv.turns.at(-1)!.content, /API key/);
});

test('writing right after stopping starts a clean turn', async () => {
  reset((b) =>
    String(b.messages.at(-1)!.content).endsWith('lento') ? call('c', 'run_command', '{"CommandLine":"sleep 20"}') : content('Nuevo.'),
  );
  const id = await create();
  await api('POST', `/api/conversations/${id}/messages`, { content: 'lento', modelOverride: 'listed' });
  while (requests.length === 0) await sleep(20);
  await sleep(200);
  await api('POST', `/api/conversations/${id}/cancel`);
  const conv = await say(id, 'rápido');
  assert.equal(conv.turns.at(-1)!.content, 'Nuevo.');
  assertValid(requests.at(-1)!);
});

test('provider messages are understood', () => {
  assert.deepEqual(contextNumbers(new Error('Prompt is too long: 131255 tokens > 131072 maximum')), { used: 131255, limit: 131072 });
  assert.deepEqual(
    contextNumbers(new Error("This model's maximum context length is 128,000 tokens. However, your messages resulted in 130,500 tokens.")),
    { used: 130500, limit: 128000 },
  );
  assert.equal(isTransient(new ProviderError('x', 'insufficient_quota', 429)), false);
  assert.equal(isTransient(new ProviderError('x', 'slow down', 429)), true);
  assert.equal(isTransient(new ProviderError('x', 'bad network config', 400)), false);
  assert.match(explainError(new TypeError('fetch failed'), true, 'http://127.0.0.1:8000/v1'), /servidor de modelos/);
});

test('a huge history is summarised in few calls, newest part included', async () => {
  const turns = Array.from({ length: 200 }, (_, i) => ({
    id: `${i}`,
    role: 'assistant',
    content: `paso ${i}`,
    toolCalls: [{ id: `c${i}`, name: 'run_command', args: {}, status: 'done', output: 'x'.repeat(20_000), startedAt: '' }],
    createdAt: '',
  })) as ConversationTurn[];
  const inputs: string[] = [];
  await summariseTurns({ turns, previous: 'ANTES', maxTokens: 30_000, ask: async (input) => (inputs.push(input), 'ok') });
  assert.ok(inputs.length <= 5, `${inputs.length} llamadas`);
  assert.match(inputs[0], /ANTES/);
  assert.match(inputs.at(-1)!, /paso 199/);
});
test("tool definitions leave room for small models", (t) => { t.diagnostic(`tools: ${toolChars}`); assert.ok(toolChars > 0 && toolChars < 45_000); });
