import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { GitFileChange, WorkspaceEntry, WorkspaceSummary } from '../../shared/types';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-electron',
  'build',
  '.next',
  '.nuxt',
  'out',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.idea',
  '.vscode',
]);

const MAX_TREE_ENTRIES = 450;
const MAX_READ_BYTES = 120 * 1024;

export function assertSafePath(rootPath: string, relativePath: string): string {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`非法路径访问（超出工作区范围）: ${relativePath}`);
  }
  return resolvedTarget;
}

export function buildWorkspaceTree(rootPath: string, maxDepth = 4): WorkspaceEntry[] {
  let count = 0;

  function walk(currentDir: string, depth: number): WorkspaceEntry[] {
    if (depth > maxDepth || count >= MAX_TREE_ENTRIES) return [];
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return [];
    }

    // Directories first, then alphabetical
    dirents.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) {
        return a.isDirectory() ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });

    const entries: WorkspaceEntry[] = [];
    for (const dirent of dirents) {
      if (count >= MAX_TREE_ENTRIES) break;
      if (dirent.isDirectory() && IGNORED_DIRS.has(dirent.name)) continue;

      const fullPath = path.join(currentDir, dirent.name);
      const relativePath = path.relative(rootPath, fullPath).replace(/\\/g, '/');
      count++;

      if (dirent.isDirectory()) {
        entries.push({
          name: dirent.name,
          relativePath,
          isDirectory: true,
          children: walk(fullPath, depth + 1),
        });
      } else {
        let size: number | undefined;
        try {
          size = fs.statSync(fullPath).size;
        } catch {
          size = undefined;
        }
        entries.push({
          name: dirent.name,
          relativePath,
          isDirectory: false,
          size,
        });
      }
    }
    return entries;
  }

  return walk(rootPath, 0);
}

export function flattenFilePaths(entries: WorkspaceEntry[], limit = 120): string[] {
  const result: string[] = [];
  const visit = (nodes: WorkspaceEntry[]) => {
    for (const node of nodes) {
      if (result.length >= limit) return;
      if (node.isDirectory) {
        if (node.children) visit(node.children);
      } else {
        result.push(node.relativePath);
      }
    }
  };
  visit(entries);
  return result;
}

export function readWorkspaceFile(
  rootPath: string,
  relativePath: string,
): { content: string; truncated: boolean; size: number } {
  const fullPath = assertSafePath(rootPath, relativePath);
  const stat = fs.statSync(fullPath);
  if (stat.isDirectory()) {
    throw new Error(`${relativePath} 是一个目录而非文件`);
  }

  const readSize = Math.min(stat.size, MAX_READ_BYTES);
  const fd = fs.openSync(fullPath, 'r');
  try {
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, 0);
    // Basic binary check (null byte in first 4KB)
    const sampleLen = Math.min(buffer.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (buffer[i] === 0) {
        return {
          content: `[二进制文件，大小 ${stat.size} 字节，无法以纯文本预览]`,
          truncated: true,
          size: stat.size,
        };
      }
    }
    return {
      content: buffer.toString('utf8'),
      truncated: stat.size > MAX_READ_BYTES,
      size: stat.size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function writeWorkspaceFile(
  rootPath: string,
  relativePath: string,
  content: string,
): { relativePath: string; bytesWritten: number } {
  const fullPath = assertSafePath(rootPath, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  return {
    relativePath: relativePath.replace(/\\/g, '/'),
    bytesWritten: Buffer.byteLength(content, 'utf8'),
  };
}

export interface SearchMatch {
  path: string;
  line: number;
  preview: string;
}

export function searchWorkspaceText(
  rootPath: string,
  query: string,
  maxMatches = 40,
): SearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const matches: SearchMatch[] = [];

  function walk(dir: string, depth: number) {
    if (depth > 6 || matches.length >= maxMatches) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const dirent of dirents) {
      if (matches.length >= maxMatches) break;
      if (dirent.isDirectory()) {
        if (!IGNORED_DIRS.has(dirent.name)) {
          walk(path.join(dir, dirent.name), depth + 1);
        }
        continue;
      }

      const fullPath = path.join(dir, dirent.name);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 250 * 1024) continue;
        const buf = fs.readFileSync(fullPath);
        if (buf.subarray(0, Math.min(buf.length, 1024)).includes(0)) continue;

        const text = buf.toString('utf8');
        const lines = text.split(/\r?\n/);
        const rel = path.relative(rootPath, fullPath).replace(/\\/g, '/');
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(needle)) {
            matches.push({
              path: rel,
              line: i + 1,
              preview: lines[i].trim().slice(0, 180),
            });
            if (matches.length >= maxMatches) break;
          }
        }
      } catch {
        // skip unreadable files
      }
    }
  }

  walk(rootPath, 0);
  return matches;
}

function runGit(rootPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd: rootPath, timeout: 4000, windowsHide: true },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(String(stdout || ''));
      },
    );
  });
}

export async function inspectWorkspace(rootPath: string): Promise<WorkspaceSummary> {
  if (!fs.existsSync(rootPath)) {
    throw new Error(`工作区目录不存在: ${rootPath}`);
  }

  const tree = buildWorkspaceTree(rootPath, 4);
  let isGitRepo = false;
  let gitBranch: string | undefined;
  let gitChanges: GitFileChange[] = [];

  try {
    const branchOut = await runGit(rootPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    isGitRepo = true;
    gitBranch = branchOut.trim();

    const statusOut = await runGit(rootPath, ['status', '--short']);
    gitChanges = statusOut
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .slice(0, 80)
      .map((line) => ({
        status: line.slice(0, 2).trim() || 'M',
        path: line.slice(3).trim(),
      }));
  } catch {
    isGitRepo = false;
  }

  return {
    rootPath,
    isGitRepo,
    gitBranch,
    gitChanges,
    tree,
  };
}
