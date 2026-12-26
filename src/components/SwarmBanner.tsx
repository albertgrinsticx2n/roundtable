import React from 'react';
import { Loader2, Pause, Play, Square, X } from 'lucide-react';
import type { AgentProfile, SwarmRunState } from '@shared/types';

interface SwarmBannerProps {
  swarm: SwarmRunState | null;
  runningAgentIds: string[];
  agents: AgentProfile[];
  onPause: () => void;
  onResume: () => void;
  onStopAgent: (agentId: string) => void;
  onStopAll: () => void;
}

export const SwarmBanner: React.FC<SwarmBannerProps> = ({
  swarm,
  runningAgentIds,
  agents,
  onPause,
  onResume,
  onStopAgent,
  onStopAll,
}) => {
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const isParallelRunning = !swarm && runningAgentIds.length >= 2;

  if (!swarm && !isParallelRunning) return null;
  if (swarm && swarm.status === 'settled' && runningAgentIds.length === 0) return null;

  return (
    <div className="border-b border-[var(--rt-border)] bg-[var(--rt-surface-2)] px-4 py-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap text-[13px]">
          <span className="font-semibold text-[var(--rt-text)]">
            {swarm ? `并行协作 · 第 ${swarm.round}/${swarm.maxRounds} 轮` : '并行执行中'}
          </span>

          {swarm
            ? Object.entries(swarm.memberStates).map(([agentId, state]) => {
                const agent = agentMap.get(agentId);
                if (!agent) return null;
                const isWorking = runningAgentIds.includes(agentId) || state === 'working';
                return (
                  <span
                    key={agentId}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-mono text-[12.5px] border ${
                      isWorking
                        ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] border-transparent font-semibold'
                        : state === 'done'
                          ? 'bg-[var(--rt-bg)] text-[var(--rt-text)] border-[var(--rt-border)]'
                          : state === 'error'
                            ? 'bg-[var(--rt-danger-bg)] text-[var(--rt-danger-text)] border-[var(--rt-danger-border)]'
                            : 'bg-transparent text-[var(--rt-text-3)] border-[var(--rt-border)]'
                    }`}
                  >
                    {isWorking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{agent.name}</span>
                    {isWorking && (
                      <button
                        type="button"
                        onClick={() => onStopAgent(agentId)}
                        className="ml-0.5 hover:opacity-70 cursor-pointer"
                        title={`仅停止 ${agent.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </span>
                );
              })
            : runningAgentIds.map((agentId) => {
                const agent = agentMap.get(agentId);
                if (!agent) return null;
                return (
                  <span
                    key={agentId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-mono text-[12.5px] bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold"
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{agent.name}</span>
                  </span>
                );
              })}
        </div>

        <div className="flex items-center gap-2 text-[13px]">
          {swarm && swarm.status === 'running' && (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--rt-bg)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[var(--rt-text)] cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>本轮后暂停</span>
            </button>
          )}
          {swarm && swarm.status === 'paused' && (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>继续</span>
            </button>
          )}
          <button
            type="button"
            onClick={onStopAll}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--rt-danger-bg)] border border-[var(--rt-danger-border)] text-[var(--rt-danger-text)] font-medium cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>全部停止</span>
          </button>
        </div>
      </div>
    </div>
  );
};
