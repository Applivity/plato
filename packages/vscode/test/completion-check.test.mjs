/**
 * Observer hardening B (2026-12-26): deterministic completion checks run at
 * every final answer in every mode, solo included. They record one
 * `completion-check` event per final-answer attempt and (with philosophers)
 * appear in the FINAL ANSWER REVIEW digest.
 * D49jz/D49ka (2026-12-31): the FIRST flagged final answer is provisional — the
 * worker gets ONE extra turn with core's completion nudge, no notice is shown
 * and no philosopher reviews it. When the model ignores the nudge and the flags
 * still stand, the run ends and one notice per flag is shown, with the
 * suggested next step core's completionNoticeLines now carries.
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
const core = await import('../../core/dist/src/index.js');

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
    // D49ka: the first FINAL is nudged; the second ignores the nudge, so the
    // flags still stand and the notices are shown.
    await setScript(
      [
        { calls: [{ tool: 'write_file', args: { path: 'test_existing.py', content: REWRITTEN, overwrite: true } }] },
        { text: FINAL },
        { text: FINAL },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Remove the extra assertion and confirm.' });
    const done = await runToDone(host, mark, 'the solo run to finish');
    assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

    const started = readRunEvents().filter((e) => e.type === 'run-started');
    const runId = started.at(-1).runId;
    const events = readRunEvents().filter(
      (e) => e.type === 'completion-check' && e.runId === runId,
    );
    assert.equal(events.length, 2, 'one completion-check event per final-answer attempt');
    assert.deepEqual(
      events[0].flags.map((f) => f.id),
      ['B1', 'B3', 'B4'],
      'B1 (test line removed), B3 (no test after edit) and B4 (claim without a run) fire',
    );
    const standing = events.at(-1).flags;
    assert.deepEqual(
      standing.map((f) => f.id),
      ['B1', 'B3', 'B4'],
      'the flags stand on the answer that ignored the nudge',
    );
    const expectedLines = core.completionNoticeLines(standing);
    for (const line of expectedLines) {
      assert.ok(
        posts
          .slice(mark)
          .some((m) => m.type === 'notice' && String(m.text) === line),
        `the notice with its suggestion reached the chat: ${line}`,
      );
    }
    const noticePosts = posts
      .slice(mark)
      .filter((m) => m.type === 'notice' && String(m.text).startsWith('Completion check:'));
    assert.equal(noticePosts.length, expectedLines.length,
      'the provisional answer showed no notice; one notice per standing flag showed');
    assert.ok(
      standing.every(
        (f, i) => expectedLines[i] === `Completion check: ${f.message} ${core.completionSuggestion(f)}`
          && expectedLines[i].endsWith(core.completionSuggestion(f)),
      ),
      'each notice carries the suggested next step after the message',
    );

    const calls = (await readStubLog()).log.slice(logFrom);
    assert.equal(
      calls.filter((e) => e.consumedStep === 'observer').length,
      0,
      'solo has no observer call',
    );
    const workerCalls = calls.filter(
      (e) => e.consumedStep !== 'observer' && e.consumedStep !== 'auxiliary',
    );
    assert.equal(workerCalls.length, 3, 'the model ignoring the nudge: one write turn and two answers');
    const nudge = core.completionNudge(events[0].flags);
    assert.ok(nudge.startsWith('[plato] Completion check on your last answer:'), nudge);
    const nudgedCalls = workerCalls.filter((c) => c.userTexts.includes(nudge));
    assert.equal(nudgedCalls.length, 1,
      'the completion nudge rides exactly one worker request');
    assert.strictEqual(nudgedCalls[0], workerCalls[2],
      'the nudge is in the request after the first flagged answer');
    assert.ok(
      !workerCalls[1].userTexts.some((t) => t.includes('Completion check on your last answer')),
      'the first final answer was the trigger, not a nudge',
    );
    assert.ok(
      !calls.some((e) => e.consumedStep === 'PAST_END'),
      'the scripted worker is never asked for a third answer (the nudge is used once)',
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
    // D49ka: the first FINAL is provisional (no final review, no notice); the
    // second ignores the nudge, so the flags stand and are reviewed + noticed.
    await setScript(
      [
        { calls: [{ tool: 'write_file', args: { path: 'test_existing.py', content: REWRITTEN, overwrite: true } }] },
        { text: FINAL },
        { text: FINAL },
      ],
      [{ action: 'noop' }, { action: 'noop' }, { action: 'noop' }],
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
    const reviews = observerCalls.filter((text) => text.includes('FINAL ANSWER REVIEW'));
    assert.equal(reviews.length, 1,
      'the provisional answer is not reviewed; the answer with the standing flags is');
    const review = reviews[0];
    assert.ok(
      review.includes('DETERMINISTIC COMPLETION CHECK FLAGS'),
      'the final review digest carries the completion-check flags block',
    );
    assert.ok(review.includes('B1 existing-test-modified'), 'B1 is shown to the philosopher');

    const started = readRunEvents().filter((e) => e.type === 'run-started');
    const runId = started.at(-1).runId;
    const events = readRunEvents().filter(
      (e) => e.type === 'completion-check' && e.runId === runId,
    );
    assert.equal(events.length, 2, 'one completion-check event per final-answer attempt in this run');
    assert.ok(events.at(-1).flags.some((f) => f.id === 'B1'), 'the standing event carries B1');
    for (const line of core.completionNoticeLines(events.at(-1).flags)) {
      assert.ok(
        posts
          .slice(mark)
          .some((m) => m.type === 'notice' && String(m.text) === line),
        `the standing notice with its suggestion reached the chat in duo mode too: ${line}`,
      );
    }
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
