/**
 * 2026-12-18: one explanation for a call Plato did not ask about, attached to
 * the call's own row — not a repeated notice under every turn.
 *
 * Proves, through the compiled host and the Visual Studio shim:
 *   - "Allow every edit this session" answers the card and covers later edits
 *     with no notice and no further card (D49io: the acknowledgement notice is
 *     gone too — the card already says it);
 *   - the second call carries `approvalNote` (core's sentence) live and on the
 *     persisted `k:'tool'` row that a reload replays;
 *   - a later run stays silent and still labels its auto-approved call;
 *   - an individual "Allow this file" still remembers the file, with no
 *     per-file notice now (D49io);
 *   - the old repeated notice ("Plato did not ask — you already allowed this
 *     for the session.") is never sent.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { STATE, posts, setScript, stub, startHost, waitPost } from './host-harness.mjs';

const OLD_NOTICE = 'Plato did not ask — you already allowed this for the session.';
const ALLOWED_EDITS = 'Allowed for this session.';
const ACK = 'Plato will not ask about this again this session.';
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const write = (path) => ({ tool: 'write_file', args: { path, content: 'x' } });

let failure = null;
try {
  const host = await startHost();

  /* 1. approve-all on a card covering two writes */
  await setScript([
    { calls: [write('session-a.txt'), write('session-b.txt')] },
    { text: 'Done.' },
  ]);
  let mark = posts.length;
  host.receive({ type: 'ask', text: 'Write session-a.txt and session-b.txt.' });
  const card = await waitPost((m) => m.type === 'approval', 'the first card', mark);
  assert.equal(card.sessionKey, 'write_file', 'the edit key is scoped to the tool');
  host.receive({ type: 'approve-all', tool: card.tool, sessionKey: card.sessionKey });
  await waitPost((m) => m.type === 'done', 'the approve-all run', mark);
  await settle();

  const notices = posts
    .slice(mark)
    .filter((m) => m.type === 'notice')
    .map((m) => m.text);
  assert.equal(
    notices.filter((t) => t === ACK).length,
    0,
    'D49io: the approve-all answer posts no acknowledgement notice — the card already says it',
  );
  assert.equal(
    notices.some((t) => /Plato will not ask again before editing/.test(t)),
    false,
    'no per-file notice is posted under an approve-all answer',
  );
  assert.equal(notices.includes(OLD_NOTICE), false, 'the old repeated notice is gone');
  assert.equal(
    posts.slice(mark).filter((m) => m.type === 'approval').length,
    1,
    'the second write drew no card',
  );

  const ended = (tool, digest, from) => posts.slice(from).find(
    (m) => m.type === 'tool' && m.tool === tool && m.phase === 'done' && m.digest === digest,
  );
  const aEnd = ended('write_file', 'session-a.txt', mark);
  const bEnd = ended('write_file', 'session-b.txt', mark);
  assert.ok(aEnd && bEnd, 'both writes finished');
  assert.equal(
    aEnd.approvalNote,
    undefined,
    'the write the card was shown for carries no "did not ask" note',
  );
  assert.equal(
    bEnd.approvalNote,
    ALLOWED_EDITS,
    'the auto-approved write carries the explanation on the call itself',
  );

  /* 2. a later run stays covered and keeps the note */
  await setScript([{ calls: [write('session-c.txt')] }, { text: 'Done.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Write session-c.txt.' });
  await waitPost((m) => m.type === 'done', 'the covered run', mark);
  await settle();
  assert.equal(
    posts.slice(mark).filter((m) => m.type === 'approval').length,
    0,
    'a later edit draws no card under approve-all',
  );
  assert.equal(
    posts.slice(mark).some((m) => m.type === 'notice' && /will not ask/.test(m.text ?? '')),
    false,
    'and posts no per-file or repeated notice',
  );
  const cEnd = ended('write_file', 'session-c.txt', mark);
  assert.equal(cEnd?.approvalNote, ALLOWED_EDITS, 'every covered call is labelled');

  // The persisted log row carries the note, which is what a reload replays.
  const raw = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
  const logKeys = Object.keys(raw).filter((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.equal(logKeys.length, 1, 'one tab log is stored');
  const logRows = raw[logKeys[0]].filter((e) => e.k === 'tool');
  assert.equal(
    logRows.find((e) => e.digest === 'session-b.txt')?.approvalNote,
    ALLOWED_EDITS,
    'the reloaded row for session-b keeps the note',
  );
  assert.equal(
    logRows.find((e) => e.digest === 'session-a.txt')?.approvalNote,
    undefined,
    'the card-answered row stays unlabelled in storage too',
  );
  assert.equal(
    logRows.find((e) => e.digest === 'session-c.txt')?.approvalNote,
    ALLOWED_EDITS,
    'the later run row keeps the note too',
  );

  /* 3. an individual per-file yes keeps its memory and its notice */
  host.receive({ type: 'mode', value: 'plan' });
  await settle();
  host.receive({ type: 'mode', value: 'edit' });
  await settle();
  await setScript([{ calls: [write('solo.txt')] }, { text: 'Done.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Write solo.txt.' });
  const soloCard = await waitPost((m) => m.type === 'approval', 'the solo card', mark);
  assert.equal(soloCard.allowOnce, 'Allow this file');
  host.receive({ type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the solo run', mark);
  await settle();
  assert.equal(
    posts.some(
      (m, i) =>
        i >= mark &&
        m.type === 'notice' &&
        /will not ask again before editing/.test(String(m.text ?? '')),
    ),
    false,
    'D49io: an individually approved edit posts no per-file notice',
  );
  assert.equal(
    ended('write_file', 'solo.txt', mark)?.approvalNote,
    undefined,
    'a card-answered edit carries no "did not ask" note',
  );

  // The same file again: no card, no notice, no label.
  await setScript([{ calls: [write('solo.txt')] }, { text: 'Done.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Write solo.txt again.' });
  await waitPost((m) => m.type === 'done', 'the remembered run', mark);
  await settle();
  assert.equal(
    posts.slice(mark).filter((m) => m.type === 'approval').length,
    0,
    'the per-file memory answers without a card',
  );
  assert.equal(
    posts.slice(mark).some((m) => m.type === 'notice' && /will not ask/.test(m.text ?? '')),
    false,
    'the remembered file posts no second notice',
  );

  console.log('session approval: 17 checks passed');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}
if (failure !== null) throw failure;
