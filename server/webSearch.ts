import { browserManager } from './browserManager.ts';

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

/** Uses the person's own search key when there is one. Otherwise DuckDuckGo, which often limits automated queries. */
export async function searchWeb(
  query: string,
  parent: AbortSignal,
  apiKey?: string,
): Promise<{ hits: SearchHit[]; note?: string }> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(45_000)]);
  let keyError = '';
  if (apiKey?.trim()) {
    try {
      return { hits: await searchTavily(query, apiKey.trim(), signal) };
    } catch (err) {
      if (parent.aborted) throw err;
      keyError = ` La clave de búsqueda ha fallado (${err instanceof Error ? err.message : String(err)}).`;
    }
  }

  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      Accept: 'text/html',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    },
    signal,
  });
  const direct = parseSearchResults(await res.text());
  if (direct.length > 0 || res.status === 200) return { hits: direct };

  const viaBrowser = parseSearchResults(await browserManager.fetchHtml(url).catch(() => ''));
  if (viaBrowser.length > 0) return { hits: viaBrowser };

  const hits = await searchWikipedia(query, signal).catch(() => []);
  const advice =
    'No pruebes otros buscadores ni repitas la búsqueda. Abre webs concretas que conozcas (fabricante, organismo oficial, documentación), o responde con lo que sabes indicando que no está verificado. Di al usuario que puede añadir una clave de búsqueda en Ajustes → Proveedores y Modelos.';
  if (hits.length === 0) throw new Error(`La búsqueda web no está disponible ahora mismo.${keyError} ${advice}`);
  return { hits, note: `AVISO: el buscador general no está disponible y esto es solo Wikipedia.${keyError} ${advice}` };
}
