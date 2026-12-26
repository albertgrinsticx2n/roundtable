export type AgentKind = 'api' | 'cli' | 'demo';

export type AgentProvider =
  | 'openai-compatible'
  | 'anthropic'
  | 'gemini'
  | 'claude-cli'
  | 'codex-cli'
  | 'gemini-cli'
  | 'custom-cli'
  | 'demo';

export type WorkspaceAccessMode = 'none' | 'read-only' | 'read-write';
export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';
export type ClaudePermissionMode = 'plan' | 'acceptEdits' | 'dontAsk' | 'bypassPermissions';

export interface ApiAgentConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  workspaceAccess: WorkspaceAccessMode;
  extraHeaders?: Record<string, string>;
}

export interface CliAgentConfig {
  command: string;
  model?: string;
  sandboxMode?: CodexSandboxMode;
  permissionMode?: ClaudePermissionMode;
  /** For claude-cli: bypass ~/.claude/settings.json third-party proxy and use official Anthropic */
  officialDirect?: boolean;
  customArgs?: string;
  inputMode?: 'stdin' | 'arg';
  timeoutSec?: number;
}

export interface ClaudeAuthStatus {
  installed: boolean;
  officialLoggedIn: boolean;
  authMethod?: string;
  email?: string;
  subscriptionType?: string;
  userSettingsProxyUrl?: string;
}

export interface CodexAuthStatus {
  installed: boolean;
  loggedIn: boolean;
  configuredModel?: string;
  reasoningEffort?: string;
}

export interface AgentProfile {
  id: string;
  handle: string;
  name: string;
  role: string;
  avatar: string;
  kind: AgentKind;
  provider: AgentProvider;
  systemPrompt: string;
  apiConfig?: ApiAgentConfig;
  cliConfig?: CliAgentConfig;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MessageActivity {
  id: string;
  type: 'thinking' | 'tool' | 'command' | 'file' | 'status';
  title: string;
  detail?: string;
  status: 'running' | 'done' | 'error';
  timestamp: number;
}

export interface AgentSnapshot {
  handle: string;
  name: string;
  role: string;
  avatar: string;
  provider: AgentProvider;
  modelLabel?: string;
}

export type MessageStatus = 'pending' | 'streaming' | 'completed' | 'aborted' | 'error';

export interface MessageUsage {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  ttftMs?: number;
  tokensPerSec?: number;
  costUsd?: number;
  estimated?: boolean;
}

export interface RoundtableMessage {
  id: string;
  tableId: string;
  senderType: 'user' | 'agent' | 'system';
  agentId?: string;
  agentSnapshot?: AgentSnapshot;
  content: string;
  thinking?: string;
  activities: MessageActivity[];
  mentionedAgentIds?: string[];
  attachedFiles?: string[];
  handoffFromMessageId?: string;
  handoffNote?: string;
  swarmRunId?: string;
  swarmRound?: number;
  status: MessageStatus;
  error?: string;
  usage?: MessageUsage;
  createdAt: number;
  completedAt?: number;
}

export type SwarmMemberState = 'waiting' | 'working' | 'done' | 'error';

export interface SwarmRunState {
  id: string;
  tableId: string;
  status: 'running' | 'paused' | 'settled' | 'aborted';
  round: number;
  maxRounds: number;
  goal: string;
  memberStates: Record<string, SwarmMemberState>;
  pendingQueue: Array<{ agentId: string; fromLabel: string; note: string; fromMessageId?: string }>;
  startedAt: number;
}

export interface UsageRecord {
  id: string;
  tableId: string;
  messageId: string;
  agentId: string;
  agentHandle: string;
  agentName: string;
  provider: AgentProvider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  durationMs: number;
  ttftMs?: number;
  tokensPerSec?: number;
  costUsd?: number;
  estimated?: boolean;
  timestamp: number;
}

export interface RoundtableSession {
  id: string;
  title: string;
  workspacePath: string | null;
  seatedAgentIds: string[];
  selectedAgentIds: string[];
  autoCollabRounds: number;
  contextTurns: number;
  swarmEnabled: boolean;
  swarmMaxRounds: number;
  createdAt: number;
  updatedAt: number;
}

export interface DetectedCliInfo {
  provider: 'claude-cli' | 'codex-cli' | 'gemini-cli' | 'ollama';
  command: string;
  installed: boolean;
  path?: string;
  version?: string;
}

export interface WorkspaceEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  size?: number;
  children?: WorkspaceEntry[];
}

export interface GitFileChange {
  status: string;
  path: string;
}

export interface WorkspaceSummary {
  rootPath: string;
  isGitRepo: boolean;
  gitBranch?: string;
  gitChanges: GitFileChange[];
  tree: WorkspaceEntry[];
}

export interface AppDataSnapshot {
  agents: AgentProfile[];
  tables: RoundtableSession[];
  messagesByTable: Record<string, RoundtableMessage[]>;
  usageRecords: UsageRecord[];
  activeSwarmByTable: Record<string, SwarmRunState | null>;
  runningAgentIdsByTable: Record<string, string[]>;
}

export interface SendMessagePayload {
  tableId: string;
  content: string;
  targetAgentIds?: string[];
  attachedFiles?: string[];
  swarmMode?: boolean;
  autoCollabRounds?: number;
}

export interface HandoffPayload {
  tableId: string;
  fromMessageId: string;
  toAgentId: string;
  handoffNote: string;
  attachedFiles?: string[];
}

export type OrchestratorEvent =
  | { type: 'message-created'; tableId: string; message: RoundtableMessage }
  | { type: 'message-delta'; tableId: string; messageId: string; delta: string }
  | { type: 'thinking-delta'; tableId: string; messageId: string; delta: string }
  | { type: 'activity-upsert'; tableId: string; messageId: string; activity: MessageActivity }
  | { type: 'message-telemetry'; tableId: string; messageId: string; usage: MessageUsage }
  | { type: 'message-completed'; tableId: string; message: RoundtableMessage; usageRecord?: UsageRecord }
  | { type: 'swarm-updated'; tableId: string; swarm: SwarmRunState | null; runningAgentIds: string[] };

export interface AgentConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface FetchModelsResult {
  ok: boolean;
  models: string[];
  error?: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  hasUpdate: boolean;
  latestVersion?: string;
  latestExePath?: string;
  message: string;
}
