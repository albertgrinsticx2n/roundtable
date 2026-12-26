import { contextBridge, ipcRenderer } from 'electron';
import type { RoundTableApi } from '../shared/ipc';
import type { OrchestratorEvent } from '../shared/types';

const api: RoundTableApi = {
  getSnapshot: () => ipcRenderer.invoke('app:getSnapshot'),
  detectClis: () => ipcRenderer.invoke('app:detectClis'),
  getClaudeAuthStatus: () => ipcRenderer.invoke('claude:authStatus'),
  getCodexAuthStatus: () => ipcRenderer.invoke('codex:authStatus'),
  loginClaudeOfficial: () => ipcRenderer.invoke('claude:officialLogin'),
  checkForUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  applyUpdateAndRestart: (exePath) => ipcRenderer.invoke('app:applyUpdateAndRestart', exePath),

  upsertAgent: (agent) => ipcRenderer.invoke('agents:upsert', agent),
  setAgentModel: (agentId, model) => ipcRenderer.invoke('agents:setModel', agentId, model),
  fetchAgentModels: (agent) => ipcRenderer.invoke('agents:fetchModels', agent),
  deleteAgent: (agentId) => ipcRenderer.invoke('agents:delete', agentId),
  testAgent: (agent) => ipcRenderer.invoke('agents:test', agent),

  createTable: (input) => ipcRenderer.invoke('tables:create', input),
  updateTable: (tableId, patch) => ipcRenderer.invoke('tables:update', tableId, patch),
  deleteTable: (tableId) => ipcRenderer.invoke('tables:delete', tableId),
  clearMessages: (tableId) => ipcRenderer.invoke('tables:clearMessages', tableId),
  clearUsage: (tableId) => ipcRenderer.invoke('usage:clear', tableId),

  sendMessage: (payload) => ipcRenderer.invoke('chat:send', payload),
  nextCollabRound: (tableId, instruction) =>
    ipcRenderer.invoke('chat:nextCollabRound', tableId, instruction),
  handoff: (payload) => ipcRenderer.invoke('chat:handoff', payload),
  pauseSwarm: (tableId) => ipcRenderer.invoke('swarm:pause', tableId),
  resumeSwarm: (tableId) => ipcRenderer.invoke('swarm:resume', tableId),
  stopAgentRun: (tableId, agentId) => ipcRenderer.invoke('chat:stopAgent', tableId, agentId),
  stopRun: (tableId) => ipcRenderer.invoke('chat:stop', tableId),

  pickWorkspaceDirectory: () => ipcRenderer.invoke('workspace:pickDirectory'),
  inspectWorkspace: (rootPath) => ipcRenderer.invoke('workspace:inspect', rootPath),
  readWorkspaceFile: (rootPath, relativePath) =>
    ipcRenderer.invoke('workspace:readFile', rootPath, relativePath),
  openPathInExplorer: (targetPath) => ipcRenderer.invoke('workspace:openInExplorer', targetPath),

  onEvent: (listener) => {
    const handler = (_evt: Electron.IpcRendererEvent, payload: OrchestratorEvent) => {
      listener(payload);
    };
    ipcRenderer.on('orchestrator:event', handler);
    return () => {
      ipcRenderer.removeListener('orchestrator:event', handler);
    };
  },
};

contextBridge.exposeInMainWorld('roundtable', api);
