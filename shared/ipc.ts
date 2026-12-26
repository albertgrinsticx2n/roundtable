import type {
  AgentConnectionTestResult,
  AgentProfile,
  AppDataSnapshot,
  AppUpdateInfo,
  ClaudeAuthStatus,
  CodexAuthStatus,
  DetectedCliInfo,
  FetchModelsResult,
  HandoffPayload,
  OrchestratorEvent,
  RoundtableMessage,
  RoundtableSession,
  SendMessagePayload,
  WorkspaceSummary,
} from './types';

export interface RoundTableApi {
  getSnapshot: () => Promise<AppDataSnapshot>;
  detectClis: () => Promise<DetectedCliInfo[]>;
  getClaudeAuthStatus: () => Promise<ClaudeAuthStatus>;
  getCodexAuthStatus: () => Promise<CodexAuthStatus>;
  loginClaudeOfficial: () => Promise<{ ok: boolean; message: string; status: ClaudeAuthStatus }>;
  checkForUpdate: () => Promise<AppUpdateInfo>;
  applyUpdateAndRestart: (exePath?: string) => Promise<{ ok: boolean; message: string }>;

  upsertAgent: (
    agent: Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => Promise<AgentProfile>;
  setAgentModel: (agentId: string, model: string) => Promise<AgentProfile>;
  fetchAgentModels: (agent: AgentProfile) => Promise<FetchModelsResult>;
  deleteAgent: (agentId: string) => Promise<void>;
  testAgent: (agent: AgentProfile) => Promise<AgentConnectionTestResult>;

  createTable: (input: {
    title: string;
    workspacePath?: string | null;
    seatedAgentIds?: string[];
  }) => Promise<RoundtableSession>;
  updateTable: (
    tableId: string,
    patch: Partial<
      Pick<
        RoundtableSession,
        | 'title'
        | 'workspacePath'
        | 'seatedAgentIds'
        | 'selectedAgentIds'
        | 'autoCollabRounds'
        | 'contextTurns'
        | 'swarmEnabled'
        | 'swarmMaxRounds'
      >
    >,
  ) => Promise<RoundtableSession>;
  deleteTable: (tableId: string) => Promise<void>;
  clearMessages: (tableId: string) => Promise<void>;
  clearUsage: (tableId?: string) => Promise<void>;

  sendMessage: (
    payload: SendMessagePayload,
  ) => Promise<{ userMessage: RoundtableMessage; dispatchedAgentIds: string[] }>;
  nextCollabRound: (tableId: string, instruction?: string) => Promise<void>;
  handoff: (payload: HandoffPayload) => Promise<void>;
  pauseSwarm: (tableId: string) => Promise<void>;
  resumeSwarm: (tableId: string) => Promise<void>;
  stopAgentRun: (tableId: string, agentId: string) => Promise<void>;
  stopRun: (tableId: string) => Promise<void>;

  pickWorkspaceDirectory: () => Promise<string | null>;
  inspectWorkspace: (rootPath: string) => Promise<WorkspaceSummary>;
  readWorkspaceFile: (
    rootPath: string,
    relativePath: string,
  ) => Promise<{ content: string; truncated: boolean; size: number }>;
  openPathInExplorer: (targetPath: string) => Promise<void>;

  onEvent: (listener: (event: OrchestratorEvent) => void) => () => void;
}
