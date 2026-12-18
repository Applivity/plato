/**
 * 2026-12-19: pure retained-memory and compaction-boundary helpers.
 *
 * Proves:
 *   - an empty conversation rings zero even when overhead was measured;
 *   - retained memory is overhead + the capped history planRequest sends,
 *     split into base prompt, tool definitions, receipts+excerpts, summary,
 *     user and assistant;
 *   - a legacy chat with rows but no measured overhead uses the fallback and
 *     still returns a number; an unknown window stays null;
 *   - excerpts grow the receipts bucket; appending a row grows the total;
 *   - every compaction boundary kind maps to the right log index, including
 *     an index shift, and a pending summary previews the same log a commit
 *     produces.
 */
import assert from 'node:assert/strict';

import {
  retainedTokens,
  historyTokens,
  applyFold,
} from '@applivity/plato-core';

import {
  FALLBACK_BASE_PROMPT_TOKENS,
  FALLBACK_OVERHEAD_TOKENS,
  FALLBACK_TOOL_DEFS_TOKENS,
  resolveCompactionBoundary,
  retainedBreakdown,
  withPendingCompaction,
} from '../out/contextMemory.js';

const you = (text) => ({ k: 'msg', cls: 'you', who: 'You', text });
const bot = (text) => ({ k: 'msg', cls: 'bot', who: 'Plato', text });
const tool = (digest, extra = {}) => ({
  k: 'tool',
  tool: 'read_file',
  phase: 'done',
  ok: true,
  digest,
  ...extra,
});
const summary = (text) => ({ k: 'compact', text });

/* 1. empty conversation is always zero, even with cached overhead */
{
  const b = retainedBreakdown([], {
    overhead: 4_365,
    basePrompt: 2_205,
    toolDefs: 2_160,
    maxContext: 200_000,
  });
  assert.equal(b.total, 0, 'an empty/new chat rings zero');
  assert.equal(b.overhead, 0, 'empty overhead is zero');
  assert.equal(b.basePrompt, 0);
  assert.equal(b.toolDefs, 0);
  assert.equal(b.receipts + b.user + b.assistant + b.summary, 0);
  assert.equal(b.maxContext, 200_000, 'the window still travels with zeros');
}

/* 2. measured overhead split, excerpts, growth, cap */
{
  const overhead = 4_365;
  const base = 2_205;
  const defs = 2_160;
  const rows = [
    you('hello world'),
    tool('src/a.ts', { excerpt: 'export const a = 1;' }),
    bot('the answer'),
  ];
  const b = retainedBreakdown(rows, {
    overhead,
    basePrompt: base,
    toolDefs: defs,
    maxContext: 200_000,
    threshold: 0.8,
  });
  assert.equal(b.total, retainedTokens(rows, overhead), 'matches core retainedTokens');
  assert.equal(b.overhead, overhead);
  assert.equal(b.basePrompt, base);
  assert.equal(b.toolDefs, defs);
  assert.ok(b.receipts > 0, 'receipts bucket carries the tool row and excerpt');
  assert.ok(b.user > 0 && b.assistant > 0);
  assert.equal(b.summary, 0);
  assert.equal(
    b.total,
    b.overhead + b.receipts + b.user + b.assistant + b.summary,
    'the buckets add up to the total',
  );

  const noExcerpt = retainedBreakdown(
    [you('hello world'), tool('src/a.ts'), bot('the answer')],
    { overhead, basePrompt: base, toolDefs: defs, maxContext: 200_000 },
  );
  assert.ok(
    b.receipts > noExcerpt.receipts,
    'an excerpt grows the receipts bucket',
  );

  const grown = retainedBreakdown([...rows, bot('one more line')], {
    overhead,
    basePrompt: base,
    toolDefs: defs,
    maxContext: 200_000,
  });
  assert.ok(grown.total > b.total, 'a new row grows retained memory');

  const capped = retainedBreakdown(
    [you('a'.repeat(4000)), bot('b'.repeat(4000)), you('c'.repeat(4000))],
    { overhead: 100, maxContext: 10_000, threshold: 0.5, cap: 200 },
  );
  const uncapped = retainedBreakdown(
    [you('a'.repeat(4000)), bot('b'.repeat(4000)), you('c'.repeat(4000))],
    { overhead: 100, maxContext: 10_000, threshold: 0.5, cap: Infinity },
  );
  assert.ok(capped.total < uncapped.total, 'the request cap trims the tail');
}

/* 3. legacy chat (rows, no snapshot) uses fallback overhead and a number */
{
  const rows = [you('question'), bot('answer')];
  const b = retainedBreakdown(rows);
  assert.equal(b.overhead, FALLBACK_OVERHEAD_TOKENS);
  assert.equal(b.basePrompt, FALLBACK_BASE_PROMPT_TOKENS);
  assert.equal(b.toolDefs, FALLBACK_TOOL_DEFS_TOKENS);
  assert.equal(b.total, FALLBACK_OVERHEAD_TOKENS + historyTokens(rows));
  assert.ok(b.total > FALLBACK_OVERHEAD_TOKENS);
  assert.equal(b.maxContext, null, 'unknown window stays null');

  const known = retainedBreakdown(rows, { maxContext: 128_000 });
  assert.equal(known.maxContext, 128_000);
  assert.ok(known.total > 0, 'legacy chat still shows a number');
}

/* 4. summary bucket hides earlier rows */
{
  const rows = [
    you('old '.repeat(500)),
    bot('old answer '.repeat(500)),
    summary('short summary'),
    you('new question'),
    bot('new answer'),
  ];
  const b = retainedBreakdown(rows, { overhead: 1_000, maxContext: 200_000 });
  assert.ok(b.summary > 0, 'the active summary is its own bucket');
  const unfolded = retainedBreakdown(
    [rows[0], rows[1], rows[3], rows[4]],
    { overhead: 1_000, maxContext: 200_000 },
  );
  assert.ok(b.total < unfolded.total, 'rows before the summary are hidden');
}

/* 5. compaction boundary mapping for every kind */
{
  const a = you('a');
  const b = bot('b');
  const t = tool('src/a.ts', { callId: 'call-1' });
  const c = bot('c');
  const rows = [a, b, t, c];
  assert.equal(
    resolveCompactionBoundary(rows, { kind: 'task' }, { taskRow: b }),
    1,
    'task maps to the opening task row',
  );
  assert.equal(
    resolveCompactionBoundary(rows, { kind: 'tool', callId: 'call-1' }),
    2,
    'tool maps to the first row with that call id',
  );
  assert.equal(
    resolveCompactionBoundary(rows, { kind: 'tool', callId: 'missing' }),
    rows.length,
    'an unknown tool call falls back to the end',
  );
  assert.equal(
    resolveCompactionBoundary(rows, { kind: 'row', index: 3 }, { historyRows: rows }),
    3,
    'row maps a history index to the original row',
  );
  const shifted = [{ k: 'trim', dropped: 1, lostSummary: false }, ...rows];
  assert.equal(
    resolveCompactionBoundary(
      shifted,
      { kind: 'row', index: 1 },
      { historyRows: [a, b] },
    ),
    2,
    'row mapping survives rows added before the history',
  );
  assert.equal(
    resolveCompactionBoundary(rows, { kind: 'end' }),
    rows.length,
    'end maps to the log end',
  );
}

/* 6. pending compaction preview equals the committed log */
{
  const large = 'x'.repeat(4_000);
  const rows = [
    you(large),
    bot('answer'),
    tool('src/a.ts', { callId: 'call-1', excerpt: 'small piece' }),
    bot('later'),
  ];
  const boundary = { kind: 'tool', callId: 'call-1' };
  const preview = withPendingCompaction(rows, 'short summary', boundary);
  const committed = applyFold(
    rows,
    { insertAt: 2, covered: [], tokens: 0 },
    summary('short summary'),
  );
  assert.deepEqual(preview, committed, 'preview is the same log commit produces');
  const before = retainedBreakdown(rows, { overhead: 1_000, maxContext: 200_000 });
  const after = retainedBreakdown(preview, { overhead: 1_000, maxContext: 200_000 });
  assert.ok(after.total < before.total, 'the preview summary lowers retained memory');
  assert.ok(after.summary > 0, 'the preview summary is counted');
}

console.log('context memory: 26 checks passed');
