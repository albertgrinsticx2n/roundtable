import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Loader2,
  LogIn,
  Square,
} from 'lucide-react';
import { getAgentShortModelLabel } from '@shared/models';
import type {
  AgentProfile,
  ClaudeAuthStatus,
  CodexAuthStatus,
  RoundtableMessage,
} from '@shared/types';
import {
  formatDuration,
  formatExactTokens,
  formatSpeed,
} from '../utils/format';
import { MarkdownView } from './MarkdownView';
import { ModelPickerPopover } from './ModelPickerPopover';

interface AgentPaneGridProps {
  agents: AgentProfile[];
  selectedAgentIds: string[];
  messages: RoundtableMessage[];
  runningAgentIds: string[];
  claudeAuth: ClaudeAuthStatus | null;
  codexAuth: CodexAuthStatus | null;
  loggingInClaude: boolean;
  onLoginClaude: () => void;
  onToggleSelectAgent: (agentId: string) => void;
  onSetAgentModel: (agentId: string, model: string) => Promise<void>;
  onStopAgent: (agentId: string) => void;
  onOpenAgentSettings: (agentId: string) => void;
}

export const AgentPaneGrid: React.FC<AgentPaneGridProps> = ({
  agents,
  selectedAgentIds,
  messages,
  runningAgentIds,
  claudeAuth,
  codexAuth,
  loggingInClaude,
  onLoginClaude,
  onToggleSelectAgent,
  onSetAgentModel,
  onStopAgent,
  onOpenAgentSettings,
}) => {
  const [openPickerAgentId, setOpenPickerAgentId] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (gridRef.current && !gridRef.current.contains(e.target as Node)) {
        setOpenPickerAgentId(null);
      }
    };
    if (openPickerAgentId) document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [openPickerAgentId]);

  const gridColsClass = agents.length <= 1 ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2';
  const gridRowsClass = agents.length > 2 ? 'lg:grid-rows-2' : 'lg:grid-rows-1';

  return (
    <div
      ref={gridRef}
      className={`flex-1 min-h-0 p-3 grid ${gridColsClass} ${gridRowsClass} gap-3 overflow-y-auto`}
    >
      {agents.map((agent) => {
        const isChecked = selectedAgentIds.includes(agent.id);
        const isRunning = runningAgentIds.includes(agent.id);
        const agentMessages = messages.filter(
          (m) => m.senderType === 'agent' && m.agentId === agent.id,
        );
        const needsApiKey =
          agent.kind === 'api' &&
          !agent.apiConfig?.apiKey?.trim() &&
          !/localhost|127\.0\.0\.1/i.test(agent.apiConfig?.baseUrl || '');
        const needsClaudeLogin =
          agent.provider === 'claude-cli' &&
          agent.cliConfig?.officialDirect !== false &&
          Boolean(claudeAuth && claudeAuth.installed && !claudeAuth.officialLoggedIn);

        return (
          <AgentPaneCard
            key={agent.id}
            agent={agent}
            codexAuth={codexAuth}
            claudeAuth={claudeAuth}
            isChecked={isChecked}
            isRunning={isRunning}
            needsApiKey={needsApiKey}
            needsClaudeLogin={needsClaudeLogin}
            loggingInClaude={loggingInClaude}
            messages={agentMessages}
            modelPickerOpen={openPickerAgentId === agent.id}
            onToggleModelPicker={() =>
              setOpenPickerAgentId((prev) => (prev === agent.id ? null : agent.id))
            }
            onCloseModelPicker={() => setOpenPickerAgentId(null)}
            onToggleSelect={() => onToggleSelectAgent(agent.id)}
            onSetModel={(model) => onSetAgentModel(agent.id, model)}
            onStop={() => onStopAgent(agent.id)}
            onLoginClaude={onLoginClaude}
            onOpenSettings={() => onOpenAgentSettings(agent.id)}
          />
        );
      })}
    </div>
  );
};

interface AgentPaneCardProps {
  agent: AgentProfile;
  claudeAuth: ClaudeAuthStatus | null;
  codexAuth: CodexAuthStatus | null;
  isChecked: boolean;
  isRunning: boolean;
  needsApiKey: boolean;
  needsClaudeLogin: boolean;
  loggingInClaude: boolean;
  messages: RoundtableMessage[];
  modelPickerOpen: boolean;
  onToggleModelPicker: () => void;
  onCloseModelPicker: () => void;
  onToggleSelect: () => void;
  onSetModel: (model: string) => Promise<void>;
  onStop: () => void;
  onLoginClaude: () => void;
  onOpenSettings: () => void;
}

const AgentPaneCard: React.FC<AgentPaneCardProps> = ({
  agent,
  claudeAuth,
  codexAuth,
  isChecked,
  isRunning,
  needsApiKey,
  needsClaudeLogin,
  loggingInClaude,
  messages,
  modelPickerOpen,
  onToggleModelPicker,
  onCloseModelPicker,
  onToggleSelect,
  onSetModel,
  onStop,
  onLoginClaude,
  onOpenSettings,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const latest = messages[messages.length - 1];
  const latestUsage = latest?.usage;
  const est = latestUsage?.estimated ? '~' : '';
  const modelDisplay = getAgentShortModelLabel(agent, codexAuth?.configuredModel);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, latest?.content.length]);

  const handleCopy = (msg: RoundtableMessage) => {
    void navigator.clipboard.writeText(msg.content);
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1500);
  };

  const footerStatusText = () => {
    if (agent.provider === 'codex-cli') {
      return codexAuth?.loggedIn
        ? `本地 Codex CLI · 已登录 ChatGPT${codexAuth.reasoningEffort ? ` · ${codexAuth.reasoningEffort}` : ''}`
        : '本地 Codex CLI';
    }
    if (agent.provider === 'claude-cli') {
      if (agent.cliConfig?.officialDirect !== false) {
        return claudeAuth?.officialLoggedIn
          ? '本地 Claude CLI · 官方账号已登录'
          : '本地 Claude CLI · 官方直连（待登录）';
      }
      return '本地 Claude CLI · 跟随本机配置';
    }
    if (agent.kind === 'cli') return '本地 CLI';
    if (agent.apiConfig?.workspaceAccess === 'read-write') return 'API 直连 · 工作区读写';
    if (agent.apiConfig?.workspaceAccess === 'read-only') return 'API 直连 · 工作区只读';
    return 'API 直连';
  };

  return (
    <section
      className={`min-h-[260px] flex flex-col rounded-xl bg-[var(--rt-surface)] border transition-colors ${
        isRunning
          ? 'border-[var(--rt-text)]'
          : isChecked
            ? 'border-[var(--rt-border-strong)]'
            : 'border-[var(--rt-border)] opacity-70'
      }`}
    >
      {/* Pane Header */}
      <div className="px-3.5 py-2.5 border-b border-[var(--rt-border)] bg-[var(--rt-surface-2)] rounded-t-xl flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <input
            type="checkbox"
            checked={isChecked}
            onChange={onToggleSelect}
            className="w-4 h-4 accent-[var(--rt-text)] cursor-pointer shrink-0"
            title="勾选后参与并行工作"
          />
          <span className="text-[15px] font-semibold text-[var(--rt-text)] truncate">
            {agent.name}
          </span>
          <span className="text-[13px] text-[var(--rt-text-3)]">@{agent.handle}</span>
          {isRunning && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[12.5px] font-semibold">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              工作中
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={onToggleModelPicker}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--rt-bg)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border-strong)] text-[13px] text-[var(--rt-text)] cursor-pointer max-w-[210px]"
              title="点击切换该成员使用的模型"
            >
              <span className="truncate">{modelDisplay}</span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>

            {modelPickerOpen && (
              <ModelPickerPopover
                agent={agent}
                codexDefaultModel={codexAuth?.configuredModel}
                align="right"
                onSelectModel={onSetModel}
                onClose={onCloseModelPicker}
              />
            )}
          </div>

          {needsClaudeLogin && (
            <button
              type="button"
              disabled={loggingInClaude}
              onClick={onLoginClaude}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[12.5px] font-semibold cursor-pointer"
            >
              {loggingInClaude ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogIn className="w-3.5 h-3.5" />
              )}
              <span>{loggingInClaude ? '等待授权' : '登录官方'}</span>
            </button>
          )}

          {needsApiKey && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[12.5px] font-semibold cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>填 Key</span>
            </button>
          )}

          {isRunning && (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[var(--rt-danger-text)] text-[12.5px] font-semibold cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>停止</span>
            </button>
          )}
        </div>
      </div>

      {/* Pane Work Output */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full min-h-[150px] flex flex-col items-center justify-center text-center px-4">
            <div className="text-[14.5px] font-medium text-[var(--rt-text)]">
              {agent.role || '并行协作席位'}
            </div>
            <div className="mt-1.5 text-[13.5px] text-[var(--rt-text-2)]">
              {needsClaudeLogin ? (
                <button
                  type="button"
                  onClick={onLoginClaude}
                  className="underline underline-offset-4 text-[var(--rt-text)] cursor-pointer"
                >
                  点此登录官方 Claude 账号（已自动屏蔽第三方代理）
                </button>
              ) : needsApiKey ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="underline underline-offset-4 text-[var(--rt-text)] cursor-pointer"
                >
                  尚未填写 API Key，点此配置后即可使用 {modelDisplay}
                </button>
              ) : (
                `已就绪（${modelDisplay}），在下方输入任务即可并行工作`
              )}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const streaming = msg.status === 'streaming' || msg.status === 'pending';
            const hasTrace = Boolean(msg.thinking?.trim()) || msg.activities.length > 0;
            const traceOpen =
              expandedTraceIds[msg.id] ?? (streaming && msg.activities.length > 0 && !msg.content);

            return (
              <div
                key={msg.id}
                className={idx > 0 ? 'pt-3.5 border-t border-[var(--rt-border)]' : ''}
              >
                <div className="flex items-center justify-between gap-2 mb-2 text-[13px] text-[var(--rt-text-3)]">
                  <span>{msg.handoffNote || `第 ${idx + 1} 次产出`}</span>
                  {msg.content && !streaming && (
                    <button
                      type="button"
                      onClick={() => handleCopy(msg)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>复制</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {hasTrace && (
                  <div className="mb-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTraceIds((prev) => ({ ...prev, [msg.id]: !traceOpen }))
                      }
                      className="inline-flex items-center gap-1 text-[13px] text-[var(--rt-text-2)] hover:text-[var(--rt-text)] cursor-pointer"
                    >
                      {traceOpen ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                      <span>
                        思考与执行步骤
                        {msg.activities.length > 0 ? ` (${msg.activities.length})` : ''}
                      </span>
                    </button>

                    {traceOpen && (
                      <div className="mt-1.5 pl-3 border-l-2 border-[var(--rt-border-strong)] space-y-1.5 text-[13px] text-[var(--rt-text-2)]">
                        {msg.activities.map((act) => (
                          <div key={act.id}>
                            <div className="font-medium">{act.title}</div>
                            {act.detail && (
                              <div className="text-[12.5px] text-[var(--rt-text-3)] line-clamp-3 whitespace-pre-wrap">
                                {act.detail}
                              </div>
                            )}
                          </div>
                        ))}
                        {msg.thinking?.trim() && (
                          <div className="text-[13px] leading-relaxed text-[var(--rt-text-3)] whitespace-pre-wrap max-h-40 overflow-y-auto">
                            {msg.thinking}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {msg.content ? (
                  <MarkdownView content={msg.content} />
                ) : streaming ? (
                  <div className="text-[14px] text-[var(--rt-text-2)] flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>正在分析并输出...</span>
                  </div>
                ) : null}

                {msg.error && (
                  <div className="mt-2.5 px-3 py-2 rounded-lg bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[13.5px] text-[var(--rt-danger-text)] whitespace-pre-wrap">
                    {msg.error}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Pane Footer Telemetry (Crisp sans + tabular-nums — NO SimSun!) */}
      <div className="px-3.5 py-2 border-t border-[var(--rt-border)] bg-[var(--rt-surface-2)] rounded-b-xl flex items-center justify-between gap-2 text-[12.5px] tabular-nums text-[var(--rt-text-2)] flex-wrap">
        {latestUsage ? (
          <>
            <div className="flex items-center gap-3 flex-wrap">
              <span>入 {est}{formatExactTokens(latestUsage.inputTokens)}</span>
              <span>出 {est}{formatExactTokens(latestUsage.outputTokens)}</span>
              {Boolean(latestUsage.cacheReadTokens) && (
                <span>缓 {formatExactTokens(latestUsage.cacheReadTokens)}</span>
              )}
              <span>共 {est}{formatExactTokens(latestUsage.totalTokens)} tok</span>
            </div>
            <div className="flex items-center gap-3">
              {latestUsage.tokensPerSec && (
                <span className="font-semibold text-[var(--rt-text)]">
                  {est}{formatSpeed(latestUsage.tokensPerSec)}
                </span>
              )}
              {latestUsage.ttftMs && <span>首字 {formatDuration(latestUsage.ttftMs)}</span>}
              {latestUsage.durationMs && <span>{formatDuration(latestUsage.durationMs)}</span>}
            </div>
          </>
        ) : (
          <span>{footerStatusText()}</span>
        )}
      </div>
    </section>
  );
};
