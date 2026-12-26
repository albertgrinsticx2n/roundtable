import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, RefreshCw, Search } from 'lucide-react';
import { getAgentCurrentModel, getPresetsForAgent } from '@shared/models';
import type { AgentProfile } from '@shared/types';

interface ModelPickerPopoverProps {
  agent: AgentProfile;
  codexDefaultModel?: string;
  align?: 'left' | 'right';
  onSelectModel: (model: string) => Promise<void>;
  onClose: () => void;
}

export const ModelPickerPopover: React.FC<ModelPickerPopoverProps> = ({
  agent,
  codexDefaultModel,
  align = 'right',
  onSelectModel,
  onClose,
}) => {
  const currentModel = getAgentCurrentModel(agent);
  const presets = getPresetsForAgent(agent.provider, agent.apiConfig?.baseUrl, codexDefaultModel);

  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [fetchErr, setFetchErr] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const handleFetchLive = async () => {
    setFetching(true);
    setFetchErr(null);
    try {
      const res = await window.roundtable.fetchAgentModels(agent);
      if (res.ok) {
        setFetchedModels(res.models);
      } else {
        setFetchErr(res.error || '拉取失败，请检查 API Key 或网络');
      }
    } catch (err) {
      setFetchErr(err instanceof Error ? err.message : '拉取失败');
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    if (
      agent.kind === 'api' &&
      (agent.apiConfig?.apiKey?.trim() ||
        /localhost|127\.0\.0\.1/i.test(agent.apiConfig?.baseUrl || ''))
    ) {
      void handleFetchLive();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id]);

  const combined = useMemo(() => {
    const presetMap = new Map(presets.map((p) => [p.id, p]));
    const list: Array<{ id: string; label: string; note?: string }> = [...presets];
    for (const m of fetchedModels) {
      if (!presetMap.has(m)) {
        list.push({ id: m, label: m });
      }
    }
    if (currentModel && !list.some((item) => item.id === currentModel)) {
      list.unshift({ id: currentModel, label: currentModel, note: '当前模型' });
    }
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        (item.note && item.note.toLowerCase().includes(q)),
    );
  }, [presets, fetchedModels, currentModel, query]);

  const applyModel = async (model: string) => {
    await onSelectModel(model);
    onClose();
  };

  return (
    <div
      className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-full mt-2 w-80 rounded-xl bg-[var(--rt-panel)] border border-[var(--rt-border-strong)] shadow-2xl p-2.5 z-50`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--rt-border)]">
        <span className="text-[14px] font-semibold text-[var(--rt-text)] truncate">
          {agent.name} · 选择模型
        </span>
        {agent.kind === 'api' && (
          <button
            type="button"
            disabled={fetching}
            onClick={() => void handleFetchLive()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[13px] text-[var(--rt-text)] cursor-pointer shrink-0"
          >
            {fetching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>拉取列表</span>
          </button>
        )}
      </div>

      <div className="mt-2 relative flex items-center bg-[var(--rt-bg)] border border-[var(--rt-border)] focus-within:border-[var(--rt-border-strong)] rounded-lg px-2.5">
        <Search className="w-4 h-4 text-[var(--rt-text-3)] shrink-0 mr-1.5" />
        <input
          type="text"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim()) void applyModel(query.trim());
            if (e.key === 'Escape') onClose();
          }}
          placeholder="搜索或输入模型名回车..."
          className="w-full py-1.5 bg-transparent text-[13.5px] text-[var(--rt-text)] placeholder:text-[var(--rt-text-3)] outline-none"
        />
      </div>

      {fetchErr && (
        <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[12.5px] text-[var(--rt-danger-text)]">
          {fetchErr}
        </div>
      )}

      <div className="mt-2 max-h-64 overflow-y-auto space-y-1">
        {combined.map((opt) => {
          const selected = opt.id === currentModel;
          return (
            <button
              key={opt.id || '__default__'}
              type="button"
              onClick={() => void applyModel(opt.id)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                selected
                  ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold'
                  : 'hover:bg-[var(--rt-hover)] text-[var(--rt-text)]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[13.5px] truncate">{opt.label}</div>
                {opt.note && (
                  <div
                    className={`text-[12px] truncate ${
                      selected ? 'opacity-80' : 'text-[var(--rt-text-3)]'
                    }`}
                  >
                    {opt.note}
                  </div>
                )}
              </div>
              {selected && <Check className="w-4 h-4 shrink-0" />}
            </button>
          );
        })}

        {query.trim() && !combined.some((o) => o.id === query.trim()) && (
          <button
            type="button"
            onClick={() => void applyModel(query.trim())}
            className="w-full px-2.5 py-2 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] text-left text-[13.5px] text-[var(--rt-text)] cursor-pointer"
          >
            使用自定义模型：{query.trim()}
          </button>
        )}
      </div>
    </div>
  );
};
