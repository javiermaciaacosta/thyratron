import { useState } from 'react';
import {
  Bot,
  ChevronDown,
  FileText,
  Files,
  FolderOpen,
  GitPullRequest,
  Globe,
  Link as LinkIcon,
  ListChecks,
  Loader2,
  Puzzle,
  Settings2,
  Square,
  Terminal,
} from 'lucide-react';
import { api } from '../lib/api';
import { PhoneBar, TapOutside } from './PhoneBar';
import { useAppStore } from '../store/useAppStore';

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  if (count === 0) return null;
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]"
      >
        <ChevronDown size={11} className={open ? '' : '-rotate-90'} /> {title}{' '}
        <span className="ml-1 font-normal">{count}</span>
      </button>
      {open && <div className="mt-1 space-y-0.5">{children}</div>}
    </div>
  );
}

export function OverviewPanel() {
  const {
    conversations,
    activeConversationId,
    gitSummary,
    subagents,
    tasks,
    swarmState,
    mcpServers,
    settings,
    openTab,
    openNewTerminalTab,
    updateSettings,
    setMainView,
    toggleOverview,
  } = useAppStore();
  const conv = conversations.find((c) => c.id === activeConversationId);
  const [custom, setCustom] = useState(false);
  const [pluginsMenu, setPluginsMenu] = useState(false);

  if (!conv || !settings) return null;
  const sec = settings.overviewSections;
  const isKnowledge = settings.interfaceLayout === 'knowledge';
  const row = 'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-[var(--muted)]';

  const docs = conv.uploads.filter((u) => /\.(pdf|docx?|xlsx?|pptx?|csv|md)$/i.test(u.name));
  const goals = conv.steps;
  const mcpUiTools = mcpServers.flatMap((m) =>
    m.tools
      .filter((t) => t.uiResourceUri)
      .map((t) => ({ server: m.name, tool: t.name, title: t.entrypoints?.[0]?.title || t.name, uri: t.uiResourceUri! })),
  );

  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--sidebar)] phone:absolute phone:inset-0 phone:z-40 phone:w-full phone:border-0 phone:safe-area">
      <PhoneBar title="Overview" onBack={toggleOverview} />
      <div className="agy-scroll relative min-h-0 flex-1 overflow-y-auto p-3">
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-xs font-semibold phone:invisible">Overview</span>
        {!isKnowledge && (
          <div className="relative">
            <button
              type="button"
              aria-label="Personalizar secciones"
              onClick={() => setCustom(!custom)}
              className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
            >
              <Settings2 size={13} />
            </button>
            {custom && <TapOutside onTap={() => setCustom(false)} />}
            {custom && (
              <div
                className="absolute right-0 z-20 mt-1 w-44 rounded-xl border border-[var(--card-border)] bg-[var(--card)] py-1 shadow-xl"
                onMouseLeave={() => setCustom(false)}
              >
                {(Object.keys(sec) as (keyof typeof sec)[]).map((k) => (
                  <label key={k} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-[var(--muted)]">
                    <input
                      type="checkbox"
                      checked={sec[k]}
                      onChange={(e) => void updateSettings({ overviewSections: { ...sec, [k]: e.target.checked } })}
                    />
                    {k}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {!isKnowledge && (
        <button type="button" className={row} onClick={() => openTab({ id: 'review', type: 'review', title: 'Review' })}>
          <GitPullRequest size={15} /> Review
          {gitSummary.isRepo && (
            <span className="ml-auto font-mono text-xs">
              <span className="text-[var(--success)]">+{gitSummary.totalAdditions}</span>{' '}
              <span className="text-[var(--error)]">-{gitSummary.totalDeletions}</span>
            </span>
          )}
        </button>
      )}

      <button type="button" className={row} onClick={() => openTab({ id: 'files', type: 'files', title: isKnowledge ? 'Folders' : 'Archivos' })}>
        {isKnowledge ? <FolderOpen size={15} /> : <Files size={15} />} {isKnowledge ? 'Folders' : 'Files'}
      </button>

      {!isKnowledge && (
        <button type="button" className={row} onClick={() => void openNewTerminalTab()}>
          <Terminal size={15} /> Terminal
        </button>
      )}

      <button type="button" className={row} onClick={() => useAppStore.getState().openLiveBrowserTab()}>
        <Globe size={15} /> Browser
      </button>

      <div className="relative">
        <button
          type="button"
          className={row}
          onClick={() => (mcpUiTools.length > 0 ? setPluginsMenu(!pluginsMenu) : setMainView('plugins'))}
        >
          <Puzzle size={15} /> Plugins
          {mcpUiTools.length > 0 && (
            <span className="ml-auto rounded-full bg-[var(--muted)] px-1.5 text-[10px] text-[var(--muted-foreground)]">
              {mcpUiTools.length}
            </span>
          )}
        </button>
        {pluginsMenu && mcpUiTools.length > 0 && (
          <div
            className="mt-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] py-1 shadow-lg"
            onMouseLeave={() => setPluginsMenu(false)}
          >
            {mcpUiTools.map((u) => (
              <button
                key={`${u.server}:${u.tool}`}
                type="button"
                className="block w-full truncate px-3 py-1.5 text-left text-xs hover:bg-[var(--muted)]"
                onClick={() => {
                  openTab({
                    id: `mcp:${u.server}:${u.tool}`,
                    type: 'mcpApp',
                    title: u.title,
                    mcpServerName: u.server,
                    mcpResourceUri: u.uri,
                    mcpToolName: u.tool,
                  });
                  setPluginsMenu(false);
                }}
              >
                {u.title}
              </button>
            ))}
          </div>
        )}
      </div>

      {swarmState && swarmState.workers.length > 0 && (
        <Section title={`Swarm · ${swarmState.title}`} count={swarmState.workers.length}>
          {swarmState.workers.map((w) => (
            <div key={w.name} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs">
              <span className="truncate font-mono">@{w.name}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                  w.status === 'working'
                    ? 'bg-[var(--primary)]/15 text-[var(--primary)]'
                    : w.status === 'done'
                      ? 'bg-[var(--success)]/15 text-[var(--success)]'
                      : 'bg-[var(--error)]/15 text-[var(--error)]'
                }`}
              >
                {w.status}
              </span>
            </div>
          ))}
        </Section>
      )}

      {sec.subagents && (
        <Section title="Subagents" count={subagents.length}>
          {subagents.map((s) => (
            <button
              key={s.id}
              type="button"
              className={row}
              onClick={() => openTab({ id: `sub:${s.id}`, type: 'subagent', title: s.role, subagentConvId: s.conversationId })}
            >
              {s.status === 'running' ? <Loader2 size={14} className="animate-spin text-[var(--primary)]" /> : <Bot size={14} />}
              <span className="truncate">{s.role}</span>
            </button>
          ))}
        </Section>
      )}

      {sec.backgroundTasks && (
        <Section title="Background Tasks" count={tasks.length}>
          {tasks.slice(0, 6).map((t) => (
            <div key={t.id} className="group flex items-center">
              <button
                type="button"
                className={row}
                onClick={() => openTab({ id: `task:${t.id}`, type: 'task', title: t.command.slice(0, 24), taskId: t.id })}
              >
                {t.status === 'running' ? <Loader2 size={14} className="animate-spin text-[var(--primary)]" /> : <Terminal size={14} />}
                <span className="truncate font-mono text-xs">{t.command}</span>
              </button>
              {t.status === 'running' && (
                <button
                  type="button"
                  aria-label="Cancelar tarea"
                  className="mr-1 hidden rounded p-1 hover:bg-[var(--muted)] group-hover:block touch:block touch:p-2"
                  onClick={() => api.killTask(t.id)}
                >
                  <Square size={11} />
                </button>
              )}
            </div>
          ))}
        </Section>
      )}

      {sec.goals && (
        <Section title="Goals" count={goals.length}>
          {goals.map((g, i) => (
            <div key={i} className="flex items-center gap-2 px-2 py-1 text-[13px]">
              <ListChecks size={13} className={g.status === 'done' ? 'text-[var(--success)]' : ''} />
              <span className="truncate">{g.title}</span>
            </div>
          ))}
        </Section>
      )}

      {sec.documents && (
        <Section title="Documents" count={docs.length}>
          {docs.map((d) => (
            <div key={d.id} className="flex items-center gap-2 truncate px-2 py-1 text-[13px]">
              <FileText size={13} className="shrink-0 text-[var(--primary)]" />
              <span className="truncate">{d.name}</span>
            </div>
          ))}
        </Section>
      )}

      {sec.artifacts && (
        <Section title="Artifacts" count={conv.artifacts.length}>
          {conv.artifacts.map((a) => (
            <button
              key={a.id}
              type="button"
              className={row}
              onClick={() => openTab({ id: `artifact:${a.id}`, type: 'artifact', title: a.title, artifact: a })}
            >
              <FileText size={14} /> <span className="truncate">{a.title}</span>
            </button>
          ))}
        </Section>
      )}

      {sec.links && (
        <Section title="Links" count={conv.links.length}>
          {conv.links.map((l) => (
            <button
              key={l.url}
              type="button"
              className={row}
              onClick={() => useAppStore.getState().openBrowserUrl(l.url, l.title)}
            >
              <LinkIcon size={14} /> <span className="truncate">{l.title}</span>
            </button>
          ))}
        </Section>
      )}

      {!isKnowledge && sec.modifiedFiles && (
        <Section title="Modified Files" count={conv.modifiedFiles.length}>
          {conv.modifiedFiles.map((f) => (
            <button key={f} type="button" className={row} onClick={() => openTab({ id: 'review', type: 'review', title: 'Review' })}>
              <FileText size={14} /> <span className="truncate font-mono text-xs">{f}</span>
            </button>
          ))}
        </Section>
      )}

      {(isKnowledge || sec.uploads) && (
        <Section title="Uploads" count={conv.uploads.length}>
          {conv.uploads.map((u) => (
            <div key={u.id} className="truncate px-2 py-1 text-[13px]">
              {u.name}
            </div>
          ))}
        </Section>
      )}
      </div>
    </aside>
  );
}
