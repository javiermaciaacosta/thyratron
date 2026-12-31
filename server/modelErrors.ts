/** An error answered by a model provider, with its HTTP status when there is one. */
export class ProviderError extends Error {
  constructor(
    public provider: string,
    public detail: string,
    public status?: number,
    public retryAfterMs?: number,
  ) {
    super(`${provider}${status ? ` (${status})` : ''}: ${detail}`);
  }

  static async fromResponse(provider: string, res: Response): Promise<ProviderError> {
    const raw = await res.text().catch(() => '');
    const seconds = Number(res.headers.get('retry-after'));
    return new ProviderError(provider, readDetail(raw) || res.statusText, res.status, seconds > 0 ? seconds * 1000 : undefined);
  }
}

function readDetail(raw: string): string {
  try {
    const json = JSON.parse(raw) as { error?: { message?: string } | string; message?: string; detail?: string };
    const found = (typeof json.error === 'object' ? json.error?.message : json.error) || json.message || json.detail;
    if (typeof found === 'string') return found;
  } catch {}
  return raw.replace(/<[^>]+>/g, ' ').trim().slice(0, 600);
}

const text = (err: unknown) => {
  const e = err as { message?: string; cause?: { code?: string; message?: string } } | undefined;
  return `${e?.message ?? String(err)} ${e?.cause?.code ?? ''} ${e?.cause?.message ?? ''}`;
};

export function isContextError(err: unknown): boolean {
  return /prompt is too long|input is too long|context.?(length|size)|maximum context|context window|too many tokens|exceeds? .*context|input token count.*exceeds/i.test(
    text(err),
  );
}

/** Reads "131255 tokens > 131072 maximum" and similar messages. */
export function contextNumbers(err: unknown): { used?: number; limit?: number } {
  const msg = text(err).replace(/(\d)[,_](?=\d{3})/g, '$1');
  const pair = msg.match(/(\d{3,8})\s*(?:tokens?)?\s*>\s*(\d{3,8})/);
  if (pair) return { used: Number(pair[1]), limit: Number(pair[2]) };
  const limit = msg.match(
    /(?:maximum context length (?:is|of)|context (?:window|length|size)(?: is| of|\s*[:=(])?|n_ctx\s*[:=]|maximum number of tokens allowed\s*\(?)\s*\(?(\d{3,8})/i,
  );
  const used = msg.match(/(?:resulted in|requested|input token count\s*\(?|prompt (?:has|contains))\s*(?:about\s*)?(\d{3,8})/i);
  return { used: used ? Number(used[1]) : undefined, limit: limit ? Number(limit[1]) : undefined };
}

const NO_CREDIT = /insufficient_quota|exceeded your current quota|billing|credit balance|payment/i;
const NETWORK =
  /fetch failed|network|socket|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|UND_ERR|timeout|conexión cortada/i;

/** Failures that usually go away by themselves. */
export function isTransient(err: unknown): boolean {
  if (NO_CREDIT.test(text(err))) return false;
  if (err instanceof ProviderError && err.status) return [408, 409, 425, 429, 500, 502, 503, 504, 529].includes(err.status);
  return NETWORK.test(text(err)) || /overloaded|rate.?limit|try again/i.test(text(err));
}

export const rejectsTools = (err: unknown) => /(does not|doesn't) support (tools|function)|tool(s| use| calling).{0,20}not supported/i.test(text(err));
export const rejectsImages = (err: unknown) =>
  /(does not|doesn't|not) support.{0,20}(image|vision|multimodal)|(image|vision|multimodal).{0,40}(not supported|unsupported)|unknown variant .?image_url/i.test(text(err));

/** What happened and what to do about it, for someone who is not a programmer. */
export function explainError(err: unknown, local: boolean, localUrl: string): string {
  const status = err instanceof ProviderError ? err.status : undefined;
  const msg = err instanceof Error ? err.message : String(err);
  let what: string;
  if (/^(Falta tu|Claude ha rechazado)/.test(msg)) return `❌ ${msg}`;
  if (isContextError(err)) {
    what =
      'Esto no cabe en la memoria de este modelo, ni siquiera comprimiendo la conversación. Envía un texto o archivo más corto, o elige un modelo con más contexto.';
  } else if (NO_CREDIT.test(msg)) {
    what = 'Tu cuenta de este proveedor no tiene saldo o ha llegado a su límite. Revísalo en su web o elige otro modelo.';
  } else if (status === 401 || status === 403) {
    what = 'El proveedor ha rechazado la API key. Revísala en **Ajustes → Proveedores y Modelos**.';
  } else if (status === 404) {
    what = 'Este modelo no está disponible. Elige otro en el selector de modelos.';
  } else if (status === 429) {
    what = 'El proveedor ha puesto un límite temporal de uso. Espera un poco y vuelve a intentarlo.';
  } else if (!status && NETWORK.test(text(err))) {
    what = local
      ? `No consigo hablar con tu servidor de modelos (${localUrl}). Comprueba que está abierto y con el modelo cargado, y vuelve a enviar el mensaje.`
      : 'No hay conexión con el proveedor. Comprueba internet y vuelve a enviar el mensaje.';
  } else if (status && status >= 500) {
    what = local
      ? 'Tu servidor de modelos ha fallado. Reinícialo y vuelve a intentarlo.'
      : 'El proveedor tiene un problema ahora mismo. Vuelve a intentarlo en unos minutos.';
  } else {
    what = 'El modelo no ha podido responder. Vuelve a intentarlo o elige otro modelo.';
  }
  return `❌ ${what}\n\nDetalle técnico: \`${msg.replace(/[`\s]+/g, ' ').slice(0, 300)}\``;
}
