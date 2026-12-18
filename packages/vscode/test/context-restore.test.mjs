/**
 * 2026-12-18: the context ring's state survives what a run measured.
 *
 * Proves, through the compiled host and the Visual Studio shim:
 *   - a run's final `context` event is held as the conversation's snapshot and
 *     persisted per tab;
 *   - the next run is given `priorInputTokens`, so its first context event
 *     still shows the last request while the new turn is measured;
 *   - manual fold lowers the snapshot straight away;
 *   - a model message re-posts the snapshot;
 *   - New Chat clears the snapshot and posts zeros with `lastInputTokens: null`;
 *   - History carries the snapshot, and reopening it restores the ring;
 *   - a legacy conversation with no snapshot restores WITHOUT context and then
 *     posts `{type:'context', clear:true}` instead of leaving stale values.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { STATE, posts, setScript, stub, startHost, waitPost } from './host-harness.mjs';

const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));

let failure = null;
try {
  const host = await startHost();

  /* 1. run 1 measures and stores a snapshot */
  const longAsk = 'a'.repeat(140_000);
  await setScript([{ text: 'Done one.' }]);
  let mark = posts.length;
  host.receive({ type: 'ask', text: longAsk });
  await waitPost((m) => m.type === 'done', 'run 1', mark);
  await settle();
  const ctx1 = posts.slice(mark).filter((m) => m.type === 'context');
  assert.ok(ctx1.length >= 2, 'a run posts its pre-turn and final context events');
  const final1 = ctx1[ctx1.length - 1];
  assert.equal(typeof final1.total, 'number');
  assert.ok(final1.total > 30_000, 'the long message is measured');
  assert.equal(typeof final1.lastInputTokens, 'number');
  assert.ok(final1.lastInputTokens > 0, 'the final event carries the last request');
  assert.ok('maxContext' in final1, 'the model window travels with it');

  let raw = readState();
  let tabCtxKeys = Object.keys(raw).filter((k) => /^plato\.chat\..+\.context$/.test(k));
  assert.equal(tabCtxKeys.length, 1, 'the snapshot is persisted per tab');
  const stored1 = raw[tabCtxKeys[0]];
  assert.equal(stored1.total, final1.total, 'stored total matches the final event');
  assert.equal(
    stored1.lastInputTokens,
    final1.lastInputTokens,
    'stored last request matches',
  );

  /* 2. run 2 starts from the prior last request */
  await setScript([{ text: 'Done two.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Second question.' });
  await waitPost((m) => m.type === 'done', 'run 2', mark);
  await settle();
  const ctx2 = posts.slice(mark).filter((m) => m.type === 'context');
  assert.ok(ctx2.length >= 2, 'run 2 posts context events');
  assert.equal(
    ctx2[0].lastInputTokens,
    final1.lastInputTokens,
    'the first event of the next run keeps the last measured request via priorInputTokens',
  );
  const final2 = ctx2[ctx2.length - 1];
  assert.ok(final2.total > 0 && final2.lastInputTokens > 0);
  const totalBeforeFold = final2.total;

  /* 3. manual fold lowers the snapshot at once */
  await setScript([{ text: 'Short summary of the earlier question.' }]);
  mark = posts.length;
  host.receive({ type: 'request-compact' });
  const folded = await waitPost(
    (m) =>
      m.type === 'restore' &&
      Array.isArray(m.log) &&
      m.log.some((e) => e.k === 'compact') &&
      m.context !== undefined,
    'the fold restore with context',
    mark,
  );
  assert.ok(
    folded.context.total < totalBeforeFold,
    'the fold lowers the snapshot total immediately',
  );
  assert.equal(
    folded.context.lastInputTokens,
    final2.lastInputTokens,
    'the last-request figure is kept across a fold',
  );
  const afterFoldTotal = folded.context.total;
  await settle();
  raw = readState();
  tabCtxKeys = Object.keys(raw).filter((k) => /^plato\.chat\..+\.context$/.test(k));
  assert.equal(
    raw[tabCtxKeys[0]].total,
    afterFoldTotal,
    'the lowered snapshot is persisted',
  );

  /* 4. a model message re-posts the snapshot */
  mark = posts.length;
  host.receive({ type: 'model', value: 'stub:stub-model' });
  const modelCtx = await waitPost(
    (m) => m.type === 'context' && m.total === afterFoldTotal,
    'the context snapshot after a model message',
    mark,
  );
  assert.equal(
    modelCtx.lastInputTokens,
    final2.lastInputTokens,
    'the re-posted snapshot keeps the last request',
  );

  /* 5. New Chat clears the snapshot and posts zeros */
  mark = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length === 0,
    'the empty restore',
    mark,
  );
  const zeroCtx = await waitPost(
    (m) => m.type === 'context' && m.total === 0,
    'the zero context after New Chat',
    mark,
  );
  assert.equal(zeroCtx.lastInputTokens, null, 'New Chat clears the last request explicitly');
  await settle();
  raw = readState();
  assert.equal(
    Object.keys(raw).some((k) => /^plato\.chat\..+\.context$/.test(k)),
    false,
    'New Chat removes the persisted snapshot',
  );
  const sessions = raw['plato.chatSessions'];
  assert.ok(Array.isArray(sessions) && sessions.length === 1, 'the chat was archived to History');
  assert.equal(
    sessions[0].context?.total,
    afterFoldTotal,
    'History carries the conversation snapshot',
  );
  assert.equal(
    sessions[0].context?.lastInputTokens,
    final2.lastInputTokens,
    'History carries the last request too',
  );
  const archivedId = sessions[0].id;

  /* 6. reopening History restores the ring snapshot */
  mark = posts.length;
  host.receive({ type: 'resumeChat', id: archivedId });
  const restored = await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length > 0,
    'the History restore',
    mark,
  );
  assert.equal(restored.context?.total, afterFoldTotal, 'the restore carries the snapshot');
  assert.equal(
    restored.context?.lastInputTokens,
    final2.lastInputTokens,
    'the restore carries the last request',
  );
  await waitPost(
    (m) => m.type === 'context' && m.total === afterFoldTotal,
    'the snapshot posted after resume',
    mark,
  );

  /* 7. a legacy conversation with no snapshot clears instead of keeping stale values */
  await settle();
  raw = readState();
  for (const s of raw['plato.chatSessions']) delete s.context;
  for (const k of Object.keys(raw)) {
    if (/^plato\.chat\..+\.context$/.test(k)) delete raw[k];
  }
  writeFileSync(stateFile, JSON.stringify(raw));
  const mark2 = posts.length;
  const host2 = await startHost();
  const readyRestore = posts
    .slice(mark2)
    .find((m) => m.type === 'restore');
  assert.ok(readyRestore, 'the reload posted its restore');
  assert.equal(
    'context' in readyRestore,
    false,
    'a conversation with no snapshot restores without context',
  );
  const legacyMark = posts.length;
  host2.receive({ type: 'resumeChat', id: archivedId });
  const legacyRestore = await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length > 0,
    'the legacy restore',
    legacyMark,
  );
  assert.equal('context' in legacyRestore, false, 'legacy History restore omits context');
  const cleared = await waitPost(
    (m) => m.type === 'context' && m.clear === true,
    'the explicit context clear for a legacy chat',
    legacyMark,
  );
  assert.equal(cleared.clear, true);

  console.log('context restore: 24 checks passed');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}
if (failure !== null) throw failure;
