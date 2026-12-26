/**
 * Digest provenance fix, host side (2026-12-26, A′ and D′): the run-start
 * changed-file facts ride on EVERY check (live and final), so the digest has
 * a CHANGED FILES block naming a new test file; an edit-tool call that
 * changed nothing is shown as such; and the observer-check event carries the
 * evidence manifest the audit reads.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  posts,
  readRunEvents,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;
const NEW_TEST = 'tests/test_new_feature.py';
const NEW_TEST_BODY = 'def test_new_feature():\n    assert True\n';

async function runToDone(host, from, label) {
  let cursor = from;
  for (;;) {
    const m = await waitPost(
      (p) => p.type === 'approval' || p.type === 'done' || p.type === 'error',
      label,
      cursor,
      30_000,
    );
    if (m.type === 'approval') {
      cursor = posts.lastIndexOf(m) + 1;
      host.receive({ type: 'approve', value: 'yes' });
      continue;
    }
    return m;
  }
}

try {
  assert.ok(hasGit, 'git is needed for the digest provenance test');
  writeFileSync(join(ROOT, 'src_existing.py'), 'value = 1\n');
  mkdirSync(join(ROOT, 'tests'), { recursive: true });
  // D49ht: a Python bytecode cache left untracked by a test run must never
  // appear in the observer's diff evidence or the manifest.
  mkdirSync(join(ROOT, '__pycache__'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ROOT });
  execFileSync('git', ['add', 'src_existing.py'], { cwd: ROOT });
  execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: ROOT });

  settings['plato.orchestration'] = 'duo';
  writeFileSync(
    join(PLATO_HOME, 'DUO.yaml'),
    [
      'philosopher:',
      '  persona: aristotle',
      '  name: Aristotle',
      '  model: stub:stub-model',
      '  color: violet',
      '  pause: false',
      '  cancel: false',
      '  maxInterventions: 5',
      '',
    ].join('\n'),
    'utf8',
  );
  const host = await startHost();
  await setScript(
    [
      {
        calls: [
          { tool: 'write_file', args: { path: NEW_TEST, content: NEW_TEST_BODY } },
        ],
      },
      {
        calls: [
          {
            tool: 'write_file',
            args: {
              path: '__pycache__/noise.cpython-312.pyc',
              content: 'bytecode-noise\n',
            },
          },
        ],
      },
      {
        calls: [
          {
            tool: 'apply_diff',
            args: {
              path: 'src_existing.py',
              diffs: [{ search: 'value = 1', replace: 'value = 1' }],
            },
          },
        ],
      },
      { text: 'Done. All tests pass.' },
    ],
    Array.from({ length: 12 }, () => ({ action: 'noop' })),
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Add a test for the new feature and tidy src_existing.py.' });
  const done = await runToDone(host, mark, 'the provenance run to finish');
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const calls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(calls.length >= 3, 'live checks and the final review ran');

  const NEW_LINE = `- ${NEW_TEST}: NEW test file added in this run (+2 -0)`;
  // A′: the live check right after the new test file carries the block.
  const liveNew = calls.find(
    (text) =>
      text.includes('CHANGED FILES SINCE RUN START (from the baseline; tests first):') &&
      text.includes(NEW_LINE),
  );
  assert.ok(liveNew !== undefined, 'a live check digest names the new test file');
  // A′: the FINAL ANSWER REVIEW digest carries it too.
  const finalCall = calls.find((text) => text.includes('FINAL ANSWER REVIEW'));
  assert.ok(finalCall !== undefined, 'the final-answer review ran');
  assert.ok(
    finalCall.includes(NEW_LINE),
    'the final review digest names the new test file as added in this run',
  );
  // A′ no-op: the identical apply_diff is named as a call that changed nothing.
  const noopCall = calls.find(
    (text) =>
      text.includes('EDIT-TOOL CALLS THAT CHANGED NOTHING (no change applied):') &&
      text.includes('- apply_diff src_existing.py: no change applied'),
  );
  assert.ok(noopCall !== undefined, 'the no-op apply_diff is shown as changing nothing');

  // D′: the run record's observer-check events carry the evidence manifest.
  const checks = readRunEvents().filter((e) => e.type === 'observer-check');
  assert.ok(checks.length >= 3, 'observer-check events are recorded');
  const withFiles = checks.filter(
    (e) =>
      Array.isArray(e.evidence?.changedFiles) &&
      e.evidence.changedFiles.some(
        (f) => f.path === NEW_TEST && f.status === 'added',
      ),
  );
  assert.equal(
    withFiles.length,
    checks.length,
    'every recorded check names the changed files (path and status only)',
  );
  const withNoop = checks.filter((e) => (e.evidence?.noopEdits ?? 0) === 1);
  assert.ok(withNoop.length >= 1, 'the no-op edit count is in the manifest');
  assert.ok(
    checks.every((e) => Array.isArray(e.evidence?.diffFilesShown)),
    'every recorded check names the files shown in the diff excerpt',
  );
  const finalCheck = checks.find((e) => e.final === true);
  assert.ok(finalCheck !== undefined, 'a final-answer check is recorded');
  assert.equal(
    finalCheck.evidence?.flagsPrinted,
    true,
    'the manifest records that the flags block was printed on the final check',
  );
  assert.ok(
    checks
      .filter((e) => e.final !== true)
      .every((e) => e.evidence?.flagsPrinted === undefined),
    'live checks with no flag block omit flagsPrinted',
  );
  // D49ht (2026-12-26): the untracked __pycache__/.pyc file is in the
  // workspace, but no digest evidence block and no manifest names it.
  const CACHE_PATH = '__pycache__/noise.cpython-312.pyc';
  assert.ok(
    calls.every(
      (text) =>
        !text.includes(`${CACHE_PATH}:`) &&
        !text.includes('diff --git a/__pycache__') &&
        !text.includes(`UNTRACKED FILES (not in this diff): ${CACHE_PATH}`),
    ),
    'no bytecode cache path appears in the changed-files block, diff excerpt or untracked line',
  );
  assert.ok(
    calls.some((text) => text.includes(`- ${NEW_TEST}: NEW test file added`)),
    'the real source change is still shown beside the ignored cache',
  );
  assert.ok(
    checks.every((e) =>
      (e.evidence?.changedFiles ?? []).every(
        (f) => !f.path.includes('__pycache__') && !f.path.endsWith('.pyc'),
      ) &&
      (e.evidence?.diffFilesShown ?? []).every(
        (p) => !p.includes('__pycache__') && !p.endsWith('.pyc'),
      ),
    ),
    'the manifest names no bytecode cache path',
  );

  // The stored record digest still carries no evidence excerpts.
  assert.ok(
    checks.every((e) => !String(e.digest).includes('CHANGED FILES SINCE RUN START')),
    'the stored record digest keeps no evidence excerpts',
  );

  console.log('digest provenance: changed files and no-op edits reach the digest; manifest is recorded');
} finally {
  stub.kill();
}
