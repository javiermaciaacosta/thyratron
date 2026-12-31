import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type {
  AppSettings,
  AutomationConfig,
  BackgroundTask,
  Conversation,
  CustomThemePlugin,
  Project,
  SubagentSummary,
} from './types.ts';
import { DATA_ROOT, SETTINGS_FILE } from './paths.ts';

const PROJECTS_FILE = path.join(DATA_ROOT, 'projects.json');
const AUTOMATIONS_FILE = path.join(DATA_ROOT, 'automations.json');
const THEMES_DIR = path.join(DATA_ROOT, 'themes');
const CONVERSATIONS_DIR = path.join(DATA_ROOT, 'conversations');
const ARTIFACTS_ROOT = path.join(DATA_ROOT, 'artifacts');

export const DEFAULT_SETTINGS: AppSettings = {
  omlxBaseUrl: 'http://127.0.0.1:8000/v1',
  omlxApiKey: 'omlx-local',
  anthropicApiKey: '',
  geminiApiKey: '',
  openaiApiKey: '',
  searchApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  autoCompactThreshold: 0, // automatic: depends on each model
  defaultModel: '',
  defaultEffort: 'high',
  orchestratorPlannerModel: '',
  orchestratorExecutorModel: '',
  executionPolicy: 'ask',
  sandboxMode: true,
  nonWorkspaceAccess: 'ask',
  internetAccess: 'allow',
  commandAllowlist: ['ls', 'cat', 'pwd', 'git status', 'git diff', 'git log', 'npm test', 'npm run build'],
  commandDenylist: ['rm -rf /', 'sudo rm -rf', 'mkfs', 'dd if='],
  browserAllowlist: [],
  themeId: 'default-dark',
  themeMode: 'dark',
  strongContrast: false,
  conversationWidth: 'standard',
  interfaceLayout: 'developer',
  notificationsEnabled: true,
  soundEffectsEnabled: false,
  voiceReplyEnabled: false,
  autoUpdateEnabled: true,
  remoteAccessEnabled: false,
  overviewSections: {
    subagents: true,
    backgroundTasks: true,
    goals: true,
    documents: true,
    artifacts: true,
    links: true,
    modifiedFiles: true,
    uploads: false,
  },
};

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function atomicWriteJson(filePath: string, data: unknown) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export class LocalStore {
  public readonly dataRoot = DATA_ROOT;
  public readonly artifactsRoot = ARTIFACTS_ROOT;
  public readonly themesDir = THEMES_DIR;

  private projects: Project[] = [];
  private settings: AppSettings = { ...DEFAULT_SETTINGS };
  private conversations = new Map<string, Conversation>();
  private automations: AutomationConfig[] = [];
  private subagents = new Map<string, SubagentSummary>();
  private backgroundTasks = new Map<string, BackgroundTask>();

  constructor() {
    ensureDir(DATA_ROOT);
    // API keys, chats and the agent's browser profile live here: owner-only.
    try {
      fs.chmodSync(DATA_ROOT, 0o700);
      if (fs.existsSync(SETTINGS_FILE)) fs.chmodSync(SETTINGS_FILE, 0o600);
    } catch {}
    ensureDir(CONVERSATIONS_DIR);
    ensureDir(ARTIFACTS_ROOT);
    ensureDir(THEMES_DIR);
    this.load();
  }

  private load() {
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...readJsonSafe<Partial<AppSettings>>(SETTINGS_FILE, {}),
      overviewSections: {
        ...DEFAULT_SETTINGS.overviewSections,
        ...(readJsonSafe<Partial<AppSettings>>(SETTINGS_FILE, {}).overviewSections || {}),
      },
    };
    this.projects = readJsonSafe<Project[]>(PROJECTS_FILE, []);
    this.automations = readJsonSafe<AutomationConfig[]>(AUTOMATIONS_FILE, []);

    if (this.projects.length === 0) {
      // The packaged app starts in the home folder; never make all of it the agent's workspace.
      const home = os.homedir();
      const cwd = process.cwd() === home ? path.join(DATA_ROOT, 'workspace') : process.cwd();
      ensureDir(cwd);
      this.projects.push({
        id: crypto.randomUUID(),
        name: path.basename(cwd),
        path: cwd,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      this.saveProjects();
    }

    if (fs.existsSync(CONVERSATIONS_DIR)) {
      for (const file of fs.readdirSync(CONVERSATIONS_DIR)) {
        if (!file.endsWith('.json')) continue;
        const conv = readJsonSafe<Conversation | null>(path.join(CONVERSATIONS_DIR, file), null);
        if (conv && conv.id) {
          // Reset any stale running states after server restart
          if (conv.runState === 'running' || conv.runState === 'waiting_approval' || conv.runState === 'cancelling') {
            conv.runState = 'idle';
          }
          this.conversations.set(conv.id, conv);
        }
      }
    }
  }

  public getSettings(): AppSettings {
    return this.settings;
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.settings = {
      ...this.settings,
      ...patch,
      overviewSections: {
        ...this.settings.overviewSections,
        ...(patch.overviewSections || {}),
      },
    };
    atomicWriteJson(SETTINGS_FILE, this.settings);
    return this.settings;
  }

  public getProjects(): Project[] {
    return this.projects;
  }

  public getProject(id: string | null | undefined): Project | undefined {
    if (!id) return undefined;
    return this.projects.find((p) => p.id === id);
  }

  public addProject(projectPath: string, name?: string): Project {
    const resolved = path.resolve(projectPath);
    const existing = this.projects.find((p) => path.resolve(p.path) === resolved);
    if (existing) {
      existing.updatedAt = new Date().toISOString();
      this.saveProjects();
      return existing;
    }
    const project: Project = {
      id: crypto.randomUUID(),
      name: name || path.basename(resolved),
      path: resolved,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.projects.unshift(project);
    this.saveProjects();
    return project;
  }

  public updateProject(id: string, patch: Partial<Project>): Project | undefined {
    const idx = this.projects.findIndex((p) => p.id === id);
    if (idx === -1) return undefined;
    this.projects[idx] = {
      ...this.projects[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.saveProjects();
    return this.projects[idx];
  }

  public deleteProject(id: string): boolean {
    const before = this.projects.length;
    this.projects = this.projects.filter((p) => p.id !== id);
    if (this.projects.length !== before) {
      this.saveProjects();
      return true;
    }
    return false;
  }

  private saveProjects() {
    atomicWriteJson(PROJECTS_FILE, this.projects);
  }

  public listConversations(opts?: {
    projectId?: string;
    includeArchived?: boolean;
    includeSubagents?: boolean;
  }): Conversation[] {
    const list = Array.from(this.conversations.values()).filter((c) => {
      if (!opts?.includeArchived && c.archived) return false;
      if (!opts?.includeSubagents && c.parentConversationId) return false;
      if (opts?.projectId && c.projectId !== opts.projectId) return false;
      return true;
    });
    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }

  public getConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
  }

  public createConversation(params: {
    projectId?: string | null;
    title?: string;
    model?: string;
    effort?: AppSettings['defaultEffort'];
    mode?: Conversation['mode'];
    parentConversationId?: string | null;
    subagentRole?: string;
    subagentType?: string;
    tags?: string[];
  }): Conversation {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const conv: Conversation = {
      id,
      projectId: params.projectId ?? this.projects[0]?.id ?? null,
      parentConversationId: params.parentConversationId ?? null,
      subagentRole: params.subagentRole,
      subagentType: params.subagentType,
      title: params.title || 'Nueva conversación',
      summary: '',
      model: params.model || this.settings.defaultModel || '',
      effort: params.effort || this.settings.defaultEffort || 'high',
      mode: params.mode || 'agent',
      pinned: false,
      starred: false,
      archived: false,
      tags: params.tags || [],
      runState: 'idle',
      focus: '',
      steps: [],
      turns: [],
      artifacts: [],
      links: [],
      modifiedFiles: [],
      uploads: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(id, conv);
    this.saveConversation(conv);
    return conv;
  }

  public saveConversation(conv: Conversation) {
    conv.updatedAt = new Date().toISOString();
    this.conversations.set(conv.id, conv);
    atomicWriteJson(path.join(CONVERSATIONS_DIR, `${conv.id}.json`), conv);
  }

  public updateConversation(id: string, patch: Partial<Conversation>): Conversation | undefined {
    const conv = this.conversations.get(id);
    if (!conv) return undefined;
    Object.assign(conv, patch, { updatedAt: new Date().toISOString() });
    this.saveConversation(conv);
    return conv;
  }

  public forkConversation(sourceId: string, upToTurnIndex?: number): Conversation | undefined {
    const src = this.conversations.get(sourceId);
    if (!src) return undefined;
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const turns =
      typeof upToTurnIndex === 'number'
        ? structuredClone(src.turns.slice(0, upToTurnIndex + 1))
        : structuredClone(src.turns);
    const forked: Conversation = {
      ...structuredClone(src),
      id,
      title: `${src.title} (Fork)`,
      parentConversationId: null,
      runState: 'idle',
      focus: '',
      turns,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(id, forked);
    this.saveConversation(forked);
    return forked;
  }

  public deleteConversation(id: string): boolean {
    const existed = this.conversations.delete(id);
    const filePath = path.join(CONVERSATIONS_DIR, `${id}.json`);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return existed;
  }

  public getArtifactDir(conversationId: string): string {
    const dir = path.join(ARTIFACTS_ROOT, conversationId);
    ensureDir(dir);
    return dir;
  }

  public listSubagents(parentConversationId?: string): SubagentSummary[] {
    const all = Array.from(this.subagents.values());
    if (!parentConversationId) return all;
    return all.filter((s) => s.parentConversationId === parentConversationId);
  }

  public upsertSubagent(summary: SubagentSummary) {
    this.subagents.set(summary.id, summary);
  }

  public listTasks(conversationId?: string): BackgroundTask[] {
    const all = Array.from(this.backgroundTasks.values());
    if (!conversationId) return all;
    return all.filter((t) => t.conversationId === conversationId);
  }

  public getTask(taskId: string): BackgroundTask | undefined {
    return this.backgroundTasks.get(taskId);
  }

  public upsertTask(task: BackgroundTask) {
    this.backgroundTasks.set(task.id, task);
  }

  public listAutomations(): AutomationConfig[] {
    return this.automations;
  }

  public upsertAutomation(auto: AutomationConfig): AutomationConfig {
    const idx = this.automations.findIndex((a) => a.id === auto.id);
    if (idx === -1) this.automations.unshift(auto);
    else this.automations[idx] = auto;
    atomicWriteJson(AUTOMATIONS_FILE, this.automations);
    return auto;
  }

  public deleteAutomation(id: string): boolean {
    const before = this.automations.length;
    this.automations = this.automations.filter((a) => a.id !== id);
    if (this.automations.length !== before) {
      atomicWriteJson(AUTOMATIONS_FILE, this.automations);
      return true;
    }
    return false;
  }

  public listCustomThemes(): CustomThemePlugin[] {
    const out: CustomThemePlugin[] = [];
    if (!fs.existsSync(THEMES_DIR)) return out;
    for (const file of fs.readdirSync(THEMES_DIR)) {
      if (!file.endsWith('.json')) continue;
      const t = readJsonSafe<CustomThemePlugin | null>(path.join(THEMES_DIR, file), null);
      if (t && t.id) out.push(t);
    }
    return out;
  }

  public saveCustomTheme(theme: CustomThemePlugin) {
    atomicWriteJson(path.join(THEMES_DIR, `${theme.id}.json`), theme);
  }
}

export const store = new LocalStore();
