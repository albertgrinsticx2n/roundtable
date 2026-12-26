import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  Paperclip,
  RefreshCw,
  X,
} from 'lucide-react';
import type { WorkspaceEntry, WorkspaceSummary } from '@shared/types';

interface WorkspaceDrawerProps {
  workspacePath: string | null;
  workspace: WorkspaceSummary | null;
  loading: boolean;
  attachedFiles: string[];
  onClose: () => void;
  onPickWorkspace: () => void;
  onDetachWorkspace: () => void;
  onRefresh: () => void;
  onOpenFolder: (path: string) => void;
  onToggleAttachFile: (relPath: string) => void;
}

export const WorkspaceDrawer: React.FC<WorkspaceDrawerProps> = ({
  workspacePath,
  workspace,
  loading,
  attachedFiles,
  onClose,
  onPickWorkspace,
  onDetachWorkspace,
  onRefresh,
  onOpenFolder,
  onToggleAttachFile,
}) => {
  const [previewFile, setPreviewFile] = useState<{ path: string; content: string } | null>(null);

  const openPreview = async (relPath: string) => {
    if (!workspacePath) return;
    try {
      const res = await window.roundtable.readWorkspaceFile(workspacePath, relPath);
      setPreviewFile({ path: relPath, content: res.content });
    } catch (err) {
      setPreviewFile({
        path: relPath,
        content: err instanceof Error ? err.message : '无法读取文件',
      });
    }
  };

  return (
    <aside className="w-[310px] shrink-0 bg-[var(--rt-panel)] border-l border-[var(--rt-border)] flex flex-col">
      <div className="px-3.5 py-2.5 border-b border-[var(--rt-border)] flex items-center justify-between">
        <span className="text-[14px] font-semibold text-[var(--rt-text)]">项目目录</span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 border-b border-[var(--rt-border)] space-y-2.5">
        {workspacePath ? (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[var(--rt-text)] truncate">
                  {workspacePath.split(/[\\/]/).filter(Boolean).pop()}
                </div>
                <div
                  className="text-[12.5px] font-mono text-[var(--rt-text-3)] truncate mt-0.5"
                  title={workspacePath}
                >
                  {workspacePath}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onRefresh}
                  className="p-1.5 rounded hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
                  title="刷新"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenFolder(workspacePath)}
                  className="p-1.5 rounded hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)] cursor-pointer"
                  title="在资源管理器中打开"
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onPickWorkspace}
                className="flex-1 py-1.5 rounded-lg bg-[var(--rt-surface-2)] hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[13px] text-[var(--rt-text)] cursor-pointer"
              >
                切换目录
              </button>
              <button
                type="button"
                onClick={onDetachWorkspace}
                className="px-3 py-1.5 rounded-lg hover:bg-[var(--rt-hover)] border border-[var(--rt-border)] text-[13px] text-[var(--rt-text-2)] cursor-pointer"
              >
                解绑
              </button>
            </div>

            {workspace?.isGitRepo && (
              <div className="flex items-center justify-between text-[12.5px] text-[var(--rt-text-2)]">
                <span className="inline-flex items-center gap-1 font-mono">
                  <GitBranch className="w-3.5 h-3.5" />
                  {workspace.gitBranch || 'HEAD'}
                </span>
                <span>
                  {workspace.gitChanges.length > 0 ? `${workspace.gitChanges.length} 处变更` : '工作区干净'}
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="py-5 text-center space-y-3">
            <div className="text-[13.5px] text-[var(--rt-text-2)]">
              绑定项目文件夹后，所有 AI 可直接读取与修改同一份项目代码
            </div>
            <button
              type="button"
              onClick={onPickWorkspace}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] text-[13.5px] font-semibold cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              <span>选择项目文件夹</span>
            </button>
          </div>
        )}
      </div>

      {workspace && (
        <div className="flex-1 overflow-y-auto p-2">
          {workspace.tree.map((entry) => (
            <TreeItem
              key={entry.relativePath}
              entry={entry}
              depth={0}
              attachedFiles={attachedFiles}
              onPreview={(p) => void openPreview(p)}
              onToggleAttach={onToggleAttachFile}
            />
          ))}
        </div>
      )}

      {previewFile && (
        <div className="h-[42%] border-t border-[var(--rt-border)] bg-[var(--rt-code-bg)] flex flex-col">
          <div className="px-3 py-2 border-b border-[var(--rt-border)] flex items-center justify-between gap-2 text-[12.5px]">
            <span className="font-mono text-[var(--rt-text)] truncate">{previewFile.path}</span>
            <button
              type="button"
              onClick={() => setPreviewFile(null)}
              className="p-0.5 text-[var(--rt-text-2)] hover:text-[var(--rt-text)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <pre className="flex-1 overflow-auto p-3 text-[12.5px] leading-5 font-mono text-[var(--rt-text-2)] m-0">
            {previewFile.content}
          </pre>
        </div>
      )}
    </aside>
  );
};

const TreeItem: React.FC<{
  entry: WorkspaceEntry;
  depth: number;
  attachedFiles: string[];
  onPreview: (relPath: string) => void;
  onToggleAttach: (relPath: string) => void;
}> = ({ entry, depth, attachedFiles, onPreview, onToggleAttach }) => {
  const [open, setOpen] = useState(depth < 1);
  const isAttached = attachedFiles.includes(entry.relativePath);

  if (entry.isDirectory) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="w-full flex items-center gap-1.5 py-1.5 px-1.5 rounded-md hover:bg-[var(--rt-hover)] text-[13.5px] text-[var(--rt-text)] cursor-pointer"
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--rt-text-3)] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--rt-text-3)] shrink-0" />
          )}
          <Folder className="w-4 h-4 text-[var(--rt-text-3)] shrink-0" />
          <span className="truncate">{entry.name}</span>
        </button>
        {open &&
          entry.children?.map((child) => (
            <TreeItem
              key={child.relativePath}
              entry={child}
              depth={depth + 1}
              attachedFiles={attachedFiles}
              onPreview={onPreview}
              onToggleAttach={onToggleAttach}
            />
          ))}
      </div>
    );
  }

  return (
    <div
      className={`group flex items-center justify-between gap-1 py-1.5 px-1.5 rounded-md text-[13px] ${
        isAttached
          ? 'bg-[var(--rt-accent-bg)] text-[var(--rt-accent-text)] font-medium'
          : 'hover:bg-[var(--rt-hover)] text-[var(--rt-text-2)]'
      }`}
      style={{ paddingLeft: `${depth * 14 + 22}px` }}
    >
      <button
        type="button"
        onClick={() => onPreview(entry.relativePath)}
        className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
      >
        <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
        <span className="truncate font-mono">{entry.name}</span>
      </button>
      <button
        type="button"
        onClick={() => onToggleAttach(entry.relativePath)}
        className={`opacity-0 group-hover:opacity-100 p-0.5 rounded cursor-pointer ${
          isAttached ? 'opacity-100' : ''
        }`}
        title={isAttached ? '取消附加' : '附加到对话'}
      >
        <Paperclip className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
