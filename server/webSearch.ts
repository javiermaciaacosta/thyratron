import { searchAccountToken } from './searchAccount.ts';

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export function htmlToText(html: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', iexcl: '¡', iquest: '¿', euro: '€', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»' };
  const accents: Record<string, string> = { acute: '\u0301', grave: '\u0300', uml: '\u0308', tilde: '\u0303', circ: '\u0302', cedil: '\u0327' };
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      const accented = code.match(/^([a-z])(acute|grave|uml|tilde|circ|cedil)$/i);
      if (accented) return (accented[1] + accents[accented[2].toLowerCase()]).normalize('NFC');
      if (code[0] !== '#') return named[code.toLowerCase()] ?? whole;
      const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSearchResults(html: string): SearchHit[] {
  return html
    .split(/(?=<a[^>]*class="result__a")/)
    .flatMap((block) => {
      const link = block.match(/^<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!link) return [];
      const redirect = link[1].match(/uddg=([^&]+)/);
      const snippet = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/);
      return [
        {
          title: htmlToText(link[2]),
          url: redirect ? decodeURIComponent(redirect[1]) : link[1].replace(/&amp;/g, '&'),
          snippet: htmlToText(snippet?.[1] || ''),
        },
      ];
    })
    .slice(0, 8);
}

async function searchWikipedia(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const url = `https://es.wikipedia.org/w/api.php?action=query&list=search&srlimit=6&format=json&srsearch=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Thyratron (desktop app)' }, signal });
  const json = (await res.json()) as { query?: { search?: { title: string; snippet: string }[] } };
  return (json.query?.search || []).map((s) => ({
    title: s.title,
    url: `https://es.wikipedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, '_'))}`,
    snippet: htmlToText(s.snippet),
  }));
}

async function searchTavily(query: string, apiKey: string, signal: AbortSignal): Promise<SearchHit[]> {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, max_results: 8 }),
    signal,
  });
  if (!res.ok) throw new Error(`Tavily: HTTP ${res.status}`);
  const json = (await res.json()) as { results?: { title: string; url: string; content: string }[] };
  return (json.results || []).map((r) => ({ title: r.title, url: r.url, snippet: (r.content || '').slice(0, 500) }));
}

/** Calls a tool of a public MCP search service. Both services used here offer keyless access for agents. */
async function callSearchTool(url: string, name: string, args: Record<string, unknown>, signal: AbortSignal, token?: string): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const raw = await res.text();
  const event = raw.split('\n').find((l) => l.startsWith('data:') && l.includes('"id":1'));
  const reply = JSON.parse(event ? event.slice(5) : raw) as {
    result?: { isError?: boolean; content?: { type: string; text?: string }[] };
  };
  const text = (reply.result?.content || []).map((c) => c.text || '').join('\n');
  if (!reply.result || reply.result.isError) throw new Error(text.slice(0, 200) || 'sin respuesta');
  return text;
}

const excerpt = (s: string) => s.replace(/<\/?[a-z][^>]{0,200}>/gi, ' ').replace(/\s*\.\.\.\s*/g, ' … ').replace(/\s+/g, ' ').trim().slice(0, 1200);
const isWeb = (url: string) => /^https?:\/\//i.test(url);

export function parseExa(text: string): SearchHit[] {
  return text
    .split(/(?=^Title: )/m)
    .map((block) => ({
      title: block.match(/^Title: (.*)$/m)?.[1].trim() || '',
      url: block.match(/^URL: (\S+)$/m)?.[1] || '',
      snippet: excerpt(block.split(/^(?:Highlights|Text|Summary):/m).slice(1).join(' ')),
    }))
    .filter((h) => isWeb(h.url));
}

export function parseParallel(text: string): SearchHit[] {
  const json = JSON.parse(text) as { results?: { title?: string; url: string; excerpts?: string[] }[] };
  return (json.results || [])
    .map((r) => ({ title: r.title || r.url, url: r.url, snippet: excerpt((r.excerpts || []).join(' … ')) }))
    .filter((h) => isWeb(h.url));
}

async function searchDuckDuckGo(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      Accept: 'text/html',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  return parseSearchResults(await res.text());
}

/** The person's own Tavily key when there is one; otherwise free services, one after another until one answers. */
export async function searchWeb(
  query: string,
  parent: AbortSignal,
  apiKey?: string,
): Promise<{ hits: SearchHit[]; note?: string }> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(60_000)]);
  const exa = async (token?: string) => parseExa(await callSearchTool('https://mcp.exa.ai/mcp', 'web_search_exa', { query, numResults: 6 }, signal, token));
  const engines: [string, () => Promise<SearchHit[]>][] = [
    ['Exa', () => exa()],
    [
      'Parallel',
      async () =>
        parseParallel(
          await callSearchTool('https://mcp.parallel.ai/mcp', 'web_search', { objective: query, search_queries: [query.slice(0, 200)] }, signal),
        ),
    ],
    ['DuckDuckGo', () => searchDuckDuckGo(query, signal)],
  ];
  const token = await searchAccountToken();
  if (token) engines.unshift(['Exa (cuenta)', () => exa(token)]);
  if (apiKey?.trim()) engines.unshift(['Tavily', () => searchTavily(query, apiKey.trim(), signal)]);

  let keyError = '';
  for (const [name, search] of engines) {
    try {
      const hits = (await search()).slice(0, 8);
      if (hits.length > 0) return { hits };
    } catch (err) {
      if (parent.aborted) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`[search] ${name}: ${reason}`);
      if (name === 'Tavily') keyError = ` La clave de búsqueda ha fallado (${reason}).`;
    }
  }

  const hits = await searchWikipedia(query, signal).catch(() => []);
  const advice =
    'No pruebes otros buscadores ni repitas la búsqueda. Abre webs concretas que conozcas (fabricante, organismo oficial, documentación), o responde con lo que sabes indicando que no está verificado. Di al usuario que puede añadir una clave de búsqueda en Ajustes → Proveedores y Modelos.';
  if (hits.length === 0) throw new Error(`La búsqueda web no está disponible ahora mismo.${keyError} ${advice}`);
  return { hits, note: `AVISO: el buscador general no está disponible y esto es solo Wikipedia.${keyError} ${advice}` };
}
