/**
 * Plato Memory: shared raw-conversation retention helpers.
 *
 * Short mode keeps the existing 0.5.27 stripped row-log context. Full mode
 * keeps the exact canonical messages the model saw (assistant tool calls and
 * raw tool results included) so a host can replay them across turns and
 * resumes. This module owns the rules every host shares: mode validation,
 * strict stored-history parsing, token/status estimates, overflow detection,
 * protocol repair, between-run fold planning/rendering and the canonical
 * prefix used when a short conversation switches to full mode.
 */
import {
  COMPACT_SYSTEM_PROMPT,
  compactMaxTokensFor,
  estimateTokens,
  promptBreakdown,
  shouldAutoCompact,
} from './context.js';
import { FOLD_KEEP_FRACTION, type RequestTurn } from './chatlog.js';
import type { RunEndReason } from './bus.js';
import type {
  CanonicalContent,
  CanonicalMessage,
  ChatProvider,
  ImageMime,
  ToolResultBlock,
} from '../providers/types.js';

/** Per-chat context policy. */
export type MemoryMode = 'short' | 'full';

/**
 * New chats default to full mode (founder 2026-12-31, D49kn). Short notes
 * stays in the code but is hidden from users for now; a caller that passes
 * 'short' explicitly still gets short mode.
 */
export const DEFAULT_MEMORY_MODE: MemoryMode = 'full';

/** True when a value is a supported per-chat memory mode. */
export function isMemoryMode(value: unknown): value is MemoryMode {
  return value === 'short' || value === 'full';
}

/** Validate stored or configured input, falling back to the default. */
export function normalizeMemoryMode(value: unknown): MemoryMode {
  return isMemoryMode(value) ? value : DEFAULT_MEMORY_MODE;
}

/** The prefix the standard request and raw history use for a fold summary. */
export const CONVERSATION_SUMMARY_PREFIX = '[Summary of the earlier conversation]\n';

/** Ceiling on one between-run summary prompt, whatever the raw history size. */
export const RAW_FOLD_PROMPT_MAX_TOKENS = 16_000;

/** Same floor as `planFold`: the newest exchange stays whatever the budget says. */
const FOLD_KEEP_FLOOR_MESSAGES = 2;

const IMAGE_MIMES: readonly ImageMime[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
];

function cloneRawMessage(message: CanonicalMessage): CanonicalMessage {
  return {
    role: message.role,
    content: message.content.map((block) => ({ ...block })),
  };
}

function cloneRawHistory(messages: readonly CanonicalMessage[]): CanonicalMessage[] {
  return messages.map(cloneRawMessage);
}

function parseRawBlock(item: unknown): CanonicalContent | ToolResultBlock | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
  const b = item as Record<string, unknown>;
  if (b['type'] === 'text') {
    return typeof b['text'] === 'string' ? { type: 'text', text: b['text'] } : null;
  }
  if (b['type'] === 'tool_use') {
    if (typeof b['id'] !== 'string' || typeof b['name'] !== 'string') return null;
    // Arguments are JSON; a model may send a non-object value. Keep it exactly
    // as stored (or normalize a missing value to {}) instead of dropping the
    // call and leaving its result orphaned.
    const input = (b['input'] === undefined ? {} : b['input']) as Record<string, unknown>;
    return { type: 'tool_use', id: b['id'], name: b['name'], input };
  }
  if (b['type'] === 'tool_result') {
    if (typeof b['toolUseId'] !== 'string' || typeof b['content'] !== 'string') {
      return null;
    }
    return {
      type: 'tool_result',
      toolUseId: b['toolUseId'],
      content: b['content'],
      isError: b['isError'] === true,
    };
  }
  if (
    b['type'] === 'image' &&
    typeof b['mime'] === 'string' &&
    (IMAGE_MIMES as readonly string[]).includes(b['mime']) &&
    typeof b['data'] === 'string'
  ) {
    return {
      type: 'image',
      mime: b['mime'] as ImageMime,
      data: b['data'],
      ...(typeof b['width'] === 'number' && Number.isFinite(b['width'])
        ? { width: b['width'] }
        : {}),
      ...(typeof b['height'] === 'number' && Number.isFinite(b['height'])
        ? { height: b['height'] }
        : {}),
    };
  }
  if (
    b['type'] === 'document' &&
    b['mime'] === 'application/pdf' &&
    typeof b['data'] === 'string' &&
    typeof b['name'] === 'string'
  ) {
    return {
      type: 'document',
      mime: 'application/pdf',
      data: b['data'],
      name: b['name'],
    };
  }
  return null;
}

/**
 * Strict reader for stored raw history. A malformed entry or block invalidates
 * its whole message rather than silently dropping a block and leaving an
 * orphan tool result. Tool calls and results that cannot be paired are dropped
 * together; a non-empty array that leaves no usable history (including an
 * explicitly empty array) returns undefined so a host falls back to short
 * history instead of acting as empty context.
 */
export function parseRawHistory(value: unknown): CanonicalMessage[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (value.length === 0) return undefined;
  const parsed: CanonicalMessage[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const r = entry as Record<string, unknown>;
    const role = r['role'];
    if (role !== 'user' && role !== 'assistant') continue;
    const rawContent = r['content'];
    if (!Array.isArray(rawContent) || rawContent.length === 0) continue;
    const content: (CanonicalContent | ToolResultBlock)[] = [];
    let invalid = false;
    for (const item of rawContent) {
      const block = parseRawBlock(item);
      if (block === null) {
        invalid = true;
        break;
      }
      content.push(block);
    }
    if (!invalid) parsed.push({ role, content });
  }
  if (parsed.length === 0) return undefined;

  const kept: CanonicalMessage[] = [];
  let pending: { message: CanonicalMessage; ids: Set<string> } | null = null;
  const dropPending = (): void => {
    if (pending === null) return;
    const index = kept.lastIndexOf(pending.message);
    if (index >= 0) kept.splice(index, 1);
    pending = null;
  };
  for (const message of parsed) {
    if (message.role === 'assistant') {
      if (pending !== null) dropPending();
      const ids = new Set<string>();
      for (const block of message.content) {
        if (block.type === 'tool_use') ids.add(block.id);
      }
      kept.push(message);
      pending = ids.size > 0 ? { message, ids } : null;
      continue;
    }
    if (pending !== null) {
      const expected = pending.ids;
      const results = message.content.filter(
        (b): b is ToolResultBlock => b.type === 'tool_result',
      );
      const matched = new Set<string>();
      for (const result of results) {
        if (expected.has(result.toolUseId)) matched.add(result.toolUseId);
      }
      if (matched.size !== expected.size) {
        // The pair is unparseable: drop the assistant call and this result
        // message together, never one without the other.
        dropPending();
        continue;
      }
      const seen = new Set<string>();
      const cleaned: (CanonicalContent | ToolResultBlock)[] = [];
      for (const block of message.content) {
        if (block.type === 'tool_result') {
          if (!expected.has(block.toolUseId) || seen.has(block.toolUseId)) continue;
          seen.add(block.toolUseId);
        }
        cleaned.push(block);
      }
      if (cleaned.length > 0) kept.push({ role: 'user', content: cleaned });
      pending = null;
      continue;
    }
    // No assistant call is waiting: orphan tool results are dropped.
    const cleaned = message.content.filter((b) => b.type !== 'tool_result');
    if (cleaned.length > 0) kept.push({ role: 'user', content: cleaned });
  }
  if (pending !== null) dropPending();
  return kept.length > 0 ? kept : undefined;
}

/**
 * Raw history is only active in full mode. Short mode ignores stale stored
 * raw data so a mode switch back to short never replays it or counts it in
 * status.
 */
export function rawHistoryForMode(
  mode: MemoryMode,
  rawMessages: readonly CanonicalMessage[] | undefined,
): readonly CanonicalMessage[] | undefined {
  if (mode !== 'full' || rawMessages === undefined || rawMessages.length === 0) {
    return undefined;
  }
  return rawMessages;
}

/**
 * Copy a host record without its `rawMessages` field, so a host switching to
 * short mode (or saving under short mode) can strip stale raw history.
 */
export function stripRawHistory<T extends { rawMessages?: unknown }>(
  record: T,
): Omit<T, 'rawMessages'> {
  const copy = { ...record };
  delete copy.rawMessages;
  return copy;
}

/** Estimated tokens of the canonical conversation itself, without system/tools. */
export function rawHistoryTokens(messages: readonly CanonicalMessage[]): number {
  return promptBreakdown('', messages, []).total;
}

/** Retained memory for the fold threshold (uncapped), matching core's fold. */
export function rawThresholdTokens(
  messages: readonly CanonicalMessage[],
  overheadTokens: number,
): number {
  return overheadTokens + rawHistoryTokens(messages);
}

/** Cap a retained-memory total for the status figure, as the standard ring does. */
export function rawRetainedFromTotal(
  total: number,
  window: number | undefined,
  threshold: number,
): number {
  if (window === undefined) return total;
  return Math.min(total, Math.floor(window * threshold));
}

/** Retained memory for the status figure (overhead + canonical messages, capped). */
export function rawRetainedTokens(
  messages: readonly CanonicalMessage[],
  overheadTokens: number,
  window: number | undefined,
  threshold: number,
): number {
  return rawRetainedFromTotal(
    rawThresholdTokens(messages, overheadTokens),
    window,
    threshold,
  );
}

/** Structured full-mode overflow measurement. */
export interface RawOverflow {
  total: number;
  window: number;
  over: number;
}

/** Overflow relative to a known/assumed model window, or null when it fits. */
export function rawOverflowForTotal(
  total: number,
  window: number,
): RawOverflow | null {
  if (!Number.isFinite(window) || window <= 0 || total <= window) return null;
  return { total, window, over: total - window };
}

/** Overflow measurement for raw history plus fixed overhead. */
export function rawOverflow(
  messages: readonly CanonicalMessage[],
  overheadTokens: number,
  window: number,
): RawOverflow | null {
  return rawOverflowForTotal(rawThresholdTokens(messages, overheadTokens), window);
}

/** The notice a host can show for an overflowing full-mode raw tail. */
export function rawOverflowNotice(overflow: RawOverflow): string {
  return (
    `Full results in this chat are about ${overflow.total} tokens, which is ` +
    `${overflow.over} tokens more than this model's ${overflow.window}-token ` +
    'context window. Plato sends them without cutting them; the model may ' +
    'reject the request. Compact this chat to summarize earlier messages.'
  );
}

/** Reason passed to raw finalisation; every loop end plus a failed run. */
export type RawFinalizeReason = RunEndReason | 'error';

/**
 * Make a canonical conversation valid to replay after any stop. A cancel during
 * tools or a stuck stop can return before the loop writes tool results for an
 * assistant `tool_use`; a failed run may also surface partial messages. A
 * trailing unresolved call gets one synthetic error `tool_result` per id; a
 * broken pair anywhere earlier is dropped from that assistant turn onward.
 */
export function finalizeRawConversation(
  conversation: readonly CanonicalMessage[],
  reason: RawFinalizeReason = 'complete',
): CanonicalMessage[] {
  const copy = cloneRawHistory(conversation);
  for (let i = 0; i < copy.length; i += 1) {
    const message = copy[i]!;
    if (message.role !== 'assistant') continue;
    const ids: string[] = [];
    for (const block of message.content) {
      if (block.type === 'tool_use') ids.push(block.id);
    }
    if (ids.length === 0) continue;
    const next = copy[i + 1];
    const resultIds = new Set<string>();
    if (next?.role === 'user') {
      for (const block of next.content) {
        if (block.type === 'tool_result') resultIds.add(block.toolUseId);
      }
    }
    if (ids.every((id) => resultIds.has(id))) continue;
    if (i === copy.length - 1) {
      const label =
        reason === 'cancelled'
          ? 'cancelled'
          : reason === 'stuck'
            ? 'stopped'
            : reason === 'error'
              ? 'failed'
              : 'ended';
      copy.push({
        role: 'user',
        content: ids.map((id) => ({
          type: 'tool_result' as const,
          toolUseId: id,
          content: `[plato] the run was ${label} before this tool returned.`,
          isError: true,
        })),
      });
    } else {
      copy.splice(i);
    }
    return copy;
  }
  return copy;
}

/**
 * The conversation to persist after a full-mode run. When the loop compacted
 * during the run, the summary becomes the same conversation-summary block the
 * standard request uses, carried inside the first user message after any
 * leading tool results so canonical roles stay valid.
 */
export function nextRawHistory(
  summary: string | undefined,
  conversation: readonly CanonicalMessage[],
): CanonicalMessage[] {
  const base = cloneRawHistory(conversation);
  const trimmed = summary?.trim() ?? '';
  if (trimmed.length === 0) return base;
  const text = `${CONVERSATION_SUMMARY_PREFIX}${trimmed}`;
  const first = base[0];
  if (first?.role === 'user') {
    const content = [...first.content];
    // Tool results must stay ahead of text for OpenAI-compatible providers.
    let insertAt = 0;
    while (insertAt < content.length && content[insertAt]?.type === 'tool_result') {
      insertAt += 1;
    }
    content.splice(insertAt, 0, { type: 'text', text });
    return [{ role: 'user', content }, ...base.slice(1)];
  }
  return [{ role: 'user', content: [{ type: 'text', text }] }, ...base];
}

/**
 * Convert the short-mode request turns into a canonical prefix for a chat that
 * switches Short -> Full mid-conversation. Mirrors the short loop's history
 * replay (leading assistant dropped, same-role text turns merged, attachments
 * carried in image/document/text order) so the model sees the earlier
 * conversation in exactly the short form before raw turns begin.
 */
export function shortHistoryToRawMessages(
  turns: readonly RequestTurn[],
): CanonicalMessage[] {
  const out: CanonicalMessage[] = [];
  let prevRole: 'user' | 'assistant' | null = null;
  for (const turn of turns) {
    if (prevRole === null && turn.role === 'assistant') continue;
    const images = turn.images ?? [];
    const documents = turn.documents ?? [];
    const last = out[out.length - 1];
    if (
      images.length === 0 &&
      documents.length === 0 &&
      turn.role === prevRole &&
      last &&
      last.content[0]?.type === 'text'
    ) {
      const first = last.content[0] as Extract<CanonicalContent, { type: 'text' }>;
      first.text += '\n\n' + turn.text;
      continue;
    }
    out.push({
      role: turn.role,
      content: [
        ...images.map((i) => ({
          type: 'image' as const,
          mime: i.mime,
          data: i.data,
          ...(i.width !== undefined && i.height !== undefined
            ? { width: i.width, height: i.height }
            : {}),
        })),
        ...documents.map((d) => ({
          type: 'document' as const,
          mime: d.mime,
          data: d.data,
          name: d.name,
        })),
        { type: 'text' as const, text: turn.text },
      ],
    });
    prevRole = turn.role;
  }
  return out;
}

/** Remove an existing summary block from the first user message before a fold. */
function stripPriorSummary(messages: readonly CanonicalMessage[]): {
  prior: string | null;
  rest: CanonicalMessage[];
} {
  const first = messages[0];
  if (first?.role === 'user') {
    const index = first.content.findIndex(
      (b) => b.type === 'text' && b.text.startsWith(CONVERSATION_SUMMARY_PREFIX),
    );
    if (index >= 0) {
      const block = first.content[index];
      if (block?.type === 'text') {
        const prior = block.text.slice(CONVERSATION_SUMMARY_PREFIX.length);
        const remainder = first.content.filter((_, i) => i !== index);
        const rest =
          remainder.length > 0
            ? [{ role: 'user' as const, content: remainder }, ...messages.slice(1)]
            : messages.slice(1);
        return { prior, rest };
      }
    }
  }
  return { prior: null, rest: [...messages] };
}

/**
 * A message row in the sense core `planFold` counts: plain user text or an
 * assistant turn with text. Tool calls and tool results are exchange rows that
 * belong to the message before them.
 */
function isRawMessageRow(message: CanonicalMessage): boolean {
  if (message.role === 'user') {
    return !message.content.some((b) => b.type === 'tool_result');
  }
  return message.content.some((b) => b.type === 'text');
}

function spanCost(
  messages: readonly CanonicalMessage[],
  from: number,
  to: number,
): number {
  let total = 0;
  for (let i = from; i < to; i += 1) {
    total += promptBreakdown('', [messages[i]!], []).total;
  }
  return total;
}

/**
 * The same keep policy as core `planFold`: keep the newest two message rows
 * (with their tool exchanges), then add earlier message rows while they fit in
 * the 25% window budget. A cut that would omit no message rows is a no-op
 * (including when leading tool-exchange rows precede the first message row),
 * matching the row-log planner. Returns the cut index in `rest`, or null.
 */
function planRawCut(
  rest: readonly CanonicalMessage[],
  room: number,
): number | null {
  const n = rest.length;
  if (n === 0) return null;
  const msgPos: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (isRawMessageRow(rest[i]!)) msgPos.push(i);
  }
  // No message rows: the row-log planner omits nothing and returns null.
  if (msgPos.length === 0) return null;
  const floorP = Math.max(0, msgPos.length - FOLD_KEEP_FLOOR_MESSAGES);
  let fromP = msgPos[floorP]!;
  let used = spanCost(rest, fromP, n);
  for (let k = floorP - 1; k >= 0; k -= 1) {
    const start = msgPos[k]!;
    const cost = spanCost(rest, start, fromP);
    if (used + cost > room) break;
    used += cost;
    fromP = start;
  }
  // When the first message row is kept, leading tool-exchange rows belong to
  // the tail too. Walking them back keeps the row-log no-op semantics.
  if (fromP === msgPos[0]) {
    while (fromP > 0 && !isRawMessageRow(rest[fromP - 1]!)) fromP -= 1;
  }
  const omitted = msgPos.filter((p) => p < fromP).length;
  if (omitted === 0) return null;
  return fromP;
}

/** Default token ceiling for a between-run raw summary prompt. */
export function rawFoldPromptBudget(maxContext: number): number {
  const quarter = Math.floor(Math.max(0, maxContext) * FOLD_KEEP_FRACTION);
  return Math.max(256, Math.min(RAW_FOLD_PROMPT_MAX_TOKENS, quarter));
}

export interface RawFoldBudget {
  maxContext: number;
  threshold: number;
  /** True for manual/idle folds: skip the automatic size gate. */
  manual?: boolean;
  overheadTokens?: number;
  /** Token ceiling for the summary prompt; default rawFoldPromptBudget. */
  maxPromptTokens?: number;
}

export interface RawFoldPlan {
  /** Measured retained tokens (overhead + raw history) when planned. */
  tokens: number;
  /** Share of the window, for a host's "nothing to compact" line. */
  share: number;
  priorSummary: string | null;
  covered: CanonicalMessage[];
  kept: CanonicalMessage[];
  /** Message rows covered (standard fold notice count). */
  coveredMessageRows: number;
  /** Estimated tokens of the kept raw tail. */
  keptTokens: number;
  maxPromptTokens: number;
}

/**
 * Plan a between-run raw fold with the same eligibility, nothing-older rule
 * and 25% token-budget keep policy as the short row-log fold. Returns null when
 * the automatic threshold is not reached or there is nothing older to
 * summarise.
 */
export function planRawFold(
  messages: readonly CanonicalMessage[],
  budget: RawFoldBudget,
): RawFoldPlan | null {
  const original = cloneRawHistory(messages);
  const overhead = budget.overheadTokens ?? 0;
  const tokens = rawThresholdTokens(original, overhead);
  const share =
    budget.maxContext > 0 ? Math.round((tokens / budget.maxContext) * 100) : 0;
  if (
    budget.manual !== true &&
    !shouldAutoCompact(tokens, budget.maxContext, budget.threshold)
  ) {
    return null;
  }
  const { prior, rest } = stripPriorSummary(original);
  const summaryTokens = prior === null ? 0 : estimateTokens(prior);
  const keepRoom = Math.min(
    Math.floor(budget.maxContext * FOLD_KEEP_FRACTION),
    Math.max(0, Math.floor(budget.maxContext * budget.threshold) - overhead),
  );
  const room = Math.max(0, keepRoom - summaryTokens);
  const cut = planRawCut(rest, room);
  if (cut === null) return null;
  const covered = cloneRawHistory(rest.slice(0, cut));
  const kept = cloneRawHistory(rest.slice(cut));
  const maxPromptTokens = Math.max(
    1,
    Math.floor(budget.maxPromptTokens ?? rawFoldPromptBudget(budget.maxContext)),
  );
  return {
    tokens,
    share,
    priorSummary: prior,
    covered,
    kept,
    coveredMessageRows: covered.filter(isRawMessageRow).length,
    keptTokens: rawHistoryTokens(kept),
    maxPromptTokens,
  };
}

/** Render one canonical message as plain transcript text for a summary prompt. */
export function renderRawMessage(message: CanonicalMessage): string {
  const lines: string[] = [];
  for (const block of message.content) {
    if (block.type === 'text') {
      lines.push(block.text);
    } else if (block.type === 'tool_use') {
      const input = JSON.stringify(block.input ?? {}) ?? '{}';
      lines.push(`[tool call ${block.name} (${block.id})]\n${input}`);
    } else if (block.type === 'tool_result') {
      lines.push(
        `[tool result ${block.toolUseId}${block.isError ? ' (error)' : ''}]\n${block.content}`,
      );
    } else if (block.type === 'image') {
      lines.push(`[image ${block.mime}]`);
    } else if (block.type === 'document') {
      lines.push(`[document ${block.name}]`);
    }
  }
  return lines.join('\n');
}

function clipChars(text: string, limit: number): string {
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  const makeMarker = (keep: number): string =>
    `\n[clipped to bound this summary prompt: ${text.length - keep} characters omitted]`;
  let keep = Math.max(0, limit - 80);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const marker = makeMarker(keep);
    const next = Math.max(0, Math.min(text.length, limit - marker.length));
    if (next === keep) break;
    keep = next;
  }
  const marker = makeMarker(keep);
  if (keep + marker.length > limit) return text.slice(0, limit);
  return text.slice(0, keep) + marker;
}

function omittedMessagesMarker(count: number): string {
  return (
    `[${count} earlier ${count === 1 ? 'message' : 'messages'} omitted from ` +
    'this summary prompt to keep it bounded]'
  );
}

function renderMessageBlock(message: CanonicalMessage): string {
  const who = message.role === 'user' ? 'USER' : 'ASSISTANT';
  return `--- ${who} ---\n${renderRawMessage(message)}`;
}

export interface RawFoldPromptInput {
  priorSummary: string | null;
  covered: readonly CanonicalMessage[];
  focus?: string;
  /** Hard token ceiling (estimateTokens uses ~4 chars per token). */
  maxTokens: number;
}

export interface RawFoldPrompt {
  prompt: string;
  tokens: number;
  maxTokens: number;
  includedMessages: number;
  omittedMessages: number;
  clipped: boolean;
}

/**
 * Build the standard-shape summary prompt from raw covered messages, bounded
 * by `maxTokens` so a huge raw history can never send an unbounded summary
 * request. This is a prompt-side bound only; raw history in the chat is never
 * truncated. Omitted/clipped content is named in the prompt itself.
 */
export function buildRawFoldPrompt(input: RawFoldPromptInput): RawFoldPrompt {
  const maxTokens = Math.max(1, Math.floor(input.maxTokens));
  const maxChars = maxTokens * 4;
  const header =
    'Summarise the following conversation so the assistant can continue ' +
    'without it. Be terse and fact-only.';
  if (header.length >= maxChars) {
    const prompt = header.slice(0, maxChars);
    return {
      prompt,
      tokens: estimateTokens(prompt),
      maxTokens,
      includedMessages: 0,
      omittedMessages: input.covered.length,
      clipped: true,
    };
  }
  const fixed: string[] = [header];
  let fixedLen = header.length;
  let clipped = false;
  const addFixed = (text: string, fraction: number): void => {
    const remaining = maxChars - fixedLen - 2;
    if (remaining <= 0) return;
    const limit = Math.max(0, Math.floor(remaining * fraction));
    if (limit <= 0) return;
    let block = text;
    if (block.length > limit) {
      block = clipChars(block, limit);
      clipped = true;
    }
    if (block.length === 0) return;
    fixed.push(block);
    fixedLen += 2 + block.length;
  };
  if (input.priorSummary !== null && input.priorSummary.length > 0) {
    addFixed(
      '[existing summary of the earlier conversation]\n' + input.priorSummary,
      0.35,
    );
  }
  const focus = (input.focus ?? '').trim();
  if (focus.length > 0) {
    addFixed('[the user asked the summary to keep]\n' + focus, 0.4);
  }

  const available = Math.max(0, maxChars - fixedLen - 2);
  const rendered = input.covered.map(renderMessageBlock);
  const fullTranscriptLen =
    rendered.reduce((sum, block) => sum + block.length, 0) +
    Math.max(0, rendered.length - 1) * 2;
  let transcript = '';
  let includedMessages = input.covered.length;
  let omittedMessages = 0;
  if (fullTranscriptLen <= available) {
    transcript = rendered.join('\n\n');
  } else {
    const blocks: string[] = [];
    let used = 0;
    let stopped = false;
    for (let i = rendered.length - 1; i >= 0; i -= 1) {
      const block = rendered[i]!;
      const sep = blocks.length > 0 ? 2 : 0;
      const markerReserve =
        i > 0 ? omittedMessagesMarker(input.covered.length).length + 2 : 0;
      const remaining = available - used;
      if (block.length + sep + markerReserve <= remaining) {
        blocks.unshift(block);
        used += block.length + sep;
        continue;
      }
      const clipBudget = remaining - sep - markerReserve;
      if (clipBudget >= 48) {
        const clippedBlock = clipChars(block, clipBudget);
        if (clippedBlock.length > 0) {
          blocks.unshift(clippedBlock);
          used += clippedBlock.length + sep;
          clipped = true;
          omittedMessages = i;
        } else {
          omittedMessages = i + 1;
        }
      } else {
        omittedMessages = i + 1;
      }
      stopped = true;
      break;
    }
    if (!stopped) omittedMessages = 0;
    includedMessages = input.covered.length - omittedMessages;
    if (omittedMessages > 0) {
      const marker = omittedMessagesMarker(omittedMessages);
      const need = marker.length + (blocks.length > 0 ? 2 : 0);
      if (used + need <= available) {
        blocks.unshift(marker);
        used += need;
      } else if (blocks.length > 0) {
        // Safety: replace the smallest edge of the transcript if the reserve
        // estimate and the final marker disagree.
        const budgetForBlock = Math.max(0, available - marker.length - 2);
        while (blocks.length > 0 && blocks.join('\n\n').length > budgetForBlock) {
          const clippedBlock = clipChars(blocks[blocks.length - 1]!, Math.max(0, budgetForBlock - 2));
          blocks.pop();
          if (clippedBlock.length > 0) blocks.push(clippedBlock);
          break;
        }
        blocks.unshift(marker);
      } else {
        transcript = clipChars(marker, available);
      }
    }
    if (transcript.length === 0) transcript = blocks.join('\n\n');
  }
  const prompt = transcript.length > 0
    ? `${fixed.join('\n\n')}\n\n${transcript}`
    : fixed.join('\n\n');
  const bounded = prompt.length > maxChars ? clipChars(prompt, maxChars) : prompt;
  if (bounded !== prompt) clipped = true;
  return {
    prompt: bounded,
    tokens: estimateTokens(bounded),
    maxTokens,
    includedMessages,
    omittedMessages,
    clipped,
  };
}

export type RawFoldCause = 'auto' | 'manual' | 'idle';

export interface RawFoldRequest {
  messages: readonly CanonicalMessage[];
  provider: ChatProvider;
  model: string;
  maxContext: number;
  threshold: number;
  cause: RawFoldCause;
  overheadTokens?: number;
  /** `/compact <focus>`: what the user asked the summary to keep. */
  focus?: string;
  maxPromptTokens?: number;
}

export type RawFoldStatus =
  | 'folded'
  | 'below-threshold'
  | 'nothing-older'
  | 'empty-summary';

export interface RawFoldOutcome {
  messages: CanonicalMessage[];
  folded: boolean;
  status: RawFoldStatus;
  summary: string;
  tokens: number;
  share: number;
  /** Message rows covered when a fold ran (for the host's notice copy). */
  coveredMessageRows: number;
  promptTokens: number;
  promptClipped: boolean;
  promptOmittedMessages: number;
}

function summaryRequest(prompt: string, model: string) {
  return {
    model,
    system: COMPACT_SYSTEM_PROMPT,
    tools: [],
    messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: prompt }] }],
    maxTokens: compactMaxTokensFor(model),
  };
}

/**
 * Between-run raw-history fold following the standard fold policy, with a
 * bounded summary prompt. Returns the original history unchanged when the
 * automatic threshold is not reached, there is nothing older, or the
 * summariser returns no text (status says which).
 */
export async function foldRawHistory(
  request: RawFoldRequest,
): Promise<RawFoldOutcome> {
  const original = cloneRawHistory(request.messages);
  const overhead = request.overheadTokens ?? 0;
  const tokens = rawThresholdTokens(original, overhead);
  const share =
    request.maxContext > 0
      ? Math.round((tokens / request.maxContext) * 100)
      : 0;
  const empty = {
    messages: original,
    folded: false,
    summary: '',
    tokens,
    share,
    coveredMessageRows: 0,
    promptTokens: 0,
    promptClipped: false,
    promptOmittedMessages: 0,
  };
  if (
    request.cause === 'auto' &&
    !shouldAutoCompact(tokens, request.maxContext, request.threshold)
  ) {
    return { ...empty, status: 'below-threshold' };
  }
  const plan = planRawFold(original, {
    maxContext: request.maxContext,
    threshold: request.threshold,
    manual: true,
    overheadTokens: overhead,
    ...(request.maxPromptTokens === undefined
      ? {}
      : { maxPromptTokens: request.maxPromptTokens }),
  });
  if (plan === null) {
    return { ...empty, status: 'nothing-older' };
  }
  const built = buildRawFoldPrompt({
    priorSummary: plan.priorSummary,
    covered: plan.covered,
    maxTokens: plan.maxPromptTokens,
    ...(request.focus === undefined ? {} : { focus: request.focus }),
  });
  const response = await request.provider.completeTurn(
    summaryRequest(built.prompt, request.model),
  );
  const summary = response.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join(' ')
    .trim();
  if (summary.length === 0) {
    return {
      ...empty,
      status: 'empty-summary',
      promptTokens: built.tokens,
      promptClipped: built.clipped,
      promptOmittedMessages: built.omittedMessages,
    };
  }
  return {
    messages: nextRawHistory(summary, plan.kept),
    folded: true,
    status: 'folded',
    summary,
    tokens,
    share,
    coveredMessageRows: plan.coveredMessageRows,
    promptTokens: built.tokens,
    promptClipped: built.clipped,
    promptOmittedMessages: built.omittedMessages,
  };
}
