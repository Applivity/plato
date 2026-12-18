/**
 * D49aa: the chat log is append-only, and the model's context is DERIVED from it.
 *
 * The log is the user's transcript; the request is what the model sees. They are
 * two different things and they were the same array. A fold summarised the older
 * turns and then cleared the array and rebuilt it from the summary plus the kept
 * tail — which is a fine thing to do to a REQUEST and a catastrophic thing to do
 * to a transcript. The founder's scrollback disappeared the moment a run ended,
 * because the run ending scheduled a fold.
 *
 * The reader was never wrong: it already finds the last summary row and builds
 * [summary, ...everything after it]. Only the writer destroyed anything. So the
 * fold now WRITES A ROW at the cut instead of clearing the log, and both readers
 * keep working unchanged — the marker is the model's memory boundary, and it
 * doubles as the visible mark in the transcript where that boundary sits.
 *
 * These functions are the rules, kept here rather than in the shell so they can
 * be tested. `LogRow` is the structural shape they need; the shell's richer
 * `Entry` union satisfies it without being moved.
 *
 * D49ag: a second fault of the same family, found by reading a run rather than
 * the code. The rules above were right and the DATA was empty: a tool row said
 * `{tool, phase}` and nothing else, so both readers of this log — the fold's
 * summariser and `requestFromLog` — could see that work had happened and never
 * what it was. `digestToolCall` is what a row now records, and it is deliberately
 * the argument and not the result: enough to say *what was done*, so the model
 * can re-read for the content.
 *
 * D44d amended (2026-11-12): the cross-run fold was a COUNT — it ran at 26
 * message rows and kept 12 — while the settings slider, the ring and the run's
 * own compaction were all about a share of the model's window. A real client run
 * on a 1,000,000-token window (prompt peak 203,228 tokens, 20%) was folded anyway
 * and told the user so. The trigger is now the measured size of the history
 * against the window and the SAME threshold the run uses
 * (`shouldAutoCompact`), and how much is kept verbatim is a token budget —
 * `FOLD_KEEP_FRACTION` of the window — never a row count.
 */
import { INBOUND_MARKER, REPLY_MARKER } from '../live.js';
import type { DocumentAttachment, ImageMime } from '../providers/types.js';
import { pathArgsOf } from '../security/paths.js';
import { parseTodos, todoSummary } from '../tools/todo.js';
import {
  DOCUMENT_TOKENS,
  IMAGE_TOKENS,
  estimateTokens,
  imageTokens,
  shouldAutoCompact,
} from './context.js';

/** The part of a chat-log row these rules read. */
export interface LogRow {
  readonly k: string;
  readonly cls?: string | undefined;
  readonly text?: string | undefined;
  /**
   * D49ag: what a TOOL row did, one line — see `digestToolCall`.
   *
   * Until this existed a tool row recorded only that a tool ran, so the log held
   * no account of the work at all: a fold summarising it could say "I read some
   * files" and nothing more, and a real summary admitted it — *"No files read
   * (contents not available in transcript)"*. A run is mostly tool calls
   * (measured: 80.8% of the final request on a 78-turn run), so the log was blind
   * to four fifths of what happened.
   *
   * It is the ARGUMENT, never the result: the point of a digest is that the model
   * can tell what was done and re-read for the content. Copying results in would
   * rebuild the very weight compaction exists to shed.
   */
  readonly digest?: string | undefined;
  /**
   * 2026-12-19: a short, capped excerpt of what the tool returned, carried
   * beside the receipt so the next turn has a bounded piece of the result
   * without keeping the raw output. Generated in core from the post-scrub
   * result (`excerptToolResult`) and never for a protected path. The raw
   * result itself is still stripped and never persisted.
   */
  readonly excerpt?: string | undefined;
  /** Whether the tool succeeded. Only meaningful on a tool row. */
  readonly ok?: boolean | undefined;
  /** The tool's name. Only meaningful on a tool row. */
  readonly tool?: string | undefined;
  /** The tool row's phase, so a refusal reads differently from a failure. */
  readonly phase?: string | undefined;
  /**
   * Set on a refused tool row (D49aq): which guard stopped the call. Lets a
   * later request say a refusal was a guard decision, not a tool failure.
   */
  readonly reason?: string | undefined;
  /**
   * D49cq: who sent a message from another session, as the row shows it
   * ("From <name>"), and which host it came from. Read when a later run replays
   * the row, so the model is told again that this was not the user.
   */
  readonly who?: string | undefined;
  readonly from?: string | undefined;
  /**
   * D49cq (amended): this inbound row was the answer to a message this session
   * sent. A later run replays it with the reply header, so the model is told
   * again that the exchange is over and it must not answer back.
   */
  readonly reply?: boolean | undefined;
  /**
   * Attachments (2026-11-30): image bytes to replay with this message row on a
   * LATER run. REQUEST-TIME ONLY — the host loads the bytes and attaches them to
   * the row it hands `planRequest`; the stored conversation keeps paths, names,
   * sizes and digests, and neither the transcript nor a run record ever carries
   * base64 (D49n).
   *
   * It lives here rather than on `RequestTurn` alone because the request is
   * DERIVED from rows (D49aa): a row is the only place a turn can say it had an
   * attachment. Absent or empty means the turn has no images, and every reader
   * that predates this field behaves exactly as it did.
   */
  readonly images?:
    | { mime: ImageMime; data: string; width?: number; height?: number }[]
    | undefined;
  /**
   * 2026-11-30: PDFs to replay with this message row on a LATER run. The same
   * request-time-only rule as `images`: the host loads the bytes and attaches
   * them to the row it hands `planRequest`; the stored conversation keeps
   * paths, names, sizes and digests, and no base64 reaches the record.
   */
  readonly documents?: DocumentAttachment[] | undefined;
}

/** A message the model should see, in wire form. */
export interface RequestTurn {
  role: 'user' | 'assistant';
  text: string;
  /**
   * Index of the first log row this turn was built from, set by `planRequest`.
   * Never sent to the provider: the loop uses it only to report where a
   * persisted compaction boundary belongs in the host's log. Absent on a
   * caller-built turn (plain history, synthetic notice).
   */
  sourceRow?: number;
  /**
   * Attachments (2026-11-30): image bytes the host loaded for this turn. The
   * engine carries what it is given and never decides which images exist. When
   * absent the loop builds exactly today's text-only message.
   */
  images?: { mime: ImageMime; data: string; width?: number; height?: number }[];
  /**
   * 2026-11-30: PDFs the host loaded for this turn. Carried, never chosen —
   * the engine does not know about files, rules or replay counts.
   */
  documents?: DocumentAttachment[];
}

/**
 * True for a row the model conversed in — not a tool record or a card.
 *
 * D49cq: `in` is a message another session sent. It is a message row because
 * the run it started is part of this conversation: a later run must remember
 * the exchange, and a fold must be able to summarise it. It is NOT replayed as
 * the user's own words — `requestFromLog` gives it a provenance header.
 */
export function isMessageRow(row: LogRow): boolean {
  return row.k === 'msg' && (row.cls === 'you' || row.cls === 'bot' || row.cls === 'in');
}

/** True for a row recording a tool call. */
export function isToolRow(row: LogRow): boolean {
  return row.k === 'tool';
}

/** D49ag: the longest a single tool digest may be. */
export const DIGEST_MAX = 220;

/** The most one receipt excerpt may add to its line, separator included. */
export const EXCERPT_MAX = 1000;

/** The separator `toolLine` puts between the receipt and its excerpt. */
export const EXCERPT_SEPARATOR = ' — ';

const EXCERPT_STORED_MAX = EXCERPT_MAX - EXCERPT_SEPARATOR.length;

/**
 * Cuts a string without splitting a UTF-16 surrogate pair. The code unit count
 * may be one smaller than asked for when the cut lands inside an astral
 * character, which is the safe side for every length budget.
 */
function safeHead(s: string, n: number): string {
  if (n <= 0) return '';
  if (n >= s.length) return s;
  let end = n;
  const code = s.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return s.slice(0, end);
}

function safeTail(s: string, n: number): string {
  if (n <= 0) return '';
  if (n >= s.length) return s;
  let start = s.length - n;
  const code = s.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  return s.slice(start);
}

/**
 * Keeps at most `max` characters from a single-line value, preserving both its
 * start and its end when it is cut. The ellipsis is part of the budget.
 */
function clipEnds(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 1) return safeHead(s, Math.max(0, max));
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return safeHead(s, head) + '…' + (tail > 0 ? safeTail(s, tail) : '');
}

/**
 * Joins a list of short items into at most `max` characters. When the whole
 * list does not fit, the middle items go first and an explicit count of the
 * omitted items stays — a long path list is never cut mid-path. The kept sets
 * grow monotonically with `n`, so the largest fitting `n` is found by binary
 * search instead of rebuilding the list for every shrink step.
 */
function packList(items: readonly string[], max: number): string {
  if (items.length === 0) return '';
  const build = (n: number): string => {
    const omitted = items.length - n;
    const headCount = Math.ceil(n / 2);
    const tailCount = n - headCount;
    const body = [
      ...items.slice(0, headCount),
      ...(tailCount > 0 ? items.slice(items.length - tailCount) : []),
    ].join(' ');
    return omitted > 0 ? `${body} … +${omitted} more` : body;
  };
  let lo = 1;
  let hi = items.length;
  let best = '';
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const out = build(mid);
    if (out.length <= max) {
      best = out;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best.length > 0 ? best : clipEnds(build(1), max);
}

/**
 * A bounded, single-line digest of unknown MCP arguments. An MCP server's
 * argument schema is not known here, so no value is stored: keys are named,
 * strings by length, and containers by size or shape. A short `token=abc` or
 * `query=hello` would otherwise be persisted and re-sent as part of the log.
 */
function mcpArgsDigest(args: Record<string, unknown>): string {
  const pieces: string[] = [];
  for (const key of Object.keys(args)) {
    const v = args[key];
    if (v === undefined) continue;
    if (typeof v === 'string') {
      pieces.push(`${key}(${v.length} chars)`);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      pieces.push(`${key}(${typeof v})`);
    } else if (Array.isArray(v)) {
      pieces.push(`${key}[${v.length}]`);
    } else if (v !== null && typeof v === 'object') {
      pieces.push(`${key}{…}`);
    }
  }
  return packList(pieces, DIGEST_MAX);
}

/**
 * Credential-shaped pieces are removed from a persisted shell command or URL
 * before it enters a digest. The digest is stored in the chat log and re-sent
 * on later runs, so a header or query token must not survive even inside the
 * prefix that is kept.
 */
function redactDigestValues(raw: string): string {
  return raw
    .replace(
      /\b((?:proxy-)?authorization|x-api-key|api-key|x-auth-token|cookie)\s*:\s*[^\r\n'"]+/gi,
      '$1: [redacted]',
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
    .replace(
      /([?&;]|^|\s)((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|client[_-]?secret|private[_-]?key|secret|token|password|passwd|pwd|auth|signature|sig|session[_-]?id|sessionid|credential)=)([^&\s'"#]+)/gi,
      '$1$2[redacted]',
    );
}

/**
 * D49ag: one line saying what a tool call was FOR.
 *
 * The salient argument per tool, taken by name rather than by dumping `args` —
 * because `args` for `write_file` is the whole file body and for `apply_diff` is
 * the whole diff. A digest that carried those would be a second copy of the work
 * in the log, persisted to workspace state and re-sent on every run, which is the
 * opposite of the point.
 *
 * Always returns a non-empty digest: when no salient part is known it falls
 * back to the tool name, so no receipt is dropped from a request or a fold.
 */
export function digestToolCall(
  tool: string,
  args: Record<string, unknown>,
): string {
  const one = (v: unknown, max: number): string => {
    if (typeof v !== 'string') return '';
    const s = v.replace(/\s+/g, ' ').trim();
    return s.length > max ? safeHead(s, max - 1) + '…' : s;
  };
  const parts: string[] = [];
  // The path-bearing tools share one source of truth (D49k) — a tool that gains
  // a path argument in `pathArgsOf` gets it in the digest with no change here.
  // An atomic patch names every file it touches, packed so no path is cut.
  if (tool === 'apply_patch') {
    const paths = pathArgsOf(tool, args)
      .map((p) => one(p, 90))
      .filter((p) => p.length > 0);
    if (paths.length > 0) parts.push(packList(paths, DIGEST_MAX));
  } else {
    for (const p of pathArgsOf(tool, args)) {
      const s = one(p, 90);
      if (s.length > 0) parts.push(s);
    }
  }
  if (tool.startsWith('mcp_')) {
    const mcp = mcpArgsDigest(args);
    if (mcp.length > 0) parts.push(mcp);
  }
  switch (tool) {
    case 'read_file': {
      // The window matters when re-reading the same passage, but its defaults
      // add nothing to a plain read.
      const off = args['offset'];
      const lim = args['limit'];
      if (typeof off === 'number' && Number.isFinite(off) && off > 1) {
        parts.push(`offset ${Math.trunc(off)}`);
      }
      if (typeof lim === 'number' && Number.isFinite(lim)) {
        parts.push(`limit ${Math.trunc(lim)}`);
      }
      break;
    }
    case 'grep': {
      const pat = one(args['pattern'], 70);
      if (pat.length > 0) {
        parts.push('for ' + pat + (args['regex'] === true ? ' (regex)' : ''));
      }
      const glob = one(args['glob'], 50);
      if (glob.length > 0) parts.push('in ' + glob);
      const mode = one(args['mode'], 24);
      if (mode.length > 0 && mode !== 'content') parts.push('mode ' + mode);
      break;
    }
    case 'glob': {
      const pat = one(args['pattern'], 90);
      if (pat.length > 0) parts.push(pat);
      break;
    }
    case 'shell': {
      const bg = args['run_in_background'] === true;
      // A background shell is still running when the row is written, which is
      // what the later `bash_output` / `kill_shell` rows refer to. Without this a
      // memory reads as a command that finished and two calls on a bare number.
      const suffix = bg ? ' (background)' : '';
      const rawCmd = args['command'];
      const cmd = one(
        typeof rawCmd === 'string' ? redactDigestValues(rawCmd) : rawCmd,
        DIGEST_MAX - suffix.length,
      );
      if (cmd.length > 0) parts.push(cmd + suffix);
      break;
    }
    case 'web_fetch': {
      const rawUrl = args['url'];
      const url = one(
        typeof rawUrl === 'string' ? redactDigestValues(rawUrl) : rawUrl,
        140,
      );
      if (url.length > 0) parts.push(url);
      break;
    }
    case 'git': {
      const verb = one(args['verb'], 20);
      if (verb.length > 0) parts.push(verb);
      break;
    }
    case 'ask_user': {
      const q = args['questions'];
      const n = Array.isArray(q) ? q.length : 0;
      parts.push(n === 1 ? '1 question' : n + ' questions');
      break;
    }
    case 'request_mode': {
      // D49cb: the TARGET only. The reason is model prose written for a card,
      // and the digest is persisted and replayed into folds — a reason could
      // quote anything the model had in front of it, so it stays out of the
      // record exactly as tool arguments do.
      const mode = one(args['mode'], 20);
      if (mode.length > 0) parts.push(mode);
      break;
    }
    case 'todo_write': {
      // D49ah: the plan's SHAPE, not its text. A fold or a later run should know
      // a plan exists, how far it got, and what was in hand — but ten item lines
      // in every digest would spend the log's room on a list the panel already
      // shows, and DIGEST_MAX would cut it mid-list, which is worse than a
      // summary. The items themselves stay in the tool result.
      const parsed = parseTodos(args['todos']);
      if ('todos' in parsed) parts.push(todoSummary(parsed.todos));
      break;
    }
    case 'bash_output':
    case 'kill_shell': {
      const id = one(args['id'], 24);
      if (id.length > 0) parts.push(id);
      break;
    }
    case 'send_to_session': {
      // D49cq: the TARGET and the SIZE, not the text. The digest is persisted
      // and replayed into folds, and the text is model prose written for
      // another session — it stays out of the record exactly as `request_mode`'s
      // reason does (D49cb). The receiving session holds the text itself, and
      // the sender's own conversation shows it.
      const to = one(args['to'], 60);
      if (to.length > 0) parts.push('to ' + to);
      const text = args['text'];
      if (typeof text === 'string' && text.length > 0) {
        parts.push(`(${text.length} chars)`);
      }
      break;
    }
    case 'skill': {
      // The skill name is what re-loads it; its arguments stay out of the log
      // like a relay message's text, with only their size kept.
      const name = one(args['name'], 60);
      if (name.length > 0) parts.push(name);
      const a = args['args'];
      if (typeof a === 'string' && a.length > 0) {
        parts.push(`(${a.length} chars args)`);
      }
      break;
    }
    case 'list_sessions': {
      parts.push('running sessions');
      break;
    }
    case 'list_dir': {
      if (parts.length === 0) parts.push('.');
      break;
    }
    default:
      break;
  }
  const out = parts.join(' ').trim();
  if (out.length === 0) return tool;
  return out.length > DIGEST_MAX ? clipEnds(out, DIGEST_MAX) : out;
}

/**
 * Cuts a tool result down to the bounded excerpt a later turn carries beside
 * its receipt. The input must already be post-scrub: this function only
 * formats and caps. `max` is the stored excerpt budget; the rendered line adds
 * `EXCERPT_SEPARATOR`, so the default keeps the whole addition at `EXCERPT_MAX`.
 */
export function excerptToolResult(
  output: string,
  max: number = EXCERPT_STORED_MAX,
): string {
  const text = output.replace(/\r\n?/g, '\n').trim();
  if (text.length === 0 || max <= 0) return '';
  if (text.length <= max) return text;
  if (max <= 8) return clipEnds(text.replace(/\s+/g, ' '), max);
  let marker = '\n… …\n';
  let headText = '';
  let tailText = '';
  let keep = 0;
  for (let i = 0; i < 10; i += 1) {
    keep = max - marker.length;
    if (keep <= 0) break;
    const head = Math.ceil(keep * 0.6);
    const tail = keep - head;
    headText = safeHead(text, head);
    tailText = tail > 0 ? safeTail(text, tail) : '';
    const omitted = text.length - headText.length - tailText.length;
    const next = `\n… [${omitted} chars omitted] …\n`;
    if (next === marker) break;
    marker = next;
  }
  if (keep <= 0) return clipEnds(text.replace(/\s+/g, ' '), max);
  return headText + marker + tailText;
}

/**
 * D49ag: the line a fold or a request shows for one tool row.
 *
 * A refusal and a failure are different facts and are said differently: "not
 * permitted in this mode" is not something to retry, and "the user declined" is
 * not something to retry either, while a failure often is.
 *
 * 2026-12-19: a tool row may carry a bounded `excerpt`; it is appended here so
 * the request and the fold see the same receipt line, never the raw result.
 */
export function toolLine(row: LogRow): string {
  const name = row.tool ?? 'tool';
  const what = row.digest ?? '';
  const note =
    row.phase === 'denied'
      ? ' (not permitted in this mode)'
      : row.phase === 'declined'
        ? ' (the user declined)'
        : row.phase === 'refused'
          ? row.reason === 'secret'
            ? ' (refused: protected path)'
            : row.reason === 'containment'
              ? ' (refused: outside the workspace)'
              : row.reason === 'relay'
                ? ' (refused: not allowed to send)'
                : row.reason === 'disallowed-tool'
                  ? ' (not permitted by the loaded skill)'
                  : ' (refused)'
          : row.ok === false
            ? ' (failed)'
            : '';
  const base = (what.length > 0 ? `${name} ${what}` : name) + note;
  const excerpt = row.excerpt?.trim() ?? '';
  return excerpt.length > 0 ? `${base}${EXCERPT_SEPARATOR}${excerpt}` : base;
}

/** Index of the last summary row, or -1. The model's memory starts after it. */
export function lastSummaryIndex(rows: readonly LogRow[]): number {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i]!.k === 'compact') return i;
  }
  return -1;
}

/** D49hd: the newest fold summary as plain text, or null when there is none. */
export function lastSummaryText(rows: readonly LogRow[]): string | null {
  const i = lastSummaryIndex(rows);
  const text = i >= 0 ? (rows[i]?.text ?? '').trim() : '';
  return text.length > 0 ? text : null;
}

/** D49hd: the most an unfurled-conversation recap may carry, in characters. */
export const RECAP_EXCERPT_MAX_CHARS = 3000;
/** D49hd: the most one message may contribute to that recap, in characters. */
export const RECAP_MESSAGE_MAX_CHARS = 600;

/**
 * D49hd: what a philosopher receives as the earlier conversation.
 *
 * A fold summary when one exists. Otherwise a bounded excerpt of the message
 * rows — the first request, then as many of the newest messages as fit — so a
 * follow-up before the first fold does not start the philosopher on the newest
 * message alone.
 */
export function conversationRecap(
  rows: readonly LogRow[],
  maxChars: number = RECAP_EXCERPT_MAX_CHARS,
): string | null {
  const summary = lastSummaryText(rows);
  if (summary !== null) {
    return summary;
  }
  const lines: string[] = [];
  for (const row of rows) {
    if (!isMessageRow(row)) continue;
    const text = (row.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length === 0) continue;
    const shown =
      text.length > RECAP_MESSAGE_MAX_CHARS
        ? `${safeHead(text, RECAP_MESSAGE_MAX_CHARS - 1)}…`
        : text;
    lines.push(`${row.cls === 'bot' ? 'Plato' : 'User'}: ${shown}`);
  }
  if (lines.length === 0) {
    return null;
  }
  const full = lines.join('\n');
  if (full.length <= maxChars) {
    return full;
  }
  const first = lines[0]!;
  const tail: string[] = [];
  let used = first.length;
  for (let i = lines.length - 1; i >= 1; i -= 1) {
    const line = lines[i]!;
    if (used + 1 + line.length + 60 > maxChars) break;
    tail.unshift(line);
    used += 1 + line.length;
  }
  const omitted = lines.length - 1 - tail.length;
  if (omitted === 0) {
    return [first, ...tail].join('\n');
  }
  const marker = `… (${omitted} older message${omitted === 1 ? '' : 's'} omitted)`;
  return [first, marker, ...tail].join('\n');
}

/** D49ag: the heading a run of tool digests is carried under. */
export const ACTIVITY_LABEL = '[tool activity — what Plato ran]';

/**
 * D44d amended (2026-11-12): the share of the model's window a fold keeps WORD
 * FOR WORD.
 *
 * This replaces `KEEP_AFTER_FOLD = 12` message ROWS, which was a cadence rather
 * than a size. A quarter of the window is chosen deliberately:
 *
 *   - it is enough recent conversation to continue a long one naturally — on a
 *     200,000-token window it is ~50,000 tokens of verbatim context;
 *   - it is below every threshold the slider allows (its floor is 0.5), so a
 *     fold always brings the history back under the user's line with room to
 *     grow: at the 0.8 default the kept tail can more than double before the
 *     next fold, which is what stops folding from thrashing;
 *   - it matches the rule already used for the summary's own output budget
 *     (`compactMaxTokensFor`: a quarter of the model's output cap, D37a).
 */
export const FOLD_KEEP_FRACTION = 0.25;

/**
 * The newest exchange is kept whatever the budget says. A floor for coherence,
 * not a cadence: a continuation whose last question was summarised instead of
 * quoted is not a continuation. One exchange can exceed the budget only when it
 * alone is a quarter of the window.
 */
const FOLD_KEEP_FLOOR_MESSAGES = 2;

/** Estimated tokens one row costs in the request (0 for a row it does not send). */
function sentTokens(row: LogRow): number {
  if (isToolRow(row)) {
    return (row.digest ?? '').length > 0 ? estimateTokens('- ' + toolLine(row)) : 0;
  }
  if (!isMessageRow(row)) return 0;
  // Attachments: an image rides its turn and costs what the context ring says
  // it costs, so a crowded plan drops an attached turn no differently from a
  // long one. Dimensions are used when the row has them (2026-12-01); a row
  // stored before that keeps the old flat fallback. A PDF costs its own
  // documented guess (2026-11-30).
  const images = row.images ?? [];
  const documents = (row.documents ?? []).length;
  return (
    estimateTokens(row.cls === 'in' ? inboundTurn(row) : (row.text ?? '')) +
    images.reduce(
      (n, i) =>
        n + (i.width !== undefined && i.height !== undefined ? imageTokens(i.width, i.height) : IMAGE_TOKENS),
      0,
    ) +
    documents * DOCUMENT_TOKENS
  );
}

/** Indexes of the rows after `start` that a request actually carries. */
function sentIndexes(rows: readonly LogRow[], start: number): number[] {
  const out: number[] = [];
  for (let i = start; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (isMessageRow(row) || (isToolRow(row) && (row.digest ?? '').length > 0)) {
      out.push(i);
    }
  }
  return out;
}

/**
 * Tokens in `sent[from..to)`, measured the way `planRequest` renders them: the
 * tool activity label is emitted once per contiguous group of tool rows.
 */
function spanTokens(
  rows: readonly LogRow[],
  sent: readonly number[],
  from: number,
  to: number,
): number {
  let n = 0;
  let inTools = false;
  for (let p = from; p < to; p += 1) {
    const row = rows[sent[p]!]!;
    const t = sentTokens(row);
    if (t > 0) n += t;
    if (isToolRow(row)) {
      // planRequest emits one activity turn per contiguous group of tool rows.
      if (!inTools) {
        n += estimateTokens(ACTIVITY_LABEL);
        inTools = true;
      }
    } else {
      inTools = false;
    }
  }
  return n;
}

/**
 * The first sent row a token budget keeps, and how many message rows fall
 * before it. Walks backwards from the newest exchange; a tool row always
 * belongs to the message before it, so a cut cannot strand one.
 */
function keepFrom(
  rows: readonly LogRow[],
  sent: readonly number[],
  budget: number,
): { from: number; omitted: number } {
  if (sent.length === 0) return { from: rows.length, omitted: 0 };
  const msgPos: number[] = [];
  for (let p = 0; p < sent.length; p += 1) {
    if (isMessageRow(rows[sent[p]!]!)) msgPos.push(p);
  }
  if (msgPos.length === 0) return { from: sent[0]!, omitted: 0 };
  const floorP = Math.max(0, msgPos.length - FOLD_KEEP_FLOOR_MESSAGES);
  let fromP = msgPos[floorP]!;
  let used = spanTokens(rows, sent, fromP, sent.length);
  for (let k = floorP - 1; k >= 0; k -= 1) {
    const cost = spanTokens(rows, sent, msgPos[k]!, msgPos[k + 1]!);
    if (used + cost > budget) break;
    used += cost;
    fromP = msgPos[k]!;
  }
  // When the first sent message is kept, contiguous tool receipts before it
  // are still part of the tail after the summary boundary (for example a
  // persisted in-run summary before a kept receipt). Leaving them behind would
  // drop retained receipts from the request.
  if (fromP === msgPos[0]) {
    while (fromP > 0 && isToolRow(rows[sent[fromP - 1]!]!)) {
      fromP -= 1;
    }
  }
  let omitted = 0;
  for (const p of msgPos) {
    if (p < fromP) omitted += 1;
  }
  return { from: sent[fromP]!, omitted };
}

/** What a request would carry: its turns, and message rows the cap left out. */
export interface RequestPlan {
  turns: RequestTurn[];
  /**
   * Message rows beyond the token cap that are NOT in this request. The log is
   * untouched — this is what the model is not sent, never what the user loses.
   */
  omitted: number;
}

/**
 * What the model is sent: the running summary (if a fold has happened) followed
 * by the raw recent tail, capped by a TOKEN budget so a skipped fold cannot send
 * an unbounded conversation.
 *
 * D44d amended (2026-11-12): the cap used to be `MAX_TAIL_PAIRS = 60` message
 * rows and it dropped the older ones in silence. A cap is a safety net, not a
 * rule, so it is measured now — and when it bites, the request says so rather
 * than the model believing the conversation began at the cut. In normal
 * operation the fold keeps the tail far below it; only a fold that keeps failing
 * reaches this.
 *
 * D49ag: the tail carries its TOOL DIGESTS, grouped where they occurred. A tool
 * row with no digest is skipped entirely, so a log written before that change
 * produces byte-identical requests.
 */
export function planRequest(
  rows: readonly LogRow[],
  maxTailTokens: number = Number.POSITIVE_INFINITY,
): RequestPlan {
  const c = lastSummaryIndex(rows);
  const out: RequestTurn[] = [];
  if (c >= 0) {
    out.push({
      role: 'user',
      text: '[Summary of the earlier conversation]\n' + (rows[c]!.text ?? ''),
      sourceRow: c,
    });
  }
  const sent = sentIndexes(rows, c + 1);
  let from = sent.length > 0 ? sent[0]! : rows.length;
  let omitted = 0;
  if (Number.isFinite(maxTailTokens)) {
    const keep = keepFrom(rows, sent, maxTailTokens);
    from = keep.from;
    omitted = keep.omitted;
  }
  if (omitted > 0) {
    out.push({
      role: 'user',
      text:
        "[Earlier messages omitted to fit this model's context]\n" +
        (omitted === 1
          ? '1 older message is'
          : omitted + ' older messages are') +
        ' not in this request.',
    });
  }
  let pending: string[] = [];
  let pendingFrom: number | undefined;
  const flush = (): void => {
    if (pending.length === 0) return;
    out.push({
      role: 'user',
      text: ACTIVITY_LABEL + '\n' + pending.join('\n'),
      ...(pendingFrom === undefined ? {} : { sourceRow: pendingFrom }),
    });
    pending = [];
    pendingFrom = undefined;
  };
  for (let i = from; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (isToolRow(row)) {
      if ((row.digest ?? '').length > 0) {
        if (pendingFrom === undefined) pendingFrom = i;
        pending.push('- ' + toolLine(row));
      }
      continue;
    }
    if (!isMessageRow(row)) continue;
    flush();
    const inbound = row.cls === 'in';
    const images = row.images ?? [];
    const documents = row.documents ?? [];
    out.push({
      role: row.cls === 'you' || inbound ? 'user' : 'assistant',
      text: inbound ? inboundTurn(row) : (row.text ?? ''),
      sourceRow: i,
      // Attachments (2026-11-30): a row that carried images or PDFs hands them
      // on; a row without either produces the SAME turn object it always did —
      // the properties are not spelled out as `undefined`, so nothing downstream
      // sees a new key where there is no attachment.
      ...(images.length > 0 ? { images } : {}),
      ...(documents.length > 0 ? { documents } : {}),
    });
  }
  flush();
  return { turns: out, omitted };
}

/** The turns alone — the shape most callers want; see `planRequest` for the cap. */
export function requestFromLog(
  rows: readonly LogRow[],
  maxTailTokens: number = Number.POSITIVE_INFINITY,
): RequestTurn[] {
  return planRequest(rows, maxTailTokens).turns;
}

/**
 * The estimated size of the history a model would be sent: the summary plus the
 * tail, by the same chars/4 estimator the run's context ring uses. Pass the
 * same `maxTailTokens` cap the request uses when measuring a request that is
 * capped, so the estimate matches what is actually sent.
 */
export function historyTokens(
  rows: readonly LogRow[],
  maxTailTokens: number = Number.POSITIVE_INFINITY,
): number {
  let n = 0;
  for (const turn of requestFromLog(rows, maxTailTokens)) {
    n +=
      estimateTokens(turn.text) +
      (turn.images ?? []).reduce(
        (sum, i) =>
          sum +
          (i.width !== undefined && i.height !== undefined ? imageTokens(i.width, i.height) : IMAGE_TOKENS),
        0,
      ) +
      (turn.documents?.length ?? 0) * DOCUMENT_TOKENS;
  }
  return n;
}

/**
 * Retained conversation memory for the ring and the between-turn fold
 * threshold: fixed prompt overhead (base system prompt + offered tool
 * definitions) plus the history the next run would send. Live in-run tool
 * results are deliberately excluded — they are a working figure, not carried
 * memory.
 */
export function retainedTokens(
  rows: readonly LogRow[],
  overheadTokens: number = 0,
  maxTailTokens: number = Number.POSITIVE_INFINITY,
): number {
  return overheadTokens + historyTokens(rows, maxTailTokens);
}

/**
 * D49cq: how a message from another session is replayed on a LATER run. The
 * row keeps the message as it arrived; the provenance is added here, so the
 * model reads it as somebody else's words every time — not only in the run
 * that first received it. The opening marker is the same one the sending host
 * uses for the live task, so both paths read alike to the model.
 */
function inboundTurn(row: LogRow): string {
  const name = (row.who ?? '').replace(/^(?:From|Reply from)\s+/i, '').trim();
  const host = (row.from ?? '').trim();
  const who = name.length > 0 ? `name "${name}"` : 'an unnamed session';
  const provenance = `${who}${host.length > 0 ? `, host ${host}` : ''}`;
  if (row.reply === true) {
    return (
      `${REPLY_MARKER} ${provenance}. This is not from the user: it is the answer to the ` +
      `message this session sent. The exchange ends here — do not reply again.]\n${row.text ?? ''}`
    );
  }
  return (
    `${INBOUND_MARKER} ${provenance}. ` +
    `This is not from the user.]\n${row.text ?? ''}`
  );
}

/** A fold to perform: summarise `covered`, then write the summary at `insertAt`. */
export interface FoldPlan<T extends LogRow> {
  /** Absolute index the summary row is written at. Nothing before it moves. */
  insertAt: number;
  /**
   * Every row the summary must account for, oldest first — the message rows AND
   * the tool rows (D49ag).
   *
   * It used to be message rows only, and that is why a fold could summarise a
   * run and none of its work: on the founder's 78-turn run the tool rows were
   * 80.8% of what the model was sent, and the fold could not see one of them.
   * Order is kept because what happened *when* is most of what a summary is for.
   * A caller that wants the pair count filters with `isMessageRow`.
   */
  covered: readonly T[];
  /** The measured size of the history when the plan was made, in tokens. */
  tokens: number;
}

/** What decides whether a fold runs, and how much it keeps. */
export interface FoldBudget {
  /** The model's context window — the run's own `resolveMaxContext` result. */
  maxContext: number;
  /** The user's compaction threshold (0..1) — the SAME one the run uses. */
  threshold: number;
  /**
   * True when the user asked (`/compact`): the request is the trigger, so the
   * size trigger is skipped. How much is kept is STILL the token budget — there
   * must be something older than it to summarise, or there is nothing to do.
   */
  manual?: boolean;
  /**
   * Fixed prompt overhead (base system prompt + tool definitions), measured by
   * the last run's context event. Added to the history before the threshold
   * test so the between-turn fold and the ring agree on retained memory.
   */
  overheadTokens?: number;
}

/**
 * Where a fold writes its summary, or null when the history does not call for
 * one.
 *
 * D44d amended: the trigger is the size of the history the model would be sent
 * — the summary plus the tail — against the model's window and the user's
 * threshold, through `shouldAutoCompact`, the SAME function and numbers the
 * run's in-run compaction uses. There is no message count anywhere: a few very
 * large messages fold long before many short ones do.
 *
 * The cut is the usual token budget (`FOLD_KEEP_FRACTION` of the window), minus
 * the summary already in the log because it is sent with the tail. Fixed prompt
 * overhead caps that budget only when overhead + the 25% room would exceed the
 * fold threshold, so the tail is not shrunk on an ordinary window. `insertAt`
 * is the index of the first row the tail keeps, so the rows from the last
 * summary up to it are the ones being summarised. Returning null rather than an
 * empty plan keeps "nothing to do" distinct from "fold at the start".
 */
export function planFold<T extends LogRow>(
  rows: readonly T[],
  budget: FoldBudget,
): FoldPlan<T> | null {
  const start = lastSummaryIndex(rows) + 1;
  const tokens = retainedTokens(rows, budget.overheadTokens ?? 0);
  if (
    budget.manual !== true &&
    !shouldAutoCompact(tokens, budget.maxContext, budget.threshold)
  ) {
    return null;
  }
  const summaryTokens =
    start > 0 ? estimateTokens(rows[start - 1]!.text ?? '') : 0;
  const overhead = budget.overheadTokens ?? 0;
  const keepRoom = Math.min(
    Math.floor(budget.maxContext * FOLD_KEEP_FRACTION),
    Math.max(0, Math.floor(budget.maxContext * budget.threshold) - overhead),
  );
  const room = Math.max(0, keepRoom - summaryTokens);
  const keep = keepFrom(rows, sentIndexes(rows, start), room);
  if (keep.omitted === 0) return null;
  const covered: T[] = [];
  for (let i = start; i < keep.from; i += 1) {
    const row = rows[i]!;
    if (isMessageRow(row) || isToolRow(row)) covered.push(row);
  }
  return { insertAt: keep.from, covered, tokens };
}

/**
 * D49ag: the prompt a fold sends, from the rows it must account for.
 *
 * In core rather than the shell for the reason D49aa gives for `applyFold`: the
 * shell has no unit tests, and this is the half of the change that decides
 * whether a fold records the work. The shell had its own copy of this loop, so a
 * regression here would have been invisible to every suite in the repo. Order is
 * the log's order, and a tool row renders through `toolLine` — the same line the
 * request carries, so a summary and a memory can never disagree about what ran.
 */
export function buildFoldPrompt(
  prior: string | null,
  covered: readonly LogRow[],
  focus?: string,
): string {
  const blocks: string[] = [
    'Summarise the following conversation so the assistant can continue ' +
      'without it. Be terse and fact-only.',
  ];
  if (prior !== null && prior.length > 0) {
    blocks.push('[existing summary of the earlier conversation]\n' + prior);
  }
  // D49do: `/compact <text>` carries the user's own instruction about what the
  // summary must keep. It sits before the transcript, where an instruction
  // belongs, and is absent when the user gave none.
  const keep = (focus ?? '').trim();
  if (keep.length > 0) {
    blocks.push('[the user asked the summary to keep]\n' + keep);
  }
  for (const row of covered) {
    if (isToolRow(row)) {
      blocks.push('--- TOOL ---\n' + toolLine(row));
      continue;
    }
    if (!isMessageRow(row)) continue;
    const who = row.cls === 'you' ? 'USER' : 'ASSISTANT';
    blocks.push(`--- ${who} ---\n${row.text ?? ''}`);
  }
  return blocks.join('\n\n');
}

/**
 * The fold's ONE write to the transcript: put the summary row at the cut and
 * move nothing else.
 *
 * This is deliberately the whole of it. The fault this replaces was a rewrite —
 * `log.length = 0` followed by the summary and the kept tail — which is a
 * reasonable way to rebuild a REQUEST and a destructive way to treat a
 * transcript. Keeping the write in one tested function is what makes "the log
 * only ever grows" checkable rather than a claim about the shell.
 */
export function applyFold<T extends LogRow>(
  rows: readonly T[],
  plan: FoldPlan<T>,
  summaryRow: T,
): T[] {
  return [
    ...rows.slice(0, plan.insertAt),
    summaryRow,
    ...rows.slice(plan.insertAt),
  ];
}

/** What the display cap removed, by kind of row. */
export interface TrimRemoved {
  /** Tool records — the work. */
  tools: number;
  /** Message rows — the user's own words and the assistant's replies. */
  messages: number;
  /** Cards, notes and the summary row itself. */
  other: number;
  /**
   * The ACTIVE summary (the model's current memory) was removed; an older
   * summary already hidden before it does not count. The caller must say so.
   */
  lostSummary: boolean;
  /**
   * Removed rows that the next model request would have carried (a sent
   * message row, a receipt, or the active summary). Zero when the cap only
   * took rows the model no longer sees; a caller that must not lose model
   * memory should fold before the cap reaches them.
   */
  retained: number;
  /** True when `retained > 0` — retained memory was lost, never silently. */
  lostRetained: boolean;
}

/**
 * D49aa amended (2026-11-12): apply the transcript's display cap, dropping the
 * WORK before the CONVERSATION.
 *
 * Every row counted against one cap, so a client chat with 265 tool records hit
 * it and lost its opening question and answer first — the transcript he then
 * read began with an answer to a question he could no longer see. The order is
 * now: tool rows, oldest first; then other bookkeeping rows; and only when
 * nothing else is left, message rows. A transcript bounded by losing its
 * conversation is not a bounded transcript, it is a different one.
 *
 * 2026-12-19: a receipt is also the model's carried memory now. Rows the next
 * request does NOT send — anything hidden before the latest summary, and
 * display-only rows — leave first. Only when nothing else is left does the cap
 * touch a retained row, and every such removal is counted in `retained` /
 * `lostRetained` so a host can fold first or say what was lost.
 *
 * `trim` rows are never dropped: they ARE the record of this cap, and the
 * caller writes one. The caller keeps the log within `max` itself, including
 * that note.
 */
export function planTrim<T extends LogRow>(
  rows: readonly T[],
  max: number,
): { rows: T[]; removed: TrimRemoved } {
  const kept = [...rows];
  const removed: TrimRemoved = {
    tools: 0,
    messages: 0,
    other: 0,
    lostSummary: false,
    retained: 0,
    lostRetained: false,
  };
  const c = lastSummaryIndex(rows);
  const retainedRows = new Set<T>();
  if (c >= 0) retainedRows.add(rows[c]!);
  for (const i of sentIndexes(rows, c + 1)) retainedRows.add(rows[i]!);
  const beforeSummary = new Set<T>(c > 0 ? rows.slice(0, c) : []);
  let need = kept.length - max;
  const take = (match: (row: T) => boolean): void => {
    for (let i = 0; i < kept.length && need > 0; ) {
      const row = kept[i]!;
      if (!match(row)) {
        i += 1;
        continue;
      }
      if (c >= 0 && row === rows[c]) removed.lostSummary = true;
      if (retainedRows.has(row)) {
        removed.retained += 1;
        removed.lostRetained = true;
      }
      kept.splice(i, 1);
      if (row.k === 'tool') removed.tools += 1;
      else if (isMessageRow(row)) removed.messages += 1;
      else removed.other += 1;
      need -= 1;
    }
  };
  // 1. Rows the summary already hides from the model: no model memory lost.
  if (need > 0) take((r) => r.k !== 'trim' && beforeSummary.has(r));
  // 2. Unretained tool rows after the summary, then other display-only rows.
  if (need > 0) {
    take((r) => r.k !== 'trim' && !retainedRows.has(r) && r.k === 'tool');
  }
  if (need > 0) {
    take(
      (r) =>
        r.k !== 'trim' &&
        !retainedRows.has(r) &&
        r.k !== 'tool' &&
        !isMessageRow(r),
    );
  }
  // 3. Retained rows only now: work first, then bookkeeping/summary, then
  //    conversation — each removal counted in `retained`.
  if (need > 0) take((r) => r.k !== 'trim' && retainedRows.has(r) && r.k === 'tool');
  if (need > 0) {
    take(
      (r) =>
        r.k !== 'trim' &&
        retainedRows.has(r) &&
        r.k !== 'tool' &&
        !isMessageRow(r),
    );
  }
  if (need > 0) take(isMessageRow);
  return { rows: kept, removed };
}
