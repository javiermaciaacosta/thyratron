import type { AppSettings } from './types.ts';

export interface GeneratedImage {
  data: Buffer;
  via: string;
}

async function readJson<T>(res: Response, provider: string): Promise<T> {
  if (!res.ok) throw new Error(`${provider} (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

/** Newest full-size model first; small variants only when nothing else is available. */
function pickModel(ids: string[], pattern: RegExp): string | undefined {
  const small = (id: string) => /mini|lite/i.test(id);
  return ids
    .filter((id) => pattern.test(id))
    .sort((a, b) => Number(small(a)) - Number(small(b)) || b.localeCompare(a, 'en', { numeric: true }))[0];
}

async function withOpenAi(settings: AppSettings, prompt: string, width: number, height: number, signal: AbortSignal): Promise<GeneratedImage> {
  const base = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${settings.openaiApiKey!.trim()}`, 'Content-Type': 'application/json' };
  const list = await readJson<{ data?: { id: string }[] }>(await fetch(`${base}/models`, { headers, signal }), 'OpenAI');
  const model = pickModel((list.data || []).map((m) => m.id), /^gpt-image/i);
  if (!model) throw new Error('El proveedor de OpenAI configurado no ofrece modelos de imagen.');
  const ratio = width / height;
  const size = ratio > 1.2 ? '1536x1024' : ratio < 0.83 ? '1024x1536' : '1024x1024';
  const out = await readJson<{ data?: { b64_json?: string }[] }>(
    await fetch(`${base}/images/generations`, { method: 'POST', headers, signal, body: JSON.stringify({ model, prompt, size }) }),
    'OpenAI',
  );
  const b64 = out.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI no devolvió ninguna imagen.');
  return { data: Buffer.from(b64, 'base64'), via: model };
}

async function withGemini(settings: AppSettings, prompt: string, signal: AbortSignal): Promise<GeneratedImage> {
  const base = 'https://generativelanguage.googleapis.com/v1beta';
  const headers = { 'x-goog-api-key': settings.geminiApiKey!.trim(), 'Content-Type': 'application/json' };
  const list = await readJson<{ models?: { name: string; supportedGenerationMethods?: string[] }[] }>(
    await fetch(`${base}/models?pageSize=1000`, { headers, signal }),
    'Gemini',
  );
  const usable = (list.models || []).filter((m) => m.supportedGenerationMethods?.includes('generateContent'));
  const model = pickModel(usable.map((m) => m.name), /^models\/gemini.*image/i);
  if (!model) throw new Error('Tu cuenta de Gemini no ofrece modelos de imagen.');
  const out = await readJson<{ candidates?: { content?: { parts?: { inlineData?: { data: string } }[] } }[] }>(
    await fetch(`${base}/${model}:generateContent`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
      }),
    }),
    'Gemini',
  );
  const b64 = out.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
  if (!b64) throw new Error('Gemini no devolvió ninguna imagen.');
  return { data: Buffer.from(b64, 'base64'), via: model.replace('models/', '') };
}

/** Tries each configured provider. Never pretends: with none available it explains what to do instead. */
export async function generateWithProvider(
  settings: AppSettings,
  prompt: string,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<GeneratedImage> {
  const errors: string[] = [];
  const attempts = [
    settings.openaiApiKey?.trim() && (() => withOpenAi(settings, prompt, width, height, signal)),
    settings.geminiApiKey?.trim() && (() => withGemini(settings, prompt, signal)),
  ];
  for (const attempt of attempts) {
    if (!attempt) continue;
    try {
      return await attempt();
    } catch (err) {
      if (signal.aborted) throw err;
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  throw new Error(
    `${errors.length > 0 ? `No se pudo generar la imagen: ${errors.join(' | ')}` : 'No hay ninguna API key de OpenAI o Gemini para generar fotos o ilustraciones.'} Para diagramas, iconos, carteles o gráficos, vuelve a llamar a generate_image con el dibujo completo en Html (HTML o SVG).`,
  );
}
