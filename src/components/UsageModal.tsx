import React, { useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { UsageRecord } from '@shared/types';
import {
  formatCompactTokens,
  formatDuration,
  formatExactTokens,
  formatSpeed,
} from '../utils/format';

interface UsageModalProps {
  records: UsageRecord[];
  activeTableId: string;
  activeTableTitle: string;
  onClose: () => void;
  onClearUsage: (tableId?: string) => Promise<void>;
}

type Scope = 'table' | 'today' | 'all';

export const UsageModal: React.FC<UsageModalProps> = ({
  records,
  activeTableId,
  activeTableTitle,
  onClose,
  onClearUsage,
}) => {
  const [scope, setScope] = useState<Scope>('table');

  const filtered = useMemo(() => {
    if (scope === 'table') {
      return records.filter((r) => r.tableId === activeTableId);
    }
    if (scope === 'today') {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      return records.filter((r) => r.timestamp >= startOfDay.getTime());
    }
    return records;
  }, [records, scope, activeTableId]);

  const summary = useMemo(() => {
    let input = 0;
    let output = 0;
    let cache = 0;
    let reasoning = 0;
    let total = 0;
    let durationMs = 0;
    let speedSum = 0;
    let speedCount = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let costUsd = 0;

    for (const r of filtered) {
      input += r.inputTokens;
      output += r.outputTokens;
      cache += r.cacheReadTokens;
      reasoning += r.reasoningTokens;
      total += r.totalTokens;
      durationMs += r.durationMs;
      if (r.tokensPerSec && r.tokensPerSec > 0) {
        speedSum += r.tokensPerSec;
        speedCount++;
      }
      if (r.ttftMs && r.ttftMs > 0) {
        ttftSum += r.ttftMs;
        ttftCount++;
      }
      if (r.costUsd) costUsd += r.costUsd;
    }

    return {
      calls: filtered.length,
      input,
      output,
      cache,
      reasoning,
      total,
      durationMs,
      avgSpeed: speedCount > 0 ? speedSum / speedCount : undefined,
      avgTtft: ttftCount > 0 ? ttftSum / ttftCount : undefined,
      costUsd,
    };
  }, [filtered]);

  const byModel = useMemo(() => {
    const map = new Map<
      string,
      {
        model: string;
        calls: number;
        input: number;
        output: number;
        cache: number;
        total: number;
        durationMs: number;
        speedSum: number;
        speedCount: number;
        ttftSum: number;
        ttftCount: number;
      }
    >();

    for (const r of filtered) {
      const key = r.model || r.provider;
      const row = map.get(key) || {
        model: key,
        calls: 0,
        input: 0,
        output: 0,
        cache: 0,
        total: 0,
        durationMs: 0,
        speedSum: 0,
        speedCount: 0,
        ttftSum: 0,
        ttftCount: 0,
      };
      row.calls++;
      row.input += r.inputTokens;
      row.output += r.outputTokens;
      row.cache += r.cacheReadTokens;
      row.total += r.totalTokens;
      row.durationMs += r.durationMs;
      if (r.tokensPerSec) {
        row.speedSum += r.tokensPerSec;
        row.speedCount++;
      }
      if (r.ttftMs) {
        row.ttftSum += r.ttftMs;
        row.ttftCount++;
      }
      map.set(key, row);
    }

    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filtered]);

  const byAgent = useMemo(() => {
    const map = new Map<
      string,
      {
        handle: string;
        name: string;
        calls: number;
        total: number;
        output: number;
        speedSum: number;
        speedCount: number;
      }
    >();

    for (const r of filtered) {
      const key = r.agentHandle;
      const row = map.get(key) || {
        handle: r.agentHandle,
        name: r.agentName,
        calls: 0,
        total: 0,
        output: 0,
        speedSum: 0,
        speedCount: 0,
      };
      row.calls++;
      row.total += r.totalTokens;
      row.output += r.outputTokens;
      if (r.tokensPerSec) {
        row.speedSum += r.tokensPerSec;
        row.speedCount++;
      }
      map.set(key, row);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filtered]);

  const maxModelTokens = Math.max(1, ...byModel.map((m) => m.total));

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-6">
      <div className="w-full max-w-4xl max-h-[84vh] rounded-2xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--rt-border)] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-[16px] font-semibold text-[var(--rt-text)]">模型用量与性能统计</h2>
            <div className="inline-flex rounded-lg bg-[var(--rt-bg)] p-0.5 border border-[var(--rt-border)] text-[13px]">
              {(
                [
                  { id: 'table', label: `当前项目 (${activeTableTitle})` },
                  { id: 'today', label: '今日' },
                  { id: 'all', label: '全部历史' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScope(tab.id)}
                  className={`px-3 py-1 rounded-md cursor-pointer max-w-[180px] truncate ${
                    scope === tab.id
                      ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                      : 'text-[var(--rt-text-2)] hover:text-[var(--rt-text)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[var(--rt-surface-2)] border border-[var(--rt-border)] p-4">
              <div className="text-[13px] text-[var(--rt-text-3)]">总 Token</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[var(--rt-text)]">
                {formatCompactTokens(summary.total)}
              </div>
              <div className="mt-1 text-[12.5px] font-mono text-[var(--rt-text-2)]">
                入 {formatCompactTokens(summary.input)} · 出 {formatCompactTokens(summary.output)}
              </div>
            </div>

            <div className="rounded-xl bg-[var(--rt-surface-2)] border border-[var(--rt-border)] p-4">
              <div className="text-[13px] text-[var(--rt-text-3)]">平均生成速度</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[var(--rt-text)]">
                {summary.avgSpeed ? summary.avgSpeed.toFixed(1) : '—'}
                <span className="text-[13px] font-normal text-[var(--rt-text-3)] ml-1">tok/s</span>
              </div>
              <div className="mt-1 text-[12.5px] font-mono text-[var(--rt-text-2)]">
                平均首字 {summary.avgTtft ? formatDuration(summary.avgTtft) : '—'}
              </div>
            </div>

            <div className="rounded-xl bg-[var(--rt-surface-2)] border border-[var(--rt-border)] p-4">
              <div className="text-[13px] text-[var(--rt-text-3)]">缓存命中 / 思考</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[var(--rt-text)]">
                {formatCompactTokens(summary.cache)}
              </div>
              <div className="mt-1 text-[12.5px] font-mono text-[var(--rt-text-2)]">
                思考 {formatCompactTokens(summary.reasoning)} tok
              </div>
            </div>

            <div className="rounded-xl bg-[var(--rt-surface-2)] border border-[var(--rt-border)] p-4">
              <div className="text-[13px] text-[var(--rt-text-3)]">调用次数</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[var(--rt-text)]">
                {summary.calls}
              </div>
              <div className="mt-1 text-[12.5px] font-mono text-[var(--rt-text-2)]">
                耗时 {formatDuration(summary.durationMs)}
              </div>
            </div>
          </div>

          <div>
            <div className="text-[14px] font-semibold text-[var(--rt-text)] mb-2.5">按模型统计</div>
            {byModel.length === 0 ? (
              <div className="py-10 text-center text-[14px] text-[var(--rt-text-3)] border border-dashed border-[var(--rt-border)] rounded-xl">
                暂无用量记录，发送任务后这里会自动统计各模型的 Token 与速度
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--rt-border)] overflow-hidden">
                <table className="w-full text-[13px] tabular-nums">
                  <thead className="bg-[var(--rt-surface-2)] text-[var(--rt-text-2)] border-b border-[var(--rt-border)]">
                    <tr>
                      <th className="text-left py-2.5 px-3 font-semibold">模型</th>
                      <th className="text-right py-2.5 px-2.5 font-semibold">次数</th>
                      <th className="text-right py-2.5 px-2.5 font-semibold">输入</th>
                      <th className="text-right py-2.5 px-2.5 font-semibold">输出</th>
                      <th className="text-right py-2.5 px-2.5 font-semibold">缓存</th>
                      <th className="text-right py-2.5 px-2.5 font-semibold">速度</th>
                      <th className="text-right py-2.5 px-3 font-semibold">首字</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rt-border)]">
                    {byModel.map((row) => {
                      const pct = Math.max(4, Math.round((row.total / maxModelTokens) * 100));
                      return (
                        <tr key={row.model} className="hover:bg-[var(--rt-hover)]">
                          <td className="py-2.5 px-3">
                            <div className="text-[var(--rt-text)] font-medium truncate max-w-[220px]">
                              {row.model}
                            </div>
                            <div className="mt-1.5 h-1.5 w-36 rounded-full bg-[var(--rt-bg)] overflow-hidden">
                              <div
                                className="h-full bg-[var(--rt-text)] rounded-full"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </td>
                          <td className="text-right py-2.5 px-2.5 text-[var(--rt-text-2)]">{row.calls}</td>
                          <td className="text-right py-2.5 px-2.5 text-[var(--rt-text-2)]">
                            {formatExactTokens(row.input)}
                          </td>
                          <td className="text-right py-2.5 px-2.5 text-[var(--rt-text)] font-medium">
                            {formatExactTokens(row.output)}
                          </td>
                          <td className="text-right py-2.5 px-2.5 text-[var(--rt-text-3)]">
                            {row.cache > 0 ? formatExactTokens(row.cache) : '—'}
                          </td>
                          <td className="text-right py-2.5 px-2.5 text-[var(--rt-text)] font-semibold">
                            {row.speedCount > 0 ? formatSpeed(row.speedSum / row.speedCount) : '—'}
                          </td>
                          <td className="text-right py-2.5 px-3 text-[var(--rt-text-2)]">
                            {row.ttftCount > 0 ? formatDuration(row.ttftSum / row.ttftCount) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {byAgent.length > 0 && (
            <div>
              <div className="text-[14px] font-semibold text-[var(--rt-text)] mb-2.5">按成员统计</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {byAgent.map((a) => (
                  <div
                    key={a.handle}
                    className="rounded-xl bg-[var(--rt-surface-2)] border border-[var(--rt-border)] px-3.5 py-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--rt-text)] truncate">
                        {a.name}
                      </div>
                      <div className="text-[12.5px] text-[var(--rt-text-3)]">{a.calls} 次调用</div>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <div className="text-[13.5px] text-[var(--rt-text)]">
                        {formatCompactTokens(a.total)} tok
                      </div>
                      <div className="text-[12px] text-[var(--rt-text-2)]">
                        {a.speedCount > 0 ? formatSpeed(a.speedSum / a.speedCount) : '—'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--rt-border)] flex items-center justify-between text-[13px] text-[var(--rt-text-3)]">
          <span>若接口未返回精确 Token，数字前会以 ~ 标注本地估算值</span>
          <button
            type="button"
            onClick={() => void onClearUsage(scope === 'table' ? activeTableId : undefined)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{scope === 'table' ? '清空当前项目统计' : '清空全部统计'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
