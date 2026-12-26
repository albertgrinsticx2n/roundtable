import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, LogIn, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { getPresetsForAgent } from '@shared/models';
import type {
  AgentConnectionTestResult,
  AgentProfile,
  AgentProvider,
  ClaudeAuthStatus,
  ClaudePermissionMode,
  CodexAuthStatus,
  CodexSandboxMode,
  WorkspaceAccessMode,
} from '@shared/types';

interface AgentPreset {
  label: string;
  kind: 'cli' | 'api';
  provider: AgentProvider;
  defaults: Partial<AgentProfile>;
}

const PRESETS: AgentPreset[] = [
  {
    label: 'Claude Code CLI（官方订阅直连）',
    kind: 'cli',
    provider: 'claude-cli',
    defaults: {
      handle: 'claude_cli',
      name: 'Claude',
      role: '架构与代码评审',
      avatar: 'CL',
      cliConfig: {
        command: 'claude',
        model: 'opus',
        permissionMode: 'acceptEdits',
        officialDirect: true,
        timeoutSec: 300,
      },
    },
  },
  {
    label: 'Codex CLI（ChatGPT 订阅直连）',
    kind: 'cli',
    provider: 'codex-cli',
    defaults: {
      handle: 'codex_cli',
      name: 'Codex',
      role: '全栈工程落地',
      avatar: 'CX',
      cliConfig: {
        command: 'codex',
        sandboxMode: 'workspace-write',
        timeoutSec: 300,
      },
    },
  },
  {
    label: 'Anthropic Claude API',
    kind: 'api',
    provider: 'anthropic',
    defaults: {
      handle: 'claude_api',
      name: 'Claude API',
      role: '架构与评审',
      avatar: 'CA',
      apiConfig: {
        baseUrl: 'https://api.anthropic.com',
        apiKey: '',
        model: 'claude-opus-4-6',
        temperature: 0.5,
        maxTokens: 8192,
        workspaceAccess: 'read-write',
      },
    },
  },
  {
    label: 'OpenAI / DeepSeek / OpenRouter API',
    kind: 'api',
    provider: 'openai-compatible',
    defaults: {
      handle: 'openai_api',
      name: 'OpenAI',
      role: '工程与推理',
      avatar: 'OA',
      apiConfig: {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-5.4',
        temperature: 0.5,
        maxTokens: 8192,
        workspaceAccess: 'read-write',
      },
    },
  },
  {
    label: 'Google Gemini API',
    kind: 'api',
    provider: 'gemini',
    defaults: {
      handle: 'gemini_api',
      name: 'Gemini',
      role: '多维审阅与拓展',
      avatar: 'GM',
      apiConfig: {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: '',
        model: 'gemini-2.5-pro',
        temperature: 0.7,
        maxTokens: 8192,
        workspaceAccess: 'read-only',
      },
    },
  },
];

interface AgentStudioModalProps {
  agents: AgentProfile[];
  initialAgentId?: string;
  claudeAuth: ClaudeAuthStatus | null;
  codexAuth: CodexAuthStatus | null;
  onRefreshAuth: () => void;
  onClose: () => void;
  onSaveAgent: (
    agent: Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => Promise<AgentProfile>;
  onDeleteAgent: (agentId: string) => Promise<void>;
}

export const AgentStudioModal: React.FC<AgentStudioModalProps> = ({
  agents,
  initialAgentId,
  claudeAuth,
  codexAuth,
  onRefreshAuth,
  onClose,
  onSaveAgent,
  onDeleteAgent,
}) => {
  const [selectedId, setSelectedId] = useState<string | 'new'>(
    initialAgentId || agents[0]?.id || 'new',
  );
  const [draft, setDraft] = useState<
    Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  >(() => {
    const found = agents.find((a) => a.id === (initialAgentId || agents[0]?.id));
    if (found) return structuredClone(found);
    return createBlankDraft(PRESETS[0]);
  });

  const [showKey, setShowKey] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loggingInClaude, setLoggingInClaude] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<AgentConnectionTestResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    onRefreshAuth();
  }, [onRefreshAuth]);

  const modelSuggestions = Array.from(
    new Set([
      ...getPresetsForAgent(draft.provider, draft.apiConfig?.baseUrl, codexAuth?.configuredModel)
        .map((m) => m.id)
        .filter(Boolean),
      ...fetchedModels,
    ]),
  );

  const selectExisting = (agent: AgentProfile) => {
    setSelectedId(agent.id);
    setDraft(structuredClone(agent));
    setFetchedModels([]);
    setTestResult(null);
    setErrorMsg(null);
    setShowPresets(false);
  };

  const startFromPreset = (preset: AgentPreset) => {
    setSelectedId('new');
    setDraft(createBlankDraft(preset));
    setFetchedModels([]);
    setTestResult(null);
    setErrorMsg(null);
    setShowPresets(false);
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setErrorMsg(null);
    try {
      const res = await window.roundtable.fetchAgentModels({
        ...draft,
        id: draft.id || 'temp',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setFetchedModels(res.models);
        setTestResult({
          ok: true,
          latencyMs: 0,
          message: `已拉取 ${res.models.length} 个可用模型`,
        });
      } else {
        setErrorMsg(`拉取失败：${res.error || '请检查 API Key 和网络'}`);
      }
    } finally {
      setFetchingModels(false);
    }
  };

  const handleClaudeLogin = async () => {
    setLoggingInClaude(true);
    setErrorMsg(null);
    try {
      const res = await window.roundtable.loginClaudeOfficial();
      onRefreshAuth();
      setTestResult({ ok: res.ok, latencyMs: 0, message: res.message });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '启动登录失败');
    } finally {
      setLoggingInClaude(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const saved = await onSaveAgent({
        ...draft,
        avatar: (draft.avatar || draft.name.slice(0, 2) || 'AI').slice(0, 2).toUpperCase(),
      });
      setSelectedId(saved.id);
      setDraft(structuredClone(saved));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setErrorMsg(null);
    try {
      const result = await window.roundtable.testAgent({
        ...draft,
        id: draft.id || 'test_temp',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDelete = async () => {
    if (!draft.id) return;
    await onDeleteAgent(draft.id);
    const remaining = agents.filter((a) => a.id !== draft.id);
    if (remaining[0]) selectExisting(remaining[0]);
    else startFromPreset(PRESETS[0]);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-6">
      <div className="w-full max-w-4xl h-[84vh] rounded-2xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--rt-border)] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--rt-text)]">AI 成员与模型设置</h2>
            <p className="text-[13px] text-[var(--rt-text-2)] mt-0.5">
              支持本地 CLI（直接使用最新官方订阅旗舰模型）与 API 直连两种方式自由切换
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* Left Roster */}
          <div className="w-60 shrink-0 border-r border-[var(--rt-border)] flex flex-col bg-[var(--rt-surface-2)]">
            <div className="p-3 border-b border-[var(--rt-border)] relative">
              <button
                type="button"
                onClick={() => setShowPresets((v) => !v)}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[13.5px] font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>新增 AI 成员</span>
              </button>

              {showPresets && (
                <div className="absolute left-3 right-3 top-full mt-1.5 rounded-xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] shadow-2xl p-1.5 z-30 space-y-0.5">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => startFromPreset(preset)}
                      className="w-full px-3 py-2 rounded-lg hover:bg-[var(--rt-hover)] text-[13px] text-[var(--rt-text)] text-left cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {agents.map((agent) => {
                const active = selectedId === agent.id;
                return (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => selectExisting(agent)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                        : 'text-[var(--rt-text)] hover:bg-[var(--rt-hover)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] truncate">{agent.name}</div>
                      <div className={`text-[12px] truncate ${active ? 'opacity-80' : 'text-[var(--rt-text-3)]'}`}>
                        @{agent.handle}
                      </div>
                    </div>
                    <span
                      className={`text-[12px] px-1.5 py-0.5 rounded uppercase shrink-0 ${
                        active ? 'bg-black/15' : 'bg-[var(--rt-bg)] text-[var(--rt-text-2)]'
                      }`}
                    >
                      {agent.kind}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Form */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="grid grid-cols-12 gap-3.5">
              <div className="col-span-4 space-y-1.5">
                <label className="text-[13px] font-medium text-[var(--rt-text-2)]">@ 代号</label>
                <div className="flex items-center bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3">
                  <span className="text-[var(--rt-text-3)] text-[14px] mr-1">@</span>
                  <input
                    type="text"
                    value={draft.handle}
                    onChange={(e) => setDraft({ ...draft, handle: e.target.value })}
                    className="w-full py-2 bg-transparent text-[14px] text-[var(--rt-text)] outline-none"
                  />
                </div>
              </div>

              <div className="col-span-4 space-y-1.5">
                <label className="text-[13px] font-medium text-[var(--rt-text-2)]">显示名称</label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[14px] text-[var(--rt-text)] outline-none"
                />
              </div>

              <div className="col-span-4 space-y-1.5">
                <label className="text-[13px] font-medium text-[var(--rt-text-2)]">分工角色</label>
                <input
                  type="text"
                  value={draft.role}
                  onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                  className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[14px] text-[var(--rt-text)] outline-none"
                />
              </div>
            </div>

            {/* Connection Engine Card */}
            <div className="rounded-xl bg-[var(--rt-surface-2)] border border-[var(--rt-border)] p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold text-[var(--rt-text)]">连接方式</span>
                <div className="inline-flex rounded-lg bg-[var(--rt-bg)] p-0.5 border border-[var(--rt-border)] text-[13px]">
                  {(
                    [
                      { kind: 'cli', label: '本地 CLI' },
                      { kind: 'api', label: 'API 直连' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => {
                        if (item.kind === 'cli') {
                          setDraft({
                            ...draft,
                            kind: 'cli',
                            provider:
                              draft.provider === 'claude-cli' ||
                              draft.provider === 'codex-cli' ||
                              draft.provider === 'gemini-cli' ||
                              draft.provider === 'custom-cli'
                                ? draft.provider
                                : 'claude-cli',
                            cliConfig: draft.cliConfig || {
                              command: 'claude',
                              model: 'opus',
                              permissionMode: 'acceptEdits',
                              officialDirect: true,
                              timeoutSec: 300,
                            },
                          });
                        } else {
                          setDraft({
                            ...draft,
                            kind: 'api',
                            provider:
                              draft.provider === 'anthropic' || draft.provider === 'gemini'
                                ? draft.provider
                                : 'openai-compatible',
                            apiConfig: draft.apiConfig || {
                              baseUrl: 'https://api.openai.com/v1',
                              apiKey: '',
                              model: 'gpt-5.4',
                              temperature: 0.5,
                              maxTokens: 8192,
                              workspaceAccess: 'read-write',
                            },
                          });
                        }
                      }}
                      className={`px-3 py-1 rounded-md cursor-pointer ${
                        draft.kind === item.kind
                          ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                          : 'text-[var(--rt-text-2)] hover:text-[var(--rt-text)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {draft.kind === 'cli' && draft.cliConfig && (
                <div className="grid grid-cols-12 gap-3.5">
                  <div className="col-span-5 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">CLI 类型</label>
                    <select
                      value={draft.provider}
                      onChange={(e) => {
                        const prov = e.target.value as AgentProvider;
                        const cmd =
                          prov === 'claude-cli'
                            ? 'claude'
                            : prov === 'codex-cli'
                              ? 'codex'
                              : prov === 'gemini-cli'
                                ? 'gemini'
                                : draft.cliConfig?.command || '';
                        setDraft({
                          ...draft,
                          provider: prov,
                          cliConfig: { ...draft.cliConfig!, command: cmd },
                        });
                      }}
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                    >
                      <option value="claude-cli">Claude Code CLI</option>
                      <option value="codex-cli">Codex CLI</option>
                      <option value="gemini-cli">Gemini CLI</option>
                      <option value="custom-cli">自定义命令</option>
                    </select>
                  </div>

                  <div className="col-span-3 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">命令</label>
                    <input
                      type="text"
                      value={draft.cliConfig.command}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          cliConfig: { ...draft.cliConfig!, command: e.target.value },
                        })
                      }
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                    />
                  </div>

                  <div className="col-span-4 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">模型（留空跟随本地配置）</label>
                    <input
                      type="text"
                      list="studio-cli-models"
                      value={draft.cliConfig.model || ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          cliConfig: { ...draft.cliConfig!, model: e.target.value },
                        })
                      }
                      placeholder={
                        draft.provider === 'codex-cli' && codexAuth?.configuredModel
                          ? `默认 (${codexAuth.configuredModel})`
                          : '如 opus / fable / sonnet'
                      }
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] placeholder:text-[var(--rt-text-3)] outline-none"
                    />
                    <datalist id="studio-cli-models">
                      {modelSuggestions.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </div>

                  {draft.provider === 'codex-cli' && (
                    <div className="col-span-6 space-y-1.5">
                      <label className="text-[13px] text-[var(--rt-text-2)]">Codex 沙箱权限</label>
                      <select
                        value={draft.cliConfig.sandboxMode || 'workspace-write'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            cliConfig: {
                              ...draft.cliConfig!,
                              sandboxMode: e.target.value as CodexSandboxMode,
                            },
                          })
                        }
                        className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                      >
                        <option value="read-only">只读分析</option>
                        <option value="workspace-write">可修改项目文件</option>
                        <option value="danger-full-access">完全权限</option>
                      </select>
                    </div>
                  )}

                  {draft.provider === 'claude-cli' && (
                    <>
                      <div className="col-span-6 space-y-1.5">
                        <label className="text-[13px] text-[var(--rt-text-2)]">Claude 权限模式</label>
                        <select
                          value={draft.cliConfig.permissionMode || 'acceptEdits'}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              cliConfig: {
                                ...draft.cliConfig!,
                                permissionMode: e.target.value as ClaudePermissionMode,
                              },
                            })
                          }
                          className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                        >
                          <option value="plan">只读规划</option>
                          <option value="acceptEdits">自动允许编辑文件</option>
                          <option value="dontAsk">无交互询问</option>
                          <option value="bypassPermissions">完全权限</option>
                        </select>
                      </div>

                      <div className="col-span-12 rounded-lg bg-[var(--rt-bg)] border border-[var(--rt-border)] p-3 flex items-center justify-between gap-3 flex-wrap">
                        <div className="space-y-1">
                          <label className="inline-flex items-center gap-2 text-[13.5px] text-[var(--rt-text)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.cliConfig.officialDirect !== false}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  cliConfig: {
                                    ...draft.cliConfig!,
                                    officialDirect: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[var(--rt-text)]"
                            />
                            <span>直连官方 Anthropic（自动屏蔽 ~/.claude/settings.json 第三方代理）</span>
                          </label>
                          <div className="text-[12.5px] text-[var(--rt-text-2)]">
                            {claudeAuth?.officialLoggedIn
                              ? `官方账号已登录${claudeAuth.email ? `（${claudeAuth.email}）` : ''}`
                              : '官方账号尚未登录，点击右侧按钮在浏览器中用官方 Claude 订阅授权一次即可'}
                          </div>
                        </div>

                        {draft.cliConfig.officialDirect !== false && (
                          <button
                            type="button"
                            disabled={loggingInClaude}
                            onClick={() => void handleClaudeLogin()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[13px] font-semibold cursor-pointer shrink-0"
                          >
                            {loggingInClaude ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <LogIn className="w-3.5 h-3.5" />
                            )}
                            <span>{claudeAuth?.officialLoggedIn ? '重新授权' : '登录官方 Claude'}</span>
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {draft.kind === 'api' && draft.apiConfig && (
                <div className="grid grid-cols-12 gap-3.5">
                  <div className="col-span-5 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">API 协议</label>
                    <select
                      value={draft.provider}
                      onChange={(e) => {
                        const prov = e.target.value as AgentProvider;
                        const defaultUrl =
                          prov === 'anthropic'
                            ? 'https://api.anthropic.com'
                            : prov === 'gemini'
                              ? 'https://generativelanguage.googleapis.com/v1beta'
                              : 'https://api.openai.com/v1';
                        setDraft({
                          ...draft,
                          provider: prov,
                          apiConfig: { ...draft.apiConfig!, baseUrl: defaultUrl },
                        });
                      }}
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                    >
                      <option value="openai-compatible">OpenAI 兼容（DeepSeek / OpenAI / OpenRouter / Ollama）</option>
                      <option value="anthropic">Anthropic 官方 Claude API</option>
                      <option value="gemini">Google Gemini 官方 API</option>
                    </select>
                  </div>

                  <div className="col-span-7 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">API Base URL</label>
                    <input
                      type="text"
                      value={draft.apiConfig.baseUrl}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          apiConfig: { ...draft.apiConfig!, baseUrl: e.target.value },
                        })
                      }
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                    />
                  </div>

                  <div className="col-span-6 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">API Key</label>
                    <div className="flex items-center bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={draft.apiConfig.apiKey}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            apiConfig: { ...draft.apiConfig!, apiKey: e.target.value },
                          })
                        }
                        placeholder="粘贴 API Key (sk-...)"
                        className="w-full py-2 bg-transparent text-[13.5px] text-[var(--rt-text)] placeholder:text-[var(--rt-text-3)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        className="text-[var(--rt-text-2)] cursor-pointer ml-1"
                      >
                        {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="col-span-6 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[13px] text-[var(--rt-text-2)]">模型 ID</label>
                      <button
                        type="button"
                        disabled={fetchingModels}
                        onClick={() => void handleFetchModels()}
                        className="inline-flex items-center gap-1 text-[12.5px] text-[var(--rt-text)] hover:underline cursor-pointer"
                      >
                        {fetchingModels ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>拉取列表</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      list="studio-api-models"
                      value={draft.apiConfig.model}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          apiConfig: { ...draft.apiConfig!, model: e.target.value },
                        })
                      }
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                    />
                    <datalist id="studio-api-models">
                      {modelSuggestions.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </div>

                  <div className="col-span-12 space-y-1.5">
                    <label className="text-[13px] text-[var(--rt-text-2)]">项目目录工具权限</label>
                    <select
                      value={draft.apiConfig.workspaceAccess}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          apiConfig: {
                            ...draft.apiConfig!,
                            workspaceAccess: e.target.value as WorkspaceAccessMode,
                          },
                        })
                      }
                      className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] outline-none"
                    >
                      <option value="read-write">读写项目文件</option>
                      <option value="read-only">只读项目文件</option>
                      <option value="none">关闭（仅对话）</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-[var(--rt-text-2)]">角色系统提示词</label>
              <textarea
                rows={4}
                value={draft.systemPrompt}
                onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
                className="w-full bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-xl p-3 text-[13.5px] leading-relaxed text-[var(--rt-text)] outline-none resize-none"
              />
            </div>

            {errorMsg && (
              <div className="px-3.5 py-2.5 rounded-lg bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[13px] text-[var(--rt-danger-text)]">
                {errorMsg}
              </div>
            )}

            {testResult && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-[13px] flex items-center justify-between gap-2 ${
                  testResult.ok
                    ? 'bg-[var(--rt-surface-2)] border-[var(--rt-border-strong)] text-[var(--rt-text)]'
                    : 'bg-[var(--rt-danger-bg)] border-[var(--rt-danger-border)] text-[var(--rt-danger-text)]'
                }`}
              >
                <span>{testResult.message}</span>
                {testResult.latencyMs > 0 && (
                  <span className="tabular-nums text-[var(--rt-text-2)]">{testResult.latencyMs}ms</span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-[var(--rt-border)]">
              <div>
                {draft.id && (
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg hover:bg-[var(--rt-danger-bg)] text-[13.5px] text-[var(--rt-text-2)] hover:text-[var(--rt-danger-text)] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>删除</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTest()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border-strong)] text-[13.5px] font-medium text-[var(--rt-text)] cursor-pointer"
                >
                  {testing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>测试连接</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[13.5px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>保存配置</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

function createBlankDraft(
  preset: AgentPreset,
): Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    handle: preset.defaults.handle || 'agent',
    name: preset.defaults.name || '新 Agent',
    role: preset.defaults.role || '',
    avatar: preset.defaults.avatar || 'AI',
    kind: preset.kind,
    provider: preset.provider,
    systemPrompt: '你是多 AI 并行项目工作台的成员，请结合其他成员已产出的进展，独立高效推进项目。',
    apiConfig: preset.defaults.apiConfig ? { ...preset.defaults.apiConfig } : undefined,
    cliConfig: preset.defaults.cliConfig ? { ...preset.defaults.cliConfig } : undefined,
    enabled: true,
  };
}
