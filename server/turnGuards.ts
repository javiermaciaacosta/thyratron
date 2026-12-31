import type { OpenAIMessage } from './omlxClient.ts';

/** Lookups whose result does not change by asking again. */
const LOOKUPS = new Set([
  'read_file',
  'list_dir',
  'find_files',
  'search_files',
  'search_web',
  'web_fetch',
  'browser_navigate',
  'open_browser',
  'read_mcp_resource',
  'list_mcp_resources',
]);
/** Calls that neither change anything nor count as progress. */
const NEUTRAL = new Set(['update_focus', 'update_steps', 'browser_snapshot', 'manage_task', 'browser_wait', 'browser_scroll']);
const WEB = new Set(['search_web', 'web_fetch', 'open_browser']);

/** The person asks for research, not a quick answer. */
export function wantsResearch(text: string): boolean {
  return /\binvestiga|a fondo|en profundidad|exhaustiv|deep research|todo lo que (puedas|encuentres)|\b\d{2,}\s+(p[aá]ginas web|webs?|fuentes|sitios)\b/i.test(text);
}

/** Stops a model that keeps asking for the same thing, which small local models tend to do. */
export class RepeatGuard {
  private lookups = new Map<string, number>();
  private last = { key: '', output: '', times: 0 };
  private searches = 0;
  public refusals = 0;

  /** `thorough`: the person wants as many sources as possible, so nothing tells the model to stop looking. */
  constructor(private thorough = false) {}

  /** Old results were summarised, so reading them again is fair. */
  public forget() {
    this.lookups.clear();
  }

  /** Returns the reason to refuse the call, or null to run it. */
  public check(name: string, args: Record<string, unknown>): string | null {
    const key = `${name}:${JSON.stringify(args)}`;
    const looping = this.last.key === key && this.last.times >= 4 && !NEUTRAL.has(name);
    if (!looping && (this.lookups.get(key) || 0) < 2) return null;
    this.refusals++;
    return 'Ya has hecho exactamente esta misma llamada y el resultado no va a cambiar. No la repitas: cambia de enfoque o responde al usuario con lo que ya sabes.';
  }

  /** Records a finished call. Returns advice to add to its output, if any. */
  public note(name: string, args: Record<string, unknown>, output: string): string {
    const key = `${name}:${JSON.stringify(args)}`;
    this.last =
      this.last.key === key && this.last.output === output ? { ...this.last, times: this.last.times + 1 } : { key, output, times: 1 };

    if (LOOKUPS.has(name)) this.lookups.set(key, (this.lookups.get(key) || 0) + 1);
    // Something may have changed (an edit, a command, a click), so looking again makes sense.
    else if (!NEUTRAL.has(name)) this.lookups.clear();

    if (WEB.has(name)) {
      this.searches++;
      if (!this.thorough && this.searches >= 8 && this.searches % 4 === 0) {
        return `\n\n[AVISO] Llevas ${this.searches} consultas en internet. Si ya tienes lo necesario, responde. Si no aparece, no insistas: responde con lo que sepas e indica qué no has podido confirmar.`;
      }
    }
    return '';
  }
}

export function estimateTokens(messages: OpenAIMessage[]): number {
  let total = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') total += m.content.length / 3;
    else for (const part of m.content || []) total += part.type === 'text' ? part.text.length / 3 : 1500;
    for (const call of m.tool_calls || []) total += (call.function.arguments.length + 60) / 3;
  }
  return Math.ceil(total);
}

const CUT = '\n[… resultado antiguo recortado para ahorrar memoria; repite la llamada solo si lo necesitas]';

/** Shortens old tool results, oldest first, until the conversation fits. Never touches what people wrote. */
export function fitContext(messages: OpenAIMessage[], maxTokens: number): boolean {
  let changed = false;
  const shorten = (keepLast: number, length: number) => {
    const tools = messages.filter((m) => m.role === 'tool');
    for (const m of tools.slice(0, Math.max(0, tools.length - keepLast))) {
      if (estimateTokens(messages) <= maxTokens) return;
      if (typeof m.content !== 'string' || m.content.length <= length + CUT.length) continue;
      m.content = m.content.slice(0, length) + CUT;
      changed = true;
    }
  };
  shorten(4, 400);
  // Screenshots added by tools: only the latest ones matter.
  const shots = messages.filter((m) => m.role === 'user' && Array.isArray(m.content) && isToolVision(m.content));
  for (const m of shots.slice(0, -1)) {
    if (estimateTokens(messages) <= maxTokens) break;
    m.content = '[Imágenes antiguas retiradas para ahorrar memoria.]';
    changed = true;
  }
  shorten(0, 2500);
  return changed;
}

function isToolVision(content: Exclude<OpenAIMessage['content'], string | null>): boolean {
  return content[0]?.type === 'text' && content[0].text.startsWith('[Visión multimodal adjunta');
}
