/**
 * D49ko (founder decision 2026-12-31): every chat runs Full results; Short
 * notes is hidden from users. Through the compiled host this proves:
 *   - a fresh chat runs full: the memory payload says full, a run saves the
 *     exact raw history, and the next message replays it;
 *   - a chat stored with memoryMode 'short' loads as full, writes no mode
 *     key, and its next message carries the earlier turns as the canonical
 *     short-to-raw prefix (core's shortHistoryToRawMessages), then raw turns;
 *   - the old UI messages (set-memory-mode, set-memory-default) are ignored:
 *     the mode stays full, raw history is kept, no switch notice appears;
 *   - reopening a chat archived while Short (from History) loads it as full.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
delete settings['plato.memory.mode'];

async function waitFor(predicate, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what);
    await settle(25);
  }
}

async function memoryAfter(from, pred = () => true, label = 'memory state') {
  await waitFor(
    () => posts.some((m, i) => i >= from && m.type === 'memory' && pred(m)),
    label,
  );
  return posts.filter((m, i) => i >= from && m.type === 'memory' && pred(m)).at(-1);
}

function logKey() {
  const raw = readState();
  const key = Object.keys(raw).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(key, 'the chat log is stored');
  return key;
}

function rawKeys(state = readState()) {
  return Object.keys(state).filter(
    (k) => /^plato\.chat\..+\.raw$/.test(k) || /^plato\.chatMemory\./.test(k),
  );
}

async function ask(host, text, answer) {
  await setScript([{ text: answer }], []);
  const logFrom = (await readStubLog()).log.length;
  const from = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run finish for ' + text,
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();
  const worker = (await readStubLog()).log.slice(logFrom)
    .filter((e) => e.toolsOffered > 0);
  return { done, from, worker };
}

const MARKER = 'RAW_REPLAY_MARKER_5a1c';
writeFileSync(join(ROOT, 'mode.txt'), 'A'.repeat(3000) + MARKER + 'B'.repeat(1000), 'utf8');

let failure = null;
try {
  /* 1. Fresh chat runs Full results. */
  const host = await startHost();
  const initial = await memoryAfter(0, () => true, 'initial memory state');
  assert.equal(initial.mode, 'full', 'a fresh chat runs Full results');
  assert.equal(initial.pending, null);
  assert.equal(initial.working, false);
  assert.equal(initial.hasRaw, false);
  assert.equal(initial.defaultMode, 'full', 'the payload always says full');

  // A tool run saves raw history; the next message replays its exact result.
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'mode.txt' } }] },
      { text: 'Read it.' },
    ],
    [],
  );
  let from = posts.length;
  host.receive({ type: 'ask', text: 'Read mode.txt.' });
  let done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'tool run',
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();
  const tabRaw = logKey().replace(/\.log$/, '.raw');
  const raw1 = readState()[tabRaw];
  assert.ok(Array.isArray(raw1) && JSON.stringify(raw1).includes(MARKER),
    'the fresh chat saved the exact raw history under the tab raw key');
  assert.equal(
    JSON.stringify(readState()[logKey()]).includes(MARKER),
    false,
    'the row log carries no raw content',
  );
  const during = posts.slice(from).filter((m) => m.type === 'memory');
  assert.ok(during.length > 0 && during.every((m) => m.mode === 'full'),
    'every memory payload says full');

  const second = await ask(host, 'What did it say?', 'It said A.');
  assert.ok(
    second.worker[0].toolResults.some((r) => r.head.includes(MARKER)),
    'the next message replays the raw tool result (Full results)',
  );

  // No per-tab memory mode key is ever written.
  assert.equal(
    Object.keys(readState()).some((k) => /\.memoryMode$/.test(k)),
    false,
    'the per-tab memory mode key is not written',
  );

  /* 2. The old UI messages are ignored; raw history is kept. */
  from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'short' });
  host.receive({ type: 'set-memory-default', value: 'short' });
  await settle(300);
  assert.ok(
    !posts.slice(from).some((m) => m.type === 'notice'),
    'no switch notice is posted for the removed messages',
  );
  assert.ok(
    posts.slice(from).filter((m) => m.type === 'memory')
      .every((m) => m.mode === 'full' && m.pending === null),
    'any memory payload posted still says full with nothing queued',
  );
  assert.ok(Array.isArray(readState()[tabRaw]), 'the saved raw history is kept');
  const third = await ask(host, 'Still full?', 'Still full.');
  assert.ok(
    third.worker[0].toolResults.some((r) => r.head.includes(MARKER)),
    'the chat still replays its raw history after the ignored messages',
  );
  assert.equal(
    Object.keys(readState()).some((k) => /\.memoryMode$/.test(k)),
    false,
    'still no per-tab memory mode key',
  );

  /* 3. A chat stored with mode 'short' loads as full and the next message
        carries the canonical prefix of its earlier turns. */
  const tabId = 'legacy-short';
  mkdirSync(STATE, { recursive: true });
  writeFileSync(
    stateFile,
    JSON.stringify({
      'plato.chat.tabIndex': [{ id: tabId, createdAt: Date.now() }],
      'plato.chat.tabsMigrated': true,
      [`plato.chat.${tabId}.log`]: [
        { k: 'msg', cls: 'you', who: 'You', text: 'Earlier short question.' },
        { k: 'msg', cls: 'bot', who: 'Plato', text: 'Earlier short answer.' },
      ],
      [`plato.chat.${tabId}.title`]: 'Stored short',
      [`plato.chat.${tabId}.mode`]: 'edit',
      [`plato.chat.${tabId}.memoryMode`]: 'short',
    }),
  );
  from = posts.length;
  const host2 = await startHost();
  const loaded = await memoryAfter(from, () => true, 'stored-short chat loads');
  assert.equal(loaded.mode, 'full', 'a chat stored with short loads as full');
  assert.equal(loaded.pending, null);
  // The seeded legacy key (written by an older version) is left untouched and
  // no new per-tab mode key is written.
  assert.equal(
    readState()['plato.chat.legacy-short.memoryMode'],
    'short',
    'loading the stored-short chat does not rewrite its old mode key',
  );
  assert.equal(
    Object.keys(readState()).filter((k) => /\.memoryMode$/.test(k)).join('|'),
    'plato.chat.legacy-short.memoryMode',
    'no per-tab mode key is written by the host',
  );
  const prefixed = await ask(host2, 'Third full question.', 'Third full answer.');
  const req = prefixed.worker[0];
  assert.ok(req, 'the first message of the stored-short chat reached the model');
  assert.ok(req.userTexts.includes('Earlier short question.'),
    'the earlier user turn is replayed as part of the canonical prefix');
  assert.ok(req.userTexts.includes('Third full question.'), 'the new message is sent');
  // The request carries the prefix (user + assistant turns) before the new
  // message; the stub counts every message, and the user texts show the
  // earlier user turn.
  assert.ok(req.messages >= 3,
    'the prefix keeps the earlier exchange before the new message: ' + req.messages);
  const raw2 = readState()[`plato.chat.${tabId}.raw`];
  assert.ok(
    Array.isArray(raw2)
      && JSON.stringify(raw2).includes('Earlier short question.')
      && JSON.stringify(raw2).includes('Third full answer.'),
    'raw history now holds the prefix plus the new raw turn',
  );

  /* 4. Reopening a chat archived while Short (History) loads it as full. */
  const savedShort = {
    id: 'saved-short',
    title: 'Saved short chat',
    ts: new Date().toISOString(),
    memoryMode: 'short',
    log: [
      { k: 'msg', cls: 'you', who: 'You', text: 'Archived short question.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Archived short answer.' },
    ],
  };
  writeFileSync(
    stateFile,
    JSON.stringify({
      'plato.chat.tabIndex': [{ id: 't-empty', createdAt: Date.now() }],
      'plato.chat.tabsMigrated': true,
      'plato.chat.t-empty.log': [],
      'plato.chat.t-empty.title': '',
      'plato.chat.t-empty.mode': 'edit',
      'plato.chatSessions': [savedShort],
    }),
  );
  from = posts.length;
  const host3 = await startHost();
  const resumeFrom = posts.length;
  host3.receive({ type: 'resumeChat', id: savedShort.id });
  await waitPost((m) => m.type === 'restore', 'the resumed chat restore', resumeFrom);
  const resumedMem = await memoryAfter(resumeFrom, (m) => m.working === false, 'resumed short chat');
  assert.equal(resumedMem.mode, 'full', 'a chat archived while Short reopens as full');
  assert.equal(resumedMem.pending, null);
  const resumed = await ask(host3, 'After resume question.', 'Resume reply.');
  const req3 = resumed.worker[0];
  assert.ok(req3.userTexts.includes('Archived short question.'),
    'the resumed chat replays its earlier turns through the canonical prefix');
  assert.ok(req3.userTexts.includes('After resume question.'), 'and the new message');
  assert.ok(req3.messages >= 3,
    'the prefix keeps the earlier exchange before the new message: ' + req3.messages);
  const resumedRaw = readState()['plato.chatMemory.' + savedShort.id];
  assert.ok(
    Array.isArray(resumedRaw)
      && JSON.stringify(resumedRaw).includes('Archived short answer.')
      && JSON.stringify(resumedRaw).includes('Resume reply.'),
    'raw history is saved under the archived chat\'s key with the prefix and the new turn',
  );

  console.log('plato memory mode: every chat runs full; stored-short loads through the prefix');
} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
