/**
 * Observer hardening A (2026-12-26): the final-answer review is never skipped
 * by the intervention budget. A philosopher that used every live intervention
 * still reviews the final answer, and at most one guidance from that review is
 * sent beyond the cap. Live checks keep the exhausted gate.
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
const FIRST = 'Run the failing test first.';
const LAST = 'The test you added contradicts the fix. Remove it.';
const FOLLOW_UP = 'Removed it. Done.';
const read = (n) => ({ calls: [{ tool: 'read_file', args: { path: `note${n}.txt` } }] });

try {
  writeFileSync(join(ROOT, 'note1.txt'), 'one\n', 'utf8');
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
      '  maxInterventions: 1',
      '',
    ].join('\n'),
    'utf8',
  );
  const host = await startHost();
  await setScript(
    [read(1), { text: FINAL }, { text: FOLLOW_UP }],
    [
      { action: 'guidance', message: FIRST }, // live check: uses the only budget slot
      { action: 'guidance', message: LAST }, // final-answer review: beyond the cap
    ],
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read the note and fix the bug.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the exhausted-budget run to finish',
    mark,
    30_000,
  );
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const log = (await readStubLog()).log.slice(logFrom);
  const reviews = log
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'))
    .filter((text) => text.includes('FINAL ANSWER REVIEW'));
  assert.ok(
    reviews.length >= 1,
    'the final-answer review ran although the philosopher was exhausted',
  );
  assert.ok(reviews[0].includes(FINAL), 'the review saw the final answer');

  const notices = posts.slice(mark).filter((m) => m.type === 'notice');
  assert.ok(
    notices.some((m) => String(m.text).includes(`guidance: ${LAST}`)),
    'the one beyond-cap final-review guidance reached the chat',
  );
  const workerCalls = log.filter((e) => e.consumedStep !== 'observer');
  assert.ok(
    workerCalls.some((e) =>
      e.userTexts.join('\n').includes(`[observer guidance] ${LAST}`),
    ),
    'the beyond-cap guidance was handed to the worker',
  );

  const records = readRuns();
  assert.equal(records.length, 1, 'one run record written');
  const checks = records[0].events.filter((e) => e.type === 'observer-check');
  const finalChecks = checks.filter((e) => e.final === true);
  assert.ok(finalChecks.length >= 1, 'a final-answer check was recorded');
  assert.equal(finalChecks[0].action, 'guidance');

  console.log('observer hardening A: final review runs when the budget is exhausted');
} finally {
  stub.kill();
}
