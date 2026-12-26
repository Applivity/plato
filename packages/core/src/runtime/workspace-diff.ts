import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isSecretPath } from '../security/secrets.js';
import {
  changedFilesFromDiff,
  isTestFile,
  type CompletionDiffFile,
} from './completion-check.js';
import { EVIDENCE_DIFF_MAX_CHARS } from './observer.js';

/** D49hh: bounded working-tree diff text and whether it was cut short. */
export interface WorkspaceDiff {
  text: string;
  truncated: boolean;
  /**
   * Change B (D49hs): per-file change facts from the FULL unclipped diff
   * against the same run-start baseline, so a clipped digest never hides a
   * changed test file. Present whenever git answered.
   */
  files?: CompletionDiffFile[];
}

export interface WorkspaceDiffOptions {
  /** Git ref to diff against; the run's start baseline when one was captured. */
  baseline?: string;
  /** Replaces known secret values (the session vault) before any clipping. */
  scrub?: (text: string) => string;
  /** Untracked paths already present before the run; not listed as new. */
  untrackedBaseline?: ReadonlySet<string>;
}

const MAX_UNTRACKED_NAMES = 8;
/** A′: how many new untracked files the changed-file facts list at most. */
const MAX_UNTRACKED_FACT_FILES = 50;

/** Change B′ (D49hs): boundary between excerpt and the lines a cut cannot remove. */
const DIFF_CUT_NOTICE_PREFIX = 'DIFF EXCERPT TRUNCATED — not shown: ';
const DIFF_OMITTED_NAMES = 4;

interface DiffSection {
  path: string;
  text: string;
}

function splitDiffSections(diff: string): DiffSection[] {
  if (diff.length === 0) return [];
  const parts = diff.split(/(?=^diff --git )/m).filter((p) => p.length > 0);
  return parts.map((part) => {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
    const path = m === null ? '' : m[2]!.replace(/\\/g, '/');
    return { path, text: part };
  });
}

function cutNotice(omitted: string[], lastPartial: string | undefined): string {
  if (omitted.length === 0) {
    return lastPartial === undefined
      ? `${DIFF_CUT_NOTICE_PREFIX}the rest of the diff`
      : `${DIFF_CUT_NOTICE_PREFIX}rest of ${lastPartial}`;
  }
  const named = omitted.slice(0, DIFF_OMITTED_NAMES).map((p) => p || '(unknown file)');
  const more = omitted.length - named.length;
  return `${DIFF_CUT_NOTICE_PREFIX}${named.join(', ')}${more > 0 ? ` (+${more} more)` : ''}`;
}

/**
 * D49ht: a Python bytecode cache path — any path segment is `__pycache__`, or
 * the file name ends with `.pyc` / `.pyo` (case-insensitive). Python writes
 * these during test runs; they are not the worker's change and never enter the
 * observer's evidence. Ordinary names that merely contain those letters are
 * not cache paths.
 */
export function isBytecodeCachePath(path: string): boolean {
  const clean = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const parts = clean.split('/').filter((s) => s.length > 0);
  if (parts.length === 0) return false;
  if (parts.some((s) => s === '__pycache__')) return true;
  const base = parts[parts.length - 1]!.toLowerCase();
  return base.endsWith('.pyc') || base.endsWith('.pyo');
}

function countFileLines(root: string, rel: string): number {
  try {
    const content = readFileSync(join(root, rel), 'utf8');
    if (content.length === 0) return 0;
    const lines = content.split('\n');
    return content.endsWith('\n') ? lines.length - 1 : lines.length;
  } catch {
    return 0;
  }
}

/**
 * D49hh: avoids one process spawn per check in a folder that is not a git work
 * tree (the common case for plain workspaces and the scripted host tests). A
 * worktree's `.git` may be a file or a directory; both satisfy existsSync.
 */
export function isGitWorkTree(root: string): boolean {
  let dir = root;
  for (let depth = 0; depth < 64; depth++) {
    if (existsSync(join(dir, '.git'))) return true;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return false;
}

function runGit(
  root: string,
  args: string[],
  maxBuffer = 512 * 1024,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd: root,
        timeout: 1500,
        maxBuffer,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout) => {
        resolve(error !== null ? undefined : String(stdout));
      },
    );
  });
}

/** Drops whole diff sections for protected files (local.properties, .env, ...) and Python bytecode caches (D49ht). */
function filterProtectedFiles(diff: string): string {
  if (diff.length === 0) {
    return diff;
  }
  const parts = diff.split(/(?=^diff --git )/m);
  const kept: string[] = [];
  for (const part of parts) {
    if (part.length === 0) continue;
    const match = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
    if (
      match !== null &&
      (isSecretPath(match[1]!) ||
        isSecretPath(match[2]!) ||
        isBytecodeCachePath(match[1]!) ||
        isBytecodeCachePath(match[2]!))
    ) {
      continue;
    }
    kept.push(part);
  }
  return kept.join('');
}

/**
 * D49hh: the actual tracked working-tree diff at check time. Edit-tool
 * arguments miss edits made through the shell and print only the edit block,
 * not what the file now holds; this is the ground truth the worker's own tests
 * see. Returns undefined when the folder is not a git work tree or git fails,
 * so the caller keeps the tool-argument evidence instead. An empty text means
 * git answered and nothing tracked has changed since the baseline.
 *
 * Protected files are dropped whole and the session vault scrubs any known
 * secret value before the text is clipped, so a raw secret cannot leave the
 * machine inside the evidence.
 */
async function listUntracked(root: string): Promise<string[]> {
  const out = await runGit(
    root,
    ['ls-files', '--others', '--exclude-standard', '--', '.'],
    64 * 1024,
  );
  if (out === undefined) {
    return [];
  }
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export async function readWorkspaceDiff(
  root: string,
  options: WorkspaceDiffOptions = {},
): Promise<WorkspaceDiff | undefined> {
  if (!isGitWorkTree(root)) {
    return undefined;
  }
  const baseline = options.baseline ?? 'HEAD';
  const [out, untrackedNow] = await Promise.all([
    runGit(root, [
      'diff',
      baseline,
      '--no-color',
      '--no-ext-diff',
      '--unified=2',
      '--relative',
      '--',
      '.',
    ]),
    listUntracked(root),
  ]);
  if (out === undefined) {
    return undefined;
  }
  const tracked = filterProtectedFiles(out.trimEnd());
  const files = changedFilesFromDiff(tracked);
  // Change B′: changed TEST files come first in the excerpt, so a test hunk
  // is not pushed out by source files in path order; the order inside each
  // group stays git's. The facts in `files` keep git order.
  const sections = splitDiffSections(tracked);
  const ordered = [
    ...sections.filter((s) => s.path.length > 0 && isTestFile(s.path)),
    ...sections.filter((s) => s.path.length === 0 || !isTestFile(s.path)),
  ];
  let text = ordered.map((s) => s.text).join('');
  // `git diff` never shows new untracked files, and a file created through
  // the shell has no edit-tool excerpt either. Protected and baseline-untracked
  // paths are left out. A′: a new untracked file is a file ADDED in this run,
  // so it also joins the changed-file facts (status 'added', line count read
  // from disk); a new test file must read as NEW, never as an existing test.
  const freshAll = untrackedNow.filter(
    (name) =>
      !isSecretPath(name) &&
      !isBytecodeCachePath(name) &&
      options.untrackedBaseline?.has(name) !== true,
  );
  const known = new Set(files.map((f) => f.path));
  for (const name of freshAll.slice(0, MAX_UNTRACKED_FACT_FILES)) {
    const path = name.replace(/\\/g, '/').replace(/^\.\//, '');
    if (known.has(path)) continue;
    known.add(path);
    files.push({
      path,
      status: 'added',
      removedLines: 0,
      addedLines: countFileLines(root, name),
    });
  }
  const fresh = freshAll.slice(0, MAX_UNTRACKED_NAMES);
  const rawUntracked =
    fresh.length > 0 ? `UNTRACKED FILES (not in this diff): ${fresh.join(', ')}` : '';
  if (rawUntracked.length > 0) {
    text = text.length > 0 ? `${text}\n${rawUntracked}` : rawUntracked;
  }
  if (options.scrub !== undefined) {
    text = options.scrub(text);
  }
  text = text.trimEnd();
  if (text.length === 0) {
    return { text: '', truncated: false, files };
  }
  if (text.length <= EVIDENCE_DIFF_MAX_CHARS) {
    return { text, truncated: false, files };
  }
  const clipped = `${text.slice(0, EVIDENCE_DIFF_MAX_CHARS - 1)}…`;
  // Change B′: name what the cut left out, and keep the UNTRACKED FILES line
  // (new files, new test files included) after the cut where it cannot be lost.
  const shownAt = new Set<string>();
  let pos = 0;
  let lastPartial: string | undefined;
  const cutAt = EVIDENCE_DIFF_MAX_CHARS - 1;
  for (const section of ordered) {
    if (pos < cutAt) {
      if (section.path.length > 0) shownAt.add(section.path);
      lastPartial = section.path.length > 0 ? section.path : undefined;
    }
    pos += section.text.length;
  }
  const omitted = ordered
    .map((s) => s.path)
    .filter((p) => p.length > 0 && !shownAt.has(p));
  let body = `${clipped}\n${cutNotice(omitted, lastPartial)}`;
  if (rawUntracked.length > 0 && !clipped.includes(rawUntracked)) {
    const untracked =
      options.scrub === undefined ? rawUntracked : options.scrub(rawUntracked);
    body += `\n${untracked}`;
  }
  return { text: body, truncated: true, files };
}

/**
 * Change B (D49hs): entries in `git stash list` at the end of a run.
 * Undefined when the folder is not a git work tree or git fails.
 */
export async function readStashCount(root: string): Promise<number | undefined> {
  if (!isGitWorkTree(root)) return undefined;
  const out = await runGit(root, ['stash', 'list'], 64 * 1024);
  if (out === undefined) return undefined;
  return out.split('\n').filter((line) => line.trim().length > 0).length;
}

/**
 * D49hh: builds the per-run diff reader. The baseline is captured before the
 * worker starts, so pre-existing uncommitted changes (the user's own work in
 * progress) are not attributed to this run or sent to the observer. `git stash
 * create` writes a dangling commit object of the current tracked state and
 * changes neither the index nor the working tree; on a clean tree it prints
 * nothing, and HEAD is already the right baseline.
 */
export async function createWorkspaceDiffReader(
  root: string,
  scrub?: (text: string) => string,
): Promise<(() => Promise<WorkspaceDiff | undefined>) | undefined> {
  if (!isGitWorkTree(root)) {
    return undefined;
  }
  const [stash, untracked] = await Promise.all([
    runGit(root, ['stash', 'create'], 64 * 1024),
    listUntracked(root),
  ]);
  let baseline = stash?.trim() ?? '';
  if (baseline.length === 0) {
    // Pin HEAD by SHA: if the worker commits during the run, a moving HEAD
    // would otherwise make its committed work vanish from the diff.
    baseline = (await runGit(root, ['rev-parse', 'HEAD'], 16 * 1024))?.trim() ?? 'HEAD';
  }
  const untrackedBaseline = new Set(untracked);
  return () =>
    readWorkspaceDiff(root, {
      baseline,
      untrackedBaseline,
      ...(scrub === undefined ? {} : { scrub }),
    });
}
