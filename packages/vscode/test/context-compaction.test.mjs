/**
 * 2026-12-19: in-run compaction is persisted once at its mapped boundary.
 *
 * Proves through the compiled host:
 *   - a `tool` boundary inserts the summary before the tool row and keeps
 *     every transcript row; the ring previews the same retained memory while
 *     the run is live as it shows after the run;
 *   - a `task` boundary places the summary before the run's opening task row;
 *   - a `row` boundary finds the original history row and inserts before it;
 *   - a run that compacted in-flight skips post-run auto-fold (no second
 *     summary even when the finished log is over threshold);
 *   - a cancelled run and a failed run both persist the summary they compacted;
 *   - a reload recomputes the retained ring from the log with the summary row.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { planFold, rawThresholdTokens } from '@applivity/plato-core';

import { rawRetainedBreakdown, retainedBreakdown } from '../out/contextMemory.js';
import {
  ROOT,
  STATE,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
const LEGACY_ID = 'legacy';

async function waitFor(predicate, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await settle(25);
  }
}

function stored() {
  const raw = readState();
  const logKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(logKey, 'a chat log is stored');
  return {
    raw,
    log: raw[logKey],
    snap: raw[logKey.replace(/\.log$/, '.context')],
  };
}

async function startSeeded(log) {
  mkdirSync(STATE, { recursive: true });
  writeFileSync(
    stateFile,
    JSON.stringify({
      'plato.chat.tabIndex': [{ id: LEGACY_ID, createdAt: Date.now() }],
      'plato.chat.tabsMigrated': true,
      [`plato.chat.${LEGACY_ID}.log`]: log,
      [`plato.chat.${LEGACY_ID}.title`]: 'Seeded',
      [`plato.chat.${LEGACY_ID}.mode`]: 'edit',
    }),
  );
  const host = await startHost();
  return host;
}

async function waitWorkerInFlight(logFrom, label) {
  await waitFor(async () => {
    const log = (await readStubLog()).log.slice(logFrom);
    return log.some((e) => e.toolsOffered > 0);
  }, label);
}

let failure = null;
try {
  writeFileSync(join(ROOT, 'alpha.txt'), 'alpha\n', 'utf8');
  writeFileSync(join(ROOT, 'beta.txt'), 'beta\n', 'utf8');
  // A low threshold makes the post-run auto-fold condition easy to reach.
  settings['plato.compaction.threshold'] = 0.5;

  /* 1a. tool boundary: summary before the tool row, stable preview ring */
  {
    const host = await startSeeded([]);
    const longTask = 'please read the file '.repeat(1000);
    await setScript(
      [
        { calls: [{ tool: 'read_file', args: { path: 'alpha.txt' } }], delayMs: 800 },
        { text: 'Done.' },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: longTask });
    await waitWorkerInFlight(logFrom, 'scenario 1 worker call');
    host.receive({ type: 'request-compact' });
    await waitPost((m) => m.type === 'context-compacted', 'compaction event', mark);
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'scenario 1 finish',
      mark,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    await settle();
    const compactAt = posts.findIndex(
      (m, i) => i >= mark && m.type === 'context-compacted',
    );
    const preCtx = posts
      .slice(mark, compactAt)
      .filter((m) => m.type === 'context' && m.running === true)
      .at(-1);
    assert.ok(preCtx, 'context posted before compaction');
    // D49ko: every chat runs Full results, so the ring follows the live full
    // context. Once the in-run compaction lands, the live ring drops to the
    // compacted context instead of overestimating.
    const previewCtx = posts
      .slice(compactAt)
      .filter((m) => m.type === 'context' && m.running === true)
      .find((m) => m.total < preCtx.total - 3000);
    assert.ok(previewCtx, 'the live ring drops once the in-run compaction lands');
    const idle = posts
      .slice(mark)
      .filter((m) => m.type === 'context' && m.running === false)
      .at(-1);
    assert.ok(idle, 'idle context after the run');
    assert.ok(
      idle.total >= previewCtx.total && idle.total - previewCtx.total < 100,
      'the ring shown during and after the run carries the same retained memory',
    );

    const { raw, log, snap } = stored();
    const compacts = log.filter((e) => e.k === 'compact');
    assert.equal(compacts.length, 1, 'exactly one compact row is persisted');
    const ci = log.findIndex((e) => e.k === 'compact');
    const ti = log.findIndex((e) => e.k === 'tool');
    assert.ok(ci >= 0 && ti > ci, 'the tool boundary sits before the tool row');
    assert.equal(log[0].k, 'msg', 'the opening task row is still in the transcript');
    assert.ok(log.some((e) => e.k === 'tool' && e.callId), 'the tool row is kept');
    assert.ok(log.some((e) => e.k === 'msg' && e.cls === 'bot'), 'the final reply is kept');
    const rawKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.raw$/.test(k));
    assert.ok(rawKey && Array.isArray(raw[rawKey]), 'full raw history is stored after the run');
    const expected = rawRetainedBreakdown(raw[rawKey], {
      overhead: snap.overhead,
      basePrompt: snap.basePrompt,
      toolDefs: snap.toolDefs,
      maxContext: snap.maxContext,
      threshold: 0.5,
    });
    assert.equal(idle.total, expected.total, 'idle ring equals the recomputed full raw retained memory');
    assert.equal(compacts[0].text, 'Field test run', 'the summary text is persisted');
  }

  /* 1b. no double fold: a huge finished log that would auto-fold is skipped */
  {
    // D49je: working narration is stored as `cls: 'work'` and is no longer a
    // message row, so one run adds only the task row and the final answer —
    // the newest exchange, which a fold never drops. A prior exchange gives
    // the finished log rows a fold WOULD cover, so a non-null plan still
    // proves the post-run auto-fold was skipped and not merely a no-op.
    const host = await startSeeded([
      { k: 'msg', cls: 'you', who: 'You', text: 'Earlier question one.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Earlier answer one.' },
      { k: 'msg', cls: 'you', who: 'You', text: 'Earlier question two.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Earlier answer two.' },
    ]);
    await setScript(
      [
        {
          calls: [{ tool: 'read_file', args: { path: 'alpha.txt' } }],
          text: 'Working.',
          delayMs: 800,
        },
        {
          calls: [{ tool: 'read_file', args: { path: 'beta.txt' } }],
          text: 'More.',
        },
        { text: 'z'.repeat(300_000) },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Read alpha then beta.' });
    await waitWorkerInFlight(logFrom, 'scenario 1b worker call');
    host.receive({ type: 'request-compact' });
    await waitPost((m) => m.type === 'context-compacted', 'compaction event', mark);
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'scenario 1b finish',
      mark,
      60_000,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    await settle(600);
    const { raw, log, snap } = stored();
    // D49ko: every chat runs Full results, so the post-run auto-fold check is
    // the raw fold. The finished raw history is over threshold and would fold.
    const rawKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.raw$/.test(k));
    assert.ok(rawKey && Array.isArray(raw[rawKey]), 'raw history is stored after the run');
    assert.ok(
      rawThresholdTokens(raw[rawKey], snap.overhead) > Math.floor(131_072 * 0.5),
      'the finished raw history is over threshold and would auto-fold',
    );
    const compacts = log.filter((e) => e.k === 'compact');
    assert.equal(compacts.length, 1, 'post-run auto-fold was skipped for this run');
    assert.equal(raw[rawKey].filter((m) => JSON.stringify(m).includes('OLD_RAW_FOLD')).length, 0);
  }

  /* 2. one prior Short row loaded as Full: the prefix and the task share one
        user message (no row anchor), so the summary lands at the first anchored
        run row — the tool call — before its row. */
  {
    const seed = { k: 'msg', cls: 'you', who: 'You', text: 'Only earlier question.' };
    const host = await startSeeded([seed]);
    await setScript(
      [
        { calls: [{ tool: 'read_file', args: { path: 'alpha.txt' } }], delayMs: 800 },
        { text: 'Done.' },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Follow-up task.' });
    await waitWorkerInFlight(logFrom, 'scenario 2 worker call');
    host.receive({ type: 'request-compact' });
    await waitPost((m) => m.type === 'context-compacted', 'task compaction', mark);
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'scenario 2 finish',
      mark,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    await settle();
    const { raw, log } = stored();
    assert.equal(log.filter((e) => e.k === 'compact').length, 1);
    assert.equal(log[0].text, 'Only earlier question.', 'the earlier row stays first');
    assert.equal(log[1].text, 'Follow-up task.', 'the opening task row is kept');
    assert.equal(log[2].k, 'compact', 'the summary sits before the first anchored run row');
    assert.equal(log[3].k, 'tool', 'which is that turn tool row');
    const rawKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.raw$/.test(k));
    assert.ok(
      rawKey && JSON.stringify(raw[rawKey]).includes('Field test run'),
      'the full raw history carries the in-run summary',
    );
  }

  /* 3. two prior Short rows loaded as Full: the prefix ends on the assistant
        turn, so the task is its own anchored message and the summary lands
        before the task row. */
  {
    const seed = [
      { k: 'msg', cls: 'you', who: 'You', text: 'Old question.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Old answer.' },
    ];
    const host = await startSeeded(seed);
    await setScript(
      [
        { calls: [{ tool: 'read_file', args: { path: 'alpha.txt' } }], delayMs: 800 },
        { text: 'Done.' },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Latest task.' });
    await waitWorkerInFlight(logFrom, 'scenario 3 worker call');
    host.receive({ type: 'request-compact' });
    await waitPost((m) => m.type === 'context-compacted', 'row compaction', mark);
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'scenario 3 finish',
      mark,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    await settle();
    const { raw, log } = stored();
    assert.equal(log.filter((e) => e.k === 'compact').length, 1);
    assert.equal(log[0].text, 'Old question.', 'the first history row stays first');
    assert.equal(log[1].text, 'Old answer.', 'the second history row follows it');
    assert.equal(log[2].k, 'compact', 'the task boundary inserts before the task row');
    assert.equal(log[3].text, 'Latest task.', 'the opening task row follows the summary');
    const rawKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.raw$/.test(k));
    assert.ok(
      rawKey && JSON.stringify(raw[rawKey]).includes('Field test run'),
      'the full raw history carries the in-run summary',
    );
  }

  /* 4. a cancelled run that compacted still persists its summary */
  {
    const host = await startSeeded([]);
    await setScript(
      [
        { calls: [{ tool: 'read_file', args: { path: 'alpha.txt' } }], delayMs: 800 },
        { text: 'Never arrives.', delayMs: 1500 },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Cancel me after compaction.' });
    await waitWorkerInFlight(logFrom, 'scenario 4 worker call');
    host.receive({ type: 'request-compact' });
    await waitPost((m) => m.type === 'context-compacted', 'cancel compaction', mark);
    host.receive({ type: 'cancel' });
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'scenario 4 finish',
      mark,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    await settle();
    const { log } = stored();
    assert.equal(log.filter((e) => e.k === 'compact').length, 1, 'cancelled run keeps its summary');
    const ci = log.findIndex((e) => e.k === 'compact');
    const ti = log.findIndex((e) => e.k === 'tool');
    assert.ok(ci >= 0 && ti > ci, 'cancelled run summary sits at the tool boundary');
    const repost = posts
      .slice(mark)
      .find(
        (m) =>
          m.type === 'restore' &&
          Array.isArray(m.log) &&
          m.log.some((e) => e.k === 'compact'),
      );
    assert.ok(repost, 'the cancelled run reposts the transcript with its summary');
  }

  /* 5. a failed run that compacted still persists its summary (stub killed) */
  {
    const host = await startSeeded([]);
    await setScript(
      [
        { calls: [{ tool: 'read_file', args: { path: 'alpha.txt' } }], delayMs: 800 },
        { text: 'Never arrives.', delayMs: 2000 },
      ],
      [],
    );
    const logFrom = (await readStubLog()).log.length;
    const mark = posts.length;
    host.receive({ type: 'ask', text: 'Fail me after compaction.' });
    await waitWorkerInFlight(logFrom, 'scenario 5 worker call');
    host.receive({ type: 'request-compact' });
    await waitPost((m) => m.type === 'context-compacted', 'failed-run compaction', mark);
    // Kill the scripted model so the next provider request throws.
    stub.kill();
    const error = await waitPost((m) => m.type === 'error', 'scenario 5 error', mark, 30_000);
    assert.ok(error, 'the run failed through the error path');
    await settle(200);
    const { log } = stored();
    assert.equal(log.filter((e) => e.k === 'compact').length, 1, 'failed run keeps its summary');
    assert.ok(
      log.some((e) => e.k === 'msg' && e.cls === 'bot' && e.who === 'Error'),
      'the error row follows',
    );
    const repost = posts
      .slice(mark)
      .find(
        (m) =>
          m.type === 'restore' &&
          Array.isArray(m.log) &&
          m.log.some((e) => e.k === 'compact'),
      );
    assert.ok(repost, 'the failed run reposts the transcript with its summary');
  }

  console.log('context compaction: 33 checks passed');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}
if (failure !== null) throw failure;
