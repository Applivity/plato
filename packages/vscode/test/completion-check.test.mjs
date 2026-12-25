/**
 * Observer hardening B (2026-12-26): deterministic completion checks run at
 * every final answer in every mode, solo included. They record one
 * `completion-check` event on the run, show one plain notice per flag under
 * the final answer, and (with philosophers) appear in the FINAL ANSWER REVIEW
 * digest. No extra model turn is added.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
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
const BASELINE = 'def test_one():\n    assert 1 == 1\n    assert True\n';
const REWRITTEN = 'def test_one():\n    assert True\n';
const FINAL = 'I fixed it. All tests pass.';

/**
 * Waits for the run to end, approving any write card on the way (overwriting a
 * tracked file in edit mode asks the person first).
 */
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
  assert.ok(hasGit, 'git is needed for the completion-check test');
  // A tracked pre-existing test file, committed before the run: rewriting it
  // and dropping a line is the B1 case.
  writeFileSync(join(ROOT, 'test_existing.py'), BASELINE);
  execFileSync('git', ['init', '-q'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ROOT });
  execFileSync('git', ['add', 'test_existing.py'], { cwd: ROOT });
  execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: ROOT });

  /* ---------------------------------------------------------- solo run */
  settings['plato.orchestration'] = 'solo';
  {
    const host = await startHost();
    await setScript(
      [
        { calls: [{ tool: 'write_file', args: { path: 'test_existing.py', content: REWRITTEN, overwrite: true } }] },
        { text: FINAL },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Remove the extra assertion and confirm.' });
    const done = await runToDone(host, mark, 'the solo run to finish');
    assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

    const events = readRunEvents().filter((e) => e.type === 'completion-check');
    assert.equal(events.length, 1, 'one completion-check event recorded for the solo run');
    assert.deepEqual(
      events[0].flags.map((f) => f.id),
      ['B1', 'B3', 'B4'],
      'B1 (test line removed), B3 (no test after edit) and B4 (claim without a run) fire',
    );
    const started = readRunEvents().filter((e) => e.type === 'run-started');
    assert.equal(
      events[0].runId,
      started.at(-1).runId,
      'the completion-check event names this run',
    );
    for (const flag of events[0].flags) {
      assert.ok(
        posts
          .slice(mark)
          .some(
            (m) =>
              m.type === 'notice' &&
              String(m.text) === `Completion check: ${flag.message}`,
          ),
        `the notice for ${flag.id} reached the chat`,
      );
    }
    const calls = (await readStubLog()).log.slice(logFrom);
    assert.equal(
      calls.filter((e) => e.consumedStep === 'observer').length,
      0,
      'solo has no observer call',
    );
    assert.equal(
      calls.filter(
        (e) => e.consumedStep !== 'observer' && e.consumedStep !== 'auxiliary',
      ).length,
      2,
      'solo adds no extra worker turn for the completion checks',
    );
    assert.ok(
      !calls.some((e) => e.consumedStep === 'PAST_END'),
      'the scripted worker is never asked for an extra turn',
    );
    await host.panel().disposeAsync();
  }

  /* ------------------------------------------- duo: flags in the digest */
  execFileSync('git', ['checkout', '--', 'test_existing.py'], { cwd: ROOT });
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
  {
    const host = await startHost();
    await setScript(
      [
        { calls: [{ tool: 'write_file', args: { path: 'test_existing.py', content: REWRITTEN, overwrite: true } }] },
        { text: FINAL },
      ],
      [{ action: 'noop' }, { action: 'noop' }],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Remove the extra assertion and confirm.' });
    const done = await runToDone(host, mark, 'the duo run to finish');
    assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

    const observerCalls = (await readStubLog()).log
      .slice(logFrom)
      .filter((e) => e.consumedStep === 'observer')
      .map((e) => e.userTexts.join('\n'));
    const review = observerCalls.find((text) => text.includes('FINAL ANSWER REVIEW'));
    assert.ok(review !== undefined, 'the final-answer review ran');
    assert.ok(
      review.includes('DETERMINISTIC COMPLETION CHECK FLAGS'),
      'the final review digest carries the completion-check flags block',
    );
    assert.ok(review.includes('B1 existing-test-modified'), 'B1 is shown to the philosopher');

    const events = readRunEvents().filter((e) => e.type === 'completion-check');
    assert.equal(events.length, 2, 'one completion-check event per run');
    assert.ok(events.at(-1).flags.some((f) => f.id === 'B1'), 'the event carries B1');
    assert.ok(
      posts
        .slice(mark)
        .some(
          (m) =>
            m.type === 'notice' &&
            String(m.text).startsWith('Completion check: Existing test file test_existing.py'),
        ),
      'the plain B1 notice reached the chat in duo mode too',
    );
    await host.panel().disposeAsync();
  }

  console.log('completion check: flags recorded and shown in solo and duo, handed to the final review');
} finally {
  stub.kill();
}
