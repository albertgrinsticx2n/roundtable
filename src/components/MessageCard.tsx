import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Loader2,
  Paperclip,
  Square,
} from 'lucide-react';
import { tokenizeMentions } from '@shared/mentions';
import type { AgentProfile, RoundtableMessage } from '@shared/types';
import {
  formatDuration,
  formatExactTokens,
  formatSpeed,
} from '../utils/format';
import { MarkdownView } from './MarkdownView';

interface MessageCardProps {
  message: RoundtableMessage;
  allAgents: AgentProfile[];
  seatedAgents: AgentProfile[];
  isTableRunning: boolean;
  onHandoff: (fromMessageId: string, toAgentId: string, note: string) => void;
  onStopAgent?: (agentId: string) => void;
}

export const MessageCard: React.FC<MessageCardProps> = ({
  message,
  allAgents,
  seatedAgents,
  isTableRunning,
  onHandoff,
  onStopAgent,
}) => {
  const [copied, setCopied] = useState(false);
  const [showProcess, setShowProcess] = useState(false);
  const [handoffTargetId, setHandoffTargetId] = useState<string | null>(null);
  const [handoffNote, setHandoffNote] = useState('');

  const agentByHandle = new Map(allAgents.map((a) => [a.handle.toLowerCase(), a]));
  const handoffCandidates = seatedAgents.length > 0 ? seatedAgents : allAgents.slice(0, 5);

  const handleCopy = () => {
    void navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const submitHandoff = () => {
    if (!handoffTargetId || isTableRunning) return;
    onHandoff(message.id, handoffTargetId, handoffNote);
    setHandoffTargetId(null);
    setHandoffNote('');
  };

  if (message.senderType === 'user') {
    const segments = tokenizeMentions(message.content);

    return (
      <div className="flex justify-end py-2.5">
        <div className="max-w-[82%] rounded-2xl bg-[var(--rt-surface-2)] border border-[var(--rt-border-strong)] px-4 py-3">
          <div className="text-[15px] leading-relaxed text-[var(--rt-text)] whitespace-pre-wrap break-words">
            {segments.map((seg, i) => {
              if (seg.type === 'mention' && seg.handle) {
                const lower = seg.handle.toLowerCase();
                const isAll = lower === 'all' || lower === '全体' || lower === '所有人';
                const matched = agentByHandle.get(lower);
                if (matched || isAll) {
                  return (
                    <span
                      key={i}
                      className="font-mono font-semibold underline underline-offset-4"
                    >
                      @{matched ? matched.handle : seg.handle}
                    </span>
                  );
                }
              }
              return <React.Fragment key={i}>{seg.value}</React.Fragment>;
            })}
          </div>

          {message.attachedFiles && message.attachedFiles.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {message.attachedFiles.map((file) => (
                <span
                  key={file}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--rt-bg)] border border-[var(--rt-border)] text-[12.5px] font-mono text-[var(--rt-text-2)]"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  {file}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const snap = message.agentSnapshot || {
    handle: 'agent',
    name: 'Agent',
    role: '',
    avatar: 'AI',
    provider: 'demo' as const,
  };
  const isStreaming = message.status === 'streaming' || message.status === 'pending';
  const hasProcess = Boolean(message.thinking?.trim()) || message.activities.length > 0;
  const processExpanded =
    showProcess || (isStreaming && message.activities.length > 0 && !message.content);
  const selectedTarget = handoffCandidates.find((a) => a.id === handoffTargetId);
  const usage = message.usage;
  const estPrefix = usage?.estimated ? '~' : '';

  return (
    <article className="py-5 border-b border-[var(--rt-border)] last:border-b-0">
      <div className="flex items-center justify-between gap-3 mb-2.5 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-md bg-[var(--rt-surface-2)] border border-[var(--rt-border-strong)] flex items-center justify-center text-[12px] font-mono font-semibold text-[var(--rt-text)] shrink-0">
            {(snap.avatar || 'AI').slice(0, 2).toUpperCase()}
          </span>
          <span className="text-[15px] font-semibold text-[var(--rt-text)]">{snap.name}</span>
          <span className="font-mono text-[13px] text-[var(--rt-text-3)]">@{snap.handle}</span>
          {(usage?.model || snap.modelLabel) && (
            <span className="text-[12.5px] font-mono px-2 py-0.5 rounded bg-[var(--rt-surface-2)] border border-[var(--rt-border)] text-[var(--rt-text-2)] truncate">
              {usage?.model || snap.modelLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-[13px] tabular-nums text-[var(--rt-text-2)] shrink-0">
          {isStreaming ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-[var(--rt-text)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {usage?.tokensPerSec
                  ? `${estPrefix}${formatSpeed(usage.tokensPerSec)}`
                  : '执行中'}
              </span>
              {onStopAgent && message.agentId && (
                <button
                  type="button"
                  onClick={() => onStopAgent(message.agentId!)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[var(--rt-danger-text)] cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>停</span>
                </button>
              )}
            </>
          ) : (
            <>
              {message.status === 'aborted' && <span>已中止</span>}
              {message.status === 'error' && (
                <span className="text-[var(--rt-danger-text)]">出错</span>
              )}
              {usage?.tokensPerSec && (
                <span className="font-semibold text-[var(--rt-text)]">
                  {estPrefix}{formatSpeed(usage.tokensPerSec)}
                </span>
              )}
              {usage?.durationMs && <span>{formatDuration(usage.durationMs)}</span>}
            </>
          )}
        </div>
      </div>

      {message.handoffNote && (
        <div className="mb-2.5 flex items-center gap-1.5 text-[13px] text-[var(--rt-text-3)]">
          <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{message.handoffNote}</span>
        </div>
      )}

      {hasProcess && (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => setShowProcess((v) => !v)}
            className="inline-flex items-center gap-1 text-[13px] text-[var(--rt-text-3)] hover:text-[var(--rt-text)] cursor-pointer"
          >
            {processExpanded ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
            <span>
              思考与执行过程
              {message.activities.length > 0 ? ` (${message.activities.length})` : ''}
            </span>
          </button>

          {processExpanded && (
            <div className="mt-2 pl-3 border-l-2 border-[var(--rt-border-strong)] space-y-1.5 text-[13px] text-[var(--rt-text-2)]">
              {message.activities.map((act) => (
                <div key={act.id} className="font-mono">
                  <div>{act.title}</div>
                  {act.detail && (
                    <div className="text-[12.5px] text-[var(--rt-text-3)] mt-0.5 whitespace-pre-wrap line-clamp-3">
                      {act.detail}
                    </div>
                  )}
                </div>
              ))}
              {message.thinking?.trim() && (
                <div className="text-[13px] leading-relaxed text-[var(--rt-text-3)] whitespace-pre-wrap max-h-44 overflow-y-auto pt-1">
                  {message.thinking}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div>
        {message.content ? (
          <MarkdownView content={message.content} />
        ) : isStreaming ? (
          <div className="text-[14px] text-[var(--rt-text-2)] py-1">正在思考...</div>
        ) : null}

        {message.error && (
          <div className="mt-3 px-3.5 py-2.5 rounded-lg bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[13.5px] text-[var(--rt-danger-text)] whitespace-pre-wrap">
            {message.error}
          </div>
        )}
      </div>

      {!isStreaming && usage && (
        <div className="mt-3.5 flex items-center gap-x-4 gap-y-1 flex-wrap text-[12.5px] tabular-nums text-[var(--rt-text-2)]">
          <span>输入 {estPrefix}{formatExactTokens(usage.inputTokens)}</span>
          <span>输出 {estPrefix}{formatExactTokens(usage.outputTokens)}</span>
          {Boolean(usage.cacheReadTokens) && (
            <span>缓存 {formatExactTokens(usage.cacheReadTokens)}</span>
          )}
          {Boolean(usage.reasoningTokens) && (
            <span>思考 {formatExactTokens(usage.reasoningTokens)}</span>
          )}
          <span>总计 {estPrefix}{formatExactTokens(usage.totalTokens)} tok</span>
          {usage.tokensPerSec && (
            <span className="font-semibold text-[var(--rt-text)]">
              {estPrefix}{formatSpeed(usage.tokensPerSec)}
            </span>
          )}
          {usage.ttftMs && <span>首字 {formatDuration(usage.ttftMs)}</span>}
          {usage.durationMs && <span>耗时 {formatDuration(usage.durationMs)}</span>}
        </div>
      )}

      {!isStreaming && (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap text-[13px]">
              <span className="text-[var(--rt-text-3)] mr-1">接力给</span>
              {handoffCandidates.map((target) => {
                const isSelected = handoffTargetId === target.id;
                return (
                  <button
                    key={target.id}
                    type="button"
                    disabled={isTableRunning}
                    onClick={() => {
                      if (isSelected) {
                        setHandoffTargetId(null);
                      } else {
                        setHandoffTargetId(target.id);
                        setHandoffNote('');
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md font-mono text-[13px] border transition-colors cursor-pointer disabled:opacity-40 ${
                      isSelected
                        ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] border-transparent font-semibold'
                        : 'bg-[var(--rt-surface-2)] border-[var(--rt-border)] text-[var(--rt-text)] hover:bg-[var(--rt-hover)]'
                    }`}
                  >
                    @{target.handle}
                  </button>
                );
              })}
            </div>

            {message.content && (
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md hover:bg-[var(--rt-hover)] text-[13px] text-[var(--rt-text-2)] cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? '已复制' : '复制'}</span>
              </button>
            )}
          </div>

          {selectedTarget && (
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                autoFocus
                value={handoffNote}
                onChange={(e) => setHandoffNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitHandoff();
                  if (e.key === 'Escape') setHandoffTargetId(null);
                }}
                placeholder={`交代给 @${selectedTarget.handle} 的任务（留空直接承接，回车发送）...`}
                className="flex-1 bg-[var(--rt-bg)] border border-[var(--rt-border-strong)] rounded-lg px-3 py-2 text-[13.5px] text-[var(--rt-text)] placeholder:text-[var(--rt-text-3)] outline-none"
              />
              <button
                type="button"
                onClick={submitHandoff}
                className="px-4 py-2 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[13.5px] font-semibold cursor-pointer shrink-0"
              >
                交给 @{selectedTarget.handle}
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
};
