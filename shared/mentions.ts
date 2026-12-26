import type { AgentProfile } from './types';

export interface ParsedDispatch {
  /** Agents matched in order of appearance */
  agentIds: string[];
  /** True when user explicitly wrote a relay chain with arrows like `@a -> @b` */
  isExplicitChain: boolean;
  /** True when user wrote `@all` or `@全体` to wake every seated agent in parallel */
  isAllMention: boolean;
  /** True when user invoked `/swarm ...` */
  isSwarmCommand: boolean;
  /** Cleaned task body with leading mention/chain prefix removed */
  cleanedPrompt: string;
  /** Raw handles referenced that matched known agents */
  matchedHandles: string[];
  /** Unrecognized @handles */
  unknownHandles: string[];
}

// Matches @handle where handle allows letters, digits, _, -, and CJK characters
const MENTION_REGEX = /(?:^|[\s(,，。！？:：;；\[【])@([a-zA-Z0-9_\-\u4e00-\u9fff]+)/g;

// Matches leading relay chain like: @architect -> @codex -> @reviewer <task>
const LEADING_CHAIN_REGEX =
  /^\s*(@[a-zA-Z0-9_\-\u4e00-\u9fff]+(?:\s*(?:-->|->|=>|→)\s*@[a-zA-Z0-9_\-\u4e00-\u9fff]+)+)\s*/;

const ALL_HANDLES = new Set(['all', '全体', '所有人', '大家']);

/**
 * Parse `@agent` mentions, `@all` broadcast, `/swarm` prefix, and `@a -> @b -> @c` relay chains.
 */
export function parseMentionDispatch(
  input: string,
  agents: Pick<AgentProfile, 'id' | 'handle' | 'name'>[],
  seatedAgentIds?: string[],
): ParsedDispatch {
  let workingInput = input.trim();
  let isSwarmCommand = false;

  if (/^\/swarm(?:\s+|$)/i.test(workingInput)) {
    isSwarmCommand = true;
    workingInput = workingInput.replace(/^\/swarm\s*/i, '').trim();
  }

  const byHandle = new Map<string, Pick<AgentProfile, 'id' | 'handle' | 'name'>>();
  for (const agent of agents) {
    byHandle.set(agent.handle.toLowerCase(), agent);
    byHandle.set(agent.name.toLowerCase(), agent);
  }

  const leadingChainMatch = workingInput.match(LEADING_CHAIN_REGEX);
  if (leadingChainMatch) {
    const chainSegment = leadingChainMatch[1];
    const handles = Array.from(chainSegment.matchAll(/@([a-zA-Z0-9_\-\u4e00-\u9fff]+)/g)).map(
      (m) => m[1],
    );

    const agentIds: string[] = [];
    const matchedHandles: string[] = [];
    const unknownHandles: string[] = [];

    for (const h of handles) {
      const found = byHandle.get(h.toLowerCase());
      if (found) {
        agentIds.push(found.id);
        matchedHandles.push(found.handle);
      } else {
        unknownHandles.push(h);
      }
    }

    const cleanedPrompt = workingInput.slice(leadingChainMatch[0].length).trim();
    return {
      agentIds,
      isExplicitChain: agentIds.length >= 2,
      isAllMention: false,
      isSwarmCommand,
      cleanedPrompt: cleanedPrompt || workingInput,
      matchedHandles,
      unknownHandles,
    };
  }

  const agentIds: string[] = [];
  const matchedHandles: string[] = [];
  const unknownHandles: string[] = [];
  const seenIds = new Set<string>();
  let isAllMention = false;

  for (const match of workingInput.matchAll(MENTION_REGEX)) {
    const rawHandle = match[1];
    const lower = rawHandle.toLowerCase();
    if (ALL_HANDLES.has(lower)) {
      isAllMention = true;
      const pool =
        seatedAgentIds && seatedAgentIds.length > 0
          ? seatedAgentIds
              .map((id) => agents.find((a) => a.id === id))
              .filter((a): a is Pick<AgentProfile, 'id' | 'handle' | 'name'> => Boolean(a))
          : agents;
      for (const a of pool) {
        if (!seenIds.has(a.id)) {
          seenIds.add(a.id);
          agentIds.push(a.id);
          matchedHandles.push(a.handle);
        }
      }
      continue;
    }

    const found = byHandle.get(lower);
    if (found) {
      if (!seenIds.has(found.id)) {
        seenIds.add(found.id);
        agentIds.push(found.id);
        matchedHandles.push(found.handle);
      }
    } else if (!unknownHandles.includes(rawHandle)) {
      unknownHandles.push(rawHandle);
    }
  }

  let cleanedPrompt = workingInput;
  const leadingMentions = cleanedPrompt.match(
    /^(@[a-zA-Z0-9_\-\u4e00-\u9fff]+(?:\s+@[a-zA-Z0-9_\-\u4e00-\u9fff]+)*)\s+/,
  );
  if (leadingMentions) {
    cleanedPrompt = cleanedPrompt.slice(leadingMentions[0].length).trim();
  }

  return {
    agentIds,
    isExplicitChain: false,
    isAllMention,
    isSwarmCommand,
    cleanedPrompt: cleanedPrompt || workingInput,
    matchedHandles,
    unknownHandles,
  };
}

/**
 * Extract explicit `@teammate` handoff mentions produced by an AI agent during a Swarm run.
 * Ignores fenced code blocks and inline code spans so code snippets don't accidentally wake agents.
 */
export function extractAgentSwarmMentions(
  content: string,
  selfAgentId: string,
  seatedAgents: Pick<AgentProfile, 'id' | 'handle' | 'name'>[],
): string[] {
  // Strip fenced code blocks and inline code
  const stripped = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');

  const byHandle = new Map<string, Pick<AgentProfile, 'id' | 'handle' | 'name'>>();
  for (const agent of seatedAgents) {
    if (agent.id === selfAgentId) continue;
    byHandle.set(agent.handle.toLowerCase(), agent);
  }

  const foundIds: string[] = [];
  const seen = new Set<string>();

  for (const match of stripped.matchAll(MENTION_REGEX)) {
    const raw = match[1].toLowerCase();
    if (ALL_HANDLES.has(raw)) {
      for (const a of seatedAgents) {
        if (a.id !== selfAgentId && !seen.has(a.id)) {
          seen.add(a.id);
          foundIds.push(a.id);
        }
      }
      continue;
    }
    const target = byHandle.get(raw);
    if (target && !seen.has(target.id)) {
      seen.add(target.id);
      foundIds.push(target.id);
    }
  }

  return foundIds;
}

/**
 * Splits message text into segments so UI can render highlighted @mention chips.
 */
export interface MentionSegment {
  type: 'text' | 'mention';
  value: string;
  handle?: string;
}

export function tokenizeMentions(text: string): MentionSegment[] {
  const segments: MentionSegment[] = [];
  const regex = /@([a-zA-Z0-9_\-\u4e00-\u9fff]+)/g;
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index ?? 0;
    const prevChar = start > 0 ? text[start - 1] : '';
    if (prevChar && /[a-zA-Z0-9._%+-]/.test(prevChar)) {
      continue;
    }
    if (start > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, start) });
    }
    segments.push({ type: 'mention', value: match[0], handle: match[1] });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}
