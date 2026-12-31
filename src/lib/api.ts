import type {
  AppSettings,
  Attachment,
  AutomationConfig,
  BackgroundTask,
  Conversation,
  CustomThemePlugin,
  HookDefinition,
  McpServerConfig,
  MentionRef,
  OmlxModelInfo,
  Project,
  RuleDefinition,
  ServerEvent,
  SkillDefinition,
  SubagentSummary,
  ToolCallRecord,
} from '../../server/types';
import type { FileTreeNode, GitSummary } from '../../server/gitService';
import { isPhone } from './phone';

export interface PendingApprovalInfo {
  conversationId: string;
  toolCall: ToolCallRecord;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(err || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getOmlxStatus: () =>
    apiJson<{
      online: boolean;
      models: OmlxModelInfo[];
      error?: string;
      baseUrl: string;
      defaultModel: string;
      providers?: {
        omlx: { online: boolean; count: number; error?: string };
        anthropic: { configured: boolean; count: number; error?: string };
        gemini: { configured: boolean; count: number; error?: string };
        openai: { configured: boolean; count: number; error?: string };
      };
    }>('/api/omlx/status'),
  getSwarmState: (conversationId: string) =>
    apiJson<{
      title: string;
      board: { from: string; text: string; at: string }[];
      workers: { name: string; status: string; model: string; worktreePath?: string }[];
    } | null>(`/api/swarm/${encodeURIComponent(conversationId)}`),
  getUpdateStatus: () =>
    apiJson<{
      runningVersion: string;
      runningBuildId: string;
      available: boolean;
      latestVersion: string;
      latestBuildId: string;
      builtAt: string | null;
      notes: string | null;
      installer?: { version: string; url: string } | null;
    }>('/api/update/status'),
  getNetworkInfo: () =>
    apiJson<{
      port: number;
      localUrl: string;
      lanIp: string | null;
      remoteUrl: string | null;
      remoteAccessEnabled: boolean;
      macSandboxAvailable: boolean;
    }>('/api/network/info'),
  browseDirs: (dir?: string) =>
    apiJson<{ current: string; parent: string | null; directories: { name: string; path: string }[] }>(
      `/api/files/browse-dirs${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`,
    ),

  getSettings: () => apiJson<AppSettings>('/api/settings'),
  updateSettings: (patch: Partial<AppSettings>) =>
    apiJson<AppSettings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),

  getProjects: () => apiJson<Project[]>('/api/projects'),
  addProject: (path: string, name?: string) =>
    apiJson<Project>('/api/projects', { method: 'POST', body: JSON.stringify({ path, name }) }),
  updateProject: (id: string, patch: Partial<Project>) =>
    apiJson<Project>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteProject: (id: string) => apiJson<{ deleted: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),

  getFileTree: (projectId: string) =>
    apiJson<FileTreeNode[]>(`/api/files/tree?projectId=${encodeURIComponent(projectId)}`),
  getFlatFiles: (projectId: string) =>
    apiJson<{ path: string; relativePath: string; isDirectory: boolean }[]>(
      `/api/files/flat?projectId=${encodeURIComponent(projectId)}`,
    ),
  readFileContent: (filePath: string) =>
    apiJson<{ path: string; name: string; content: string; size: number }>(
      `/api/files/content?path=${encodeURIComponent(filePath)}`,
    ),
  writeFileContent: (path: string, content: string) =>
    apiJson<{ ok: boolean }>('/api/files/content', { method: 'POST', body: JSON.stringify({ path, content }) }),

  getGitSummary: (projectId: string) =>
    apiJson<GitSummary>(`/api/git/summary?projectId=${encodeURIComponent(projectId)}`),
  getGitDiff: (projectId: string, file: string) =>
    apiJson<{ diff: string; original: string; modified: string }>(
      `/api/git/diff?projectId=${encodeURIComponent(projectId)}&file=${encodeURIComponent(file)}`,
    ),
  stageGitFile: (projectId: string, file: string, unstage = false) =>
    apiJson<GitSummary>('/api/git/stage', { method: 'POST', body: JSON.stringify({ projectId, file, unstage }) }),
  commitGit: (projectId: string, message: string) =>
    apiJson<{ ok: boolean; output: string; summary: GitSummary }>('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ projectId, message }),
    }),

  getBrowserState: () =>
    apiJson<{
      running: boolean;
      headed: boolean;
      url: string;
      screenshotTs: number;
      tabsCount: number;
      consoleLogs: { type: string; text: string; at: string }[];
      networkLogs: { method: string; url: string; status: number; at: string }[];
    }>('/api/browser/state'),
  browserAction: (payload: Record<string, unknown>) =>
    apiJson<Record<string, unknown>>('/api/browser/action', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listConversations: (projectId?: string, includeArchived = false) =>
    apiJson<Conversation[]>(
      `/api/conversations?${new URLSearchParams({
        ...(projectId ? { projectId } : {}),
        includeArchived: String(includeArchived),
      })}`,
    ),
  createConversation: (params: Partial<Conversation>) =>
    apiJson<Conversation>('/api/conversations', { method: 'POST', body: JSON.stringify(params) }),
  getConversation: (id: string) => apiJson<Conversation>(`/api/conversations/${id}`),
  updateConversation: (id: string, patch: Partial<Conversation>) =>
    apiJson<Conversation>(`/api/conversations/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteConversation: (id: string) => apiJson<{ deleted: boolean }>(`/api/conversations/${id}`, { method: 'DELETE' }),
  forkConversation: (id: string, turnIndex?: number) =>
    apiJson<Conversation>(`/api/conversations/${id}/fork`, {
      method: 'POST',
      body: JSON.stringify({ turnIndex }),
    }),
  sendMessage: (
    id: string,
    payload: {
      content: string;
      mentions?: MentionRef[];
      attachments?: Attachment[];
      quotedText?: string;
      modelOverride?: string;
      modeOverride?: Conversation['mode'];
      effortOverride?: Conversation['effort'];
    },
  ) => apiJson<{ accepted: boolean }>(`/api/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify(payload) }),
  cancelConversation: (id: string) => apiJson<{ ok: boolean }>(`/api/conversations/${id}/cancel`, { method: 'POST' }),

  listApprovals: () => apiJson<PendingApprovalInfo[]>('/api/approvals'),
  resolveApproval: (toolCallId: string, decision: 'allow' | 'always' | 'deny') =>
    apiJson<{ ok: boolean }>(`/api/approvals/${toolCallId}`, { method: 'POST', body: JSON.stringify({ decision }) }),
  resolveQuestion: (questionId: string, answers: Record<string, string | string[]>) =>
    apiJson<{ ok: boolean }>(`/api/questions/${questionId}`, { method: 'POST', body: JSON.stringify({ answers }) }),

  listSubagents: (parentId?: string) =>
    apiJson<SubagentSummary[]>(`/api/subagents${parentId ? `?parentId=${encodeURIComponent(parentId)}` : ''}`),
  listTasks: (conversationId?: string) =>
    apiJson<BackgroundTask[]>(`/api/tasks${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`),
  killTask: (id: string) => apiJson<{ killed: boolean }>(`/api/tasks/${id}/kill`, { method: 'POST' }),

  createTerminal: (projectId?: string) =>
    apiJson<{ id: string; cwd: string; title: string }>('/api/terminals', {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    }),
  deleteTerminal: (id: string) => apiJson<{ ok: boolean }>(`/api/terminals/${id}`, { method: 'DELETE' }),

  getCustomizations: (projectId?: string) =>
    apiJson<{
      skills: SkillDefinition[];
      rules: RuleDefinition[];
      hooks: HookDefinition[];
      mcpServers: McpServerConfig[];
      customThemes: CustomThemePlugin[];
    }>(`/api/customizations${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  createSkill: (name: string, description: string, body: string) =>
    apiJson<SkillDefinition>('/api/customizations/skills', {
      method: 'POST',
      body: JSON.stringify({ name, description, body }),
    }),
  createRule: (filename: string, content: string, projectId?: string) =>
    apiJson<RuleDefinition>('/api/customizations/rules', {
      method: 'POST',
      body: JSON.stringify({ filename, content, projectId }),
    }),
  saveCustomTheme: (theme: CustomThemePlugin) =>
    apiJson<CustomThemePlugin>('/api/customizations/themes', { method: 'POST', body: JSON.stringify(theme) }),

  upsertMcpServer: (payload: {
    name: string;
    transport: 'stdio' | 'http';
    command?: string;
    args?: string[];
    url?: string;
    enabled?: boolean;
  }) => apiJson<McpServerConfig>('/api/mcp/servers', { method: 'POST', body: JSON.stringify(payload) }),
  reconnectMcpServer: (name: string) =>
    apiJson<McpServerConfig>(`/api/mcp/servers/${encodeURIComponent(name)}/reconnect`, { method: 'POST' }),
  deleteMcpServer: (name: string) =>
    apiJson<{ deleted: boolean }>(`/api/mcp/servers/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  callMcpTool: (serverName: string, toolName: string, args: Record<string, unknown>) =>
    apiJson<unknown>(`/api/mcp/servers/${encodeURIComponent(serverName)}/call`, {
      method: 'POST',
      body: JSON.stringify({ toolName, arguments: args }),
    }),
  readMcpResource: (serverName: string, uri: string) =>
    apiJson<{ contents?: Array<{ text?: string; mimeType?: string }> }>(
      `/api/mcp/servers/${encodeURIComponent(serverName)}/resource?uri=${encodeURIComponent(uri)}`,
    ),

  listAutomations: () => apiJson<AutomationConfig[]>('/api/automations'),
  saveAutomation: (auto: Partial<AutomationConfig>) =>
    apiJson<AutomationConfig>('/api/automations', { method: 'POST', body: JSON.stringify(auto) }),
  runAutomationNow: (id: string) =>
    apiJson<{ started: boolean }>(`/api/automations/${encodeURIComponent(id)}/run`, { method: 'POST' }),
  deleteAutomation: (id: string) =>
    apiJson<{ deleted: boolean }>(`/api/automations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export function openInstaller(url: string) {
  if (window.thyratronDesktop) void window.thyratronDesktop.openExternal(url);
  else window.open(url, '_blank', 'noopener');
}

export function connectEventSocket(onEvent: (ev: ServerEvent) => void, onReconnect: () => void): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let connectedBefore = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    if (timer) clearTimeout(timer);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${proto}//${window.location.host}/ws/events`);
    ws = socket;
    ws.onopen = () => {
      if (connectedBefore) onReconnect();
      connectedBefore = true;
    };
    ws.onmessage = (e) => {
      try {
        onEvent(JSON.parse(e.data) as ServerEvent);
      } catch {}
    };
    ws.onclose = () => {
      if (!closed && ws === socket) {
        timer = setTimeout(connect, 1800);
      }
    };
  };

  // A phone cuts the connection when it locks, often without saying so: start afresh on return.
  let hiddenAt = 0;
  const onVisibility = () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (isPhone() && Date.now() - hiddenAt > 3000) {
      const old = ws;
      connect();
      old?.close();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  connect();
  return () => {
    closed = true;
    document.removeEventListener('visibilitychange', onVisibility);
    if (timer) clearTimeout(timer);
    ws?.close();
  };
}
