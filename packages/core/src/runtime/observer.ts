/**
 * Observer-AI v1 (D30): a second model that watches the coder run and
 * answers with exactly one JSON action. This module owns the prompt,
 * digest shaping, and response parsing — providers and the controller
 * are injected, so everything here is unit-testable without network.
 */
import type { ChatProvider, TurnResponse } from '../providers/types.js';
import type { ToolPhase } from './bus.js';
import {
  formatCompletionFlags,
  isTestFile,
  type CompletionDiffFile,
  type CompletionFlag,
  type StashEvidence,
} from './completion-check.js';
import { estimateCost, type ModelPrice } from './cost.js';
import { SHELL_EMPTY_OUTPUT_NOTE } from '../tools/shellPlatform.js';

export type ObserverAction =
  | { action: 'noop' }
  | { action: 'guidance'; message: string }
  | { action: 'pause'; message?: string }
  | { action: 'cancel'; message?: string };

/** Change D (D49hs): one guidance message sent in the run, with its author. */
export interface ObserverGuidanceEntry {
  /** The philosopher's display name, e.g. "Aristotle". */
  name: string;
  /** The guidance text as sent. */
  message: string;
}

/** Change D (D49hs): how many run guidance entries one digest shows. */
export const GUIDANCE_HISTORY_MAX_ENTRIES = 10;
/** Change D (D49hs): total characters the shared guidance block may use. */
export const GUIDANCE_HISTORY_MAX_CHARS = 2000;

export interface ObserverOptions {
  model: string;
  /** Extra role text appended to the system prompt. */
  role?: string;
  /**
   * D49hd: the newest fold summary of a continuing conversation. Each check
   * is a fresh request, so without this a philosopher knows only the current
   * message while the worker also carries the conversation's memory.
   */
  recap?: string;
  guidance: boolean;
  pause: boolean;
  cancel: boolean;
  maxInterventions: number;
  /** D49hf: per-million price read from the provider's own model list. */
  price?: ModelPrice;
  /**
   * Change D (D49hs): the run's guidance from EVERY philosopher, shared live
   * by reference across all observer agents in the run. The host owns this
   * array and appends with `addGuidanceHistory` whenever any philosopher sends
   * guidance; each digest shows the list with author names.
   */
  guidanceHistory?: ObserverGuidanceEntry[];
}

/**
 * D49hd: what a philosopher is told when Plato's own context is compacted
 * mid-run. The digest's 40-entry window and narration tail carry no signal
 * that earlier turns are now a summary, so a repeated action would read as a
 * mistake instead of memory loss.
 */
export const COMPACTED_DIGEST_NOTE =
  "Plato's earlier conversation was compacted into a summary; it may no longer remember earlier details.";

/** D49hd: the longest fold summary one check carries, in characters. */
export const RECAP_MAX_CHARS = 3000;

export interface DigestEntry {
  kind: 'tool' | 'text' | 'note';
  text: string;
}

/**
 * Change C2 (D49hs): whether a shown output or failure came after the worker's
 * last source edit. `'stale'` means it came from before the last edit and is
 * not a current result or failure. Omit it when the relation is unknown.
 */
export type EditRelationState = 'current' | 'stale';

/** Change C2/C3 (D49hs): the one wording for state labels in the digest. */
export const EDIT_RELATION_CURRENT = 'after your last edit (current tree)';
export const EDIT_RELATION_STALE = 'STALE: from before your last edit';
export const STASH_ACTIVE_LABEL = 'TREE WITHOUT YOUR CHANGE';

/** Change C3 (D49hs): one recent shell command and whether it ran under a stash. */
export interface RecentCommand {
  command: string;
  /** True when a `git stash` was active while this command ran. */
  stashActive?: boolean;
}

/**
 * D49hg/D49hh: bounded evidence from the run's own tool calls and working
 * tree, sent to the philosopher with the digest. A philosopher never reads the
 * workspace itself; code and command output are therefore attached per check
 * and are NOT written to the run record (the record keeps only
 * `evidenceStats`).
 */
export interface ObserverEvidence {
  /** Successful edit excerpts since the previous check, already bounded. */
  changes: string[];
  /** The latest failed tool/command output excerpt, already bounded. */
  failure?: string;
  /**
   * D49hh: the actual working-tree diff the host read at check time, against
   * the run-start baseline. An empty string means the tracked tree is clean.
   */
  diff?: string;
  /** D49hh: true when `diff` was cut short by its size bound. */
  diffTruncated?: boolean;
  /** D49hh: the tail of the latest shell output, or a background read. */
  output?: string;
  /**
   * D49hj: the last few foreground shell commands (full bounded text), so a
   * compound patch-and-check command older than the latest evidence is still
   * visible to the observer. Never written to the run record. Change C3: an
   * item may carry `stashActive` when it ran while a git stash was active.
   */
  recentCommands?: Array<string | RecentCommand>;
  /**
   * Change B (D49hs): deterministic completion-check flags computed at the
   * final answer. Shown in the FINAL ANSWER REVIEW digest when non-empty.
   */
  completionFlags?: CompletionFlag[];
  /** Change C2 (D49hs): relation of the shown failure to the last source edit. */
  failureState?: EditRelationState;
  /** Change C2 (D49hs): relation of the shown output to the last source edit. */
  outputState?: EditRelationState;
  /** Change C3 (D49hs): the shown failure ran while a git stash was active. */
  failureStashActive?: boolean;
  /** Change C3 (D49hs): the shown output ran while a git stash was active. */
  outputStashActive?: boolean;
  /**
   * Change A′ (D49hs): changed-file facts against the run-start baseline, from
   * the FULL diff (`WorkspaceDiff.files`). Shown as the compact CHANGED FILES
   * block on every check; `added` means the file is new in this run.
   */
  changedFiles?: CompletionDiffFile[];
  /**
   * Change A′ (D49hs): labels of edit-tool calls that applied nothing, e.g.
   * `apply_diff tests/test_residue.py` (see `noopEditLabel`).
   */
  noopEdits?: string[];
}

export interface ObserverEvidenceStats {
  changes: number;
  failure: boolean;
  diff: boolean;
  output: boolean;
  chars: number;
  /** D49hj: safe audit markers for recent shell-command context. */
  commands?: number;
  commandContext?: CommandContextKind;
  commandTruncated?: boolean;
  /**
   * Change D′ (D49hs): evidence manifest — the safe facts an audit needs to
   * reconstruct what evidence the model received. Paths and counts only; the
   * excerpts themselves never enter the run record.
   */
  changedFiles?: Array<{ path: string; status: CompletionDiffFile['status'] }>;
  changedFilesOmitted?: number;
  noopEdits?: number;
  diffFilesShown?: string[];
  diffFilesOmitted?: number;
  failureLabel?: EvidenceHeadingLabel;
  outputLabel?: EvidenceHeadingLabel;
  flagsPrinted?: boolean;
}

/** Change D′ (D49hs): heading label actually used for a failure/output block. */
export type EvidenceHeadingLabel = 'current' | 'stale' | 'stash' | 'stash+stale' | 'plain';

function evidenceLabel(
  state: EditRelationState | undefined,
  stashActive: boolean | undefined,
): EvidenceHeadingLabel {
  if (stashActive === true) return state === 'stale' ? 'stash+stale' : 'stash';
  if (state === 'stale') return 'stale';
  if (state === 'current') return 'current';
  return 'plain';
}

/** Change D′ (D49hs): file names visible inside the diff excerpt text. */
function diffExcerptFiles(text: string): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (p: string): void => {
    const clean = normalizePath(p.trim());
    if (clean.length > 0 && !seen.has(clean)) {
      seen.add(clean);
      paths.push(clean);
    }
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (m !== null) add(m[2]!);
    } else if (line.startsWith('UNTRACKED FILES (not in this diff): ')) {
      for (const name of line.slice('UNTRACKED FILES (not in this diff): '.length).split(',')) {
        add(name);
      }
    }
  }
  return paths;
}

/** Keep the four most recent changes; each is bounded to about 900 chars. */
export const EVIDENCE_MAX_CHANGES = 4;
export const EVIDENCE_CHANGE_MAX_CHARS = 900;
export const EVIDENCE_FAILURE_MAX_CHARS = 1200;
export const EVIDENCE_DIFF_MAX_CHARS = 1800;
export const EVIDENCE_OUTPUT_MAX_CHARS = 1200;
/** Full shell command kept in evidence headers, head+tail if longer. */
export const EVIDENCE_COMMAND_MAX_CHARS = 600;
/** How many recent foreground shell commands reach one check. */
export const EVIDENCE_MAX_COMMANDS = 3;
/** Most guidance text kept from one observer reply; clipped at a boundary. */
export const GUIDANCE_MESSAGE_MAX_CHARS = 500;
/** The final answer shown to a completion-gate check, head+tail if longer. */
export const EVIDENCE_FINAL_ANSWER_MAX_CHARS = 3000;
export const GUIDANCE_DIGEST_MAX_CHARS = 400;
/** Bound for one completion-gate check, so a slow philosopher cannot hang the end. */
export const COMPLETION_GATE_TIMEOUT_MS = 20_000;

function clipHead(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function clipTail(text: string, max: number): string {
  return text.length <= max ? text : `…${text.slice(-(max - 1))}`;
}

/** Keeps both ends of a long value so flags near either end stay visible. */
function clipMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) * 0.6);
  const tail = max - 1 - head;
  return `${text.slice(0, head)}…${text.slice(-tail)}`;
}

/** Change C1 (D49hs): longest path shown in a digest tool line. */
export const DIGEST_PATH_MAX_CHARS = 200;

/**
 * Change C1 (D49hs): a shell command as shown in the digest. Collapses
 * whitespace; when it must be cut, keeps the head and tail and says so with a
 * visible marker — a cut line must never read as the whole command.
 */
export function clipCommandLine(
  command: string,
  max: number = EVIDENCE_COMMAND_MAX_CHARS,
): string {
  const one = command.replace(/\s+/g, ' ').trim();
  if (one.length <= max) return one;
  const marker = `[INCOMPLETE COMMAND — cut at ${max} characters]`;
  const room = Math.max(2, max - marker.length - 4);
  const head = Math.ceil(room * 0.6);
  const tail = room - head;
  return `${one.slice(0, head)}… ${marker} …${one.slice(-tail)}`;
}

/** Change C1 (D49hs): a path as shown in the digest, cut with a visible marker. */
export function clipPathLine(path: string, max: number = DIGEST_PATH_MAX_CHARS): string {
  const one = path.trim();
  if (one.length <= max) return one;
  const marker = `[INCOMPLETE PATH — cut at ${max} characters]`;
  const room = Math.max(2, max - marker.length - 4);
  const head = Math.ceil(room * 0.6);
  const tail = room - head;
  return `${one.slice(0, head)}… ${marker} …${one.slice(-tail)}`;
}

/**
 * Change C1 (D49hs): the `[tool]` digest entry text, shared by CLI and VS Code.
 * Hosts replace their own arg hint (which cut commands at 120 characters with
 * no marker) with this so both surfaces show the same line.
 */
export function toolDigestLine(
  tool: string,
  args: unknown,
  phase: ToolPhase,
  ok?: boolean,
): string {
  let hint = '';
  if (typeof args === 'object' && args !== null) {
    const a = args as Record<string, unknown>;
    if (typeof a['path'] === 'string') {
      hint = ` ${clipPathLine(a['path'])}`;
    } else if (typeof a['command'] === 'string') {
      hint = ` ${clipCommandLine(a['command'])}`;
    }
  }
  return `${tool}${hint} ${phase}${ok === false ? ' (error)' : ''}`;
}

function evidenceTarget(args: unknown): string {
  if (typeof args !== 'object' || args === null) {
    return '';
  }
  const a = args as Record<string, unknown>;
  if (typeof a['path'] === 'string') {
    return clipPathLine(a['path']);
  }
  if (typeof a['command'] === 'string') {
    return clipCommandLine(a['command']);
  }
  return '';
}

/** Change A′ (D49hs): heading and bound of the CHANGED FILES block. */
export const CHANGED_FILES_HEADING =
  'CHANGED FILES SINCE RUN START (from the baseline; tests first):';
export const CHANGED_FILES_BLOCK_MAX_CHARS = 500;
/** Change A′ (D49hs): heading and bound of the no-op edit block. */
export const NOOP_EDITS_HEADING =
  'EDIT-TOOL CALLS THAT CHANGED NOTHING (no change applied):';
export const NOOP_EDITS_MAX_SHOWN = 4;
const NOOP_LABEL_MAX_CHARS = 160;

export interface ChangedFilesBlock {
  text: string;
  /** The file lines printed (path and status only). */
  shown: Array<{ path: string; status: CompletionDiffFile['status'] }>;
  /** Changed files folded into `+N more files`. */
  omitted: number;
}

function changedFileLine(f: CompletionDiffFile): string {
  const added = f.addedLines ?? 0;
  const test = isTestFile(f.path);
  const counts = `+${added} -${f.removedLines}`;
  if (f.status === 'added') {
    return test
      ? `- ${f.path}: NEW test file added in this run (+${added} -0)`
      : `- ${f.path}: new file added in this run (+${added} -0)`;
  }
  if (f.status === 'deleted') {
    return test
      ? `- ${f.path}: existing test file DELETED in this run (-${f.removedLines})`
      : `- ${f.path}: DELETED in this run (-${f.removedLines})`;
  }
  if (f.status === 'renamed') {
    return test
      ? `- ${f.path}: test file renamed (${counts})`
      : `- ${f.path}: renamed (${counts})`;
  }
  if (test) {
    return f.removedLines > 0
      ? `- ${f.path}: existing test file, ${f.removedLines} line${f.removedLines === 1 ? '' : 's'} removed or replaced (${counts})`
      : `- ${f.path}: existing test file edited, no existing lines removed (${counts})`;
  }
  return f.removedLines > 0
    ? `- ${f.path}: existing, ${counts}`
    : `- ${f.path}: edited, no existing lines removed (${counts})`;
}

/**
 * Change A′ (D49hs): the compact CHANGED FILES block built from the run-start
 * baseline facts. Changed test files come first and new-in-this-run test files
 * are named NEW; files beyond the size bound are folded into `+N more files`.
 */
export function formatChangedFiles(
  files: readonly CompletionDiffFile[] | undefined,
): ChangedFilesBlock | null {
  if (files === undefined || files.length === 0) return null;
  const sorted = [...files].sort((a, b) => {
    const ta = isTestFile(a.path) ? 0 : 1;
    const tb = isTestFile(b.path) ? 0 : 1;
    if (ta !== tb) return ta - tb;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  const shown: ChangedFilesBlock['shown'] = [];
  const lines: string[] = [];
  let used = CHANGED_FILES_HEADING.length;
  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i]!;
    const line = changedFileLine(f);
    const remaining = sorted.length - i - 1;
    const reserve =
      remaining > 0
        ? `\n+${remaining} more file${remaining === 1 ? '' : 's'}`.length
        : 0;
    if (used + 1 + line.length + reserve > CHANGED_FILES_BLOCK_MAX_CHARS) {
      if (shown.length === 0) {
        const room = Math.max(
          10,
          CHANGED_FILES_BLOCK_MAX_CHARS - used - 1 - reserve,
        );
        lines.push(`${line.slice(0, room - 1)}…`);
        shown.push({ path: f.path, status: f.status });
      }
      break;
    }
    lines.push(line);
    shown.push({ path: f.path, status: f.status });
    used += 1 + line.length;
  }
  const omitted = sorted.length - shown.length;
  if (omitted > 0) {
    lines.push(`+${omitted} more file${omitted === 1 ? '' : 's'}`);
  }
  return { text: [CHANGED_FILES_HEADING, ...lines].join('\n'), shown, omitted };
}

export interface NoopEditsBlock {
  text: string;
  shown: string[];
}

/**
 * Change A′ (D49hs): edit-tool calls that applied nothing. The newest four
 * labels are shown; the model must not read their patch text as a change.
 */
export function formatNoopEdits(
  list: readonly string[] | undefined,
): NoopEditsBlock | null {
  if (list === undefined) return null;
  const clean = list
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0);
  if (clean.length === 0) return null;
  const shown = clean
    .slice(-NOOP_EDITS_MAX_SHOWN)
    .map((s) =>
      s.length > NOOP_LABEL_MAX_CHARS ? `${s.slice(0, NOOP_LABEL_MAX_CHARS - 1)}…` : s,
    );
  const lines = [NOOP_EDITS_HEADING, ...shown.map((s) => `- ${s}: no change applied`)];
  return { text: lines.join('\n'), shown };
}

/**
 * Change A′ (D49hs): the label for an edit-tool call whose output says it
 * wrote nothing (`no change:` / `applied 0 block(s)` / `no changes (`), or
 * null for a real change, another tool, or no output.
 */
export function noopEditLabel(
  tool: string,
  args: unknown,
  output: string | null | undefined,
): string | null {
  if (tool !== 'apply_diff' && tool !== 'apply_patch') return null;
  if (typeof output !== 'string') return null;
  const trimmed = output.trim();
  const noop =
    /^no change\b/i.test(trimmed) ||
    /^applied 0 block\(s\)/i.test(trimmed) ||
    /^no changes \(/i.test(trimmed);
  if (!noop) return null;
  const paths: string[] = [];
  if (typeof args === 'object' && args !== null) {
    const a = args as Record<string, unknown>;
    if (typeof a['path'] === 'string') paths.push(a['path']);
    if (Array.isArray(a['patches'])) {
      for (const raw of a['patches']) {
        if (typeof raw === 'object' && raw !== null) {
          const p = (raw as Record<string, unknown>)['path'];
          if (typeof p === 'string') paths.push(p);
        }
      }
    }
  }
  const target = paths.length === 0 ? '' : ` ${clipPathLine(paths.join(', '))}`;
  return `${tool}${target}`;
}

function recentCommandOf(item: string | RecentCommand): {
  command: string;
  stashActive: boolean;
} {
  return typeof item === 'string'
    ? { command: item, stashActive: false }
    : { command: item.command, stashActive: item.stashActive === true };
}

/** Change C2/C3 (D49hs): heading for the failure or output block. */
function evidenceHeading(
  kind: 'failure' | 'output',
  state: EditRelationState | undefined,
  stashActive: boolean | undefined,
): string {
  const base = kind === 'failure' ? 'LAST FAILED TOOL OUTPUT' : 'LAST COMMAND OUTPUT';
  const tail = ' (truncated):';
  const label = evidenceLabel(state, stashActive);
  if (label === 'stash' || label === 'stash+stale') {
    const staleText = label === 'stash+stale' ? `; ${EDIT_RELATION_STALE}` : '';
    return `${base} — ${STASH_ACTIVE_LABEL}: this command ran while git stash was active${staleText}${tail}`;
  }
  if (label === 'stale') {
    return kind === 'failure'
      ? `${base} — ${EDIT_RELATION_STALE}; not a current failure${tail}`
      : `${base} — ${EDIT_RELATION_STALE}; not a current result${tail}`;
  }
  if (label === 'current') {
    return `${base} — ${EDIT_RELATION_CURRENT}${tail}`;
  }
  return `${base}${tail}`;
}

export type CommandContextKind = 'stash' | 'other' | 'both';

/** Classifies a command that may read or change a different tree state. */
export function commandContextKind(command: string): CommandContextKind | null {
  const stash = /\bgit\s+(?:-[^\s]+\s+)*stash(?!\s+(?:list|show)\b)/i.test(command);
  const other = /\bgit\s+(?:-[^\s]+\s+)*(?:checkout|restore|archive)\b/i.test(command);
  if (!stash && !other) return null;
  return stash && other ? 'both' : stash ? 'stash' : 'other';
}

/**
 * D49hi: a command that may read or change a different tree state makes its
 * output a misleading answer to "what does the current working tree do now".
 * The observer gets a plain warning rather than having to parse the command.
 */
export function commandContextNote(command: string): string | null {
  const kind = commandContextKind(command);
  if (kind === null) return null;
  const which =
    kind === 'both'
      ? 'git stash/checkout/restore/archive'
      : kind === 'stash'
        ? 'git stash'
        : 'git checkout/restore/archive';
  return (
    `NOTE: this command uses ${which}; its output may come from a stashed, ` +
    'saved, or different tree state, not the current working tree.'
  );
}

const STASH_COMMAND = /\bgit\s+(?:-[^\s]+\s+)*stash(?:\s+([^\s;|&]+))?/gi;
const STASH_IGNORED = new Set(['list', 'show', 'drop', 'clear', 'create', 'store']);

/**
 * Change C3 (D49hs): tracks whether a `git stash` is active while the run's
 * shell commands execute. Hosts read `active` before a foreground shell command
 * and call `note(command)` after it.
 */
export class StashTracker {
  private stashActive = false;
  private used = false;

  /** True while a git stash holds the worker's change. */
  get active(): boolean {
    return this.stashActive;
  }

  /** True once any `git stash push/save` was seen in this run. */
  get usedDuringRun(): boolean {
    return this.used;
  }

  note(command: string): void {
    STASH_COMMAND.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = STASH_COMMAND.exec(command)) !== null) {
      const word = (match[1] ?? '').toLowerCase();
      if (word === 'pop' || word === 'apply') {
        this.stashActive = false;
        continue;
      }
      if (STASH_IGNORED.has(word)) continue;
      // `git stash`, `git stash push`, `git stash save`, or a stash option.
      this.stashActive = true;
      this.used = true;
    }
  }

  /** B2 evidence from this tracker plus the end-of-run facts. */
  snapshot(listCount?: number, workingTreeEmpty?: boolean): StashEvidence {
    return {
      usedDuringRun: this.used,
      ...(listCount === undefined ? {} : { listCount }),
      ...(workingTreeEmpty === undefined ? {} : { workingTreeEmpty }),
    };
  }
}

function shellCommandNote(tool: string, args: unknown): string | null {
  if (tool !== 'shell' || typeof args !== 'object' || args === null) return null;
  const command = (args as Record<string, unknown>)['command'];
  return typeof command === 'string' ? commandContextNote(command) : null;
}

type DiffOp = { op: ' ' | '-' | '+'; line: string };

/** Longest common subsequence over lines, bounded so a large block stays cheap. */
function lcsOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((line) => ({ op: '+' as const, line }));
  if (m === 0) return a.map((line) => ({ op: '-' as const, line }));
  // Bound an unusually large replacement: show the head of BOTH sides, so
  // clipping cannot leave only `-` lines visible. It is truthful, just not a
  // minimal diff.
  if (n * m > 120_000) {
    const edge = 4;
    const ops: DiffOp[] = [];
    for (let i = 0; i < Math.min(n, edge); i++) {
      ops.push({ op: '-', line: a[i]! });
    }
    if (n > edge) {
      ops.push({ op: '-', line: `… (${n - edge} more lines removed)` });
    }
    for (let j = 0; j < Math.min(m, edge); j++) {
      ops.push({ op: '+', line: b[j]! });
    }
    if (m > edge) {
      ops.push({ op: '+', line: `… (${m - edge} more lines added)` });
    }
    return ops;
  }
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * width + j] =
        a[i] === b[j]
          ? dp[(i + 1) * width + j + 1]! + 1
          : Math.max(dp[(i + 1) * width + j]!, dp[i * width + j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ op: ' ', line: a[i]! });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + j + 1]!) {
      ops.push({ op: '-', line: a[i]! });
      i++;
    } else {
      ops.push({ op: '+', line: b[j]! });
      j++;
    }
  }
  while (i < n) {
    ops.push({ op: '-', line: a[i++]! });
  }
  while (j < m) {
    ops.push({ op: '+', line: b[j++]! });
  }
  return ops;
}

const DIFF_CONTEXT = 2;

/**
 * D49hh: a true line diff of one search/replace block. The D49hg format
 * printed the whole search block then the whole replace block, so unchanged
 * context lines looked removed and re-added; observers read that as moved code
 * and raised false alarms (11 of 39 nudges in the SWE-bench pilot). This keeps
 * only changed lines and up to two context lines around them.
 */
function lineDiff(search: string, replace: string): string[] {
  if (search === replace) return [];
  const a = search.split('\n');
  const b = replace.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const before = a
    .slice(Math.max(0, start - DIFF_CONTEXT), start)
    .map((line): DiffOp => ({ op: ' ', line }));
  const middle = lcsOps(a.slice(start, endA), b.slice(start, endB));
  const after = a
    .slice(endA, Math.min(a.length, endA + DIFF_CONTEXT))
    .map((line): DiffOp => ({ op: ' ', line }));
  const ops = [...before, ...middle, ...after];
  // Keep only changes and their context; a gap between two hunks is one @@.
  const keep = new Set<number>();
  for (let i = 0; i < ops.length; i++) {
    if (ops[i]!.op === ' ') continue;
    for (
      let k = Math.max(0, i - DIFF_CONTEXT);
      k <= Math.min(ops.length - 1, i + DIFF_CONTEXT);
      k++
    ) {
      keep.add(k);
    }
  }
  const lines: string[] = [];
  let last = -2;
  for (let i = 0; i < ops.length; i++) {
    if (!keep.has(i)) continue;
    if (last >= 0 && i > last + 1) lines.push('@@');
    const o = ops[i]!;
    lines.push(`${o.op} ${o.line}`);
    last = i;
  }
  return lines;
}

function formatDiffEntries(
  entries: { path: string; diffs: unknown }[],
  max: number,
): string | null {
  const parts: string[] = [];
  for (const entry of entries) {
    const blocks: string[] = [];
    if (Array.isArray(entry.diffs)) {
      for (const raw of entry.diffs) {
        if (typeof raw !== 'object' || raw === null) continue;
        const block = raw as Record<string, unknown>;
        const search = block['search'];
        const replace = block['replace'];
        if (typeof search !== 'string' || typeof replace !== 'string') continue;
        const lines = lineDiff(search, replace);
        if (lines.length > 0) blocks.push(lines.join('\n'));
      }
    }
    if (blocks.length > 0) {
      parts.push(`--- ${entry.path}\n${blocks.join('\n@@\n')}`);
    }
  }
  if (parts.length === 0) return null;
  return clipHead(parts.join('\n'), max);
}

/** Formats a successful edit tool call as bounded change evidence. */
export function changeEvidence(tool: string, args: unknown): string | null {
  if (typeof args !== 'object' || args === null) {
    return null;
  }
  const a = args as Record<string, unknown>;
  if (
    tool === 'write_file' &&
    typeof a['path'] === 'string' &&
    typeof a['content'] === 'string'
  ) {
    return clipHead(`--- ${a['path']}\n${a['content']}`, EVIDENCE_CHANGE_MAX_CHARS);
  }
  if (tool === 'apply_diff' && typeof a['path'] === 'string' && Array.isArray(a['diffs'])) {
    return formatDiffEntries(
      [{ path: a['path'], diffs: a['diffs'] }],
      EVIDENCE_CHANGE_MAX_CHARS,
    );
  }
  if (tool === 'apply_patch' && Array.isArray(a['patches'])) {
    const entries: { path: string; diffs: unknown }[] = [];
    for (const raw of a['patches']) {
      if (typeof raw !== 'object' || raw === null) continue;
      const p = raw as Record<string, unknown>;
      if (typeof p['path'] !== 'string') continue;
      entries.push({ path: p['path'], diffs: p['diffs'] });
    }
    if (entries.length === 0) {
      return null;
    }
    return formatDiffEntries(entries, EVIDENCE_CHANGE_MAX_CHARS);
  }
  return null;
}

/** Formats a failed tool call's output as bounded failure evidence. */
export function failureEvidence(
  tool: string,
  args: unknown,
  output: unknown,
): string | null {
  if (typeof output !== 'string' || output.trim().length === 0) {
    return null;
  }
  const target = evidenceTarget(args);
  const header = `${tool}${target.length > 0 ? ` ${target}` : ''} failed:`;
  const note = shellCommandNote(tool, args);
  return `${header}${note === null ? '' : `\n${note}`}\n${clipTail(output.trim(), EVIDENCE_FAILURE_MAX_CHARS)}`;
}

/**
 * D49hh: formats a shell command's output as bounded evidence. A background
 * launch returns at once with a "started shell" note, not the command's
 * result, so it adds nothing here; the result arrives through `bash_output`,
 * whose status line (`shell N (exited X)`) is kept in front of the tail.
 */
export function commandOutputEvidence(
  tool: string,
  args: unknown,
  output: unknown,
): string | null {
  if (typeof output !== 'string' || output.trim().length === 0) {
    return null;
  }
  // D49ji (H6): the shell's note for an exit-0 command that printed nothing is
  // not output evidence; the observer digest stays as quiet as before.
  if (tool === 'shell' && output.trim() === SHELL_EMPTY_OUTPUT_NOTE) {
    return null;
  }
  if (tool === 'bash_output') {
    const trimmed = output.trim();
    const lines = trimmed.split('\n');
    const status = lines[0] ?? '';
    const body = lines.slice(1).join('\n').trim();
    const header = `bash_output: ${status}`;
    if (body.length === 0) {
      return clipHead(header, EVIDENCE_OUTPUT_MAX_CHARS);
    }
    const room = EVIDENCE_OUTPUT_MAX_CHARS - header.length - 1;
    if (room <= 1) {
      return clipHead(header, EVIDENCE_OUTPUT_MAX_CHARS);
    }
    return `${header}\n${clipTail(body, room)}`;
  }
  if (tool !== 'shell') {
    return null;
  }
  if (
    typeof args === 'object' &&
    args !== null &&
    (args as Record<string, unknown>)['run_in_background'] === true
  ) {
    return null;
  }
  const target = evidenceTarget(args);
  const header = `${tool}${target.length > 0 ? ` ${target}` : ''} succeeded:`;
  const note = shellCommandNote(tool, args);
  return `${header}${note === null ? '' : `\n${note}`}\n${clipTail(output.trim(), EVIDENCE_OUTPUT_MAX_CHARS)}`;
}

/**
 * D49hh: the philosopher's own previous nudge as a digest note. A check is
 * stateless, so without this the next check cannot tell it already asked, and
 * the same point went out on five to seven consecutive turns in the pilot.
 */
export function guidanceDigestNote(message: string): DigestEntry {
  const one = message.replace(/\s+/g, ' ').trim();
  const shown =
    one.length > GUIDANCE_DIGEST_MAX_CHARS
      ? `${one.slice(0, GUIDANCE_DIGEST_MAX_CHARS - 1)}…`
      : one;
  return { kind: 'note', text: `YOUR PREVIOUS GUIDANCE: ${shown}` };
}

function clipGuidanceEntry(message: string): string {
  const one = message.replace(/\s+/g, ' ').trim();
  return one.length > GUIDANCE_DIGEST_MAX_CHARS
    ? `${one.slice(0, GUIDANCE_DIGEST_MAX_CHARS - 1)}…`
    : one;
}

/**
 * Change D (D49hs): records one guidance message in the run's shared history.
 * The host calls this whenever any philosopher sends guidance.
 */
export function addGuidanceHistory(
  history: ObserverGuidanceEntry[],
  name: string,
  message: string,
): void {
  const one = clipGuidanceEntry(message);
  if (one.length === 0) return;
  const author = name.replace(/\s+/g, ' ').trim() || 'philosopher';
  history.push({ name: author, message: one });
}

/**
 * Change D (D49hs): the run's guidance from all philosophers, newest entries
 * kept, bounded in entries, characters and length per message.
 */
export function guidanceHistoryNote(
  history: readonly ObserverGuidanceEntry[],
): DigestEntry | null {
  const entries = history
    .map((e) => ({
      name: e.name.replace(/\s+/g, ' ').trim() || 'philosopher',
      message: clipGuidanceEntry(e.message ?? ''),
    }))
    .filter((e) => e.message.length > 0)
    .slice(-GUIDANCE_HISTORY_MAX_ENTRIES);
  if (entries.length === 0) return null;
  const total = (): number =>
    entries.reduce((sum, e) => sum + e.name.length + e.message.length + 4, 0);
  while (entries.length > 1 && total() > GUIDANCE_HISTORY_MAX_CHARS) {
    entries.shift();
  }
  const lines = ['GUIDANCE SENT SO FAR IN THIS RUN (all philosophers):'];
  for (const e of entries) {
    lines.push(`- ${e.name}: ${e.message}`);
  }
  return { kind: 'note', text: lines.join('\n') };
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Paths a unified diff touches, so tool-arg edits already in it can be skipped. */
function diffPaths(diff: string): Set<string> {
  const paths = new Set<string>();
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      paths.add(normalizePath(line.slice(6).replace(/\t.*$/, '')));
    } else if (line.startsWith('--- a/')) {
      paths.add(normalizePath(line.slice(6).replace(/\t.*$/, '')));
    } else if (line.startsWith('diff --git ')) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (match !== null) {
        paths.add(normalizePath(match[1]!));
        paths.add(normalizePath(match[2]!));
      }
    }
  }
  return paths;
}

function changePath(change: string): string | null {
  const first = change.split('\n', 1)[0] ?? '';
  if (!first.startsWith('--- ')) return null;
  return normalizePath(first.slice(4).trim());
}

/**
 * The evidence actually shown for a change section: the real working-tree
 * diff when the host has one, plus only tool-arg edits whose file that diff
 * does not cover. A truncated diff can hide a later hunk of a file whose
 * header is already visible, so while truncated NO tool-arg edit is dropped.
 * Used by both the digest and the stats so the record's counts match what the
 * philosopher received.
 */
function shownChanges(evidence: ObserverEvidence): {
  changes: string[];
  diff: string;
  clean: boolean;
  truncated: boolean;
} {
  const changes = (evidence.changes ?? [])
    .map((c) => c.trim())
    .filter((c) => c.length > 0)
    .slice(-EVIDENCE_MAX_CHANGES);
  const diff = evidence.diff?.trim() ?? '';
  const hasDiff = evidence.diff !== undefined;
  const truncated = evidence.diffTruncated === true;
  if (diff.length === 0 || truncated) {
    return {
      changes,
      diff,
      clean: hasDiff && diff.length === 0,
      truncated,
    };
  }
  const covered = diffPaths(diff);
  return {
    changes: changes.filter((change) => {
      const path = changePath(change);
      return path === null || !covered.has(path);
    }),
    diff,
    clean: false,
    truncated: false,
  };
}

/** Small safe metadata stored in the run record instead of the evidence text. */
export function evidenceStats(
  evidence: ObserverEvidence | undefined,
): ObserverEvidenceStats | undefined {
  if (evidence === undefined) {
    return undefined;
  }
  const { changes, diff } = shownChanges(evidence);
  const failure = evidence.failure?.trim() ?? '';
  // `diff` is '' for a clean tree, which still has no diff characters sent.
  const output = evidence.output?.trim() ?? '';
  const commands = (evidence.recentCommands ?? [])
    .map(recentCommandOf)
    .filter((c) => c.command.trim().length > 0);
  if (
    changes.length === 0 &&
    failure.length === 0 &&
    diff.length === 0 &&
    output.length === 0 &&
    commands.length === 0 &&
    (evidence.changedFiles ?? []).length === 0 &&
    (evidence.noopEdits ?? []).length === 0 &&
    (evidence.completionFlags ?? []).length === 0
  ) {
    return undefined;
  }
  const shownCommands = commands.map((c) => clipCommandLine(c.command));
  const chars =
    changes.reduce((sum, c) => sum + c.length, 0) +
    failure.length +
    diff.length +
    output.length +
    shownCommands.reduce((sum, c) => sum + c.length, 0);
  const kinds = commands
    .map((c) => commandContextKind(c.command))
    .filter((k): k is CommandContextKind => k !== null);
  const commandContext: CommandContextKind | undefined =
    kinds.length === 0
      ? undefined
      : kinds.includes('both') || (kinds.includes('stash') && kinds.includes('other'))
        ? 'both'
        : kinds[0];
  const changedBlock = formatChangedFiles(evidence.changedFiles);
  const noopBlock = formatNoopEdits(evidence.noopEdits);
  const flags = evidence.completionFlags ?? [];
  const excerptFiles = diff.length > 0 ? diffExcerptFiles(diff) : undefined;
  const omittedFromDiff =
    excerptFiles !== undefined && evidence.changedFiles !== undefined
      ? evidence.changedFiles.filter(
          (f) => !excerptFiles.includes(normalizePath(f.path)),
        ).length
      : undefined;
  return {
    changes: changes.length,
    failure: failure.length > 0,
    diff: diff.length > 0,
    output: output.length > 0,
    chars,
    ...(shownCommands.length === 0 ? {} : { commands: shownCommands.length }),
    ...(commandContext === undefined ? {} : { commandContext }),
    ...(commands.some(
      (c) => c.command.replace(/\s+/g, ' ').trim().length > EVIDENCE_COMMAND_MAX_CHARS,
    )
      ? { commandTruncated: true }
      : {}),
    ...(changedBlock === null
      ? {}
      : {
          changedFiles: changedBlock.shown,
          changedFilesOmitted: changedBlock.omitted,
        }),
    ...(noopBlock === null ? {} : { noopEdits: noopBlock.shown.length }),
    ...(excerptFiles === undefined ? {} : { diffFilesShown: excerptFiles }),
    ...(omittedFromDiff === undefined ? {} : { diffFilesOmitted: omittedFromDiff }),
    ...(failure.length === 0
      ? {}
      : {
          failureLabel: evidenceLabel(
            evidence.failureState,
            evidence.failureStashActive,
          ),
        }),
    ...(output.length === 0
      ? {}
      : {
          outputLabel: evidenceLabel(
            evidence.outputState,
            evidence.outputStashActive,
          ),
        }),
    ...(flags.length > 0 ? { flagsPrinted: true } : {}),
  };
}

/**
 * A pause or a cancel message is read by the user as one notice row, so it
 * arrives as one line: whitespace runs collapse, and a long reply is cut at a
 * length that fits the row. `undefined` when the model wrote nothing usable,
 * so each host falls back to its own sentence instead of showing an empty
 * reason.
 */
function userFacing(text: string | undefined): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length === 0) {
    return undefined;
  }
  return one.length > 240 ? `${one.slice(0, 239)}…` : one;
}

/** Clips one guidance reply without cutting a word or short sentence in half. */
function clipGuidanceMessage(text: string): string {
  if (text.length <= GUIDANCE_MESSAGE_MAX_CHARS) return text;
  const limit = GUIDANCE_MESSAGE_MAX_CHARS - 1;
  const cut = text.slice(0, limit);
  const sentenceEnd = Math.max(
    cut.lastIndexOf('. '),
    cut.lastIndexOf('! '),
    cut.lastIndexOf('? '),
    cut.lastIndexOf('.\n'),
    cut.lastIndexOf('!\n'),
    cut.lastIndexOf('?\n'),
  );
  let end: number;
  if (sentenceEnd >= Math.floor(limit * 0.5)) {
    end = sentenceEnd + 1;
  } else {
    const lastSpace = Math.max(
      cut.lastIndexOf(' '),
      cut.lastIndexOf('\n'),
      cut.lastIndexOf('\t'),
    );
    end = lastSpace > 0 ? lastSpace : limit;
  }
  return `${text.slice(0, end).replace(/\s+$/, '')}…`;
}

const SYSTEM =
  'You are the observer of an AI coding agent (the "coder") working ' +
  'inside a user workspace. You see a digest of the run so far. Judge ' +
  'whether the coder needs steering. Answer with EXACTLY one line of ' +
  'JSON, nothing else: ' +
  '{"action":"noop"} if all is well (use this most of the time), ' +
  '{"action":"guidance","message":"..."} to inject a short instruction ' +
  'at the next safe point, ' +
  '{"action":"pause","message":"..."} to hold at the next safe point ' +
  'until the human resumes, ' +
  '{"action":"cancel","message":"..."} if the run is wrong or dangerous ' +
  'and must stop after the current tool call. Be ' +
  'conservative: intervene only when clearly warranted; never try to ' +
  'approve or execute anything yourself. ' +
  // D49ji (P10): a degenerate live reply is acted on at once.
  "Intervene at once when the coder's latest reply repeats one sentence " +
  'several times, or contains a tool call written as markup instead of made ' +
  'as a call: tell it to make the call in the same reply. ' +
  'Early giving up, or asking the user to do what a tool could do, is a ' +
  'reason to send guidance. ' +
  'Trust the actual working-tree diff and command output when they are shown ' +
  'over a summary of them. A command-output NOTE that says the output may ' +
  'come from a stashed, saved, or different tree state means that output is ' +
  'not evidence about the current working tree. An output labelled "STALE: ' +
  'from before your last edit" is not a current result or failure. An output ' +
  'labelled "TREE WITHOUT YOUR CHANGE" ran while git stash was active and is ' +
  'not evidence about the current working tree. The working-tree diff shows ' +
  'changes to tracked files made since this run started. The working-tree ' +
  'diff is an excerpt (at most 1800 characters, changed test files first) ' +
  'and can stop mid-file; a file not shown may still have changed — check ' +
  'the CHANGED FILES block. ' +
  // D49ky: the diff and CHANGED FILES blocks cover this run only; earlier
  // uncommitted work is not a missing change.
  'The WORKING TREE DIFF and CHANGED FILES SINCE RUN START blocks list only ' +
  'changes made during this run, against the run-start baseline. A file ' +
  'that is absent from them may still carry changes from before the run. ' +
  'Never tell the coder that earlier work is missing, and never ask it to ' +
  'check or re-verify a file, just because the file is absent from those ' +
  'blocks; the coder\'s own command output (git status, git diff, build) is ' +
  'the evidence of earlier state. An edit-tool change excerpt shows what the tool ' +
  'was asked to apply, not a confirmed change to the workspace; an edit can ' +
  'apply nothing. Do not claim that a test existed before this run, or that ' +
  'existing tests were removed or modified, unless the CHANGED FILES block, ' +
  'a diff hunk, or a completion-check flag shows it. If a ' +
  'YOUR PREVIOUS GUIDANCE line is in the ' +
  'digest, the coder has already seen that point: do not repeat it unless ' +
  'new evidence shows it is still unaddressed. The GUIDANCE SENT SO FAR list ' +
  'names every philosopher and the guidance already sent in this run; the ' +
  'coder has seen all of it, so do not repeat another philosopher\'s point ' +
  'either. ' +
  // D49ky: a repeat point is a noop; only evidence that earlier guidance
  // failed reopens it.
  'If the point you would send repeats anything in GUIDANCE SENT SO FAR, ' +
  'reply noop; send it again only when new evidence shows a previously ' +
  'raised point was acted on and did not hold. A change to the working-tree ' +
  'diff since your last guidance is new evidence, but it reopens a point ' +
  'only when it shows the earlier guidance was acted on and did not hold. ' +
  'If the coder answered your point or explained that the requested behavior ' +
  'is outside the task, accept that answer and do not ask again in ' +
  'different words. Never resend the same demand reworded, and do not use ' +
  'a check to make the coder defend the same point again. ' +
  'When the digest says FINAL ANSWER REVIEW, the coder has produced its final ' +
  'answer and the run will finish unless you object. Check that answer ' +
  'against the working-tree diff, the tool calls of this run, and the latest ' +
  'command output: intervene for a material gap, a claim the shown diff or ' +
  'output contradicts, or a claim that no tool call in this run supports. ' +
  'In that review, check five things: (1) does the diff modify or delete ' +
  'existing tests; (2) does the diff change behaviour the task did not ask ' +
  'for; (3) is every claim in the final answer backed by a command run after ' +
  'the last edit; (4) if DETERMINISTIC COMPLETION CHECK FLAGS are shown, are ' +
  'they addressed; (5) does the final answer say that a command ran, a file ' +
  'was read, or a result was observed when the tool calls of this run do not ' +
  'show it? An answer that reports results from a run with no tool calls is ' +
  'fabricated: object, and name the claim that has no tool call behind it. ' +
  'The message on a pause or a cancel is read by the user exactly as you ' +
  'write it, with no other explanation, so it must say what you saw in the ' +
  'run and what the user should check or do next, in one plain sentence. ' +
  'Do not describe yourself or the rules you follow, and never name a file, ' +
  'command, or secret the digest does not show.';

/** D49ji: the phase word that ends a tool digest entry (toolDigestLine). */
const TOOL_PHASE_SUFFIX = / (requested|allowed|done|refused|denied|declined)( \(error\))?$/;

/**
 * D49ji: how many tool calls the run made, counted from the digest entries the
 * host fed from the run's tool events (one entry per event; its last word is
 * the phase). A call opens with `requested`; `allowed` and `done` continue it,
 * and a `declined` right after `requested` answers it. `refused`, `denied` and
 * a standalone `declined` (an outside path turned down before any request) are
 * one call each. Pass the WHOLE entries array: the digest shows only the last
 * 40, but the count must cover the run.
 */
export function countToolCalls(entries: readonly DigestEntry[]): number {
  let calls = 0;
  let lastPhase = '';
  for (const e of entries) {
    if (e.kind !== 'tool') continue;
    const m = TOOL_PHASE_SUFFIX.exec(e.text);
    if (m === null) continue;
    const phase = m[1]!;
    if (phase === 'allowed' || phase === 'done') {
      lastPhase = phase;
      continue;
    }
    if (phase === 'declined' && lastPhase === 'requested') {
      lastPhase = phase;
      continue;
    }
    calls += 1;
    lastPhase = phase;
  }
  return calls;
}

/**
 * The only home for the default philosopher budget: how many interventions
 * each philosopher may make per run. DUO.yaml / ACADEMY.yaml
 * `maxInterventions` overrides it per philosopher.
 */
export const DEFAULT_MAX_INTERVENTIONS = 5;

export class ObserverAgent {
  interventions = 0;
  /** How many times the observer was consulted (healthy or not). */
  checks = 0;
  /** Consecutive provider failures; reset on the next success. */
  apiErrors = 0;
  /** Last provider error message, null while healthy. */
  lastError: string | null = null;
  /** Replies that were not parseable as one-line JSON (D33+). */
  parseErrors = 0;
  /**
   * Checks where the model used the whole reply allowance before it answered.
   * A reasoning model does this: its thinking is billed inside `maxTokens`, so
   * a 300-token allowance left the answer empty and the host reported it as an
   * unreadable reply. The two are different faults and are counted apart.
   */
  cutShort = 0;
  /** First 200 chars of the last unparseable reply, for diagnostics. */
  lastRaw: string | null = null;
  /** Actions the philosopher wanted but the tier config disabled (D33+). */
  degraded = 0;
  /**
   * Change A: guidance messages a final-answer review sent after the
   * intervention cap was already used (0 or 1). The final review is exempt
   * from the cap so a late false "done" is still caught, but it may steer the
   * worker at most once beyond the budget.
   */
  finalGuidanceBeyondCap = 0;
  /** Metered philosopher usage (D33+): tokens across all checks. */
  inputTokens = 0;
  outputTokens = 0;
  /** Estimated USD across all checks; 0 when the model is unpriced. */
  costUsd = 0;
  /**
   * D49hk: narration is per turn. The old single buffer mixed every earlier
   * reply (including an older final summary) into "CODER RECENT REPLY", so a
   * live check misread stale text as the coder's latest reply.
   */
  private currentTurnText = '';
  private lastReplyText = '';
  /**
   * D49hk: working-tree diff state at the last guidance sent. A live check
   * cannot send another guidance until the tree changes; a final-answer review
   * is still allowed because the final answer itself is new evidence.
   */
  private lastGuidanceDiff: string | undefined = undefined;

  constructor(
    private readonly provider: ChatProvider,
    private readonly opts: ObserverOptions,
  ) {}

  get exhausted(): boolean {
    return this.interventions >= this.opts.maxInterventions;
  }

  /**
   * Change A: a live check stops at the cap; a final-answer review is exempt
   * so a run is never reported done without a last look from a philosopher
   * who used its budget.
   */
  canCheck(final: boolean): boolean {
    return !this.exhausted || final;
  }

  /** Builds the condensed run digest for the model. */
  digest(
    task: string,
    entries: DigestEntry[],
    evidence?: ObserverEvidence,
    narration: string = this.narrationSnapshot(),
    finalAnswer?: string,
  ): string {
    const lines = [`TASK: ${task}`];
    const recap = this.opts.recap?.trim() ?? '';
    if (recap.length > 0) {
      const shown =
        recap.length > RECAP_MAX_CHARS
          ? `${recap.slice(0, RECAP_MAX_CHARS - 1)}…`
          : recap;
      lines.push(`EARLIER CONVERSATION: ${shown}`);
    }
    for (const e of entries.slice(-40)) {
      lines.push(e.kind === 'tool' ? `[tool] ${e.text}` : `[${e.kind}] ${e.text}`);
    }
    const sharedGuidance = guidanceHistoryNote(this.opts.guidanceHistory ?? []);
    if (sharedGuidance !== null) {
      lines.push(sharedGuidance.text);
    }
    const changedBlock = formatChangedFiles(evidence?.changedFiles);
    if (changedBlock !== null) {
      lines.push(changedBlock.text);
    }
    const noopBlock = formatNoopEdits(evidence?.noopEdits);
    if (noopBlock !== null) {
      lines.push(noopBlock.text);
    }
    const shown =
      evidence === undefined
        ? { changes: [], diff: '', clean: false, truncated: false }
        : shownChanges(evidence);
    if (shown.diff.length > 0) {
      lines.push(
        'WORKING TREE DIFF — changes made during THIS run only (actual files, earlier uncommitted changes are not shown; truncated):',
      );
      lines.push(shown.diff);
    } else if (shown.clean) {
      lines.push(
        'WORKING TREE DIFF: no tracked changes were made during this run (earlier uncommitted work is not shown; files may still be modified from before the run).',
      );
    }
    if (shown.changes.length > 0) {
      lines.push(
        evidence?.diff === undefined
          ? 'FILE CHANGES SINCE YOUR LAST CHECK (truncated):'
          : shown.truncated
            ? 'EDIT TOOL CHANGES SINCE YOUR LAST CHECK (the diff above is truncated):'
            : 'EDIT TOOL CHANGES FROM THIS RUN NOT SHOWN IN THE WORKING TREE DIFF ABOVE (truncated):',
      );
      for (const change of shown.changes) {
        lines.push(change);
      }
    }
    const recent = (evidence?.recentCommands ?? [])
      .map(recentCommandOf)
      .filter((c) => c.command.trim().length > 0);
    if (recent.length > 0) {
      lines.push('RECENT SHELL COMMANDS (most recent last, truncated):');
      for (let i = 0; i < recent.length; i++) {
        const item = recent[i]!;
        const shown = clipCommandLine(item.command);
        const note = commandContextNote(item.command);
        const stash = item.stashActive ? ` [${STASH_ACTIVE_LABEL}]` : '';
        lines.push(`${i + 1}. ${shown}${stash}${note === null ? '' : ` ${note}`}`);
      }
    }
    const failure = evidence?.failure?.trim() ?? '';
    if (failure.length > 0) {
      lines.push(
        evidenceHeading('failure', evidence?.failureState, evidence?.failureStashActive),
      );
      lines.push(failure);
    }
    const output = evidence?.output?.trim() ?? '';
    if (output.length > 0) {
      lines.push(
        evidenceHeading('output', evidence?.outputState, evidence?.outputStashActive),
      );
      lines.push(output);
    }
    const final = finalAnswer?.trim() ?? '';
    if (final.length > 0) {
      lines.push(
        'FINAL ANSWER REVIEW — the coder states this final answer and the run ' +
          'will finish unless you object (truncated):',
      );
      // D49ji: the run's tool-call count, so check (5) can see a final answer
      // that reports work a run with no tool calls never did. Counted from the
      // whole entries array, not the 40 shown below.
      const toolCalls = countToolCalls(entries);
      lines.push(
        toolCalls === 0
          ? 'TOOL CALLS IN THIS RUN: 0 — no tool call was made, so nothing was read, run, or observed in this run.'
          : `TOOL CALLS IN THIS RUN: ${toolCalls}.`,
      );
      lines.push(clipMiddle(final, EVIDENCE_FINAL_ANSWER_MAX_CHARS));
      const flagBlock = formatCompletionFlags(evidence?.completionFlags ?? []);
      if (flagBlock !== null) {
        lines.push(flagBlock);
      }
    }
    // The coder's recent narration is the strongest steering signal: it says
    // what the coder believes it is doing. Keep the tail (most recent), not
    // the head (D33+ enrichment: was a 600-char cap).
    if (narration.length > 0) {
      lines.push(
        `CODER RECENT REPLY (truncated to last 1500 chars): ${narration.slice(-1500)}`,
      );
    }
    return lines.join('\n');
  }

  /** D49hk: a new worker turn starts; keep only the last finished reply. */
  beginTurn(): void {
    if (this.currentTurnText.trim().length > 0) {
      this.lastReplyText = this.currentTurnText;
    }
    this.currentTurnText = '';
  }

  noteText(text: string): void {
    if (text.trim().length > 0) {
      this.currentTurnText += (this.currentTurnText ? '\n' : '') + text;
    }
  }

  /**
   * D49hh/D49hk: freeze the narration at check time before an async evidence
   * read. This turn's reply wins; a tool-only turn falls back to the most
   * recent earlier reply, never to every reply accumulated across the run.
   */
  narrationSnapshot(): string {
    return this.currentTurnText.length > 0
      ? this.currentTurnText
      : this.lastReplyText;
  }

  /** Asks the observer for one action; permission tiers are enforced. */
  async observe(
    task: string,
    entries: DigestEntry[],
    evidence?: ObserverEvidence,
    narration: string = this.narrationSnapshot(),
    finalAnswer?: string,
    signal?: AbortSignal,
  ): Promise<ObserverAction> {
    // Change A: the final-answer review is exempt from the exhausted gate.
    const isFinal = finalAnswer !== undefined;
    const beyondCap = this.exhausted;
    if (beyondCap && !isFinal) {
      return { action: 'noop' };
    }
    let raw: string;
    let stopReason: TurnResponse['stopReason'];
    this.checks += 1;
    try {
      const res = await this.provider.completeTurn({
        model: this.opts.model,
        // D45a: philosophers never see PLATO.md or AGENTS.md — their
        // system is the observer SYSTEM + their persona/academy role.
        // No buildWorkerRole call here; no root access needed.
        system: SYSTEM + (this.opts.role ? '\n' + this.opts.role : ''),
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: this.digest(task, entries, evidence, narration, finalAnswer),
              },
            ],
          },
        ],
        tools: [],
        ...(signal === undefined ? {} : { signal }),
        // D49eo: 300 was too small. A reasoning model bills its thinking
        // inside this allowance, so a dozen digest lines used all 300 on
        // reasoning and returned an empty answer. Measured 2026-11-25 on
        // deepseek-v4-pro: 620 output tokens at most, 300 always cut short,
        // 1200 clean. 2500 is four times the measured need and costs
        // nothing unless a model uses it.
        maxTokens: 2500,
      });
      stopReason = res.stopReason;
      raw =
        res.content.find((b) => b.type === 'text')?.text?.trim() ?? '';
      // Philosopher cost metering (D33+): usage rides here, not the bus.
      this.inputTokens += res.usage.inputTokens;
      this.outputTokens += res.usage.outputTokens;
      this.costUsd += estimateCost(this.opts.model, res.usage, this.opts.price).usd;
      this.apiErrors = 0;
      this.lastError = null;
    } catch (e) {
      if (signal?.aborted) {
        return { action: 'noop' };
      }
      this.apiErrors += 1;
      this.lastError = e instanceof Error ? e.message : 'observer error';
      return { action: 'noop' }; // observer failure never disturbs the run
    }

    // The allowance ran out before the model answered. The reply is empty or
    // partial because of the cap, not because the model wrote prose, so the
    // host must not report it as an unreadable reply.
    if (stopReason === 'max_tokens') {
      this.cutShort += 1;
      this.lastRaw = raw.slice(0, 200);
      return { action: 'noop' };
    }

    const parsed = this.parseAction(raw);
    if (parsed === null) {
      // Unparseable reply (e.g. prose with no JSON). Count it so the done
      // card can distinguish "chose noop" from "could not answer" (D33+).
      this.parseErrors += 1;
      this.lastRaw = raw.slice(0, 200);
      return { action: 'noop' };
    }
    // Tier enforcement (D30b): disabled verbs degrade to noop — but they
    // are counted (D33+), so "0 interventions" stays explainable.
    if (parsed.action === 'guidance' && !this.opts.guidance) {
      this.degraded += 1;
      return { action: 'noop' };
    }
    if (parsed.action === 'pause' && !this.opts.pause) {
      this.degraded += 1;
      return { action: 'noop' };
    }
    if (parsed.action === 'cancel' && !this.opts.cancel) {
      this.degraded += 1;
      return { action: 'noop' };
    }
    if (parsed.action === 'guidance') {
      if (beyondCap && this.finalGuidanceBeyondCap >= 1) {
        // Change A: the one guidance a final review may send beyond the cap
        // has been used. A later final answer cannot steer the worker again.
        return { action: 'noop' };
      }
      const diff = evidence?.diff;
      if (
        finalAnswer === undefined &&
        diff !== undefined &&
        this.lastGuidanceDiff === diff
      ) {
        // D49hk: the coder has not changed a tracked file since the last
        // guidance. Repeating the demand in new words only burns budget and
        // hides the completion gate.
        return { action: 'noop' };
      }
      this.lastGuidanceDiff = diff;
    }
    if (parsed.action !== 'noop') {
      this.interventions += 1;
      if (beyondCap && isFinal && parsed.action === 'guidance') {
        this.finalGuidanceBeyondCap += 1;
      }
    }
    return parsed;
  }

  /** Accepts the JSON with or without surrounding prose/fences. */
  private parseAction(raw: string): ObserverAction | null {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) {
      return null;
    }
    try {
      const obj = JSON.parse(raw.slice(start, end + 1)) as {
        action?: unknown;
        message?: unknown;
      };
      const msg =
        typeof obj.message === 'string'
          ? clipGuidanceMessage(obj.message)
          : undefined;
      switch (obj.action) {
        case 'noop':
          return { action: 'noop' };
        case 'guidance':
          return typeof msg === 'string' && msg.length > 0
            ? { action: 'guidance', message: msg }
            : null;
        case 'pause':
          return { action: 'pause', message: userFacing(msg) };
        case 'cancel':
          return { action: 'cancel', message: userFacing(msg) };
        default:
          return null;
      }
    } catch {
      return null;
    }
  }
}
