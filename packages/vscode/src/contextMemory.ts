/**
 * 2026-12-19: retained conversation memory for the context ring.
 *
 * The ring is what the NEXT message carries: the fixed prompt overhead (base
 * system prompt + offered tool definitions) plus the history core's
 * `planRequest` would send from the log. Live in-run tool results are working
 * context, not retained memory, and never contribute to this figure.
 *
 * Kept as pure functions so the host and its tests share one calculation.
 */
import {
  ACTIVITY_LABEL,
  CONVERSATION_SUMMARY_PREFIX,
  DEFAULT_CONTEXT_WINDOW,
  CORE_FIXED_PROMPT,
  DEFAULT_PLATO_BODY,
  DOCUMENT_TOKENS,
  IMAGE_TOKENS,
  TOOL_DEF_TOKENS,
  applyFold,
  estimateTokens,
  fixedOverheadTokens,
  imageTokens,
  planRequest,
  promptBreakdown,
  rawRetainedTokens,
  toolDeclarations,
  type CanonicalMessage,
  type CompactionBoundary,
  type LogRow,
} from '@applivity/plato-core';

/** The tool set a host run offers when no measured overhead is known yet. */
const FALLBACK_TOOLS = toolDeclarations({
  modeRequest: true,
  listSessions: true,
  sendToSession: true,
});

// D49jh/D49jj: the worker system prompt is the fixed core prompt followed by
// the bundled guidance (joined with a blank line; the user's files are not
// known here). Counting the bundled body alone left the fixed layer out.
const FALLBACK_BASE_PROMPT = CORE_FIXED_PROMPT + '\n\n' + DEFAULT_PLATO_BODY;
export const FALLBACK_BASE_PROMPT_TOKENS = estimateTokens(FALLBACK_BASE_PROMPT);
export const FALLBACK_TOOL_DEFS_TOKENS = FALLBACK_TOOLS.length * TOOL_DEF_TOKENS;
export const FALLBACK_OVERHEAD_TOKENS = fixedOverheadTokens(
  FALLBACK_BASE_PROMPT,
  FALLBACK_TOOLS,
);

export interface RetainedInput {
  /** Last measured fixed overhead (base prompt + tool definitions). */
  overhead?: number;
  /** Last measured base system prompt tokens, when known. */
  basePrompt?: number;
  /** Last measured tool-definition tokens, when known. */
  toolDefs?: number;
  /** The model's window, or null when unknown. */
  maxContext?: number | null;
  /** Compaction threshold, 0..1. */
  threshold?: number;
  /** Explicit tail cap in tokens; computed from window + threshold if absent. */
  cap?: number;
}

export interface RetainedBreakdown {
  total: number;
  overhead: number;
  basePrompt: number;
  toolDefs: number;
  receipts: number;
  user: number;
  assistant: number;
  summary: number;
  maxContext: number | null;
  cap: number;
}

function finiteNonNegative(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0
    ? v
    : undefined;
}

/** Split an overhead into base-prompt and tool-definition buckets. */
function splitOverhead(
  overhead: number,
  basePrompt?: number,
  toolDefs?: number,
): { basePrompt: number; toolDefs: number } {
  const b = finiteNonNegative(basePrompt);
  const t = finiteNonNegative(toolDefs);
  if (b !== undefined && Math.abs(b - overhead) <= 0.5) {
    return { basePrompt: b, toolDefs: Math.max(0, overhead - b) };
  }
  if (t !== undefined && Math.abs(t - overhead) <= 0.5) {
    return { basePrompt: Math.max(0, overhead - t), toolDefs: t };
  }
  if (b !== undefined && b <= overhead) {
    return { basePrompt: b, toolDefs: overhead - b };
  }
  if (t !== undefined && t <= overhead) {
    return { basePrompt: overhead - t, toolDefs: t };
  }
  const base = Math.min(FALLBACK_BASE_PROMPT_TOKENS, overhead);
  return { basePrompt: base, toolDefs: Math.max(0, overhead - base) };
}

/**
 * The retained-memory total and its meaningful split.
 *
 * An empty conversation with no measured overhead is zero. A conversation
 * with rows but no measured overhead (a legacy chat) uses the fallback
 * overhead, so it still shows a number instead of "unknown".
 */
export function retainedBreakdown<T extends LogRow>(
  rows: readonly T[],
  input: RetainedInput = {},
): RetainedBreakdown {
  const maxContext =
    typeof input.maxContext === 'number' && input.maxContext > 0
      ? input.maxContext
      : null;
  const threshold =
    typeof input.threshold === 'number' && Number.isFinite(input.threshold)
      ? input.threshold
      : 0.8;
  const cap =
    typeof input.cap === 'number'
      ? input.cap === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : Math.max(0, Math.floor(input.cap))
      : Math.floor((maxContext ?? DEFAULT_CONTEXT_WINDOW) * threshold);
  const measured = finiteNonNegative(input.overhead);
  if (rows.length === 0) {
    return {
      total: 0,
      overhead: 0,
      basePrompt: 0,
      toolDefs: 0,
      receipts: 0,
      user: 0,
      assistant: 0,
      summary: 0,
      maxContext,
      cap: Number.isFinite(cap) ? cap : 0,
    };
  }
  const overhead = measured ?? FALLBACK_OVERHEAD_TOKENS;
  const split = splitOverhead(overhead, input.basePrompt, input.toolDefs);

  let receipts = 0;
  let user = 0;
  let assistant = 0;
  let summary = 0;
  const plan = planRequest(rows, Number.isFinite(cap) ? cap : undefined);
  for (const turn of plan.turns) {
    const tokens =
      estimateTokens(turn.text) +
      (turn.images ?? []).reduce(
        (sum, i) =>
          sum +
          (i.width !== undefined && i.height !== undefined
            ? imageTokens(i.width, i.height)
            : IMAGE_TOKENS),
        0,
      ) +
      (turn.documents?.length ?? 0) * DOCUMENT_TOKENS;
    const source =
      turn.sourceRow !== undefined ? rows[turn.sourceRow] : undefined;
    if (
      source?.k === 'tool' ||
      (source === undefined && turn.text.startsWith(ACTIVITY_LABEL))
    ) {
      receipts += tokens;
    } else if (source?.k === 'compact') {
      summary += tokens;
    } else if (turn.role === 'assistant') {
      assistant += tokens;
    } else {
      user += tokens;
    }
  }
  return {
    total: overhead + receipts + user + assistant + summary,
    overhead,
    basePrompt: split.basePrompt,
    toolDefs: split.toolDefs,
    receipts,
    user,
    assistant,
    summary,
    maxContext,
    cap: Number.isFinite(cap) ? cap : 0,
  };
}


/**
 * 2026-12-19: retained-memory breakdown in Full results mode. The retained
 * history is the exact raw conversation: overhead plus every raw block, capped
 * at the model's compaction line for the ring figure exactly as the proof arm
 * and core's `rawRetainedTokens` define it. No raw block is truncated; an
 * over-window tail is reported separately as the overflow warning.
 */
export function rawRetainedBreakdown(
  messages: readonly CanonicalMessage[],
  input: RetainedInput = {},
): RetainedBreakdown {
  const maxContext =
    typeof input.maxContext === 'number' && input.maxContext > 0
      ? input.maxContext
      : null;
  const threshold =
    typeof input.threshold === 'number' && Number.isFinite(input.threshold)
      ? input.threshold
      : 0.8;
  const cap =
    typeof input.cap === 'number'
      ? input.cap === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : Math.max(0, Math.floor(input.cap))
      : Math.floor((maxContext ?? DEFAULT_CONTEXT_WINDOW) * threshold);
  if (messages.length === 0) {
    return {
      total: 0,
      overhead: 0,
      basePrompt: 0,
      toolDefs: 0,
      receipts: 0,
      user: 0,
      assistant: 0,
      summary: 0,
      maxContext,
      cap: Number.isFinite(cap) ? cap : 0,
    };
  }
  const measured = finiteNonNegative(input.overhead);
  const overhead = measured ?? FALLBACK_OVERHEAD_TOKENS;
  const split = splitOverhead(overhead, input.basePrompt, input.toolDefs);
  const parts = promptBreakdown('', messages, []);
  let summary = 0;
  for (const message of messages) {
    for (const block of message.content) {
      if (
        block.type === 'text' &&
        block.text.startsWith(CONVERSATION_SUMMARY_PREFIX)
      ) {
        summary += estimateTokens(block.text);
      }
    }
  }
  summary = Math.min(summary, parts.user);
  let receipts = parts.tool;
  let user = Math.max(0, parts.user - summary);
  let assistant = parts.assistant;
  const rawTotal = overhead + receipts + user + assistant + summary;
  const total = rawRetainedTokens(
    messages,
    overhead,
    maxContext ?? undefined,
    threshold,
  );
  if (total < rawTotal && rawTotal > 0) {
    const factor = total / rawTotal;
    receipts = Math.floor(receipts * factor);
    user = Math.floor(user * factor);
    assistant = Math.floor(assistant * factor);
    summary = Math.floor(summary * factor);
    const used = overhead + receipts + user + assistant + summary;
    assistant += Math.max(0, total - used);
  }
  return {
    total,
    overhead,
    basePrompt: split.basePrompt,
    toolDefs: split.toolDefs,
    receipts,
    user,
    assistant,
    summary,
    maxContext,
    cap: Number.isFinite(cap) ? cap : 0,
  };
}

/**
 * Where a persisted in-run compaction summary belongs in the host log.
 *
 * `row` indexes the history rows handed to the run (`planRequest` turns are
 * built from them). The original row object is located in the current log so
 * the index survives rows appended during the run; a trimmed row falls back to
 * its original index. `task` is the run's opening user/task row; `tool` is the
 * first row with the matching provider call id; `end` is the log end before
 * the final reply row.
 */
export function resolveCompactionBoundary<T extends LogRow>(
  rows: readonly T[],
  boundary: CompactionBoundary,
  map: { taskRow?: T; historyRows?: readonly T[] } = {},
): number {
  const clamp = (i: number): number =>
    Math.max(0, Math.min(rows.length, Number.isFinite(i) ? i : rows.length));
  switch (boundary.kind) {
    case 'task': {
      if (map.taskRow !== undefined) {
        const at = rows.indexOf(map.taskRow);
        if (at >= 0) return at;
      }
      return 0;
    }
    case 'tool': {
      const at = rows.findIndex(
        (r) =>
          (r as T & { callId?: string }).callId === boundary.callId,
      );
      return at >= 0 ? at : rows.length;
    }
    case 'row': {
      const original = map.historyRows?.[boundary.index];
      if (original !== undefined) {
        const at = rows.indexOf(original);
        if (at >= 0) return at;
      }
      return clamp(boundary.index);
    }
    case 'end':
    default:
      return rows.length;
  }
}

/** A log with a pending in-run summary applied at its boundary, for measuring. */
export function withPendingCompaction<T extends LogRow>(
  rows: readonly T[],
  summary: string,
  boundary: CompactionBoundary,
  map: { taskRow?: T; historyRows?: readonly T[] } = {},
): T[] {
  const insertAt = resolveCompactionBoundary(rows, boundary, map);
  return applyFold(
    rows,
    { insertAt, covered: [], tokens: 0 },
    { k: 'compact', text: summary } as unknown as T,
  );
}
