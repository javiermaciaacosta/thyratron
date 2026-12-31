import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { parseExa, parseParallel, parseSearchResults, searchWeb } from '../server/webSearch.ts';
import { fitContext, RepeatGuard } from '../server/turnGuards.ts';
import { inlineLocalImages } from '../server/macDocuments.ts';
import type { Conversation, SkillDefinition, ToolCallRecord } from '../server/types.ts';

/** Runs the agent's real tools: a fake model asks for whatever calls the test puts in the message. */
const PORT = 5300 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-')));
const data = path.join(home, '.thyratron');
const ws = path.join(data, 'workspace');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const mac = process.platform === 'darwin';
const chrome = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].some((n) => fs.existsSync(`/Applications/${n}.app`));

let proc: ChildProcess;
let tooLong = 0;
let headers: Record<string, string>;
let site = '';
const prompts: string[] = [];

const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    if (req.url!.startsWith('/big')) return res.writeHead(200, { 'content-type': 'text/plain' }).end('dato '.repeat(3000));
    if (req.url === '/page') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(
        '<title>Prueba</title><h1>Caf&eacute; &amp; t&#233;</h1><input id="q" placeholder="Nombre"><select id="s"><option value="a">A</option><option value="b">B</option></select><button onclick="document.title=\'Pulsado\'">Pulsar</button><div style="height:3000px"></div>',
      );
      return;
    }
    if (req.url!.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'fake' }] }));
    if (!req.url!.endsWith('/chat/completions')) return res.writeHead(404).end();
    const body = JSON.parse(raw) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const messages = body.messages;
    if (raw.length > 200_000) {
      tooLong++;
      return res.writeHead(400).end('{"error":{"message":"Prompt is too long: 131255 tokens > 131072 maximum context length"}}');
    }
    const last = messages.at(-1)!;
    const text = typeof last.content === 'string' ? last.content : JSON.stringify(last.content);
    let delta: Record<string, unknown> = { content: 'Listo.' };
    const ask = messages.map((m) => String(m.content)).filter((c) => /(^|\n)(BUCLE|LARGO)$/.test(c)).at(-1);
    if (ask) {
      // A stubborn model: keeps calling tools for as long as it is given any.
      const page = ask.endsWith('BUCLE') ? '/page' : `/big?n=${messages.length}`;
      delta = body.tools?.length
        ? { tool_calls: [{ index: 0, id: `c${messages.length}`, type: 'function', function: { name: 'web_fetch', arguments: JSON.stringify({ Url: site + page }) } }] }
        : { content: 'Respuesta final.' };
    } else if (last.role === 'user') {
      prompts.push(text);
      const calls = text.match(/CALLS:(.*):END/s);
      if (calls) {
        delta = {
          tool_calls: (JSON.parse(calls[1]) as [string, unknown][]).map(([name, args], index) => ({
            index,
            id: `call_${Date.now()}_${index}`,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })),
        };
      }
    }
    res.setHeader('content-type', 'text/event-stream');
    res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
});

const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  assert.ok(res.ok, `${method} ${url}: ${res.status}`);
  return (await res.json()) as T;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(body: Record<string, unknown>, until: (c: Conversation) => boolean = (c) => c.runState === 'idle') {
  const { id } = await api<Conversation>('POST', '/api/conversations', {});
  await api('POST', `/api/conversations/${id}/messages`, { modelOverride: 'fake', ...body });
  for (let i = 0; i < 600; i++) {
    const conv = await api<Conversation>('GET', `/api/conversations/${id}`);
    if (conv.turns.length > 1 && until(conv)) return conv;
    await sleep(100);
  }
  throw new Error('El agente no ha terminado');
}

const toolCalls = (conv: Conversation) => conv.turns.flatMap((t) => t.toolCalls || []);
const run = async (...calls: [string, Record<string, unknown>][]) =>
  toolCalls(await send({ content: `CALLS:${JSON.stringify(calls)}:END` }));

/** Every call must succeed; returns the outputs. */
async function ok(...calls: [string, Record<string, unknown>][]): Promise<string[]> {
  const records = await run(...calls);
  assert.equal(records.length, calls.length);
  return records.map((r: ToolCallRecord) => {
    assert.equal(r.status, 'done', `${r.name}: ${r.error}`);
    return r.output || '';
  });
}

before(async () => {
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'p', path: ws, createdAt: '', updatedAt: '' }]));
  fs.writeFileSync(
    path.join(data, 'settings.json'),
    JSON.stringify({ omlxBaseUrl: `${site}/v1`, defaultModel: 'fake', executionPolicy: 'full' }),
  );
  proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, HOME: home, THYRATRON_PORT: String(PORT), ELECTRON_DEV: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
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

test('files, commands and progress', async () => {
  const out = await ok(
    ['write_file', { Path: 'src/a.txt', Content: 'hola mundo\n' }],
    ['edit_file', { Path: 'src/a.txt', Target: 'mundo', Replacement: 'Thyratron' }],
    ['read_file', { Path: 'src/a.txt' }],
    ['list_dir', { Path: 'src' }],
    ['find_files', { Pattern: 'a\\.txt' }],
    ['search_files', { Query: 'thyratron' }],
    ['run_command', { CommandLine: 'cat src/a.txt' }],
    ['run_command', { CommandLine: 'cat', IsDaemon: true }],
    ['manage_task', { Action: 'list' }],
    ['update_focus', { focus: 'Probando' }],
    ['update_steps', { steps: [{ title: 'x', status: 'done' }] }],
    ['write_artifact', { Title: 'Plan', Filename: 'plan.md', Kind: 'plan', Content: '# Plan' }],
    ['web_fetch', { Url: `${site}/page` }],
    ['schedule', { DurationSeconds: 3000, Prompt: 'x' }],
  );
  assert.match(out[2], /hola Thyratron/);
  assert.match(out[5], /a\.txt:1/);
  assert.match(out[6], /Exit code: 0\nhola Thyratron/);
  assert.match(out[8], /\[running\] cat/);
  assert.match(out[12], /Café & té/);
});

test('subagents, swarm and workflows', async () => {
  const out = await ok(
    ['define_subagent', { Name: 'mío', Description: 'd', SystemPrompt: 's' }],
    ['invoke_subagent', { Role: 'R', TypeName: 'mío', Prompt: 'hola' }],
    ['manage_subagents', { Action: 'list' }],
    ['swarm', { action: 'add', name: 'w', brief: 'b', n: 2 }],
    ['swarm', { action: 'status' }],
    [
      'run_workflow',
      { Description: 'd', Args: { ok: true, none: null }, Script: 'r = await parallel([1, 2], lambda i: agent(f"tarea {i}"))\nreturn [r, args]' },
    ],
  );
  assert.match(out[1], /Listo\./);
  assert.match(out[4], /w-2: done/);
  assert.match(out[5], /'Listo\.', 'Listo\.'.*'ok': True/s);
});

test('built-in skills are installed, listed and usable with a slash', async () => {
  const { skills } = await api<{ skills: SkillDefinition[] }>('GET', '/api/customizations');
  const builtin = skills.filter((s) => s.scope === 'builtin');
  assert.equal(builtin.length, fs.readdirSync('skills').filter((n) => !n.startsWith('.')).length);
  for (const s of builtin) assert.ok(s.description.length > 20 && s.description.length <= 180, s.name);
  await send({ content: '/excel haz una tabla' });
  assert.match(prompts.at(-1)!, /\[SKILL excel\][\s\S]*crear_xlsx\.py[\s\S]*haz una tabla/);
});

test('Excel, PowerPoint and Word files are created and read back', { skip: !mac }, async () => {
  const skill = (p: string) => path.join(data, 'builtin', 'skills', p);
  fs.writeFileSync(path.join(ws, 'img.png'), Buffer.from(PNG, 'base64'));
  const book = {
    hojas: [
      {
        nombre: 'Ventas & más',
        columnas: [{ titulo: 'Día', formato: 'fecha' }, { titulo: 'Total', formato: 'euro' }],
        filas: [['2026-01-15', 19.9], [null, '=B2*2']],
        totales: ['Total', '=SUM(B2:B3)'],
      },
    ],
  };
  const deck = {
    diapositivas: [
      { titulo: 'Portada <1>', subtitulo: 'S' },
      { titulo: 'Puntos', puntos: ['uno', 'dos'], imagen: 'img.png', notas: 'nota' },
      { titulo: 'Tabla', tabla: [['A', 'B'], ['1', '2']] },
    ],
  };
  const out = await ok(
    ['write_file', { Path: 'l.json', Content: JSON.stringify(book) }],
    ['run_command', { CommandLine: `python3 "${skill('excel/scripts/crear_xlsx.py')}" l.json l.xlsx` }],
    ['read_file', { Path: 'l.xlsx' }],
    ['write_file', { Path: 'p.json', Content: JSON.stringify(deck) }],
    ['run_command', { CommandLine: `python3 "${skill('powerpoint/scripts/crear_pptx.py')}" p.json p.pptx` }],
    ['read_file', { Path: 'p.pptx' }],
    ['write_file', { Path: 'w.html', Content: '<meta charset="utf-8"><h1>Título</h1><p>Año nuevo</p>' }],
    ['run_command', { CommandLine: 'textutil -convert docx w.html -output w.docx && textutil -convert rtf w.html -output w.rtf' }],
    ['read_file', { Path: 'w.docx' }],
    ['read_file', { Path: 'w.rtf' }],
  );
  assert.match(out[2], /Ventas & más[\s\S]*Día \| Total[\s\S]*46037 \| 19\.9/);
  assert.match(out[5], /3 diapositivas[\s\S]*Portada <1>[\s\S]*uno\ndos/);
  assert.match(out[8], /Año nuevo/);
  assert.match(out[9], /Año nuevo/);
});

test('PDF files are created, read page by page and attached', { skip: !mac || !chrome }, async () => {
  fs.writeFileSync(path.join(ws, 'img.png'), Buffer.from(PNG, 'base64'));
  const out = await ok(
    ['create_pdf', { OutputPath: 'd.pdf', Html: '<h1>Página uno</h1><img src="img.png"><h1 style="break-before:page">Página dos</h1>' }],
    ['read_file', { Path: 'd.pdf', IncludeImages: true }],
    ['generate_image', { Prompt: 'icono', Html: '<svg width="256" height="256"><rect width="256" height="256" fill="red"/></svg>' }],
  );
  assert.match(out[1], /Página 1\/2[\s\S]*Página uno[\s\S]*Página 2\/2[\s\S]*Página dos/);
  const dataUrl = `data:application/pdf;base64,${fs.readFileSync(path.join(ws, 'd.pdf')).toString('base64')}`;
  const conv = await send({ content: 'mira', attachments: [{ id: '1', name: '../../x y.pdf', mimeType: 'application/pdf', size: 1, dataUrl }] });
  const saved = conv.turns[0].attachments![0];
  assert.equal(saved.dataUrl, undefined);
  assert.ok(saved.path!.startsWith(path.join(data, 'artifacts', conv.id, 'uploads') + path.sep));
  assert.ok(prompts.at(-1)!.includes(saved.path!));
});

test('the browser tools work on a real page', { skip: !chrome }, async () => {
  const out = await ok(
    ['browser_navigate', { Url: `${site}/page` }],
    ['browser_type', { Target: 'e1', Text: 'Ana' }],
    ['browser_select', { Target: 'e2', Value: 'b' }],
    ['browser_hover', { Target: 'e3' }],
    ['browser_click', { Target: 'e3' }],
    ['browser_eval', { Script: 'document.querySelector("#q").value + document.querySelector("#s").value' }],
    ['browser_scroll', { Direction: 'down' }],
    ['browser_press_key', { Key: 'Escape' }],
    ['browser_wait', { Text: 'Café' }],
    ['browser_screenshot', {}],
    ['browser_tabs', { Action: 'new', Url: `${site}/page` }],
    ['browser_snapshot', {}],
    ['open_browser', { Url: `${site}/page` }],
  );
  assert.match(out[4], /Título: Pulsado/);
  assert.match(out[5], /"Anab"/);
});

test('skills, scheduled tasks and themes can be created from the chat', async () => {
  const out = await ok(
    ['create_skill', { Name: 'mi skill', Description: 'Algo útil', Instructions: 'Paso 1' }],
    ['manage_automation', { Action: 'create', Name: 'Diaria', Cron: '0 9 * * *', Prompt: 'Resume' }],
    ['create_theme', { Name: 'Noche', Mode: 'dark', Background: '#101010', Card: '#181818', Foreground: '#ffffff', Primary: '#ffb454' }],
  );
  assert.match(out[0], /\/mi-skill/);
  const [auto] = await api<{ id: string; enabled: boolean; nextRunAt: string }[]>('GET', '/api/automations');
  assert.ok(auto.enabled && auto.nextRunAt);
  assert.equal((await api<{ themeId: string }>('GET', '/api/settings')).themeId, 'noche');
  await ok(['manage_automation', { Action: 'disable', Id: auto.id }], ['manage_automation', { Action: 'delete', Id: auto.id }]);
  const [bad] = await run(['manage_automation', { Action: 'create', Name: 'x', Cron: '99 9 * * *', Prompt: 'x' }]);
  assert.equal(bad.status, 'error');
  assert.equal((await api<unknown[]>('GET', '/api/automations')).length, 0);
});

test('without an image provider the agent is told, instead of getting a fake picture', async () => {
  const [image] = await run(['generate_image', { Prompt: 'un gato' }]);
  assert.equal(image.status, 'error');
  assert.match(image.error!, /Html/);
});

test('outside Full Access, lasting changes wait for the user, and stopping releases every wait', async () => {
  await api('PATCH', '/api/settings', { executionPolicy: 'auto' });
  const waiting = (c: Conversation) => c.runState === 'waiting_approval';
  for (const call of [
    ['create_skill', { Name: 'oculta', Description: 'd', Instructions: 'i' }],
    ['manage_automation', { Action: 'create', Name: 'oculta', Cron: '0 9 * * *', Prompt: 'p' }],
    ['ask_question', { questions: [{ question: '¿?', options: ['a', 'b'] }] }],
  ]) {
    const conv = await send({ content: `CALLS:${JSON.stringify([call])}:END` }, waiting);
    await api('POST', `/api/conversations/${conv.id}/cancel`);
    for (let i = 0; i < 50; i++) {
      const status = toolCalls(await api<Conversation>('GET', `/api/conversations/${conv.id}`))[0].status;
      if (status === 'denied' || status === 'error') break;
      assert.ok(i < 49, `${String(call[0])} sigue esperando`);
      await sleep(50);
    }
  }
  assert.equal(fs.existsSync(path.join(data, 'skills', 'oculta')), false);
  const [secret, pdf] = await run(
    ['read_file', { Path: path.join(data, 'settings.json') }],
    ['create_pdf', { OutputPath: path.join(data, 'settings.json'), Html: 'x' }],
  );
  assert.equal(secret.status, 'denied');
  assert.equal(pdf.status, 'denied');
  await api('PATCH', '/api/settings', { executionPolicy: 'full' });
});

test('only allowed local images are embedded in documents', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
  fs.writeFileSync(path.join(dir, 'a.png'), 'x');
  const html = '<img alt="a" src="a.png"><img src="https://x.test/b.png">';
  assert.match(inlineLocalImages(html, dir, () => true), /src="data:image\/png;base64,eA=="><img src="https:/);
  assert.equal(inlineLocalImages(html, dir, () => false), html);
});

test('the document scripts need nothing outside the Python standard library', () => {
  for (const file of ['excel/scripts/crear_xlsx.py', 'powerpoint/scripts/crear_pptx.py']) {
    const r = spawnSync('python3', ['-I', '-S', `skills/${file}`], { encoding: 'utf-8' });
    assert.match(r.stderr, /Uso: python3/);
  }
});

test('search results keep their summary and real address', () => {
  const html =
    '<a rel="nofollow" class="result__a" href="//d.test/l/?uddg=https%3A%2F%2Fa.test%2Fx&amp;rut=1">T <b>uno</b></a> <a class="result__snippet" href="#">Res&uacute;men <b>1</b></a><a class="result__a" href="https://b.test/">Dos</a>';
  assert.deepEqual(parseSearchResults(html), [
    { title: 'T uno', url: 'https://a.test/x', snippet: 'Resúmen 1' },
    { title: 'Dos', url: 'https://b.test/', snippet: '' },
  ]);
});

test('search works without a key and moves on when a service fails', async () => {
  const real = globalThis.fetch;
  const used: string[] = [];
  const reply = (text: string) => new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } }).replace('"jsonrpc":"2.0",', '')}\n\n`);
  const run = (routes: Record<string, () => Response>) => {
    used.length = 0;
    globalThis.fetch = (async (url: string) => {
      const host = new URL(url).hostname;
      used.push(host);
      return routes[host]?.() ?? new Response('captcha', { status: 202 });
    }) as typeof fetch;
    return searchWeb('x', new AbortController().signal);
  };
  try {
    const exa = 'Title: Manual\nURL: https://a.test/m.pdf\nPublished: N/A\nHighlights:\nUno\n\n...\n\n<1,84 kg dos\n\nTitle: Otro\nURL: https://b.test/\nHighlights:\ntres';
    assert.equal(parseExa(exa).length, 2);
    assert.equal((await run({ 'mcp.exa.ai': () => reply(exa) })).hits[0].url, 'https://a.test/m.pdf');
    assert.deepEqual(used, ['mcp.exa.ai']);
    const parallel = JSON.stringify({ results: [{ title: 'P', url: 'https://p.test/', excerpts: ['a', 'b'] }, { url: 'javascript:x' }] });
    assert.deepEqual(parseParallel(parallel), [{ title: 'P', url: 'https://p.test/', snippet: 'a … b' }]);
    assert.equal((await run({ 'mcp.exa.ai': () => new Response('', { status: 429 }), 'mcp.parallel.ai': () => reply(parallel) })).hits[0].title, 'P');
    await assert.rejects(run({}), /no está disponible/);
  } finally {
    globalThis.fetch = real;
  }
});

test('a model stuck in a loop is stopped and still answers', async () => {
  const conv = await send({ content: 'BUCLE' });
  const calls = toolCalls(conv);
  assert.equal(calls.filter((c) => c.status === 'done').length, 2);
  assert.ok(calls.length <= 6, `${calls.length} llamadas`);
  assert.equal(conv.turns.at(-1)!.content, 'Respuesta final.');
});

test('long research fits in the model memory and always ends with an answer', async () => {
  const conv = await send({ content: 'LARGO' });
  assert.equal(conv.turns.at(-1)!.content, 'Respuesta final.');
  assert.ok(toolCalls(conv).length > 70);
  assert.ok(tooLong > 0, 'la prueba debe provocar el error de memoria');
});

test('repeating is allowed when something may have changed', () => {
  const guard = new RepeatGuard();
  const read = () => {
    const refused = guard.check('read_file', { Path: 'a' });
    if (!refused) guard.note('read_file', { Path: 'a' }, 'x');
    return !refused;
  };
  assert.deepEqual([read(), read(), read()], [true, true, false]);
  guard.note('edit_file', { Path: 'a' }, 'ok');
  assert.ok(read());
});

test('making room never touches what the user wrote', () => {
  const long = 'u'.repeat(30_000);
  const messages = [
    { role: 'user' as const, content: long },
    ...Array.from({ length: 8 }, (_, i) => ({ role: 'tool' as const, tool_call_id: `${i}`, content: 't'.repeat(30_000) })),
  ];
  assert.ok(fitContext(messages, 30_000));
  assert.equal(messages[0].content, long);
  assert.ok(messages[1].content.length < 600);
});
