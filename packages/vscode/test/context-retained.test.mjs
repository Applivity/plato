/**
 * 2026-12-19: tool receipts, retained ring growth, live peak separation and
 * legacy/model-switch recomputation through the compiled host.
 *
 * Proves:
 *   - a finished tool row stores the provider call id and bounded excerpt;
 *   - the live tool message and the restored transcript show the digest only,
 *     never the excerpt;
 *   - the retained ring grows on the user row and again on the tool row;
 *   - D49ko: every chat runs Full results, so the ring follows the live full
 *     context (peak and retained total are the same figure below the cap);
 *   - a reload recomputes the same retained total from stored rows and inputs;
 *   - a legacy chat with rows and no snapshot computes fallback overhead and
 *     re-posts the recomputed ring when the model switches windows.
 */
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  FALLBACK_OVERHEAD_TOKENS,
} from '../out/contextMemory.js';
import {
  ROOT,
  STATE,
  posts,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));

// Two models with different advertised windows; both are fresh so a run does
// not replace the pool from the stub's /models (which advertises none).
settings['plato.connections'][0].models = ['stub-model', 'stub-other'];
settings['plato.connections'][0].allModels = ['stub-model', 'stub-other'];
settings['plato.connections'][0].pool = [
  { id: 'stub-model', maxContext: 100_000 },
  { id: 'stub-other', maxContext: 200_000 },
];
settings['plato.connections'][0].pooledAt = Date.now();

let failure = null;
try {
  writeFileSync(join(ROOT, 'big.txt'), 'LINE\n'.repeat(4000), 'utf8');
  const host = await startHost();
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'big.txt' } }] },
      { text: 'Read it.' },
    ],
    [],
  );
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read the big file now.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the tool run',
    mark,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();

  /* 1. tool row stores callId + bounded excerpt */
  const raw = readState();
  const logKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(logKey, 'the chat log is stored');
  const log = raw[logKey];
  const toolRow = log.find((e) => e.k === 'tool');
  assert.ok(toolRow, 'the tool row is stored');
  assert.match(String(toolRow.callId), /^call_\d+_0$/, 'the provider tool-use id is stored');
  assert.equal(typeof toolRow.excerpt, 'string', 'the bounded excerpt is stored');
  assert.ok(toolRow.excerpt.length > 0 && toolRow.excerpt.length <= 1000, 'excerpt is bounded');
  assert.ok(toolRow.excerpt.includes('LINE'), 'excerpt carries the result head');
  assert.ok(toolRow.digest && toolRow.digest.includes('big.txt'), 'digest is still stored');

  /* 2. the live tool message never carries the excerpt */
  const liveTool = posts
    .slice(mark)
    .find((m) => m.type === 'tool' && m.phase === 'done');
  assert.ok(liveTool, 'a live tool done message was posted');
  assert.equal('excerpt' in liveTool, false, 'the live tool message is digest-only');
  assert.ok(liveTool.digest.includes('big.txt'));

  /* 3. ring growth and live peak separation */
  const toolDoneAt = posts.findIndex((m, i) => i >= mark && m === liveTool);
  const beforeTool = posts
    .slice(mark, toolDoneAt)
    .filter((m) => m.type === 'context')
    .at(-1);
  assert.ok(beforeTool, 'context was posted before the tool result');
  const afterTool = posts
    .slice(toolDoneAt)
    .find((m) => m.type === 'context' && m.running === true);
  assert.ok(afterTool, 'context is updated while the run is still running');
  assert.equal(afterTool.running, true);
  assert.ok(afterTool.receipts > 0, 'the tool row fills the receipts bucket');
  // D49ko: every chat runs Full results. The retained ring follows the live
  // full context, so it grows once the tool result is in the retained raw
  // history (the live working-context peak and the retained total are the same
  // figure below the threshold cap).
  const runningAfterTool = posts
    .slice(toolDoneAt)
    .filter((m) => m.type === 'context' && m.running === true);
  assert.ok(
    runningAfterTool.some((m) => m.total > beforeTool.total),
    'the ring grows once the tool result fills the receipts bucket',
  );
  const duringAfter = runningAfterTool.at(-1);
  assert.ok(
    duringAfter.peak >= duringAfter.total,
    'the live peak is never below the retained total',
  );
  const idle = posts
    .slice(mark)
    .filter((m) => m.type === 'context' && m.running === false)
    .at(-1);
  assert.ok(idle, 'the run ends with an idle retained context');
  assert.ok(idle.total > beforeTool.total, 'the final reply row grows the retained ring');
  assert.equal(
    idle.peak,
    Math.max(...posts.slice(mark).filter((m) => m.type === 'context').map((m) => m.peak ?? 0)),
    'the idle peak is the highest live context this run reached',
  );
  assert.ok(
    idle.total === idle.peak || idle.total === duringAfter.total,
    'full results: the retained ring follows the live full total (capped at the threshold)',
  );

  /* 4. reload recomputes the same retained figure and strips the excerpt */
  const mark2 = posts.length;
  await startHost();
  const restored = posts.slice(mark2).find((m) => m.type === 'restore');
  assert.ok(restored, 'the reload posted its restore');
  assert.equal(restored.context.total, idle.total, 'reload recomputes the same retained total');
  assert.equal(restored.context.overhead, idle.overhead, 'reload keeps measured overhead');
  const restoredTool = restored.log.find((e) => e.k === 'tool');
  assert.ok(restoredTool, 'the restored transcript still has its tool row');
  assert.equal('excerpt' in restoredTool, false, 'the restored transcript never carries the excerpt');
  assert.ok(restoredTool.digest.includes('big.txt'));
  assert.equal(
    JSON.stringify(restored.log).includes('LINE'),
    false,
    'no excerpt text reaches the page transcript',
  );

  /* 5. legacy chat with rows but no snapshot, plus a model switch */
  await settle();
  const raw2 = readState();
  for (const k of Object.keys(raw2)) {
    if (/^plato\.chat\..+\.context$/.test(k)) delete raw2[k];
  }
  writeFileSync(stateFile, JSON.stringify(raw2));
  const mark3 = posts.length;
  const host3 = await startHost();
  const legacy = posts.slice(mark3).find((m) => m.type === 'restore');
  assert.ok(legacy?.context, 'the legacy chat gets computed context on open');
  assert.equal(legacy.context.overhead, FALLBACK_OVERHEAD_TOKENS, 'legacy uses fallback overhead');
  assert.ok(legacy.context.total > FALLBACK_OVERHEAD_TOKENS, 'legacy shows a number');
  assert.equal(legacy.context.maxContext, 100_000, 'the first model window is known');
  const legacyTotal = legacy.context.total;

  const switchMark = posts.length;
  host3.receive({ type: 'model', value: 'stub:stub-other' });
  const switched = await waitPost(
    (m) => m.type === 'context' && m.maxContext === 200_000,
    'the recomputed legacy context after a model switch',
    switchMark,
  );
  assert.equal(switched.total, legacyTotal, 'model switch recomputes the same retained total');

  console.log('context retained: 29 checks passed');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}
if (failure !== null) throw failure;
