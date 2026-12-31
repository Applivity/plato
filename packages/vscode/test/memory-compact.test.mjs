/**
 * 2026-12-19: Full results `/compact <focus>` folds the exact raw history.
 *
 * Proves:
 *   - the summariser prompt receives the user's focus and bounds a huge raw
 *     transcript inside its prompt budget (raw history itself is not cut);
 *   - the persisted raw history is replaced by the summary block plus the
 *     kept tail, the compact row is appended to the log and transcript rows
 *     stay;
 *   - the ring follows the folded raw history and the overflow warning
 *     clears when the tail fits the window again.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { rawFoldPromptBudget } from '@applivity/plato-core';
import { rawRetainedBreakdown } from '../out/contextMemory.js';
import {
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

const WINDOW = 50_000;
settings['plato.orchestration'] = 'solo';
settings['plato.compaction.threshold'] = 0.8;
settings['plato.connections'][0].models = ['stub-model'];
settings['plato.connections'][0].allModels = ['stub-model'];
settings['plato.connections'][0].pool = [{ id: 'stub-model', maxContext: WINDOW }];
settings['plato.connections'][0].pooledAt = Date.now();

const BIG_ANSWER = 'OLD_ANSWER_MARKER_8e2f' + 'Q'.repeat(60_000);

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
  await ask(host, 'Old question.', BIG_ANSWER);
  await ask(host, 'Keep question.', 'Keep answer.');
  const stateBefore = readState();
  const rawBefore = stateBefore[rawKey()];
  assert.ok(JSON.stringify(rawBefore).includes('OLD_ANSWER_MARKER_8e2f'), 'old raw answer stored');
  assert.equal(stateBefore[logKey()].filter((e) => e.k === 'compact').length, 0, 'no fold yet');
  const beforeMem = await memoryAfter(0, (m) => m.working === false, 'memory before fold');
  assert.equal(beforeMem.overflow, null, 'under-threshold raw history has no overflow warning');
  const beforeRing = posts
    .filter((m) => m.type === 'context' && m.running === false)
    .at(-1);
  assert.ok(beforeRing, 'idle ring before fold');

  const mark = posts.length;
  host.receive({ type: 'slash-run', id: 'compact', text: 'focusword' });
  const foldNotice = await waitPost(
    (m) => m.type === 'notice' && String(m.text).startsWith('Summary added for'),
    'compact notice',
    mark,
    30_000,
  );
  await settle(300);
  assert.equal(
    foldNotice.text,
    'Summary added for 2 earlier messages, as you asked. Nothing was removed from the transcript.',
  );

  const sumReq = (await readStubLog()).log.find(
    (e) =>
      e.toolsOffered === 0 &&
      Array.isArray(e.userTexts) &&
      e.userTexts.some((t) => t.includes('focusword')),
  );
  assert.ok(sumReq, 'the summariser received the user focus');
  const prompt = sumReq.userTexts.join('\n');
  assert.ok(prompt.includes('[the user asked the summary to keep]\nfocusword'), 'focus is in the summariser prompt');
  assert.ok(prompt.includes('[clipped to bound this summary prompt'), 'huge covered transcript is bounded in the prompt');
  assert.ok(
    prompt.length <= rawFoldPromptBudget(WINDOW) * 4,
    'the summariser prompt stays within its token ceiling',
  );

  const stateAfter = readState();
  const rawAfter = stateAfter[rawKey()];
  assert.ok(Array.isArray(rawAfter) && rawAfter.length < rawBefore.length, 'raw history is folded smaller');
  const rawText = JSON.stringify(rawAfter);
  assert.ok(rawText.includes('[Summary of the earlier conversation]'), 'raw history carries the summary block');
  assert.equal(rawText.includes('OLD_ANSWER_MARKER_8e2f'), false, 'covered old raw answer is gone');
  const logAfter = stateAfter[logKey()];
  const compactRow = logAfter.find((e) => e.k === 'compact');
  assert.ok(compactRow, 'the compact summary row is written to the log');
  assert.ok(rawText.includes(compactRow.text), 'the summary block carries the compact row text');
  assert.ok(logAfter.some((e) => e.k === 'msg' && e.text === 'Old question.'), 'transcript rows are kept');
  assert.ok(
    posts.slice(mark).some((m) => m.type === 'restore'),
    'the page receives the fold restore',
  );

  const afterMem = await memoryAfter(mark, (m) => m.working === false, 'memory after fold');
  assert.equal(afterMem.overflow, null, 'the folded raw history has no overflow warning');
  assert.equal(afterMem.hasRaw, true);
  const ringAfter = posts
    .slice(mark)
    .filter((m) => m.type === 'context' && m.running === false)
    .at(-1);
  assert.ok(ringAfter, 'idle ring after fold');
  assert.ok(ringAfter.total < beforeRing.total, 'the ring drops after the full fold');
  const snap = stateAfter[logKey().replace(/\.log$/, '.context')];
  const expected = rawRetainedBreakdown(rawAfter, {
    overhead: snap.overhead,
    basePrompt: snap.basePrompt,
    toolDefs: snap.toolDefs,
    maxContext: ringAfter.maxContext,
    threshold: 0.8,
  });
  assert.equal(ringAfter.total, expected.total, 'the ring follows the folded raw history');

  /* 4. D49ko: the Full -> Short switch UI is gone. A later turn replays the
     folded raw history: the summary block plus the kept tail, never the
     covered old answer. */
  await ask(host, 'After fold?', 'After fold answer.');
  const reqAfter = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(reqAfter, 'the turn after the fold reached the model');
  const saidAfter = reqAfter.userTexts.join('\n');
  assert.ok(
    saidAfter.includes('[Summary of the earlier conversation]'),
    'the next turn replays the summary block of the folded raw history',
  );
  assert.ok(saidAfter.includes('Keep question.'), 'and the kept tail');
  assert.equal(
    saidAfter.includes('OLD_ANSWER_MARKER_8e2f'),
    false,
    'the covered old answer stays folded away',
  );

  console.log('plato memory compact: checks passed');
} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
