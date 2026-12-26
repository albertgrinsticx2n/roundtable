import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClaudeAuthStatus, CodexAuthStatus, DetectedCliInfo } from '../../shared/types';

function quoteCmdArg(arg: string): string {
  if (!/[\s"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function execFileAsync(
  command: string,
  args: string[],
  timeoutMs = 5000,
  customEnv?: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
    const actualCmd = isWinBatch ? process.env.ComSpec || 'cmd.exe' : command;
    const actualArgs = isWinBatch
      ? ['/d', '/s', '/c', [quoteCmdArg(command), ...args.map(quoteCmdArg)].join(' ')]
      : args;

    execFile(
      actualCmd,
      actualArgs,
      {
        timeout: timeoutMs,
        windowsHide: true,
        env: customEnv || { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });
}

export function buildOfficialClaudeEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    PYTHONIOENCODING: 'utf-8',
  };
  delete env.CLAUDECODE;
  delete env.ANTHROPIC_BASE_URL;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.ANTHROPIC_API_KEY;
  return env;
}

/**
 * Locate an executable on PATH (handles Windows .exe/.cmd prioritization cleanly).
 */
export async function locateExecutable(command: string): Promise<string | null> {
  const trimmed = command.trim();
  if (!trimmed) return null;

  if (trimmed.includes(path.sep) || trimmed.includes('/')) {
    return fs.existsSync(trimmed) ? trimmed : null;
  }

  const lookupCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const { stdout } = await execFileAsync(lookupCmd, [trimmed], 3000);
    const candidates = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (candidates.length === 0) return null;

    if (process.platform === 'win32') {
      const exe = candidates.find((c) => /\.exe$/i.test(c));
      if (exe) return exe;
      const cmd = candidates.find((c) => /\.(cmd|bat)$/i.test(c));
      if (cmd) return cmd;
    }
    return candidates[0];
  } catch {
    return null;
  }
}

async function probeCli(
  provider: DetectedCliInfo['provider'],
  command: string,
  versionArgs: string[] = ['--version'],
): Promise<DetectedCliInfo> {
  const resolved = await locateExecutable(command);
  if (!resolved) {
    return { provider, command, installed: false };
  }

  try {
    const { stdout, stderr } = await execFileAsync(resolved, versionArgs, 5000);
    const firstLine = (stdout || stderr)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return {
      provider,
      command,
      installed: true,
      path: resolved,
      version: firstLine?.slice(0, 80),
    };
  } catch {
    return {
      provider,
      command,
      installed: true,
      path: resolved,
    };
  }
}

export async function detectInstalledClis(): Promise<DetectedCliInfo[]> {
  return Promise.all([
    probeCli('claude-cli', 'claude', ['--version']),
    probeCli('codex-cli', 'codex', ['--version']),
    probeCli('gemini-cli', 'gemini', ['--version']),
    probeCli('ollama', 'ollama', ['--version']),
  ]);
}

function readUserClaudeProxyUrl(): string | undefined {
  try {
    const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
    if (!fs.existsSync(settingsPath)) return undefined;
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as { env?: Record<string, unknown> };
    const baseUrl = parsed?.env?.ANTHROPIC_BASE_URL;
    if (typeof baseUrl === 'string' && baseUrl.trim()) {
      return baseUrl.trim();
    }
  } catch {
    // ignore unreadable settings
  }
  return undefined;
}

/**
 * Checks whether official Anthropic Claude OAuth is signed in (ignoring user settings.json third-party proxy).
 */
export async function getClaudeAuthStatus(): Promise<ClaudeAuthStatus> {
  const resolved = await locateExecutable('claude');
  const userSettingsProxyUrl = readUserClaudeProxyUrl();

  if (!resolved) {
    return {
      installed: false,
      officialLoggedIn: false,
      userSettingsProxyUrl,
    };
  }

  try {
    const { stdout } = await execFileAsync(
      resolved,
      ['--setting-sources', 'local', 'auth', 'status', '--json'],
      6000,
      buildOfficialClaudeEnv(),
    );
    const parsed = JSON.parse(stdout.trim()) as {
      loggedIn?: boolean;
      authMethod?: string;
      email?: string;
      subscriptionType?: string;
    };
    return {
      installed: true,
      officialLoggedIn: Boolean(parsed.loggedIn),
      authMethod: parsed.authMethod,
      email: parsed.email,
      subscriptionType: parsed.subscriptionType,
      userSettingsProxyUrl,
    };
  } catch {
    return {
      installed: true,
      officialLoggedIn: false,
      userSettingsProxyUrl,
    };
  }
}

/**
 * Triggers official `claude --setting-sources local auth login --claudeai` so user can sign in
 * via browser with their official Claude Desktop / Claude.ai subscription.
 */
export async function launchClaudeOfficialLogin(): Promise<{
  ok: boolean;
  message: string;
  status: ClaudeAuthStatus;
}> {
  const resolved = await locateExecutable('claude');
  if (!resolved) {
    const status = await getClaudeAuthStatus();
    return { ok: false, message: '本机未检测到 claude CLI。', status };
  }

  const args = ['--setting-sources', 'local', 'auth', 'login', '--claudeai'];
  const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved);
  const env = buildOfficialClaudeEnv();

  await new Promise<void>((resolve) => {
    const child = isWinBatch
      ? spawn(
          process.env.ComSpec || 'cmd.exe',
          ['/d', '/s', '/c', [quoteCmdArg(resolved), ...args.map(quoteCmdArg)].join(' ')],
          { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
        )
      : spawn(resolved, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve();
    }, 180_000);

    child.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  const status = await getClaudeAuthStatus();
  if (status.officialLoggedIn) {
    return {
      ok: true,
      message: `官方 Claude 账号已登录${status.email ? `（${status.email}）` : ''}，现已直连 Anthropic 官方。`,
      status,
    };
  }
  return {
    ok: false,
    message: '尚未检测到完成官方登录。请在弹出的浏览器页面完成 Claude 账号授权后重试。',
    status,
  };
}

/**
 * Checks Codex CLI login status and reads non-secret configured model from ~/.codex/config.toml.
 */
export async function getCodexAuthStatus(): Promise<CodexAuthStatus> {
  const resolved = await locateExecutable('codex');
  if (!resolved) {
    return { installed: false, loggedIn: false };
  }

  let configuredModel: string | undefined;
  let reasoningEffort: string | undefined;
  try {
    const cfgPath = path.join(os.homedir(), '.codex', 'config.toml');
    if (fs.existsSync(cfgPath)) {
      const content = fs.readFileSync(cfgPath, 'utf8');
      const modelMatch = content.match(/^\s*model\s*=\s*"([^"]+)"/m);
      if (modelMatch) configuredModel = modelMatch[1].trim();
      const effortMatch = content.match(/^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m);
      if (effortMatch) reasoningEffort = effortMatch[1].trim();
    }
  } catch {
    // ignore
  }

  let loggedIn = false;
  try {
    const { stdout, stderr } = await execFileAsync(resolved, ['login', 'status'], 5000);
    const out = `${stdout}\n${stderr}`;
    loggedIn = /logged in/i.test(out);
  } catch {
    loggedIn = false;
  }

  return {
    installed: true,
    loggedIn,
    configuredModel,
    reasoningEffort,
  };
}
