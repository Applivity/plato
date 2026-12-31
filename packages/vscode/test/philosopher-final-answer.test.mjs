/**
 * D49hi (2026-12-17): the completion gate. Before a run with philosophers is
 * reported complete, each philosopher reviews the coder's final answer against
 * the final working-tree diff and latest command output. Guidance from that
 * review continues the same run in a fresh worker turn.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  posts,
  readRuns,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

// D49ka: no 'tests pass' claim — a claim with no test run trips the B4 flag,
// which makes the first answer provisional (nudged, not reviewed).
const FINAL = 'I fixed the bug.';
const GUIDANCE = 'Run the failing test before you say it passes.';
const FOLLOW_UP = 'Verified. Done.';

try {
  writeFileSync(join(ROOT, 'gate-note.txt'), 'one\n', 'utf8');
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
      { calls: [{ tool: 'read_file', args: { path: 'gate-note.txt' } }] },
      { text: FINAL },
      { text: FOLLOW_UP },
    ],
    [
      { action: 'noop' }, // live check at turn 2
      { action: 'guidance', message: GUIDANCE }, // completion gate
      { action: 'noop' }, // live check at turn 3
      { action: 'noop' }, // completion gate after the follow-up
    ],
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read the note and fix the bug.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the completion-gate run to finish',
    mark,
    30_000,
  );
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const log = (await readStubLog()).log.slice(logFrom);
  const observerCalls = log
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(observerCalls.length >= 3, 'the gate ran after the first final answer');
  const gate = observerCalls.find((text) => text.includes('FINAL ANSWER REVIEW'));
  assert.ok(gate !== undefined, 'a final-answer review check ran');
  assert.ok(gate.includes(FINAL), 'the final answer text reached the gate');
  assert.match(gate, /TASK: Read the note and fix the bug\./, 'the gate sees the run task');
  assert.ok(
    gate.includes('[tool] read_file gate-note.txt done'),
    'the gate sees the run tool history',
  );
  assert.ok(
    posts.some(
      (m, i) =>
        i >= mark &&
        m.type === 'notice' &&
        String(m.text).includes(`guidance: ${GUIDANCE}`),
    ),
    'guidance from the completion gate reached the chat',
  );
  // The worker got a fresh turn after the gate's guidance and the final answer
  // in the run is the follow-up, not the earlier premature one.
  const workerCalls = log.filter((e) => e.consumedStep !== 'observer');
  assert.ok(
    workerCalls.some((e) => e.userTexts.join('\n').includes(`[observer guidance] ${GUIDANCE}`)),
    'the completion-gate guidance reached the worker',
  );

  const records = readRuns();
  assert.equal(records.length, 1, 'one run record written');
  const checks = records[0].events.filter((e) => e.type === 'observer-check');
  const finalChecks = checks.filter((e) => e.final === true);
  assert.equal(finalChecks.length, 2, 'one completion check per final answer');
  assert.equal(finalChecks[0].action, 'guidance');
  assert.equal(finalChecks[0].message, GUIDANCE);
  assert.ok(finalChecks[0].digest.includes('FINAL ANSWER REVIEW'));
  assert.ok(finalChecks[0].digest.includes(FINAL));
  assert.equal(finalChecks[1].action, 'noop');

  console.log('philosopher final-answer gate: reviews the answer, guides, and the run continues');
} finally {
  stub.kill();
}
