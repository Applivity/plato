/**
 * The targeting rule for window-level commands (2026-12-09).
 *
 * "Plato: Add to Chat" and "Plato: Open Chat" act on one surface. The rule is:
 * the surface the person last worked in — proved by a page message — with
 * focus only as the tie-break, and the activity-bar chat is a full member of
 * the set. With no surface open the caller opens a new tab; the pure function
 * returns undefined for that case.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_OUT'] ?? join(HERE, '..', 'out', 'targeting.js');
const { chooseSurface } = createRequire(import.meta.url)(OUT);

/* --------------------------------------------------------------- the set */

assert.equal(
  chooseSurface([]),
  undefined,
  'no surface is open: the command opens a new tab',
);

const sideOnly = chooseSurface([
  { id: 'side', usedAt: 0, lastFocusedAt: 10 },
]);
assert.equal(
  sideOnly.id,
  'side',
  'a side chat that exists is the target even before anyone posted from it',
);

/* ------------------------------------------------ last used wins over focus */

const tabLastUsed = chooseSurface([
  { id: 'side', usedAt: 5, lastFocusedAt: 100 },
  { id: 'tab', usedAt: 9, lastFocusedAt: 20 },
]);
assert.equal(tabLastUsed.id, 'tab', 'the tab used most recently receives the command');

const sideLastUsed = chooseSurface([
  { id: 'tab', usedAt: 5, lastFocusedAt: 100 },
  { id: 'side', usedAt: 9, lastFocusedAt: 20 },
]);
assert.equal(sideLastUsed.id, 'side', 'the side chat used most recently receives the command');

// Proof of use outranks visibility and focus: the side chat can be on screen
// and last-focused while never used; the tab that was actually worked in wins.
const visibleButUnused = chooseSurface([
  { id: 'tab-used', usedAt: 7, lastFocusedAt: 1 },
  { id: 'side-visible-never-used', usedAt: 0, lastFocusedAt: 999 },
]);
assert.equal(
  visibleButUnused.id,
  'tab-used',
  'visibility is not use; the surface actually worked in wins',
);

// Opening a chat IS use: New Chat (or Open Chat that has to make one) stamps
// the surface, so a tab opened now outranks a tab used earlier.
const openedNow = chooseSurface([
  { id: 'A-used-earlier', usedAt: 5, lastFocusedAt: 5 },
  { id: 'B-opened-now', usedAt: 9, lastFocusedAt: 9 },
]);
assert.equal(openedNow.id, 'B-opened-now', 'a chat the person just opened is the target');

/* ------------------------------------------------------------ tie-breaks */

const tieFocus = chooseSurface([
  { id: 'side', usedAt: 0, lastFocusedAt: 10 },
  { id: 'tab', usedAt: 0, lastFocusedAt: 20 },
]);
assert.equal(tieFocus.id, 'tab', 'with no use recorded, the last focused surface wins');

const tieBoth = chooseSurface([
  { id: 'first', usedAt: 3, lastFocusedAt: 3 },
  { id: 'second', usedAt: 3, lastFocusedAt: 3 },
]);
assert.equal(tieBoth.id, 'first', 'a full tie keeps the first surface in order');

console.log('targeting rule: 8 checks passed');
