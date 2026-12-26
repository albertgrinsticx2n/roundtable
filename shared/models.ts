import type { AgentProvider } from './types';

export interface ModelOption {
  id: string;
  label: string;
  note?: string;
}

export const PROVIDER_MODEL_PRESETS: Record<AgentProvider, ModelOption[]> = {
  'claude-cli': [
    { id: '', label: 'CLI 默认模型', note: '跟随官方 Claude CLI 默认' },
    { id: 'fable', label: 'fable', note: 'Claude 最新旗舰别名' },
    { id: 'opus', label: 'opus', note: 'Claude Opus 深度推理' },
    { id: 'sonnet', label: 'sonnet', note: 'Claude Sonnet 均衡主力' },
    { id: 'haiku', label: 'haiku', note: 'Claude Haiku 高速轻量' },
    { id: 'claude-fable-5', label: 'claude-fable-5', note: '官方完整模型名' },
    { id: 'claude-opus-4-6', label: 'claude-opus-4-6' },
    { id: 'claude-sonnet-4-6', label: 'claude-sonnet-4-6' },
  ],
  'codex-cli': [
    { id: '', label: 'CLI 默认配置', note: '跟随本机 ~/.codex/config.toml' },
    { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra', note: '当前本机旗舰模型' },
    { id: 'gpt-5.4', label: 'gpt-5.4', note: 'OpenAI 通用旗舰' },
    { id: 'gpt-5.3-codex', label: 'gpt-5.3-codex', note: '代码专项模型' },
    { id: 'o3', label: 'o3', note: '深度推理模型' },
    { id: 'o4-mini', label: 'o4-mini', note: '快速推理模型' },
  ],
  'gemini-cli': [
    { id: '', label: 'CLI 默认模型' },
    { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
    { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
  ],
  'custom-cli': [{ id: '', label: '默认命令参数' }],
  anthropic: [
    { id: 'claude-opus-4-6', label: 'claude-opus-4-6', note: 'Claude Opus 4.6' },
    { id: 'claude-sonnet-4-6', label: 'claude-sonnet-4-6', note: 'Claude Sonnet 4.6' },
    { id: 'claude-3-7-sonnet-latest', label: 'claude-3-7-sonnet-latest' },
    { id: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest' },
  ],
  'openai-compatible': [
    { id: 'gpt-5.4', label: 'gpt-5.4', note: 'OpenAI 旗舰' },
    { id: 'o3-pro', label: 'o3-pro', note: '深度推理' },
    { id: 'o3', label: 'o3', note: '推理模型' },
    { id: 'gpt-4.1', label: 'gpt-4.1', note: '编码主力' },
    { id: 'deepseek-reasoner', label: 'deepseek-reasoner', note: 'DeepSeek R1' },
    { id: 'deepseek-chat', label: 'deepseek-chat', note: 'DeepSeek V3' },
  ],
  gemini: [
    { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro', note: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash', note: 'Gemini 2.5 Flash' },
  ],
  demo: [{ id: 'demo-local', label: 'demo-local' }],
};

export function getPresetsForAgent(
  provider: AgentProvider,
  baseUrl?: string,
  codexDefaultModel?: string,
): ModelOption[] {
  if (provider === 'codex-cli') {
    const base = PROVIDER_MODEL_PRESETS['codex-cli'].map((opt) =>
      opt.id === '' && codexDefaultModel
        ? { ...opt, label: `默认 (${codexDefaultModel})` }
        : opt,
    );
    if (codexDefaultModel && !base.some((o) => o.id === codexDefaultModel)) {
      base.splice(1, 0, {
        id: codexDefaultModel,
        label: codexDefaultModel,
        note: '本机 Codex 已配置',
      });
    }
    return base;
  }

  if (provider === 'openai-compatible' && baseUrl) {
    const lower = baseUrl.toLowerCase();
    if (lower.includes('deepseek')) {
      return [
        { id: 'deepseek-reasoner', label: 'deepseek-reasoner', note: 'DeepSeek R1 深度推理' },
        { id: 'deepseek-chat', label: 'deepseek-chat', note: 'DeepSeek V3 通用对话' },
      ];
    }
    if (lower.includes('openrouter')) {
      return [
        { id: 'anthropic/claude-opus-4.6', label: 'anthropic/claude-opus-4.6' },
        { id: 'anthropic/claude-sonnet-4.6', label: 'anthropic/claude-sonnet-4.6' },
        { id: 'openai/gpt-5.4', label: 'openai/gpt-5.4' },
        { id: 'google/gemini-2.5-pro', label: 'google/gemini-2.5-pro' },
        { id: 'deepseek/deepseek-r1', label: 'deepseek/deepseek-r1' },
      ];
    }
    if (lower.includes('localhost:11434') || lower.includes('127.0.0.1:11434')) {
      return [
        { id: 'qwen2.5-coder:14b', label: 'qwen2.5-coder:14b' },
        { id: 'deepseek-r1:14b', label: 'deepseek-r1:14b' },
      ];
    }
  }
  return PROVIDER_MODEL_PRESETS[provider] || [];
}

export function getAgentCurrentModel(agent: {
  kind: string;
  provider: AgentProvider;
  apiConfig?: { model: string };
  cliConfig?: { model?: string };
}): string {
  if (agent.kind === 'api') return agent.apiConfig?.model || '';
  if (agent.kind === 'cli') return agent.cliConfig?.model || '';
  return 'demo-local';
}

export function getAgentShortModelLabel(
  agent: {
    kind: string;
    provider: AgentProvider;
    apiConfig?: { model: string };
    cliConfig?: { model?: string };
  },
  codexDefaultModel?: string,
): string {
  const m = getAgentCurrentModel(agent);
  if (m) return m;
  if (agent.provider === 'codex-cli' && codexDefaultModel) return codexDefaultModel;
  if (agent.kind === 'cli') return 'CLI 默认';
  return '选择模型';
}
