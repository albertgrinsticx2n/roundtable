import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Download,
  Folder,
  FolderOpen,
  LayoutGrid,
  List,
  Moon,
  PanelLeft,
  RotateCcw,
  Sun,
} from 'lucide-react';
import type {
  AgentProfile,
  AppDataSnapshot,
  AppUpdateInfo,
  ClaudeAuthStatus,
  CodexAuthStatus,
  OrchestratorEvent,
  RoundtableMessage,
  WorkspaceSummary,
} from '@shared/types';
import { AgentPaneGrid } from './components/AgentPaneGrid';
import { AgentStudioModal } from './components/AgentStudioModal';
import { Composer } from './components/Composer';
import { MessageCard } from './components/MessageCard';
import { Sidebar } from './components/Sidebar';
import { SwarmBanner } from './components/SwarmBanner';
import { UsageModal } from './components/UsageModal';
import { WorkspaceDrawer } from './components/WorkspaceDrawer';
import { formatCompactTokens } from './utils/format';

type ViewMode = 'grid' | 'timeline';

export default function App() {
  const [snapshot, setSnapshot] = useState<AppDataSnapshot | null>(null);
  const [activeTableId, setActiveTableId] = useState('');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const [claudeAuth, setClaudeAuth] = useState<ClaudeAuthStatus | null>(null);
  const [codexAuth, setCodexAuth] = useState<CodexAuthStatus | null>(null);
  const [loggingInClaude, setLoggingInClaude] = useState(false);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('rt_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioInitialAgentId, setStudioInitialAgentId] = useState<string | undefined>(undefined);
  const [usageOpen, setUsageOpen] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);

  const [workspaceSummary, setWorkspaceSummary] = useState<WorkspaceSummary | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const html = document.documentElement;
    if (theme === 'light') {
      html.classList.add('light');
      html.classList.remove('dark');
    } else {
      html.classList.add('dark');
      html.classList.remove('light');
    }
    localStorage.setItem('rt_theme', theme);
  }, [theme]);

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((prev) => (prev === text ? null : prev)), 2800);
  }, []);

  const reloadSnapshot = useCallback(async () => {
    const snap = await window.roundtable.getSnapshot();
    setSnapshot(snap);
    setActiveTableId((prev) => {
      if (prev && snap.tables.some((t) => t.id === prev)) return prev;
      return snap.tables[0]?.id || '';
    });
  }, []);

  const refreshAuthStatuses = useCallback(async () => {
    try {
      const [cl, cx] = await Promise.all([
        window.roundtable.getClaudeAuthStatus(),
        window.roundtable.getCodexAuthStatus(),
      ]);
      setClaudeAuth(cl);
      setCodexAuth(cx);
    } catch {
      // ignore
    }
  }, []);

  const checkUpdates = useCallback(
    async (notifyIfLatest = false) => {
      setCheckingUpdate(true);
      try {
        const info = await window.roundtable.checkForUpdate();
        setUpdateInfo(info);
        if (info.hasUpdate) {
          showToast(info.message);
        } else if (notifyIfLatest) {
          showToast(info.message);
        }
      } catch {
        // ignore
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showToast],
  );

  const refreshWorkspace = useCallback(async (dirPath: string | null) => {
    if (!dirPath) {
      setWorkspaceSummary(null);
      return;
    }
    setWorkspaceLoading(true);
    try {
      setWorkspaceSummary(await window.roundtable.inspectWorkspace(dirPath));
    } catch {
      setWorkspaceSummary(null);
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadSnapshot();
    void refreshAuthStatuses();
    void checkUpdates(false);
    const onFocus = () => void checkUpdates(false);
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => void checkUpdates(false), 30_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [reloadSnapshot, refreshAuthStatuses, checkUpdates]);

  const activeTable = useMemo(
    () => snapshot?.tables.find((t) => t.id === activeTableId) || snapshot?.tables[0] || null,
    [snapshot, activeTableId],
  );

  useEffect(() => {
    setAttachedFiles([]);
    if (activeTable) {
      void refreshWorkspace(activeTable.workspacePath);
    }
  }, [activeTable?.id, activeTable?.workspacePath, refreshWorkspace]);

  useEffect(() => {
    const unsub = window.roundtable.onEvent((event: OrchestratorEvent) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        const tableMsgs = prev.messagesByTable[event.tableId] || [];

        if (event.type === 'message-created') {
          const exists = tableMsgs.some((m) => m.id === event.message.id);
          return {
            ...prev,
            messagesByTable: {
              ...prev.messagesByTable,
              [event.tableId]: exists
                ? tableMsgs.map((m) => (m.id === event.message.id ? event.message : m))
                : [...tableMsgs, event.message],
            },
          };
        }

        if (event.type === 'message-delta') {
          return {
            ...prev,
            messagesByTable: {
              ...prev.messagesByTable,
              [event.tableId]: tableMsgs.map((m) =>
                m.id === event.messageId ? { ...m, content: m.content + event.delta } : m,
              ),
            },
          };
        }

        if (event.type === 'thinking-delta') {
          return {
            ...prev,
            messagesByTable: {
              ...prev.messagesByTable,
              [event.tableId]: tableMsgs.map((m) =>
                m.id === event.messageId
                  ? { ...m, thinking: (m.thinking || '') + event.delta }
                  : m,
              ),
            },
          };
        }

        if (event.type === 'activity-upsert') {
          return {
            ...prev,
            messagesByTable: {
              ...prev.messagesByTable,
              [event.tableId]: tableMsgs.map((m) => {
                if (m.id !== event.messageId) return m;
                const idx = m.activities.findIndex((a) => a.id === event.activity.id);
                const nextActs =
                  idx >= 0
                    ? m.activities.map((a, i) => (i === idx ? { ...a, ...event.activity } : a))
                    : [...m.activities, event.activity];
                return { ...m, activities: nextActs };
              }),
            },
          };
        }

        if (event.type === 'message-telemetry') {
          return {
            ...prev,
            messagesByTable: {
              ...prev.messagesByTable,
              [event.tableId]: tableMsgs.map((m) =>
                m.id === event.messageId ? { ...m, usage: event.usage } : m,
              ),
            },
          };
        }

        if (event.type === 'message-completed') {
          const nextUsage = event.usageRecord
            ? [...prev.usageRecords, event.usageRecord]
            : prev.usageRecords;
          return {
            ...prev,
            usageRecords: nextUsage,
            messagesByTable: {
              ...prev.messagesByTable,
              [event.tableId]: tableMsgs.map((m) =>
                m.id === event.message.id ? event.message : m,
              ),
            },
          };
        }

        if (event.type === 'swarm-updated') {
          return {
            ...prev,
            activeSwarmByTable: {
              ...prev.activeSwarmByTable,
              [event.tableId]: event.swarm,
            },
            runningAgentIdsByTable: {
              ...prev.runningAgentIdsByTable,
              [event.tableId]: event.runningAgentIds,
            },
          };
        }

        return prev;
      });

      if (event.type === 'message-completed') {
        void reloadSnapshot();
        if (activeTable?.id === event.tableId && activeTable.workspacePath) {
          void refreshWorkspace(activeTable.workspacePath);
        }
      }
    });

    return unsub;
  }, [activeTable?.id, activeTable?.workspacePath, refreshWorkspace, reloadSnapshot]);

  const activeMessages: RoundtableMessage[] = useMemo(
    () => (activeTable && snapshot ? snapshot.messagesByTable[activeTable.id] || [] : []),
    [snapshot, activeTable],
  );

  const activeSwarm = useMemo(
    () => (activeTable && snapshot ? snapshot.activeSwarmByTable[activeTable.id] || null : null),
    [snapshot, activeTable],
  );

  const runningAgentIds: string[] = useMemo(
    () => (activeTable && snapshot ? snapshot.runningAgentIdsByTable[activeTable.id] || [] : []),
    [snapshot, activeTable],
  );

  const isTableRunning = useMemo(
    () =>
      runningAgentIds.length > 0 ||
      activeMessages.some((m) => m.status === 'streaming' || m.status === 'pending'),
    [runningAgentIds, activeMessages],
  );

  const seatedAgents: AgentProfile[] = useMemo(() => {
    if (!snapshot || !activeTable) return [];
    return activeTable.seatedAgentIds
      .map((id) => snapshot.agents.find((a) => a.id === id))
      .filter((a): a is AgentProfile => Boolean(a));
  }, [snapshot, activeTable]);

  const selectedAgentIds: string[] = useMemo(() => {
    if (!activeTable) return [];
    return activeTable.selectedAgentIds.length > 0
      ? activeTable.selectedAgentIds
      : activeTable.seatedAgentIds;
  }, [activeTable]);

  const tableUsageStats = useMemo(() => {
    if (!snapshot || !activeTable) return { totalTokens: 0, avgSpeed: 0 };
    const rows = snapshot.usageRecords.filter((r) => r.tableId === activeTable.id);
    let totalTokens = 0;
    let speedSum = 0;
    let speedCount = 0;
    for (const r of rows) {
      totalTokens += r.totalTokens;
      if (r.tokensPerSec) {
        speedSum += r.tokensPerSec;
        speedCount++;
      }
    }
    return { totalTokens, avgSpeed: speedCount > 0 ? speedSum / speedCount : 0 };
  }, [snapshot, activeTable]);

  const hasPreviousAgentOutput = useMemo(
    () => activeMessages.some((m) => m.senderType === 'agent' && m.status === 'completed'),
    [activeMessages],
  );

  const lastMessage = activeMessages[activeMessages.length - 1];
  useEffect(() => {
    if (viewMode === 'timeline') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [viewMode, activeMessages.length, lastMessage?.content.length]);

  const handleSend = async () => {
    if (!activeTable || !composerText.trim()) return;
    const text = composerText;
    const files = [...attachedFiles];
    setComposerText('');
    setAttachedFiles([]);

    try {
      await window.roundtable.sendMessage({
        tableId: activeTable.id,
        content: text,
        swarmMode: Boolean(activeTable.swarmEnabled),
        autoCollabRounds: activeTable.autoCollabRounds ?? 2,
        attachedFiles: files.length > 0 ? files : undefined,
      });
    } catch (err) {
      setComposerText(text);
      showToast(err instanceof Error ? err.message : '发送失败');
    }
  };

  const handleLoginClaude = async () => {
    setLoggingInClaude(true);
    try {
      const res = await window.roundtable.loginClaudeOfficial();
      setClaudeAuth(res.status);
      showToast(res.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoggingInClaude(false);
    }
  };

  const handleToggleSelectAgent = async (agentId: string) => {
    if (!activeTable) return;
    const exists = selectedAgentIds.includes(agentId);
    const next = exists
      ? selectedAgentIds.filter((id) => id !== agentId)
      : [...selectedAgentIds, agentId];
    if (next.length === 0) {
      showToast('至少保留一位勾选成员');
      return;
    }
    await window.roundtable.updateTable(activeTable.id, { selectedAgentIds: next });
    await reloadSnapshot();
  };

  const handleSelectAllToggle = async () => {
    if (!activeTable) return;
    const allIds = seatedAgents.map((a) => a.id);
    const allChecked = selectedAgentIds.length === allIds.length;
    const next = allChecked ? allIds.slice(0, 1) : allIds;
    await window.roundtable.updateTable(activeTable.id, { selectedAgentIds: next });
    await reloadSnapshot();
  };

  const handleSetAgentModel = async (agentId: string, model: string) => {
    const updated = await window.roundtable.setAgentModel(agentId, model);
    await reloadSnapshot();
    showToast(`${updated.name} 已切换模型：${model || 'CLI 默认'}`);
  };

  const handleUpdateClick = async () => {
    const fresh = await window.roundtable.checkForUpdate();
    setUpdateInfo(fresh);
    if (!fresh.hasUpdate) {
      showToast(fresh.message);
      return;
    }
    const res = await window.roundtable.applyUpdateAndRestart(fresh.latestExePath);
    showToast(res.message);
  };

  const handleHandoff = async (fromMessageId: string, toAgentId: string, note: string) => {
    if (!activeTable) return;
    try {
      await window.roundtable.handoff({
        tableId: activeTable.id,
        fromMessageId,
        toAgentId,
        handoffNote: note,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '交接失败');
    }
  };

  const handleCreateTable = async () => {
    const count = (snapshot?.tables.length || 0) + 1;
    const created = await window.roundtable.createTable({ title: `项目工作台 #${count}` });
    await reloadSnapshot();
    setActiveTableId(created.id);
  };

  const handlePickWorkspace = async () => {
    if (!activeTable) return;
    const picked = await window.roundtable.pickWorkspaceDirectory();
    if (!picked) return;
    await window.roundtable.updateTable(activeTable.id, { workspacePath: picked });
    await reloadSnapshot();
    await refreshWorkspace(picked);
  };

  const commitTitleRename = async () => {
    setEditingTitle(false);
    if (!activeTable || !titleDraft.trim() || titleDraft.trim() === activeTable.title) return;
    await window.roundtable.updateTable(activeTable.id, { title: titleDraft.trim() });
    await reloadSnapshot();
  };

  if (!snapshot || !activeTable) {
    return (
      <div className="h-screen flex items-center justify-center bg-[var(--rt-bg)] text-[var(--rt-text-2)] text-[14px]">
        正在加载工作台...
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-[var(--rt-bg)] text-[var(--rt-text)] overflow-hidden">
      {/* Crisp 48px Header Bar */}
      <header className="h-[48px] shrink-0 bg-[var(--rt-panel)] border-b border-[var(--rt-border)] px-3.5 pr-36 flex items-center justify-between gap-3 titlebar-drag select-none">
        <div className="flex items-center gap-2.5 titlebar-no-drag min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="p-1.5 rounded-lg hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
            title="切换侧边栏"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {editingTitle ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void commitTitleRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitTitleRename();
                if (e.key === 'Escape') setEditingTitle(false);
              }}
              className="bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded px-2.5 py-1 text-[14px] text-[var(--rt-text)] outline-none w-44"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setTitleDraft(activeTable.title);
                setEditingTitle(true);
              }}
              className="text-[14.5px] font-semibold text-[var(--rt-text)] truncate max-w-[200px] cursor-pointer"
              title="点击重命名"
            >
              {activeTable.title}
            </button>
          )}

          <div className="ml-2 inline-flex rounded-lg bg-[var(--rt-bg)] border border-[var(--rt-border)] p-0.5 text-[13px]">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                  : 'text-[var(--rt-text-2)] hover:text-[var(--rt-text)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>并行分栏</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('timeline')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md cursor-pointer ${
                viewMode === 'timeline'
                  ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                  : 'text-[var(--rt-text-2)] hover:text-[var(--rt-text)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>全局时间线</span>
            </button>
          </div>
        </div>

        {/* Right Controls (NO font-mono on Chinese text!) */}
        <div className="flex items-center gap-1.5 titlebar-no-drag shrink-0">
          <button
            type="button"
            disabled={checkingUpdate}
            onClick={() => void handleUpdateClick()}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
              updateInfo?.hasUpdate
                ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                : 'bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[var(--rt-text)]'
            }`}
            title={updateInfo?.message || '检查是否有新版本'}
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {updateInfo?.hasUpdate ? `更新 v${updateInfo.latestVersion}` : '检查更新'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setUsageOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[var(--rt-text)] text-[13px] tabular-nums cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5 shrink-0" />
            <span>
              {tableUsageStats.totalTokens > 0
                ? `${formatCompactTokens(tableUsageStats.totalTokens)} tok`
                : '用量统计'}
            </span>
            {tableUsageStats.avgSpeed > 0 && (
              <span>· {tableUsageStats.avgSpeed.toFixed(0)}/s</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeTable.workspacePath) {
                setWorkspaceDrawerOpen((v) => !v);
              } else {
                void handlePickWorkspace();
              }
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] border cursor-pointer max-w-[180px] ${
              workspaceDrawerOpen
                ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] border-transparent font-semibold'
                : 'bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border-[var(--rt-border)] text-[var(--rt-text)]'
            }`}
            title={activeTable.workspacePath || '绑定本地项目文件夹'}
          >
            {activeTable.workspacePath ? (
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">
              {activeTable.workspacePath
                ? activeTable.workspacePath.split(/[\\/]/).filter(Boolean).pop()
                : '项目目录'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="p-1.5 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[var(--rt-text)] cursor-pointer"
            title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {activeMessages.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                await window.roundtable.clearMessages(activeTable.id);
                await reloadSnapshot();
              }}
              className="p-1.5 rounded-lg hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
              title="清空当前对话"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* Main Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {sidebarOpen && (
          <Sidebar
            tables={snapshot.tables}
            activeTableId={activeTable.id}
            agentCount={snapshot.agents.length}
            onSelectTable={(id) => setActiveTableId(id)}
            onCreateTable={() => void handleCreateTable()}
            onDeleteTable={async (id) => {
              await window.roundtable.deleteTable(id);
              await reloadSnapshot();
            }}
            onOpenAgentStudio={() => {
              setStudioInitialAgentId(undefined);
              setStudioOpen(true);
            }}
          />
        )}

        <main className="flex-1 flex flex-col min-w-0 bg-[var(--rt-bg)]">
          <SwarmBanner
            swarm={activeSwarm}
            runningAgentIds={runningAgentIds}
            agents={snapshot.agents}
            onPause={() => void window.roundtable.pauseSwarm(activeTable.id)}
            onResume={() => void window.roundtable.resumeSwarm(activeTable.id)}
            onStopAgent={(agentId) => void window.roundtable.stopAgentRun(activeTable.id, agentId)}
            onStopAll={() => void window.roundtable.stopRun(activeTable.id)}
          />

          {viewMode === 'grid' ? (
            <AgentPaneGrid
              agents={seatedAgents}
              selectedAgentIds={selectedAgentIds}
              messages={activeMessages}
              runningAgentIds={runningAgentIds}
              claudeAuth={claudeAuth}
              codexAuth={codexAuth}
              loggingInClaude={loggingInClaude}
              onLoginClaude={() => void handleLoginClaude()}
              onToggleSelectAgent={(id) => void handleToggleSelectAgent(id)}
              onSetAgentModel={handleSetAgentModel}
              onStopAgent={(id) => void window.roundtable.stopAgentRun(activeTable.id, id)}
              onOpenAgentSettings={(agentId) => {
                setStudioInitialAgentId(agentId);
                setStudioOpen(true);
              }}
            />
          ) : (
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="max-w-4xl mx-auto">
                {activeMessages.length === 0 ? (
                  <div className="h-[52vh] flex flex-col items-center justify-center text-center">
                    <div className="text-[18px] font-semibold text-[var(--rt-text)]">
                      多 AI 并行工作台
                    </div>
                    <p className="mt-2 text-[14px] text-[var(--rt-text-2)]">
                      在下方直接输入项目需求，已勾选的 AI 将同时并行干活并互相看到对方进展
                    </p>
                  </div>
                ) : (
                  activeMessages.map((msg) => (
                    <MessageCard
                      key={msg.id}
                      message={msg}
                      allAgents={snapshot.agents}
                      seatedAgents={seatedAgents}
                      isTableRunning={isTableRunning}
                      onHandoff={(fromId, toId, note) => void handleHandoff(fromId, toId, note)}
                      onStopAgent={(agentId) =>
                        void window.roundtable.stopAgentRun(activeTable.id, agentId)
                      }
                    />
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>
          )}

          <Composer
            value={composerText}
            onChange={setComposerText}
            allAgents={snapshot.agents}
            seatedAgents={seatedAgents}
            selectedAgentIds={selectedAgentIds}
            codexDefaultModel={codexAuth?.configuredModel}
            onSelectAllToggle={() => void handleSelectAllToggle()}
            autoCollabRounds={activeTable.autoCollabRounds ?? 2}
            onChangeAutoCollabRounds={async (rounds) => {
              await window.roundtable.updateTable(activeTable.id, { autoCollabRounds: rounds });
              await reloadSnapshot();
            }}
            swarmEnabled={Boolean(activeTable.swarmEnabled)}
            onToggleSwarm={async () => {
              await window.roundtable.updateTable(activeTable.id, {
                swarmEnabled: !activeTable.swarmEnabled,
              });
              await reloadSnapshot();
            }}
            hasPreviousOutput={hasPreviousAgentOutput}
            onNextCollabRound={() => void window.roundtable.nextCollabRound(activeTable.id)}
            isRunning={isTableRunning}
            workspacePath={activeTable.workspacePath}
            workspaceTree={workspaceSummary?.tree || []}
            attachedFiles={attachedFiles}
            onChangeAttachedFiles={setAttachedFiles}
            onSend={() => void handleSend()}
            onStop={() => void window.roundtable.stopRun(activeTable.id)}
            textareaRef={textareaRef}
          />
        </main>

        {workspaceDrawerOpen && (
          <WorkspaceDrawer
            workspacePath={activeTable.workspacePath}
            workspace={workspaceSummary}
            loading={workspaceLoading}
            attachedFiles={attachedFiles}
            onClose={() => setWorkspaceDrawerOpen(false)}
            onPickWorkspace={() => void handlePickWorkspace()}
            onDetachWorkspace={async () => {
              await window.roundtable.updateTable(activeTable.id, { workspacePath: null });
              await reloadSnapshot();
              setWorkspaceSummary(null);
              setWorkspaceDrawerOpen(false);
            }}
            onRefresh={() => void refreshWorkspace(activeTable.workspacePath)}
            onOpenFolder={(p) => void window.roundtable.openPathInExplorer(p)}
            onToggleAttachFile={(rel) =>
              setAttachedFiles((prev) =>
                prev.includes(rel) ? prev.filter((f) => f !== rel) : [...prev, rel],
              )
            }
          />
        )}
      </div>

      {studioOpen && (
        <AgentStudioModal
          agents={snapshot.agents}
          initialAgentId={studioInitialAgentId}
          claudeAuth={claudeAuth}
          codexAuth={codexAuth}
          onRefreshAuth={() => void refreshAuthStatuses()}
          onClose={() => setStudioOpen(false)}
          onSaveAgent={async (agent) => {
            const saved = await window.roundtable.upsertAgent(agent);
            await reloadSnapshot();
            showToast(`已保存 ${saved.name}`);
            return saved;
          }}
          onDeleteAgent={async (agentId) => {
            await window.roundtable.deleteAgent(agentId);
            await reloadSnapshot();
            showToast('已删除成员');
          }}
        />
      )}

      {usageOpen && (
        <UsageModal
          records={snapshot.usageRecords}
          activeTableId={activeTable.id}
          activeTableTitle={activeTable.title}
          onClose={() => setUsageOpen(false)}
          onClearUsage={async (tableId) => {
            await window.roundtable.clearUsage(tableId);
            await reloadSnapshot();
            showToast('已清空用量统计');
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] text-[14px] font-medium text-[var(--rt-text)] shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}
