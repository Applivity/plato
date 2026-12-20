/**
 * 2026-12-19: Plato Memory mode selection, per-chat persistence and the
 * default-for-new-chats rule through the compiled host.
 *
 * Proves:
 *   - the Settings page payload exposes the Plato Memory default and the
 *     per-chat memory state starts at Short notes;
 *   - changing the Settings default does not move the open chat; a new chat
 *     takes the new default;
 *   - each chat persists its own memoryMode; reopen/resume keeps it, and a
 *     legacy chat with no mode stays Short notes even when the default is full;
 *   - switching in-chat posts the exact notice row (persisted so a reload
 *     shows it), hasRaw is honest, and Full -> Short deletes raw storage.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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

async function ask(host, text, answer) {
  await setScript([{ text: answer }], []);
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
  return done;
}

let failure = null;
try {
  /* 1. default short, settings payload, default change does not move chat */
  const host = await startHost();
  const initial = await memoryAfter(0, () => true, 'initial memory state');
  assert.equal(initial.mode, 'short', 'new chat defaults to Short notes');
  assert.equal(initial.pending, null);
  assert.equal(initial.working, false);
  assert.equal(initial.hasRaw, false);
  assert.equal(initial.overflow, null);
  assert.equal(initial.defaultMode, 'short');

  let from = posts.length;
  host.receive({ type: 'openSettings' });
  const st0 = await waitPost((m) => m.type === 'settings', 'settings page', from);
  assert.equal(st0.memory.defaultMode, 'short', 'Settings exposes defaultMode short');

  await ask(host, 'First question.', 'First answer.');
  assert.equal(readState()[logKey().replace(/\.log$/, '.memoryMode')], 'short');

  from = posts.length;
  host.receive({ type: 'set-memory-default', value: 'full' });
  const st1 = await waitPost(
    (m) => m.type === 'settings' && m.memory && m.memory.defaultMode === 'full',
    'settings default full',
    from,
  );
  assert.equal(st1.memory.defaultMode, 'full');
  // The open chat keeps its own mode; a run still starts in Short notes.
  await setScript([{ text: 'Still short.' }], []);
  from = posts.length;
  host.receive({ type: 'ask', text: 'Second question.' });
  await waitPost((m) => m.type === 'done' || m.type === 'error', 'second run', from, 60_000);
  const duringShort = posts
    .slice(from)
    .filter((m) => m.type === 'memory')
    .find((m) => m.working === true);
  assert.ok(duringShort, 'memory state is posted as working');
  assert.equal(duringShort.mode, 'short', 'changing the default never moves the open chat');
  assert.equal(
    readState()[logKey().replace(/\.log$/, '.memoryMode')],
    'short',
    'the open chat stays short after the default change',
  );
  await settle();

  /* 2. new chat takes the new default */
  from = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await waitPost((m) => m.type === 'restore', 'new chat restore', from);
  const newMem = await memoryAfter(from, (m) => m.working === false, 'new chat memory');
  assert.equal(newMem.mode, 'full', 'a new chat takes the Settings default');
  assert.equal(newMem.defaultMode, 'full');
  assert.equal(
    readState()[logKey().replace(/\.log$/, '.memoryMode')],
    'full',
    'the new chat stores its mode',
  );

  /* 3. changing the default back does not move the current full chat */
  from = posts.length;
  host.receive({ type: 'set-memory-default', value: 'short' });
  await waitPost(
    (m) => m.type === 'settings' && m.memory && m.memory.defaultMode === 'short',
    'settings default back to short',
    from,
  );
  await setScript([{ text: 'Full reply.' }], []);
  from = posts.length;
  host.receive({ type: 'ask', text: 'Full question.' });
  await waitPost((m) => m.type === 'done' || m.type === 'error', 'full run', from, 60_000);
  const duringFull = posts
    .slice(from)
    .filter((m) => m.type === 'memory')
    .find((m) => m.working === true);
  assert.ok(duringFull, 'working memory state posted for the full chat');
  assert.equal(duringFull.mode, 'full', 'the open full chat is not moved by the default');
  await settle();
  const stFull = readState();
  const tabRaw = logKey().replace(/\.log$/, '.raw');
  assert.ok(Array.isArray(stFull[tabRaw]) && stFull[tabRaw].length > 0, 'full run saved raw history');
  assert.equal(stFull[logKey().replace(/\.log$/, '.memoryMode')], 'full');

  /* 4. an explicit in-chat switch to short deletes raw and shows the notice */
  from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'short' });
  const switched = await memoryAfter(from, (m) => m.mode === 'short', 'switch short');
  assert.equal(switched.mode, 'short');
  assert.equal(switched.hasRaw, false);
  assert.equal(
    readState()[tabRaw],
    undefined,
    'Full -> Short deletes the saved raw results',
  );
  const notice = posts.slice(from).find((m) => m.type === 'notice');
  assert.ok(notice, 'a short notice row is posted');
  assert.equal(
    notice.text,
    'Short notes from your next message on. Saved full results were deleted.',
  );
  const logAfterSwitch = readState()[logKey()];
  const row = logAfterSwitch.find(
    (e) => e.k === 'msg' && e.text === notice.text,
  );
  assert.ok(row, 'the notice row is persisted in the chat log');
  assert.equal(row.cls, 'sys', 'the notice is a system row, not a model message');

  /* 5. no raw and no earlier messages: the plain notices */
  from = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await waitPost((m) => m.type === 'restore', 'new empty chat', from);
  const emptyMem = await memoryAfter(from, (m) => m.working === false, 'empty chat memory');
  assert.equal(emptyMem.mode, 'short', 'new chat takes the current default short');
  from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'full' });
  await memoryAfter(from, (m) => m.mode === 'full', 'switch full empty');
  const fullNotice = posts.slice(from).find((m) => m.type === 'notice');
  assert.equal(fullNotice.text, 'Full results from your next message on.');
  from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'short' });
  await memoryAfter(from, (m) => m.mode === 'short', 'switch short empty');
  const plainNotice = posts.slice(from).find((m) => m.type === 'notice');
  assert.equal(plainNotice.text, 'Short notes from your next message on.');

  /* 6. Short -> Full with earlier messages uses the earlier-messages sentence */
  await ask(host, 'Earlier short question.', 'Earlier short answer.');
  from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'full' });
  await memoryAfter(from, (m) => m.mode === 'full', 'switch full with earlier');
  const earlierNotice = posts.slice(from).find((m) => m.type === 'notice');
  assert.equal(
    earlierNotice.text,
    'Full results from your next message on. Earlier messages stay short notes.',
  );

  /* 7. reload keeps the chat's own mode and shows its persisted notice row */
  const beforeReload = readState()[logKey().replace(/\.log$/, '.memoryMode')];
  assert.equal(beforeReload, 'full');
  from = posts.length;
  await startHost();
  const reloadedMem = await memoryAfter(from, () => true, 'reload memory');
  assert.equal(reloadedMem.mode, 'full', 'reopen keeps the chat mode after reload');
  const restored = posts.slice(from).find((m) => m.type === 'restore');
  assert.ok(
    restored.log.some((e) => e.k === 'msg' && e.text === earlierNotice.text),
    'reopened chat shows the persisted switch notice row',
  );

  /* 8. a legacy chat with no stored mode is Short even when default is full */
  settings['plato.memory.mode'] = 'full';
  const logKeyNow = logKey();
  const tabId = logKeyNow.slice('plato.chat.'.length, -'.log'.length);
  mkdirSync(STATE, { recursive: true });
  writeFileSync(
    stateFile,
    JSON.stringify({
      'plato.chat.tabIndex': [{ id: tabId, createdAt: Date.now() }],
      'plato.chat.tabsMigrated': true,
      [`plato.chat.${tabId}.log`]: [
        { k: 'msg', cls: 'you', who: 'You', text: 'Old question.' },
      ],
      [`plato.chat.${tabId}.title`]: 'Legacy',
      [`plato.chat.${tabId}.mode`]: 'edit',
    }),
  );
  from = posts.length;
  await startHost();
  const legacyMem = await memoryAfter(from, () => true, 'legacy memory');
  assert.equal(legacyMem.mode, 'short', 'a legacy chat with no mode stays Short notes');
  assert.equal(
    readState()[`plato.chat.${tabId}.memoryMode`],
    'short',
    'the legacy chat is pinned to short',
  );

  /* 9. defensive load cleanup: a Short tab log carrying a stale rawFold row
     is cleaned and persisted before any short request. */
  settings['plato.memory.mode'] = 'short';
  writeFileSync(
    stateFile,
    JSON.stringify({
      'plato.chat.tabIndex': [{ id: 'legacy', createdAt: Date.now() }],
      'plato.chat.tabsMigrated': true,
      'plato.chat.legacy.log': [
        { k: 'msg', cls: 'you', who: 'You', text: 'Before raw fold.' },
        { k: 'msg', cls: 'bot', who: 'Plato', text: 'Answer before raw fold.' },
        { k: 'compact', text: 'Field test run', rawFold: true },
        { k: 'msg', cls: 'you', who: 'You', text: 'Kept after raw fold.' },
        { k: 'msg', cls: 'bot', who: 'Plato', text: 'Kept answer after raw fold.' },
      ],
      'plato.chat.legacy.title': 'Bad short state',
      'plato.chat.legacy.mode': 'edit',
      'plato.chat.legacy.memoryMode': 'short',
    }),
  );
  from = posts.length;
  const host9 = await startHost();
  const mem9 = await memoryAfter(from, () => true, 'cleaned short tab');
  assert.equal(mem9.mode, 'short');
  await settle();
  const log9 = readState()['plato.chat.legacy.log'];
  assert.equal(
    log9.filter((e) => e.k === 'compact' && e.rawFold === true).length,
    0,
    'constructor strips rawFold rows from a Short chat log and persists it',
  );
  assert.ok(
    log9.some((e) => e.k === 'msg' && e.text === 'Kept after raw fold.'),
    'kept rows stay after load cleanup',
  );
  const restored9 = posts
    .slice(from)
    .find((m) => m.type === 'restore');
  assert.equal(
    restored9.log.some((e) => e.k === 'compact' && e.rawFold === true),
    false,
    'the restored transcript has no rawFold boundary',
  );
  await ask(host9, 'Next short question.', 'Short reply.');
  const req9 = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(
    req9.userTexts.includes('Kept after raw fold.'),
    'the first short request after load carries the kept rows',
  );

  /* 10. defensive resume cleanup: reopening a Short saved chat with a stale
     rawFold row strips it before the restore and the next short request. */
  const savedBad = {
    id: 'saved-bad',
    title: 'Saved bad short',
    ts: new Date().toISOString(),
    memoryMode: 'short',
    log: [
      { k: 'msg', cls: 'you', who: 'You', text: 'Saved before raw fold.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Saved answer before.' },
      { k: 'compact', text: 'Field test run', rawFold: true },
      { k: 'msg', cls: 'you', who: 'You', text: 'Saved kept after raw fold.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Saved kept answer.' },
    ],
  };
  writeFileSync(
    stateFile,
    JSON.stringify({
      'plato.chat.tabIndex': [{ id: 'legacy', createdAt: Date.now() }],
      'plato.chat.tabsMigrated': true,
      'plato.chat.legacy.log': [],
      'plato.chat.legacy.title': '',
      'plato.chat.legacy.mode': 'edit',
      'plato.chat.legacy.memoryMode': 'short',
      'plato.chatSessions': [savedBad],
    }),
  );
  from = posts.length;
  const host10 = await startHost();
  const resumeMark = posts.length;
  host10.receive({ type: 'resumeChat', id: savedBad.id });
  await waitPost((m) => m.type === 'restore', 'the resumed chat restore', resumeMark);
  await memoryAfter(resumeMark, (m) => m.mode === 'short', 'resumed short memory');
  await settle();
  const log10 = readState()['plato.chat.legacy.log'];
  assert.equal(
    log10.filter((e) => e.k === 'compact' && e.rawFold === true).length,
    0,
    'resumeSession strips rawFold rows from a Short chat log and persists it',
  );
  assert.ok(
    log10.some((e) => e.k === 'msg' && e.text === 'Saved kept after raw fold.'),
    'kept rows stay after resume cleanup',
  );
  const restored10 = posts
    .slice(resumeMark)
    .find((m) => m.type === 'restore');
  assert.equal(
    restored10.log.some((e) => e.k === 'compact' && e.rawFold === true),
    false,
    'the resumed transcript has no rawFold boundary',
  );
  await ask(host10, 'After resume question.', 'Resume reply.');
  const req10 = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(
    req10.userTexts.includes('Saved kept after raw fold.'),
    'the first short request after resume carries the kept rows',
  );

  console.log('plato memory mode: checks passed');
} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
