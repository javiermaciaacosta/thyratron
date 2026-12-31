import { create } from 'zustand';
import type {
  AppSettings,
  Artifact,
  AutomationConfig,
  BackgroundTask,
  Conversation,
  CustomThemePlugin,
  HookDefinition,
  McpServerConfig,
  OmlxModelInfo,
  Project,
  RuleDefinition,
  ServerEvent,
  SkillDefinition,
  SubagentSummary,
  ToolCallRecord,
} from '../../server/types';
import type { GitSummary } from '../../server/gitService';
import { api, type PendingApprovalInfo } from '../lib/api';
import { applyThemeToDocument } from '../lib/themes';
import { isPhone } from '../lib/phone';

export const SETTINGS_TABS = ['Proveedores y Modelos', 'Móvil', 'Permisos', 'Apariencia', 'General'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export type SideTabType =
  | 'review'
  | 'files'
  | 'fileView'
  | 'terminal'
  | 'artifact'
  | 'browser'
  | 'subagent'
  | 'task'
  | 'mcpApp';

export interface SidePanelTab {
  id: string;
  type: SideTabType;
  title: string;
  filePath?: string;
  terminalId?: string;
  artifact?: Artifact;
  url?: string;
  subagentConvId?: string;
  taskId?: string;
  mcpServerName?: string;
  mcpResourceUri?: string;
  mcpToolName?: string;
}

export type MainView = 'chat' | 'automations' | 'plugins';

interface AppState {
  initialized: boolean;
  mainView: MainView;
  sidebarOpen: boolean;
  overviewOpen: boolean;
  sidePanelOpen: boolean;
  sidePanelWidth: number;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  commandPaletteOpen: boolean;
  searchQuery: string;
  quotedText: string;
  draftText: string;
  browserLive: {
    running: boolean;
    headed: boolean;
    url: string;
    screenshotTs: number;
    tabsCount: number;
    consoleLogs: { type: string; text: string; at: string }[];
    networkLogs: { method: string; url: string; status: number; at: string }[];
  };
  networkInfo: {
    port: number;
    localUrl: string;
    lanIp: string | null;
    remoteUrl: string | null;
    remoteAccessEnabled: boolean;
    macSandboxAvailable: boolean;
  } | null;
  updateInfo: {
    runningVersion: string;
    runningBuildId: string;
    available: boolean;
    latestVersion: string;
    latestBuildId: string;
    builtAt: string | null;
    notes: string | null;
    installer?: { version: string; url: string } | null;
  } | null;

  settings: AppSettings | null;
  omlxOnline: boolean;
  omlxModels: OmlxModelInfo[];
  omlxError?: string;
  pendingApprovals: PendingApprovalInfo[];
  providersStatus: {
    omlx: { online: boolean; count: number; error?: string };
    anthropic: { configured: boolean; count: number; error?: string };
    gemini: { configured: boolean; count: number; error?: string };
    openai: { configured: boolean; count: number; error?: string };
  } | null;
  swarmState: {
    title: string;
    board: { from: string; text: string; at: string }[];
    workers: { name: string; status: string; model: string; worktreePath?: string }[];
  } | null;

  projects: Project[];
  activeProjectId: string | null;
  conversations: Conversation[];
  activeConversationId: string | null;

  gitSummary: GitSummary;
  subagents: SubagentSummary[];
  tasks: BackgroundTask[];
  automations: AutomationConfig[];

  skills: SkillDefinition[];
  rules: RuleDefinition[];
  hooks: HookDefinition[];
  mcpServers: McpServerConfig[];
  customThemes: CustomThemePlugin[];

  tabs: SidePanelTab[];
  activeTabId: string | null;

  bootstrap: () => Promise<void>;
  /** Catches up with whatever happened while the connection was down. */
  resync: () => Promise<void>;
  refreshOmlx: () => Promise<void>;
  checkUpdates: () => Promise<void>;
  refreshGit: (projectId?: string) => Promise<void>;
  refreshCustomizations: (projectId?: string) => Promise<void>;
  refreshAutomations: () => Promise<void>;

  setMainView: (v: MainView) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleOverview: () => void;
  toggleSidePanel: () => void;
  setSidePanelWidth: (w: number) => void;
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSearchQuery: (q: string) => void;
  setQuotedText: (q: string) => void;
  setDraftText: (t: string) => void;

  selectProject: (projectId: string) => Promise<void>;
  addProject: (folderPath: string, name?: string) => Promise<Project>;
  selectConversation: (id: string | null) => Promise<void>;
  createNewConversation: (opts?: Partial<Conversation>) => Promise<Conversation>;
  forkConversation: (id: string, turnIndex?: number) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  updateConversationMeta: (id: string, patch: Partial<Conversation>) => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;

  /** `unasked`: opened by the agent, not by the person. */
  openTab: (tab: SidePanelTab, unasked?: boolean) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  updateTabMeta: (id: string, patch: Partial<SidePanelTab>) => void;
  openNewTerminalTab: () => Promise<void>;
  openBrowserUrl: (url: string, title?: string, unasked?: boolean) => void;
  openLiveBrowserTab: (unasked?: boolean) => void;

  handleServerEvent: (ev: ServerEvent) => void;
}

/** On a phone the panels cover the whole screen, so going somewhere closes them. */
const uncover = () => (isPhone() ? { sidebarOpen: false, overviewOpen: false, sidePanelOpen: false } : {});

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  mainView: 'chat',
  sidebarOpen: !isPhone(),
  overviewOpen: !isPhone(),
  sidePanelOpen: false,
  sidePanelWidth: 520,
  settingsOpen: false,
  settingsTab: SETTINGS_TABS[0],
  commandPaletteOpen: false,
  searchQuery: '',
  quotedText: '',
  draftText: '',
  browserLive: {
    running: false,
    headed: false,
    url: '',
    screenshotTs: 0,
    tabsCount: 0,
    consoleLogs: [],
    networkLogs: [],
  },
  networkInfo: null,
  updateInfo: null,

  settings: null,
  omlxOnline: false,
  omlxModels: [],
  pendingApprovals: [],
  providersStatus: null,
  swarmState: null,

  projects: [],
  activeProjectId: null,
  conversations: [],
  activeConversationId: null,

  gitSummary: { isRepo: false, branch: '', totalAdditions: 0, totalDeletions: 0, files: [] },
  subagents: [],
  tasks: [],
  automations: [],

  skills: [],
  rules: [],
  hooks: [],
  mcpServers: [],
  customThemes: [],

  tabs: [],
  activeTabId: null,

  bootstrap: async () => {
    const [settings, projects, conversations, omlx, automations, networkInfo] = await Promise.all([
      api.getSettings(),
      api.getProjects(),
      api.listConversations(),
      api.getOmlxStatus().catch(() => ({ online: false, models: [], baseUrl: 'http://127.0.0.1:8000/v1', defaultModel: '' })),
      api.listAutomations().catch(() => []),
      api.getNetworkInfo().catch(() => null),
    ]);
    const updateInfo = await api.getUpdateStatus().catch(() => null);
    const pendingApprovals = await api.listApprovals().catch(() => []);

    const activeProjectId = projects[0]?.id || null;
    const custom = await api.getCustomizations(activeProjectId || undefined).catch(() => ({
      skills: [],
      rules: [],
      hooks: [],
      mcpServers: [],
      customThemes: [],
    }));

    applyThemeToDocument(settings.themeId, custom.customThemes, settings.strongContrast);

    set({
      initialized: true,
      settings,
      projects,
      activeProjectId,
      conversations,
      omlxOnline: omlx.online,
      omlxModels: omlx.models,
      omlxError: 'error' in omlx ? omlx.error : undefined,
      providersStatus: 'providers' in omlx ? omlx.providers || null : null,
      automations,
      networkInfo,
      updateInfo,
      pendingApprovals,
      skills: custom.skills,
      rules: custom.rules,
      hooks: custom.hooks,
      mcpServers: custom.mcpServers,
      customThemes: custom.customThemes,
    });

    if (activeProjectId) {
      void get().refreshGit(activeProjectId);
    }
  },

  resync: async () => {
    const id = get().activeConversationId;
    const [conversations, pendingApprovals, conv, subagents, tasks] = await Promise.all([
      api.listConversations(),
      api.listApprovals(),
      id ? api.getConversation(id).catch(() => null) : null,
      id ? api.listSubagents(id).catch(() => []) : [],
      id ? api.listTasks(id).catch(() => []) : [],
    ]);
    set((s) => ({
      conversations: conversations.map((c) => (conv && c.id === conv.id ? conv : c)),
      pendingApprovals,
      ...(s.activeConversationId === id ? { subagents, tasks } : {}),
    }));
  },

  refreshOmlx: async () => {
    try {
      const omlx = await api.getOmlxStatus();
      const settings = await api.getSettings();
      set({
        omlxOnline: omlx.online,
        omlxModels: omlx.models,
        omlxError: omlx.error,
        providersStatus: omlx.providers || null,
        settings,
      });
    } catch (err) {
      set({ omlxOnline: false, omlxError: err instanceof Error ? err.message : String(err) });
    }
  },

  checkUpdates: async () => {
    try {
      const updateInfo = await api.getUpdateStatus();
      set({ updateInfo });
    } catch {}
  },

  refreshGit: async (projectId) => {
    const pid = projectId || get().activeProjectId;
    if (!pid) return;
    try {
      const gitSummary = await api.getGitSummary(pid);
      set({ gitSummary });
    } catch {}
  },

  refreshCustomizations: async (projectId) => {
    const pid = projectId || get().activeProjectId || undefined;
    try {
      const custom = await api.getCustomizations(pid);
      set({
        skills: custom.skills,
        rules: custom.rules,
        hooks: custom.hooks,
        mcpServers: custom.mcpServers,
        customThemes: custom.customThemes,
      });
    } catch {}
  },

  refreshAutomations: async () => {
    try {
      const automations = await api.listAutomations();
      set({ automations });
    } catch {}
  },

  setMainView: (mainView) => set({ mainView, ...uncover() }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleOverview: () => set((s) => ({ overviewOpen: !s.overviewOpen })),
  toggleSidePanel: () => set((s) => ({ sidePanelOpen: !s.sidePanelOpen })),
  setSidePanelWidth: (sidePanelWidth) => set({ sidePanelWidth: Math.max(360, Math.min(960, sidePanelWidth)) }),
  setSettingsOpen: (settingsOpen, tab) => set((s) => ({ settingsOpen, settingsTab: tab || s.settingsTab })),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setQuotedText: (quotedText) => set({ quotedText }),
  setDraftText: (draftText) => set({ draftText }),

  selectProject: async (projectId) => {
    set({ activeProjectId: projectId });
    await Promise.all([get().refreshGit(projectId), get().refreshCustomizations(projectId)]);
  },

  addProject: async (folderPath, name) => {
    const created = await api.addProject(folderPath, name);
    const projects = await api.getProjects();
    set({ projects, activeProjectId: created.id });
    await Promise.all([get().refreshGit(created.id), get().refreshCustomizations(created.id)]);
    return created;
  },

  selectConversation: async (id) => {
    if (!id) {
      set({ activeConversationId: null, mainView: 'chat', subagents: [], tasks: [], swarmState: null, ...uncover() });
      return;
    }
    const conv = await api.getConversation(id);
    const [subagents, tasks, swarmState] = await Promise.all([
      api.listSubagents(id).catch(() => []),
      api.listTasks(id).catch(() => []),
      api.getSwarmState(id).catch(() => null),
    ]);
    set((s) => ({
      activeConversationId: id,
      activeProjectId: conv.projectId || s.activeProjectId,
      mainView: 'chat',
      ...uncover(),
      conversations: s.conversations.some((c) => c.id === id)
        ? s.conversations.map((c) => (c.id === id ? conv : c))
        : [conv, ...s.conversations],
      subagents,
      tasks,
      swarmState,
    }));
    if (conv.projectId) void get().refreshGit(conv.projectId);
  },

  createNewConversation: async (opts) => {
    const { activeProjectId, settings, omlxModels } = get();
    const conv = await api.createConversation({
      projectId: opts?.projectId ?? activeProjectId,
      model: opts?.model ?? settings?.defaultModel ?? omlxModels[0]?.id ?? '',
      effort: opts?.effort ?? settings?.defaultEffort ?? 'high',
      mode: opts?.mode ?? 'agent',
      title: opts?.title,
    });
    set((s) => ({
      conversations: [conv, ...s.conversations.filter((c) => c.id !== conv.id)],
      activeConversationId: conv.id,
      mainView: 'chat',
      ...uncover(),
      subagents: [],
      tasks: [],
    }));
    return conv;
  },

  forkConversation: async (id, turnIndex) => {
    const forked = await api.forkConversation(id, turnIndex);
    set((s) => ({
      conversations: [forked, ...s.conversations],
      activeConversationId: forked.id,
      mainView: 'chat',
      ...uncover(),
    }));
  },

  deleteConversation: async (id) => {
    await api.deleteConversation(id);
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      activeConversationId: s.activeConversationId === id ? null : s.activeConversationId,
    }));
  },

  updateConversationMeta: async (id, patch) => {
    const updated = await api.updateConversation(id, patch);
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === id ? updated : c)),
    }));
  },

  updateSettings: async (patch) => {
    const updated = await api.updateSettings(patch);
    applyThemeToDocument(updated.themeId, get().customThemes, updated.strongContrast);
    set({ settings: updated });
    if (patch.omlxBaseUrl !== undefined || Object.keys(patch).some((k) => k.endsWith('ApiKey'))) {
      void get().refreshOmlx();
    }
  },

  openTab: (tab, unasked) => {
    set((s) => {
      const exists = s.tabs.find((t) => t.id === tab.id);
      const nextTabs = exists ? s.tabs.map((t) => (t.id === tab.id ? tab : t)) : [...s.tabs, tab];
      // On a phone a tab covers the chat, so one the person did not ask for only waits in the panel.
      if (unasked && isPhone()) return { tabs: nextTabs, activeTabId: tab.id };
      return { tabs: nextTabs, activeTabId: tab.id, ...uncover(), sidePanelOpen: true };
    });
  },

  closeTab: (id) => {
    const tab = get().tabs.find((t) => t.id === id);
    if (tab?.type === 'terminal' && tab.terminalId) {
      void api.deleteTerminal(tab.terminalId).catch(() => {});
    }
    set((s) => {
      const remaining = s.tabs.filter((t) => t.id !== id);
      const nextActive =
        s.activeTabId === id ? remaining[remaining.length - 1]?.id ?? null : s.activeTabId;
      return {
        tabs: remaining,
        activeTabId: nextActive,
        sidePanelOpen: remaining.length > 0 ? s.sidePanelOpen : false,
      };
    });
  },

  setActiveTab: (id) => set({ activeTabId: id, sidePanelOpen: true }),

  updateTabMeta: (id, patch) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    })),

  openNewTerminalTab: async () => {
    const term = await api.createTerminal(get().activeProjectId || undefined);
    get().openTab({
      id: `term:${term.id}`,
      type: 'terminal',
      title: term.title,
      terminalId: term.id,
    });
  },

  openBrowserUrl: (url, title, unasked) => {
    const id = `browser:${url}`;
    get().openTab({
      id,
      type: 'browser',
      title: title || url.replace(/^https?:\/\//, '').slice(0, 28),
      url,
    }, unasked);
  },

  openLiveBrowserTab: (unasked) => {
    const existing = get().tabs.find((t) => t.type === 'browser');
    if (existing) {
      get().openTab(existing, unasked);
      return;
    }
    get().openTab({
      id: `browser:${Date.now()}`,
      type: 'browser',
      title: 'Google',
      url: 'https://www.google.com',
    }, unasked);
  },

  handleServerEvent: (ev) => {
    switch (ev.type) {
      case 'conversation:updated': {
        const updated = ev.payload as Conversation;
        if (updated.parentConversationId) return; // keep subagents out of main sidebar list
        set((s) => {
          const exists = s.conversations.some((c) => c.id === updated.id);
          return {
            conversations: exists
              ? s.conversations.map((c) => (c.id === updated.id ? updated : c))
              : [updated, ...s.conversations],
          };
        });
        if (updated.id === get().activeConversationId && updated.runState === 'idle') {
          void get().refreshGit(updated.projectId || undefined);
        }
        break;
      }

      case 'turn:delta': {
        const { turnId, delta } = ev.payload as { turnId: string; delta: string };
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== ev.conversationId
              ? c
              : {
                  ...c,
                  turns: c.turns.map((t) => (t.id === turnId ? { ...t, content: t.content + delta } : t)),
                },
          ),
        }));
        break;
      }

      case 'turn:thinking': {
        const { turnId, delta } = ev.payload as { turnId: string; delta: string };
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== ev.conversationId
              ? c
              : {
                  ...c,
                  turns: c.turns.map((t) =>
                    t.id === turnId ? { ...t, thinking: (t.thinking || '') + delta } : t,
                  ),
                },
          ),
        }));
        break;
      }

      case 'tool:approval_required': {
        const toolCall = ev.payload as ToolCallRecord;
        const conversationId = ev.conversationId || '';
        set((s) => ({
          pendingApprovals: [
            ...s.pendingApprovals.filter((a) => a.toolCall.id !== toolCall.id),
            { conversationId, toolCall },
          ],
        }));
        break;
      }

      case 'tool:start':
      case 'tool:end': {
        const { turnId, toolCall } = ev.payload as { turnId: string; toolCall: ToolCallRecord };
        if (get().pendingApprovals.some((a) => a.toolCall.id === toolCall.id)) {
          set((s) => ({ pendingApprovals: s.pendingApprovals.filter((a) => a.toolCall.id !== toolCall.id) }));
        }
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== ev.conversationId
              ? c
              : {
                  ...c,
                  turns: c.turns.map((t) => {
                    if (t.id !== turnId) return t;
                    const list = t.toolCalls || [];
                    const idx = list.findIndex((x) => x.id === toolCall.id);
                    const nextList =
                      idx >= 0 ? list.map((x) => (x.id === toolCall.id ? toolCall : x)) : [...list, toolCall];
                    return { ...t, toolCalls: nextList };
                  }),
                },
          ),
        }));
        break;
      }

      case 'artifact:created': {
        const art = ev.payload as Artifact;
        if (art.conversationId === get().activeConversationId && art.userFacing !== false && !art.inlineEmbed) {
          get().openTab({
            id: `artifact:${art.id}`,
            type: 'artifact',
            title: art.title,
            artifact: art,
          }, true);
        }
        break;
      }

      case 'subagent:updated': {
        const sub = ev.payload as SubagentSummary;
        if (sub.parentConversationId === get().activeConversationId) {
          set((s) => {
            const exists = s.subagents.some((x) => x.id === sub.id);
            return {
              subagents: exists ? s.subagents.map((x) => (x.id === sub.id ? sub : x)) : [sub, ...s.subagents],
            };
          });
        }
        break;
      }

      case 'task:updated': {
        const task = ev.payload as BackgroundTask;
        if (task.conversationId === get().activeConversationId) {
          set((s) => {
            const exists = s.tasks.some((x) => x.id === task.id);
            return {
              tasks: exists ? s.tasks.map((x) => (x.id === task.id ? task : x)) : [task, ...s.tasks],
            };
          });
        }
        break;
      }

      case 'automation:updated': {
        const auto = ev.payload as AutomationConfig;
        set((s) => ({
          automations: s.automations.some((a) => a.id === auto.id)
            ? s.automations.map((a) => (a.id === auto.id ? auto : a))
            : [auto, ...s.automations],
        }));
        break;
      }

      case 'settings:updated': {
        void api.getSettings().then((settings) => set({ settings }));
        break;
      }

      case 'customizations:updated': {
        void get().refreshCustomizations();
        void get().refreshAutomations();
        break;
      }

      case 'browser:updated': {
        const b = ev.payload as AppState['browserLive'];
        set({ browserLive: b });
        break;
      }

      case 'swarm:updated': {
        if (ev.conversationId === get().activeConversationId) {
          set({ swarmState: ev.payload as AppState['swarmState'] });
        }
        break;
      }

      case 'notification': {
        const p = ev.payload as { action?: string; url?: string; title?: string; text?: string };
        if (p?.action === 'open_live_browser') {
          get().openLiveBrowserTab(true);
        } else if (p?.action === 'open_browser' && p.url && ev.conversationId === get().activeConversationId) {
          get().openBrowserUrl(p.url, p.title, true);
        } else if (p?.action === 'turn_done') {
          const st = get().settings;
          if (st?.soundEffectsEnabled) {
            try {
              const ctx = new AudioContext();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.type = 'sine';
              osc.frequency.setValueAtTime(587.33, ctx.currentTime);
              osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
              gain.gain.setValueAtTime(0.06, ctx.currentTime);
              gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              osc.stop(ctx.currentTime + 0.26);
            } catch {}
          }
          if (st?.notificationsEnabled && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification(`Thyratron · ${p.title || 'Completado'}`, { body: p.text || 'El agente ha terminado.' });
            } catch {}
          }
          if (st?.voiceReplyEnabled && p.text && 'speechSynthesis' in window) {
            try {
              window.speechSynthesis.cancel();
              const u = new SpeechSynthesisUtterance(p.text.replace(/[#`*]/g, ''));
              u.lang = 'es-ES';
              window.speechSynthesis.speak(u);
            } catch {}
          }
        }
        break;
      }
    }
  },
}));
