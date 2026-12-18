/**
 * 2026-12-19: the retained context ring across a conversation's life.
 *
 * Proves, through the compiled host and the Visual Studio shim:
 *   - a run measures and persists overhead (base prompt + tool definitions),
 *     last request and live peak, never a stored retained total;
 *   - the ring is recomputed from the log and grows with each new message;
 *   - a fold lowers the recomputed ring immediately while keeping the last
 *     request and overhead;
 *   - a model message re-posts the recomputed context;
 *   - New Chat clears the snapshot and posts all-zero retained context;
 *   - History carries the measured inputs and reopening it recomputes the ring;
 *   - a legacy conversation with rows and no snapshot is still computed with
 *     the fallback overhead (a number, not a clear), and an old snapshot's
 *     stale total is ignored.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { FALLBACK_OVERHEAD_TOKENS } from '../out/contextMemory.js';
import { STATE, posts, setScript, stub, startHost, waitPost } from './host-harness.mjs';

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
const contextPosts = (from) =>
  posts.slice(from).filter((m) => m.type === 'context' && m.clear !== true);

let failure = null;
try {
  const host = await startHost();

  /* 1. run 1 measures overhead, last request and peak; no stored total */
  const longAsk = 'a'.repeat(140_000);
  await setScript([{ text: 'Done one.' }]);
  let mark = posts.length;
  host.receive({ type: 'ask', text: longAsk });
  const done1 = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run 1',
    mark,
  );
  assert.equal(done1.type, 'done', 'run 1 finished');
  await settle();
  const ctx1 = contextPosts(mark);
  assert.ok(ctx1.length >= 1, 'a run posts retained context');
  const during1 = ctx1.filter((m) => m.running === true);
  assert.ok(during1.length >= 1, 'a run posts retained context while running');
  const final1 = ctx1[ctx1.length - 1];
  assert.equal(final1.running, false, 'the idle context follows the run');
  assert.equal(typeof final1.total, 'number');
  assert.ok(final1.total > 30_000, 'the long message is counted in retained memory');
  assert.ok(final1.overhead > 0, 'fixed overhead is measured');
  assert.equal(
    final1.basePrompt + final1.toolDefs,
    final1.overhead,
    'overhead splits into base prompt and tool definitions',
  );
  assert.equal(typeof final1.lastInputTokens, 'number');
  assert.ok(final1.lastInputTokens > 0, 'the last request is carried');
  assert.ok(
    typeof final1.peak === 'number' && final1.peak > 0,
    'the live working-context peak is recorded separately',
  );
  const duringPeak = Math.max(...during1.map((m) => m.peak ?? 0));
  assert.equal(final1.peak, duringPeak, 'the idle peak is the run peak');

  let raw = readState();
  let tabCtxKeys = Object.keys(raw).filter((k) => /^plato\.chat\..+\.context$/.test(k));
  assert.equal(tabCtxKeys.length, 1, 'the measured snapshot is persisted per tab');
  const stored1 = raw[tabCtxKeys[0]];
  assert.equal('total' in stored1, false, 'no retained total is stored');
  assert.equal(stored1.overhead, final1.overhead, 'stored overhead matches');
  assert.equal(stored1.lastInputTokens, final1.lastInputTokens, 'stored last request matches');
  assert.equal(stored1.lastRunPeak, final1.peak, 'stored peak matches');
  assert.equal(stored1.maxContext, final1.maxContext, 'stored window matches');

  /* 2. run 2 keeps the prior last request and grows retained memory */
  await setScript([{ text: 'Done two.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Second question.' });
  const done2 = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run 2',
    mark,
  );
  assert.equal(done2.type, 'done', 'run 2 finished');
  await settle();
  const ctx2 = contextPosts(mark);
  assert.ok(ctx2.length >= 1, 'run 2 posts retained context');
  assert.equal(
    ctx2[0].lastInputTokens,
    final1.lastInputTokens,
    'the next run keeps the last measured request',
  );
  const final2 = ctx2[ctx2.length - 1];
  assert.ok(final2.total > final1.total, 'new conversation rows grow the ring');
  const totalBeforeFold = final2.total;
  const lastRequest = final2.lastInputTokens;

  /* 3. manual fold lowers the recomputed ring at once */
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
    'the fold lowers the recomputed ring immediately',
  );
  assert.equal(
    folded.context.lastInputTokens,
    lastRequest,
    'the last-request figure is kept across a fold',
  );
  assert.equal(
    folded.context.overhead,
    final2.overhead,
    'the measured overhead is kept across a fold',
  );
  const afterFoldTotal = folded.context.total;
  await settle();
  raw = readState();
  tabCtxKeys = Object.keys(raw).filter((k) => /^plato\.chat\..+\.context$/.test(k));
  assert.equal('total' in raw[tabCtxKeys[0]], false, 'still no stored total after fold');
  assert.equal(raw[tabCtxKeys[0]].overhead, final2.overhead, 'stored overhead survives fold');

  /* 4. a model message re-posts the recomputed context */
  mark = posts.length;
  host.receive({ type: 'model', value: 'stub:stub-model' });
  const modelCtx = await waitPost(
    (m) => m.type === 'context' && m.total === afterFoldTotal,
    'the context after a model message',
    mark,
  );
  assert.equal(
    modelCtx.lastInputTokens,
    lastRequest,
    'the re-posted context keeps the last request',
  );

  /* 5. New Chat clears the snapshot and posts all zeros */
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
  assert.equal(zeroCtx.overhead, 0, 'empty chat has zero overhead even if one was measured');
  assert.equal(zeroCtx.basePrompt, 0);
  assert.equal(zeroCtx.toolDefs, 0);
  assert.equal(zeroCtx.receipts + zeroCtx.user + zeroCtx.assistant + zeroCtx.summary, 0);
  assert.equal(zeroCtx.lastInputTokens, null, 'New Chat clears the last request explicitly');
  assert.equal(zeroCtx.peak, null, 'New Chat clears the last-run peak');
  assert.equal(zeroCtx.running, false);
  await settle();
  raw = readState();
  assert.equal(
    Object.keys(raw).some((k) => /^plato\.chat\..+\.context$/.test(k)),
    false,
    'New Chat removes the persisted snapshot',
  );
  const sessions = raw['plato.chatSessions'];
  assert.ok(Array.isArray(sessions) && sessions.length === 1, 'the chat was archived to History');
  assert.equal('total' in sessions[0].context, false, 'History stores no retained total');
  assert.equal(
    sessions[0].context?.overhead,
    final2.overhead,
    'History carries the measured overhead',
  );
  assert.equal(
    sessions[0].context?.lastInputTokens,
    lastRequest,
    'History carries the last request too',
  );
  const archivedId = sessions[0].id;

  /* 6. reopening History recomputes and restores the retained ring */
  mark = posts.length;
  host.receive({ type: 'resumeChat', id: archivedId });
  const restored = await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length > 0,
    'the History restore',
    mark,
  );
  assert.equal(restored.context?.total, afterFoldTotal, 'the restore recomputes the ring');
  assert.equal(
    restored.context?.lastInputTokens,
    lastRequest,
    'the restore carries the last request',
  );
  await waitPost(
    (m) => m.type === 'context' && m.total === afterFoldTotal,
    'the context posted after resume',
    mark,
  );

  /* 7. legacy conversation with no snapshot is recomputed with fallback overhead */
  await settle();
  raw = readState();
  for (const s of raw['plato.chatSessions']) delete s.context;
  for (const k of Object.keys(raw)) {
    if (/^plato\.chat\..+\.context$/.test(k)) delete raw[k];
  }
  writeFileSync(stateFile, JSON.stringify(raw));
  const mark2 = posts.length;
  const host2 = await startHost();
  const readyRestore = posts.slice(mark2).find((m) => m.type === 'restore');
  assert.ok(readyRestore, 'the reload posted its restore');
  assert.ok(readyRestore.context, 'a legacy chat restores with computed context');
  assert.equal(
    readyRestore.context.overhead,
    FALLBACK_OVERHEAD_TOKENS,
    'legacy overhead uses the fallback',
  );
  assert.ok(
    readyRestore.context.total > FALLBACK_OVERHEAD_TOKENS,
    'legacy chat shows a real retained number, not unknown',
  );
  assert.equal(
    readyRestore.context.maxContext,
    null,
    'an unknown window stays null for the ring to draw ?',
  );
  const legacyMark = posts.length;
  host2.receive({ type: 'resumeChat', id: archivedId });
  const legacyRestore = await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length > 0,
    'the legacy restore',
    legacyMark,
  );
  assert.ok(legacyRestore.context, 'legacy History restore includes computed context');
  assert.equal(
    legacyRestore.context.overhead,
    FALLBACK_OVERHEAD_TOKENS,
    'legacy History restore uses the fallback overhead',
  );
  assert.ok(legacyRestore.context.total > FALLBACK_OVERHEAD_TOKENS);
  await waitPost(
    (m) => m.type === 'context' && m.total === legacyRestore.context.total,
    'the computed legacy context after resume',
    legacyMark,
  );
  assert.equal(
    posts.slice(legacyMark).some((m) => m.type === 'context' && m.clear === true),
    false,
    'a legacy chat is no longer cleared to unknown',
  );

  /* 8. an old-shape snapshot's stale total is ignored */
  await settle();
  raw = readState();
  const logKey = Object.keys(raw).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(logKey, 'the open tab has a stored log');
  raw[logKey.replace(/\.log$/, '.context')] = {
    maxContext: 200_000,
    total: 999_999,
    system: 1,
    user: 1,
    assistant: 1,
    tool: 1,
    lastInputTokens: 777,
  };
  writeFileSync(stateFile, JSON.stringify(raw));
  const mark3 = posts.length;
  await startHost();
  const staleRestore = posts.slice(mark3).find((m) => m.type === 'restore');
  assert.ok(staleRestore?.context, 'the reload posted a computed context');
  assert.notEqual(staleRestore.context.total, 999_999, 'the stale stored total is ignored');
  assert.equal(
    staleRestore.context.overhead,
    FALLBACK_OVERHEAD_TOKENS,
    'an old snapshot without overhead uses the fallback for its rows',
  );
  assert.equal(
    staleRestore.context.lastInputTokens,
    777,
    'measured last request from the old snapshot is kept',
  );
  assert.equal(
    staleRestore.context.maxContext,
    null,
    'a model that publishes no window stays unknown rather than trusting a stale one',
  );

  console.log('context restore: 47 checks passed');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}
if (failure !== null) throw failure;
