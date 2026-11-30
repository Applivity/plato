/**
 * One conversation is ONE History item for its whole life.
 *
 * Three real-user defects drove this: a resumed conversation that was
 * continued and closed left its old row behind and added a new one; a resumed
 * conversation closed after only a mode change did the same, because the mode
 * line defeated the "nothing new" length guard; and a reload reset the
 * in-memory marker, so a restored conversation archived itself again on close.
 * History also listed the live conversation AND its saved copy after a resume.
 *
 * The host under test is this package's compiled `out/extension.js`, started
 * through the Visual Studio lane's shim against the field harness's scripted
 * model — the pattern `host-harness.mjs` sets up. Each `startHost()` is a fresh
 * activation against the same state directory, which is what a reload is.
 */
import assert from 'node:assert/strict';

import {
  posts,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

// No philosopher is needed to prove an archive; solo keeps each run to one
// model call so the test is about History, not orchestration.
settings['plato.orchestration'] = 'solo';

/** The panel a host opened, captured before a later boot replaces the live one. */
const panelOf = (host) => host.panel();

async function history(host) {
  const from = posts.length;
  host.receive({ type: 'openHistory' });
  return await waitPost((m) => m.type === 'history', 'the history payload', from);
}

async function resume(host, id) {
  const from = posts.length;
  host.receive({ type: 'resumeChat', id });
  await waitPost((m) => m.type === 'restore', 'restore after resume', from);
}

async function search(host, query) {
  const from = posts.length;
  host.receive({ type: 'historySearch', query });
  return await waitPost(
    (m) => m.type === 'historySearchResults',
    'the search results',
    from,
  );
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

/** A row for a saved (not current) chat with the given id, or undefined. */
const saved = (payload, id) =>
  payload.chats.find((c) => c.current !== true && c.id === id);

let failure = null;
try {
  // --- The first conversation: one message, one reply, then close.
  const h1 = await startHost();
  const p1 = panelOf(h1);
  await ask(h1, 'Read the note.', 'The note says hello.');
  await p1.disposeAsync();

  const h2 = await startHost();
  const first = await history(h2);
  assert.equal(first.chats.length, 1, 'one conversation, one History item');
  const A = first.chats[0];
  assert.equal(A.current, undefined, 'a closed conversation is a saved row');
  assert.equal(A.count, 2, 'the first conversation kept both of its messages');
  const p2 = panelOf(h2);

  // --- Acceptance 4 (first half): while the conversation is open, History
  // shows it ONCE. The saved copy of the same chat is not a second row.
  await resume(h2, A.id);
  const open = await history(h2);
  assert.equal(
    open.chats.length,
    1,
    'an open conversation is not listed twice: once as current, once as saved',
  );
  assert.equal(open.chats[0].id, '__current__', 'the one row is the live chat');
  assert.equal(open.chats[0].current, true, 'and it says so');

  // The same rule through the search door: an open conversation is ONE chat
  // hit, and it is the live one. Before the link, the saved copy was listed
  // beside the current hit, so the same conversation matched twice.
  const found = await search(h2, 'note');
  const chatHits = found.results.filter((r) => r.kind === 'chat');
  assert.equal(
    chatHits.length,
    1,
    'searching History finds the open conversation once, not twice',
  );
  assert.equal(chatHits[0].current, true, 'and the one hit is the live chat');
  assert.equal(
    chatHits[0].id,
    undefined,
    'the saved copy is not listed beside it',
  );

  // --- Acceptance 1: resume, send a message, close → one row, same id,
  // updated time and count.
  await ask(h2, 'Take the other route.', 'Taking the other route now.');
  await p2.disposeAsync();

  const h3 = await startHost();
  const afterSend = await history(h3);
  assert.equal(afterSend.chats.length, 1, 'continuing did not add a second row');
  const A2 = afterSend.chats[0];
  assert.equal(A2.id, A.id, 'the existing History item was updated, not replaced');
  assert.equal(A2.count, A.count + 2, 'its message count grew by the new turn');
  assert.notEqual(A2.ts, A.ts, 'its timestamp moved with the new activity');

  // --- Acceptance 2: resume, change only the mode, close → still one row.
  await resume(h3, A2.id);
  h3.receive({ type: 'mode', value: 'plan' });
  // The mode row is written before the history payload can be asked for; give
  // the handler its turn. The line is pushed synchronously.
  await new Promise((r) => setTimeout(r, 50));
  await panelOf(h3).disposeAsync();

  const h4 = await startHost();
  const afterMode = await history(h4);
  assert.equal(afterMode.chats.length, 1, 'a mode-only change did not add a row');
  const A3 = afterMode.chats[0];
  assert.equal(A3.id, A.id, 'the same History item was updated in place');
  assert.ok(A3.count > A2.count, 'the mode line is part of the conversation');

  // --- Acceptance 3: reload, then close the restored conversation without
  // typing. The link survived the reload, so the close finds its stored entry
  // and does nothing at all — no new row and no timestamp bump.
  await resume(h4, A3.id);
  // A second activation against the same state is a reload: the tab is still in
  // the index, and the new host adopts it.
  const h5 = await startHost();
  await panelOf(h5).disposeAsync();

  const h6 = await startHost();
  const afterReload = await history(h6);
  assert.equal(afterReload.chats.length, 1, 'the reload did not add a row');
  const A4 = afterReload.chats[0];
  assert.equal(A4.id, A.id, 'nor did it replace the entry');
  assert.equal(
    A4.ts,
    A3.ts,
    'closing a restored conversation with nothing new did not bump its time',
  );
  assert.equal(A4.count, A3.count, 'and its count is unchanged');

  // --- Acceptance 5: deleting the open conversation from History clears the
  // link. If it continues afterwards, it is a new entry, not the deleted one.
  await resume(h6, A4.id);
  const delFrom = posts.length;
  h6.receive({ type: 'deleteChat', id: A4.id });
  const afterDelete = await waitPost(
    (m) => m.type === 'history',
    'the history payload after the delete',
    delFrom,
  );
  assert.equal(saved(afterDelete, A4.id), undefined, 'the deleted entry is gone');

  await ask(h6, 'Start again from here.', 'Starting again.');
  await panelOf(h6).disposeAsync();

  const h7 = await startHost();
  const afterContinue = await history(h7);
  assert.equal(
    afterContinue.chats.length,
    1,
    'the continued conversation appears once, under a new id',
  );
  const B = afterContinue.chats[0];
  assert.notEqual(B.id, A.id, 'the deleted entry was not resurrected');
  assert.equal(
    B.count,
    A4.count + 2,
    'the new entry keeps the conversation that was still open, plus the new turn',
  );
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
