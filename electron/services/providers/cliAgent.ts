import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { buildOfficialClaudeEnv, locateExecutable } from '../cliDetector';
import { createId } from '../store';
import { estimateTokens, finalizeUsage } from './telemetry';
import type { AgentExecutionInput, AgentExecutionResult, AgentStreamCallbacks } from './types';

function splitCommandArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function quoteWinArg(arg: string): string {
  if (!/[\s"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {
      // ignore exit error if process already exited
    });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
  }
}

export async function runCliAgent(
  input: AgentExecutionInput,
  callbacks: AgentStreamCallbacks,
  signal: AbortSignal,
): Promise<AgentExecutionResult> {
  const cfg = input.agent.cliConfig;
  if (!cfg) throw new Error('该 Agent 缺少 CLI 配置');

  const defaultCmd =
    input.agent.provider === 'claude-cli'
      ? 'claude'
      : input.agent.provider === 'codex-cli'
        ? 'codex'
        : input.agent.provider === 'gemini-cli'
          ? 'gemini'
          : cfg.command;

  const requestedCmd = (cfg.command || defaultCmd || '').trim();
  if (!requestedCmd) {
    throw new Error(`请先为「${input.agent.name}」配置 CLI 可执行命令`);
  }

  const resolvedCmd = await locateExecutable(requestedCmd);
  if (!resolvedCmd) {
    throw new Error(
      `本机未找到命令 "${requestedCmd}"。请确认该 CLI 已安装并加入 PATH，或在 Agent 设置中填写完整可执行路径。`,
    );
  }

  const cwd =
    input.workspacePath && fs.existsSync(input.workspacePath)
      ? input.workspacePath
      : os.homedir();

  const extraArgs = cfg.customArgs?.trim() ? splitCommandArgs(cfg.customArgs) : [];
  let args: string[] = [];
  let useStdin = true;

  const useClaudeOfficialDirect =
    input.agent.provider === 'claude-cli' && cfg.officialDirect !== false;

  if (input.agent.provider === 'claude-cli') {
    args = [];
    if (useClaudeOfficialDirect) {
      // Bypass ~/.claude/settings.json third-party ANTHROPIC_BASE_URL overrides
      args.push('--setting-sources', 'local');
    }
    args.push('-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages');
    if (cfg.model?.trim()) {
      args.push('--model', cfg.model.trim());
    }
    if (cfg.permissionMode) {
      args.push('--permission-mode', cfg.permissionMode);
    }
    args.push(...extraArgs);
    useStdin = true;
  } else if (input.agent.provider === 'codex-cli') {
    args = ['exec', '--skip-git-repo-check', '--json'];
    if (cfg.sandboxMode) {
      args.push('-s', cfg.sandboxMode);
    }
    if (cfg.model?.trim()) {
      args.push('-m', cfg.model.trim());
    }
    args.push(...extraArgs);
    args.push('-');
    useStdin = true;
  } else if (input.agent.provider === 'gemini-cli') {
    if (cfg.model?.trim()) {
      args.push('-m', cfg.model.trim());
    }
    args.push(...extraArgs);
    useStdin = true;
  } else {
    const mode = cfg.inputMode || 'stdin';
    useStdin = mode === 'stdin';
    args = extraArgs.map((token) =>
      token
        .replace(/\{cwd\}/g, cwd)
        .replace(/\{prompt\}/g, useStdin ? '' : input.context.cliPrompt),
    );
    if (!useStdin && !extraArgs.some((t) => t.includes('{prompt}'))) {
      args.push(input.context.cliPrompt);
    }
  }

  const startActivityId = createId('act');
  callbacks.onActivity({
    id: startActivityId,
    type: 'status',
    title: `启动本地 CLI: ${requestedCmd}${cfg.model ? ` (${cfg.model})` : ''}`,
    detail: `工作目录: ${cwd}`,
    status: 'running',
    timestamp: Date.now(),
  });

  const childEnv: NodeJS.ProcessEnv = useClaudeOfficialDirect
    ? buildOfficialClaudeEnv()
    : {
        ...process.env,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        PYTHONIOENCODING: 'utf-8',
      };
  delete childEnv.CLAUDECODE;

  const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolvedCmd);
  const child = isWinBatch
    ? spawn(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/s', '/c', [quoteWinArg(resolvedCmd), ...args.map(quoteWinArg)].join(' ')],
        {
          cwd,
          env: childEnv,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      )
    : spawn(resolvedCmd, args, {
        cwd,
        env: childEnv,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

  const startedAt = Date.now();
  let firstTokenAt: number | undefined;
  let lastTelemetryPush = 0;
  const timeoutMs = Math.max(30, cfg.timeoutSec || 300) * 1000;

  let totalContent = '';
  let totalThinking = '';
  let streamedFromDeltas = false;
  let finalResultFallback = '';
  let stderrText = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let cacheReadTokens: number | undefined;
  let cacheWriteTokens: number | undefined;
  let costUsd: number | undefined;
  let resolvedModel =
    cfg.model?.trim() ||
    (input.agent.provider === 'claude-cli'
      ? 'claude-cli'
      : input.agent.provider === 'codex-cli'
        ? 'codex-cli'
        : input.agent.provider === 'gemini-cli'
          ? 'gemini-cli'
          : requestedCmd);
  let claudeLastError = '';
  let codexLastError = '';

  const activityMap = new Map<string, string>();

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
      estimated: !outputTokens,
    });
  };

  const emitText = (chunk: string) => {
    if (!chunk) return;
    if (!firstTokenAt) firstTokenAt = Date.now();
    totalContent += chunk;
    callbacks.onTextDelta(chunk);
    pushLiveTelemetry();
  };

  const emitThinking = (chunk: string) => {
    if (!chunk) return;
    if (!firstTokenAt) firstTokenAt = Date.now();
    totalThinking += chunk;
    callbacks.onThinkingDelta(chunk);
    pushLiveTelemetry();
  };

  const handleClaudeLine = (line: string) => {
    let evt: any;
    try {
      evt = JSON.parse(line);
    } catch {
      if (line.trim()) {
        emitText(`${line}\n`);
      }
      return;
    }

    if (evt.type === 'system' && evt.model) {
      resolvedModel = String(evt.model);
    }

    if (evt.type === 'stream_event' && evt.event) {
      const inner = evt.event;
      if (inner.type === 'message_start' && inner.message?.model) {
        resolvedModel = String(inner.message.model);
      }
      if (inner.type === 'content_block_delta' && inner.delta) {
        if (inner.delta.type === 'text_delta' && typeof inner.delta.text === 'string') {
          streamedFromDeltas = true;
          emitText(inner.delta.text);
        } else if (
          inner.delta.type === 'thinking_delta' &&
          typeof inner.delta.thinking === 'string'
        ) {
          emitThinking(inner.delta.thinking);
        }
      }
      return;
    }

    if (evt.type === 'assistant' && evt.message) {
      if (evt.message.model) resolvedModel = String(evt.message.model);
      if (Array.isArray(evt.message.content)) {
        for (const block of evt.message.content) {
          if (block.type === 'tool_use') {
            const actId = activityMap.get(block.id) || createId('act');
            if (block.id) activityMap.set(block.id, actId);
            const summary =
              block.input?.file_path ||
              block.input?.path ||
              block.input?.command ||
              block.input?.pattern ||
              '';
            callbacks.onActivity({
              id: actId,
              type: block.name === 'Bash' ? 'command' : 'tool',
              title: `Claude 工具: ${block.name}${summary ? ` (${String(summary).slice(0, 60)})` : ''}`,
              detail: summary ? String(summary).slice(0, 260) : undefined,
              status: 'running',
              timestamp: Date.now(),
            });
          } else if (block.type === 'text' && typeof block.text === 'string' && !streamedFromDeltas) {
            finalResultFallback = block.text;
          }
        }
      }
      return;
    }

    if (evt.type === 'user' && Array.isArray(evt.message?.content)) {
      for (const block of evt.message.content) {
        if (block.type === 'tool_result' && block.tool_use_id) {
          const actId = activityMap.get(block.tool_use_id);
          if (actId) {
            callbacks.onActivity({
              id: actId,
              type: 'tool',
              title: '工具执行完成',
              detail:
                typeof block.content === 'string' ? block.content.slice(0, 260) : undefined,
              status: block.is_error ? 'error' : 'done',
              timestamp: Date.now(),
            });
          }
        }
      }
      return;
    }

    if (evt.type === 'result') {
      if (evt.is_error && evt.result) {
        claudeLastError = String(evt.result);
      } else if (typeof evt.result === 'string' && evt.result.trim()) {
        finalResultFallback = evt.result;
      }
      if (typeof evt.total_cost_usd === 'number') {
        costUsd = evt.total_cost_usd;
      }
      if (evt.usage) {
        inputTokens = evt.usage.input_tokens || inputTokens;
        outputTokens = evt.usage.output_tokens || outputTokens;
        cacheReadTokens = evt.usage.cache_read_input_tokens || cacheReadTokens;
        cacheWriteTokens = evt.usage.cache_creation_input_tokens || cacheWriteTokens;
      }
      if (evt.modelUsage && typeof evt.modelUsage === 'object') {
        const keys = Object.keys(evt.modelUsage);
        if (keys.length > 0 && (!resolvedModel || resolvedModel === 'claude-cli')) {
          resolvedModel = keys[0];
        }
      }
    }
  };

  const codexMessageSnapshot = new Map<string, string>();

  const handleCodexLine = (line: string) => {
    let evt: any;
    try {
      evt = JSON.parse(line);
    } catch {
      if (line.trim()) {
        emitText(`${line}\n`);
      }
      return;
    }

    if (evt.model && typeof evt.model === 'string') {
      resolvedModel = evt.model;
    }
    if (evt.type === 'error' && evt.message) {
      codexLastError = String(evt.message);
      return;
    }
    if (evt.type === 'turn.failed' && evt.error?.message) {
      codexLastError = String(evt.error.message);
      return;
    }
    if (evt.type === 'turn.completed' && evt.usage) {
      inputTokens = evt.usage.input_tokens || inputTokens;
      outputTokens = evt.usage.output_tokens || outputTokens;
      cacheReadTokens = evt.usage.cached_input_tokens || cacheReadTokens;
      return;
    }

    if (evt.type === 'item.started' || evt.type === 'item.updated' || evt.type === 'item.completed') {
      const item = evt.item;
      if (!item) return;
      const itemId = String(item.id || createId('cx'));
      const isDone = evt.type === 'item.completed';

      if (item.type === 'agent_message' || item.type === 'assistant_message') {
        const text =
          typeof item.text === 'string'
            ? item.text
            : Array.isArray(item.content)
              ? item.content.map((c: any) => c.text || '').join('')
              : '';
        if (text) {
          const prev = codexMessageSnapshot.get(itemId) || '';
          if (text.length > prev.length && text.startsWith(prev)) {
            const delta = text.slice(prev.length);
            codexMessageSnapshot.set(itemId, text);
            streamedFromDeltas = true;
            emitText(delta);
          } else if (!prev) {
            codexMessageSnapshot.set(itemId, text);
            streamedFromDeltas = true;
            emitText(totalContent ? `\n\n${text}` : text);
          }
        }
        return;
      }

      if (item.type === 'reasoning') {
        const text = typeof item.text === 'string' ? item.text : '';
        if (text && isDone) {
          emitThinking(`${text}\n`);
        }
        return;
      }

      if (item.type === 'command_execution') {
        const actId = activityMap.get(itemId) || createId('act');
        activityMap.set(itemId, actId);
        const cmdStr = String(item.command || '执行命令');
        callbacks.onActivity({
          id: actId,
          type: 'command',
          title: `执行命令: ${cmdStr.slice(0, 72)}`,
          detail: item.aggregated_output
            ? String(item.aggregated_output).slice(0, 300)
            : undefined,
          status: isDone ? (item.exit_code && item.exit_code !== 0 ? 'error' : 'done') : 'running',
          timestamp: Date.now(),
        });
        return;
      }

      if (item.type === 'file_change') {
        const actId = activityMap.get(itemId) || createId('act');
        activityMap.set(itemId, actId);
        const files = Array.isArray(item.changes)
          ? item.changes.map((c: any) => `${c.kind || 'edit'} ${c.path || ''}`).join(', ')
          : '修改工作区文件';
        callbacks.onActivity({
          id: actId,
          type: 'file',
          title: `文件变更: ${files.slice(0, 80)}`,
          detail: files,
          status: isDone ? 'done' : 'running',
          timestamp: Date.now(),
        });
        return;
      }

      if (item.type === 'mcp_tool_call') {
        const actId = activityMap.get(itemId) || createId('act');
        activityMap.set(itemId, actId);
        callbacks.onActivity({
          id: actId,
          type: 'tool',
          title: `MCP 工具: ${item.server || ''}/${item.tool || 'call'}`,
          status: isDone ? (item.error ? 'error' : 'done') : 'running',
          timestamp: Date.now(),
        });
      }
    }
  };

  return new Promise<AgentExecutionResult>((resolve, reject) => {
    let stdoutBuffer = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child.pid);
      reject(new Error(`本地 CLI 执行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProcessTree(child.pid);
      const err = new Error('任务已被用户中止');
      err.name = 'AbortError';
      reject(err);
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (input.agent.provider === 'claude-cli' || input.agent.provider === 'codex-cli') {
        stdoutBuffer += chunk;
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          if (input.agent.provider === 'claude-cli') {
            handleClaudeLine(line);
          } else {
            handleCodexLine(line);
          }
        }
      } else {
        streamedFromDeltas = true;
        emitText(chunk);
      }
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrText += chunk;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(new Error(`启动 CLI 进程失败: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);

      if (stdoutBuffer.trim()) {
        if (input.agent.provider === 'claude-cli') {
          handleClaudeLine(stdoutBuffer.trim());
        } else if (input.agent.provider === 'codex-cli') {
          handleCodexLine(stdoutBuffer.trim());
        }
      }

      if (!streamedFromDeltas && finalResultFallback) {
        emitText(finalResultFallback);
      }

      callbacks.onActivity({
        id: startActivityId,
        type: 'status',
        title: `本地 CLI 执行结束 (${requestedCmd})`,
        detail: `退出码: ${code ?? 0}`,
        status: code === 0 ? 'done' : 'error',
        timestamp: Date.now(),
      });

      const finalText = totalContent.trim();
      const rawErr = claudeLastError || codexLastError || stderrText.trim();
      if (useClaudeOfficialDirect && /not logged in|please run \/login/i.test(rawErr)) {
        reject(
          new Error(
            '官方 Claude 账号尚未授权登录。请点击顶部提示栏或「Agent 设置 → Claude」中的「登录官方 Claude 账号」（使用你桌面端同一个 Claude 订阅账号浏览器登录一次即可）。',
          ),
        );
        return;
      }

      if (code !== 0 && !finalText) {
        const detail = rawErr || `退出码 ${code}`;
        reject(new Error(`CLI 执行失败: ${detail.slice(0, 600)}`));
        return;
      }

      if (claudeLastError && !finalText) {
        reject(new Error(`Claude CLI 返回错误: ${claudeLastError}`));
        return;
      }
      if (codexLastError && !finalText) {
        reject(new Error(`Codex CLI 返回错误: ${codexLastError}`));
        return;
      }

      const contentOut =
        finalText ||
        (stderrText.trim()
          ? `（CLI 未输出正文）\n\n\`\`\`\n${stderrText.trim().slice(0, 800)}\n\`\`\``
          : '（已完成，无文本输出）');

      resolve({
        content: contentOut,
        thinking: totalThinking.trim(),
        usage: finalizeUsage({
          model: resolvedModel,
          startedAt,
          firstTokenAt,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          costUsd,
          promptTextForFallback: input.context.cliPrompt,
          outputTextForFallback: `${totalThinking}\n${contentOut}`,
        }),
      });
    });

    if (useStdin && child.stdin) {
      child.stdin.write(input.context.cliPrompt, 'utf8');
      child.stdin.end();
    } else if (child.stdin) {
      child.stdin.end();
    }
  });
}
