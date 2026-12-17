/**
 * D49hd (2026-12-16): a philosopher learns when Plato compacts the
 * conversation mid-run.
 *
 * The digest carried only tool events and narration, so after a compaction a
 * philosopher's view silently diverged from the worker's memory. The host now
 * pushes a `note` digest entry when the loop emits `context-compacted`. This
 * runs a real Duo chat against the scripted model, forces compaction at the
 * next safe point, and reads the digest the stub was actually sent.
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

const NOTE =
  "Plato's earlier conversation was compacted into a summary; it may no longer remember earlier details.";

async function waitFor(predicate, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

try {
  writeFileSync(join(ROOT, 'ctx-a.txt'), 'a\n', 'utf8');
  writeFileSync(join(ROOT, 'ctx-b.txt'), 'b\n', 'utf8');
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
  // The first step holds its answer so the test can ask for a compaction
  // while the run is in flight.
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'ctx-a.txt' } }], delayMs: 800 },
      { calls: [{ tool: 'read_file', args: { path: 'ctx-b.txt' } }] },
      { text: 'Done.' },
    ],
    [],
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read both files.' });

  await waitFor(async () => {
    const log = (await readStubLog()).log.slice(logFrom);
    return log.some((e) => e.toolsOffered > 0);
  }, 'the worker request to reach the model');
  host.receive({ type: 'request-compact' });

  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the compacting run to finish',
    mark,
    30_000,
  );
  // D49hf: the done line is built AFTER in-flight checks settle, and names
  // their token spend.
  assert.match(String(done.text?.obs || ''), /tok$/);
  const logAfterDone = (await readStubLog()).log.slice(logFrom);
  assert.equal(
    logAfterDone.filter((e) => e.consumedStep === 'observer').length,
    3,
    'the live checks and the completion gate all answered before the run closed',
  );

  const observerCalls = logAfterDone
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(
    observerCalls.some((text) => text.includes(`[note] ${NOTE}`)),
    'a check after the compaction tells the philosopher that Plato compacted',
  );
  assert.ok(
    !observerCalls[0].includes(`[note] ${NOTE}`),
    'the note is added by the compaction, not present from the first check',
  );

  // D49he: each check is in the run record with the exact digest it judged.
  const records = readRuns();
  assert.equal(records.length, 1, 'one run record written');
  const checks = records[0].events.filter((e) => e.type === 'observer-check');
  assert.equal(checks.length, observerCalls.length, 'one record per check');
  assert.ok(
    checks.some((c) => c.digest.includes(`[note] ${NOTE}`)),
    'the run record keeps the exact digest including the compaction note',
  );
  assert.deepEqual(
    checks.map((c) => c.digest),
    observerCalls,
    'recorded digests are what the model was actually sent',
  );
  assert.ok(
    checks.every((c) => c.name === 'Aristotle' && c.model === 'stub:stub-model'),
    'each record names the philosopher and model',
  );
  assert.ok(
    checks.every((c) => c.inputTokens > 0 && c.outputTokens > 0),
    'each record carries the tokens that check spent',
  );

  console.log('philosopher context: compaction note reaches the digest and the run record');
} finally {
  stub.kill();
}
