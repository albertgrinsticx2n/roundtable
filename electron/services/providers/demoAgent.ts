import { createId } from '../store';
import { buildWorkspaceTree, flattenFilePaths } from '../workspace';
import { finalizeUsage } from './telemetry';
import type { AgentExecutionInput, AgentExecutionResult, AgentStreamCallbacks } from './types';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('任务已被用户中止');
      err.name = 'AbortError';
      reject(err);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runDemoAgent(
  input: AgentExecutionInput,
  callbacks: AgentStreamCallbacks,
  signal: AbortSignal,
): Promise<AgentExecutionResult> {
  const startedAt = Date.now();
  let firstTokenAt: number | undefined;

  let workspaceInfo = '';
  if (input.workspacePath) {
    const actId = createId('act');
    callbacks.onActivity({
      id: actId,
      type: 'tool',
      title: '扫描绑定工作区目录',
      detail: input.workspacePath,
      status: 'running',
      timestamp: Date.now(),
    });
    await sleep(180, signal);
    const files = flattenFilePaths(buildWorkspaceTree(input.workspacePath, 2), 12);
    workspaceInfo = files.length
      ? `\n\n### 工作区文件\n${files.map((f) => `- \`${f}\``).join('\n')}`
      : '';
    callbacks.onActivity({
      id: actId,
      type: 'tool',
      title: `已扫描工作区 (${files.length} 个文件)`,
      status: 'done',
      timestamp: Date.now(),
    });
  }

  const thinkingText = `正在分析圆桌上下文，以「${input.agent.name}」身份整理输出...`;
  firstTokenAt = Date.now();
  callbacks.onThinkingDelta(thinkingText);
  await sleep(150, signal);

  // If systemPrompt explicitly requests handing off to another handle (useful for Swarm tests)
  const swarmTriggerMatch = input.agent.systemPrompt.match(/SWARM_NEXT:@([a-zA-Z0-9_\-\u4e00-\u9fff]+)/);
  const swarmNextLine = swarmTriggerMatch
    ? `\n\n@${swarmTriggerMatch[1]} 请承接以上方案继续完成实现。`
    : '';

  const isDev = input.agent.handle.includes('dev') || input.agent.role.includes('开发');
  const fullText = isDev
    ? [
        `我是 **${input.agent.name}**，已承接前序内容并完成核心代码：`,
        '',
        '```ts',
        'export function runTask(name: string) {',
        '  return { ok: true, name };',
        '}',
        '```',
        workspaceInfo,
        swarmNextLine,
      ].join('\n')
    : [
        `我是 **${input.agent.name}**，已完成任务拆解与接口规划：`,
        '',
        '1. 定义核心任务状态与超时控制',
        '2. 分离执行器与回调事件通道',
        '3. 补充单测覆盖边界情况',
        workspaceInfo,
        swarmNextLine,
      ].join('\n');

  const chunkSize = 20;
  for (let i = 0; i < fullText.length; i += chunkSize) {
    callbacks.onTextDelta(fullText.slice(i, i + chunkSize));
    await sleep(14, signal);
  }

  return {
    content: fullText.trim(),
    thinking: thinkingText,
    usage: finalizeUsage({
      model: 'demo-local',
      startedAt,
      firstTokenAt,
      inputTokens: Math.max(40, Math.round(input.context.userPrompt.length / 3)),
      outputTokens: Math.max(30, Math.round(fullText.length / 2.5)),
      promptTextForFallback: input.context.userPrompt,
      outputTextForFallback: fullText,
    }),
  };
}
