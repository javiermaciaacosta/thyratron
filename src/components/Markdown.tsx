import { useEffect, useId, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-sql';
import { Check, Copy } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { copyText } from '../lib/phone';

function Mermaid({ code }: { code: string }) {
  const id = useId().replace(/:/g, '');
  const [svg, setSvg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        const dark = document.documentElement.classList.contains('dark');
        mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
        const out = await mermaid.render(`m${id}`, code);
        if (!cancelled) setSvg(out.svg);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, id]);
  if (err) return <pre className="text-[var(--error)]">{err}</pre>;
  return <div className="my-3 overflow-x-auto" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  if (lang === 'mermaid') return <Mermaid code={code} />;
  const grammar = Prism.languages[lang] || Prism.languages[lang === 'sh' || lang === 'zsh' ? 'bash' : lang === 'html' || lang === 'xml' ? 'markup' : lang === 'js' ? 'javascript' : lang === 'ts' ? 'typescript' : lang === 'py' ? 'python' : lang === 'yml' ? 'yaml' : ''];
  const html = grammar ? Prism.highlight(code, grammar, lang) : code.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  return (
    <div className="group relative">
      <button
        type="button"
        aria-label="Copiar código"
        className="absolute right-2 top-2 rounded-md border border-[var(--border)] bg-[var(--card)] p-1 text-[var(--muted-foreground)] opacity-0 transition group-hover:opacity-100 touch:opacity-100"
        onClick={() => {
          void copyText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
      <pre>
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}

function artifactSrc(src: string): string {
  if (src.startsWith('/api/')) return src;
  const m = src.replace('file://', '').match(/artifacts\/([^/]+)\/([^/]+)$/);
  return m ? `/api/artifacts/${m[1]}/${m[2]}` : src;
}

const EMBED_RE = /<agent-embed\s+src="([^"]+)"\s*>\s*<\/agent-embed>/g;

export function Markdown({ content }: { content: string }) {
  const openTab = useAppStore((s) => s.openTab);
  const openBrowserUrl = useAppStore((s) => s.openBrowserUrl);

  const parts: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const re = new RegExp(EMBED_RE);
  const segments: { type: 'md' | 'embed'; value: string }[] = [];
  while ((m = re.exec(content)) !== null) {
    if (m.index > last) segments.push({ type: 'md', value: content.slice(last, m.index) });
    segments.push({ type: 'embed', value: m[1] });
    last = m.index + m[0].length;
  }
  if (last < content.length) segments.push({ type: 'md', value: content.slice(last) });

  segments.forEach((seg, i) => {
    if (seg.type === 'embed') {
      parts.push(
        <iframe
          key={i}
          title="Generative UI"
          sandbox="allow-scripts"
          src={artifactSrc(seg.value)}
          className="my-3 h-[380px] w-full rounded-lg border border-[var(--border)] bg-transparent"
        />,
      );
    } else {
      parts.push(
        <ReactMarkdown
          key={i}
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
          urlTransform={(url) => url}
          components={{
            a({ href, children }) {
              return (
                <a
                  href={href}
                  onClick={(e) => {
                    if (!href) return;
                    e.preventDefault();
                    if (href.startsWith('file://')) {
                      const p = decodeURIComponent(href.replace('file://', ''));
                      openTab({ id: `file:${p}`, type: 'fileView', title: p.split('/').pop() || p, filePath: p });
                    } else if (/^https?:/.test(href)) {
                      openBrowserUrl(href);
                    }
                  }}
                >
                  {children}
                </a>
              );
            },
            code({ className, children }) {
              const lang = /language-(\w+)/.exec(className || '')?.[1];
              const text = String(children).replace(/\n$/, '');
              if (lang || text.includes('\n')) return <CodeBlock lang={lang || 'text'} code={text} />;
              return <code>{children}</code>;
            },
            pre({ children }) {
              return <>{children}</>;
            },
          }}
        >
          {seg.value}
        </ReactMarkdown>,
      );
    }
  });

  return <div className="agy-prose text-[14px] leading-[1.65] [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5">{parts}</div>;
}
