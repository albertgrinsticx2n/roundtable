import React from 'react';
import { Folder, Plus, Settings2, Trash2 } from 'lucide-react';
import type { RoundtableSession } from '@shared/types';

interface SidebarProps {
  tables: RoundtableSession[];
  activeTableId: string;
  agentCount: number;
  onSelectTable: (tableId: string) => void;
  onCreateTable: () => void;
  onDeleteTable: (tableId: string) => void;
  onOpenAgentStudio: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  tables,
  activeTableId,
  agentCount,
  onSelectTable,
  onCreateTable,
  onDeleteTable,
  onOpenAgentStudio,
}) => {
  return (
    <aside className="w-[236px] shrink-0 bg-[var(--rt-panel)] border-r border-[var(--rt-border)] flex flex-col select-none">
      <div className="p-3">
        <button
          type="button"
          onClick={onCreateTable}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[14px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>新建项目圆桌</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 pb-2 space-y-1">
        {tables.map((table) => {
          const isActive = table.id === activeTableId;
          const folderName = table.workspacePath
            ? table.workspacePath.split(/[\\/]/).filter(Boolean).pop()
            : null;

          return (
            <div
              key={table.id}
              onClick={() => onSelectTable(table.id)}
              className={`group rounded-lg px-3 py-2.5 transition-colors cursor-pointer border ${
                isActive
                  ? 'bg-[var(--rt-surface-2)] border-[var(--rt-border-strong)] text-[var(--rt-text)] font-medium'
                  : 'border-transparent text-[var(--rt-text-2)] hover:bg-[var(--rt-hover)] hover:text-[var(--rt-text)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] truncate">{table.title}</span>
                {tables.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteTable(table.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[var(--rt-bg)] text-[var(--rt-text-3)] hover:text-[var(--rt-text)] transition-opacity cursor-pointer"
                    title="删除"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {folderName && (
                <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-[var(--rt-text-3)] truncate">
                  <Folder className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate font-mono">{folderName}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-3 border-t border-[var(--rt-border)]">
        <button
          type="button"
          onClick={onOpenAgentStudio}
          className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[var(--rt-text)] text-[14px] font-medium transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Settings2 className="w-4 h-4" />
            <span>成员与模型设置</span>
          </span>
          <span className="text-[13px] tabular-nums text-[var(--rt-text-2)]">{agentCount}</span>
        </button>
      </div>
    </aside>
  );
};
