import { useCallback, useEffect, useRef, useState } from 'react';
import Editor, { DiffEditor } from '@monaco-editor/react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  File as FileIcon,
  FilePlus,
  Folder,
  Globe,
  Home,
  Monitor,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Terminal as TermIcon,
  X,
} from 'lucide-react';
import type { FileTreeNode } from '../../server/gitService';
import { api } from '../lib/api';
import { useAppStore, type SidePanelTab } from '../store/useAppStore';
import { Markdown } from './Markdown';
import { isPhone } from '../lib/phone';
import { PhoneBar, TapOutside } from './PhoneBar';

const monacoTheme = () => (document.documentElement.classList.contains('dark') ? 'vs-dark' : 'light');
const langFor = (p: string) => {
  const ext = p.split('.').pop()?.toLowerCase() || '';
  return (
    ({
      ts: 'typescript',
      tsx: 'typescript',
      js: 'javascript',
      jsx: 'javascript',
      py: 'python',
      json: 'json',
      md: 'markdown',
      css: 'css',
      html: 'html',
      sh: 'shell',
      yml: 'yaml',
      yaml: 'yaml',
      go: 'go',
      rs: 'rust',
      sql: 'sql',
    } as Record<string, string>)[ext] || 'plaintext'
  );
};

function TreeNode({ node, depth }: { node: FileTreeNode; depth: number }) {
  const [open, setOpen] = useState(depth < 1);
  const openTab = useAppStore((s) => s.openTab);
  return (
    <div>
      <button
        type="button"
        style={{ paddingLeft: 8 + depth * 14 }}
        className="flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-[13px] hover:bg-[var(--muted)]"
        onClick={() =>
          node.isDirectory
            ? setOpen(!open)
            : openTab({ id: `file:${node.path}`, type: 'fileView', title: node.name, filePath: node.path })
        }
      >
        {node.isDirectory ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span className="w-3" />}
        {node.isDirectory ? (
          <Folder size={13} className="text-[var(--primary)]" />
        ) : (
          <FileIcon size={13} className="text-[var(--muted-foreground)]" />
        )}
        <span className="truncate">{node.name}</span>
      </button>
      {node.isDirectory && open && node.children?.map((c) => <TreeNode key={c.path} node={c} depth={depth + 1} />)}
    </div>
  );
}

function FilesView() {
  const { activeProjectId, projects, openTab } = useAppStore();
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [filter, setFilter] = useState('');
  const project = projects.find((p) => p.id === activeProjectId);

  const load = () => {
    if (activeProjectId) api.getFileTree(activeProjectId).then(setTree).catch(() => {});
  };
  useEffect(load, [activeProjectId]);

  const filterTree = (nodes: FileTreeNode[]): FileTreeNode[] => {
    if (!filter.trim()) return nodes;
    const q = filter.toLowerCase();
    return nodes
      .map((n) => {
        if (n.isDirectory) {
          const kids = filterTree(n.children || []);
          return kids.length > 0 || n.name.toLowerCase().includes(q) ? { ...n, children: kids } : null;
        }
        return n.relativePath.toLowerCase().includes(q) ? n : null;
      })
      .filter(Boolean) as FileTreeNode[];
  };

  const createFile = async () => {
    if (!project) return;
    const rel = window.prompt('Ruta del nuevo archivo relativa al proyecto (ej. src/nuevo.ts):');
    if (!rel?.trim()) return;
    const full = `${project.path}/${rel.trim().replace(/^\/+/, '')}`;
    await api.writeFileContent(full, '');
    load();
    openTab({ id: `file:${full}`, type: 'fileView', title: rel.split('/').pop() || rel, filePath: full });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1.5 border-b border-[var(--border)] p-2">
        <div className="relative min-w-0 flex-1">
          <Search size={12} className="absolute left-2 top-2 text-[var(--placeholder)]" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar archivos…"
            className="w-full rounded-md border border-[var(--border)] bg-transparent py-1 pl-7 pr-2 text-xs outline-none focus:border-[var(--primary)]"
          />
        </div>
        <button type="button" title="Nuevo archivo" onClick={() => void createFile()} className="rounded p-1.5 hover:bg-[var(--muted)]">
          <FilePlus size={13} />
        </button>
        <button type="button" title="Refrescar" onClick={load} className="rounded p-1.5 hover:bg-[var(--muted)]">
          <RefreshCw size={13} />
        </button>
      </div>
      <div className="agy-scroll min-h-0 flex-1 overflow-y-auto p-2">
        {filterTree(tree).map((n) => (
          <TreeNode key={n.path} node={n} depth={0} />
        ))}
      </div>
    </div>
  );
}

function FileView({ tab }: { tab: SidePanelTab }) {
  const [content, setContent] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const valueRef = useRef('');
  const p = tab.filePath || '';
  const isMedia = /\.(png|jpe?g|webp|gif|pdf|svg)$/i.test(p);

  useEffect(() => {
    if (isMedia) return;
    api
      .readFileContent(p)
      .then((r) => {
        setContent(r.content);
        valueRef.current = r.content;
      })
      .catch((e) => setContent(`// Error: ${e.message}`));
  }, [p]);

  const save = async () => {
    await api.writeFileContent(p, valueRef.current);
    setDirty(false);
  };

  if (isMedia) {
    return /\.pdf$/i.test(p) ? (
      <iframe title={p} src={`/api/files/content?path=${encodeURIComponent(p)}`} className="h-full w-full" />
    ) : (
      <div className="flex h-full items-center justify-center p-4">
        <img src={`/api/files/content?path=${encodeURIComponent(p)}`} alt={p} className="max-h-full max-w-full rounded-lg" />
      </div>
    );
  }
  if (content === null) return <div className="p-4 text-sm text-[var(--muted-foreground)]">Cargando…</div>;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5 text-xs text-[var(--muted-foreground)]">
        <span className="truncate font-mono">{p}</span>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => void save()}
          className="rounded-md bg-[var(--primary)] px-2.5 py-1 text-[var(--primary-foreground)] disabled:opacity-30"
        >
          Guardar<span className="phone:hidden"> ⌘S</span>
        </button>
      </div>
      <div
        className="min-h-0 flex-1"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault();
            void save();
          }
        }}
      >
        <Editor
          height="100%"
          theme={monacoTheme()}
          language={langFor(p)}
          value={content}
          options={{
            minimap: { enabled: false },
            wordWrap: isPhone() ? 'on' : 'off',
            fontSize: 12.5,
            fontFamily: 'JetBrains Mono, monospace',
            scrollBeyondLastLine: false,
          }}
          onChange={(v) => {
            valueRef.current = v ?? '';
            setDirty(true);
          }}
        />
      </div>
    </div>
  );
}

function ReviewView() {
  const { activeProjectId, gitSummary, refreshGit } = useAppStore();
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ original: string; modified: string } | null>(null);
  const [sideBySide, setSideBySide] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void refreshGit();
  }, []);
  useEffect(() => {
    if (selected && activeProjectId) api.getGitDiff(activeProjectId, selected).then(setDiff).catch(() => setDiff(null));
  }, [selected, activeProjectId]);

  if (!gitSummary.isRepo) {
    return (
      <div className="p-4 text-sm text-[var(--muted-foreground)]">
        El proyecto no es un repositorio Git. Ejecuta <code>git init</code> para ver cambios aquí.
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <div className="agy-scroll max-h-[40%] shrink-0 overflow-y-auto border-b border-[var(--border)] p-2">
        <div className="flex items-center justify-between px-1 pb-1 text-xs text-[var(--muted-foreground)]">
          <span>
            Rama <b>{gitSummary.branch}</b> · <span className="text-[var(--success)]">+{gitSummary.totalAdditions}</span>{' '}
            <span className="text-[var(--error)]">-{gitSummary.totalDeletions}</span>
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              title="Alternar diff unificado / lado a lado"
              onClick={() => setSideBySide(!sideBySide)}
              className={`rounded p-1 hover:bg-[var(--muted)] ${sideBySide ? 'text-[var(--primary)]' : ''}`}
            >
              <Columns2 size={12} />
            </button>
            <button type="button" title="Refrescar git" onClick={() => void refreshGit()} className="rounded p-1 hover:bg-[var(--muted)]">
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
        {gitSummary.files.length === 0 && <div className="p-2 text-sm text-[var(--muted-foreground)]">Sin cambios.</div>}
        {gitSummary.files.map((f) => (
          <div
            key={f.path}
            className={`flex items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-[var(--muted)] ${
              selected === f.path ? 'bg-[var(--muted)]' : ''
            }`}
          >
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSelected(f.path)}>
              <span className="w-4 text-center font-mono text-xs text-[var(--warning)]">{f.status[0].toUpperCase()}</span>
              <span className="truncate font-mono text-xs">{f.path}</span>
            </button>
            <span className="font-mono text-[11px]">
              <span className="text-[var(--success)]">+{f.additions}</span>{' '}
              <span className="text-[var(--error)]">-{f.deletions}</span>
            </span>
            <button
              type="button"
              className="rounded px-1.5 text-xs hover:bg-[var(--card)]"
              onClick={() => activeProjectId && api.stageGitFile(activeProjectId, f.path, f.staged).then(() => refreshGit())}
            >
              {f.staged ? '−' : '+'}
            </button>
          </div>
        ))}
        {gitSummary.files.some((f) => f.staged) && (
          <div className="mt-2 flex gap-2">
            <input
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
              placeholder="Mensaje de commit"
              className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2 py-1 text-xs outline-none"
            />
            <button
              type="button"
              disabled={!msg.trim()}
              className="rounded-md bg-[var(--primary)] px-3 py-1 text-xs text-[var(--primary-foreground)] disabled:opacity-40"
              onClick={() =>
                activeProjectId &&
                api.commitGit(activeProjectId, msg).then(() => {
                  setMsg('');
                  void refreshGit();
                })
              }
            >
              Commit
            </button>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {diff ? (
          <DiffEditor
            height="100%"
            theme={monacoTheme()}
            original={diff.original}
            modified={diff.modified}
            language={langFor(selected || '')}
            options={{ readOnly: true, renderSideBySide: sideBySide, minimap: { enabled: false }, fontSize: 12 }}
          />
        ) : (
          <div className="p-4 text-sm text-[var(--muted-foreground)]">Selecciona un archivo para ver el diff.</div>
        )}
      </div>
    </div>
  );
}

function TerminalView({ tab }: { tab: SidePanelTab }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !tab.terminalId) return;
    const css = getComputedStyle(document.documentElement);
    const term = new XTerm({
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: 12.5,
      cursorBlink: true,
      theme: {
        background: css.getPropertyValue('--background').trim() || '#0d0f12',
        foreground: css.getPropertyValue('--foreground').trim() || '#eceef2',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws/terminal/${tab.terminalId}`);
    const sendSize = () => {
      fit.fit();
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    };
    ws.onopen = sendSize;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'data') term.write(m.data);
      else if (m.type === 'exit') term.write('\r\n[proceso finalizado]\r\n');
    };
    term.onData((d) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'input', data: d })));
    const ro = new ResizeObserver(() => {
      try {
        sendSize();
      } catch {}
    });
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      ws.close();
      term.dispose();
    };
  }, [tab.terminalId]);
  return <div ref={ref} className="h-full w-full p-2" />;
}

function ArtifactView({ tab }: { tab: SidePanelTab }) {
  const art = tab.artifact!;
  const [content, setContent] = useState(art.content || '');
  const conv = useAppStore((s) => s.conversations.find((c) => c.id === art.conversationId));
  useEffect(() => {
    const live = conv?.artifacts.find((a) => a.id === art.id);
    if (live?.content) setContent(live.content);
  }, [conv?.artifacts]);

  if (art.kind === 'html') {
    return (
      <iframe
        title={art.title}
        sandbox="allow-scripts"
        src={`/api/artifacts/${art.conversationId}/${art.filename}`}
        className="h-full w-full bg-transparent"
      />
    );
  }
  if (art.kind === 'image') {
    return (
      <div className="flex h-full items-center justify-center overflow-auto bg-[var(--muted)]/30 p-4">
        <img
          src={`/api/artifacts/${art.conversationId}/${art.filename}`}
          alt={art.title}
          className="max-h-full max-w-full rounded-xl border border-[var(--border)] shadow-lg"
        />
      </div>
    );
  }
  return (
    <div className="agy-scroll h-full overflow-y-auto p-5">
      <Markdown content={content} />
      {art.requestFeedback && (
        <div className="sticky bottom-0 mt-4 flex justify-end bg-gradient-to-t from-[var(--background)] pt-4">
          <button
            type="button"
            className="rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)]"
            onClick={() => api.sendMessage(art.conversationId, { content: 'Plan aprobado. Procede con la implementación.' })}
          >
            Proceed
          </button>
        </div>
      )}
    </div>
  );
}

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function normalizeBrowserInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://www.google.com';
  if (/^(https?|file):\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(trimmed)) return `http://${trimmed}`;
  if (/^[^\s]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

type ElectronWebviewEl = HTMLElement & {
  src?: string;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  loadURL?: (url: string) => void;
  getURL?: () => string;
  addEventListener: (ev: string, fn: (e: Event & { url?: string; title?: string }) => void) => void;
  removeEventListener: (ev: string, fn: (e: Event & { url?: string; title?: string }) => void) => void;
};

function BrowserView({ tab }: { tab: SidePanelTab }) {
  const browserLive = useAppStore((s) => s.browserLive);
  const updateTabMeta = useAppStore((s) => s.updateTabMeta);
  const openTab = useAppStore((s) => s.openTab);
  const isElectron = Boolean(window.thyratronDesktop?.isElectron);

  const initialUrl = tab.url || 'https://www.google.com';
  const [mode, setMode] = useState<'webview' | 'live'>(isElectron ? 'webview' : 'live');
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [currentUrl, setCurrentUrl] = useState(initialUrl);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const webviewRef = useRef<ElectronWebviewEl | null>(null);

  useEffect(() => {
    if (tab.url && tab.url !== currentUrl) {
      setUrlInput(tab.url);
      setCurrentUrl(tab.url);
      if (isElectron && webviewRef.current?.loadURL) {
        webviewRef.current.loadURL(tab.url);
      }
    }
  }, [tab.url]);

  useEffect(() => {
    if (mode === 'live' && browserLive.url) {
      setUrlInput(browserLive.url);
    } else if (mode === 'webview') {
      setUrlInput(currentUrl);
    }
  }, [mode, browserLive.url]);

  useEffect(() => {
    if (!isElectron || mode !== 'webview') return;
    const wv = webviewRef.current;
    if (!wv) return;

    const onNav = (e: Event & { url?: string }) => {
      if (e.url) {
        setCurrentUrl(e.url);
        setUrlInput(e.url);
      }
    };
    const onTitle = (e: Event & { title?: string }) => {
      if (e.title) updateTabMeta(tab.id, { title: e.title.slice(0, 30) });
    };
    const onStart = () => setLoading(true);
    const onStop = () => setLoading(false);

    wv.addEventListener('did-navigate', onNav);
    wv.addEventListener('did-navigate-in-page', onNav);
    wv.addEventListener('page-title-updated', onTitle);
    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    return () => {
      wv.removeEventListener('did-navigate', onNav);
      wv.removeEventListener('did-navigate-in-page', onNav);
      wv.removeEventListener('page-title-updated', onTitle);
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
    };
  }, [isElectron, mode, tab.id, updateTabMeta]);

  const runLive = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api.browserAction(payload);
    } finally {
      setBusy(false);
    }
  };

  const navigateTo = (raw: string) => {
    const target = normalizeBrowserInput(raw);
    setUrlInput(target);
    if (mode === 'live') {
      void runLive({ action: 'navigate', url: target });
    } else {
      setCurrentUrl(target);
      if (isElectron && webviewRef.current?.loadURL) {
        webviewRef.current.loadURL(target);
      }
    }
  };

  const onSubmitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    navigateTo(urlInput);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--sidebar)] px-2 py-1.5 text-xs">
        {/* Only the desktop app can show other sites here; elsewhere the agent's browser is used. */}
        {isElectron && (
        <button
          type="button"
          onClick={() => setMode('webview')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 ${
            mode === 'webview' ? 'bg-[var(--primary)]/15 font-medium text-[var(--primary)]' : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
          }`}
        >
          <Globe size={12} /> Navegador
        </button>
        )}
        <button
          type="button"
          onClick={() => setMode('live')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 ${
            mode === 'live' ? 'bg-[var(--primary)]/15 font-medium text-[var(--primary)]' : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
          }`}
        >
          <Monitor size={12} /> Chrome Agente
          {browserLive.running && <span className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />}
        </button>

        {mode === 'webview' ? (
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              title="Nueva pestaña de navegador (Google)"
              onClick={() =>
                openTab({
                  id: `browser:${Date.now()}`,
                  type: 'browser',
                  title: 'Google',
                  url: 'https://www.google.com',
                })
              }
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
            >
              <Plus size={12} /> Pestaña
            </button>
          </div>
        ) : (
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              disabled={busy}
              title="Abrir o esconder la ventana real de Chrome para iniciar sesión o tomar control manual"
              onClick={() => void runLive({ action: 'headed', headed: !browserLive.headed })}
              className={`rounded-md px-2 py-1 text-[11px] ${
                browserLive.headed ? 'bg-[var(--warning)]/20 text-[var(--warning)]' : 'bg-[var(--muted)] hover:bg-[var(--card-hover)]'
              }`}
            >
              {browserLive.headed ? 'Ocultar ventana Chrome' : 'Tomar control'}
            </button>
            <button
              type="button"
              title="Ver consola y red"
              onClick={() => setShowLogs(!showLogs)}
              className={`rounded p-1 hover:bg-[var(--muted)] ${showLogs ? 'text-[var(--primary)]' : 'text-[var(--muted-foreground)]'}`}
            >
              <TermIcon size={13} />
            </button>
          </div>
        )}
      </div>

      <form className="flex items-center gap-1 border-b border-[var(--border)] px-2 py-1.5" onSubmit={onSubmitUrl}>
        <button
          type="button"
          aria-label="Atrás"
          className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          onClick={() => (mode === 'live' ? void runLive({ action: 'back' }) : webviewRef.current?.goBack?.())}
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          aria-label="Adelante"
          className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          onClick={() => (mode === 'live' ? void runLive({ action: 'forward' }) : webviewRef.current?.goForward?.())}
        >
          <ArrowRight size={13} />
        </button>
        <button
          type="button"
          aria-label="Recargar"
          className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          onClick={() => (mode === 'live' ? void runLive({ action: 'snapshot' }) : webviewRef.current?.reload?.())}
        >
          <RotateCw size={13} className={busy || loading ? 'animate-spin' : ''} />
        </button>
        <button
          type="button"
          aria-label="Inicio (Google)"
          title="Ir a Google"
          className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          onClick={() => navigateTo('https://www.google.com')}
        >
          <Home size={13} />
        </button>
        <input
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          placeholder="Buscar en Google o escribir URL…"
          className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--muted)]/50 px-3 py-1 text-xs outline-none focus:border-[var(--primary)] focus:bg-transparent"
        />
        {(currentUrl || browserLive.url) && (
          <a
            href={mode === 'live' ? browserLive.url : currentUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="Abrir externo"
            title="Abrir en tu navegador predeterminado"
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
            onClick={(e) => {
              const targetUrl = mode === 'live' ? browserLive.url : currentUrl;
              if (window.thyratronDesktop?.openExternal && targetUrl) {
                e.preventDefault();
                void window.thyratronDesktop.openExternal(targetUrl);
              }
            }}
          >
            <ExternalLink size={13} />
          </a>
        )}
      </form>

      {mode === 'live' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="agy-scroll relative min-h-0 flex-1 overflow-auto bg-black/20 p-2">
            {browserLive.screenshotTs > 0 ? (
              <img
                src={`/api/browser/screenshot?t=${browserLive.screenshotTs}`}
                alt="Vista en vivo del navegador Chrome del agente"
                className="w-full rounded-lg border border-[var(--border)] shadow"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[var(--muted-foreground)]">
                <p>
                  El Chrome headless del agente trabaja en silencio cuando inspecciona webs. Aquí puedes ver su estado o
                  tomar control cuando lo necesites.
                </p>
                <button
                  type="button"
                  onClick={() => void runLive({ action: 'navigate', url: currentUrl || 'https://www.google.com' })}
                  className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)]"
                >
                  Abrir URL actual en Chrome del agente
                </button>
              </div>
            )}
          </div>
          {showLogs && (
            <div className="agy-scroll h-44 shrink-0 overflow-y-auto border-t border-[var(--border)] bg-[var(--sidebar)] p-2 font-mono text-[11px]">
              <div className="mb-1 font-sans text-[10px] font-semibold uppercase text-[var(--muted-foreground)]">
                Consola ({browserLive.consoleLogs.length}) y Red ({browserLive.networkLogs.length})
              </div>
              {browserLive.consoleLogs.slice(-15).map((c, i) => (
                <div key={`c-${i}`} className={c.type === 'error' ? 'text-[var(--error)]' : 'text-[var(--muted-foreground)]'}>
                  [{c.type}] {c.text}
                </div>
              ))}
              {browserLive.networkLogs.slice(-10).map((n, i) => (
                <div key={`n-${i}`} className={n.status >= 400 ? 'text-[var(--error)]' : 'text-[var(--success)]'}>
                  {n.status} {n.method} {n.url}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : isElectron ? (
        <div className="relative flex min-h-0 flex-1 bg-white">
          <webview
            ref={webviewRef as never}
            src={currentUrl}
            partition="persist:agy-browser"
            useragent={CHROME_UA}
            allowpopups={'true' as never}
            style={{ display: 'inline-flex', width: '100%', height: '100%' }}
          />
        </div>
      ) : (
        <iframe
          title="browser"
          src={currentUrl}
          className="min-h-0 flex-1 bg-white"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        />
      )}
    </div>
  );
}

function SubagentView({ tab }: { tab: SidePanelTab }) {
  const [conv, setConv] = useState<Awaited<ReturnType<typeof api.getConversation>> | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.getConversation(tab.subagentConvId!).then((c) => alive && setConv(c)).catch(() => {});
    load();
    const t = setInterval(load, 1500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [tab.subagentConvId]);
  if (!conv) return <div className="p-4 text-sm">Cargando…</div>;
  return (
    <div className="agy-scroll h-full space-y-3 overflow-y-auto p-4">
      <div className="text-xs text-[var(--muted-foreground)]">
        {conv.model} · {conv.runState}
      </div>
      {conv.turns.map((t) => (
        <div key={t.id} className={t.role === 'user' ? 'rounded-lg bg-[var(--muted)] p-2 text-[13px]' : ''}>
          {t.toolCalls?.map((tc) => (
            <div key={tc.id} className="font-mono text-xs text-[var(--muted-foreground)]">
              ▸ {tc.name} {tc.status}
            </div>
          ))}
          {t.content && (t.role === 'user' ? t.content : <Markdown content={t.content} />)}
        </div>
      ))}
    </div>
  );
}

function TaskView({ tab }: { tab: SidePanelTab }) {
  const task = useAppStore((s) => s.tasks.find((t) => t.id === tab.taskId));
  if (!task) return <div className="p-4 text-sm">Tarea no encontrada.</div>;
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--border)] px-3 py-2 font-mono text-xs">
        $ {task.command} <span className="text-[var(--muted-foreground)]">[{task.status}]</span>
      </div>
      <pre className="agy-scroll min-h-0 flex-1 overflow-auto p-3 text-xs">{task.logs || '(sin salida)'}</pre>
    </div>
  );
}

function McpAppView({ tab }: { tab: SidePanelTab }) {
  const [html, setHtml] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!tab.mcpServerName || !tab.mcpResourceUri) return;
    api
      .readMcpResource(tab.mcpServerName, tab.mcpResourceUri)
      .then((r) => setHtml(r.contents?.[0]?.text || ''))
      .catch(() => {});
  }, [tab.mcpServerName, tab.mcpResourceUri]);
  useEffect(() => {
    const onMsg = async (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data as { jsonrpc?: string; id?: number; method?: string; params?: Record<string, unknown> };
      if (!m || m.jsonrpc !== '2.0' || !m.method) return;
      const reply = (result: unknown) =>
        m.id !== undefined && frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', id: m.id, result }, '*');
      if (m.method === 'ui/initialize')
        reply({
          protocolVersion: '2025-06-18',
          hostInfo: { name: 'Thyratron', version: '1.2.1' },
          hostCapabilities: { serverTools: {}, openLinks: {} },
          hostContext: {
            theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
            displayMode: 'inline',
            platform: 'web',
          },
        });
      else if (m.method === 'tools/call' && tab.mcpServerName)
        reply(await api.callMcpTool(tab.mcpServerName, String(m.params?.name), (m.params?.arguments as Record<string, unknown>) || {}));
      else if (m.method === 'ui/open-link') window.open(String(m.params?.url), '_blank');
      else reply({});
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [tab.mcpServerName]);
  return <iframe ref={frame} title={tab.title} sandbox="allow-scripts" srcDoc={html} className="h-full w-full bg-transparent" />;
}

export function SidePanel() {
  const { tabs, activeTabId, setActiveTab, closeTab, sidePanelWidth, setSidePanelWidth, openTab, openNewTerminalTab, toggleSidePanel } = useAppStore();
  const [menu, setMenu] = useState(false);
  const active = tabs.find((t) => t.id === activeTabId);
  const drag = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sidePanelWidth;
      const move = (ev: MouseEvent) => setSidePanelWidth(startW + (startX - ev.clientX));
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    },
    [sidePanelWidth],
  );

  return (
    <div className="relative flex h-full shrink-0 flex-col border-l border-[var(--border)] bg-[var(--background)] phone:absolute phone:inset-0 phone:z-40 phone:!w-full phone:border-0 phone:safe-area" style={{ width: sidePanelWidth }}>
      <PhoneBar title={active?.title || ''} onBack={toggleSidePanel} />
      <div onMouseDown={drag} className="absolute -left-1 top-0 z-10 h-full w-2 cursor-col-resize phone:hidden" />
      <div className="flex items-center border-b border-[var(--border)] bg-[var(--sidebar)]">
        <div className="agy-scroll flex min-w-0 flex-1 overflow-x-auto">
          {tabs.map((t) => (
            <div
              key={t.id}
              className={`group flex shrink-0 items-center gap-1.5 border-r border-[var(--border)] px-3 py-2 text-xs phone:py-1 ${
                t.id === activeTabId ? 'bg-[var(--background)]' : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
              }`}
            >
              <button type="button" className="max-w-[140px] truncate" onClick={() => setActiveTab(t.id)}>
                {t.title}
              </button>
              <button
                type="button"
                aria-label="Cerrar pestaña"
                className="rounded p-0.5 opacity-60 hover:bg-[var(--muted)] hover:opacity-100 phone:p-2.5"
                onClick={() => closeTab(t.id)}
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
        <div className="relative">
          <button
            type="button"
            aria-label="Nueva pestaña"
            className="p-2 text-[var(--muted-foreground)] hover:bg-[var(--muted)] phone:p-3"
            onClick={() => setMenu(!menu)}
          >
            <Plus size={14} />
          </button>
          {menu && <TapOutside onTap={() => setMenu(false)} />}
          {menu && (
            <div
              className="absolute right-0 z-20 w-40 rounded-xl border border-[var(--card-border)] bg-[var(--card)] py-1 text-[13px] shadow-xl"
              onMouseLeave={() => setMenu(false)}
            >
              {[
                ['Review', () => openTab({ id: 'review', type: 'review', title: 'Review' })],
                ['Archivos', () => openTab({ id: 'files', type: 'files', title: 'Archivos' })],
                ['Terminal', () => void openNewTerminalTab()],
                ['Navegador', () => openTab({ id: `browser:${Date.now()}`, type: 'browser', title: 'Browser', url: '' })],
              ].map(([label, fn]) => (
                <button
                  key={label as string}
                  type="button"
                  className="block w-full px-3 py-1.5 text-left hover:bg-[var(--muted)]"
                  onClick={() => {
                    (fn as () => void)();
                    setMenu(false);
                  }}
                >
                  {label as string}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {!active && <div className="p-6 text-center text-sm text-[var(--muted-foreground)]">Abre un archivo, diff, terminal o artifact.</div>}
        {active?.type === 'review' && <ReviewView />}
        {active?.type === 'files' && <FilesView />}
        {active?.type === 'fileView' && <FileView key={active.id} tab={active} />}
        {active?.type === 'terminal' && <TerminalView key={active.id} tab={active} />}
        {active?.type === 'artifact' && <ArtifactView key={active.id} tab={active} />}
        {active?.type === 'browser' && <BrowserView key={active.id} tab={active} />}
        {active?.type === 'subagent' && <SubagentView key={active.id} tab={active} />}
        {active?.type === 'task' && <TaskView key={active.id} tab={active} />}
        {active?.type === 'mcpApp' && <McpAppView key={active.id} tab={active} />}
      </div>
    </div>
  );
}
