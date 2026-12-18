/**
 * Closing a Visual Studio window keeps the conversation; closing a pane does
 * not.
 *
 * The Visual Studio shell disposes a panel with `disposeAsync(true)` when the
 * IDE shuts down (`{ keepState: true }` reaches the listener) and with
 * `disposeAsync()` / the default `false` when the person closes the pane. A
 * normal close archives the conversation and clears the tab's stored state, as
 * it always has. A keep-state close still archives and links the History row,
 * but leaves the tab index and the tab's own log, title, mode, context and
 * chat link in place so the next activation adopts the same conversation.
 *
 * The host under test is this package's compiled `out/extension.js`, started
 * through `keepstate-shim.ts` — the Visual Studio shim with a panel whose
 * `disposeAsync(keepState = false)` passes `{ keepState }` through
 * `onDidDispose`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  STATE,
  posts,
  setScript,
  settings,
  startKeepStateHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

const STATE_FILE = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(read, label) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${label}`);
    await sleep(20);
  }
}

async function ask(host, text, answer) {
  await setScript([{ text: answer }], []);
  const from = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the run to finish',
    from,
    90_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
}

const msgCount = (log) => log.filter((e) => e.k === 'msg').length;
const lastRestore = () => [...posts].reverse().find((m) => m.type === 'restore');

let failure = null;
try {
  // --- Scenario A: keepState, restore, unchanged close, title-only rename.
  const h1 = await startKeepStateHost();
  const p1 = h1.panel();
  await ask(h1, 'Read the note.', 'The note says hello.');
  h1.receive({ type: 'rename', value: 'Kept title' });
  h1.receive({ type: 'mode', value: 'plan' });
  const tabId = readState()['plato.chat.tabIndex'].at(-1).id;
  const key = (suffix) => `plato.chat.${tabId}.${suffix}`;
  await waitFor(
    () => {
      const s = readState();
      return s[key('title')] === 'Kept title' && s[key('mode')] === 'plan';
    },
    'the title and mode to be stored',
  );
  await waitFor(() => readState()[key('context')] !== undefined, 'the context snapshot');

  const before = readState();
  const beforeLog = before[key('log')];
  const beforeCount = msgCount(beforeLog);
  assert.ok(beforeCount >= 2, 'the first conversation has its messages');

  // Keep-state close: archive and link, keep every tab key.
  await p1.disposeAsync(true);
  const kept = readState();
  assert.ok(
    kept['plato.chat.tabIndex'].some((t) => t.id === tabId),
    'keepState left the tab in the index',
  );
  assert.deepEqual(kept[key('log')], beforeLog, 'keepState kept the tab log');
  assert.equal(kept[key('title')], 'Kept title', 'keepState kept the title');
  assert.equal(kept[key('mode')], 'plan', 'keepState kept the mode');
  assert.deepEqual(kept[key('context')], before[key('context')], 'keepState kept the context');
  assert.equal(
    kept['plato.chatSessions'].length,
    1,
    'keepState archived the conversation once',
  );
  const archived = kept['plato.chatSessions'][0];
  assert.equal(
    kept[key('chatId')],
    archived.id,
    'keepState wrote the linked chat id into the tab',
  );
  assert.equal(
    msgCount(archived.log),
    beforeCount,
    'the archived copy holds the conversation',
  );

  // Reopen: the surviving tab state adopts the same conversation.
  const h2 = await startKeepStateHost();
  const restored = lastRestore();
  assert.equal(restored.tabId, tabId, 'the restored panel is the same tab');
  assert.equal(restored.title, 'Kept title', 'the restored title survived');
  assert.equal(restored.mode, 'plan', 'the restored mode survived');
  assert.equal(
    msgCount(restored.log),
    beforeCount,
    'the restored log holds the conversation from before the restart',
  );
  assert.equal(
    readState()['plato.chat.tabIndex'].length,
    1,
    'reopening adopted the tab instead of creating another',
  );

  // A second keepState close with nothing new does not touch the History row.
  await h2.panel().disposeAsync(true);
  const unchanged = readState();
  assert.equal(unchanged['plato.chatSessions'].length, 1, 'still one History row');
  assert.equal(
    unchanged['plato.chatSessions'][0].ts,
    archived.ts,
    'neither log nor title changed, so the row kept its time',
  );
  assert.equal(unchanged[key('title')], 'Kept title', 'keepState kept the title again');

  // Reopen once more, rename only, then close normally. The title-only change
  // is new activity: the existing row is updated in place.
  const h3 = await startKeepStateHost();
  assert.equal(lastRestore().tabId, tabId, 'the third activation still adopts the tab');
  const renameMark = posts.length;
  h3.receive({ type: 'rename', value: 'Renamed later' });
  await waitPost(
    (m) => m.type === 'title' && m.text === 'Renamed later',
    'the renamed title',
    renameMark,
  );
  await h3.panel().disposeAsync();
  const renamed = readState();
  assert.equal(
    renamed['plato.chatSessions'].length,
    1,
    'a title-only close did not create a duplicate History row',
  );
  assert.equal(renamed['plato.chatSessions'][0].id, archived.id, 'the row kept its id');
  assert.equal(
    renamed['plato.chatSessions'][0].title,
    'Renamed later',
    'the title-only rename updated the History row in place',
  );
  assert.equal(
    msgCount(renamed['plato.chatSessions'][0].log),
    beforeCount,
    'the row log did not grow on a title-only close',
  );
  assert.notEqual(
    renamed['plato.chatSessions'][0].ts,
    archived.ts,
    'the title-only rename moved the row time',
  );
  assert.equal(
    renamed['plato.chat.tabIndex'].some((t) => t.id === tabId),
    false,
    'a normal close removed the tab from the index',
  );
  for (const suffix of ['log', 'title', 'mode', 'chatId', 'context', 'skillsPage']) {
    assert.equal(
      renamed[key(suffix)],
      undefined,
      `a normal close cleared the tab ${suffix}`,
    );
  }

  // --- Scenario B: empty stored title adopts the linked History fallback.
  const h4 = await startKeepStateHost();
  await ask(h4, 'Read the note.', 'The note says hello.');
  const tabIdB = readState()['plato.chat.tabIndex'].at(-1).id;
  const keyB = (suffix) => `plato.chat.${tabIdB}.${suffix}`;
  // Clear the live title so the close archives only History's fallback title.
  const clearMark = posts.length;
  h4.receive({ type: 'rename', value: '' });
  await waitPost(
    (m) => m.type === 'title' && m.text === '',
    'the cleared title',
    clearMark,
  );
  assert.equal(readState()[keyB('title')], '', 'the stored tab title is empty');
  await h4.panel().disposeAsync(true);
  const fallbackState = readState();
  const linkedId = fallbackState[keyB('chatId')];
  const fallbackRow = fallbackState['plato.chatSessions'].find((s) => s.id === linkedId);
  assert.ok(fallbackRow, 'keepState archived the fallback-title conversation');
  assert.equal(
    fallbackRow.title,
    'Read the note.',
    'History holds the first user message as the fallback title',
  );
  assert.equal(
    fallbackState[keyB('title')],
    '',
    'the tab itself still stores an empty title',
  );
  const h5 = await startKeepStateHost();
  const adopted = lastRestore();
  assert.equal(adopted.tabId, tabIdB, 'the fallback-title tab was adopted');
  assert.equal(
    adopted.title,
    fallbackRow.title,
    'the restored tab adopts the linked History row title',
  );
  await h5.panel().disposeAsync();
  const afterAdoptedClose = readState();
  assert.equal(
    afterAdoptedClose['plato.chatSessions'].filter((s) => s.id === linkedId).length,
    1,
    'closing the adopted tab did not add a second row',
  );
  assert.equal(
    afterAdoptedClose[keyB('chatId')],
    undefined,
    'the normal close cleared the adopted tab chat link',
  );

  // --- Scenario C: keepState while a run is parked on an approval card.
  const h6 = await startKeepStateHost();
  await setScript(
    [{ calls: [{ tool: 'write_file', args: { path: 'kept-restore.txt', content: 'x' } }] }, { text: 'Done.' }],
    [],
  );
  const cardMark = posts.length;
  h6.receive({ type: 'ask', text: 'Write kept-restore.txt.' });
  await waitPost((m) => m.type === 'approval', 'the parked approval card', cardMark);
  const tabIdC = readState()['plato.chat.tabIndex'].at(-1).id;
  const keyC = (suffix) => `plato.chat.${tabIdC}.${suffix}`;
  const beforeParked = readState();
  const parkedLog = beforeParked[keyC('log')];
  assert.ok(msgCount(parkedLog) >= 1, 'the parked conversation has its user message');

  await h6.panel().disposeAsync(true);
  await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the parked run to end on disposal',
    cardMark,
  );
  const afterParked = readState();
  assert.ok(
    afterParked['plato.chat.tabIndex'].some((t) => t.id === tabIdC),
    'keepState during a parked run kept the tab in the index',
  );
  assert.ok(
    Array.isArray(afterParked[keyC('log')]) &&
      msgCount(afterParked[keyC('log')]) >= 1,
    'keepState during a parked run kept the tab log',
  );
  assert.ok(
    afterParked[keyC('context')] !== undefined &&
      typeof afterParked[keyC('context')] === 'object',
    'keepState during a parked run kept the context snapshot',
  );
  assert.equal(
    afterParked[keyC('mode')],
    beforeParked[keyC('mode')],
    'keepState during a parked run kept the mode',
  );
  const parkedLinked = afterParked[keyC('chatId')];
  const parkedRow = afterParked['plato.chatSessions'].find((s) => s.id === parkedLinked);
  assert.ok(parkedRow, 'disposal awaited the cancelled run and archived the chat');
  assert.ok(
    msgCount(parkedRow.log) >= 1,
    'the archived row holds the parked conversation',
  );
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
