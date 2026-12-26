import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractAgentSwarmMentions,
  parseMentionDispatch,
  tokenizeMentions,
} from '../shared/mentions';
import { LocalStore } from '../electron/services/store';
import { RoundtableOrchestrator } from '../electron/services/orchestrator';
import { detectInstalledClis, getCodexAuthStatus } from '../electron/services/cliDetector';
import {
  assertSafePath,
  buildWorkspaceTree,
  readWorkspaceFile,
  searchWorkspaceText,
  writeWorkspaceFile,
} from '../electron/services/workspace';
import type { OrchestratorEvent } from '../shared/types';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('parseMentionDispatch parses single @mention, multi-mention, and @all', () => {
  const agents = [
    { id: 'a1', handle: 'claude', name: 'Claude' },
    { id: 'a2', handle: 'codex', name: 'Codex' },
    { id: 'a3', handle: 'deepseek', name: 'DeepSeek' },
  ];

  const r1 = parseMentionDispatch('@claude 帮我梳理登录模块设计', agents);
  assert.deepEqual(r1.agentIds, ['a1']);
  assert.equal(r1.cleanedPrompt, '帮我梳理登录模块设计');

  const r2 = parseMentionDispatch('@all 各自给出架构思路', agents, ['a1', 'a2']);
  assert.deepEqual(r2.agentIds, ['a1', 'a2']);
  assert.equal(r2.isAllMention, true);

  const segs = tokenizeMentions('联系 admin@example.com 并请 @claude 处理');
  const mentions = segs.filter((s) => s.type === 'mention');
  assert.equal(mentions.length, 1);
  assert.equal(mentions[0].handle, 'claude');
});

test('LocalStore seeds Claude & Codex CLI defaults, enforces unique handles, and switches models', () => {
  const dir = makeTempDir('rt-store-');
  try {
    const store = new LocalStore(dir);
    const snap = store.getSnapshot();
    assert.equal(snap.agents.length, 4);
    assert.equal(snap.tables.length, 1);

    const claude = store.getAgents().find((a) => a.handle === 'claude')!;
    const codex = store.getAgents().find((a) => a.handle === 'codex')!;
    assert.equal(claude.kind, 'cli');
    assert.equal(claude.cliConfig?.officialDirect, true);
    assert.equal(codex.kind, 'cli');

    // Switch models and verify persistence
    store.setAgentModel(claude.id, 'fable');
    store.setAgentModel(codex.id, 'gpt-6.3-astra');
    const reloaded = new LocalStore(dir);
    assert.equal(reloaded.getAgentById(claude.id)?.cliConfig?.model, 'fable');
    assert.equal(reloaded.getAgentById(codex.id)?.cliConfig?.model, 'gpt-6.3-astra');

    // Duplicate handle rejected
    assert.throws(() => {
      store.upsertAgent({
        handle: 'claude',
        name: 'Dup',
        role: 'test',
        avatar: 'DP',
        kind: 'demo',
        provider: 'demo',
        systemPrompt: '',
        enabled: true,
      });
    }, /已被/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RoundtableOrchestrator runs parallel 2-round cross-visible collab, Swarm @handoff, and usage telemetry', async () => {
  const dir = makeTempDir('rt-orch-');
  try {
    const store = new LocalStore(dir);
    const events: OrchestratorEvent[] = [];
    const orch = new RoundtableOrchestrator(store, (evt) => events.push(evt));

    // Ignore @mentions inside code blocks
    const extracted = extractAgentSwarmMentions(
      '已完成\n```ts\n// @qa\n```\n请 @dev 继续',
      '1',
      [
        { id: '1', handle: 'pm', name: 'PM' },
        { id: '2', handle: 'dev', name: 'Dev' },
        { id: '3', handle: 'qa', name: 'QA' },
      ],
    );
    assert.deepEqual(extracted, ['2']);

    const swPm = store.upsertAgent({
      handle: 'sw_pm',
      name: 'Swarm PM',
      role: '规划',
      avatar: 'SP',
      kind: 'demo',
      provider: 'demo',
      systemPrompt: 'SWARM_NEXT:@sw_dev',
      enabled: true,
    });
    const swDev = store.upsertAgent({
      handle: 'sw_dev',
      name: 'Swarm Dev',
      role: '开发',
      avatar: 'SD',
      kind: 'demo',
      provider: 'demo',
      systemPrompt: '完成代码并收尾',
      enabled: true,
    });

    const waitUntil = async (predicate: () => boolean, timeoutMs = 10000) => {
      const start = Date.now();
      while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error('Timed out');
        await new Promise((r) => setTimeout(r, 40));
      }
    };

    // 1. Bare message with NO @mention launches ALL selected agents in parallel for 2 cross-visible rounds!
    const tableParallel = store.createTable({
      title: 'Parallel Collab',
      seatedAgentIds: [swPm.id, swDev.id],
    });
    store.updateTable(tableParallel.id, {
      selectedAgentIds: [swPm.id, swDev.id],
      autoCollabRounds: 2,
      swarmEnabled: false,
    });

    await orch.sendMessage({
      tableId: tableParallel.id,
      content: '共同实现一个任务调度项目',
    });

    await waitUntil(() => {
      const done = store
        .getMessages(tableParallel.id)
        .filter((m) => m.senderType === 'agent' && m.status === 'completed');
      return done.length === 4;
    }, 12000);

    const round2 = store
      .getMessages(tableParallel.id)
      .filter((m) => m.senderType === 'agent' && m.swarmRound === 2);
    assert.equal(round2.length, 2);

    // Telemetry recorded for all 4 turns
    const usageRows = store
      .getSnapshot()
      .usageRecords.filter((r) => r.tableId === tableParallel.id);
    assert.equal(usageRows.length, 4);
    assert.ok(usageRows[0].totalTokens > 0);
    assert.ok((usageRows[0].tokensPerSec || 0) > 0);

    // 2. Swarm autonomous @mention wakeup
    const tableSwarm = store.createTable({
      title: 'Swarm Board',
      seatedAgentIds: [swPm.id, swDev.id],
    });
    store.updateTable(tableSwarm.id, {
      selectedAgentIds: [swPm.id],
      swarmEnabled: true,
    });

    await orch.sendMessage({
      tableId: tableSwarm.id,
      content: '设计并实现缓存模块',
      swarmMode: true,
    });

    await waitUntil(() => orch.getActiveSwarmMap()[tableSwarm.id]?.status === 'settled');
    const swarmAgentMsgs = store
      .getMessages(tableSwarm.id)
      .filter((m) => m.senderType === 'agent');
    assert.equal(swarmAgentMsgs.length, 2);
    assert.equal(swarmAgentMsgs[0].agentId, swPm.id);
    assert.equal(swarmAgentMsgs[1].agentId, swDev.id);
    assert.ok(events.some((e) => e.type === 'swarm-updated'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Workspace utilities enforce path sandboxing and read/write/search files', () => {
  const dir = makeTempDir('rt-ws-');
  try {
    writeWorkspaceFile(dir, 'src/hello.ts', 'export const greeting = "RoundTable";\n');
    const tree = buildWorkspaceTree(dir);
    assert.equal(tree.length, 1);

    const readRes = readWorkspaceFile(dir, 'src/hello.ts');
    assert.match(readRes.content, /RoundTable/);

    const matches = searchWorkspaceText(dir, 'roundtable');
    assert.equal(matches.length, 1);

    assert.throws(() => assertSafePath(dir, '../outside.txt'), /非法路径/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI detectors probe Claude and Codex environment cleanly', async () => {
  const list = await detectInstalledClis();
  assert.equal(list.length, 4);
  const codexStatus = await getCodexAuthStatus();
  assert.equal(typeof codexStatus.installed, 'boolean');
});
