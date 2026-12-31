import { useMemo, useState } from 'react';
import {
  Archive,
  CalendarClock,
  ChevronUp,
  Folder,
  FolderPlus,
  GitFork,
  MessageSquarePlus,
  PanelLeftClose,
  Pin,
  Puzzle,
  Search,
  Settings,
  Smartphone,
  Star,
  Trash2,
} from 'lucide-react';
import type { Conversation } from '../../server/types';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { Dialog } from './Dialog';
import { PhoneBar, TapOutside } from './PhoneBar';

function groupByDate(list: Conversation[]) {
  const pinned: Conversation[] = [];
  const today: Conversation[] = [];
  const yesterday: Conversation[] = [];
  const week: Conversation[] = [];
  const older: Conversation[] = [];
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  for (const c of list) {
    if (c.pinned) {
      pinned.push(c);
      continue;
    }
    const ts = new Date(c.updatedAt).getTime();
    if (ts >= startToday) today.push(c);
    else if (ts >= startToday - dayMs) yesterday.push(c);
    else if (ts >= startToday - 7 * dayMs) week.push(c);
    else older.push(c);
  }

  return [
    { label: 'Fijadas', items: pinned },
    { label: 'Hoy', items: today },
    { label: 'Ayer', items: yesterday },
    { label: 'Últimos 7 días', items: week },
    { label: 'Anteriores', items: older },
  ].filter((g) => g.items.length > 0);
}

export function Sidebar() {
  const {
    projects,
    activeProjectId,
    conversations,
    activeConversationId,
    mainView,
    searchQuery,
    omlxOnline,
    settings,
    selectProject,
    selectConversation,
    createNewConversation,
    setMainView,
    setSettingsOpen,
    setCommandPaletteOpen,
    setSearchQuery,
    addProject,
    updateConversationMeta,
    deleteConversation,
    setSidebarOpen,
  } = useAppStore();

  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState<{
    current: string;
    parent: string | null;
    directories: { name: string; path: string }[];
  } | null>(null);
  const [manualPath, setManualPath] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (!showArchived && c.archived) return false;
      if (showArchived && !c.archived) return false;
      if (activeProjectId && c.projectId && c.projectId !== activeProjectId) return false;
      if (!q) return true;
      return c.title.toLowerCase().includes(q) || c.turns.some((t) => t.content.toLowerCase().includes(q));
    });
  }, [conversations, searchQuery, activeProjectId, showArchived]);

  const groups = useMemo(() => groupByDate(filtered), [filtered]);

  const loadDir = async (dir?: string) => {
    try {
      const data = await api.browseDirs(dir);
      setBrowseDir(data);
      setManualPath(data.current);
    } catch {}
  };

  const onAddProject = async () => {
    if (window.thyratronDesktop?.openFolderDialog) {
      const chosen = await window.thyratronDesktop.openFolderDialog();
      if (chosen) {
        try {
          await addProject(chosen);
        } catch (e) {
          window.alert(e instanceof Error ? e.message : String(e));
        }
      }
      return;
    }
    setPickerOpen(true);
    await loadDir();
  };

  return (
    <aside className="flex h-full w-[268px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] phone:absolute phone:inset-0 phone:z-40 phone:w-full phone:overflow-y-auto phone:border-0 phone:safe-area">
      <div className="sticky top-0 z-30 shrink-0">
        <PhoneBar title="Thyratron" onBack={() => setSidebarOpen(false)} />
      </div>
      <div className="app-drag-region flex h-11 items-center phone:hidden justify-end gap-1 px-3 pl-20">
        <button
          type="button"
          title="Paleta de comandos (⌘K)"
          onClick={() => setCommandPaletteOpen(true)}
          className="app-no-drag rounded-md px-1.5 py-0.5 font-mono text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
        >
          ⌘K
        </button>
        <button
          type="button"
          aria-label="Ocultar barra lateral"
          className="app-no-drag rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
          onClick={() => setSidebarOpen(false)}
        >
          <PanelLeftClose size={15} />
        </button>
      </div>

      <div className="space-y-0.5 px-2">
        <button
          type="button"
          onClick={() => void createNewConversation()}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] phone:py-3 phone:text-[15px] font-medium hover:bg-[var(--muted)]"
        >
          <MessageSquarePlus size={15} /> Nueva conversación
          <span className="ml-auto font-mono text-[10px] text-[var(--muted-foreground)] phone:hidden">⌘N</span>
        </button>
        <button
          type="button"
          onClick={() => setMainView('automations')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] phone:py-3 phone:text-[15px] hover:bg-[var(--muted)] ${
            mainView === 'automations' ? 'bg-[var(--muted)]' : ''
          }`}
        >
          <CalendarClock size={15} /> Tareas programadas
        </button>
        <button
          type="button"
          onClick={() => setMainView('plugins')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] phone:py-3 phone:text-[15px] hover:bg-[var(--muted)] ${
            mainView === 'plugins' ? 'bg-[var(--muted)]' : ''
          }`}
        >
          <Puzzle size={15} /> Plugins y personalización
        </button>
        <button
          type="button"
          onClick={() => setSettingsOpen(true, 'Móvil')}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] hover:bg-[var(--muted)] phone:hidden"
        >
          <Smartphone size={15} /> Usar en el móvil
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between px-4 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        Proyectos
        <button
          type="button"
          title="Añadir carpeta de proyecto"
          aria-label="Añadir proyecto"
          onClick={() => void onAddProject()}
          className="rounded p-0.5 hover:bg-[var(--muted)] phone:p-3"
        >
          <FolderPlus size={13} />
        </button>
      </div>
      <div className="agy-scroll max-h-[144px] shrink-0 overflow-y-auto px-2 py-1">
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            title={p.path}
            onClick={() => void selectProject(p.id)}
            className={`flex w-full items-center gap-2 truncate rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--muted)] phone:py-2.5 phone:text-[15px] ${
              p.id === activeProjectId ? 'bg-[var(--muted)] font-medium' : 'text-[var(--muted-foreground)]'
            }`}
          >
            <Folder size={14} className="shrink-0" /> <span className="truncate">{p.name}</span>
          </button>
        ))}
      </div>

      <div className="mx-3 mt-2 flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search size={13} className="absolute left-2.5 top-2 phone:top-3 text-[var(--placeholder)]" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar hilos…"
            className="w-full rounded-lg border border-[var(--border)] bg-transparent py-1 pl-8 pr-2 text-xs phone:py-2 outline-none focus:border-[var(--primary)]"
          />
        </div>
        <button
          type="button"
          title={showArchived ? 'Ver activas' : 'Ver archivadas'}
          onClick={() => setShowArchived(!showArchived)}
          className={`rounded-lg border p-1.5 text-xs phone:p-3 ${
            showArchived ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
          }`}
        >
          <Archive size={12} />
        </button>
      </div>

      <div className="agy-scroll mt-2 min-h-0 flex-1 phone:min-h-72 phone:shrink-0 overflow-y-auto px-2 pb-2">
        {groups.map((g) => (
          <div key={g.label} className="mb-2">
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              {g.label}
            </div>
            {g.items.map((c) => (
              <div key={c.id} className="group relative">
                <button
                  type="button"
                  onClick={() => void selectConversation(c.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--muted)] phone:py-3 phone:pr-12 phone:text-[15px] ${
                    c.id === activeConversationId && mainView === 'chat' ? 'bg-[var(--muted)]' : ''
                  }`}
                >
                  {c.runState !== 'idle' ? (
                    <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--primary)]" />
                  ) : c.pinned ? (
                    <Pin size={11} className="shrink-0 text-[var(--primary)]" />
                  ) : c.starred ? (
                    <Star size={11} className="shrink-0 text-[var(--warning)]" />
                  ) : (
                    <span className="w-2 shrink-0" />
                  )}
                  <span className="truncate">{c.title}</span>
                </button>
                <button
                  type="button"
                  aria-label="Opciones"
                  onClick={() => setMenuFor(menuFor === c.id ? null : c.id)}
                  className="absolute right-1.5 top-1 hidden rounded px-1 text-[var(--muted-foreground)] hover:bg-[var(--card)] group-hover:block touch:block phone:right-0 phone:top-0 phone:h-full phone:px-4 phone:text-lg"
                >
                  ⋯
                </button>
                {menuFor === c.id && <TapOutside onTap={() => setMenuFor(null)} />}
                {menuFor === c.id && (
                  <div
                    className="absolute right-1 top-8 z-20 w-40 overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card)] py-1 text-[13px] shadow-xl"
                    onMouseLeave={() => setMenuFor(null)}
                  >
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--muted)] phone:py-3"
                      onClick={() => {
                        void updateConversationMeta(c.id, { pinned: !c.pinned });
                        setMenuFor(null);
                      }}
                    >
                      <Pin size={13} /> {c.pinned ? 'Desfijar' : 'Fijar'}
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--muted)] phone:py-3"
                      onClick={() => {
                        void updateConversationMeta(c.id, { starred: !c.starred });
                        setMenuFor(null);
                      }}
                    >
                      <Star size={13} /> {c.starred ? 'Quitar estrella' : 'Destacar'}
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--muted)] phone:py-3"
                      onClick={() => {
                        const t = window.prompt('Nuevo título', c.title);
                        if (t) void updateConversationMeta(c.id, { title: t });
                        setMenuFor(null);
                      }}
                    >
                      ✎ Renombrar
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--muted)] phone:py-3"
                      onClick={() => {
                        void useAppStore.getState().forkConversation(c.id);
                        setMenuFor(null);
                      }}
                    >
                      <GitFork size={13} /> Bifurcar
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--muted)] phone:py-3"
                      onClick={() => {
                        void updateConversationMeta(c.id, { archived: !c.archived });
                        setMenuFor(null);
                      }}
                    >
                      <Archive size={13} /> {c.archived ? 'Desarchivar' : 'Archivar'}
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 phone:py-3 text-[var(--error)] hover:bg-[var(--muted)]"
                      onClick={() => {
                        void deleteConversation(c.id);
                        setMenuFor(null);
                      }}
                    >
                      <Trash2 size={13} /> Eliminar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="px-3 py-6 text-center text-xs text-[var(--muted-foreground)]">
            {showArchived ? 'Sin conversaciones archivadas' : 'Sin conversaciones'}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2.5">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${omlxOnline ? 'bg-[var(--success)]' : 'bg-[var(--error)]'}`} />
          <span className="truncate">
            {omlxOnline ? settings?.defaultModel || 'oMLX conectado' : 'oMLX offline'}
          </span>
        </button>
        <button
          type="button"
          aria-label="Ajustes"
          title="Ajustes (⌘,)"
          onClick={() => setSettingsOpen(true)}
          className="shrink-0 rounded-md p-1.5 phone:p-3 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
        >
          <Settings size={15} />
        </button>
      </div>

      <Dialog open={pickerOpen} onClose={() => setPickerOpen(false)} title="Añadir carpeta de proyecto" width={560}>
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="/Users/..."
              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 font-mono text-xs outline-none focus:border-[var(--primary)]"
            />
            <button
              type="button"
              className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)]"
              onClick={async () => {
                if (!manualPath.trim()) return;
                try {
                  await addProject(manualPath.trim());
                  setPickerOpen(false);
                } catch (e) {
                  window.alert(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Abrir carpeta
            </button>
          </div>
          {browseDir && (
            <div className="agy-scroll max-h-72 overflow-y-auto rounded-xl border border-[var(--border)] p-1.5">
              {browseDir.parent && (
                <button
                  type="button"
                  onClick={() => void loadDir(browseDir.parent!)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
                >
                  <ChevronUp size={13} /> Subir a {browseDir.parent}
                </button>
              )}
              {browseDir.directories.map((d) => (
                <button
                  key={d.path}
                  type="button"
                  onClick={() => void loadDir(d.path)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--muted)]"
                >
                  <Folder size={14} className="text-[var(--primary)]" /> {d.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </Dialog>
    </aside>
  );
}
