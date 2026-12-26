import { createId } from '../store';
import { estimateTokens, finalizeUsage } from './telemetry';
import type { AgentExecutionInput, AgentExecutionResult, AgentStreamCallbacks } from './types';
import { describeToolCall, executeWorkspaceTool, getWorkspaceToolSpecs } from './workspaceTools';

function normalizeAnthropicUrl(baseUrl: string): string {
  const clean = (baseUrl || 'https://api.anthropic.com').trim().replace(/\/+$/, '');
  if (clean.endsWith('/v1/messages')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

export async function runAnthropic(
  input: AgentExecutionInput,
  callbacks: AgentStreamCallbacks,
  signal: AbortSignal,
): Promise<AgentExecutionResult> {
  const cfg = input.agent.apiConfig;
  if (!cfg) throw new Error('该 Agent 缺少 API 配置');
  if (!cfg.apiKey?.trim()) throw new Error(`请先为「${input.agent.name}」填写 Anthropic API Key`);
  if (!cfg.model?.trim()) throw new Error('请先填写 Claude 模型名称');

  const endpoint = normalizeAnthropicUrl(cfg.baseUrl);
  const tools = getWorkspaceToolSpecs(input.workspacePath, cfg.workspaceAccess);

  const messages: Array<{ role: 'user' | 'assistant'; content: any }> = [
    { role: 'user', content: input.context.userPrompt },
  ];

  let totalContent = '';
  let totalThinking = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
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

  for (let round = 0; round < maxRounds; round++) {
    const body: Record<string, unknown> = {
      model: cfg.model.trim(),
      max_tokens: cfg.maxTokens && cfg.maxTokens > 0 ? cfg.maxTokens : 4096,
      system: input.context.systemPrompt,
      messages,
      stream: true,
    };

    if (typeof cfg.temperature === 'number') body.temperature = cfg.temperature;
    if (tools.length > 0) {
      body.tools = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey.trim(),
        'anthropic-version': '2023-06-01',
        ...(cfg.extraHeaders || {}),
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic API 错误 (${res.status}): ${errText.slice(0, 400) || res.statusText}`);
    }
    if (!res.body) throw new Error('Anthropic API 未返回流数据');

    const blocks: Array<
      | { type: 'text'; text: string }
      | { type: 'thinking'; thinking: string }
      | { type: 'tool_use'; id: string; name: string; inputJson: string }
    > = [];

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
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;

        let evt: any;
        try {
          evt = JSON.parse(payload);
        } catch {
          continue;
        }

        if (evt.type === 'message_start') {
          if (evt.message?.model) resolvedModel = String(evt.message.model);
          if (evt.message?.usage) {
            inputTokens += evt.message.usage.input_tokens || 0;
            cacheReadTokens += evt.message.usage.cache_read_input_tokens || 0;
            cacheWriteTokens += evt.message.usage.cache_creation_input_tokens || 0;
          }
        }
        if (evt.type === 'message_delta' && evt.usage) {
          outputTokens += evt.usage.output_tokens || 0;
        }

        if (evt.type === 'content_block_start') {
          const idx = evt.index ?? blocks.length;
          const cb = evt.content_block;
          if (cb?.type === 'tool_use') {
            blocks[idx] = {
              type: 'tool_use',
              id: cb.id || createId('tool'),
              name: cb.name || '',
              inputJson: '',
            };
          } else if (cb?.type === 'thinking') {
            blocks[idx] = { type: 'thinking', thinking: cb.thinking || '' };
          } else {
            blocks[idx] = { type: 'text', text: cb?.text || '' };
          }
        }

        if (evt.type === 'content_block_delta') {
          const idx = evt.index ?? 0;
          const block = blocks[idx];
          const delta = evt.delta;
          if (!block || !delta) continue;

          if (delta.type === 'text_delta' && block.type === 'text') {
            if (!firstTokenAt) firstTokenAt = Date.now();
            block.text += delta.text || '';
            totalContent += delta.text || '';
            callbacks.onTextDelta(delta.text || '');
            pushLiveTelemetry();
          } else if (delta.type === 'thinking_delta' && block.type === 'thinking') {
            if (!firstTokenAt) firstTokenAt = Date.now();
            block.thinking += delta.thinking || '';
            totalThinking += delta.thinking || '';
            callbacks.onThinkingDelta(delta.thinking || '');
            pushLiveTelemetry();
          } else if (delta.type === 'input_json_delta' && block.type === 'tool_use') {
            block.inputJson += delta.partial_json || '';
          }
        }
      }
    }

    const toolBlocks = blocks.filter(
      (b): b is { type: 'tool_use'; id: string; name: string; inputJson: string } =>
        b?.type === 'tool_use' && Boolean(b.name),
    );

    if (toolBlocks.length === 0 || !input.workspacePath) {
      break;
    }

    const assistantContent = blocks
      .filter(Boolean)
      .map((b) => {
        if (b.type === 'text') return { type: 'text', text: b.text };
        if (b.type === 'tool_use') {
          let parsedInput: Record<string, unknown> = {};
          try {
            parsedInput = JSON.parse(b.inputJson || '{}');
          } catch {
            parsedInput = {};
          }
          return { type: 'tool_use', id: b.id, name: b.name, input: parsedInput };
        }
        return null;
      })
      .filter(Boolean);

    messages.push({ role: 'assistant', content: assistantContent });

    const toolResults: any[] = [];
    for (const tb of toolBlocks) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(tb.inputJson || '{}');
      } catch {
        parsedArgs = {};
      }
      const actId = createId('act');
      const title = describeToolCall(tb.name, parsedArgs);
      callbacks.onActivity({
        id: actId,
        type: tb.name === 'write_file' ? 'file' : 'tool',
        title,
        status: 'running',
        timestamp: Date.now(),
      });

      const out = executeWorkspaceTool(
        input.workspacePath,
        cfg.workspaceAccess,
        tb.name,
        parsedArgs,
      );

      callbacks.onActivity({
        id: actId,
        type: tb.name === 'write_file' ? 'file' : 'tool',
        title,
        detail: out.slice(0, 320),
        status: 'done',
        timestamp: Date.now(),
      });

      toolResults.push({
        type: 'tool_result',
        tool_use_id: tb.id,
        content: out,
      });
    }

    messages.push({ role: 'user', content: toolResults });
    if (totalContent.length > 0) {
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
      cacheWriteTokens: cacheWriteTokens || undefined,
      promptTextForFallback: `${input.context.systemPrompt}\n${input.context.userPrompt}`,
      outputTextForFallback: `${totalThinking}\n${totalContent}`,
    }),
  };
}
