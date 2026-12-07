/**
 * Editor selections staged for the next message (2026-12-07), the pure half.
 *
 * The label is the one string both the composer chip and the model's
 * attachment block use: file, line range, count. The range's end is corrected
 * when a selection stops at column 0 of the next line — that line was never
 * selected. These are pure functions, so they are pinned here exactly; the
 * wiring (command, guards, payload, clears) has its own tests.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'out', 'selections.js');
const {
  selectionLabel,
  selectedLineRange,
  selectionAllowedAtSend,
  normaliseQuotes,
  quoteBlockForModel,
  holdChipPost,
  dropHeldChip,
  clearHeldChips,
} = createRequire(import.meta.url)(OUT);

assert.equal(
  selectionLabel('src/foo.ts', 12, 20),
  'src/foo.ts:12-20 (9 lines)',
  'a range names both ends and the line count',
);
assert.equal(
  selectionLabel('src/foo.ts', 12, 12),
  'src/foo.ts:12 (1 line)',
  'one line names one number and stays singular',
);
assert.equal(
  selectionLabel('README.md', 1, 2),
  'README.md:1-2 (2 lines)',
  'two lines is already plural',
);
assert.equal(
  selectionLabel('notes.txt', 7, 7),
  'notes.txt:7 (1 line)',
  'a single line at the end of a file is no different',
);

assert.deepEqual(
  selectedLineRange(3, 5, 0),
  { startLine: 3, endLine: 4 },
  'an end at column 0 does not claim the next line',
);
assert.deepEqual(
  selectedLineRange(3, 5, 4),
  { startLine: 3, endLine: 5 },
  'an end inside the line keeps it',
);
assert.deepEqual(
  selectedLineRange(3, 3, 0),
  { startLine: 3, endLine: 3 },
  'a one-line selection that ends at column 0 is still that line',
);

// The send-time secret re-check: the same item that was allowed when staged
// must be dropped if its path joins the deny-list before the send.
const item = {
  id: 'x', path: '/repo/src/foo.ts', label: 'src/foo.ts:1 (1 line)',
  startLine: 1, endLine: 1, body: 'const x = 1;',
};
assert.equal(
  selectionAllowedAtSend(item, () => false),
  true,
  'an allowed selection travels',
);
assert.equal(
  selectionAllowedAtSend(item, (path) => path === '/repo/src/foo.ts'),
  false,
  'a selection whose path became secret is dropped at send',
);
assert.equal(
  selectionAllowedAtSend({ ...item, body: '' }, () => false),
  false,
  'an empty snapshot travels nowhere',
);

// Quotes are data on a message, and the model reads the plain block.
assert.deepEqual(
  normaliseQuotes([{ from: 'Plato', at: '7:12 PM', text: 'retry waits' }]),
  [{ from: 'Plato', at: '7:12 PM', text: 'retry waits', shortened: false }],
  'a quote keeps its author and text, adds the shortened flag',
);
assert.deepEqual(normaliseQuotes(null), [], 'no array, no quotes');
assert.deepEqual(
  normaliseQuotes([{ text: '' }, 'x', { text: 'ok' }]),
  [{ from: 'Plato', text: 'ok', shortened: false }],
  'empty and malformed entries are dropped; a missing author reads Plato',
);
assert.equal(
  quoteBlockForModel([{ from: 'Plato', text: 'line one' + String.fromCharCode(10) + 'line two' }]),
  '[quoted from Plato]' + String.fromCharCode(10) +
    '> line one' + String.fromCharCode(10) +
    '> line two' + String.fromCharCode(10) + String.fromCharCode(10),
  'the model form is the author label and "> " lines',
);
assert.equal(
  quoteBlockForModel([{ from: 'Plato', text: 'x', shortened: true }]).includes('[quote shortened]'),
  true,
  'a shortened quote says so in the model form',
);

// A chip staged before the page is ready waits, then flushes in order; a
// removal before ready drops it from the queue instead of resurrecting it.
const held = [];
assert.equal(
  holdChipPost(held, false, { type: 'attach-selection', id: 'a', name: 'x:1 (1 line)' }),
  true,
  'a chip staged before ready is held',
);
assert.equal(held.length, 1, 'and the queue has it');
assert.equal(
  holdChipPost(held, true, { type: 'attach-selection', id: 'b' }),
  false,
  'with a live page the caller posts immediately',
);
assert.equal(held.length, 1, 'and nothing is added to the queue');
assert.deepEqual(
  dropHeldChip(held, 'a').length,
  0,
  'a removal before ready takes the chip out of the queue',
);
const two = [
  { type: 'attach-selection', id: 'x' },
  { type: 'attach-selection', id: 'y' },
];
assert.deepEqual(
  dropHeldChip(two, 'x').map((m) => m.id),
  ['y'],
  'and leaves the other chips alone',
);

// A clear (New Chat, or the host consuming the pending set) leaves nothing
// for the ready flush to resurrect.
const held3 = [];
holdChipPost(held3, false, { type: 'attach-selection', id: 'z' });
assert.equal(held3.length, 1, 'one chip is held');
clearHeldChips(held3);
assert.equal(held3.length, 0, 'a clear leaves nothing to flush');

console.log('selections: 22 checks passed');
