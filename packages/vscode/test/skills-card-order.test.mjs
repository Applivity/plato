/**
 * The consent card's ordering and its ledger record (2026-12-02).
 *
 * Field cases 52 and 53 found the card posted and then erased. Two defects in
 * one path:
 *
 *   1. the card was posted in the `ready` handler BEFORE the `restore` post,
 *      and the page's restore clears and rebuilds the transcript — so a
 *      catalog that loaded first had its card wiped;
 *   2. the offer was recorded in the ledger when it was COMPUTED, while
 *      `postSkillsCard` returned early until the page was ready — so a panel
 *      that closed first consumed the question for that version and never
 *      drew it.
 *
 * What is proved here:
 *
 *   - with the catalog loaded before `ready` is sent, the posts are ordered
 *     `restore` then `skills-card`, and the card is the last drawn thing;
 *   - until the card is actually posted the ledger has no `offeredAt`; after
 *     the post it does, with this extension's version.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PLATO_HOME, posts, startHost, stub, waitPost } from './host-harness.mjs';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');
const LEDGER = join(PLATO_HOME, 'skills-state.json');

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ledger = () => JSON.parse(readFileSync(LEDGER, 'utf8'));
const noOfferedAt = () => {
  if (!existsSync(LEDGER)) return true;
  return ledger().home.sources.claude?.offeredAt === undefined;
};
const waitForLedgerOffer = async (ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!noOfferedAt()) return ledger().home.sources.claude;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail('the ledger never recorded the offer after the card was posted');
};

let failure = null;
try {
  mkdirSync(join(SOURCE, 'demo-skill'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'demo-skill', 'SKILL.md'),
    ['---', 'name: demo-skill', 'description: A card ordering fixture.', '---', '', 'Body.\n'].join(
      '\n',
    ),
  );

  let activationFrom = 0;
  let recordedBeforeReady = null;
  const h = await startHost({
    beforeReady: async (from) => {
      activationFrom = from;
      // The catalog posts `slash-meta` only after its load resolves, so this
      // waits until the offer has been COMPUTED but before the page is ready.
      await waitPost((m) => m.type === 'slash-meta', 'the catalog menu', from);
      recordedBeforeReady = !noOfferedAt();
    },
  });

  assert.equal(
    recordedBeforeReady,
    false,
    'the offer is not recorded while the page cannot draw it',
  );

  const card = await waitPost((m) => m.type === 'skills-card', 'the skills card', activationFrom);
  assert.equal(card.scope, 'home');

  const restoreAt = posts.findIndex(
    (m, i) => i >= activationFrom && m.type === 'restore',
  );
  const cardAt = posts.findIndex(
    (m, i) => i >= activationFrom && m.type === 'skills-card',
  );
  assert.ok(restoreAt >= activationFrom, 'this activation posted a restore');
  assert.ok(cardAt > restoreAt, `the card is posted after the restore (restore ${restoreAt}, card ${cardAt})`);

  const later = posts
    .map((m, i) => ({ m, i }))
    .filter(({ m, i }) => i > cardAt && i >= activationFrom && m.type === 'skills-card');
  assert.equal(later.length, 0, 'the card is the last one drawn in this activation');

  const state = await waitForLedgerOffer();
  assert.equal(state.lastVersion.editor, pkg.version, 'the version that actually drew the card');
  assert.equal(state.decision, undefined, 'still unanswered');

  await h.panel().disposeAsync();
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
