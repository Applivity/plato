import {
  COMPACT_SYSTEM_PROMPT,
  CORE_FIXED_PROMPT,
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_PLATO_BODY,
  applyFold,
  buildFoldPrompt,
  compactMaxTokensFor,
  digestToolCall,
  fixedOverheadTokens,
  isMessageRow,
  lastSummaryIndex,
  parseModelRef,
  planFold,
  planRequest,
  retainedTokens,
  splitModelRef,
  toolDeclarations,
  type ChatProvider,
  type CompactionBoundary,
  type ImageMime,
  type LogRow,
  type RequestTurn,
} from '@applivity/plato-core';
import type { PlatoConfig } from './config.js';
import { modelPool } from './models.js';
import type { Env } from './paths.js';

/**
 * D49aa and D44d amended, carried into the terminal (D49ct parity round).
 *
 * The CLI used to keep the conversation as a flat list of role/text pairs. That
 * is enough to replay a chat and not enough to compact one: a fold needs to
 * know which rows were messages and which were tool calls, and it needs a place
 * to WRITE its summary so the transcript it leaves behind is never rewritten.
 *
 * The rules themselves live in core (`chatlog.ts`), where they are tested and
 * shared with the desktop chat. This module is the CLI's side of that contract:
 * the row shape a saved session stores, the request every later run is sent, and
 * the one fold all three triggers (reached the threshold, the user asked, an
 * hour of silence) go through.
 */
/**
 * What a user's message carried, as the saved conversation keeps it
 * (2026-11-30). Text is the exact body that was sent; an image is a POINTER,
 * never the bytes themselves.
 *
 * 2026-12-01 (image round): an image is normalised before it is sent, and the
 * normalised bytes are kept in the attachment store. The row names that copy
 * (`storedName`) so a later run replays exactly what was sent, after the source
 * has moved, changed or been deleted. The source path and its digest stay for
 * display and for a row saved before the store existed; such a row carries no
 * `storedName` and is replayed from its source, as it was before.
 */
export type StoredAttachment =
  | {
      kind: 'image';
      /**
       * The copy in the attachment store: `<sha256>.<ext>`, the name
       * `readStoredImage` takes. Absent on a row saved before the store.
       */
      storedName?: string;
      /** As typed or picked: workspace-relative, or absolute. */
      sourcePath: string;
      /** sha256 of the SOURCE bytes, lowercase hex. */
      sourceSha256: string;
      name: string;
      mime: ImageMime;
      /** The sent image's size after normalisation; absent on a pre-store row. */
      width?: number;
      height?: number;
      /** The bytes the request carries, after normalisation. */
      bytes: number;
    }
  | {
      kind: 'pdf';
      /** Always a path the user typed: a PDF is accepted by its bytes. */
      path: string;
      name: string;
      size: number;
      /** sha256 of the raw bytes, lowercase hex. */
      digest: string;
    }
  | {
      kind: 'text';
      /** The path as typed: the cut note names it so the model can read the rest. */
      path?: string;
      name: string;
      /**
       * The whole file's UTF-8 byte count, for the size line. Optional: a file
       * saved before the size was recorded falls back to the body's own length.
       */
      size?: number;
      /** The characters that were actually sent; a later run replays them verbatim. */
      body: string;
    };

export type ChatRow = LogRow & {
  k: 'msg' | 'tool' | 'compact';
  /**
   * `in` is a message received from another session; `out` is one this session
   * sent. Neither becomes the conversation's name, and neither is replayed to
   * the model as the user's own words.
   *
   * `work` (D49jf) is the model's working notes: text from a turn that also
   * called tools, or a reply the loop stopped as degenerate. It is kept for
   * the transcript only — memory never reads it (core's `isMessageRow` and
   * `historyFromRows` both ignore it), so narration is never sent back to the
   * model as an answer.
   */
  cls?: 'you' | 'bot' | 'in' | 'out' | 'work';
  /**
   * The peer a sent row reached, as its registry id. It never prints — the row
   * names the session by its title — but a reading can still tell two
   * same-named sessions apart with it.
   */
  to?: string;
  /**
   * The attachments this message carried. Request-time image bytes live in the
   * inherited `images` field on a copy of the row; `attachments` is the stored
   * account and is all a session file ever holds.
   */
  attachments?: StoredAttachment[];
  /**
   * The provider's tool-use id for a tool row. A persisted in-run compaction
   * boundary names its first kept call by this id, so the summary row lands
   * beside the right receipt after the run ends.
   */
  callId?: string;
  /**
   * A summary row written by a between-run full-results raw fold. Its summary
   * lives in rawMessages for full replay; short mode must not treat it as its
   * own fold boundary (it sits after the kept tail), so Full -> Short removes
   * these rows while leaving ordinary short-fold and in-run compact rows.
   */
  rawFold?: boolean;
};

/** Drop full-mode raw-fold summary rows so short mode resumes from the log. */
export function withoutRawFoldSummaries(rows: readonly ChatRow[]): ChatRow[] {
  return rows.filter((row) => !(row.k === 'compact' && row.rawFold === true));
}

/**
 * D49jk: the tool set a host run offers when no measured overhead is known
 * yet — the same set the VS Code fallback counts (D49jh): the base tools plus
 * the mode request and the live-session tools.
 */
const LEGACY_TOOLS = toolDeclarations({
  modeRequest: true,
  listSessions: true,
  sendToSession: true,
});

/**
 * Fixed prompt overhead estimate for a legacy session saved before the
 * context event carried a measured overhead. It is the base worker prompt plus
 * the default tool definitions, used only once a window is known.
 *
 * D49jk: the base worker prompt now starts with the built-in core layer before
 * the bundled body (D49jh), so the estimate adds it the way the run joins them.
 * It matches Core's own estimate of the default overhead; the figure moves
 * with the core prompt.
 */
export const LEGACY_OVERHEAD_TOKENS = fixedOverheadTokens(
  CORE_FIXED_PROMPT + '\n\n' + DEFAULT_PLATO_BODY,
  LEGACY_TOOLS,
);

/** The fixed overhead to measure retained memory with. */
export function overheadFor(
  rows: readonly LogRow[],
  measured: number | undefined,
  window: number | undefined,
): number {
  // An empty conversation retains nothing, even if an earlier run measured the
  // prompt overhead for this model.
  if (rows.length === 0) return 0;
  if (measured !== undefined) return measured;
  return window !== undefined ? LEGACY_OVERHEAD_TOKENS : 0;
}

/**
 * Retained memory for the status figure: cached overhead plus the history the
 * next request would send, capped at the user's request cap when the window is
 * known. Streaming text and live tool results are not part of it.
 */
export function retainedContextTokens(
  rows: readonly ChatRow[],
  overheadTokens: number,
  window: number | undefined,
  threshold: number,
): number {
  const cap = window === undefined ? undefined : Math.floor(window * threshold);
  return cap === undefined
    ? retainedTokens(rows, overheadTokens)
    : retainedTokens(rows, overheadTokens, cap);
}

/**
 * A tool receipt row, with the bounded excerpt and tool-use id core emitted.
 * Shared by every CLI host so the saved log and the next request read alike.
 */
export interface ToolRowEvent {
  tool: string;
  phase: string;
  ok?: boolean | undefined;
  reason?: string | undefined;
  args?: Record<string, unknown> | undefined;
  id?: string | undefined;
  excerpt?: string | undefined;
}

export function toolRowFromEvent(event: ToolRowEvent): ChatRow {
  return {
    k: 'tool',
    tool: event.tool,
    phase: event.phase,
    ...(event.ok === undefined ? {} : { ok: event.ok }),
    digest: digestToolCall(event.tool, event.args ?? {}),
    ...(event.id === undefined ? {} : { callId: event.id }),
    ...(event.excerpt === undefined ? {} : { excerpt: event.excerpt }),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
  };
}

/** The last in-run compaction a host must persist as one summary row. */
export interface PendingCompaction {
  summary: string;
  keptFrom: CompactionBoundary;
}

/**
 * The log index where a persisted summary row belongs. The boundary names a
 * run's opening task row, the first kept tool call, a history row, or the end
 * of the log; an unlocatable boundary falls back to the end rather than
 * guessing.
 */
export function resolveCompactionInsert(
  rows: readonly ChatRow[],
  boundary: CompactionBoundary,
  openingTaskRow: number | undefined,
): number {
  switch (boundary.kind) {
    case 'task':
      return openingTaskRow !== undefined &&
        openingTaskRow >= 0 &&
        openingTaskRow <= rows.length
        ? openingTaskRow
        : rows.length;
    case 'tool': {
      const at = rows.findIndex(
        (row) => row.k === 'tool' && row.callId === boundary.callId,
      );
      return at >= 0 ? at : rows.length;
    }
    case 'row':
      return Math.max(0, Math.min(rows.length, boundary.index));
    case 'end':
      return rows.length;
  }
}

/**
 * The log with ONE summary row inserted at the boundary. Called on a copy of
 * the log for the live status preview and on the real log at run end; every
 * original row stays.
 */
export function withCompactionRow(
  rows: readonly ChatRow[],
  pending: PendingCompaction,
  openingTaskRow: number | undefined,
): ChatRow[] {
  if (pending.summary.trim().length === 0) return [...rows];
  const insertAt = resolveCompactionInsert(rows, pending.keptFrom, openingTaskRow);
  const summaryRow: ChatRow = { k: 'compact', text: pending.summary };
  return applyFold(rows, { insertAt, covered: [], tokens: 0 }, summaryRow);
}

/** Why a fold ran. The notice names the cause, never just "compacted". */
export type FoldCause = 'auto' | 'manual' | 'idle';

export interface FoldRequest {
  rows: readonly ChatRow[];
  provider: ChatProvider;
  /** `connection:model`, as the config stores it. */
  model: string;
  /** The model's context window — the run's own resolved value. */
  maxContext: number;
  /** The user's compaction threshold (0..1), the same one the run uses. */
  threshold: number;
  cause: FoldCause;
  /** `/compact <text>`: what the user asked the summary to keep. */
  focus?: string;
  /** Fixed prompt overhead included in the retained total this fold measures. */
  overheadTokens?: number;
}

export interface FoldOutcome {
  rows: ChatRow[];
  folded: boolean;
  /** What the host shows. Null means there was nothing to fold. */
  notice: string | null;
  /** Measured share of the window, for the "nothing to compact" line. */
  share: number;
  tokens: number;
}

/** The flat pairs the session store has always held. */
export type HistoryPair = { role: 'user' | 'assistant'; text: string };

/**
 * A saved conversation from before the log existed is a flat pair list. It is
 * read as message rows, so an old session resumes exactly as it did.
 */
export function chatRowsFromHistory(history: readonly HistoryPair[]): ChatRow[] {
  return history.map((entry) => ({
    k: 'msg',
    cls: entry.role === 'user' ? 'you' : 'bot',
    text: entry.text,
  }));
}

/** The message rows, in the shape the old store (and `titleFor`) reads. */
export function historyFromRows(rows: readonly LogRow[]): HistoryPair[] {
  const out: HistoryPair[] = [];
  for (const row of rows) {
    if (row.k !== 'msg') continue;
    if (row.cls === 'you') out.push({ role: 'user', text: row.text ?? '' });
    else if (row.cls === 'bot') out.push({ role: 'assistant', text: row.text ?? '' });
  }
  return out;
}

/**
 * What every later run is sent: the running summary, the recent tail, and — only
 * after a summary exists — the current state of the files the conversation
 * touched (added by the host, because it needs the workspace).
 *
 * The cap is the user's own line (threshold x window), measured in tokens. The
 * log loses nothing when it bites; the model is told in the request.
 */
export function requestHistory(
  rows: readonly ChatRow[],
  maxContext: number,
  threshold: number,
): { turns: RequestTurn[]; omitted: number } {
  return planRequest(rows, Math.floor(maxContext * threshold));
}

/** True when a fold has happened and a summary is the model's memory boundary. */
export function summaryInEffect(rows: readonly LogRow[]): boolean {
  return lastSummaryIndex(rows) >= 0;
}

export interface ContextWindowInfo {
  window: number;
  /**
   * True when the number is core's fallback rather than one the connection or
   * the user supplied. The status line must say so, so a guess never reads as
   * a measured fact.
   */
  approximate: boolean;
}

/**
 * The window a fold and a request plan against: what the connection advertised
 * for this model, and core's own 128k assumption when it said nothing. Both
 * hosts resolve it the same way, so the terminal and the desktop chat cannot
 * disagree about when a conversation is full.
 *
 * The fallback is returned with `approximate`, because something has to be
 * assumed to plan a fold and the status line must not present that assumption
 * as something the endpoint said.
 */
export async function resolveContextWindowInfo(options: {
  config: PlatoConfig;
  model: string;
  env: Env;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<ContextWindowInfo> {
  const parts = parseModelRef(
    options.model,
    options.config.connections.map((connection) => connection.id),
  );
  if (parts === null) return { window: DEFAULT_CONTEXT_WINDOW, approximate: true };
  const connection = options.config.connections.find(
    (entry) => entry.id === parts.connectionId,
  );
  if (connection === undefined) {
    return { window: DEFAULT_CONTEXT_WINDOW, approximate: true };
  }
  // What the user told us when the endpoint advertised no window. This is the
  // window the fold uses, too, because both ask this function.
  if (connection.contextWindow !== undefined) {
    return { window: connection.contextWindow, approximate: false };
  }
  try {
    const pool = await modelPool(connection, {
      env: options.env,
      fetchImpl: options.fetchImpl,
      now: options.now,
    });
    const advertised = pool.pool.find((model) => model.id === parts.model)?.maxContext;
    return advertised === undefined
      ? { window: DEFAULT_CONTEXT_WINDOW, approximate: true }
      : { window: advertised, approximate: false };
  } catch {
    // A connection that cannot answer is not a failed fold.
    return { window: DEFAULT_CONTEXT_WINDOW, approximate: true };
  }
}

export async function resolveContextWindow(options: {
  config: PlatoConfig;
  model: string;
  env: Env;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<number> {
  return (await resolveContextWindowInfo(options)).window;
}

/** A token count a person can read at a glance. */
function count(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * The notice a fold leaves. It names the cause, says the transcript is intact,
 * and — for the automatic trigger — the user's own threshold, because that is
 * the number that decided it.
 */
export function foldNotice(
  cause: FoldCause,
  messages: number,
  tokens: number,
  threshold: number,
): string {
  const label = messages === 1 ? 'message' : 'messages';
  if (cause === 'manual') {
    return (
      `Summary added for ${messages} earlier ${label}, as you asked. ` +
      'Nothing was removed from the transcript.'
    );
  }
  if (cause === 'idle') {
    return (
      `Compacted while idle at ${count(tokens)} — earlier messages were summarised ` +
      'so the conversation stays within the context window. ' +
      'Nothing was removed from the transcript.'
    );
  }
  return (
    `Conversation reached ${Math.round(threshold * 100)}% of this model's context — ` +
    'earlier messages were summarised so the whole conversation still fits. ' +
    'Nothing was removed from the transcript.'
  );
}

/** The provider call one fold makes, through the same connection the run uses. */
function summaryRequest(prompt: string, model: string): Parameters<ChatProvider['completeTurn']>[0] {
  const bare = splitModelRef(model)?.model ?? model;
  return {
    model,
    system: COMPACT_SYSTEM_PROMPT,
    tools: [],
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    maxTokens: compactMaxTokensFor(bare),
  };
}

/**
 * Fold everything older than the keep budget into a summary row, or say there
 * was nothing old enough. The rows the summary covers STAY in the log; only a
 * later request omits them. That is what makes "nothing was removed from the
 * transcript" true rather than reassuring.
 */
export async function foldConversation(request: FoldRequest): Promise<FoldOutcome> {
  const rows = [...request.rows];
  const overhead = request.overheadTokens ?? 0;
  const tokens = retainedTokens(rows, overhead);
  const share =
    request.maxContext > 0 ? Math.round((tokens / request.maxContext) * 100) : 0;
  // The idle trigger has already decided it is time; like `/compact`, it is
  // allowed to summarise below the size threshold, because the user turned the
  // setting on. Only the automatic trigger is gated by size.
  const plan = planFold(rows, {
    maxContext: request.maxContext,
    threshold: request.threshold,
    manual: request.cause !== 'auto',
    overheadTokens: overhead,
  });
  if (plan === null) {
    return { rows, folded: false, notice: null, share, tokens };
  }

  const priorIndex = lastSummaryIndex(rows);
  const prior =
    priorIndex >= 0 ? (rows[priorIndex]?.text ?? null) : null;
  const prompt = buildFoldPrompt(prior, plan.covered, request.focus);
  const response = await request.provider.completeTurn(
    summaryRequest(prompt, request.model),
  );
  const text = response.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join(' ')
    .trim();
  if (text.length === 0) {
    return {
      rows,
      folded: false,
      notice: 'Compaction produced no summary — the conversation was kept as it was.',
      share,
      tokens,
    };
  }

  const summaryRow: ChatRow = { k: 'compact', text };
  const folded = applyFold(rows, plan, summaryRow);
  const messages = plan.covered.filter(isMessageRow).length;
  return {
    rows: folded,
    folded: true,
    notice: foldNotice(request.cause, messages, plan.tokens, request.threshold),
    share,
    tokens,
  };
}
