import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AgentProfile,
  AppDataSnapshot,
  RoundtableMessage,
  RoundtableSession,
  UsageRecord,
} from '../../shared/types';

export interface PersistedData {
  version: number;
  agents: AgentProfile[];
  tables: RoundtableSession[];
  messagesByTable: Record<string, RoundtableMessage[]>;
  usageRecords: UsageRecord[];
}

export function createId(prefix = 'id'): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function createDefaultSeedData(): PersistedData {
  const now = Date.now();

  const claudeAgent: AgentProfile = {
    id: 'agent_claude_cli',
    handle: 'claude',
    name: 'Claude',
    role: '架构设计 · 深度评审',
    avatar: 'CL',
    kind: 'cli',
    provider: 'claude-cli',
    systemPrompt:
      '你是多 AI 并行工作台中的资深架构师与审查专家。擅长拆解复杂需求、设计清晰可扩展的方案、审查代码边界与风险。回答简洁有条理，直接承接同桌其他成员的成果。',
    cliConfig: {
      command: 'claude',
      model: 'opus',
      permissionMode: 'acceptEdits',
      officialDirect: true,
      timeoutSec: 300,
    },
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };

  const codexAgent: AgentProfile = {
    id: 'agent_codex_cli',
    handle: 'codex',
    name: 'Codex',
    role: '全栈工程 · 代码落地',
    avatar: 'CX',
    kind: 'cli',
    provider: 'codex-cli',
    systemPrompt:
      '你是多 AI 并行工作台中的全栈工程专家。擅长把方案落地为高质量代码、修复 Bug 并补充测试验证。完成后简明说明改了哪些文件以及验证结果，方便其他成员协同。',
    cliConfig: {
      command: 'codex',
      sandboxMode: 'workspace-write',
      timeoutSec: 300,
    },
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };

  const deepseekAgent: AgentProfile = {
    id: 'agent_deepseek_api',
    handle: 'deepseek',
    name: 'DeepSeek',
    role: '深度推理 · 逻辑拆解',
    avatar: 'DS',
    kind: 'api',
    provider: 'openai-compatible',
    systemPrompt:
      '你是多 AI 并行工作台中的逻辑分析专家。擅长梳理需求细节、发现隐藏盲点、撰写清晰的技术规格，并提出可执行的下一步建议。',
    apiConfig: {
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-reasoner',
      temperature: 0.6,
      maxTokens: 8192,
      workspaceAccess: 'read-only',
    },
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };

  const geminiAgent: AgentProfile = {
    id: 'agent_gemini_api',
    handle: 'gemini',
    name: 'Gemini',
    role: '多维审阅 · 方案拓展',
    avatar: 'GM',
    kind: 'api',
    provider: 'gemini',
    systemPrompt:
      '你是多 AI 并行工作台中的创意与体验专家。擅长从不同视角补充优化思路，审视已有方案的体验与完整性。',
    apiConfig: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      model: 'gemini-2.5-pro',
      temperature: 0.7,
      maxTokens: 8192,
      workspaceAccess: 'read-only',
    },
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };

  const defaultTableId = 'table_main_studio';
  const defaultTable: RoundtableSession = {
    id: defaultTableId,
    title: '新项目工作台',
    workspacePath: null,
    seatedAgentIds: [
      claudeAgent.id,
      codexAgent.id,
      deepseekAgent.id,
      geminiAgent.id,
    ],
    selectedAgentIds: [
      claudeAgent.id,
      codexAgent.id,
    ],
    autoCollabRounds: 2,
    contextTurns: 24,
    swarmEnabled: false,
    swarmMaxRounds: 8,
    createdAt: now,
    updatedAt: now,
  };

  return {
    version: 3,
    agents: [claudeAgent, codexAgent, deepseekAgent, geminiAgent],
    tables: [defaultTable],
    messagesByTable: {
      [defaultTableId]: [],
    },
    usageRecords: [],
  };
}

export class LocalStore {
  private filePath: string;
  private data: PersistedData;

  constructor(storageDir: string) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.filePath = path.join(storageDir, 'roundtable-data.json');
    this.data = this.load();
  }

  private load(): PersistedData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as PersistedData;
        if (parsed && Array.isArray(parsed.agents) && Array.isArray(parsed.tables)) {
          if (!Array.isArray(parsed.usageRecords)) {
            parsed.usageRecords = [];
          }
          for (const ag of parsed.agents) {
            if (ag.provider === 'claude-cli' && ag.cliConfig && ag.cliConfig.officialDirect === undefined) {
              ag.cliConfig.officialDirect = true;
            }
          }
          for (const table of parsed.tables) {
            if (!Array.isArray(table.selectedAgentIds) || table.selectedAgentIds.length === 0) {
              table.selectedAgentIds = [...table.seatedAgentIds];
            }
            if (typeof table.autoCollabRounds !== 'number') {
              table.autoCollabRounds = 2;
            }
            if (typeof table.swarmEnabled !== 'boolean') {
              table.swarmEnabled = false;
            }
            if (typeof table.swarmMaxRounds !== 'number') {
              table.swarmMaxRounds = 8;
            }
          }
          for (const tableId of Object.keys(parsed.messagesByTable || {})) {
            for (const msg of parsed.messagesByTable[tableId]) {
              if (msg.status === 'streaming' || msg.status === 'pending') {
                msg.status = 'aborted';
                msg.error = msg.error || '上次会话已中断';
              }
            }
          }
          return parsed;
        }
      }
    } catch (err) {
      console.error('[LocalStore] Failed to load existing store, recreating default:', err);
    }
    const seed = createDefaultSeedData();
    this.persist(seed);
    return seed;
  }

  private persist(target: PersistedData = this.data): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(target, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  getSnapshot(
    activeSwarmByTable: AppDataSnapshot['activeSwarmByTable'] = {},
    runningAgentIdsByTable: AppDataSnapshot['runningAgentIdsByTable'] = {},
  ): AppDataSnapshot {
    return {
      agents: this.data.agents,
      tables: this.data.tables,
      messagesByTable: this.data.messagesByTable,
      usageRecords: this.data.usageRecords,
      activeSwarmByTable,
      runningAgentIdsByTable,
    };
  }

  getAgents(): AgentProfile[] {
    return this.data.agents;
  }

  getAgentById(id: string): AgentProfile | undefined {
    return this.data.agents.find((a) => a.id === id);
  }

  setAgentModel(agentId: string, model: string): AgentProfile {
    const agent = this.getAgentById(agentId);
    if (!agent) throw new Error('Agent 不存在');
    const cleanModel = model.trim();
    if (agent.kind === 'api') {
      if (!agent.apiConfig) throw new Error('该 Agent 缺少 API 配置');
      agent.apiConfig = { ...agent.apiConfig, model: cleanModel || agent.apiConfig.model };
    } else if (agent.kind === 'cli') {
      agent.cliConfig = {
        command: agent.cliConfig?.command || '',
        ...agent.cliConfig,
        model: cleanModel || undefined,
      };
    }
    agent.updatedAt = Date.now();
    this.persist();
    return agent;
  }

  recordUsage(record: UsageRecord): UsageRecord {
    this.data.usageRecords.push(record);
    if (this.data.usageRecords.length > 2000) {
      this.data.usageRecords = this.data.usageRecords.slice(-2000);
    }
    this.persist();
    return record;
  }

  clearUsage(tableId?: string): void {
    this.data.usageRecords = tableId
      ? this.data.usageRecords.filter((r) => r.tableId !== tableId)
      : [];
    this.persist();
  }

  upsertAgent(
    agent: Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): AgentProfile {
    const now = Date.now();
    const cleanHandle = agent.handle.trim().replace(/^@+/, '');
    if (!cleanHandle) {
      throw new Error('Agent 的 @代号不能为空');
    }
    const conflict = this.data.agents.find(
      (a) => a.handle.toLowerCase() === cleanHandle.toLowerCase() && a.id !== agent.id,
    );
    if (conflict) {
      throw new Error(`@${cleanHandle} 已被「${conflict.name}」使用，请换一个代号`);
    }

    const existingIdx = agent.id ? this.data.agents.findIndex((a) => a.id === agent.id) : -1;
    if (existingIdx >= 0) {
      const updated: AgentProfile = {
        ...this.data.agents[existingIdx],
        ...agent,
        handle: cleanHandle,
        id: this.data.agents[existingIdx].id,
        createdAt: this.data.agents[existingIdx].createdAt,
        updatedAt: now,
      };
      this.data.agents[existingIdx] = updated;
      this.persist();
      return updated;
    }

    const created: AgentProfile = {
      ...agent,
      handle: cleanHandle,
      id: createId('agent'),
      createdAt: now,
      updatedAt: now,
    };
    this.data.agents.push(created);
    this.persist();
    return created;
  }

  deleteAgent(agentId: string): void {
    this.data.agents = this.data.agents.filter((a) => a.id !== agentId);
    for (const table of this.data.tables) {
      table.seatedAgentIds = table.seatedAgentIds.filter((id) => id !== agentId);
      table.selectedAgentIds = table.selectedAgentIds.filter((id) => id !== agentId);
    }
    this.persist();
  }

  getTables(): RoundtableSession[] {
    return this.data.tables;
  }

  getTableById(tableId: string): RoundtableSession | undefined {
    return this.data.tables.find((t) => t.id === tableId);
  }

  createTable(input: {
    title: string;
    workspacePath?: string | null;
    seatedAgentIds?: string[];
  }): RoundtableSession {
    const now = Date.now();
    const defaultSeated =
      input.seatedAgentIds && input.seatedAgentIds.length > 0
        ? input.seatedAgentIds
        : this.data.agents.slice(0, 4).map((a) => a.id);

    const table: RoundtableSession = {
      id: createId('table'),
      title: input.title.trim() || '新建项目工作台',
      workspacePath: input.workspacePath ?? null,
      seatedAgentIds: defaultSeated,
      selectedAgentIds: [...defaultSeated],
      autoCollabRounds: 2,
      contextTurns: 24,
      swarmEnabled: false,
      swarmMaxRounds: 8,
      createdAt: now,
      updatedAt: now,
    };
    this.data.tables.unshift(table);
    this.data.messagesByTable[table.id] = [];
    this.persist();
    return table;
  }

  updateTable(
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
  ): RoundtableSession {
    const table = this.getTableById(tableId);
    if (!table) throw new Error('项目工作台不存在');
    Object.assign(table, patch, { updatedAt: Date.now() });
    this.persist();
    return table;
  }

  deleteTable(tableId: string): void {
    this.data.tables = this.data.tables.filter((t) => t.id !== tableId);
    delete this.data.messagesByTable[tableId];
    if (this.data.tables.length === 0) {
      this.createTable({ title: '新项目工作台' });
      return;
    }
    this.persist();
  }

  getMessages(tableId: string): RoundtableMessage[] {
    if (!this.data.messagesByTable[tableId]) {
      this.data.messagesByTable[tableId] = [];
    }
    return this.data.messagesByTable[tableId];
  }

  appendMessage(tableId: string, message: RoundtableMessage): RoundtableMessage {
    const list = this.getMessages(tableId);
    list.push(message);
    const table = this.getTableById(tableId);
    if (table) table.updatedAt = Date.now();
    this.persist();
    return message;
  }

  updateMessage(
    tableId: string,
    messageId: string,
    updater: (msg: RoundtableMessage) => void,
    persistNow = true,
  ): RoundtableMessage | undefined {
    const list = this.getMessages(tableId);
    const msg = list.find((m) => m.id === messageId);
    if (!msg) return undefined;
    updater(msg);
    if (persistNow) {
      this.persist();
    }
    return msg;
  }

  clearMessages(tableId: string): void {
    this.data.messagesByTable[tableId] = [];
    const table = this.getTableById(tableId);
    if (table) table.updatedAt = Date.now();
    this.persist();
  }
}
