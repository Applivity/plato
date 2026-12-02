/**
 * The `/skills` page survives a webview reload (2026-12-02).
 *
 * The page is a view of the skills catalog, drawn into the transcript. The
 * webview's `restore` rebuilds the transcript from the stored log, and the page
 * was not part of that log, so a reload left its rows gone while the copies and
 * the ledger stayed on disk.
 *
 * A webview reload is the page saying `ready` again: the host rebuilds the
 * transcript and posts a fresh `restore`. What is proved here:
 *
 *   - a page open before the reload is drawn again after the restore, with the
 *     same lines and the same actions;
 *   - the re-post comes AFTER the restore, because the restore clears the
 *     transcript;
 *   - an action works after the reload exactly as it did before (Disable
 *     writes the store, prints its line, and redraws the page);
 *   - a page closed before a reload stays closed after the next one.
 *
 * The mechanism is an intent, not a snapshot: the host remembers that the page
 * was open (per tab, so a window reload restores it too) and rebuilds it from a
 * catalog read at reload, so its rows cannot be stale.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { posts, startHost, stub, waitPost } from './host-harness.mjs';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');

const skill = (name) =>
  ['---', `name: ${name}`, `description: ${name} for the reload test.`, '---', '', 'Body.\n'].join(
    '\n',
  );
const waitFor = (predicate, label, from, ms = 60_000) =>
  waitPost(predicate, label, from, ms);

/** Reload the webview: it says `ready` again, and the host restores after it. */
async function reload(host) {
  const from = posts.length;
  host.receive({ type: 'ready' });
  await waitFor((m) => m.type === 'restore', 'the restore after a reload', from);
  return from;
}

let failure = null;
try {
  mkdirSync(join(SOURCE, 'demo-skill'), { recursive: true });
  writeFileSync(join(SOURCE, 'demo-skill', 'SKILL.md'), skill('demo-skill'));

  const h = await startHost();
  // Answer the card once it has been drawn, so the page has an Imported source.
  await waitFor((m) => m.type === 'skills-card', 'the skills card', 0);
  h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  await waitFor((m) => m.type === 'skills-card-done', 'the card answer', 0);

  /* 1. Open the page and capture what the person sees. */
  let from = posts.length;
  h.receive({ type: 'slash-run', id: 'skills', text: '' });
  const first = await waitFor((m) => m.type === 'skills-page', 'the skills page', from);
  assert.ok(
    first.lines.some((l) => /^demo-skill — claude · home — enabled/.test(l)),
    'the page names the skill: ' + JSON.stringify(first.lines),
  );
  assert.ok(
    first.actions.some((a) => a.kind === 'disable' && a.typed === 'demo-skill'),
    'the page offers Disable',
  );

  /* 2. The reload draws the same page, after the restore. */
  from = await reload(h);
  const page = await waitFor((m) => m.type === 'skills-page', 'the reopened page', from);
  assert.deepEqual(page.lines, first.lines, 'the same source and skill rows');
  assert.deepEqual(page.actions, first.actions, 'the same actions');

  const restoreAt = posts.findIndex((m, i) => i >= from && m.type === 'restore');
  const pageAt = posts.findIndex((m, i) => i >= from && m.type === 'skills-page');
  assert.ok(
    pageAt > restoreAt,
    `the page is posted after the restore (restore ${restoreAt}, page ${pageAt})`,
  );

  /* 3. The page still works. Disable writes the store and redraws. */
  from = posts.length;
  h.receive({
    type: 'skills-page-answer',
    action: {
      kind: 'disable',
      scope: 'home',
      source: 'claude',
      typed: 'demo-skill',
      command: 'demo-skill',
    },
  });
  await waitFor(
    (m) => m.type === 'skills-line' && m.text === 'Disabled demo-skill.',
    'the disable line after the reload',
    from,
  );
  const redrawn = await waitFor(
    (m) => m.type === 'skills-page' && m.lines.some((l) => /demo-skill — .* — disabled/.test(l)),
    'the redrawn page',
    from,
  );
  assert.ok(
    redrawn.actions.some((a) => a.kind === 'enable' && a.typed === 'demo-skill'),
    'the redrawn page offers Enable',
  );

  /* 4. Closing the page is remembered; the next reload leaves it closed. */
  from = posts.length;
  h.receive({ type: 'skills-page-close' });
  await waitFor((m) => m.type === 'skills-page-done', 'the page close', from);

  from = await reload(h);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(
    posts.slice(from).some((m) => m.type === 'skills-page'),
    false,
    'a closed page does not reopen on the next reload',
  );
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
