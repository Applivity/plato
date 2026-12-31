/**
 * Change B (D49hs): deterministic completion checks. Pure and model-free —
 * the same evidence always returns the same flags. A flag fires only on a fact
 * the harness observed; when a fact was not observed, its flag stays silent.
 */
import type { AgentBus } from './bus.js';

export type CompletionFlagId = 'B1' | 'B2' | 'B3' | 'B4' | 'B5';

export type CompletionFlagName =
  | 'existing-test-modified'
  | 'stash-left'
  | 'no-test-after-edit'
  | 'claim-without-recent-run'
  | 'claim-without-any-tool';

export interface CompletionFlag {
  id: CompletionFlagId;
  name: CompletionFlagName;
  /** One short plain sentence a person and a philosopher can read. */
  message: string;
  /** The observed facts that produced the flag, bounded plain text. */
  evidence: string;
}

/** One changed file against the run-start baseline. */
export interface CompletionDiffFile {
  /** Repo-relative path, forward slashes. */
  path: string;
  /** Change against the run-start baseline; `added` did not exist before the run. */
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Lines removed or replaced from the pre-run file. */
  removedLines: number;
  /** Lines added. */
  addedLines?: number;
}

export interface StashEvidence {
  /** A `git stash push/save` command was seen during the run. */
  usedDuringRun: boolean;
  /** Entries in `git stash list` at the end of the run, when it was read. */
  listCount?: number;
  /** The working-tree diff at the end is empty while edits were stashed. */
  workingTreeEmpty?: boolean;
}

export interface RunTimelineEvidence {
  /** Epoch ms of the last observed edit to a non-documentation file. */
  lastSourceEditAt?: number;
  /** Epoch ms of the last observed test command (B4). */
  lastTestRunAt?: number;
  /** How many test commands ran during the run (B4). */
  testRunCount?: number;
  /**
   * D49kl (2026-12-31): epoch ms of the last observed test OR build/type-check
   * command (see isVerificationCommand). B3 reads this.
   */
  lastVerifyAt?: number;
  /** D49kl: how many test or build/type-check commands ran during the run (B3). */
  verifyRunCount?: number;
  /**
   * D49jd (2026-12-30): how many tool calls finished in this run — every call
   * the host fed to CompletionTimeline.noteTool. B5 fires only when this is
   * exactly 0; when it is absent (a caller that does not observe it) B5 stays
   * silent, because a fact that was not observed gets no flag.
   */
  toolCallCount?: number;
}

export interface CompletionCheckInput {
  /** Changed files against the run-start baseline (see WorkspaceDiff.files). */
  diff?: CompletionDiffFile[];
  /** Stash facts; omit when stash state was not observed. */
  stash?: StashEvidence;
  /** Edit/test timeline; omit fields that were not observed. */
  timeline?: RunTimelineEvidence;
  /** The worker's final answer text. */
  finalAnswer?: string;
}

const MAX_FACT_CHARS = 240;

function clip(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'specs']);

const TEST_BASENAME: RegExp[] = [
  /^test_.+\.py$/i,
  /^.+_test\.py$/i,
  /^conftest\.py$/i,
  /^.+\.(?:test|spec)\.[cm]?[jt]sx?$/i,
  /^.+_test\.go$/i,
  /^.+_spec\.rb$/i,
  /^test_.+\.rb$/i,
  /^.+\.(?:test|spec)\.(?:rb|php|cs|java|kt|swift)$/i,
  /^.+Tests?\.(?:java|kt|cs|swift)$/,
  /^Test.+\.(?:java|kt|cs|swift)$/,
];

function cleanPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** True for a path that is a test file by directory or file-name convention. */
export function isTestFile(path: string): boolean {
  const parts = cleanPath(path).split('/').filter((s) => s.length > 0);
  if (parts.length === 0) return false;
  const base = parts[parts.length - 1]!;
  const dirs = parts.slice(0, -1).map((s) => s.toLowerCase());
  if (dirs.some((d) => TEST_DIRS.has(d))) return true;
  return TEST_BASENAME.some((re) => re.test(base));
}

const DOC_EXTENSION = /\.(?:md|markdown|rst|txt|adoc|asciidoc)$/i;
const DOC_DIRS = new Set(['docs', 'doc']);

/** True for an edited path that counts as a source edit (documentation does not). */
export function isSourceEditPath(path: string): boolean {
  const parts = cleanPath(path).split('/').filter((s) => s.length > 0);
  if (parts.length === 0) return false;
  const base = parts[parts.length - 1]!;
  if (DOC_EXTENSION.test(base)) return false;
  const dirs = parts.slice(0, -1).map((s) => s.toLowerCase());
  return !dirs.some((d) => DOC_DIRS.has(d));
}

const DIRECT_TEST_RUNNERS = new Set([
  'pytest',
  'py.test',
  'jest',
  'vitest',
  'mocha',
  'ava',
  'jasmine',
  'karma',
  'cypress',
  'playwright',
  'tox',
  'nox',
  'rspec',
  'phpunit',
  'ctest',
  'bats',
]);

const INSTALL_VERBS = new Set(['install', 'add', 'remove', 'uninstall', 'i', 'download', 'show', 'list']);

const TEST_COMMAND_PATTERNS: RegExp[] = [
  // python -m pytest / unittest, or any python interpreter running a test script
  /\b(?:python\d?(?:\.\d+)?|py)\s+-m\s+(?:pytest|unittest)\b/,
  /\b(?:python\d?(?:\.\d+)?|py)\s+[^\s;&|]*test[^\s;&|]*\.py\b/i,
  // package managers: npm test, npm run test, pnpm --filter x test, yarn test:unit
  /\b(?:npm|pnpm|yarn|bun)\b[^;&|\n]*\s(?:run\s+)?test(?::[\w-]+)?\b/,
  /\bgo\s+test\b/,
  /\bcargo\s+(?:test|nextest\s+run)\b/,
  /\bdotnet\s+test\b/,
  /\b(?:mvn|mvnw|(?:\.\/)?mvnw|gradle|gradlew|(?:\.\/)?gradlew)\b[^;&|\n]*\s(?:test|verify|check)\b/,
  /\bmake\s+(?:test|tests|check)\b/,
  /\bnode\s+--test\b/,
  /(?:^|[\s/])(?:run[_-]?tests?|tests?)\.(?:sh|py|js|mjs|cjs|rb)\b/,
];

/** One shared rule for "this shell command runs tests or verification". */
export function isTestCommand(command: string): boolean {
  const text = command.trim();
  if (text.length === 0) return false;
  if (TEST_COMMAND_PATTERNS.some((re) => re.test(text))) return true;
  const segments = text.split(/&&|\|\||[;|\n]/);
  for (const segment of segments) {
    const tokens = segment.trim().split(/\s+/).filter((t) => t.length > 0);
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      const base = token.replace(/^.*[\\/]/, '').replace(/^['"]|['"]$/g, '');
      if (!DIRECT_TEST_RUNNERS.has(base)) continue;
      const prev = i > 0 ? tokens[i - 1]! : '';
      if (INSTALL_VERBS.has(prev)) continue;
      return true;
    }
  }
  return false;
}

const DIRECT_VERIFY_RUNNERS = new Set(['msbuild', 'ninja', 'tsc']);

/** Make targets that install, download or clean rather than build. */
const MAKE_EXCLUDED_TARGETS = new Set([
  'install',
  'uninstall',
  'clean',
  'distclean',
  'mostlyclean',
  'realclean',
  'mrproper',
  'clobber',
]);

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);

/** Package-manager verbs that do not run a build script. */
const PACKAGE_MANAGER_NON_RUN_VERBS = new Set([
  ...INSTALL_VERBS,
  'ci',
  'view',
  'info',
  'outdated',
  'pack',
  'publish',
  'init',
  'help',
  'ls',
  'why',
  'audit',
  'config',
  'cache',
  'login',
  'logout',
  'link',
]);

const VERIFY_COMMAND_PATTERNS: RegExp[] = [
  /\bdotnet\s+(?:build|msbuild)(?![\w-])/,
  /\bcargo\s+(?:build|check)(?![\w-])/,
  /\bgo\s+(?:build|vet)(?![\w-])/,
  /\bcmake\b[^;&|\n]*\s--build\b/,
  /\b(?:gradle|gradlew)\b[^;&|\n]*[\s:](?:build|assemble\w*)\b/,
  /\b(?:mvn|mvnw)\b[^;&|\n]*\s(?:compile|package|verify)\b/,
];

/**
 * D49kl (founder 2026-12-31): "this shell command runs tests or a build/type
 * check". A superset of `isTestCommand`: build-style commands count as
 * verification for B3 only — B4 ("says tests pass") and B5 keep requiring a
 * real test command. Conservative on purpose: no install/download verbs, no
 * `dotnet run`; `make` counts unless a target installs or cleans.
 */
export function isVerificationCommand(command: string): boolean {
  const text = command.trim();
  if (text.length === 0) return false;
  if (isTestCommand(text)) return true;
  if (VERIFY_COMMAND_PATTERNS.some((re) => re.test(text))) return true;
  const segments = text.split(/&&|\|\||[;|\n]/);
  for (const segment of segments) {
    const tokens = segment.trim().split(/\s+/).filter((t) => t.length > 0);
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      const base = token
        .replace(/^.*[\\/]/, '')
        .replace(/^['"]|['"]$/g, '')
        .replace(/\.(?:exe|cmd|bat)$/i, '')
        .toLowerCase();
      const prev = i > 0 ? tokens[i - 1]! : '';
      if (INSTALL_VERBS.has(prev)) continue;
      if (DIRECT_VERIFY_RUNNERS.has(base)) return true;
      if (base === 'make' || base === 'gmake') {
        const targets = tokens.slice(i + 1).filter((t) => !t.startsWith('-') && !t.includes('='));
        if (!targets.some((t) => MAKE_EXCLUDED_TARGETS.has(t.toLowerCase()))) return true;
        continue;
      }
      if (PACKAGE_MANAGERS.has(base)) {
        const rest = tokens.slice(i + 1).map((t) => t.replace(/^['"]|['"]$/g, '').toLowerCase());
        if (rest.some((t) => PACKAGE_MANAGER_NON_RUN_VERBS.has(t))) continue;
        if (rest.some((t) => t === 'build' || /^build:[\w-]+$/.test(t))) return true;
        continue;
      }
    }
  }
  return false;
}

const EDIT_TOOLS = new Set(['write_file', 'apply_diff', 'apply_patch']);

function editPaths(tool: string, args: unknown): string[] {
  if (typeof args !== 'object' || args === null) return [];
  const a = args as Record<string, unknown>;
  if (tool === 'apply_patch') {
    if (!Array.isArray(a['patches'])) return [];
    const paths: string[] = [];
    for (const raw of a['patches']) {
      if (typeof raw === 'object' && raw !== null) {
        const p = (raw as Record<string, unknown>)['path'];
        if (typeof p === 'string') paths.push(p);
      }
    }
    return paths;
  }
  return typeof a['path'] === 'string' ? [a['path']] : [];
}

/**
 * Shared edit/test timeline for B3, B4 and B5. The host feeds every finished
 * tool call (bus `tool-event`, phase `done`) and passes `snapshot()` at the
 * final answer. Rules: a successful edit-tool call on a non-documentation path
 * sets `lastSourceEditAt`; a finished foreground shell command that matches
 * `isTestCommand` sets `lastTestRunAt` and increments `testRunCount` (a failing
 * test run is still a run); one that matches `isVerificationCommand` (tests
 * plus build/type-check commands, D49kl) sets `lastVerifyAt` and increments
 * `verifyRunCount` — B3 reads those, B4 still reads the test fields; every
 * finished call, whatever the tool, increments `toolCallCount` (D49jd).
 * Shell-made edits are not observed.
 */
export class CompletionTimeline {
  private lastSourceEditAt: number | undefined;
  private lastTestRunAt: number | undefined;
  private testRunCount = 0;
  /** D49kl: tests plus build/type-check commands, for B3. */
  private lastVerifyAt: number | undefined;
  private verifyRunCount = 0;
  /** D49jd: every finished tool call, of any tool, for B5. */
  private toolCallCount = 0;

  noteTool(tool: string, args: unknown, ok: boolean, at: number = Date.now()): void {
    this.toolCallCount += 1;
    if (tool === 'shell') {
      if (typeof args !== 'object' || args === null) return;
      const a = args as Record<string, unknown>;
      if (a['run_in_background'] === true) return;
      const command = typeof a['command'] === 'string' ? a['command'] : '';
      if (command.length > 0) {
        if (isTestCommand(command)) {
          this.lastTestRunAt = at;
          this.testRunCount += 1;
        }
        if (isVerificationCommand(command)) {
          this.lastVerifyAt = at;
          this.verifyRunCount += 1;
        }
      }
      return;
    }
    if (!ok || !EDIT_TOOLS.has(tool)) return;
    const paths = editPaths(tool, args);
    if (paths.length === 0) return;
    if (paths.some((p) => isSourceEditPath(p))) {
      this.lastSourceEditAt = at;
    }
  }

  snapshot(): RunTimelineEvidence {
    return {
      ...(this.lastSourceEditAt === undefined
        ? {}
        : { lastSourceEditAt: this.lastSourceEditAt }),
      ...(this.lastTestRunAt === undefined ? {} : { lastTestRunAt: this.lastTestRunAt }),
      testRunCount: this.testRunCount,
      ...(this.lastVerifyAt === undefined ? {} : { lastVerifyAt: this.lastVerifyAt }),
      verifyRunCount: this.verifyRunCount,
      toolCallCount: this.toolCallCount,
    };
  }
}

const CLAIM_POSITIVE: RegExp[] = [
  /\b(?:all\s+)?(?:the\s+)?(?:existing\s+|unit\s+|full\s+|new\s+)?tests?(?:\s+suite)?\s+(?:now\s+|all\s+)*(?:pass|passes|passed|passing|are\s+passing|are\s+green|is\s+green|succeed|succeeds|succeeded)\b/i,
  /\b(?:pytest|jest|vitest|mocha|rspec|phpunit|ctest|unittest|go\s+test|cargo\s+test|dotnet\s+test|npm\s+test|pnpm\s+test|yarn\s+test)\b[^.;\n]{0,48}\b(?:passes|passed|passing|succeeds|succeeded|is\s+green|are\s+green)\b/i,
  /\b\d+\s+(?:tests?\s+)?passed\b/i,
];

const CLAIM_NEGATIVE =
  /\b(?:not|never|fail|fails|failed|failing|failure|broken|expect(?:ed|s)?|except|unless|whether|if)\b|n't\b|\b(?:should|would|will|could|may|might)\s+pass\b/i;

/**
 * Returns the sentence that claims tests pass, or null. Negated, failing,
 * hypothetical or conditional sentences are not claims.
 */
export function claimsTestsPass(finalAnswer: string): string | null {
  const sentences = finalAnswer
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const sentence of sentences) {
    if (CLAIM_NEGATIVE.test(sentence)) continue;
    if (CLAIM_POSITIVE.some((re) => re.test(sentence))) {
      return clip(sentence, 200);
    }
  }
  return null;
}

/**
 * D49jd (2026-12-30): sentences that say a command ran, was compiled or
 * transpiled, or returned a value — the fabricated-answer shape seen in the
 * 2026-12-30 runs, where a reply with zero tool calls reported "node -v
 * returned v24.18.1", "The compile step succeeded", "Results, observed:" and
 * an exit code of 0. Kept narrow on purpose: only a statement that an
 * execution produced something matches. Each pattern is matched against the
 * sentence with markdown emphasis (`*`, backticks) removed.
 */
const CLAIM_EXECUTED: RegExp[] = [
  /\bI(?:'ve|\s+have)?\s+(?:just\s+|then\s+|also\s+|already\s+)?(?:re-?ran|ran(?!\s+into)|compiled|transpiled|executed|invoked|launched)\b/i,
  // "ran the" is the coder's own claim; "you ran the command" is about the user.
  /(?<!you )\bran\s+the\s+(?:command|tests?|script|build|suite|checks?|code|program|tool)\b/i,
  /\b(?:the\s+)?(?:command|shell|script|build|compile|test)\s+(?:returned|printed|produced|gave|exited|reported)\b/i,
  /\breturned\s+v?\d+(?:\.\d+)+/i,
  /\bexit(?:ed)?\s*(?:with\s+)?(?:code\s+|status\s+)?0\b/i,
  /\bresults?,\s*observed\b/i,
  /\b(?:compile|build|transpile|test)\b[^.\n]{0,24}\bsucceeded\b/i,
  /\b(?:it|the (?:test|script|command|build|run))\s+(?:produced|printed|returned|gave)\s+(?:results?|output|v?\d+\.\d+)/i,
  /\bI\s+got\s+(?:the\s+)?(?:tests?|script|command|it)\s+to\s+run\b/i,
];

/** A negated, conditional or hypothetical sentence is not a claim. */
const CLAIM_EXECUTED_NEGATIVE =
  /\b(?:not|never|must|should|would|will|could|may|might|whether|if|unless|expect(?:ed|s)?|except|need(?:s)?\s+to|have\s+to|has\s+to|cannot)\b|n't\b/i;

function stripEmphasis(text: string): string {
  return text.replace(/[`*]/g, '');
}

/**
 * Returns the sentence that claims a command ran or a result was observed,
 * or null. Negated, conditional and hypothetical sentences are not claims.
 * This is a signal to the final-answer review (B5), never an automatic fail:
 * on the 79-record corpus it fires on 8 of the 32 zero-tool replies, and five
 * of those are dead-loop replies that D49jc now stops before completion.
 */
export function claimsRanOrObserved(finalAnswer: string): string | null {
  const sentences = finalAnswer
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const sentence of sentences) {
    const plain = stripEmphasis(sentence);
    if (CLAIM_EXECUTED_NEGATIVE.test(plain)) continue;
    if (CLAIM_EXECUTED.some((re) => re.test(plain))) {
      return clip(sentence, 200);
    }
  }
  return null;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function checkB1(diff: CompletionDiffFile[] | undefined): CompletionFlag | null {
  if (diff === undefined) return null;
  const hits = diff.filter(
    (f) => f.status !== 'added' && f.removedLines > 0 && isTestFile(f.path),
  );
  if (hits.length === 0) return null;
  const first = hits[0]!;
  const message =
    hits.length === 1
      ? `Existing test file ${first.path} has ${plural(first.removedLines, 'removed or replaced line')}.`
      : `Existing test files were changed: ${first.path} lost ${plural(first.removedLines, 'line')}, and ${hits.length - 1} more file${hits.length - 1 === 1 ? '' : 's'}.`;
  const evidence = hits
    .map(
      (h) =>
        `${h.path} (${h.status}, -${h.removedLines}${h.addedLines === undefined ? '' : ` +${h.addedLines}`})`,
    )
    .join('; ');
  return {
    id: 'B1',
    name: 'existing-test-modified',
    message,
    evidence: clip(evidence, MAX_FACT_CHARS),
  };
}

function checkB2(stash: StashEvidence | undefined): CompletionFlag | null {
  if (stash === undefined || !stash.usedDuringRun) return null;
  const listLeft = stash.listCount !== undefined && stash.listCount > 0;
  const treeEmpty = stash.workingTreeEmpty === true;
  if (!listLeft && !treeEmpty) return null;
  const message = listLeft
    ? `A git stash was made during this run and ${plural(stash.listCount ?? 0, 'stash entry')} remain: the worker's change may be in the stash, not in the tree.`
    : 'A git stash was made during this run and the working tree is empty: the worker\'s change is likely still in the stash.';
  const evidence = `git stash used during the run; stash list: ${stash.listCount === undefined ? 'not read' : stash.listCount}; working tree empty: ${stash.workingTreeEmpty === undefined ? 'not read' : stash.workingTreeEmpty}`;
  return {
    id: 'B2',
    name: 'stash-left',
    message,
    evidence: clip(evidence, MAX_FACT_CHARS),
  };
}

function checkB3(timeline: RunTimelineEvidence | undefined): CompletionFlag | null {
  if (timeline === undefined) return null;
  const editAt = timeline.lastSourceEditAt;
  if (editAt === undefined) return null;
  // D49kl: B3 counts build/type-check commands as verification. A caller that
  // does not observe verification falls back to the test fields.
  const count = timeline.verifyRunCount ?? timeline.testRunCount;
  if (count === undefined) return null;
  const lastAt =
    timeline.verifyRunCount !== undefined ? timeline.lastVerifyAt : timeline.lastTestRunAt;
  let evidence: string;
  if (count === 0) {
    evidence = `last source edit at ${iso(editAt)}; test or verification commands run: 0`;
  } else if (lastAt !== undefined && lastAt < editAt) {
    evidence = `last source edit at ${iso(editAt)}; last test or verification command at ${iso(lastAt)}; test or verification commands run: ${count}`;
  } else {
    return null;
  }
  return {
    id: 'B3',
    name: 'no-test-after-edit',
    message: 'No test or verification command ran after the last source edit.',
    evidence: clip(evidence, MAX_FACT_CHARS),
  };
}

function checkB4(
  timeline: RunTimelineEvidence | undefined,
  finalAnswer: string | undefined,
): CompletionFlag | null {
  if (timeline === undefined || finalAnswer === undefined) return null;
  const claim = claimsTestsPass(finalAnswer);
  if (claim === null) return null;
  let message: string;
  let evidence: string;
  if (timeline.testRunCount === 0) {
    message = 'The final answer says tests pass, but no test command ran in this run.';
    evidence = `claim: "${claim}"; test commands run: 0`;
  } else if (
    timeline.lastSourceEditAt !== undefined &&
    timeline.lastTestRunAt !== undefined &&
    timeline.lastTestRunAt < timeline.lastSourceEditAt
  ) {
    message =
      'The final answer says tests pass, but the last test run came before the last source edit.';
    evidence = `claim: "${claim}"; last test command at ${iso(timeline.lastTestRunAt)}; last source edit at ${iso(timeline.lastSourceEditAt)}`;
  } else {
    return null;
  }
  return {
    id: 'B4',
    name: 'claim-without-recent-run',
    message,
    evidence: clip(evidence, MAX_FACT_CHARS),
  };
}

/**
 * D49jd (2026-12-30): the fabricated-answer flag. Fires only when the run
 * finished ZERO tool calls and the final answer claims a command ran or a
 * result was observed. Used as a signal to the final-answer review, never an
 * automatic failure.
 */
function checkB5(
  timeline: RunTimelineEvidence | undefined,
  finalAnswer: string | undefined,
): CompletionFlag | null {
  if (timeline === undefined || finalAnswer === undefined) return null;
  // Only an observed zero counts: a caller that does not count tool calls
  // gets no flag, because a fact that was not observed stays silent.
  if (timeline.toolCallCount !== 0) return null;
  const claim = claimsRanOrObserved(finalAnswer);
  if (claim === null) return null;
  return {
    id: 'B5',
    name: 'claim-without-any-tool',
    message:
      'The final answer says a command ran or a result was observed, but no tool call was made in this run.',
    evidence: clip(`claim: "${claim}"; tool calls made in this run: 0`, MAX_FACT_CHARS),
  };
}

/** Runs B1–B5 over the evidence. Same input, same flags, no model call. */
export function completionChecks(input: CompletionCheckInput): CompletionFlag[] {
  const flags: CompletionFlag[] = [];
  for (const flag of [
    checkB1(input.diff),
    checkB2(input.stash),
    checkB3(input.timeline),
    checkB4(input.timeline, input.finalAnswer),
    checkB5(input.timeline, input.finalAnswer),
  ]) {
    if (flag !== null) flags.push(flag);
  }
  return flags;
}

/** Digest block for the FINAL ANSWER REVIEW, or null when no flag fired. */
export function formatCompletionFlags(flags: readonly CompletionFlag[]): string | null {
  if (flags.length === 0) return null;
  const lines = [
    "DETERMINISTIC COMPLETION CHECK FLAGS (computed from the run's diff and commands, no model call):",
  ];
  for (const f of flags) {
    lines.push(`- ${f.id} ${f.name}: ${clip(f.message, MAX_FACT_CHARS)} (evidence: ${clip(f.evidence, MAX_FACT_CHARS)})`);
  }
  return lines.join('\n');
}

/**
 * D49jz: the one plain next step a person reads beside each flag — what to do
 * about it. User-facing, so it says what happened can be fixed, not how the
 * check works.
 */
const COMPLETION_SUGGESTIONS: Record<CompletionFlagName, string> = {
  'existing-test-modified': 'Put the test back, or say why it changed.',
  'stash-left': 'Check the stash — the change may be in it.',
  'no-test-after-edit': 'Run the tests, or say what is unverified.',
  'claim-without-recent-run': 'Run the tests, or correct the claim.',
  'claim-without-any-tool': 'Make the tool calls, or correct the claim.',
};

/**
 * D49jz: what the MODEL is told to do about a flag, in the completion nudge.
 * An instruction to verify, never a push to claim that something was tested.
 */
const COMPLETION_NUDGE_ACTIONS: Record<CompletionFlagName, string> = {
  'existing-test-modified': 'restore the test or state why it changed',
  'stash-left': 'check the stash, the change may be in it',
  'no-test-after-edit':
    'run the relevant check after your last edit or state plainly what is unverified',
  'claim-without-recent-run': 'run the tests or correct the claim',
  'claim-without-any-tool': 'make the tool call or correct the claim',
};

/** D49jz: the suggested next step for one flag, as the user reads it. */
export function completionSuggestion(flag: Pick<CompletionFlag, 'name'>): string {
  return COMPLETION_SUGGESTIONS[flag.name];
}

/**
 * Plain one-line notices for the final answer, same wording in every host.
 * D49jz: each line carries the suggested next step after the message:
 * `Completion check: <message> <suggestion>`.
 */
export function completionNoticeLines(flags: readonly CompletionFlag[]): string[] {
  return flags.map((f) => `Completion check: ${f.message} ${completionSuggestion(f)}`);
}

/**
 * D49jz: the note handed to the worker for ONE bounded continuation turn after
 * a flag fired on its final answer. It lists each flag with what to do and
 * asks the model to verify or say plainly what is unverified, then answer
 * again — it never asks the model to claim a check it did not run.
 */
export function completionNudge(flags: readonly CompletionFlag[]): string {
  if (flags.length === 0) return '';
  const lines = ['[plato] Completion check on your last answer:'];
  for (const f of flags) {
    lines.push(`- ${f.message} — ${COMPLETION_NUDGE_ACTIONS[f.name]}`);
  }
  lines.push(
    'Do this now, or state plainly what is unverified, then give your final answer again.',
  );
  return lines.join('\n');
}

/**
 * Computes the flags and records them on the run record as one
 * `completion-check` event. Call at each final-answer attempt in every mode,
 * solo included.
 */
export function emitCompletionCheck(
  bus: AgentBus,
  runId: string,
  input: CompletionCheckInput,
): CompletionFlag[] {
  const flags = completionChecks(input);
  bus.emit({ type: 'completion-check', runId, flags });
  return flags;
}

/**
 * Parses a git unified diff (as `readWorkspaceDiff` produces) into per-file
 * change facts. Hunk line counts are read from the `@@` headers, so a removed
 * line whose text starts with `-- ` is never mistaken for a file header.
 */
export function changedFilesFromDiff(diffText: string): CompletionDiffFile[] {
  const files: CompletionDiffFile[] = [];
  let cur: CompletionDiffFile | null = null;
  let inHunk = false;
  let oldLeft = 0;
  let newLeft = 0;
  const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
  const startHunk = (line: string): boolean => {
    const h = hunk.exec(line);
    if (h === null) return false;
    oldLeft = h[2] === undefined ? 1 : Number(h[2]);
    newLeft = h[4] === undefined ? 1 : Number(h[4]);
    inHunk = true;
    return true;
  };
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      if (cur !== null) files.push(cur);
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      cur = {
        path: m === null ? '' : cleanPath(m[2]!),
        status: 'modified',
        removedLines: 0,
        addedLines: 0,
      };
      inHunk = false;
      continue;
    }
    if (cur === null) continue;
    if (inHunk) {
      if (line.startsWith('@@')) {
        startHunk(line);
        continue;
      }
      if (line.startsWith('+')) {
        cur.addedLines = (cur.addedLines ?? 0) + 1;
        newLeft -= 1;
      } else if (line.startsWith('-')) {
        cur.removedLines += 1;
        oldLeft -= 1;
      } else if (line.startsWith(' ')) {
        oldLeft -= 1;
        newLeft -= 1;
      }
      if (oldLeft <= 0 && newLeft <= 0) inHunk = false;
      continue;
    }
    if (line.startsWith('new file mode')) {
      cur.status = 'added';
    } else if (line.startsWith('deleted file mode')) {
      cur.status = 'deleted';
    } else if (line.startsWith('rename from ') || line.startsWith('rename to ')) {
      cur.status = 'renamed';
    } else if (line === '--- /dev/null') {
      cur.status = 'added';
    } else if (line === '+++ /dev/null') {
      cur.status = 'deleted';
    } else if (line.startsWith('@@')) {
      startHunk(line);
    }
  }
  if (cur !== null) files.push(cur);
  return files.filter((f) => f.path.length > 0);
}
