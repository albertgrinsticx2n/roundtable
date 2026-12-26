import { createId } from '../store';
import { estimateTokens, finalizeUsage } from './telemetry';
import type { AgentExecutionInput, AgentExecutionResult, AgentStreamCallbacks } from './types';
import { describeToolCall, executeWorkspaceTool, getWorkspaceToolSpecs } from './workspaceTools';

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

function normalizeChatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
}

export async function runOpenAICompatible(
  input: AgentExecutionInput,
  callbacks: AgentStreamCallbacks,
  signal: AbortSignal,
): Promise<AgentExecutionResult> {
  const cfg = input.agent.apiConfig;
  if (!cfg) throw new Error('该 Agent 缺少 API 配置');
  if (!cfg.baseUrl?.trim()) throw new Error('请先在 Agent 设置中填写 API Base URL');
  if (!cfg.model?.trim()) throw new Error('请先在 Agent 设置中填写 Model 名称');

  const isLocalEndpoint = /localhost|127\.0\.0\.1/i.test(cfg.baseUrl);
  if (!cfg.apiKey?.trim() && !isLocalEndpoint) {
    throw new Error(`请先为「${input.agent.name}」填写 API Key`);
  }

  const endpoint = normalizeChatCompletionsUrl(cfg.baseUrl);
  const tools = getWorkspaceToolSpecs(input.workspacePath, cfg.workspaceAccess);

  const messages: OpenAIMessage[] = [
    { role: 'system', content: input.context.systemPrompt },
    { role: 'user', content: input.context.userPrompt },
  ];

  let totalContent = '';
  let totalThinking = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let reasoningTokens = 0;
  let resolvedModel = cfg.model.trim();
  const startedAt = Date.now();
  let firstTokenAt: number | undefined;
  let lastTelemetryPush = 0;

  const pushLiveTelemetry = () => {
    const now = Date.now();
    if (now - lastTelemetryPush < 350) return;
    lastTelemetryPush = now;
    const estOut = outputTokens || estimateTokens(`${totalThinking}${totalContent}`);
    const ttftMs = firstTokenAt ? firstTokenAt - startedAt : undefined;
    const genMs = ttftMs ? Math.max(now - firstTokenAt!, 150) : Math.max(now - startedAt, 150);
    callbacks.onTelemetry?.({
      model: resolvedModel,
      outputTokens: estOut,
      durationMs: now - startedAt,
      ttftMs,
      tokensPerSec: Number((estOut / (genMs / 1000)).toFixed(1)),
      estimated: outputTokens === 0,
    });
  };

  const maxRounds = tools.length > 0 ? 8 : 1;
  let includeStreamUsage = true;

  for (let round = 0; round < maxRounds; round++) {
    const buildBody = (withStreamUsage: boolean): Record<string, unknown> => {
      const b: Record<string, unknown> = {
        model: cfg.model.trim(),
        messages,
        stream: true,
      };
      if (withStreamUsage) {
        b.stream_options = { include_usage: true };
      }
      if (typeof cfg.temperature === 'number') b.temperature = cfg.temperature;
      if (typeof cfg.maxTokens === 'number' && cfg.maxTokens > 0) b.max_tokens = cfg.maxTokens;
      if (tools.length > 0) {
        b.tools = tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
      }
      return b;
    };

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(cfg.extraHeaders || {}),
    };
    if (cfg.apiKey?.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }

    let res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildBody(includeStreamUsage)),
      signal,
    });

    // Some strict third-party proxies reject stream_options; gracefully retry once without it
    if (res.status === 400 && includeStreamUsage) {
      const errPreview = await res.clone().text().catch(() => '');
      if (/stream_options|include_usage|unknown|extra_forbidden|unrecognized/i.test(errPreview)) {
        includeStreamUsage = false;
        res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(buildBody(false)),
          signal,
        });
      }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 400) || res.statusText}`);
    }

    if (!res.body) {
      throw new Error('API 响应不包含流数据');
    }

    let roundText = '';
    const toolCallsByIndex = new Map<
      number,
      { id: string; name: string; arguments: string }
    >();

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;

        let parsed: any;
        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }

        if (typeof parsed.model === 'string' && parsed.model.trim()) {
          resolvedModel = parsed.model.trim();
        }

        if (parsed.usage) {
          inputTokens += parsed.usage.prompt_tokens || 0;
          outputTokens += parsed.usage.completion_tokens || 0;
          cacheReadTokens +=
            parsed.usage.prompt_cache_hit_tokens ||
            parsed.usage.prompt_tokens_details?.cached_tokens ||
            0;
          reasoningTokens +=
            parsed.usage.completion_tokens_details?.reasoning_tokens || 0;
        }

        const choice = parsed.choices?.[0];
        const delta = choice?.delta;
        if (!delta) continue;

        const reasoning = delta.reasoning_content || delta.reasoning;
        if (typeof reasoning === 'string' && reasoning.length > 0) {
          if (!firstTokenAt) firstTokenAt = Date.now();
          totalThinking += reasoning;
          callbacks.onThinkingDelta(reasoning);
          pushLiveTelemetry();
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          if (!firstTokenAt) firstTokenAt = Date.now();
          roundText += delta.content;
          totalContent += delta.content;
          callbacks.onTextDelta(delta.content);
          pushLiveTelemetry();
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const current = toolCallsByIndex.get(idx) || {
              id: tc.id || createId('tc'),
              name: '',
              arguments: '',
            };
            if (tc.id) current.id = tc.id;
            if (tc.function?.name) current.name += tc.function.name;
            if (tc.function?.arguments) current.arguments += tc.function.arguments;
            toolCallsByIndex.set(idx, current);
          }
        }
      }
    }

    const invokedCalls = Array.from(toolCallsByIndex.values()).filter((c) => c.name);
    if (invokedCalls.length === 0 || !input.workspacePath) {
      break;
    }

    messages.push({
      role: 'assistant',
      content: roundText || null,
      tool_calls: invokedCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.arguments || '{}' },
      })),
    });

    for (const call of invokedCalls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(call.arguments || '{}');
      } catch {
        parsedArgs = {};
      }
      const actId = createId('act');
      const title = describeToolCall(call.name, parsedArgs);
      callbacks.onActivity({
        id: actId,
        type: call.name === 'write_file' ? 'file' : 'tool',
        title,
        status: 'running',
        timestamp: Date.now(),
      });

      const toolOutput = executeWorkspaceTool(
        input.workspacePath,
        cfg.workspaceAccess,
        call.name,
        parsedArgs,
      );

      callbacks.onActivity({
        id: actId,
        type: call.name === 'write_file' ? 'file' : 'tool',
        title,
        detail: toolOutput.slice(0, 320),
        status: 'done',
        timestamp: Date.now(),
      });

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: toolOutput,
      });
    }

    if (roundText.length > 0) {
      totalContent += '\n\n';
      callbacks.onTextDelta('\n\n');
    }
  }

  return {
    content: totalContent.trim(),
    thinking: totalThinking.trim(),
    usage: finalizeUsage({
      model: resolvedModel,
      startedAt,
      firstTokenAt,
      inputTokens: inputTokens || undefined,
      outputTokens: outputTokens || undefined,
      cacheReadTokens: cacheReadTokens || undefined,
      reasoningTokens: reasoningTokens || undefined,
      promptTextForFallback: `${input.context.systemPrompt}\n${input.context.userPrompt}`,
      outputTextForFallback: `${totalThinking}\n${totalContent}`,
    }),
  };
}
