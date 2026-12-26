import type { WorkspaceAccessMode } from '../../../shared/types';
import {
  buildWorkspaceTree,
  flattenFilePaths,
  readWorkspaceFile,
  searchWorkspaceText,
  writeWorkspaceFile,
} from '../workspace';

export interface ToolSpec {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

export function getWorkspaceToolSpecs(
  workspacePath: string | null,
  access: WorkspaceAccessMode | undefined,
): ToolSpec[] {
  if (!workspacePath || !access || access === 'none') {
    return [];
  }

  const readTools: ToolSpec[] = [
    {
      name: 'list_files',
      description: '列出当前绑定工作区目录中的文件树路径，便于快速了解项目结构。',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: '返回文件数量上限（默认 120）',
          },
        },
        required: [],
      },
    },
    {
      name: 'read_file',
      description: '读取工作区中指定相对路径的文本文件内容。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于工作区根目录的文件路径，例如 src/App.tsx',
          },
        },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: '在工作区源码和文档中搜索关键词，返回匹配的文件路径与行号。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '要搜索的文本关键词（不区分大小写）',
          },
        },
        required: ['query'],
      },
    },
  ];

  if (access === 'read-write') {
    readTools.push({
      name: 'write_file',
      description: '创建或覆盖写入工作区中指定相对路径的文本文件。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于工作区根目录的目标文件路径',
          },
          content: {
            type: 'string',
            description: '完整的文件内容',
          },
        },
        required: ['path', 'content'],
      },
    });
  }

  return readTools;
}

export function describeToolCall(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'list_files':
      return '列出工作区文件';
    case 'read_file':
      return `读取文件 ${String(args.path || '')}`;
    case 'search_files':
      return `搜索工作区 "${String(args.query || '')}"`;
    case 'write_file':
      return `写入文件 ${String(args.path || '')}`;
    default:
      return `调用工具 ${name}`;
  }
}

export function executeWorkspaceTool(
  workspacePath: string,
  access: WorkspaceAccessMode,
  name: string,
  args: Record<string, unknown>,
): string {
  try {
    if (name === 'list_files') {
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 250) : 120;
      const tree = buildWorkspaceTree(workspacePath, 4);
      const files = flattenFilePaths(tree, limit);
      return JSON.stringify({ root: workspacePath, count: files.length, files }, null, 2);
    }

    if (name === 'read_file') {
      const relPath = String(args.path || '').trim();
      if (!relPath) return JSON.stringify({ error: '缺少 path 参数' });
      const res = readWorkspaceFile(workspacePath, relPath);
      return JSON.stringify(res);
    }

    if (name === 'search_files') {
      const query = String(args.query || '').trim();
      if (!query) return JSON.stringify({ error: '缺少 query 参数' });
      const matches = searchWorkspaceText(workspacePath, query, 40);
      return JSON.stringify({ query, count: matches.length, matches }, null, 2);
    }

    if (name === 'write_file') {
      if (access !== 'read-write') {
        return JSON.stringify({ error: '当前 Agent 只有只读工作区权限，无法写入文件' });
      }
      const relPath = String(args.path || '').trim();
      const content = typeof args.content === 'string' ? args.content : '';
      if (!relPath) return JSON.stringify({ error: '缺少 path 参数' });
      const res = writeWorkspaceFile(workspacePath, relPath, content);
      return JSON.stringify({ ok: true, ...res });
    }

    return JSON.stringify({ error: `未知工具: ${name}` });
  } catch (err) {
    return JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
  }
}
