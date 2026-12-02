/**
 * The model listing's cap, as the editor shows it (2026-12-02, S-F5).
 *
 * The listing is capped at 12,000 characters. Every skill it cannot fit stays
 * in the menu and on `/skills`; the page says how many are left out. This test
 * imports enough skills to overflow the cap and asserts that sentence verbatim
 * in the page model the host posts.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PLATO_HOME, posts, startHost, stub, waitPost } from './host-harness.mjs';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');

const COUNT = 40;
const LONG = 'A description long enough that forty of them cannot fit the model listing. '.repeat(6);

let failure = null;
try {
  for (let i = 0; i < COUNT; i += 1) {
    const name = `skill-${String(i).padStart(2, '0')}`;
    mkdirSync(join(SOURCE, name), { recursive: true });
    writeFileSync(
      join(SOURCE, name, 'SKILL.md'),
      ['---', `name: ${name}`, `description: ${LONG.trim()}`, '---', '', 'Body.\n'].join('\n'),
    );
  }

  const h = await startHost();
  const card = await waitPost((m) => m.type === 'skills-card', 'the skills card', 0);
  assert.equal(card.importLabel, `Import ${COUNT} skills`);

  h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  const line = await waitPost(
    (m) => m.type === 'skills-line' && /^Imported/.test(m.text),
    'the import line',
    0,
  );
  assert.equal(line.text, `Imported ${COUNT} skills from ~/.claude/skills.`);

  const from = posts.length;
  h.receive({ type: 'slash-run', id: 'skills', text: '' });
  const page = await waitPost((m) => m.type === 'skills-page', 'the skills page', from);
  const overflow = page.lines.find((l) =>
    /^\d+ skills are not offered to the model because the list is full\.$/.test(l),
  );
  assert.ok(overflow, 'the page says the listing is full: ' + JSON.stringify(page.lines.slice(0, 4)));
  const count = Number(overflow.split(' ')[0]);
  assert.ok(count > 0 && count < COUNT, `some, not all, are cut (${count} of ${COUNT})`);
  assert.ok(PLATO_HOME.length > 0);

  await h.panel().disposeAsync();
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
