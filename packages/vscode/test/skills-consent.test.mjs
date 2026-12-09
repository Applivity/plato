/**
 * The skills consent state machine, editor side (2026-12-02, S-E, S-H).
 *
 * The flow test proves the card's copy, Import, the menu and the page. This
 * one proves the rules that decide whether the card appears at all:
 *
 *   1. only `import` and `decline` are consent; an answer of any other value is
 *      a dismissal, records the offer, and copies nothing;
 *   2. an unanswered source returns on the first launch after THIS host's
 *      version changes, with the H.5 foot;
 *   3. an explicit Not now is respected across a version change;
 *   4. a changed set re-offers a declined source, with the "1 more than before"
 *      body and the `Import 1 skill` button.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PLATO_HOME, posts, startHost, stub, waitPost } from './host-harness.mjs';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');
const COPY = join(PLATO_HOME, 'skills', 'demo-skill');
const LEDGER = join(PLATO_HOME, 'skills-state.json');

const skill = (name) =>
  ['---', `name: ${name}`, `description: ${name} for the consent test.`, '---', '', 'Body.\n'].join(
    '\n',
  );
const ledger = () => JSON.parse(readFileSync(LEDGER, 'utf8'));
/** The re-offer is recorded just after the card is posted; wait for the write. */
async function waitUntil(predicate, label, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(label);
}
const editLedger = (fn) => {
  const state = ledger();
  fn(state);
  writeFileSync(LEDGER, JSON.stringify(state, null, 2) + '\n');
};
const waitFor = (predicate, label, from, ms = 60_000) =>
  waitPost(predicate, label, from, ms);

/** The next skills card, or null when none arrives inside `ms`. */
async function cardWithin(ms) {
  const from = posts.length;
  try {
    return await waitPost((m) => m.type === 'skills-card', 'a skills card', from, ms);
  } catch {
    return null;
  }
}

let failure = null;
try {
  mkdirSync(join(SOURCE, 'demo-skill'), { recursive: true });
  writeFileSync(join(SOURCE, 'demo-skill', 'SKILL.md'), skill('demo-skill'));

  /* 1. A malformed answer is a dismissal: offer recorded, nothing copied. */
  {
    const h = await startHost();
    const card = await cardWithin(20_000);
    assert.ok(card, 'the card appears on the first launch');
    h.receive({ type: 'skills-answer', value: 'IMPORT', scope: 'home', source: 'claude' });
    await waitFor((m) => m.type === 'skills-card-done', 'the dismissal', 0);
    assert.equal(existsSync(COPY), false, 'a value that is not exactly `import` copies nothing');
    const state = ledger();
    assert.equal(state.home.sources.claude.decision, undefined, 'still unanswered');
    assert.ok(state.home.sources.claude.offeredAt, 'the offer is recorded');
    await h.panel().disposeAsync();
  }

  /* The same version does not ask again. */
  {
    const h = await startHost();
    assert.equal(await cardWithin(1200), null, 'an unanswered source does not return on the same version');
    await h.panel().disposeAsync();
  }

  /* 2. A version change of this host returns it, with the H.5 foot. */
  editLedger((state) => {
    state.home.sources.claude.lastVersion.editor = '0.0.1';
  });
  {
    const h = await startHost();
    const card = await cardWithin(20_000);
    assert.ok(card, 'the version re-offer appears');
    assert.equal(card.heading, 'Claude Code skills found');
    assert.equal(card.body, '~/.claude/skills holds 1 skill. Import a copy into ~/.plato/skills?');
    assert.equal(card.importLabel, 'Import 1 skill');
    assert.equal(card.updated, 'Plato was updated since this question first appeared.');
    await waitUntil(
      () => ledger().home.sources.claude.lastVersion.editor !== '0.0.1',
      'the ledger did not record the current version after the card was posted',
    );
    assert.equal(ledger().home.sources.claude.lastVersion.editor.startsWith('0.'), true);
    // 3. Not now.
    h.receive({ type: 'skills-answer', value: 'decline', scope: 'home', source: 'claude' });
    const line = await waitFor(
      (m) => m.type === 'skills-line' && m.text === 'Not now. /skills lists ~/.claude/skills again.',
      'the decline line',
      0,
    );
    assert.ok(line);
    assert.equal(existsSync(COPY), false, 'Not now copies nothing');
    assert.equal(ledger().home.sources.claude.decision, 'declined');
    await h.panel().disposeAsync();
  }

  /* A declined source ignores a version change. */
  editLedger((state) => {
    state.home.sources.claude.lastVersion.editor = '0.0.2';
  });
  {
    const h = await startHost();
    assert.equal(
      await cardWithin(1200),
      null,
      'a declined source does not return on a version change',
    );
    await h.panel().disposeAsync();
  }

  /* 4. A changed set re-offers the declined source (S-E2, H.5). */
  mkdirSync(join(SOURCE, 'second-skill'), { recursive: true });
  writeFileSync(join(SOURCE, 'second-skill', 'SKILL.md'), skill('second-skill'));
  {
    const h = await startHost();
    const card = await cardWithin(20_000);
    assert.ok(card, 'the set-change re-offer appears');
    assert.equal(
      card.body,
      '~/.claude/skills now holds 2 skills, 1 more than before. Import the new one?',
    );
    assert.equal(card.importLabel, 'Import 1 skill');
    h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
    const line = await waitFor(
      (m) => m.type === 'skills-line' && /^Imported/.test(m.text),
      'the import line',
      0,
    );
    assert.equal(line.text, 'Imported 2 skills from ~/.claude/skills.');
    assert.equal(ledger().home.sources.claude.decision, 'imported');
    await h.panel().disposeAsync();
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
