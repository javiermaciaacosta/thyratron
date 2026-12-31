import crypto from 'node:crypto';
import { ProviderError } from './modelErrors.ts';
import type { AppSettings, OmlxModelInfo, ThinkingEffort, TokenUsage } from './types.ts';

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: OpenAIToolCall[];
}

export interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface OpenAIToolSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface StreamCompletionResult {
  content: string;
  thinking: string;
  toolCalls: OpenAIToolCall[];
  usage: TokenUsage;
  finishReason?: string;
}

export interface ProviderStatusSummary {
  omlx: { online: boolean; count: number; error?: string };
  anthropic: { configured: boolean; count: number; error?: string };
  gemini: { configured: boolean; count: number; error?: string };
  openai: { configured: boolean; count: number; error?: string };
}

// Shown only when the provider's own model list cannot be fetched.
const ANTHROPIC_FALLBACK_MODELS: OmlxModelInfo[] = [
  { id: 'anthropic/claude-opus-5-6', label: 'Claude Opus 5.6', provider: 'anthropic', context_length: 1_000_000 },
  { id: 'anthropic/claude-sonnet-5-6', label: 'Claude Sonnet 5.6', provider: 'anthropic', context_length: 1_000_000 },
  { id: 'anthropic/claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', context_length: 1_000_000 },
];

const GEMINI_FALLBACK_MODELS: OmlxModelInfo[] = [
  { id: 'gemini/gemini-2.5-pro', label: 'Gemini 2.5 Pro', provider: 'gemini', context_length: 1_000_000 },
  { id: 'gemini/gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'gemini', context_length: 1_000_000 },
];

const OPENAI_FALLBACK_MODELS: OmlxModelInfo[] = [
  { id: 'openai/gpt-4.1', label: 'GPT-4.1', provider: 'openai', context_length: 1_000_000 },
  { id: 'openai/gpt-4.1-mini', label: 'GPT-4.1 Mini', provider: 'openai', context_length: 1_000_000 },
];

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

interface AnthropicModel {
  id: string;
  display_name?: string;
  max_input_tokens?: number;
  capabilities?: {
    thinking?: { types?: { adaptive?: { supported?: boolean }; enabled?: { supported?: boolean } } };
    effort?: Record<string, { supported?: boolean } | boolean | undefined>;
  } | null;
}

/** Capabilities reported by the Models API, keyed by raw model ID. */
const anthropicModelInfo = new Map<string, AnthropicModel>();

/** Context size of each model, as listed by its provider or learned from its errors. */
const contextWindows = new Map<string, number>();
const asked = new Map<string, number>();

function reportedContext(m: unknown): number | undefined {
  const r = m as Record<string, unknown> & { meta?: Record<string, unknown>; top_provider?: Record<string, unknown> };
  const found = [
    r.context_length,
    r.loaded_context_length,
    r.max_model_len,
    r.max_context_window,
    r.context_window,
    r.max_context_length,
    r.max_input_tokens,
    r.meta?.n_ctx,
  ].find((n) => Number(n) >= 1024);
  return found ? Number(found) : undefined;
}

function remember(models: OmlxModelInfo[]): OmlxModelInfo[] {
  for (const m of models) if (m.context_length && !contextWindows.has(m.id)) contextWindows.set(m.id, m.context_length);
  return models;
}

export function learnContextWindow(model: string, tokens: number) {
  if (tokens >= 1024) contextWindows.set(model, tokens);
}

/** Undefined when neither the provider nor past errors tell. */
export async function getContextWindow(settings: AppSettings, model: string): Promise<number | undefined> {
  const { provider } = detectModelProvider(model);
  if (!contextWindows.has(model) && Date.now() - (asked.get(model) || 0) > 600_000) {
    asked.set(model, Date.now());
    try {
      if (provider === 'omlx') remember((await listOmlxModels(settings.omlxBaseUrl, settings.omlxApiKey)).models);
      else if (provider === 'anthropic' && settings.anthropicApiKey) remember(await listAnthropicModels(settings.anthropicApiKey.trim()));
      else if (provider === 'openai' && settings.openaiApiKey) {
        remember(await listOpenAiModels(settings.openaiBaseUrl || 'https://api.openai.com/v1', settings.openaiApiKey.trim()));
      }
    } catch {}
  }
  return contextWindows.get(model);
}

async function fetchJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (!res.ok) {
    throw new Error(res.status === 401 || res.status === 403 ? `API key rechazada (HTTP ${res.status})` : `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

function anthropicHeaders(apiKey: string): Record<string, string> {
  return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
}

async function listAnthropicModels(apiKey: string): Promise<OmlxModelInfo[]> {
  const json = await fetchJson<{ data?: AnthropicModel[] }>(
    'https://api.anthropic.com/v1/models?limit=1000',
    anthropicHeaders(apiKey),
  );
  return (json.data || []).map((m) => {
    anthropicModelInfo.set(m.id, m);
    return {
      id: `anthropic/${m.id}`,
      label: m.display_name || m.id,
      provider: 'anthropic' as const,
      context_length: m.max_input_tokens,
    };
  });
}

async function listGeminiModels(apiKey: string): Promise<OmlxModelInfo[]> {
  const json = await fetchJson<{ data?: Array<{ id: string }> }>(`${GEMINI_BASE_URL}/models`, {
    Authorization: `Bearer ${apiKey}`,
  });
  return (json.data || [])
    .map((m) => m.id.replace(/^models\//, ''))
    .filter((id) => /^(gemini|gemma)/i.test(id) && !/(embedding|image|tts|audio|live|veo|aqa)/i.test(id))
    .map((id) => ({ id: `gemini/${id}`, label: id, provider: 'gemini' as const }));
}

async function listOpenAiModels(baseUrl: string, apiKey: string): Promise<OmlxModelInfo[]> {
  const base = normalizeBaseUrl(baseUrl);
  const json = await fetchJson<{ data?: Array<{ id: string }> }>(`${base}/models`, { Authorization: `Bearer ${apiKey}` });
  const sizes = new Map((json.data || []).map((m) => [m.id, reportedContext(m)]));
  let ids = (json.data || []).map((m) => m.id);
  // OpenAI also lists non-chat models. Other compatible providers are shown in full.
  if (new URL(base).hostname === 'api.openai.com') {
    ids = ids.filter(
      (id) =>
        /^(ft:)?(gpt-|o\d|chatgpt-)/i.test(id) && !/(audio|realtime|image|tts|transcribe|instruct|search)/i.test(id),
    );
  }
  // The prefix is stripped once before calling the provider, so IDs like "openai/gpt-x" survive on OpenRouter.
  return ids.map((id) => ({ id: `openai/${id}`, label: id, provider: 'openai' as const, context_length: sizes.get(id) }));
}

/** Thinking/sampling parameters differ by Claude generation; sending the wrong ones is a 400. */
function anthropicTuning(model: string, effort: ThinkingEffort, maxTokens: number | undefined, temperature: number | undefined) {
  const caps = anthropicModelInfo.get(model)?.capabilities;
  const legacy = /^claude-(3|(opus|sonnet|haiku)-4($|-[0-5]($|-)|-\d{8}))/.test(model);
  const adaptive = caps?.thinking?.types?.adaptive?.supported ?? !legacy;

  if (adaptive) {
    const supports = (level: string) => {
      const entry = caps?.effort?.[level];
      return typeof entry === 'object' ? Boolean(entry.supported) : !caps?.effort;
    };
    const wanted = effort === 'extra' ? 'xhigh' : effort;
    return {
      max_tokens: Math.max(maxTokens || 0, 32_000),
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: supports(wanted) ? wanted : 'high' },
    };
  }

  const budget = { low: 0, medium: 4096, high: 10_000, extra: 20_000 }[effort];
  // Claude 3.5 and earlier have no thinking and an 8K output cap.
  const canThink = budget > 0 && (caps?.thinking?.types?.enabled?.supported ?? !/^claude-3-(5|opus|haiku|sonnet)/.test(model));
  return canThink
    ? { max_tokens: Math.max(maxTokens || 8192, budget + 6144), thinking: { type: 'enabled', budget_tokens: budget } }
    : { max_tokens: maxTokens || 8192, temperature: temperature ?? 0.3 };
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || 'http://127.0.0.1:8000/v1').trim().replace(/\/+$/, '');
  return trimmed.endsWith('/v1') || trimmed.includes('/v1beta/openai') ? trimmed : `${trimmed}/v1`;
}

export function detectModelProvider(modelId: string): {
  provider: 'omlx' | 'anthropic' | 'gemini' | 'openai';
  rawModel: string;
} {
  if (modelId.startsWith('anthropic/')) return { provider: 'anthropic', rawModel: modelId.slice('anthropic/'.length) };
  if (modelId.startsWith('gemini/')) return { provider: 'gemini', rawModel: modelId.slice('gemini/'.length) };
  if (modelId.startsWith('openai/')) return { provider: 'openai', rawModel: modelId.slice('openai/'.length) };
  return { provider: 'omlx', rawModel: modelId };
}

export async function listOmlxModels(baseUrl: string, apiKey?: string): Promise<{
  online: boolean;
  models: OmlxModelInfo[];
  error?: string;
}> {
  const url = `${normalizeBaseUrl(baseUrl)}/models`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { online: false, models: [], error: `HTTP ${res.status} ${res.statusText}` };
    }
    const json = (await res.json()) as { data?: OmlxModelInfo[] };
    const models = (Array.isArray(json.data) ? json.data : []).map((m) => ({
      ...m,
      context_length: reportedContext(m),
      label: m.label || m.id,
      provider: 'omlx' as const,
    }));
    return { online: true, models };
  } catch (err) {
    return {
      online: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listAllModels(settings: AppSettings): Promise<{
  online: boolean;
  models: OmlxModelInfo[];
  error?: string;
  providers: ProviderStatusSummary;
}> {
  type Listing = { configured: boolean; models: OmlxModelInfo[]; error?: string };
  const load = async (
    key: string | undefined,
    list: (key: string) => Promise<OmlxModelInfo[]>,
    fallback: OmlxModelInfo[],
  ): Promise<Listing> => {
    const apiKey = key?.trim();
    if (!apiKey) return { configured: false, models: [] };
    try {
      return { configured: true, models: await list(apiKey) };
    } catch (err) {
      return { configured: true, models: fallback, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const openaiBase = settings.openaiBaseUrl || 'https://api.openai.com/v1';
  const [omlxRes, anthropic, gemini, openai] = await Promise.all([
    listOmlxModels(settings.omlxBaseUrl, settings.omlxApiKey),
    load(settings.anthropicApiKey, listAnthropicModels, ANTHROPIC_FALLBACK_MODELS),
    load(settings.geminiApiKey, listGeminiModels, GEMINI_FALLBACK_MODELS),
    load(
      settings.openaiApiKey,
      (key) => listOpenAiModels(openaiBase, key),
      openaiBase.includes('api.openai.com') ? OPENAI_FALLBACK_MODELS : [],
    ),
  ]);

  const status = (l: Listing) => ({ configured: l.configured, count: l.models.length, error: l.error });
  return {
    online: omlxRes.online || anthropic.configured || gemini.configured || openai.configured,
    models: remember([...omlxRes.models, ...anthropic.models, ...gemini.models, ...openai.models]),
    error: omlxRes.error,
    providers: {
      omlx: { online: omlxRes.online, count: omlxRes.models.length, error: omlxRes.error },
      anthropic: status(anthropic),
      gemini: status(gemini),
      openai: status(openai),
    },
  };
}

function tryRepairToolJson(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '{}';
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // Remove trailing commas before } or ]
    const cleaned = trimmed.replace(/,\s*([}\]])/g, '$1');
    try {
      JSON.parse(cleaned);
      return cleaned;
    } catch {
      return trimmed;
    }
  }
}

/**
 * Streams a chat completion from any OpenAI-compatible server (oMLX local, Google Gemini OpenAI endpoint,
 * OpenAI, OpenRouter), handling native `reasoning_content`/`reasoning` deltas, inline `<think>...</think>`,
 * streaming OpenAI `tool_calls`, and fallback `<tool_call>` XML/fenced recovery for local MLX models.
 */
export async function streamOmlxCompletion(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  messages: OpenAIMessage[];
  tools?: OpenAIToolSpec[];
  effort?: ThinkingEffort;
  temperature?: number;
  maxTokens?: number;
  providerLabel?: string;
  signal?: AbortSignal;
  onContentDelta?: (delta: string) => void;
  onThinkingDelta?: (delta: string) => void;
}): Promise<StreamCompletionResult> {
  const url = `${normalizeBaseUrl(params.baseUrl)}/chat/completions`;
  const body: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  // OpenAI reasoning models reject a custom temperature and the old max_tokens name.
  const isOpenAiReasoning = /^(openai\/)?(o\d|gpt-[5-9])/i.test(params.model);
  if (!isOpenAiReasoning) body.temperature = params.temperature ?? 0.3;
  if (params.maxTokens) body[isOpenAiReasoning ? 'max_completion_tokens' : 'max_tokens'] = params.maxTokens;
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = 'auto';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    throw await ProviderError.fromResponse(params.providerLabel || 'oMLX', res);
  }

  let content = '';
  let thinking = '';
  let finishReason: string | undefined;
  const usage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const toolCallsMap = new Map<number, OpenAIToolCall>();

  let ended = false;

  // State machine to separate inline <think>...</think> blocks cleanly in real time
  let insideThinkTag = false;
  let pendingTagBuf = '';

  const flushVisibleOrThink = (chunk: string) => {
    let buf = pendingTagBuf + chunk;
    pendingTagBuf = '';

    while (buf.length > 0) {
      if (!insideThinkTag) {
        const openIdx = buf.indexOf('<think>');
        if (openIdx !== -1) {
          const before = buf.slice(0, openIdx);
          if (before) {
            content += before;
            params.onContentDelta?.(before);
          }
          insideThinkTag = true;
          buf = buf.slice(openIdx + '<think>'.length);
        } else {
          const partialMatch = buf.match(/<t(?:h(?:i(?:n(?:k)?)?)?)?$/);
          if (partialMatch) {
            const safe = buf.slice(0, partialMatch.index);
            if (safe) {
              content += safe;
              params.onContentDelta?.(safe);
            }
            pendingTagBuf = partialMatch[0];
          } else {
            content += buf;
            params.onContentDelta?.(buf);
          }
          break;
        }
      } else {
        const closeIdx = buf.indexOf('</think>');
        if (closeIdx !== -1) {
          const inside = buf.slice(0, closeIdx);
          if (inside) {
            thinking += inside;
            params.onThinkingDelta?.(inside);
          }
          insideThinkTag = false;
          buf = buf.slice(closeIdx + '</think>'.length);
        } else {
          const partialMatch = buf.match(/<\/(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/);
          if (partialMatch) {
            const safe = buf.slice(0, partialMatch.index);
            if (safe) {
              thinking += safe;
              params.onThinkingDelta?.(safe);
            }
            pendingTagBuf = partialMatch[0];
          } else {
            thinking += buf;
            params.onThinkingDelta?.(buf);
          }
          break;
        }
      }
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });

    const lines = sseBuffer.split('\n');
    sseBuffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        ended = true;
        continue;
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (parsed.error) {
        const e = parsed.error as { message?: string; code?: unknown } | string;
        const code = typeof e === 'object' ? Number(e.code) : NaN;
        throw new ProviderError(
          params.providerLabel || 'oMLX',
          typeof e === 'string' ? e : e.message || JSON.stringify(e),
          code >= 400 && code < 600 ? code : undefined,
        );
      }

      if (parsed.usage && typeof parsed.usage === 'object') {
        const u = parsed.usage as Record<string, number>;
        usage.promptTokens = u.prompt_tokens ?? usage.promptTokens;
        usage.completionTokens = u.completion_tokens ?? usage.completionTokens;
        usage.totalTokens = u.total_tokens ?? usage.promptTokens + usage.completionTokens;
      }

      const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
      if (!choices || choices.length === 0) continue;
      const choice = choices[0];
      if (typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
        ended = true;
      }

      const delta = choice.delta as Record<string, unknown> | undefined;
      if (!delta) continue;

      const reasoningDelta =
        (typeof delta.reasoning_content === 'string' && delta.reasoning_content) ||
        (typeof delta.reasoning === 'string' && delta.reasoning) ||
        '';
      if (reasoningDelta) {
        thinking += reasoningDelta;
        params.onThinkingDelta?.(reasoningDelta);
      }

      if (typeof delta.content === 'string' && delta.content.length > 0) {
        flushVisibleOrThink(delta.content);
      }

      const tcDeltas = delta.tool_calls as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(tcDeltas)) {
        for (const tc of tcDeltas) {
          const idx = typeof tc.index === 'number' ? tc.index : 0;
          let existing = toolCallsMap.get(idx);
          if (!existing) {
            existing = {
              id: (typeof tc.id === 'string' && tc.id) || `call_${Date.now()}_${idx}`,
              type: 'function',
              function: { name: '', arguments: '' },
            };
            toolCallsMap.set(idx, existing);
          }
          if (typeof tc.id === 'string' && tc.id) existing.id = tc.id;
          const fn = tc.function as Record<string, unknown> | undefined;
          if (fn) {
            if (typeof fn.name === 'string') existing.function.name += fn.name;
            if (typeof fn.arguments === 'string') existing.function.arguments += fn.arguments;
          }
        }
      }
    }
  }

  if (!ended) throw new ProviderError(params.providerLabel || 'oMLX', 'conexión cortada a mitad de respuesta');

  if (pendingTagBuf) {
    if (insideThinkTag) {
      thinking += pendingTagBuf;
      params.onThinkingDelta?.(pendingTagBuf);
    } else {
      content += pendingTagBuf;
      params.onContentDelta?.(pendingTagBuf);
    }
  }

  // Some templates open the thinking block themselves, so only its end arrives.
  const strayEnd = content.lastIndexOf('</think>');
  if (strayEnd !== -1) {
    thinking += content.slice(0, strayEnd);
    content = content.slice(strayEnd + '</think>'.length).trimStart();
  }

  const toolCalls = Array.from(toolCallsMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => ({
      ...tc,
      // Some local servers number calls per response ("call_0"); approvals need unique IDs.
      id: /^(call|tool)?_?\d{1,3}$/.test(tc.id) ? `call_${crypto.randomUUID()}` : tc.id,
      function: {
        name: tc.function.name.trim(),
        arguments: tryRepairToolJson(tc.function.arguments),
      },
    }))
    .filter((tc) => tc.function.name.length > 0);

  // Fallback recovery for local models that emit <tool_call>{...}</tool_call> or ```tool_call\n{...}\n```
  if (toolCalls.length === 0 && (content.includes('<tool_call>') || content.includes('```tool_call'))) {
    const patterns = [/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, /```tool_call\s*([\s\S]*?)\s*```/g];
    let idx = 0;
    for (const regex of patterns) {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(content)) !== null) {
        try {
          const obj = JSON.parse(tryRepairToolJson(match[1])) as { name?: string; arguments?: unknown };
          if (obj.name) {
            toolCalls.push({
              id: `call_xml_${Date.now()}_${idx++}`,
              type: 'function',
              function: {
                name: obj.name,
                arguments:
                  typeof obj.arguments === 'string'
                    ? tryRepairToolJson(obj.arguments)
                    : JSON.stringify(obj.arguments ?? {}),
              },
            });
          }
        } catch {
          // ignore malformed fallback block
        }
      }
      if (toolCalls.length > 0) {
        content = content.replace(regex, '').trim();
        break;
      }
    }
  }

  return { content, thinking, toolCalls, usage, finishReason };
}

/**
 * Native Anthropic Messages API streaming client (official API key from Claude Console).
 * Supports Extended Thinking, Prompt Caching, Multimodal Vision, and native Tool Use.
 */
async function streamAnthropicCompletion(params: {
  apiKey: string;
  model: string;
  messages: OpenAIMessage[];
  tools?: OpenAIToolSpec[];
  effort?: ThinkingEffort;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onContentDelta?: (delta: string) => void;
  onThinkingDelta?: (delta: string) => void;
}): Promise<StreamCompletionResult> {
  const systemParts: string[] = [];
  const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];

  const pushMsg = (role: 'user' | 'assistant', blocks: Array<Record<string, unknown>>) => {
    if (blocks.length === 0) return;
    const prev = anthropicMessages[anthropicMessages.length - 1];
    if (prev && prev.role === role) {
      prev.content.push(...blocks);
    } else {
      anthropicMessages.push({ role, content: blocks });
    }
  };

  for (const m of params.messages) {
    if (m.role === 'system') {
      if (typeof m.content === 'string' && m.content.trim()) systemParts.push(m.content);
      continue;
    }
    if (m.role === 'user') {
      if (typeof m.content === 'string') {
        pushMsg('user', [{ type: 'text', text: m.content }]);
      } else if (Array.isArray(m.content)) {
        const blocks: Array<Record<string, unknown>> = [];
        for (const part of m.content) {
          if (part.type === 'text') {
            blocks.push({ type: 'text', text: part.text });
          } else if (part.type === 'image_url') {
            const match = part.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              blocks.push({
                type: 'image',
                source: { type: 'base64', media_type: match[1], data: match[2] },
              });
            }
          }
        }
        pushMsg('user', blocks);
      }
      continue;
    }
    if (m.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (typeof m.content === 'string' && m.content.trim()) {
        blocks.push({ type: 'text', text: m.content });
      }
      if (m.tool_calls && m.tool_calls.length > 0) {
        for (const tc of m.tool_calls) {
          let input: Record<string, unknown> = {};
          try {
            input = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
          } catch {}
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
        }
      }
      pushMsg('assistant', blocks);
      continue;
    }
    if (m.role === 'tool') {
      pushMsg('user', [
        {
          type: 'tool_result',
          tool_use_id: m.tool_call_id || 'tool_0',
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
        },
      ]);
    }
  }

  const body: Record<string, unknown> = {
    model: params.model,
    stream: true,
    messages: anthropicMessages,
    ...anthropicTuning(params.model, params.effort || 'high', params.maxTokens, params.temperature),
  };
  if (systemParts.length > 0) {
    body.system = [
      {
        type: 'text',
        text: systemParts.join('\n\n'),
        cache_control: { type: 'ephemeral' },
      },
    ];
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t, idx) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
      ...(idx === params.tools!.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
    }));
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...anthropicHeaders(params.apiKey),
    },
    body: JSON.stringify(body),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    throw await ProviderError.fromResponse('Anthropic', res);
  }

  let content = '';
  let thinking = '';
  let finishReason: string | undefined;
  const usage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const toolBlocks = new Map<number, OpenAIToolCall>();
  let ended = false;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });
    const lines = sseBuffer.split('\n');
    sseBuffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;

      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (ev.type === 'error') {
        const e = ev.error as { message?: string; type?: string } | undefined;
        throw new ProviderError('Anthropic', `${e?.type || 'error'}: ${e?.message || ''}`, e?.type === 'overloaded_error' ? 529 : undefined);
      } else if (ev.type === 'message_stop') {
        ended = true;
      } else if (ev.type === 'message_start') {
        const u = (ev.message as { usage?: Record<string, number> } | undefined)?.usage;
        usage.promptTokens = (u?.input_tokens || 0) + (u?.cache_read_input_tokens || 0) + (u?.cache_creation_input_tokens || 0);
      } else if (ev.type === 'message_delta') {
        const u = ev.usage as { output_tokens?: number } | undefined;
        if (u?.output_tokens) usage.completionTokens = u.output_tokens;
        usage.totalTokens = usage.promptTokens + usage.completionTokens;
        const d = ev.delta as { stop_reason?: string } | undefined;
        if (d?.stop_reason) finishReason = d.stop_reason;
      } else if (ev.type === 'content_block_start') {
        const idx = typeof ev.index === 'number' ? ev.index : 0;
        const block = ev.content_block as { type?: string; id?: string; name?: string } | undefined;
        if (block?.type === 'tool_use') {
          toolBlocks.set(idx, {
            id: block.id || `toolu_${Date.now()}_${idx}`,
            type: 'function',
            function: { name: block.name || '', arguments: '' },
          });
        }
      } else if (ev.type === 'content_block_delta') {
        const idx = typeof ev.index === 'number' ? ev.index : 0;
        const delta = ev.delta as { type?: string; text?: string; thinking?: string; partial_json?: string } | undefined;
        if (!delta) continue;
        if (delta.type === 'text_delta' && delta.text) {
          content += delta.text;
          params.onContentDelta?.(delta.text);
        } else if (delta.type === 'thinking_delta' && delta.thinking) {
          thinking += delta.thinking;
          params.onThinkingDelta?.(delta.thinking);
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const tb = toolBlocks.get(idx);
          if (tb) tb.function.arguments += delta.partial_json;
        }
      }
    }
  }

  if (!ended) throw new ProviderError('Anthropic', 'conexión cortada a mitad de respuesta');

  const toolCalls = Array.from(toolBlocks.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => ({
      ...tc,
      function: {
        name: tc.function.name,
        arguments: tryRepairToolJson(tc.function.arguments),
      },
    }))
    .filter((tc) => tc.function.name.length > 0);

  if (finishReason === 'refusal') {
    throw new Error('Claude ha rechazado esta petición por motivos de seguridad. Reformúlala o elige otro modelo.');
  }

  return { content, thinking, toolCalls, usage, finishReason };
}

/**
 * Universal model router: dispatches seamlessly to oMLX (local), Anthropic Claude API,
 * Google Gemini API, or OpenAI/OpenRouter based on the selected model ID.
 */
export async function streamUniversalCompletion(params: {
  settings: AppSettings;
  model: string;
  messages: OpenAIMessage[];
  tools?: OpenAIToolSpec[];
  effort?: ThinkingEffort;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onContentDelta?: (delta: string) => void;
  onThinkingDelta?: (delta: string) => void;
}): Promise<StreamCompletionResult> {
  const { provider, rawModel } = detectModelProvider(params.model);

  if (provider === 'anthropic') {
    const apiKey = params.settings.anthropicApiKey?.trim();
    if (!apiKey) {
      throw new Error('Falta tu Anthropic API Key. Añádela en Ajustes → Proveedores y Modelos.');
    }
    return streamAnthropicCompletion({
      apiKey,
      model: rawModel,
      messages: params.messages,
      tools: params.tools,
      effort: params.effort,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      signal: params.signal,
      onContentDelta: params.onContentDelta,
      onThinkingDelta: params.onThinkingDelta,
    });
  }

  if (provider === 'gemini') {
    const apiKey = params.settings.geminiApiKey?.trim();
    if (!apiKey) {
      throw new Error('Falta tu Google Gemini API Key. Añádela en Ajustes → Proveedores y Modelos.');
    }
    return streamOmlxCompletion({
      baseUrl: GEMINI_BASE_URL,
      apiKey,
      model: rawModel,
      messages: params.messages,
      tools: params.tools,
      effort: params.effort,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      providerLabel: 'Google Gemini API',
      signal: params.signal,
      onContentDelta: params.onContentDelta,
      onThinkingDelta: params.onThinkingDelta,
    });
  }

  if (provider === 'openai') {
    const apiKey = params.settings.openaiApiKey?.trim();
    if (!apiKey) {
      throw new Error('Falta tu OpenAI / OpenRouter API Key. Añádela en Ajustes → Proveedores y Modelos.');
    }
    return streamOmlxCompletion({
      baseUrl: params.settings.openaiBaseUrl || 'https://api.openai.com/v1',
      apiKey,
      model: rawModel,
      messages: params.messages,
      tools: params.tools,
      effort: params.effort,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      providerLabel: 'OpenAI / OpenRouter',
      signal: params.signal,
      onContentDelta: params.onContentDelta,
      onThinkingDelta: params.onThinkingDelta,
    });
  }

  return streamOmlxCompletion({
    baseUrl: params.settings.omlxBaseUrl,
    apiKey: params.settings.omlxApiKey,
    model: rawModel,
    messages: params.messages,
    tools: params.tools,
    effort: params.effort,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    providerLabel: 'oMLX',
    signal: params.signal,
    onContentDelta: params.onContentDelta,
    onThinkingDelta: params.onThinkingDelta,
  });
}
