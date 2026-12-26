import { extractAgentSwarmMentions, parseMentionDispatch } from '../../shared/mentions';
import { getAgentShortModelLabel } from '../../shared/models';
import type {
  AgentProfile,
  HandoffPayload,
  MessageActivity,
  OrchestratorEvent,
  RoundtableMessage,
  RoundtableSession,
  SendMessagePayload,
  SwarmMemberState,
  SwarmRunState,
  UsageRecord,
} from '../../shared/types';
import { executeAgent } from './providers';
import type { CompiledContext } from './providers/types';
import { createId, LocalStore } from './store';
import { readWorkspaceFile } from './workspace';

function getModelLabel(agent: AgentProfile): string {
  if (agent.kind === 'api') {
    return agent.apiConfig?.model || agent.provider;
  }
  if (agent.kind === 'cli') {
    const short = agent.cliConfig?.model?.trim();
    if (agent.provider === 'claude-cli') return short ? `claude · ${short}` : 'claude-cli';
    if (agent.provider === 'codex-cli') return short ? `codex · ${short}` : 'codex-cli';
    if (agent.provider === 'gemini-cli') return short ? `gemini · ${short}` : 'gemini-cli';
    return agent.cliConfig?.command || 'custom-cli';
  }
  return 'demo-local';
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n...（前文较长，已截断 ${text.length - maxLen} 字）`;
}

export function compileRoundtableContext(params: {
  table: RoundtableSession;
  agent: AgentProfile;
  seatedAgents: AgentProfile[];
  messages: RoundtableMessage[];
  currentTaskPrompt: string;
  attachedFiles?: string[];
  handoffInfo?: { fromAgentLabel: string; fromContent: string; note: string };
  swarmInfo?: {
    round: number;
    maxRounds: number;
    isCoordinatorKickoff?: boolean;
    wokenBy?: string;
  };
}): CompiledContext {
  const {
    table,
    agent,
    seatedAgents,
    messages,
    currentTaskPrompt,
    attachedFiles,
    handoffInfo,
    swarmInfo,
  } = params;

  const teammateLines = seatedAgents.map((a) => {
    const selfMark = a.id === agent.id ? '（你自己）' : '';
    const modelStr = getAgentShortModelLabel(a);
    return `- @${a.handle} · ${a.name}${selfMark} [${modelStr}]：${a.role || '协作者'}`;
  });

  const systemParts: string[] = [
    `你正在参与「RoundTable 多 AI 并行协作工作台」。你的代号是 @${agent.handle}，名字是「${agent.name}」，角色：${agent.role || '协作者'}。`,
    '',
    '### 你的专属角色设定',
    agent.systemPrompt.trim() || '认真专业地完成任务。',
    '',
    '### 同桌成员名册',
    teammateLines.join('\n') || `- @${agent.handle} · ${agent.name}（你自己）`,
  ];

  if (table.workspacePath) {
    const accessHint =
      agent.kind === 'cli'
        ? '你正运行在该本地项目目录下，可直接查看和修改项目文件。'
        : agent.apiConfig?.workspaceAccess === 'read-write'
          ? '你拥有该项目的读写工具权限（list_files / read_file / search_files / write_file）。'
          : agent.apiConfig?.workspaceAccess === 'read-only'
            ? '你拥有该项目的只读工具权限（list_files / read_file / search_files）。'
            : '请基于上下文与附加文件内容作答。';
    systemParts.push('', '### 绑定项目目录', `目录路径：${table.workspacePath}`, accessHint);
  }

  if (swarmInfo) {
    systemParts.push(
      '',
      `### Swarm 自主协同协议（第 ${swarmInfo.round}/${swarmInfo.maxRounds} 轮）`,
      '1. 同桌成员共享同一上下文；你可以承接他人成果，也可主动分配子任务或请求审查。',
      '2. 如需唤醒其他成员继续推进、并行分工或审查，直接在正文中写 `@代号`（或 `@all`）。',
      '3. 任务彻底完成且无需他人继续时，直接给出最终总结，不要再 `@` 其他成员。',
    );
    if (swarmInfo.isCoordinatorKickoff) {
      systemParts.push(
        '4. 你当前作为协调者：请先拆解目标，再用 `@代号` 把子任务派发给最合适的同桌成员。',
      );
    }
  } else {
    systemParts.push(
      '',
      '### 协作规范',
      '1. 仔细查看上方其他成员已完成的成果，避免重复劳动，直接推进项目。',
      '2. 直接以你的身份输出内容，不要在开头自己添加 `[@handle]:` 前缀。',
    );
  }

  const systemPrompt = systemParts.join('\n');
  const userSections: string[] = [];

  const maxTurns = Math.max(4, Math.min(table.contextTurns || 24, 60));
  const completedHistory = messages
    .filter((m) => m.content.trim().length > 0 && m.status !== 'pending' && m.status !== 'streaming')
    .slice(-maxTurns);

  if (completedHistory.length > 0) {
    const transcriptLines = completedHistory.map((m, idx) => {
      const isRecent = idx >= completedHistory.length - 8;
      const maxLen = isRecent ? 8000 : 1800;
      if (m.senderType === 'user') {
        return `**[主持人 (用户)]**:\n${truncateText(m.content, maxLen)}`;
      }
      const snap = m.agentSnapshot;
      const isSelf = m.agentId === agent.id;
      const label = snap
        ? `@${snap.handle} · ${snap.name}${isSelf ? ' (你)' : ''}`
        : 'AI 成员';
      const handoffTag = m.handoffNote ? ` [${m.handoffNote}]` : '';
      return `**[${label}]**${handoffTag}:\n${truncateText(m.content, maxLen)}`;
    });
    userSections.push(`## 同桌共享进展记录\n${transcriptLines.join('\n\n---\n\n')}`);
  }

  if (attachedFiles && attachedFiles.length > 0 && table.workspacePath) {
    const fileBlocks: string[] = [];
    for (const relPath of attachedFiles.slice(0, 8)) {
      try {
        const res = readWorkspaceFile(table.workspacePath, relPath);
        fileBlocks.push(
          `### 附加文件: \`${relPath}\`${res.truncated ? ' (已截断)' : ''}\n\`\`\`\n${truncateText(res.content, 12000)}\n\`\`\``,
        );
      } catch (err) {
        fileBlocks.push(
          `### 附加文件: \`${relPath}\`\n（读取失败：${err instanceof Error ? err.message : String(err)}）`,
        );
      }
    }
    if (fileBlocks.length > 0) {
      userSections.push(`## 本次附加文件\n${fileBlocks.join('\n\n')}`);
    }
  }

  const taskLines: string[] = [`## 当前轮到你（@${agent.handle} · ${agent.name}）的任务`];
  if (handoffInfo) {
    taskLines.push(`- **交接来源**：${handoffInfo.fromAgentLabel}`);
    taskLines.push(`- **交接说明**：${handoffInfo.note}`);
    taskLines.push(`- **前序产出摘要**：\n${truncateText(handoffInfo.fromContent, 3200)}`);
  } else if (swarmInfo?.wokenBy) {
    taskLines.push(`- **Swarm 唤醒来源**：${swarmInfo.wokenBy} @ 了你`);
    taskLines.push(`- **项目目标**：${currentTaskPrompt}`);
  } else {
    taskLines.push(currentTaskPrompt);
  }

  userSections.push(taskLines.join('\n'));

  const userPrompt = userSections.join('\n\n');
  const cliPrompt = `${systemPrompt}\n\n==============================\n\n${userPrompt}`;

  return { systemPrompt, userPrompt, cliPrompt };
}

export class RoundtableOrchestrator {
  private store: LocalStore;
  private emitEvent: (event: OrchestratorEvent) => void;
  private activeControllers = new Map<string, Map<string, AbortController>>();
  private activeSwarms = new Map<string, SwarmRunState>();

  constructor(store: LocalStore, emitEvent: (event: OrchestratorEvent) => void) {
    this.store = store;
    this.emitEvent = emitEvent;
  }

  getActiveSwarmMap(): Record<string, SwarmRunState | null> {
    const out: Record<string, SwarmRunState | null> = {};
    for (const [tableId, swarm] of this.activeSwarms.entries()) {
      out[tableId] = swarm;
    }
    return out;
  }

  getRunningAgentIdsMap(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [tableId, map] of this.activeControllers.entries()) {
      if (map.size > 0) out[tableId] = Array.from(map.keys());
    }
    return out;
  }

  getRunningAgentIds(tableId: string): string[] {
    const map = this.activeControllers.get(tableId);
    return map ? Array.from(map.keys()) : [];
  }

  isTableRunning(tableId: string): boolean {
    const map = this.activeControllers.get(tableId);
    return Boolean(map && map.size > 0);
  }

  private getTableControllerMap(tableId: string): Map<string, AbortController> {
    let map = this.activeControllers.get(tableId);
    if (!map) {
      map = new Map();
      this.activeControllers.set(tableId, map);
    }
    return map;
  }

  private broadcastSwarm(tableId: string, swarm: SwarmRunState | null): void {
    if (swarm) {
      this.activeSwarms.set(tableId, swarm);
    } else {
      this.activeSwarms.delete(tableId);
    }
    this.emitEvent({
      type: 'swarm-updated',
      tableId,
      swarm: swarm
        ? {
            ...swarm,
            memberStates: { ...swarm.memberStates },
            pendingQueue: [...swarm.pendingQueue],
          }
        : null,
      runningAgentIds: this.getRunningAgentIds(tableId),
    });
  }

  private ensureAgentsSeated(tableId: string, agentIds: string[]): void {
    const table = this.store.getTableById(tableId);
    if (!table) return;
    const missing = agentIds.filter((id) => !table.seatedAgentIds.includes(id));
    if (missing.length > 0) {
      this.store.updateTable(tableId, {
        seatedAgentIds: [...table.seatedAgentIds, ...missing],
      });
    }
  }

  async sendMessage(payload: SendMessagePayload): Promise<{
    userMessage: RoundtableMessage;
    dispatchedAgentIds: string[];
  }> {
    const table = this.store.getTableById(payload.tableId);
    if (!table) throw new Error('工作台不存在');

    const rawContent = payload.content.trim();
    if (!rawContent) throw new Error('消息内容不能为空');

    const allAgents = this.store.getAgents();
    const parsed = parseMentionDispatch(rawContent, allAgents, table.seatedAgentIds);
    const useSwarm = Boolean(payload.swarmMode || table.swarmEnabled || parsed.isSwarmCommand);

    if (!useSwarm && this.isTableRunning(payload.tableId)) {
      throw new Error('当前仍有成员正在执行，请等待完成或先点击停止。');
    }

    const activePoolIds =
      table.selectedAgentIds && table.selectedAgentIds.length > 0
        ? table.selectedAgentIds.filter((id) => Boolean(this.store.getAgentById(id)))
        : table.seatedAgentIds.filter((id) => Boolean(this.store.getAgentById(id)));

    let targetIds: string[] = [];
    let implicitParallel = false;

    if (payload.targetAgentIds && payload.targetAgentIds.length > 0) {
      targetIds = payload.targetAgentIds.filter((id) => Boolean(this.store.getAgentById(id)));
    } else if (parsed.agentIds.length > 0) {
      targetIds = parsed.agentIds;
    } else if (activePoolIds.length > 0) {
      targetIds = activePoolIds;
      implicitParallel = true;
    }

    const uniqueTargets = Array.from(new Set(targetIds));
    if (uniqueTargets.length > 0) {
      this.ensureAgentsSeated(payload.tableId, uniqueTargets);
    }

    const userMessage: RoundtableMessage = {
      id: createId('msg'),
      tableId: payload.tableId,
      senderType: 'user',
      content: rawContent,
      activities: [],
      mentionedAgentIds: uniqueTargets,
      attachedFiles: payload.attachedFiles?.length ? payload.attachedFiles : undefined,
      status: 'completed',
      createdAt: Date.now(),
      completedAt: Date.now(),
    };

    this.store.appendMessage(payload.tableId, userMessage);
    this.emitEvent({
      type: 'message-created',
      tableId: payload.tableId,
      message: userMessage,
    });

    if (uniqueTargets.length === 0) {
      return { userMessage, dispatchedAgentIds: [] };
    }

    if (useSwarm) {
      const updatedTable = this.store.getTableById(payload.tableId)!;
      const maxRounds = Math.max(2, Math.min(updatedTable.swarmMaxRounds || 8, 20));
      const existingSwarm = this.activeSwarms.get(payload.tableId);

      const memberStates: Record<string, SwarmMemberState> = {};
      for (const sid of updatedTable.seatedAgentIds) {
        memberStates[sid] = this.getTableControllerMap(payload.tableId).has(sid)
          ? 'working'
          : 'waiting';
      }

      const swarmState: SwarmRunState =
        existingSwarm && existingSwarm.status === 'running'
          ? {
              ...existingSwarm,
              goal: parsed.cleanedPrompt || rawContent,
              memberStates: { ...memberStates, ...existingSwarm.memberStates },
            }
          : {
              id: createId('swarm'),
              tableId: payload.tableId,
              status: 'running',
              round: 1,
              maxRounds,
              goal: parsed.cleanedPrompt || rawContent,
              memberStates,
              pendingQueue: [],
              startedAt: Date.now(),
            };

      this.broadcastSwarm(payload.tableId, swarmState);

      for (const agentId of uniqueTargets) {
        void this.runSwarmWorker({
          tableId: payload.tableId,
          swarmId: swarmState.id,
          agentId,
          prompt: parsed.cleanedPrompt || rawContent,
          attachedFiles: payload.attachedFiles,
          isCoordinatorKickoff: uniqueTargets.length === 1,
        });
      }
      return { userMessage, dispatchedAgentIds: uniqueTargets };
    }

    if (uniqueTargets.length >= 2 || parsed.isAllMention || implicitParallel) {
      const totalRounds =
        uniqueTargets.length >= 2
          ? Math.max(1, Math.min(payload.autoCollabRounds ?? table.autoCollabRounds ?? 2, 4))
          : 1;
      void this.runParallelCollabRounds({
        tableId: payload.tableId,
        agentIds: uniqueTargets,
        originPrompt: parsed.cleanedPrompt || rawContent,
        attachedFiles: payload.attachedFiles,
        totalRounds,
      });
      return { userMessage, dispatchedAgentIds: uniqueTargets };
    }

    const singleAgent = this.store.getAgentById(uniqueTargets[0]);
    if (singleAgent) {
      void this.executeSingleTurn({
        tableId: payload.tableId,
        agent: singleAgent,
        currentTaskPrompt: parsed.cleanedPrompt || rawContent,
        attachedFiles: payload.attachedFiles,
      });
    }

    return { userMessage, dispatchedAgentIds: uniqueTargets };
  }

  private async runParallelCollabRounds(params: {
    tableId: string;
    agentIds: string[];
    originPrompt: string;
    attachedFiles?: string[];
    totalRounds: number;
    startRound?: number;
    roundInstruction?: string;
  }): Promise<void> {
    const startRound = params.startRound ?? 1;
    const endRound = startRound + params.totalRounds - 1;
    const runId = createId('swarm');

    const initStates: Record<string, SwarmMemberState> = {};
    for (const id of params.agentIds) initStates[id] = 'working';

    const swarmState: SwarmRunState = {
      id: runId,
      tableId: params.tableId,
      status: 'running',
      round: startRound,
      maxRounds: endRound,
      goal: params.originPrompt,
      memberStates: initStates,
      pendingQueue: [],
      startedAt: Date.now(),
    };
    this.broadcastSwarm(params.tableId, swarmState);

    for (let round = startRound; round <= endRound; round++) {
      const currentSwarm = this.activeSwarms.get(params.tableId);
      if (!currentSwarm || currentSwarm.id !== runId || currentSwarm.status === 'aborted') {
        return;
      }

      currentSwarm.round = round;
      for (const id of params.agentIds) currentSwarm.memberStates[id] = 'working';
      this.broadcastSwarm(params.tableId, currentSwarm);

      const roundPrompt =
        round === 1 && !params.roundInstruction
          ? `${params.originPrompt}\n\n（并行协作第 1/${endRound} 轮：同桌多位成员正在并行推进此项目，请充分发挥你的优势给出方案或直接实现。）`
          : params.roundInstruction
            ? `${params.roundInstruction}\n\n原始项目目标：${params.originPrompt}\n（请结合上方其他成员已经产出的内容和文件改动，查漏补缺并推进项目。）`
            : `【自动互看协作 · 第 ${round}/${endRound} 轮】\n原始项目目标：${params.originPrompt}\n\n你现在可以看到上方同桌其他成员前一轮的完整产出。请：\n1. 吸收他人已经做好的成果，避免重复；\n2. 指出并修正方案或代码中的盲点与冲突；\n3. 补充你擅长维度的实现细节或整合收尾，推动项目完成。`;

      const tasks = params.agentIds.map(async (agentId) => {
        const agent = this.store.getAgentById(agentId);
        if (!agent) return 'error' as const;
        const res = await this.executeSingleTurn({
          tableId: params.tableId,
          agent,
          currentTaskPrompt: roundPrompt,
          attachedFiles: round === 1 ? params.attachedFiles : undefined,
          handoffNote:
            endRound > 1 || round > 1
              ? `并行互看协作 · 第 ${round}/${endRound} 轮`
              : undefined,
          swarmRunId: runId,
          swarmRound: round,
        });
        const latest = this.activeSwarms.get(params.tableId);
        if (latest && latest.id === runId) {
          latest.memberStates[agentId] =
            res.status === 'completed' ? 'done' : res.status === 'error' ? 'error' : 'waiting';
          this.broadcastSwarm(params.tableId, latest);
        }
        return res.status;
      });

      const outcomes = await Promise.all(tasks);
      const anyCompleted = outcomes.some((s) => s === 'completed');
      const allAborted = outcomes.every((s) => s === 'aborted');

      const afterRound = this.activeSwarms.get(params.tableId);
      if (!afterRound || afterRound.id !== runId || afterRound.status === 'aborted' || allAborted || !anyCompleted) {
        if (afterRound && afterRound.id === runId) {
          afterRound.status = 'settled';
          this.broadcastSwarm(params.tableId, afterRound);
        }
        return;
      }

      if (afterRound.status === 'paused' && round < endRound) {
        return;
      }
    }

    const doneSwarm = this.activeSwarms.get(params.tableId);
    if (doneSwarm && doneSwarm.id === runId) {
      doneSwarm.status = 'settled';
      this.broadcastSwarm(params.tableId, doneSwarm);
    }
  }

  async nextCollabRound(tableId: string, instruction?: string): Promise<void> {
    const table = this.store.getTableById(tableId);
    if (!table) throw new Error('工作台不存在');
    if (this.isTableRunning(tableId)) throw new Error('当前仍有成员正在执行中');

    const activeIds =
      table.selectedAgentIds && table.selectedAgentIds.length > 0
        ? table.selectedAgentIds.filter((id) => Boolean(this.store.getAgentById(id)))
        : table.seatedAgentIds.filter((id) => Boolean(this.store.getAgentById(id)));

    if (activeIds.length === 0) throw new Error('请至少勾选一位成员');

    const msgs = this.store.getMessages(tableId);
    const lastUser = [...msgs].reverse().find((m) => m.senderType === 'user');
    const originPrompt = lastUser?.content || '基于当前圆桌全部讨论与工作区继续推进项目';
    const maxPriorRound = msgs.reduce((max, m) => Math.max(max, m.swarmRound || 0), 1);

    void this.runParallelCollabRounds({
      tableId,
      agentIds: activeIds,
      originPrompt,
      totalRounds: 1,
      startRound: maxPriorRound + 1,
      roundInstruction: instruction?.trim() || undefined,
    });
  }

  private async runSwarmWorker(params: {
    tableId: string;
    swarmId: string;
    agentId: string;
    prompt: string;
    attachedFiles?: string[];
    isCoordinatorKickoff?: boolean;
    wokenBy?: string;
    handoffFromMessageId?: string;
    handoffNote?: string;
  }): Promise<void> {
    const swarm = this.activeSwarms.get(params.tableId);
    if (!swarm || swarm.id !== params.swarmId || swarm.status === 'aborted') return;

    const agent = this.store.getAgentById(params.agentId);
    if (!agent) return;
    if (this.getTableControllerMap(params.tableId).has(params.agentId)) return;

    swarm.memberStates[params.agentId] = 'working';
    this.broadcastSwarm(params.tableId, swarm);

    const turnResult = await this.executeSingleTurn({
      tableId: params.tableId,
      agent,
      currentTaskPrompt: params.prompt,
      attachedFiles: params.attachedFiles,
      handoffFromMessageId: params.handoffFromMessageId,
      handoffNote: params.handoffNote,
      swarmRunId: swarm.id,
      swarmRound: swarm.round,
      swarmInfo: {
        round: swarm.round,
        maxRounds: swarm.maxRounds,
        isCoordinatorKickoff: params.isCoordinatorKickoff,
        wokenBy: params.wokenBy,
      },
    });

    const latestSwarm = this.activeSwarms.get(params.tableId);
    if (!latestSwarm || latestSwarm.id !== params.swarmId) return;

    latestSwarm.memberStates[params.agentId] =
      turnResult.status === 'completed' ? 'done' : turnResult.status === 'error' ? 'error' : 'waiting';

    if (turnResult.status === 'completed' && turnResult.message && latestSwarm.status !== 'aborted') {
      const table = this.store.getTableById(params.tableId);
      const allAgents = this.store.getAgents();
      const seatedAgents = (table?.seatedAgentIds || [])
        .map((id) => allAgents.find((a) => a.id === id))
        .filter((a): a is AgentProfile => Boolean(a));

      const nextTargets = extractAgentSwarmMentions(
        turnResult.message.content,
        params.agentId,
        seatedAgents,
      );

      if (nextTargets.length > 0 && latestSwarm.round < latestSwarm.maxRounds) {
        const fromLabel = `@${agent.handle} (${agent.name})`;
        if (latestSwarm.status === 'paused') {
          for (const targetId of nextTargets) {
            if (!latestSwarm.pendingQueue.some((q) => q.agentId === targetId)) {
              latestSwarm.pendingQueue.push({
                agentId: targetId,
                fromLabel,
                note: `响应 ${fromLabel} 的协同请求`,
                fromMessageId: turnResult.message.id,
              });
            }
          }
          this.broadcastSwarm(params.tableId, latestSwarm);
          return;
        }

        latestSwarm.round += 1;
        this.broadcastSwarm(params.tableId, latestSwarm);

        for (const targetId of nextTargets) {
          void this.runSwarmWorker({
            tableId: params.tableId,
            swarmId: latestSwarm.id,
            agentId: targetId,
            prompt: latestSwarm.goal,
            wokenBy: fromLabel,
            handoffFromMessageId: turnResult.message.id,
            handoffNote: `Swarm 第 ${latestSwarm.round} 轮 · 来自 ${fromLabel}`,
          });
        }
        return;
      }
    }

    const stillRunning = this.getRunningAgentIds(params.tableId);
    if (stillRunning.length === 0 && latestSwarm.pendingQueue.length === 0 && latestSwarm.status === 'running') {
      latestSwarm.status = 'settled';
    }
    this.broadcastSwarm(params.tableId, latestSwarm);
  }

  pauseSwarm(tableId: string): void {
    const swarm = this.activeSwarms.get(tableId);
    if (!swarm || swarm.status !== 'running') return;
    swarm.status = 'paused';
    this.broadcastSwarm(tableId, swarm);
  }

  resumeSwarm(tableId: string): void {
    const swarm = this.activeSwarms.get(tableId);
    if (!swarm || swarm.status !== 'paused') return;
    swarm.status = 'running';
    const queued = [...swarm.pendingQueue];
    swarm.pendingQueue = [];

    if (queued.length > 0 && swarm.round < swarm.maxRounds) {
      swarm.round += 1;
      this.broadcastSwarm(tableId, swarm);
      for (const item of queued) {
        void this.runSwarmWorker({
          tableId,
          swarmId: swarm.id,
          agentId: item.agentId,
          prompt: swarm.goal,
          wokenBy: item.fromLabel,
          handoffFromMessageId: item.fromMessageId,
          handoffNote: item.note,
        });
      }
      return;
    }

    if (this.getRunningAgentIds(tableId).length === 0) {
      swarm.status = 'settled';
    }
    this.broadcastSwarm(tableId, swarm);
  }

  async handoff(payload: HandoffPayload): Promise<void> {
    const table = this.store.getTableById(payload.tableId);
    if (!table) throw new Error('工作台不存在');

    const toAgent = this.store.getAgentById(payload.toAgentId);
    if (!toAgent) throw new Error('目标接力成员不存在');

    if (this.getTableControllerMap(payload.tableId).has(toAgent.id)) {
      throw new Error(`@${toAgent.handle} 当前正在执行任务`);
    }

    const sourceMsg = this.store.getMessages(payload.tableId).find((m) => m.id === payload.fromMessageId);
    if (!sourceMsg) throw new Error('找不到要交接的来源消息');

    this.ensureAgentsSeated(payload.tableId, [toAgent.id]);

    const fromLabel =
      sourceMsg.senderType === 'user'
        ? '主持人 (用户)'
        : sourceMsg.agentSnapshot
          ? `@${sourceMsg.agentSnapshot.handle} · ${sourceMsg.agentSnapshot.name}`
          : '上一位成员';

    const note =
      payload.handoffNote.trim() || `请承接 ${fromLabel} 的最新结果继续推进任务。`;

    void this.executeSingleTurn({
      tableId: payload.tableId,
      agent: toAgent,
      currentTaskPrompt: note,
      attachedFiles: payload.attachedFiles,
      handoffFromMessageId: sourceMsg.id,
      handoffNote: note,
      handoffInfo: {
        fromAgentLabel: fromLabel,
        fromContent: sourceMsg.content,
        note,
      },
    });
  }

  stopAgentRun(tableId: string, agentId: string): void {
    const map = this.activeControllers.get(tableId);
    const controller = map?.get(agentId);
    if (controller) {
      controller.abort();
      map!.delete(agentId);
    }
    const swarm = this.activeSwarms.get(tableId);
    if (swarm) {
      swarm.memberStates[agentId] = 'waiting';
      this.broadcastSwarm(tableId, swarm);
    } else {
      this.emitEvent({
        type: 'swarm-updated',
        tableId,
        swarm: null,
        runningAgentIds: this.getRunningAgentIds(tableId),
      });
    }
  }

  stopTableRun(tableId: string): void {
    const map = this.activeControllers.get(tableId);
    if (map) {
      for (const controller of map.values()) controller.abort();
      map.clear();
    }
    const swarm = this.activeSwarms.get(tableId);
    if (swarm) {
      swarm.status = 'aborted';
      swarm.pendingQueue = [];
      for (const k of Object.keys(swarm.memberStates)) {
        if (swarm.memberStates[k] === 'working') swarm.memberStates[k] = 'waiting';
      }
      this.broadcastSwarm(tableId, null);
    } else {
      this.emitEvent({
        type: 'swarm-updated',
        tableId,
        swarm: null,
        runningAgentIds: [],
      });
    }
  }

  private async executeSingleTurn(params: {
    tableId: string;
    agent: AgentProfile;
    currentTaskPrompt: string;
    attachedFiles?: string[];
    handoffFromMessageId?: string;
    handoffNote?: string;
    handoffInfo?: { fromAgentLabel: string; fromContent: string; note: string };
    swarmRunId?: string;
    swarmRound?: number;
    swarmInfo?: {
      round: number;
      maxRounds: number;
      isCoordinatorKickoff?: boolean;
      wokenBy?: string;
    };
  }): Promise<{ status: 'completed' | 'aborted' | 'error'; message?: RoundtableMessage }> {
    const table = this.store.getTableById(params.tableId);
    if (!table) return { status: 'error' };

    const allAgents = this.store.getAgents();
    const seatedAgents = table.seatedAgentIds
      .map((id) => allAgents.find((a) => a.id === id))
      .filter((a): a is AgentProfile => Boolean(a));

    const compiled = compileRoundtableContext({
      table,
      agent: params.agent,
      seatedAgents,
      messages: this.store.getMessages(params.tableId),
      currentTaskPrompt: params.currentTaskPrompt,
      attachedFiles: params.attachedFiles,
      handoffInfo: params.handoffInfo,
      swarmInfo: params.swarmInfo,
    });

    const agentMessage: RoundtableMessage = {
      id: createId('msg'),
      tableId: params.tableId,
      senderType: 'agent',
      agentId: params.agent.id,
      agentSnapshot: {
        handle: params.agent.handle,
        name: params.agent.name,
        role: params.agent.role,
        avatar: params.agent.avatar,
        provider: params.agent.provider,
        modelLabel: getModelLabel(params.agent),
      },
      content: '',
      thinking: '',
      activities: [],
      handoffFromMessageId: params.handoffFromMessageId,
      handoffNote: params.handoffNote,
      swarmRunId: params.swarmRunId,
      swarmRound: params.swarmRound,
      status: 'streaming',
      createdAt: Date.now(),
    };

    this.store.appendMessage(params.tableId, agentMessage);
    this.emitEvent({
      type: 'message-created',
      tableId: params.tableId,
      message: agentMessage,
    });

    const controller = new AbortController();
    const tableCtrlMap = this.getTableControllerMap(params.tableId);
    tableCtrlMap.set(params.agent.id, controller);
    this.emitEvent({
      type: 'swarm-updated',
      tableId: params.tableId,
      swarm: this.activeSwarms.get(params.tableId) || null,
      runningAgentIds: this.getRunningAgentIds(params.tableId),
    });

    const upsertActivity = (activity: MessageActivity) => {
      this.store.updateMessage(
        params.tableId,
        agentMessage.id,
        (msg) => {
          const idx = msg.activities.findIndex((a) => a.id === activity.id);
          if (idx >= 0) msg.activities[idx] = { ...msg.activities[idx], ...activity };
          else msg.activities.push(activity);
        },
        false,
      );
      this.emitEvent({
        type: 'activity-upsert',
        tableId: params.tableId,
        messageId: agentMessage.id,
        activity,
      });
    };

    try {
      const result = await executeAgent(
        {
          agent: params.agent,
          context: compiled,
          workspacePath: table.workspacePath,
        },
        {
          onTextDelta: (delta) => {
            this.store.updateMessage(
              params.tableId,
              agentMessage.id,
              (msg) => {
                msg.content += delta;
              },
              false,
            );
            this.emitEvent({
              type: 'message-delta',
              tableId: params.tableId,
              messageId: agentMessage.id,
              delta,
            });
          },
          onThinkingDelta: (delta) => {
            this.store.updateMessage(
              params.tableId,
              agentMessage.id,
              (msg) => {
                msg.thinking = (msg.thinking || '') + delta;
              },
              false,
            );
            this.emitEvent({
              type: 'thinking-delta',
              tableId: params.tableId,
              messageId: agentMessage.id,
              delta,
            });
          },
          onActivity: upsertActivity,
          onTelemetry: (usage) => {
            this.store.updateMessage(
              params.tableId,
              agentMessage.id,
              (msg) => {
                msg.usage = usage;
              },
              false,
            );
            this.emitEvent({
              type: 'message-telemetry',
              tableId: params.tableId,
              messageId: agentMessage.id,
              usage,
            });
          },
        },
        controller.signal,
      );

      const finalized = this.store.updateMessage(
        params.tableId,
        agentMessage.id,
        (msg) => {
          if (!msg.content.trim() && result.content) msg.content = result.content;
          if (!msg.thinking?.trim() && result.thinking) msg.thinking = result.thinking;
          msg.status = 'completed';
          msg.usage = result.usage;
          if (result.usage?.model && msg.agentSnapshot) {
            msg.agentSnapshot.modelLabel = result.usage.model;
          }
          msg.completedAt = Date.now();
        },
        true,
      )!;

      let usageRecord: UsageRecord | undefined;
      if (result.usage) {
        const u = result.usage;
        usageRecord = this.store.recordUsage({
          id: createId('usg'),
          tableId: params.tableId,
          messageId: finalized.id,
          agentId: params.agent.id,
          agentHandle: params.agent.handle,
          agentName: params.agent.name,
          provider: params.agent.provider,
          model: u.model || getModelLabel(params.agent),
          inputTokens: u.inputTokens || 0,
          outputTokens: u.outputTokens || 0,
          cacheReadTokens: u.cacheReadTokens || 0,
          cacheWriteTokens: u.cacheWriteTokens || 0,
          reasoningTokens: u.reasoningTokens || 0,
          totalTokens: u.totalTokens || (u.inputTokens || 0) + (u.outputTokens || 0),
          durationMs: u.durationMs || 0,
          ttftMs: u.ttftMs,
          tokensPerSec: u.tokensPerSec,
          costUsd: u.costUsd,
          estimated: u.estimated,
          timestamp: Date.now(),
        });
      }

      this.emitEvent({
        type: 'message-completed',
        tableId: params.tableId,
        message: finalized,
        usageRecord,
      });
      return { status: 'completed', message: finalized };
    } catch (err) {
      const isAbort =
        controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      const errMsg = err instanceof Error ? err.message : String(err);

      const finalized = this.store.updateMessage(
        params.tableId,
        agentMessage.id,
        (msg) => {
          msg.status = isAbort ? 'aborted' : 'error';
          msg.error = isAbort ? '任务已中止' : errMsg;
          msg.completedAt = Date.now();
        },
        true,
      )!;

      this.emitEvent({
        type: 'message-completed',
        tableId: params.tableId,
        message: finalized,
      });
      return { status: isAbort ? 'aborted' : 'error', message: finalized };
    } finally {
      if (tableCtrlMap.get(params.agent.id) === controller) {
        tableCtrlMap.delete(params.agent.id);
      }
      this.emitEvent({
        type: 'swarm-updated',
        tableId: params.tableId,
        swarm: this.activeSwarms.get(params.tableId) || null,
        runningAgentIds: this.getRunningAgentIds(params.tableId),
      });
    }
  }
}
