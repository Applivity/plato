/**
 * 2026-12-19: Full results runtime through the compiled host.
 *
 * Proves:
 *   - a Full results run stores the exact canonical raw history in local
 *     workspaceState only, never in the row log, shared chat list, run
 *     records or any page message;
 *   - the next turn replays the exact raw tool result (a marker deep in the
 *     file beyond the Short notes excerpt);
 *   - the ring follows the full raw history;
 *   - archiving moves raw history to the saved chat's own local key, keeps it
 *     out of the shared chat list, and resuming restores it;
 *   - D49ko (founder 2026-12-31): every chat runs Full results; the Short
 *     notes switch UI is gone, so the old switch/pending cases were removed
 *     from this suite (the engine stays in the code).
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

  /* 3. Private saved chat raw + archive + resume */
  let from = posts.length;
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

  console.log('plato memory full: checks passed');
} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
