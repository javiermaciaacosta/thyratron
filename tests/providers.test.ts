import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { listAllModels, streamUniversalCompletion } from '../server/omlxClient.ts';
import type { AppSettings } from '../server/types.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const settings = {
  omlxBaseUrl: 'http://127.0.0.1:11434',
  omlxApiKey: '',
  anthropicApiKey: 'a',
  geminiApiKey: 'g',
  openaiApiKey: 'o',
  openaiBaseUrl: 'https://openrouter.ai/api/v1',
} as AppSettings;

function mockFetch(routes: Record<string, unknown>) {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.body) {
      bodies.push(JSON.parse(String(init.body)));
      return new Response('data: {"type":"message_stop"}\n\ndata: [DONE]\n\n');
    }
    const key = Object.keys(routes).find((k) => String(url).startsWith(k));
    return key ? Response.json(routes[key]) : new Response('', { status: 401 });
  }) as typeof fetch;
  return bodies;
}

const supported = { supported: true };
const anthropicList = {
  data: [
    {
      id: 'claude-opus-5-6',
      capabilities: { thinking: { types: { adaptive: supported } }, effort: { high: supported, xhigh: supported } },
    },
    { id: 'claude-opus-4-6', capabilities: { thinking: { types: { adaptive: supported } }, effort: { high: supported } } },
  ],
};

test('each user sees the models of their own servers and accounts', async () => {
  mockFetch({
    'http://127.0.0.1:11434/v1/models': { data: [{ id: 'qwen-local' }] },
    'https://api.anthropic.com/v1/models': anthropicList,
    'https://generativelanguage.googleapis.com': { data: [{ id: 'models/gemini-x' }, { id: 'models/text-embedding-1' }] },
    'https://openrouter.ai/api/v1/models': { data: [{ id: 'mistralai/some-model' }, { id: 'openai/gpt-x' }] },
  });
  const { models } = await listAllModels(settings);
  assert.deepEqual(
    models.map((m) => m.id),
    [
      'qwen-local',
      'anthropic/claude-opus-5-6',
      'anthropic/claude-opus-4-6',
      'gemini/gemini-x',
      'openai/mistralai/some-model',
      'openai/openai/gpt-x',
    ],
  );
});

test('a rejected key is reported', async () => {
  mockFetch({});
  const { providers } = await listAllModels(settings);
  assert.match(providers.anthropic.error || '', /rechazada/);
  assert.match(providers.gemini.error || '', /rechazada/);
});

test('request parameters match what each model accepts', async () => {
  const bodies = mockFetch({ 'https://api.anthropic.com/v1/models': anthropicList });
  await listAllModels(settings);
  const send = (model: string, effort: 'low' | 'extra') =>
    streamUniversalCompletion({ settings, model, effort, maxTokens: 100, messages: [{ role: 'user', content: 'hola' }] });

  await send('anthropic/claude-opus-5-6', 'extra');
  await send('anthropic/claude-opus-4-6', 'extra');
  await send('anthropic/claude-haiku-4-5', 'extra');
  await send('openai/openai/gpt-5', 'low');
  await send('qwen-local', 'low');
  const [opus, opus46, haiku, gpt, local] = bodies;

  assert.deepEqual(opus.output_config, { effort: 'xhigh' });
  assert.equal((opus.thinking as { type: string }).type, 'adaptive');
  assert.equal('temperature' in opus, false);
  assert.deepEqual(opus46.output_config, { effort: 'high' });
  assert.deepEqual(haiku.thinking, { type: 'enabled', budget_tokens: 20_000 });
  assert.equal(gpt.model, 'openai/gpt-5');
  assert.equal('temperature' in gpt, false);
  assert.equal(gpt.max_completion_tokens, 100);
  assert.equal(local.temperature, 0.3);
  assert.equal(local.max_tokens, 100);
});
