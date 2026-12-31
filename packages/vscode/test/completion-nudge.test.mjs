/**
 * D49ka (Core D49jz): the completion-check nudge, observed through the real
 * host and the prompt the model actually received.
 *
 * The first final answer that trips a completion-check flag is provisional:
 * the host returns core's completionNudge from finalAnswerReview, the loop
 * pushes it as a user message and continues the run with ONE extra worker
 * turn. No notice is shown for the provisional answer and no philosopher
 * reviews it. If the extra turn leaves the flags standing (or the model
 * ignores the nudge), the run ends as before, the notices carry core's
 * suggested next step, and the nudge is never used a second time.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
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

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));

/** Run one ask to its done line; returns the run's stub log slice and runId. */
async function runAsk(host, text) {
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run finish for ' + text,
    mark,
    60_000,
  );
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);
  await settle(250);
  const runId = readRunEvents().filter((e) => e.type === 'run-started').at(-1).runId;
  const log = (await readStubLog()).log.slice(logFrom);
  return {
    done,
    mark,
    runId,
    log,
    worker: log.filter((e) => e.toolsOffered > 0),
    events: readRunEvents().filter(
      (e) => e.type === 'completion-check' && e.runId === runId,
    ),
    donePosts: posts.slice(mark),
  };
}

const completionNotices = (list) =>
  list.filter((m) => m.type === 'notice' && String(m.text).startsWith('Completion check:'));

settings['plato.orchestration'] = 'solo';
settings['plato.secrets.protect'] = [];

let failure = null;
try {
  writeFileSync(join(ROOT, 'note.txt'), 'a stable note\n', 'utf8');
  const host = await startHost();

  /* (a) The nudge resolves the flag: the extra turn verifies, no notice. */
  await setScript(
    [
      // Zero tool calls and a claim that something ran: B5.
      { text: 'I ran the build and it succeeded.' },
      // The nudge turn: one real tool call...
      { calls: [{ tool: 'read_file', args: { path: 'note.txt' } }] },
      // ...then a clean final answer that claims nothing.
      { text: 'The note is there. I made no changes.' },
    ],
    [],
  );
  const a = await runAsk(host, 'check the build');
  assert.equal(a.events.length, 2, 'one completion-check event per final-answer attempt');
  assert.deepEqual(a.events[0].flags.map((f) => f.id), ['B5'],
    'the first (provisional) answer trips B5');
  assert.deepEqual(a.events[1].flags, [], 'the answer after the nudge is clean');
  assert.equal(a.worker.length, 3, 'the run continues with one extra worker turn');
  const nudgeA = core.completionNudge(a.events[0].flags);
  assert.ok(nudgeA.startsWith('[plato] Completion check on your last answer:'), nudgeA);
  assert.ok(a.worker[1].userTexts.includes(nudgeA),
    'the next request the stub received carries the completion nudge text');
  assert.strictEqual(a.worker[1].userTexts.at(-1), nudgeA,
    'the nudge is the newest user message of that request');
  assert.equal(a.worker[2].userTexts.filter((t) => t === nudgeA).length, 1,
    'the extra turn adds no second nudge: it stays in the history once');
  assert.equal(completionNotices(a.donePosts).length, 0,
    'a flag resolved by the extra turn shows no Completion check notice');
  assert.equal(a.log.filter((e) => e.consumedStep === 'PAST_END').length, 0,
    'no extra turn beyond the one nudge');

  /* (b) The model ignores the nudge: the notice is posted with the suggestion. */
  await setScript(
    [
      { text: 'All tests pass.' },
      { text: 'All tests pass.' },
    ],
    [],
  );
  const b = await runAsk(host, 'confirm the tests');
  assert.equal(b.events.length, 2, 'two final-answer attempts were checked');
  assert.deepEqual(b.events[0].flags.map((f) => f.id), ['B4'],
    'the first answer trips B4 (claims tests pass, no test command ran)');
  const standing = b.events[1].flags;
  assert.deepEqual(standing.map((f) => f.id), ['B4'],
    'the flags still stand on the answer that ignored the nudge');
  const expected = core.completionNoticeLines(standing);
  assert.equal(expected.length, 1);
  assert.ok(expected[0].endsWith('Run the tests, or correct the claim.'), expected[0]);
  const shown = completionNotices(b.donePosts);
  assert.deepEqual(shown.map((m) => m.text), expected,
    'the notice posted carries the message and the suggested next step');
  assert.equal(b.worker.length, 2,
    '(c) the nudge is used at most once per run: the second flagged answer ends the run');
  const nudgeB = core.completionNudge(b.events[0].flags);
  const carriers = b.worker.filter((w) => w.userTexts.includes(nudgeB));
  assert.equal(carriers.length, 1, '(c) the nudge text rides exactly one worker request');
  assert.strictEqual(carriers[0], b.worker[1], 'and that is the turn right after the first answer');
  assert.equal(b.log.filter((e) => e.consumedStep === 'PAST_END').length, 0,
    '(c) the worker is never asked for a third answer');
  assert.ok(b.done.text && b.done.text.secs >= 1, 'the run ended cleanly with a done line');
} catch (error) {
  failure = error;
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log('completion nudge: resolved by the extra turn, or noticed once with the suggestion');
process.exit(0);
