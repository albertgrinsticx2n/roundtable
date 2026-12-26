import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentProfile,
  AppUpdateInfo,
  HandoffPayload,
  OrchestratorEvent,
  RoundtableSession,
  SendMessagePayload,
} from '../shared/types';
import {
  detectInstalledClis,
  getClaudeAuthStatus,
  getCodexAuthStatus,
  launchClaudeOfficialLogin,
} from './services/cliDetector';
import { RoundtableOrchestrator } from './services/orchestrator';
import { fetchAgentModels, testAgentConnection } from './services/providers';
import { LocalStore } from './services/store';
import { inspectWorkspace, readWorkspaceFile } from './services/workspace';

declare const __RELEASE_DIR__: string | undefined;

const RELEASE_DIR =
  typeof __RELEASE_DIR__ === 'string' && __RELEASE_DIR__
    ? __RELEASE_DIR__
    : path.resolve(__dirname, '../release');

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Strictly compares semver against RoundTable-x.y.z.exe files in release dir.
 * Never falsely triggers on build timestamps of the same version.
 */
function checkForLocalReleaseUpdate(): AppUpdateInfo {
  const currentVersion = app.getVersion();
  const candidates: Array<{ version: string; exePath: string }> = [];

  try {
    if (fs.existsSync(RELEASE_DIR)) {
      for (const name of fs.readdirSync(RELEASE_DIR)) {
        const m = name.match(/^RoundTable-(\d+\.\d+\.\d+)\.exe$/i);
        if (m) {
          candidates.push({ version: m[1], exePath: path.join(RELEASE_DIR, name) });
        }
      }
    }
  } catch {
    // ignore scan errors
  }

  candidates.sort((a, b) => compareSemver(b.version, a.version));
  const latest = candidates[0];

  if (!latest || compareSemver(latest.version, currentVersion) <= 0) {
    return {
      currentVersion,
      hasUpdate: false,
      latestVersion: latest?.version || currentVersion,
      message: `当前已是最新版本 v${currentVersion}`,
    };
  }

  return {
    currentVersion,
    hasUpdate: true,
    latestVersion: latest.version,
    latestExePath: latest.exePath,
    message: `发现新版本 v${latest.version}，点击立即更新`,
  };
}

function relaunchIntoNewExe(targetExePath?: string): { ok: boolean; message: string } {
  const update = checkForLocalReleaseUpdate();
  if (!update.hasUpdate) {
    return { ok: false, message: update.message };
  }

  const exeToLaunch =
    targetExePath && fs.existsSync(targetExePath) ? targetExePath : update.latestExePath;

  if (!exeToLaunch || !fs.existsSync(exeToLaunch)) {
    return { ok: false, message: '未找到新版本安装文件，已取消重启。' };
  }

  if (process.platform === 'win32') {
    const escapedPsPath = exeToLaunch.replace(/'/g, "''");
    const psCmd = `Start-Sleep -Milliseconds 1200; Start-Process -FilePath '${escapedPsPath}'`;
    const helper = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCmd],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    if (!helper.pid) {
      return { ok: false, message: '启动更新进程失败，请手动打开新版程序。' };
    }
    helper.unref();
  } else {
    app.relaunch({ execPath: exeToLaunch });
  }

  setTimeout(() => {
    app.exit(0);
  }, 150);

  return { ok: true, message: `正在退出旧版并启动 v${update.latestVersion}...` };
}

let mainWindow: BrowserWindow | null = null;
let store: LocalStore;
let orchestrator: RoundtableOrchestrator;

function broadcastEvent(event: OrchestratorEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('orchestrator:event', event);
  }
}

function createWindow(): void {
  const isSmoke = process.env.ROUNDTABLE_SMOKE_TEST === '1';

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 980,
    minHeight: 660,
    show: !isSmoke,
    backgroundColor: '#17191e',
    title: 'RoundTable',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#1c1e24',
      symbolColor: '#e4e4e7',
      height: 48,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (isSmoke) {
    const errors: string[] = [];
    mainWindow.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 3) errors.push(`console.error: ${msg}`);
    });
    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      errors.push(`renderer-gone: ${details.reason}`);
    });
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 1500));
        const shotPath = process.env.ROUNDTABLE_SCREENSHOT_PATH;
        if (shotPath) {
          const img = await mainWindow!.webContents.capturePage();
          fs.writeFileSync(shotPath, img.toPNG());
        }
        const report = await mainWindow!.webContents.executeJavaScript(`
          (async () => {
            const hasApi = Boolean(window.roundtable && typeof window.roundtable.getSnapshot === 'function');
            const snap = hasApi ? await window.roundtable.getSnapshot() : null;
            const upd = hasApi ? await window.roundtable.checkForUpdate() : null;
            const codex = hasApi ? await window.roundtable.getCodexAuthStatus() : null;
            const text = document.body.innerText || '';
            const bodyFont = getComputedStyle(document.body).fontFamily;
            return {
              hasApi,
              currentVersion: upd?.currentVersion,
              hasFalseUpdate: Boolean(upd?.hasUpdate),
              agentCount: snap ? snap.agents.length : 0,
              codexModel: codex?.configuredModel || null,
              hasClaudeAndCodex: text.includes('Claude') && text.includes('Codex'),
              hasComposer: Boolean(document.querySelector('textarea')),
              bodyFont,
            };
          })()
        `);
        console.log('[SMOKE_REPORT]', JSON.stringify({ ...report, errors }));
        const ok =
          report.hasApi &&
          !report.hasFalseUpdate &&
          report.agentCount >= 4 &&
          report.hasClaudeAndCodex &&
          report.hasComposer &&
          errors.length === 0;
        app.exit(ok ? 0 : 1);
      } catch (err) {
        console.error('[SMOKE_ERROR]', err);
        app.exit(1);
      }
    });
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getSnapshot', () =>
    store.getSnapshot(
      orchestrator.getActiveSwarmMap(),
      orchestrator.getRunningAgentIdsMap(),
    ),
  );
  ipcMain.handle('app:detectClis', () => detectInstalledClis());
  ipcMain.handle('claude:authStatus', () => getClaudeAuthStatus());
  ipcMain.handle('codex:authStatus', () => getCodexAuthStatus());
  ipcMain.handle('claude:officialLogin', () => launchClaudeOfficialLogin());
  ipcMain.handle('app:checkUpdate', () => checkForLocalReleaseUpdate());
  ipcMain.handle('app:applyUpdateAndRestart', (_e, exePath?: string) =>
    relaunchIntoNewExe(exePath),
  );

  ipcMain.handle(
    'agents:upsert',
    (_e, agent: Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) =>
      store.upsertAgent(agent),
  );
  ipcMain.handle('agents:setModel', (_e, agentId: string, model: string) =>
    store.setAgentModel(agentId, model),
  );
  ipcMain.handle('agents:fetchModels', (_e, agent: AgentProfile) => fetchAgentModels(agent));
  ipcMain.handle('agents:delete', (_e, agentId: string) => store.deleteAgent(agentId));
  ipcMain.handle('agents:test', (_e, agent: AgentProfile) => testAgentConnection(agent));

  ipcMain.handle(
    'tables:create',
    (
      _e,
      input: {
        title: string;
        workspacePath?: string | null;
        seatedAgentIds?: string[];
      },
    ) => store.createTable(input),
  );
  ipcMain.handle(
    'tables:update',
    (
      _e,
      tableId: string,
      patch: Partial<
        Pick<
          RoundtableSession,
          | 'title'
          | 'workspacePath'
          | 'seatedAgentIds'
          | 'selectedAgentIds'
          | 'autoCollabRounds'
          | 'contextTurns'
          | 'swarmEnabled'
          | 'swarmMaxRounds'
        >
      >,
    ) => store.updateTable(tableId, patch),
  );
  ipcMain.handle('tables:delete', (_e, tableId: string) => {
    orchestrator.stopTableRun(tableId);
    store.deleteTable(tableId);
  });
  ipcMain.handle('tables:clearMessages', (_e, tableId: string) => {
    orchestrator.stopTableRun(tableId);
    store.clearMessages(tableId);
  });
  ipcMain.handle('usage:clear', (_e, tableId?: string) => store.clearUsage(tableId));

  ipcMain.handle('chat:send', (_e, payload: SendMessagePayload) => orchestrator.sendMessage(payload));
  ipcMain.handle('chat:nextCollabRound', (_e, tableId: string, instruction?: string) =>
    orchestrator.nextCollabRound(tableId, instruction),
  );
  ipcMain.handle('chat:handoff', (_e, payload: HandoffPayload) => orchestrator.handoff(payload));
  ipcMain.handle('swarm:pause', (_e, tableId: string) => orchestrator.pauseSwarm(tableId));
  ipcMain.handle('swarm:resume', (_e, tableId: string) => orchestrator.resumeSwarm(tableId));
  ipcMain.handle('chat:stopAgent', (_e, tableId: string, agentId: string) =>
    orchestrator.stopAgentRun(tableId, agentId),
  );
  ipcMain.handle('chat:stop', (_e, tableId: string) => orchestrator.stopTableRun(tableId));

  ipcMain.handle('workspace:pickDirectory', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择绑定的项目目录',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('workspace:inspect', (_e, rootPath: string) => inspectWorkspace(rootPath));
  ipcMain.handle('workspace:readFile', (_e, rootPath: string, relativePath: string) =>
    readWorkspaceFile(rootPath, relativePath),
  );
  ipcMain.handle('workspace:openInExplorer', async (_e, targetPath: string) => {
    await shell.openPath(targetPath);
  });
}

app.whenReady().then(() => {
  const userDataDir = path.join(app.getPath('userData'), 'roundtable-v4');
  store = new LocalStore(userDataDir);
  orchestrator = new RoundtableOrchestrator(store, broadcastEvent);
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
