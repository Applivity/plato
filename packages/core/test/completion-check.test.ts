import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentBus } from '../src/runtime/bus.js';
import type { AgentEvent } from '../src/runtime/bus.js';
import {
  CompletionTimeline,
  changedFilesFromDiff,
  claimsRanOrObserved,
  claimsTestsPass,
  completionChecks,
  completionNoticeLines,
  completionNudge,
  completionSuggestion,
  emitCompletionCheck,
  formatCompletionFlags,
  isSourceEditPath,
  isTestCommand,
  isTestFile,
  isVerificationCommand,
} from '../src/runtime/completion-check.js';
import type {
  CompletionFlag,
  CompletionFlagId,
  CompletionFlagName,
} from '../src/runtime/completion-check.js';
import { ObserverAgent } from '../src/runtime/observer.js';
import { TranscriptWriter } from '../src/runtime/transcript.js';
import {
  createWorkspaceDiffReader,
  readStashCount,
} from '../src/runtime/workspace-diff.js';

const dirs: string[] = [];
const hasGit = spawnSync('git', ['--version']).status === 0;

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

function initRepo(dir: string): void {
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('completion checks: file and command rules (change B)', () => {
  it('recognises test files by directory and by name, without obvious false positives', () => {
    for (const path of [
      'tests/test_app.py',
      'test/unit/helpers.js',
      'src/__tests__/login.tsx',
      'pkg/foo_test.go',
      'spec/models/user_spec.rb',
      'src/app.test.ts',
      'src/app.spec.mjs',
      'test_solver.py',
      'conftest.py',
      'src/FooTest.java',
      'Tests/BarTests.cs',
    ]) {
      expect(isTestFile(path), path).toBe(true);
    }
    for (const path of [
      'src/latest.ts',
      'src/contest.py',
      'pkg/attest.go',
      'src/testing/helpers.ts',
      'src/app.ts',
      'src/test-notes.md',
    ]) {
      expect(isTestFile(path), path).toBe(false);
    }
  });

  it('treats documentation as non-source for the edit timeline', () => {
    expect(isSourceEditPath('src/app.ts')).toBe(true);
    expect(isSourceEditPath('tests/test_app.py')).toBe(true);
    expect(isSourceEditPath('README.md')).toBe(false);
    expect(isSourceEditPath('docs/guide.txt')).toBe(false);
    expect(isSourceEditPath('notes/CHANGES.rst')).toBe(false);
  });

  it('classifies test and verification commands the same way in every host', () => {
    for (const command of [
      'pytest',
      'python -m pytest testing',
      'python3 -m unittest discover',
      'cd repo && pytest tests/test_x.py',
      'npm test',
      'pnpm test',
      'pnpm --filter @plato/core test',
      'npm run test:unit',
      'yarn test',
      'npx jest src',
      'vitest run',
      'go test ./...',
      'cargo test',
      'dotnet test',
      'mvn -q test',
      './gradlew test',
      'make test',
      'node --test test/',
      'bundle exec rspec',
      './scripts/test.sh',
      'tox',
    ]) {
      expect(isTestCommand(command), command).toBe(true);
    }
    for (const command of [
      'pip install pytest',
      'ls tests',
      'cat pytest.ini',
      'npm install',
      'npm run build',
      'git status',
      'echo "tests pass"',
      '',
    ]) {
      expect(isTestCommand(command), command).toBe(false);
    }
  });

  it('builds the edit/test timeline from tool events and ignores docs and failures', () => {
    const t = new CompletionTimeline();
    t.noteTool('write_file', { path: 'src/app.ts' }, true, 1000);
    t.noteTool('apply_diff', { path: 'README.md' }, true, 2000);
    t.noteTool('apply_diff', { path: 'src/app.ts' }, false, 3000);
    // D49jd: every finished call is counted, whatever the tool — the fact B5
    // reads to know the run made zero tool calls.
    expect(t.snapshot()).toEqual({
      lastSourceEditAt: 1000,
      testRunCount: 0,
      verifyRunCount: 0,
      toolCallCount: 3,
    });
    t.noteTool('shell', { command: 'pytest -q' }, false, 4000);
    t.noteTool('shell', { command: 'pytest -q', run_in_background: true }, true, 5000);
    t.noteTool('apply_patch', { patches: [{ path: 'tests/test_a.py' }] }, true, 6000);
    expect(t.snapshot()).toEqual({
      lastSourceEditAt: 6000,
      lastTestRunAt: 4000,
      testRunCount: 1,
      // D49kl: a test run is verification too.
      lastVerifyAt: 4000,
      verifyRunCount: 1,
      toolCallCount: 6,
    });
  });
});

/**
 * D49jd (2026-12-30): B5 — a final answer that claims commands ran or results
 * were observed when the run made ZERO tool calls. A signal to the final
 * answer review, never an automatic fail.
 *
 * Calibrated on the 79 run records: over the 32 zero-tool replies it fires on
 * 8 — the fabricated 16:11 reply, five dead-loop replies (which D49jc stops
 * before completion), and two replies that recall results from earlier runs.
 */
describe('completion checks: B5 claim-without-any-tool (D49jd)', () => {
  const zeroTools = { toolCallCount: 0, testRunCount: 0 };

  it('flags the fabricated reply shape: ran, transpiled, returned, exit 0, results observed', () => {
    const answers = [
      'I transpiled `ArcGIS_LabelExpression.ts` with the TypeScript compiler API and ran six expressions through `compileLabelExpression` with a fake feature.',
      '`node.exe` at `C:\\Program Files\\nodejs\\node.exe` works — `node -v` returned **`v24.18.1`**.',
      'The compile step succeeded (`tsc` with the temp outDir).',
      'I got the test to run and it produced results.',
      'Results, observed:',
      'I ran `tsc --noEmit` (exit 0) and read back the diff.',
      '| `tsc --noEmit` | **exit 0** |',
      'I compiled the module and the command returned no output.',
      'I ran the build and it worked.',
    ];
    for (const finalAnswer of answers) {
      const flags = completionChecks({ timeline: zeroTools, finalAnswer });
      expect(flags.map((f) => f.id), finalAnswer).toEqual(['B5']);
      expect(flags[0]!.name).toBe('claim-without-any-tool');
      expect(flags[0]!.message).toBe(
        'The final answer says a command ran or a result was observed, but no tool call was made in this run.',
      );
      expect(flags[0]!.evidence).toContain('tool calls made in this run: 0');
    }
  });

  it('stays silent when the run made at least one tool call', () => {
    expect(
      completionChecks({
        timeline: { toolCallCount: 1, testRunCount: 0 },
        finalAnswer: 'I ran `tsc --noEmit` (exit 0) and the tests passed.',
      }).map((f) => f.id),
    ).toEqual(['B4']); // B4 only: no test command observed; B5 never fires with a call
  });

  it('stays silent when the tool-call count was not observed (no timeline count)', () => {
    expect(
      completionChecks({
        timeline: { testRunCount: 0 },
        finalAnswer: 'I ran the tests and exit 0.',
      }),
    ).toEqual([]);
  });

  it('stays silent for a plain answer that claims no execution', () => {
    for (const finalAnswer of [
      'Yes — I have concerns, and they are worth stating before I touch four files.',
      'Let me answer that by actually looking, instead of repeating the same failing command.',
      '## Summary\n\nThe listing ends at 26070; there are no new comments.',
      'Let me read the file.',
      '',
    ]) {
      expect(completionChecks({ timeline: zeroTools, finalAnswer }), finalAnswer).toEqual([]);
    }
  });

  it('does not read a negation, a condition or a modal as a claim', () => {
    for (const finalAnswer of [
      'I have not run the tests yet.',
      'If I ran the build, it would have exited 0.',
      'The build must exit 0 before you push.',
      "I didn't run anything; the command returned nothing I can trust.",
      'You should run the build; it should exit 0.',
      'When a shell command fails with no output I could not tell whether it was quoting, and I re-ran it later in the run.',
      // About the user, not the coder: not a claim that this run ran a command.
      'The file is there (you ran the command), but I cannot read it.',
    ]) {
      expect(completionChecks({ timeline: zeroTools, finalAnswer }), finalAnswer).toEqual([]);
    }
  });

  it('returns the claimed sentence as evidence and flows into the notice and digest blocks', () => {
    const sentence = 'I ran `tsc --noEmit` (exit 0) and read back the diff.';
    expect(claimsRanOrObserved(sentence)).toBe(sentence);
    const flags = completionChecks({ timeline: zeroTools, finalAnswer: sentence });
    expect(flags[0]!.evidence).toContain(sentence);
    // D49jz: the notice line now carries the suggested next step.
    expect(completionNoticeLines(flags)).toEqual([
      'Completion check: The final answer says a command ran or a result was observed, but no tool call was made in this run. Make the tool calls, or correct the claim.',
    ]);
    const block = formatCompletionFlags(flags)!;
    expect(block).toContain('- B5 claim-without-any-tool:');
    expect(block).toContain(sentence);
  });
});

describe('completion checks: B1–B4 flags (change B)', () => {
  it('B1 fires for removed lines in an existing test file, not for new or purely added tests', () => {
    const existing = completionChecks({
      diff: [{ path: 'tests/test_app.py', status: 'modified', removedLines: 3, addedLines: 4 }],
    });
    expect(existing.map((f) => f.id)).toEqual(['B1']);
    expect(existing[0]!.name).toBe('existing-test-modified');
    expect(existing[0]!.message).toContain('tests/test_app.py');
    expect(existing[0]!.evidence).toContain('-3');

    expect(
      completionChecks({
        diff: [{ path: 'tests/test_app.py', status: 'deleted', removedLines: 20 }],
      }).map((f) => f.id),
    ).toEqual(['B1']);
    expect(
      completionChecks({
        diff: [{ path: 'tests/test_new.py', status: 'added', removedLines: 0, addedLines: 30 }],
      }),
    ).toEqual([]);
    expect(
      completionChecks({
        diff: [{ path: 'tests/test_app.py', status: 'modified', removedLines: 0, addedLines: 5 }],
      }),
    ).toEqual([]);
    expect(
      completionChecks({
        diff: [{ path: 'src/app.py', status: 'modified', removedLines: 10 }],
      }),
    ).toEqual([]);
    expect(completionChecks({})).toEqual([]);
  });

  it('B2 fires when a stash was made and the work is left in it', () => {
    const left = completionChecks({ stash: { usedDuringRun: true, listCount: 1 } });
    expect(left.map((f) => f.id)).toEqual(['B2']);
    expect(left[0]!.name).toBe('stash-left');
    expect(
      completionChecks({ stash: { usedDuringRun: true, workingTreeEmpty: true } }).map(
        (f) => f.id,
      ),
    ).toEqual(['B2']);
    expect(
      completionChecks({
        stash: { usedDuringRun: true, listCount: 0, workingTreeEmpty: true },
      }).map((f) => f.id),
    ).toEqual(['B2']);
    // Restored stash, pre-existing stash, or unobserved stash: no flag.
    expect(
      completionChecks({
        stash: { usedDuringRun: true, listCount: 0, workingTreeEmpty: false },
      }),
    ).toEqual([]);
    expect(completionChecks({ stash: { usedDuringRun: false, listCount: 2 } })).toEqual([]);
    expect(completionChecks({ stash: { usedDuringRun: true } })).toEqual([]);
    expect(completionChecks({})).toEqual([]);
  });

  it('B3 fires when no test command ran after the last source edit', () => {
    const none = completionChecks({ timeline: { lastSourceEditAt: 1000, testRunCount: 0 } });
    expect(none.map((f) => f.id)).toEqual(['B3']);
    expect(none[0]!.name).toBe('no-test-after-edit');
    expect(
      completionChecks({
        timeline: { lastSourceEditAt: 2000, lastTestRunAt: 1000, testRunCount: 1 },
      }).map((f) => f.id),
    ).toEqual(['B3']);
    expect(
      completionChecks({
        timeline: { lastSourceEditAt: 2000, lastTestRunAt: 3000, testRunCount: 1 },
      }),
    ).toEqual([]);
    // No observed edit, or nothing observed: silent.
    expect(completionChecks({ timeline: { testRunCount: 0 } })).toEqual([]);
    expect(completionChecks({ timeline: {} })).toEqual([]);
    expect(completionChecks({})).toEqual([]);
  });

  it('B4 fires when the final answer claims tests pass without a run after the last edit', () => {
    const noRun = completionChecks({
      timeline: { lastSourceEditAt: 1000, testRunCount: 0 },
      finalAnswer: 'I fixed the parser. All tests pass.',
    });
    expect(noRun.map((f) => f.id)).toEqual(['B3', 'B4']);
    expect(noRun[1]!.name).toBe('claim-without-recent-run');
    expect(noRun[1]!.evidence).toContain('claim:');

    const oldRun = completionChecks({
      timeline: { lastSourceEditAt: 2000, lastTestRunAt: 1000, testRunCount: 1 },
      finalAnswer: 'Done — pytest passes.',
    });
    expect(oldRun.map((f) => f.id)).toEqual(['B3', 'B4']);

    // A test run after the last edit, or no claim, or a negated claim: no B4.
    expect(
      completionChecks({
        timeline: { lastSourceEditAt: 2000, lastTestRunAt: 3000, testRunCount: 1 },
        finalAnswer: 'All tests pass.',
      }),
    ).toEqual([]);
    expect(
      completionChecks({
        timeline: { lastSourceEditAt: 1000, testRunCount: 0 },
        finalAnswer: 'I changed the parser; please review.',
      }).map((f) => f.id),
    ).toEqual(['B3']);
    expect(
      completionChecks({
        timeline: { lastSourceEditAt: 1000, testRunCount: 0 },
        finalAnswer: 'Tests fail on the new fixture; I did not run them.',
      }).map((f) => f.id),
    ).toEqual(['B3']);
    expect(completionChecks({ finalAnswer: 'All tests pass.' })).toEqual([]);
  });

  it('reads test-pass claims without taking negations or predictions for claims', () => {
    expect(claimsTestsPass('All tests pass.')).not.toBeNull();
    expect(claimsTestsPass('pytest passed with 12 tests passed')).not.toBeNull();
    expect(claimsTestsPass('The test suite is green now.')).not.toBeNull();
    expect(claimsTestsPass('Not all tests pass yet.')).toBeNull();
    expect(claimsTestsPass('The tests should pass once CI runs.')).toBeNull();
    expect(claimsTestsPass('Tests fail after the change.')).toBeNull();
    expect(claimsTestsPass('12 passed but 2 failed.')).toBeNull();
    expect(claimsTestsPass('I did not run the tests.')).toBeNull();
  });

  it('is deterministic and formats the digest block and notices', () => {
    const input = {
      diff: [{ path: 'tests/test_app.py' as const, status: 'modified' as const, removedLines: 2 }],
      stash: { usedDuringRun: true, listCount: 1 },
      timeline: { lastSourceEditAt: 1000, testRunCount: 0 },
      finalAnswer: 'All tests pass.',
    };
    const a = completionChecks(input);
    const b = completionChecks(input);
    expect(a).toEqual(b);
    expect(a.map((f) => f.id)).toEqual(['B1', 'B2', 'B3', 'B4']);

    const block = formatCompletionFlags(a);
    expect(block).toContain('DETERMINISTIC COMPLETION CHECK FLAGS');
    expect(block).toContain('- B1 existing-test-modified:');
    expect(block).toContain('- B4 claim-without-recent-run:');
    expect(formatCompletionFlags([])).toBeNull();

    const notices = completionNoticeLines(a);
    expect(notices).toHaveLength(4);
    expect(notices[0]).toMatch(/^Completion check: /);
  });

  it('emitCompletionCheck records one completion-check event and returns the flags', () => {
    const bus = new AgentBus();
    const seen: AgentEvent[] = [];
    bus.on((e) => seen.push(e));
    const flags = emitCompletionCheck(bus, 'run-1', {
      diff: [{ path: 'tests/test_app.py', status: 'modified', removedLines: 1 }],
    });
    expect(flags.map((f) => f.id)).toEqual(['B1']);
    expect(seen).toEqual([{ type: 'completion-check', runId: 'run-1', flags }]);
  });

  it('writes the completion-check event into the run record JSONL', () => {
    const dir = tempDir('plato-record-');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(dir, { task: 't', root: dir });
    writer.attach(bus);
    bus.emit({ type: 'run-started', runId: 'run-9', task: 't', model: 'm', mode: 'auto' });
    emitCompletionCheck(bus, 'run-9', { timeline: { lastSourceEditAt: 1, testRunCount: 0 } });
    writer.close();
    // The writer names its file by timestamp + runId; read the one file there.
    const names = readdirSync(dir);
    expect(names).toHaveLength(1);
    const lines = readFileSync(join(dir, names[0]!), 'utf8').trim().split('\n');
    const event = JSON.parse(lines[2]!) as { type: string; runId: string; flags: Array<{ id: string }> };
    expect(event.type).toBe('completion-check');
    expect(event.runId).toBe('run-9');
    expect(event.flags.map((f) => f.id)).toEqual(['B3']);
  });
});

describe('completion checks: digest and diff parsing (change B)', () => {
  it('shows the completion flags block in the FINAL ANSWER REVIEW digest only when flags exist', () => {
    const provider = {
      id: 'anthropic' as const,
      async completeTurn() {
        return {
          content: [{ type: 'text' as const, text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(provider, {
      model: 'anthropic:claude-3-5-haiku-latest',
      guidance: true,
      pause: true,
      cancel: true,
      maxInterventions: 5,
    });
    const flags = completionChecks({
      diff: [{ path: 'tests/test_app.py', status: 'modified', removedLines: 3 }],
    });
    const withFlags = o.digest('t', [], { changes: [], completionFlags: flags }, 'n', 'done, tests pass');
    expect(withFlags).toContain('FINAL ANSWER REVIEW');
    expect(withFlags).toContain('DETERMINISTIC COMPLETION CHECK FLAGS');
    expect(withFlags).toContain('B1 existing-test-modified');
    expect(withFlags.indexOf('FINAL ANSWER REVIEW')).toBeLessThan(
      withFlags.indexOf('DETERMINISTIC COMPLETION CHECK FLAGS'),
    );
    const without = o.digest('t', [], { changes: [], completionFlags: [] }, 'n', 'done');
    expect(without).not.toContain('DETERMINISTIC COMPLETION CHECK FLAGS');
  });

  it('parses per-file change facts from a git unified diff', () => {
    const diff = [
      'diff --git a/tests/test_app.py b/tests/test_app.py',
      'index 1111111..2222222 100644',
      '--- a/tests/test_app.py',
      '+++ b/tests/test_app.py',
      '@@ -1,4 +1,5 @@',
      ' import os',
      '--- old comment',
      '-assert value == 1',
      '+assert value == 2',
      '+assert other == 3',
      ' ',
      'diff --git a/src/new.py b/src/new.py',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/new.py',
      '@@ -0,0 +1,2 @@',
      '+a = 1',
      '+b = 2',
      'diff --git a/tests/test_gone.py b/tests/test_gone.py',
      'deleted file mode 100644',
      '--- a/tests/test_gone.py',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-def test_gone():',
      '-    pass',
    ].join('\n');
    expect(changedFilesFromDiff(diff)).toEqual([
      { path: 'tests/test_app.py', status: 'modified', removedLines: 2, addedLines: 2 },
      { path: 'src/new.py', status: 'added', removedLines: 0, addedLines: 2 },
      { path: 'tests/test_gone.py', status: 'deleted', removedLines: 2, addedLines: 0 },
    ]);
    expect(changedFilesFromDiff('')).toEqual([]);
  });

  it.skipIf(!hasGit)('carries the file summary on WorkspaceDiff even when the digest text is clipped', async () => {
    const dir = tempDir('plato-cc-diff-');
    initRepo(dir);
    const big = 'line\n'.repeat(400);
    writeFileSync(join(dir, 'src.py'), big);
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'init');
    // Make a non-test change huge enough to fill the clipped digest text, then
    // change an existing test file after it.
    writeFileSync(join(dir, 'src.py'), big.replace('line\n', 'changed\n'));
    writeFileSync(join(dir, 'test_existing.py'), 'def test_a():\n    assert 1 == 1\n');
    git(dir, 'add', 'test_existing.py');
    git(dir, 'commit', '-qm', 'add test');
    const reader = await createWorkspaceDiffReader(dir);
    expect(reader).toBeDefined();
    writeFileSync(join(dir, 'src.py'), 'x\n'.repeat(600));
    writeFileSync(join(dir, 'test_existing.py'), 'def test_a():\n    assert True\n');
    const ws = await reader!();
    expect(ws?.truncated).toBe(true);
    expect(ws?.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'test_existing.py', status: 'modified', removedLines: 1 }),
      ]),
    );
    const flags = completionChecks({ diff: ws?.files });
    expect(flags.map((f) => f.id)).toEqual(['B1']);
  });

  it.skipIf(!hasGit)('lists a new untracked file as added in WorkspaceDiff.files (A′)', async () => {
    const dir = tempDir('plato-cc-newtest-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.py'), 'value = 1\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'init');
    const reader = await createWorkspaceDiffReader(dir);
    expect(reader).toBeDefined();
    writeFileSync(join(dir, 'tests_new.py'), 'def test_one():\n    pass\n');
    writeFileSync(join(dir, 'src_new.py'), 'a = 1\nb = 2');
    const ws = await reader!();
    expect(ws?.files).toEqual(
      expect.arrayContaining([
        { path: 'tests_new.py', status: 'added', removedLines: 0, addedLines: 2 },
        { path: 'src_new.py', status: 'added', removedLines: 0, addedLines: 2 },
      ]),
    );
    expect(ws?.text).toContain('UNTRACKED FILES (not in this diff):');
    // A new file never fires B1; a new test file is still reported as added.
    expect(completionChecks({ diff: ws?.files }).map((f) => f.id)).toEqual([]);
  });

  it.skipIf(!hasGit)('reads the stash count at the end of a run', async () => {
    const dir = tempDir('plato-stash-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.py'), 'value = 1\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'init');
    expect(await readStashCount(dir)).toBe(0);
    writeFileSync(join(dir, 'a.py'), 'value = 2\n');
    git(dir, 'stash', 'push', '-q', '-m', 'worker-change');
    expect(await readStashCount(dir)).toBe(1);
    expect(await readStashCount(tempDir('plato-not-git-'))).toBeUndefined();
  });
});

/**
 * D49jz (2026-12-31): completion checks now carry a plain next step on the
 * notice line and a bounded nudge for the worker — one continuation turn to
 * verify or say plainly what is unverified.
 */
describe('completion check next steps and the worker nudge (D49jz)', () => {
  const flag = (name: CompletionFlagName, message: string, id: CompletionFlagId = 'B1'): CompletionFlag => ({
    id,
    name,
    message,
    evidence: 'evidence',
  });

  const ONE: Record<CompletionFlagName, { id: CompletionFlagId; message: string; suggestion: string }> = {
    'existing-test-modified': {
      id: 'B1',
      message: 'Existing test file tests/test_app.py has 3 removed or replaced lines.',
      suggestion: 'Put the test back, or say why it changed.',
    },
    'stash-left': {
      id: 'B2',
      message: 'A git stash was made during this run and 1 stash entry remain.',
      suggestion: 'Check the stash — the change may be in it.',
    },
    'no-test-after-edit': {
      id: 'B3',
      message: 'No test or verification command ran after the last source edit.',
      suggestion: 'Run the tests, or say what is unverified.',
    },
    'claim-without-recent-run': {
      id: 'B4',
      message: 'The final answer says tests pass, but no test command ran in this run.',
      suggestion: 'Run the tests, or correct the claim.',
    },
    'claim-without-any-tool': {
      id: 'B5',
      message:
        'The final answer says a command ran or a result was observed, but no tool call was made in this run.',
      suggestion: 'Make the tool calls, or correct the claim.',
    },
  };

  it('gives each flag name a plain suggestion and puts it on the notice line', () => {
    for (const name of Object.keys(ONE) as CompletionFlagName[]) {
      const def = ONE[name];
      const f = flag(name, def.message, def.id);
      expect(completionSuggestion(f)).toBe(def.suggestion);
      expect(completionNoticeLines([f])).toEqual([
        `Completion check: ${def.message} ${def.suggestion}`,
      ]);
    }
  });

  it('builds the worker nudge with each flag, what to do, and the verify-or-say instruction', () => {
    const b3 = flag('no-test-after-edit', ONE['no-test-after-edit'].message, 'B3');
    expect(completionNudge([b3])).toBe(
      [
        '[plato] Completion check on your last answer:',
        '- No test or verification command ran after the last source edit. — run the relevant check after your last edit or state plainly what is unverified',
        'Do this now, or state plainly what is unverified, then give your final answer again.',
      ].join('\n'),
    );
    const b1 = flag('existing-test-modified', ONE['existing-test-modified'].message, 'B1');
    const b5 = flag('claim-without-any-tool', ONE['claim-without-any-tool'].message, 'B5');
    const both = completionNudge([b1, b5]);
    expect(both).toContain('- Existing test file tests/test_app.py has 3 removed or replaced lines. — restore the test or state why it changed');
    expect(both).toContain('- The final answer says a command ran or a result was observed, but no tool call was made in this run. — make the tool call or correct the claim');
    // Every flag has an action; the nudge never pushes the model to claim a check it did not run.
    for (const name of Object.keys(ONE) as CompletionFlagName[]) {
      const text = completionNudge([flag(name, ONE[name].message, ONE[name].id)]);
      expect(text).toContain('state plainly what is unverified');
      expect(text).not.toMatch(/say (?:that )?(?:the )?tests pass/i);
    }
    expect(completionNudge([])).toBe('');
  });

  it('names every flag name in the suggestion maps (no missing branch)', () => {
    // Type-level completeness plus a runtime check that none is empty.
    for (const name of Object.keys(ONE) as CompletionFlagName[]) {
      expect(completionSuggestion({ name }).length).toBeGreaterThan(0);
    }
  });
});

/**
 * D49kl (founder 2026-12-31): a real C# run fired B3 after the worker re-ran
 * `dotnet build` and a `dotnet run` probe following its last edit. Build-style
 * commands count as verification for B3 only; "says tests pass" (B4) and
 * "claim without any tool" (B5) keep requiring a real test command.
 */
describe('verification commands count for B3 only (D49kl)', () => {
  it('recognises build and type-check commands, and rejects install, clean and run', () => {
    for (const command of [
      'dotnet build',
      'dotnet build src/App.csproj --no-restore',
      'dotnet msbuild App.sln',
      'msbuild App.sln /p:Configuration=Release',
      'cargo build',
      'cargo build --release',
      'cargo check --all-targets',
      'go build ./...',
      'go vet ./...',
      'npm run build',
      'npm run build:prod',
      'pnpm build',
      'pnpm --filter app build',
      'yarn run build',
      'bun run build',
      'tsc -b',
      'tsc --build',
      'tsc --noEmit',
      'npx tsc -b',
      'make',
      'make -j4',
      'make build',
      'cmake --build build --config Release',
      'ninja',
      'ninja -C build',
      'gradle build',
      './gradlew build',
      './gradlew :app:assembleRelease',
      'gradle assemble',
      'mvn -q compile',
      'mvn package',
      './mvnw verify',
      'git stash pop && dotnet build',
      'cd repo && tsc -b',
      'pytest -q',
    ]) {
      expect(isVerificationCommand(command), command).toBe(true);
    }
    for (const command of [
      'dotnet run',
      'dotnet run --project src/App.csproj',
      'dotnet restore',
      'dotnet add package Foo',
      'npm install',
      'npm install build-essential',
      'npm ci',
      'pnpm install',
      'yarn add typescript',
      'cargo install cargo-watch',
      'cargo fetch',
      'go install ./...',
      'go get example.com/x',
      'make install',
      'make uninstall',
      'make clean',
      'make distclean',
      'make clean build',
      'mvn install',
      'mvn clean',
      'gradle clean',
      'git status',
      'ls build',
      'echo build',
      'cat tsc.ini',
      '',
    ]) {
      expect(isVerificationCommand(command), command).toBe(false);
    }
    // Test runners did not regress: every test command is verification.
    for (const command of ['pytest', 'npm test', 'dotnet test', 'cargo test', 'go test ./...']) {
      expect(isVerificationCommand(command), command).toBe(true);
    }
  });

  it('tracks verification separately from tests', () => {
    const t = new CompletionTimeline();
    t.noteTool('write_file', { path: 'src/App.cs' }, true, 1000);
    t.noteTool('shell', { command: 'git status' }, true, 2000);
    expect(t.snapshot()).toEqual({
      lastSourceEditAt: 1000,
      testRunCount: 0,
      verifyRunCount: 0,
      toolCallCount: 2,
    });
    t.noteTool('shell', { command: 'dotnet build' }, true, 3000);
    expect(t.snapshot()).toEqual({
      lastSourceEditAt: 1000,
      testRunCount: 0,
      verifyRunCount: 1,
      lastVerifyAt: 3000,
      toolCallCount: 3,
    });
    t.noteTool('shell', { command: 'dotnet test' }, false, 4000);
    expect(t.snapshot()).toEqual({
      lastSourceEditAt: 1000,
      testRunCount: 1,
      lastTestRunAt: 4000,
      verifyRunCount: 2,
      lastVerifyAt: 4000,
      toolCallCount: 4,
    });
  });

  it('B3 is resolved by a build or type-check command after the last edit', () => {
    for (const command of ['dotnet build', 'cargo check', 'npm run build', 'tsc -b']) {
      const t = new CompletionTimeline();
      t.noteTool('write_file', { path: 'src/app.ts' }, true, 1000);
      t.noteTool('shell', { command }, true, 2000);
      expect(completionChecks({ timeline: t.snapshot() }), command).toEqual([]);
    }
  });

  it('B3 still fires when only unrelated shell commands ran after the edit', () => {
    const t = new CompletionTimeline();
    t.noteTool('write_file', { path: 'src/app.ts' }, true, 1000);
    t.noteTool('shell', { command: 'git status' }, true, 2000);
    t.noteTool('shell', { command: 'ls build' }, true, 3000);
    const flags = completionChecks({ timeline: t.snapshot() });
    expect(flags.map((f) => f.id)).toEqual(['B3']);
    expect(flags[0]!.message).toBe('No test or verification command ran after the last source edit.');
    expect(flags[0]!.evidence).toContain('test or verification commands run: 0');
  });

  it('B3 still fires when the build ran before the last edit', () => {
    const t = new CompletionTimeline();
    t.noteTool('shell', { command: 'dotnet build' }, true, 1000);
    t.noteTool('write_file', { path: 'src/App.cs' }, true, 2000);
    const flags = completionChecks({ timeline: t.snapshot() });
    expect(flags.map((f) => f.id)).toEqual(['B3']);
    expect(flags[0]!.evidence).toContain('last test or verification command at');
    expect(flags[0]!.evidence).toContain('test or verification commands run: 1');
  });

  it('B4 still fires when only a build ran and the answer says tests pass', () => {
    const t = new CompletionTimeline();
    t.noteTool('write_file', { path: 'src/App.cs' }, true, 1000);
    t.noteTool('shell', { command: 'dotnet build' }, true, 2000);
    const flags = completionChecks({ timeline: t.snapshot(), finalAnswer: 'All tests pass.' });
    // B3 is resolved by the build; B4 still requires a real test command.
    expect(flags.map((f) => f.id)).toEqual(['B4']);
    expect(flags[0]!.message).toBe(
      'The final answer says tests pass, but no test command ran in this run.',
    );
    expect(flags[0]!.evidence).toContain('test commands run: 0');
  });

  it('B5 still fires with zero tool calls even when verification is counted', () => {
    const t = new CompletionTimeline();
    const flags = completionChecks({
      timeline: t.snapshot(),
      finalAnswer: 'I ran the build and it succeeded.',
    });
    expect(flags.map((f) => f.id)).toEqual(['B5']);
    expect(t.snapshot()).toEqual({ testRunCount: 0, verifyRunCount: 0, toolCallCount: 0 });
  });
});
