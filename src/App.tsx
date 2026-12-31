import { useEffect, useState } from 'react';
import {
  Columns2,
  Download,
  GitBranch,
  GitFork,
  GitPullRequest,
  Globe,
  Menu,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { ApprovalsBanner } from './components/ApprovalsBanner';
import { AutomationsView } from './components/AutomationsView';
import { ChatView } from './components/ChatView';
import { CommandPalette } from './components/CommandPalette';
import { OverviewPanel } from './components/OverviewPanel';
import { PluginsView } from './components/PluginsView';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { SidePanel } from './components/SidePanel';
import { api, connectEventSocket, openInstaller } from './lib/api';
import { useAppStore } from './store/useAppStore';
import { PhoneBar, TapOutside } from './components/PhoneBar';
import { useBackGesture, useIsPhone, useVisibleHeight } from './lib/phone';

export default function App() {
  const {
    initialized,
    bootstrap,
    handleServerEvent,
    mainView,
    sidebarOpen,
    setSidebarOpen,
    overviewOpen,
    toggleOverview,
    sidePanelOpen,
    toggleSidePanel,
    tabs,
    activeConversationId,
    conversations,
    gitSummary,
    browserLive,
    openTab,
    openNewTerminalTab,
    openLiveBrowserTab,
    createNewConversation,
    forkConversation,
    setCommandPaletteOpen,
    commandPaletteOpen,
    settingsOpen,
    setMainView,
    settings,
    refreshOmlx,
    updateInfo,
    checkUpdates,
  } = useAppStore();

  const [moreMenu, setMoreMenu] = useState(false);
  const conv = conversations.find((c) => c.id === activeConversationId);

  const phone = useIsPhone();
  useVisibleHeight(phone);
  const panelShown = mainView === 'chat' && sidePanelOpen && tabs.length > 0;
  const overviewShown = mainView === 'chat' && Boolean(activeConversationId) && overviewOpen;
  useBackGesture(
    phone && (settingsOpen || commandPaletteOpen || sidebarOpen || panelShown || overviewShown || mainView !== 'chat'),
    () => {
      const s = useAppStore.getState();
      if (s.commandPaletteOpen) s.setCommandPaletteOpen(false);
      else if (s.settingsOpen) s.setSettingsOpen(false);
      else if (s.sidebarOpen) s.setSidebarOpen(false);
      else if (s.mainView !== 'chat') s.setMainView('chat');
      else if (s.sidePanelOpen && s.tabs.length > 0) s.toggleSidePanel();
      else if (s.overviewOpen) s.toggleOverview();
    },
  );

  useEffect(() => {
    void bootstrap();
    const close = connectEventSocket(handleServerEvent, () => void useAppStore.getState().resync().catch(() => {}));
    const t = setInterval(() => void refreshOmlx(), 20000);
    const u = setInterval(() => void checkUpdates(), 8000);
    return () => {
      close();
      clearInterval(t);
      clearInterval(u);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.altKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        toggleOverview();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidePanel();
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(true);
      } else if (mod && e.key.toLowerCase() === 'n' && !e.shiftKey) {
        e.preventDefault();
        void createNewConversation();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        useAppStore.getState().setSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!settings?.notificationsEnabled) return;
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
  }, [settings?.notificationsEnabled]);

  const exportMarkdown = () => {
    if (!conv) return;
    const md = [
      `# ${conv.title}`,
      '',
      ...conv.turns.map((t) => `## ${t.role.toUpperCase()}\n\n${t.content}\n`),
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${conv.title.replace(/[^a-z0-9-_]+/gi, '_')}.md`;
    a.click();
    setMoreMenu(false);
  };

  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center text-[var(--muted-foreground)]">
        Iniciando Thyratron…
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full bg-[var(--background)] text-[var(--foreground)] phone:safe-area">
      {sidebarOpen ? (
        <Sidebar />
      ) : (
        <button
          type="button"
          aria-label="Mostrar barra lateral"
          onClick={() => setSidebarOpen(true)}
          className="app-no-drag absolute left-20 top-2.5 z-30 phone:hidden rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
        >
          <PanelLeft size={15} />
        </button>
      )}

      <main className="relative flex min-w-0 flex-1 flex-col">
        {mainView !== 'chat' && (
          <PhoneBar title={mainView === 'automations' ? 'Tareas programadas' : 'Plugins'} onBack={() => setMainView('chat')} />
        )}
        {mainView === 'chat' && (
          <div className="app-drag-region flex h-11 shrink-0 items-center justify-between border-b border-[var(--border)] px-4 phone:h-12 phone:px-1.5">
            <div className={`flex min-w-0 items-center gap-2 phone:pl-0 ${!sidebarOpen ? 'pl-24' : ''}`}>
              <button
                type="button"
                aria-label="Abrir menú"
                onClick={() => setSidebarOpen(true)}
                className="hidden rounded-lg p-3 text-[var(--muted-foreground)] phone:block"
              >
                <Menu size={20} />
              </button>
              <span className="truncate text-[13px] font-medium">{conv ? conv.title : phone ? 'Thyratron' : 'Home'}</span>
              {gitSummary.isRepo && gitSummary.branch && (
                <span className="hidden items-center gap-1 rounded-full bg-[var(--muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted-foreground)] sm:inline-flex">
                  <GitBranch size={11} /> {gitSummary.branch}
                </span>
              )}
              {conv && conv.usage.totalTokens > 0 && (
                <span className="hidden text-[11px] text-[var(--muted-foreground)] md:inline">
                  · {conv.usage.totalTokens.toLocaleString()} tokens
                </span>
              )}
            </div>

            <div className="app-no-drag flex shrink-0 items-center gap-1 phone:gap-0">
              {updateInfo?.available && (
                <button
                  type="button"
                  title={updateInfo.notes || `Nueva versión ${updateInfo.latestVersion} lista`}
                  onClick={() => {
                    if (window.thyratronDesktop?.relaunchApp) {
                      void window.thyratronDesktop.relaunchApp();
                    } else {
                      window.location.reload();
                    }
                  }}
                  className="mr-1 flex items-center gap-1.5 phone:hidden rounded-full bg-[var(--primary)] px-2.5 py-1 text-[11px] font-medium text-[var(--primary-foreground)] shadow hover:opacity-95"
                >
                  <RefreshCw size={11} /> Reiniciar y actualizar
                </button>
              )}

              {!updateInfo?.available && updateInfo?.installer && (
                <button
                  type="button"
                  title={`La versión ${updateInfo.installer.version} necesita descargar el instalador`}
                  onClick={() => openInstaller(updateInfo.installer!.url)}
                  className="mr-1 flex items-center gap-1.5 phone:hidden rounded-full bg-[var(--primary)] px-2.5 py-1 text-[11px] font-medium text-[var(--primary-foreground)] shadow hover:opacity-95"
                >
                  <Download size={11} /> Descargar versión {updateInfo.installer.version}
                </button>
              )}

              {gitSummary.isRepo && (
                <button
                  type="button"
                  title="Abrir Review / Git Diff"
                  onClick={() => openTab({ id: 'review', type: 'review', title: 'Review' })}
                  className="flex items-center gap-1.5 phone:hidden rounded-lg px-2 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
                >
                  <GitPullRequest size={13} />
                  <span className="font-mono text-[11px]">
                    <span className="text-[var(--success)]">+{gitSummary.totalAdditions}</span>{' '}
                    <span className="text-[var(--error)]">-{gitSummary.totalDeletions}</span>
                  </span>
                </button>
              )}

              <button
                type="button"
                title="Nueva terminal interactiva"
                onClick={() => void openNewTerminalTab()}
                className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] phone:hidden"
              >
                <Terminal size={14} />
              </button>

              <button
                type="button"
                title="Abrir Navegador Chrome (En vivo)"
                onClick={() => openLiveBrowserTab()}
                className="relative phone:hidden rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
              >
                <Globe size={14} />
                {browserLive.running && (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
                )}
              </button>

              {conv && (
                <>
                  <button
                    type="button"
                    title="Mostrar/ocultar Panel Lateral (⌘⇧B)"
                    onClick={toggleSidePanel}
                    className={`rounded-lg p-1.5 hover:bg-[var(--muted)] phone:p-3 ${tabs.length === 0 ? 'phone:hidden' : ''} ${
                      sidePanelOpen && tabs.length > 0 ? 'text-[var(--primary)]' : 'text-[var(--muted-foreground)]'
                    }`}
                  >
                    <Columns2 size={14} />
                  </button>

                  <button
                    type="button"
                    title="Mostrar/ocultar Overview (⌘⌥O)"
                    onClick={toggleOverview}
                    className={`rounded-lg p-1.5 hover:bg-[var(--muted)] phone:p-3 ${
                      overviewOpen ? 'text-[var(--primary)]' : 'text-[var(--muted-foreground)]'
                    }`}
                  >
                    <PanelRight size={14} />
                  </button>

                  <div className="relative">
                    <button
                      type="button"
                      title="Más acciones"
                      onClick={() => setMoreMenu(!moreMenu)}
                      className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] phone:p-3"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {moreMenu && <TapOutside onTap={() => setMoreMenu(false)} />}
                    {moreMenu && (
                      <div
                        className="absolute right-0 top-8 z-30 w-48 overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card)] py-1 text-[13px] shadow-xl"
                        onMouseLeave={() => setMoreMenu(false)}
                      >
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--muted)] phone:py-3"
                          onClick={() => {
                            void forkConversation(conv.id);
                            setMoreMenu(false);
                          }}
                        >
                          <GitFork size={13} /> Bifurcar hilo (Fork)
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--muted)] phone:py-3"
                          onClick={() => {
                            void api.sendMessage(conv.id, { content: '/compact' });
                            setMoreMenu(false);
                          }}
                        >
                          <Minimize2 size={13} /> Compactar contexto
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--muted)] phone:py-3"
                          onClick={exportMarkdown}
                        >
                          <Download size={13} /> Exportar Markdown
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        <ApprovalsBanner />
        <div className="min-h-0 flex-1">
          {mainView === 'chat' && <ChatView />}
          {mainView === 'automations' && <AutomationsView />}
          {mainView === 'plugins' && <PluginsView />}
        </div>
      </main>

      {overviewShown && <OverviewPanel />}
      {panelShown && <SidePanel />}

      <SettingsDialog />
      <CommandPalette />
    </div>
  );
}
