export type RunState = 'idle' | 'running' | 'waiting_approval' | 'cancelling';
export type StepStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';
export type ExecutionPolicy = 'full' | 'auto' | 'ask' | 'strict';
export type AgentMode = 'agent' | 'plan' | 'orchestrator';
export type ThinkingEffort = 'low' | 'medium' | 'high' | 'extra';
export type InterfaceLayout = 'developer' | 'knowledge';

export interface ProjectOverrides {
  executionPolicy?: ExecutionPolicy;
  sandboxMode?: boolean;
  nonWorkspaceAccess?: 'allow' | 'ask' | 'deny';
  internetAccess?: 'allow' | 'ask' | 'deny';
}

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  updatedAt: string;
  overrides?: ProjectOverrides;
}

export interface ChecklistStep {
  title: string;
  status: StepStatus;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  path?: string;
  dataUrl?: string;
  textContent?: string;
}

export interface MentionRef {
  type: 'file' | 'folder' | 'rule' | 'conversation' | 'mcp' | 'skill';
  label: string;
  value: string;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'pending_approval' | 'running' | 'done' | 'error' | 'denied';
  summary?: string;
  output?: string;
  error?: string;
  startedAt: string;
  endedAt?: string;
  approvalReason?: string;
}

export interface AskQuestionItem {
  question: string;
  options: string[];
  isMultiSelect?: boolean;
}

export interface PendingQuestion {
  id: string;
  toolCallId: string;
  questions: AskQuestionItem[];
  answered?: boolean;
  answers?: Record<string, string | string[]>;
}

export interface Artifact {
  id: string;
  conversationId: string;
  title: string;
  filename: string;
  path: string;
  kind: 'markdown' | 'plan' | 'walkthrough' | 'html' | 'diff' | 'image' | 'pdf';
  summary?: string;
  requestFeedback?: boolean;
  userFacing?: boolean;
  inlineEmbed?: boolean;
  content?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ConversationTurn {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string;
  model?: string;
  mentions?: MentionRef[];
  attachments?: Attachment[];
  quotedText?: string;
  toolCalls?: ToolCallRecord[];
  pendingQuestion?: PendingQuestion;
  usage?: TokenUsage;
  /** Written by the app for the user; never sent to the model. */
  kind?: 'error' | 'notice';
  createdAt: string;
}

export interface SubagentSummary {
  id: string;
  conversationId: string;
  parentConversationId: string;
  role: string;
  typeName: string;
  model: string;
  status: RunState | 'done' | 'error';
  prompt: string;
  result?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BackgroundTask {
  id: string;
  conversationId: string;
  command: string;
  cwd: string;
  status: 'running' | 'done' | 'error' | 'killed';
  isDaemon: boolean;
  exitCode?: number | null;
  logs: string;
  startedAt: string;
  endedAt?: string;
}

export interface Conversation {
  id: string;
  projectId: string | null;
  parentConversationId?: string | null;
  subagentRole?: string;
  subagentType?: string;
  title: string;
  summary: string;
  model: string;
  effort: ThinkingEffort;
  mode: AgentMode;
  pinned: boolean;
  starred: boolean;
  archived: boolean;
  tags: string[];
  runState: RunState;
  focus: string;
  steps: ChecklistStep[];
  turns: ConversationTurn[];
  /** Summary sent to the model in place of the turns up to `upToTurnId`. The turns stay visible. */
  compaction?: { upToTurnId: string; summary: string; createdAt: string };
  artifacts: Artifact[];
  links: { title: string; url: string }[];
  modifiedFiles: string[];
  uploads: Attachment[];
  usage: TokenUsage;
  createdAt: string;
  updatedAt: string;
}

export interface SkillDefinition {
  id: string;
  name: string;
  description: string;
  path: string;
  scope: 'workspace' | 'global' | 'plugin' | 'builtin';
  pluginName?: string;
  content?: string;
}

export interface RuleDefinition {
  id: string;
  name: string;
  path: string;
  scope: 'workspace' | 'global' | 'plugin';
  alwaysOn: boolean;
  content: string;
}

export interface HookDefinition {
  name: string;
  enabled: boolean;
  sourcePath: string;
  events: string[];
  raw: Record<string, unknown>;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  enabled: boolean;
  status: 'connected' | 'disconnected' | 'error';
  error?: string;
  tools: {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    uiResourceUri?: string;
    entrypoints?: { type: 'aux_pane' | 'global'; title?: string }[];
  }[];
  resources: { uri: string; name?: string; mimeType?: string }[];
}

export interface AutomationConfig {
  id: string;
  displayName: string;
  description: string;
  cron: string;
  timezone: string;
  prompt: string;
  projectId: string | null;
  model?: string;
  reuseConversation: boolean;
  enabled: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  lastStatus?: 'ok' | 'error' | 'running';
  lastError?: string;
  runs: {
    id: string;
    startedAt: string;
    endedAt?: string;
    status: 'running' | 'ok' | 'error';
    conversationId?: string;
    summary?: string;
    error?: string;
  }[];
}

export interface CustomThemePlugin {
  id: string;
  label: string;
  mode: 'dark' | 'light';
  seeds: Record<string, string>;
  syntax?: Record<string, string>;
  wallpapers?: {
    home?: { src: string; opacity?: number; rendering?: 'auto' | 'pixelated' };
    chat?: { src: string; opacity?: number; rendering?: 'auto' | 'pixelated' };
  };
}

export interface AppSettings {
  omlxBaseUrl: string;
  omlxApiKey: string;
  anthropicApiKey?: string;
  geminiApiKey?: string;
  openaiApiKey?: string;
  /** Optional Tavily key for reliable web search. */
  searchApiKey?: string;
  openaiBaseUrl?: string;
  autoCompactThreshold?: number;
  defaultModel: string;
  defaultEffort: ThinkingEffort;
  orchestratorPlannerModel: string;
  orchestratorExecutorModel: string;
  executionPolicy: ExecutionPolicy;
  sandboxMode: boolean;
  nonWorkspaceAccess: 'allow' | 'ask' | 'deny';
  internetAccess: 'allow' | 'ask' | 'deny';
  commandAllowlist: string[];
  commandDenylist: string[];
  browserAllowlist: string[];
  themeId: string;
  themeMode: 'dark' | 'light';
  strongContrast: boolean;
  conversationWidth: 'standard' | 'wide' | 'full';
  interfaceLayout: InterfaceLayout;
  notificationsEnabled: boolean;
  soundEffectsEnabled: boolean;
  voiceReplyEnabled?: boolean;
  autoUpdateEnabled?: boolean;
  remoteAccessEnabled?: boolean;
  overviewSections: {
    subagents: boolean;
    backgroundTasks: boolean;
    goals: boolean;
    documents: boolean;
    artifacts: boolean;
    links: boolean;
    modifiedFiles: boolean;
    uploads: boolean;
  };
}

export interface OmlxModelInfo {
  id: string;
  label?: string;
  provider?: 'omlx' | 'anthropic' | 'gemini' | 'openai';
  object?: string;
  owned_by?: string;
  context_length?: number;
}

export interface ServerEvent {
  type:
    | 'conversation:updated'
    | 'turn:delta'
    | 'turn:thinking'
    | 'tool:start'
    | 'tool:approval_required'
    | 'tool:end'
    | 'question:asked'
    | 'artifact:created'
    | 'subagent:updated'
    | 'task:updated'
    | 'automation:updated'
    | 'browser:updated'
    | 'swarm:updated'
    | 'settings:updated'
    | 'customizations:updated'
    | 'notification';
  conversationId?: string;
  payload: unknown;
}
