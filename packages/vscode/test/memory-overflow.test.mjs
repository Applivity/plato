/**
 * 2026-12-19: Full results compaction, /compact <focus> and overflow warning.
 *
 * Proves:
 *   - a raw history over the model window surfaces the overflow warning in
 *     the memory state (visible in the popover) and is still sent without
 *     truncation on the next turn;
 *   - reload recomputes the same warning from the stored raw history.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { rawFoldPromptBudget } from '@applivity/plato-core';
import { rawRetainedBreakdown } from '../out/contextMemory.js';
import {
  ROOT,
  STATE,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  waitPost,
} from './host-harness.mjs';

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));

settings['plato.orchestration'] = 'solo';
settings['plato.memory.mode'] = 'full';
settings['plato.compaction.threshold'] = 0.5;
settings['plato.connections'][0].models = ['stub-model'];
settings['plato.connections'][0].allModels = ['stub-model'];
settings['plato.connections'][0].pool = [{ id: 'stub-model', maxContext: 12_000 }];
settings['plato.connections'][0].pooledAt = Date.now();

const WINDOW = 12_000;
const MARKER = 'OVERFLOW_MARKER_6a1b';
const HUGE = 'Z'.repeat(3000) + MARKER + 'W'.repeat(56_900);
writeFileSync(join(ROOT, 'huge.txt'), HUGE, 'utf8');

async function waitFor(predicate, what, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what);
    await settle(25);
  }
}

function rawKey() {
  const key = Object.keys(readState()).find((k) => /^plato\.chat\..+\.raw$/.test(k));
  assert.ok(key, 'a raw key is stored');
  return key;
}

function logKey() {
  const key = Object.keys(readState()).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(key, 'a log key is stored');
  return key;
}

async function memoryAfter(from, pred = () => true, label = 'memory state') {
  await waitFor(
    () => posts.some((m, i) => i >= from && m.type === 'memory' && pred(m)),
    label,
  );
  return posts.filter((m, i) => i >= from && m.type === 'memory' && pred(m)).at(-1);
}

async function ask(host, task, answer) {
  await setScript([{ text: answer }], []);
  const from = posts.length;
  host.receive({ type: 'ask', text: task });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run ' + task,
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();
  return done;
}

let failure = null;
try {
  const host = await startHost();
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'huge.txt' } }] },
      { text: 'Big read.' },
    ],
    [],
  );
  let from = posts.length;
  host.receive({ type: 'ask', text: 'Read huge.txt.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'huge tool run',
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle(300);

  /* 1. overflow warning in the memory state after the oversized raw run */
  const rawBefore = readState()[rawKey()];
  assert.ok(JSON.stringify(rawBefore).includes(MARKER), 'raw result saved');
  const overMem = await memoryAfter(
    from,
    (m) => typeof m.overflow === 'string' && m.overflow.length > 0,
    'overflow warning',
  );
  assert.ok(overMem.overflow.includes('Full results in this chat are about'), overMem.overflow);
  assert.ok(overMem.overflow.includes('without cutting them'), overMem.overflow);
  assert.ok(overMem.overflow.includes('Compact this chat'), overMem.overflow);
  assert.equal(overMem.mode, 'full');
  assert.equal(overMem.hasRaw, true);

  /* 2. next full request sends the raw tail without truncation */
  await ask(host, 'What did huge.txt say?', 'It was huge.');
  const replayReq = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(replayReq, 'replay request logged');
  const rawResult = replayReq.toolResults.find((r) => r.head.includes(MARKER));
  assert.ok(rawResult, 'raw result reached the model');
  assert.ok(rawResult.len > 55_000, 'the whole huge raw result is sent without truncation');
  const overflowStill = await memoryAfter(
    from,
    (m) => m.working === false && typeof m.overflow === 'string' && m.overflow.length > 0,
    'overflow still present after replay',
  );
  assert.ok(overflowStill.overflow.length > 0);

  /* 3. reload recomputes the same overflow warning from stored raw */
  from = posts.length;
  await startHost();
  const reloadedMem = await memoryAfter(
    from,
    (m) => typeof m.overflow === 'string' && m.overflow.length > 0,
    'overflow warning after reload',
  );
  assert.equal(reloadedMem.mode, 'full');
  assert.equal(reloadedMem.hasRaw, true);
  assert.ok(reloadedMem.overflow.includes('Full results in this chat are about'));
  assert.ok(reloadedMem.overflow.includes('without cutting them'));

  console.log('plato memory overflow: checks passed');

} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
