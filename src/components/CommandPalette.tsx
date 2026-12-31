import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Cpu,
  FileCode2,
  Folder,
  GitPullRequest,
  Globe,
  MessageSquare,
  MessageSquarePlus,
  Palette,
  Puzzle,
  Search,
  Settings,
  Terminal,
} from 'lucide-react';
import { api } from '../lib/api';
import { BUILTIN_THEMES } from '../lib/themes';
import { useAppStore } from '../store/useAppStore';
import { Dialog } from './Dialog';

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    conversations,
    projects,
    activeProjectId,
    omlxModels,
    createNewConversation,
    selectConversation,
    selectProject,
    openTab,
    openNewTerminalTab,
    openLiveBrowserTab,
    setMainView,
    setSettingsOpen,
    updateSettings,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [idx, setIdx] = useState(0);
  const [files, setFiles] = useState<{ path: string; relativePath: string; isDirectory: boolean }[]>([]);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setIdx(0);
      if (activeProjectId) api.getFlatFiles(activeProjectId).then(setFiles).catch(() => {});
    }
  }, [commandPaletteOpen, activeProjectId]);

  const items = useMemo<PaletteItem[]>(() => {
    const base: PaletteItem[] = [
      { id: 'act:new', group: 'Acciones', label: 'Nueva conversación', hint: '⌘N', icon: <MessageSquarePlus size={14} />, run: () => void createNewConversation() },
      { id: 'act:review', group: 'Acciones', label: 'Abrir Git Review / Diffs', icon: <GitPullRequest size={14} />, run: () => openTab({ id: 'review', type: 'review', title: 'Review' }) },
      { id: 'act:files', group: 'Acciones', label: 'Abrir árbol de archivos', icon: <FileCode2 size={14} />, run: () => openTab({ id: 'files', type: 'files', title: 'Archivos' }) },
      { id: 'act:term', group: 'Acciones', label: 'Nueva terminal interactiva', icon: <Terminal size={14} />, run: () => void openNewTerminalTab() },
      { id: 'act:browser', group: 'Acciones', label: 'Abrir Navegador Chrome Agente (En vivo)', icon: <Globe size={14} />, run: () => openLiveBrowserTab() },
      { id: 'act:auto', group: 'Acciones', label: 'Ir a Tareas programadas (Automations)', icon: <CalendarClock size={14} />, run: () => setMainView('automations') },
      { id: 'act:plugins', group: 'Acciones', label: 'Ir a Plugins, Skills, MCP y Temas', icon: <Puzzle size={14} />, run: () => setMainView('plugins') },
      { id: 'act:settings', group: 'Acciones', label: 'Abrir Ajustes (oMLX, Permisos, Apariencia)', hint: '⌘,', icon: <Settings size={14} />, run: () => setSettingsOpen(true) },
    ];

    for (const m of omlxModels) {
      base.push({
        id: `model:${m.id}`,
        group: 'Modelos oMLX',
        label: `Usar modelo ${m.id}`,
        icon: <Cpu size={14} />,
        run: () => void updateSettings({ defaultModel: m.id }),
      });
    }

    for (const p of projects) {
      base.push({
        id: `proj:${p.id}`,
        group: 'Proyectos',
        label: p.name,
        hint: p.path,
        icon: <Folder size={14} />,
        run: () => void selectProject(p.id),
      });
    }

    for (const c of conversations.slice(0, 25)) {
      base.push({
        id: `conv:${c.id}`,
        group: 'Conversaciones',
        label: c.title,
        icon: <MessageSquare size={14} />,
        run: () => void selectConversation(c.id),
      });
    }

    for (const t of BUILTIN_THEMES) {
      base.push({
        id: `theme:${t.id}`,
        group: 'Temas',
        label: `Tema: ${t.label}`,
        hint: t.mode,
        icon: <Palette size={14} />,
        run: () => void updateSettings({ themeId: t.id }),
      });
    }

    for (const f of files.filter((x) => !x.isDirectory).slice(0, 120)) {
      base.push({
        id: `file:${f.path}`,
        group: 'Archivos',
        label: f.relativePath,
        icon: <FileCode2 size={14} />,
        run: () => openTab({ id: `file:${f.path}`, type: 'fileView', title: f.relativePath.split('/').pop() || f.relativePath, filePath: f.path }),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return base.slice(0, 24);
    return base.filter((it) => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q) || (it.hint || '').toLowerCase().includes(q)).slice(0, 30);
  }, [query, conversations, projects, omlxModels, files]);

  const execute = (item?: PaletteItem) => {
    if (!item) return;
    setCommandPaletteOpen(false);
    item.run();
  };

  return (
    <Dialog open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} title="Paleta de comandos (⌘K)" width={600}>
      <div className="space-y-3">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-2.5 text-[var(--muted-foreground)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIdx((i) => (items.length ? (i + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(items[idx]);
              }
            }}
            placeholder="Buscar archivos, conversaciones, modelos oMLX, temas o comandos…"
            className="w-full rounded-xl border border-[var(--border)] bg-transparent py-2 pl-9 pr-3 text-[13px] outline-none focus:border-[var(--primary)]"
          />
        </div>
        <div className="agy-scroll max-h-[360px] space-y-0.5 overflow-y-auto">
          {items.map((it, i) => (
            <button
              key={it.id}
              type="button"
              onClick={() => execute(it)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] ${
                i === idx ? 'bg-[var(--muted)]' : 'hover:bg-[var(--muted)]/60'
              }`}
            >
              <span className="text-[var(--muted-foreground)]">{it.icon}</span>
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              <span className="rounded bg-[var(--muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                {it.hint || it.group}
              </span>
            </button>
          ))}
          {items.length === 0 && <div className="py-6 text-center text-xs text-[var(--muted-foreground)]">Sin resultados</div>}
        </div>
      </div>
    </Dialog>
  );
}
