import type {
  AgentProfile,
  MessageActivity,
  MessageUsage,
} from '../../../shared/types';

export interface CompiledContext {
  systemPrompt: string;
  /** Structured roundtable transcript + current task/handoff prompt */
  userPrompt: string;
  /** Single combined prompt for CLI agents that accept stdin */
  cliPrompt: string;
}

export interface AgentExecutionInput {
  agent: AgentProfile;
  context: CompiledContext;
  workspacePath: string | null;
}

export interface AgentStreamCallbacks {
  onTextDelta: (delta: string) => void;
  onThinkingDelta: (delta: string) => void;
  onActivity: (activity: MessageActivity) => void;
  onTelemetry?: (usage: MessageUsage) => void;
}

export interface AgentExecutionResult {
  content: string;
  thinking: string;
  usage?: MessageUsage;
}
