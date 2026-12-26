import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  AtSign,
  CheckSquare,
  FileCode2,
  Paperclip,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import { parseMentionDispatch } from '@shared/mentions';
import { getAgentShortModelLabel } from '@shared/models';
import type { AgentProfile, WorkspaceEntry } from '@shared/types';

interface ComposerProps {
  value: string;
  onChange: (val: string) => void;
  allAgents: AgentProfile[];
  seatedAgents: AgentProfile[];
  selectedAgentIds: string[];
  codexDefaultModel?: string;
  onSelectAllToggle: () => void;
  autoCollabRounds: number;
  onChangeAutoCollabRounds: (rounds: number) => void;
  swarmEnabled: boolean;
  onToggleSwarm: () => void;
  hasPreviousOutput: boolean;
  onNextCollabRound: () => void;
  isRunning: boolean;
  workspacePath: string | null;
  workspaceTree: WorkspaceEntry[];
  attachedFiles: string[];
  onChangeAttachedFiles: (files: string[]) => void;
  onSend: () => void;
  onStop: () => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}

function flattenFiles(entries: WorkspaceEntry[], out: string[] = []): string[] {
  for (const e of entries) {
    if (e.isDirectory) {
      if (e.children) flattenFiles(e.children, out);
    } else {
      out.push(e.relativePath);
    }
  }
  return out;
}

interface MentionCandidate {
  handle: string;
  name: string;
  sub: string;
  tag: string;
}

export const Composer: React.FC<ComposerProps> = ({
  value,
  onChange,
  allAgents,
  seatedAgents,
  selectedAgentIds,
  codexDefaultModel,
  onSelectAllToggle,
  autoCollabRounds,
  onChangeAutoCollabRounds,
  swarmEnabled,
  onToggleSwarm,
  hasPreviousOutput,
  onNextCollabRound,
  isRunning,
  workspacePath,
  workspaceTree,
  attachedFiles,
  onChangeAttachedFiles,
  onSend,
  onStop,
  textareaRef,
}) => {
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStartIndex, setMentionStartIndex] = useState(-1);
  const [mentionSelectedIdx, setMentionSelectedIdx] = useState(0);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [fileFilter, setFileFilter] = useState('');

  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setFilePickerOpen(false);
      }
    };
    if (filePickerOpen) document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [filePickerOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 170)}px`;
  }, [value, textareaRef]);

  const orderedAgents = useMemo(() => {
    const seatedSet = new Set(seatedAgents.map((a) => a.id));
    return [...seatedAgents, ...allAgents.filter((a) => !seatedSet.has(a.id))];
  }, [allAgents, seatedAgents]);

  const agentMap = useMemo(() => new Map(allAgents.map((a) => [a.id, a])), [allAgents]);

  const mentionCandidates: MentionCandidate[] = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const list: MentionCandidate[] = [];

    if (!q || 'all'.includes(q) || '全体'.includes(q)) {
      list.push({
        handle: 'all',
        name: '全体并行',
        sub: '唤醒本桌所有成员同时处理',
        tag: 'ALL',
      });
    }

    for (const a of orderedAgents) {
      if (
        !q ||
        a.handle.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q)
      ) {
        list.push({
          handle: a.handle,
          name: a.name,
          sub: a.role || getAgentShortModelLabel(a, codexDefaultModel),
          tag: getAgentShortModelLabel(a, codexDefaultModel),
        });
      }
    }
    return list;
  }, [mentionQuery, orderedAgents, codexDefaultModel]);

  useEffect(() => {
    setMentionSelectedIdx(0);
  }, [mentionQuery]);

  const parsed = useMemo(
    () => parseMentionDispatch(value, allAgents, seatedAgents.map((a) => a.id)),
    [value, allAgents, seatedAgents],
  );
  const explicitTargets = parsed.agentIds
    .map((id) => agentMap.get(id))
    .filter((a): a is AgentProfile => Boolean(a));

  const selectedAgents = seatedAgents.filter((a) => selectedAgentIds.includes(a.id));
  const allSelected = seatedAgents.length > 0 && selectedAgents.length === seatedAgents.length;

  const flatFiles = useMemo(() => flattenFiles(workspaceTree), [workspaceTree]);
  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    return (q ? flatFiles.filter((f) => f.toLowerCase().includes(q)) : flatFiles).slice(0, 50);
  }, [flatFiles, fileFilter]);

  const checkMentionTrigger = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const match = before.match(/(?:^|[\s(,，。！？:：;；\[【>→])@([a-zA-Z0-9_\-\u4e00-\u9fff]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setMentionStartIndex(before.lastIndexOf('@'));
    } else {
      setMentionQuery(null);
      setMentionStartIndex(-1);
    }
  };

  const insertMention = (handle: string) => {
    const el = textareaRef.current;
    const caret = el?.selectionStart ?? value.length;
    if (mentionStartIndex >= 0) {
      const next = `${value.slice(0, mentionStartIndex)}@${handle} ${value.slice(caret)}`;
      onChange(next);
      const pos = mentionStartIndex + handle.length + 2;
      requestAnimationFrame(() => {
        el?.focus();
        el?.setSelectionRange(pos, pos);
      });
    } else {
      const prefix = value && !value.endsWith(' ') ? ' ' : '';
      onChange(`${value}${prefix}@${handle} `);
      requestAnimationFrame(() => el?.focus());
    }
    setMentionQuery(null);
    setMentionStartIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionSelectedIdx((i) => (i + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionSelectedIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(mentionCandidates[mentionSelectedIdx].handle);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const canSubmit = value.trim().length > 0 && (!isRunning || swarmEnabled);
      if (canSubmit) onSend();
    }
  };

  return (
    <div className="px-4 pb-3.5 pt-2.5 border-t border-[var(--rt-border)] bg-[var(--rt-panel)] shrink-0">
      <div className="relative max-w-5xl mx-auto" ref={wrapRef}>
        {mentionQuery !== null && mentionCandidates.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-80 rounded-xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] shadow-2xl p-1.5 z-50">
            <div className="max-h-64 overflow-y-auto space-y-0.5">
              {mentionCandidates.map((item, idx) => (
                <button
                  key={item.handle}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(item.handle);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    idx === mentionSelectedIdx
                      ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                      : 'hover:bg-[var(--rt-hover)] text-[var(--rt-text)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[13.5px]">
                      <span className="font-semibold">@{item.handle}</span>
                      <span className="truncate opacity-85">{item.name}</span>
                    </div>
                    <div className="text-[12px] opacity-75 truncate">{item.sub}</div>
                  </div>
                  <span className="text-[12px] opacity-80 shrink-0 max-w-[100px] truncate">
                    {item.tag}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {filePickerOpen && workspacePath && (
          <div className="absolute bottom-full left-10 mb-2 w-80 rounded-xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] shadow-2xl p-2.5 z-40">
            <input
              type="text"
              autoFocus
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
              placeholder="搜索项目文件..."
              className="w-full mb-2 bg-[var(--rt-bg)] border border-[var(--rt-border)] rounded-lg px-2.5 py-1.5 text-[13.5px] text-[var(--rt-text)] placeholder:text-[var(--rt-text-3)] outline-none"
            />
            <div className="max-h-56 overflow-y-auto space-y-0.5">
              {filteredFiles.map((file) => {
                const selected = attachedFiles.includes(file);
                return (
                  <button
                    key={file}
                    type="button"
                    onClick={() =>
                      onChangeAttachedFiles(
                        selected
                          ? attachedFiles.filter((f) => f !== file)
                          : [...attachedFiles, file],
                      )
                    }
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-[13px] cursor-pointer ${
                      selected
                        ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                        : 'hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)]'
                    }`}
                  >
                    <FileCode2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">{file}</span>
                  </button>
                );
              })}
              {filteredFiles.length === 0 && (
                <div className="text-center text-[13px] text-[var(--rt-text-3)] py-3">无匹配文件</div>
              )}
            </div>
          </div>
        )}

        {/* Top Control Row */}
        <div className="mb-2 flex items-center justify-between gap-2 flex-wrap text-[13px]">
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={onSelectAllToggle}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[var(--rt-text)] font-medium cursor-pointer"
            >
              <CheckSquare className="w-4 h-4" />
              <span>
                {allSelected
                  ? `已全选 (${selectedAgents.length})`
                  : `全选 (${selectedAgents.length}/${seatedAgents.length})`}
              </span>
            </button>

            <span className="text-[var(--rt-text-2)]">
              {explicitTargets.length > 0 ? (
                <span>
                  定向执行：
                  <strong className="text-[var(--rt-text)] ml-1">
                    {explicitTargets.map((t) => `@${t.handle}`).join(' · ')}
                  </strong>
                </span>
              ) : (
                <span>
                  并行执行：
                  <strong className="text-[var(--rt-text)] ml-1">
                    {selectedAgents.map((a) => a.name).join(' · ') || '未勾选成员'}
                  </strong>
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center rounded-lg bg-[var(--rt-bg)] border border-[var(--rt-border)] p-0.5 text-[13px]">
              {[
                { label: '单轮并行', rounds: 1, swarm: false },
                { label: '2轮互看', rounds: 2, swarm: false },
                { label: '3轮互看', rounds: 3, swarm: false },
                { label: 'Swarm自主', rounds: 1, swarm: true },
              ].map((opt) => {
                const active = opt.swarm
                  ? swarmEnabled
                  : !swarmEnabled && autoCollabRounds === opt.rounds;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      if (opt.swarm) {
                        if (!swarmEnabled) onToggleSwarm();
                      } else {
                        if (swarmEnabled) onToggleSwarm();
                        onChangeAutoCollabRounds(opt.rounds);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                        : 'text-[var(--rt-text-2)] hover:text-[var(--rt-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {hasPreviousOutput && !isRunning && (
              <button
                type="button"
                onClick={onNextCollabRound}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border-strong)] text-[13px] font-medium text-[var(--rt-text)] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>互看推进下一轮</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Input Box */}
        <div className="rounded-xl bg-[var(--rt-surface)] border border-[var(--rt-border-strong)] focus-within:border-[var(--rt-text)] transition-colors">
          {attachedFiles.length > 0 && (
            <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5">
              {attachedFiles.map((file) => (
                <span
                  key={file}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[var(--rt-surface-2)] border border-[var(--rt-border)] text-[12.5px] text-[var(--rt-text)]"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{file}</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeAttachedFiles(attachedFiles.filter((f) => f !== file))
                    }
                    className="hover:opacity-70 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={2}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              checkMentionTrigger(e.target.value, e.target.selectionStart);
            }}
            onClick={(e) =>
              checkMentionTrigger(e.currentTarget.value, e.currentTarget.selectionStart)
            }
            onKeyDown={handleKeyDown}
            placeholder="输入项目需求或任务，直接回车让已勾选的 AI 全部并行干活并互相看到对方进展（也支持 @指定某位）..."
            className="w-full resize-none bg-transparent px-4 pt-3 pb-2 text-[15px] leading-relaxed text-[var(--rt-text)] placeholder:text-[var(--rt-text-3)] outline-none"
          />

          <div className="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = value ? `${value} @` : '@';
                  onChange(next);
                  setMentionQuery('');
                  setMentionStartIndex(next.length - 1);
                  requestAnimationFrame(() => textareaRef.current?.focus());
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg hover:bg-[var(--rt-hover)] text-[13.5px] text-[var(--rt-text-2)] cursor-pointer"
              >
                <AtSign className="w-4 h-4" />
                <span>指定</span>
              </button>

              {workspacePath && (
                <button
                  type="button"
                  onClick={() => setFilePickerOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[13.5px] cursor-pointer ${
                    filePickerOpen || attachedFiles.length > 0
                      ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                      : 'hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)]'
                  }`}
                >
                  <Paperclip className="w-4 h-4" />
                  <span>附加文件{attachedFiles.length > 0 ? ` (${attachedFiles.length})` : ''}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isRunning && (
                <button
                  type="button"
                  onClick={onStop}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[var(--rt-danger-text)] text-[13.5px] font-semibold cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>全部停止</span>
                </button>
              )}

              {(!isRunning || swarmEnabled) && (
                <button
                  type="button"
                  disabled={!value.trim()}
                  onClick={onSend}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] disabled:opacity-35 text-[14px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.5]" />
                  <span>并行发送</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
