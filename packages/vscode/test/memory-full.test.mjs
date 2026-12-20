/**
 * 2026-12-19: Full results runtime through the compiled host.
 *
 * Proves:
 *   - a Full results run stores the exact canonical raw history in local
 *     workspaceState only, never in the row log, shared chat list, run
 *     records or any page message;
 *   - the next turn replays the exact raw tool result (a marker deep in the
 *     file beyond the Short notes excerpt);
 *   - Full -> Short deletes every raw storage key and later turns replay the
 *     short log only;
 *   - the ring follows the full raw history;
 *   - archiving moves raw history to the saved chat's own local key, keeps it
 *     out of the shared chat list, and resuming restores it;
 *   - a pending switch during a run applies after the reply: Full -> Short
 *     deletes and never saves that run's raw, Short -> Full starts raw with
 *     the next message, and switching back cancels the pending switch.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { rawRetainedBreakdown } from '../out/contextMemory.js';
import {
  ROOT,
  RUNS_DIR,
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
settings['plato.connections'][0].models = ['stub-model'];
settings['plato.connections'][0].allModels = ['stub-model'];
settings['plato.connections'][0].pool = [{ id: 'stub-model', maxContext: 200_000 }];
settings['plato.connections'][0].pooledAt = Date.now();

const MARKER = 'UNIQUE_RAW_MARKER_9f3a';
const MARKER2 = 'SAVED_CHAT_RAW_MARKER_7c2d';
writeFileSync(
  join(ROOT, 'raw.txt'),
  'A'.repeat(3000) + MARKER + 'B'.repeat(2000),
  'utf8',
);
writeFileSync(
  join(ROOT, 'saved.txt'),
  'C'.repeat(3000) + MARKER2 + 'D'.repeat(2000),
  'utf8',
);

async function waitFor(predicate, what, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what);
    await settle(25);
  }
}

function logKey() {
  const raw = readState();
  const key = Object.keys(raw).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(key, 'a chat log is stored');
  return key;
}

function rawKeys(state = readState()) {
  return Object.keys(state).filter(
    (k) => /^plato\.chat\..+\.raw$/.test(k) || /^plato\.chatMemory\./.test(k),
  );
}

function withoutRaw(state) {
  const copy = { ...state };
  for (const k of rawKeys(copy)) delete copy[k];
  return copy;
}

function runRecordText() {
  if (!existsSync(RUNS_DIR)) return '';
  return readdirSync(RUNS_DIR)
    .filter((n) => n.endsWith('.jsonl'))
    .map((n) => readFileSync(join(RUNS_DIR, n), 'utf8'))
    .join('\n');
}

async function memoryAfter(from, pred = () => true, label = 'memory state') {
  await waitFor(
    () => posts.some((m, i) => i >= from && m.type === 'memory' && pred(m)),
    label,
  );
  return posts.filter((m, i) => i >= from && m.type === 'memory' && pred(m)).at(-1);
}

async function askWithTool(host, task, path, answer) {
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path } }] },
      { text: answer },
    ],
    [],
  );
  const from = posts.length;
  host.receive({ type: 'ask', text: task });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'tool run ' + task,
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();
  return from;
}

async function ask(host, task, answer, from = posts.length) {
  await setScript([{ text: answer }], []);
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

async function waitInFlight(label) {
  await waitFor(async () => {
    const log = (await readStubLog()).log;
    return log.some((e) => e.toolsOffered > 0);
  }, label);
}

let failure = null;
try {
  /* 1. Full results new chat: exact raw storage, privacy, ring, replay */
  const host = await startHost();
  const init = await memoryAfter(0, () => true, 'initial memory');
  assert.equal(init.mode, 'full', 'new chat takes default full');
  assert.equal(init.hasRaw, false);

  const mark1 = await askWithTool(host, 'Read raw.txt.', 'raw.txt', 'Read it.');
  const state1 = readState();
  const tabRaw = logKey().replace(/\.log$/, '.raw');
  const raw1 = state1[tabRaw];
  assert.ok(Array.isArray(raw1) && raw1.length > 0, 'raw history is saved under the tab raw key');
  assert.ok(JSON.stringify(raw1).includes(MARKER), 'raw history holds the exact tool result');

  // Privacy: raw content is never in the row log, shared chat list, page
  // messages or run JSONL.
  assert.equal(JSON.stringify(state1[logKey()]).includes(MARKER), false, 'row log has no raw content');
  assert.equal(
    JSON.stringify(withoutRaw(state1)).includes(MARKER),
    false,
    'only the per-chat raw key holds raw content',
  );
  assert.equal(JSON.stringify(posts.slice(mark1)).includes(MARKER), false, 'no raw content reaches the page');
  assert.equal(runRecordText().includes(MARKER), false, 'run JSONL is metadata-only');

  // Ring follows the full raw history.
  const idle = posts
    .slice(mark1)
    .filter((m) => m.type === 'context' && m.running === false)
    .at(-1);
  assert.ok(idle, 'idle context after the full run');
  const snap = state1[logKey().replace(/\.log$/, '.context')];
  const expected = rawRetainedBreakdown(raw1, {
    overhead: snap.overhead,
    basePrompt: snap.basePrompt,
    toolDefs: snap.toolDefs,
    maxContext: idle.maxContext,
    threshold: 0.8,
  });
  assert.equal(idle.total, expected.total, 'the ring total is the full raw retained figure');
  assert.ok(idle.total > 1000, 'the full raw result counts in the ring');
  assert.equal(
    idle.overhead + idle.receipts + idle.user + idle.assistant + idle.summary,
    idle.total,
    'the breakdown buckets add up to the ring total',
  );
  const memAfterRun = await memoryAfter(mark1, (m) => m.working === false, 'idle memory after run');
  assert.equal(memAfterRun.hasRaw, true);
  assert.equal(memAfterRun.overflow, null);

  // 2. Next turn replays the exact raw tool result.
  const replayFrom = posts.length;
  await ask(host, 'What did raw.txt say?', 'It said A.');
  const replayLog = (await readStubLog()).log;
  const workerReq = replayLog.find((e) => e.toolsOffered > 0);
  assert.ok(workerReq, 'the replay turn reached the model');
  assert.ok(
    workerReq.toolResults.some((r) => r.head.includes(MARKER)),
    'the exact raw tool result is replayed to the model in full mode',
  );
  assert.equal(
    JSON.stringify(posts.slice(replayFrom)).includes(MARKER),
    false,
    'replay does not leak raw content to the page',
  );

  /* 3. Full -> Short idle deletes all raw storage; later turns are short */
  const cutFrom = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'short' });
  const cutMem = await memoryAfter(cutFrom, (m) => m.mode === 'short', 'switch short');
  assert.equal(cutMem.hasRaw, false);
  assert.equal(rawKeys().length, 0, 'all raw storage keys are deleted');
  const cutNotice = posts.slice(cutFrom).find((m) => m.type === 'notice');
  assert.equal(
    cutNotice.text,
    'Short notes from your next message on. Saved full results were deleted.',
  );

  await ask(host, 'After short?', 'Short reply.');
  const shortReq = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(shortReq, 'the short turn reached the model');
  assert.equal(
    shortReq.toolResults.some((r) => r.head.includes(MARKER)),
    false,
    'short mode does not replay the old raw tool result',
  );
  assert.equal(JSON.stringify(await readStubLog()).includes(MARKER), false, 'no stale marker in short requests');
  const afterShort = readState();
  assert.equal(rawKeys(afterShort).length, 0, 'short runs save no raw storage');
  assert.equal(afterShort[tabRaw], undefined);

  /* 4. Full again -> private saved chat raw + archive + resume */
  let from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'full' });
  await memoryAfter(from, (m) => m.mode === 'full', 'switch full again');
  await askWithTool(host, 'Read raw.txt again.', 'raw.txt', 'Read it again.');

  from = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await waitPost((m) => m.type === 'restore', 'new chat after full', from);
  await settle();
  const archived = readState();
  const sessions = archived['plato.chatSessions'];
  assert.ok(Array.isArray(sessions) && sessions.length >= 1, 'the full chat is in History');
  const savedChat = sessions.find((s) => JSON.stringify(s.log).includes('Read raw.txt again.'));
  assert.ok(savedChat, 'the saved chat entry exists');
  assert.equal(savedChat.memoryMode, 'full', 'the saved chat stores its mode');
  assert.equal(
    JSON.stringify(sessions).includes(MARKER),
    false,
    'the shared History list carries no raw content',
  );
  const savedRawKey = 'plato.chatMemory.' + savedChat.id;
  const savedRaw = archived[savedRawKey];
  assert.ok(Array.isArray(savedRaw) && JSON.stringify(savedRaw).includes(MARKER), 'archived raw moved to the saved chat key');
  assert.equal(archived[tabRaw], undefined, 'the new chat tab holds no raw key');
  assert.equal(
    rawKeys(archived).length,
    1,
    'only the saved chat raw key holds raw content',
  );

  from = posts.length;
  await startHost();
  const newTabMem = await memoryAfter(from, () => true, 'new tab after reload');
  assert.equal(newTabMem.mode, 'full', 'new tab takes default full after reload');
  assert.equal(newTabMem.hasRaw, false, 'the fresh tab has no raw');
  from = posts.length;
  host.receive({ type: 'resumeChat', id: savedChat.id });
  await waitPost((m) => m.type === 'restore', 'resume restore', from);
  const resumedMem = await memoryAfter(
    from,
    (m) => m.mode === 'full' && m.hasRaw === true,
    'resumed memory state',
  );
  assert.equal(resumedMem.hasRaw, true, 'resume restores the saved raw history');
  await ask(host, 'Resumed replay?', 'Yes.');
  const resumedReq = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(
    resumedReq.toolResults.some((r) => r.head.includes(MARKER)),
    'resumed chat replays the saved raw tool result',
  );

  /* 5. Pending Full -> Short during a run applies after the reply, deletes
     raw, and never saves that run's raw. */
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'raw.txt' } }], delayMs: 900 },
      { text: 'Full run finished.' },
    ],
    [],
  );
  from = posts.length;
  host.receive({ type: 'ask', text: 'Read while switching.' });
  await waitInFlight('worker request in flight');
  const pendingMark = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'short' });
  const pendingMem = await memoryAfter(
    pendingMark,
    (m) => m.pending === 'short',
    'pending short state',
  );
  assert.equal(pendingMem.mode, 'full', 'the current run keeps its old mode');
  assert.equal(pendingMem.working, true);
  assert.ok(rawKeys().length > 0, 'raw is not deleted before the reply lands');
  const donePending = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'pending switch run finish',
    from,
    60_000,
  );
  assert.equal(donePending.type, 'done', JSON.stringify(donePending));
  await settle(300);
  const afterPending = await memoryAfter(pendingMark, (m) => m.mode === 'short' && m.pending === null, 'applied short');
  assert.equal(afterPending.hasRaw, false);
  assert.equal(rawKeys().length, 0, 'Full -> Short pending deletes raw and saves none from that run');
  const pendingNotice = posts.slice(pendingMark).find((m) => m.type === 'notice');
  assert.equal(
    pendingNotice.text,
    'Short notes from your next message on. Saved full results were deleted.',
  );

  /* 6. Pending Short -> Full during a short run starts raw next message. */
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'raw.txt' } }], delayMs: 900 },
      { text: 'Short run finished.' },
    ],
    [],
  );
  from = posts.length;
  host.receive({ type: 'ask', text: 'Short while switching.' });
  await waitInFlight('short worker request in flight');
  const pendingFullMark = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'full' });
  const pendingFull = await memoryAfter(
    pendingFullMark,
    (m) => m.pending === 'full',
    'pending full state',
  );
  assert.equal(pendingFull.mode, 'short', 'the short run keeps its old mode');
  assert.equal(pendingFull.working, true);
  const doneFull = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'pending full run finish',
    from,
    60_000,
  );
  assert.equal(doneFull.type, 'done', JSON.stringify(doneFull));
  await settle(300);
  const afterPendingFull = await memoryAfter(
    pendingFullMark,
    (m) => m.mode === 'full' && m.pending === null,
    'applied full',
  );
  assert.equal(afterPendingFull.hasRaw, false);
  assert.equal(
    rawKeys().length,
    0,
    'Short -> Full pending does not save the short run as raw',
  );
  const pendingFullNotice = posts.slice(pendingFullMark).find((m) => m.type === 'notice');
  assert.equal(
    pendingFullNotice.text,
    'Full results from your next message on. Earlier messages stay short notes.',
  );

  /* 7. The next full message begins raw saving; cancelling a pending switch
     by picking the current mode leaves the mode and raw saving in place. */
  await ask(host, 'First full message now.', 'Now full.');
  assert.ok(rawKeys().length === 1, 'the next message saves raw history');
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'raw.txt' } }], delayMs: 900 },
      { text: 'Cancel switch run.' },
    ],
    [],
  );
  from = posts.length;
  host.receive({ type: 'ask', text: 'Run with cancelled switch.' });
  await waitInFlight('cancel switch worker in flight');
  const cancelMark = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'short' });
  await memoryAfter(cancelMark, (m) => m.pending === 'short', 'pending short queued');
  const cancelFrom = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'full' });
  const cancelled = await memoryAfter(cancelFrom, (m) => m.pending === null, 'pending cancelled');
  assert.equal(cancelled.mode, 'full');
  const doneCancel = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'cancel switch run finish',
    from,
    60_000,
  );
  assert.equal(doneCancel.type, 'done', JSON.stringify(doneCancel));
  await settle(300);
  const finalMem = await memoryAfter(cancelFrom, (m) => m.working === false, 'idle after cancel');
  assert.equal(finalMem.mode, 'full', 'cancelling the pending switch keeps full mode');
  assert.equal(finalMem.hasRaw, true, 'and the full run saved its raw history');
  assert.ok(rawKeys().length === 1, 'raw storage remains after the cancelled switch');

  console.log('plato memory full: checks passed');
} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
