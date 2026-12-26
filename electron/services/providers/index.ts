import { getPresetsForAgent } from '../../../shared/models';
import type {
  AgentConnectionTestResult,
  AgentProfile,
  FetchModelsResult,
} from '../../../shared/types';
import { getClaudeAuthStatus, locateExecutable } from '../cliDetector';
import { runAnthropic } from './anthropic';
import { runCliAgent } from './cliAgent';
import { runDemoAgent } from './demoAgent';
import { runGemini } from './gemini';
import { runOpenAICompatible } from './openaiCompatible';
import type { AgentExecutionInput, AgentExecutionResult, AgentStreamCallbacks } from './types';

export async function executeAgent(
  input: AgentExecutionInput,
  callbacks: AgentStreamCallbacks,
  signal: AbortSignal,
): Promise<AgentExecutionResult> {
  switch (input.agent.provider) {
    case 'openai-compatible':
      return runOpenAICompatible(input, callbacks, signal);
    case 'anthropic':
      return runAnthropic(input, callbacks, signal);
    case 'gemini':
      return runGemini(input, callbacks, signal);
    case 'claude-cli':
    case 'codex-cli':
    case 'gemini-cli':
    case 'custom-cli':
      return runCliAgent(input, callbacks, signal);
    case 'demo':
      return runDemoAgent(input, callbacks, signal);
    default:
      throw new Error(`暂不支持的 Provider 类型: ${String(input.agent.provider)}`);
  }
}

export async function fetchAgentModels(agent: AgentProfile): Promise<FetchModelsResult> {
  const presetIds = getPresetsForAgent(agent.provider, agent.apiConfig?.baseUrl)
    .map((m) => m.id)
    .filter(Boolean);

  if (agent.kind === 'cli' || agent.provider === 'demo') {
    return { ok: true, models: presetIds };
  }

  const cfg = agent.apiConfig;
  if (!cfg || !cfg.baseUrl?.trim()) {
    return { ok: false, models: presetIds, error: '请先填写 API Base URL' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const cleanBase = cfg.baseUrl.trim().replace(/\/+$/, '');
    const fetched: string[] = [];

    if (agent.provider === 'openai-compatible') {
      const modelsUrl = cleanBase.endsWith('/models')
        ? cleanBase
        : `${cleanBase.replace(/\/chat\/completions$/, '')}/models`;
      const headers: Record<string, string> = { ...(cfg.extraHeaders || {}) };
      if (cfg.apiKey?.trim()) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

      const res = await fetch(modelsUrl, { headers, signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const json: any = await res.json();
      const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
      for (const item of list) {
        const id = typeof item === 'string' ? item : item?.id || item?.name;
        if (typeof id === 'string' && id.trim()) fetched.push(id.trim());
      }
    } else if (agent.provider === 'anthropic') {
      if (!cfg.apiKey?.trim()) throw new Error('请先填写 Anthropic API Key');
      const modelsUrl = cleanBase.endsWith('/v1')
        ? `${cleanBase}/models`
        : cleanBase.endsWith('/v1/messages')
          ? cleanBase.replace(/\/messages$/, '/models')
          : `${cleanBase}/v1/models`;
      const res = await fetch(modelsUrl, {
        headers: {
          'x-api-key': cfg.apiKey.trim(),
          'anthropic-version': '2023-06-01',
          ...(cfg.extraHeaders || {}),
        },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const json: any = await res.json();
      if (Array.isArray(json?.data)) {
        for (const item of json.data) {
          if (typeof item?.id === 'string') fetched.push(item.id);
        }
      }
    } else if (agent.provider === 'gemini') {
      if (!cfg.apiKey?.trim()) throw new Error('请先填写 Gemini API Key');
      const modelsUrl = `${cleanBase}/models?key=${encodeURIComponent(cfg.apiKey.trim())}`;
      const res = await fetch(modelsUrl, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const json: any = await res.json();
      if (Array.isArray(json?.models)) {
        for (const item of json.models) {
          const methods: string[] = item?.supportedGenerationMethods || [];
          if (methods.length > 0 && !methods.includes('generateContent')) continue;
          const name = String(item?.name || '').replace(/^models\//, '');
          if (name) fetched.push(name);
        }
      }
    }

    const merged = Array.from(new Set([...fetched, ...presetIds])).sort((a, b) =>
      a.localeCompare(b),
    );
    return { ok: true, models: merged };
  } catch (err) {
    return {
      ok: false,
      models: presetIds,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testAgentConnection(
  agent: AgentProfile,
): Promise<AgentConnectionTestResult> {
  const startedAt = Date.now();
  try {
    if (agent.provider === 'demo') {
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        message: '本地模拟 Agent 已就绪。',
      };
    }

    if (agent.kind === 'cli') {
      const cmd =
        agent.cliConfig?.command?.trim() ||
        (agent.provider === 'claude-cli'
          ? 'claude'
          : agent.provider === 'codex-cli'
            ? 'codex'
            : agent.provider === 'gemini-cli'
              ? 'gemini'
              : '');
      const located = await locateExecutable(cmd);
      if (!located) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          message: `未在 PATH 中找到命令 "${cmd}"，请检查安装状态或填写完整路径。`,
        };
      }
      if (agent.provider === 'claude-cli' && agent.cliConfig?.officialDirect !== false) {
        const auth = await getClaudeAuthStatus();
        if (!auth.officialLoggedIn) {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            message:
              '已开启官方 Anthropic 直连（已自动忽略第三方代理），但官方账号尚未登录。请点击下方「登录官方 Claude 账号」。',
          };
        }
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          message: `官方 Anthropic Claude 已就绪${auth.email ? `（${auth.email}）` : ''}：${located}`,
        };
      }
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        message: `已检测到本地 CLI：${located}`,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const result = await executeAgent(
        {
          agent: {
            ...agent,
            apiConfig: agent.apiConfig
              ? { ...agent.apiConfig, maxTokens: 64, workspaceAccess: 'none' }
              : undefined,
          },
          context: {
            systemPrompt: '你是连接测试助手，请简短回复 OK。',
            userPrompt: '请回复：连接成功',
            cliPrompt: '请回复：连接成功',
          },
          workspacePath: null,
        },
        {
          onTextDelta: () => {},
          onThinkingDelta: () => {},
          onActivity: () => {},
        },
        controller.signal,
      );
      clearTimeout(timer);
      const speedText = result.usage?.tokensPerSec ? ` · ${result.usage.tokensPerSec} tok/s` : '';
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        message: `连接成功${speedText}：${result.content.slice(0, 60)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
