import { createId } from '../store';
import { estimateTokens, finalizeUsage } from './telemetry';
import type { AgentExecutionInput, AgentExecutionResult, AgentStreamCallbacks } from './types';
import { describeToolCall, executeWorkspaceTool, getWorkspaceToolSpecs } from './workspaceTools';

export async function runGemini(
  input: AgentExecutionInput,
  callbacks: AgentStreamCallbacks,
  signal: AbortSignal,
): Promise<AgentExecutionResult> {
  const cfg = input.agent.apiConfig;
  if (!cfg) throw new Error('该 Agent 缺少 API 配置');
  if (!cfg.apiKey?.trim()) throw new Error(`请先为「${input.agent.name}」填写 Gemini API Key`);
  if (!cfg.model?.trim()) throw new Error('请先填写 Gemini 模型名称');

  const base = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta')
    .trim()
    .replace(/\/+$/, '');
  const endpoint = `${base}/models/${encodeURIComponent(cfg.model.trim())}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey.trim())}`;

  const tools = getWorkspaceToolSpecs(input.workspacePath, cfg.workspaceAccess);
  const contents: Array<{ role: 'user' | 'model'; parts: any[] }> = [
    { role: 'user', parts: [{ text: input.context.userPrompt }] },
  ];

  let totalContent = '';
  let totalThinking = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let reasoningTokens = 0;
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
      model: cfg.model.trim(),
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
      systemInstruction: { parts: [{ text: input.context.systemPrompt }] },
      contents,
      generationConfig: {
        temperature: typeof cfg.temperature === 'number' ? cfg.temperature : 0.7,
        maxOutputTokens: cfg.maxTokens && cfg.maxTokens > 0 ? cfg.maxTokens : 4096,
      },
    };

    if (tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: {
              type: 'OBJECT',
              properties: Object.fromEntries(
                Object.entries(t.parameters.properties).map(([k, v]) => [
                  k,
                  { type: v.type.toUpperCase(), description: v.description },
                ]),
              ),
              required: t.parameters.required,
            },
          })),
        },
      ];
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.extraHeaders || {}),
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API 错误 (${res.status}): ${errText.slice(0, 400) || res.statusText}`);
    }
    if (!res.body) throw new Error('Gemini API 未返回流数据');

    const modelParts: any[] = [];
    const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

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

        let chunk: any;
        try {
          chunk = JSON.parse(payload);
        } catch {
          continue;
        }

        if (chunk.usageMetadata) {
          inputTokens = chunk.usageMetadata.promptTokenCount || inputTokens;
          outputTokens = chunk.usageMetadata.candidatesTokenCount || outputTokens;
          cacheReadTokens = chunk.usageMetadata.cachedContentTokenCount || cacheReadTokens;
          reasoningTokens = chunk.usageMetadata.thoughtsTokenCount || reasoningTokens;
        }

        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts)) continue;

        for (const part of parts) {
          if (part.thought && typeof part.text === 'string') {
            if (!firstTokenAt) firstTokenAt = Date.now();
            totalThinking += part.text;
            callbacks.onThinkingDelta(part.text);
            pushLiveTelemetry();
            continue;
          }
          if (typeof part.text === 'string' && part.text.length > 0) {
            if (!firstTokenAt) firstTokenAt = Date.now();
            totalContent += part.text;
            callbacks.onTextDelta(part.text);
            modelParts.push({ text: part.text });
            pushLiveTelemetry();
          }
          if (part.functionCall?.name) {
            const fc = {
              name: String(part.functionCall.name),
              args: (part.functionCall.args || {}) as Record<string, unknown>,
            };
            functionCalls.push(fc);
            modelParts.push({ functionCall: part.functionCall });
          }
        }
      }
    }

    if (functionCalls.length === 0 || !input.workspacePath) {
      break;
    }

    contents.push({ role: 'model', parts: modelParts });

    const responseParts: any[] = [];
    for (const fc of functionCalls) {
      const actId = createId('act');
      const title = describeToolCall(fc.name, fc.args);
      callbacks.onActivity({
        id: actId,
        type: fc.name === 'write_file' ? 'file' : 'tool',
        title,
        status: 'running',
        timestamp: Date.now(),
      });

      const out = executeWorkspaceTool(
        input.workspacePath,
        cfg.workspaceAccess,
        fc.name,
        fc.args,
      );

      callbacks.onActivity({
        id: actId,
        type: fc.name === 'write_file' ? 'file' : 'tool',
        title,
        detail: out.slice(0, 320),
        status: 'done',
        timestamp: Date.now(),
      });

      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: { result: out },
        },
      });
    }

    contents.push({ role: 'user', parts: responseParts });
    if (totalContent.length > 0) {
      totalContent += '\n\n';
      callbacks.onTextDelta('\n\n');
    }
  }

  return {
    content: totalContent.trim(),
    thinking: totalThinking.trim(),
    usage: finalizeUsage({
      model: cfg.model.trim(),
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
