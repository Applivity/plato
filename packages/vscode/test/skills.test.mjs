/**
 * Skills in the editor host (2026-12-02, S-C..S-I).
 *
 * Core owns the scan, the copy store, the ledger, the expansion, the registry
 * and the `skill` tool. This package owns the consent card, the menu rows, the
 * typed `/name args` line and the `/skills` page. What is proved here, against
 * this package's compiled host and the field harness's scripted model:
 *
 *   1. the card appears for the first source in S-D3 order, with the H.2 copy
 *      and the "more folders are waiting" foot, and the offer is recorded in
 *      the ledger with this extension's version;
 *   2. Import copies the folder byte for byte, writes `origin.json`, prints the
 *      H.4 line, and the menu gains a row with the tag and the description;
 *   3. `/name args` starts a run whose task is the expanded body — the body,
 *      a blank line, `ARGUMENTS: hello world` at column 0 — and the row keeps
 *      the typed line as its display while the model reads the expanded text;
 *   4. `/skills` shows the notice, the sources, the skills and their actions;
 *      Source changed is detected, Update replaces the copy, Disable removes
 *      the menu row, and Remove deletes the copy.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  STATE,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

const HOME = process.env['HOME'];
const HOME_SOURCE = join(HOME, '.claude', 'skills');
const PROJECT_SOURCE = join(ROOT, '.claude', 'skills');
const COPY_ROOT = join(PLATO_HOME, 'skills');

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// The @ line is text, not an instruction to the host: nothing in this editor
// turns an @ path in a message into a file read (attachments arrive only
// through attach-paths / attach-bytes), and the test below proves it survives
// verbatim in the model's task.
const BODY = 'Say hello to the person by name.\nThe file @/etc/hostname is only a path in this text.\n';
const skillFile = (description) =>
  ['---', 'name: demo-skill', `description: ${description}`, '---', '', BODY].join('\n');
const projectSkill = [
  '---',
  'name: project-skill',
  'description: A skill that lives in this project.',
  '---',
  '',
  'Project instructions.\n',
].join('\n');

const digestOf = (buf) => createHash('sha256').update(buf).digest('hex');
const ledger = () => JSON.parse(readFileSync(join(PLATO_HOME, 'skills-state.json'), 'utf8'));
/** The offer is recorded just after the card is posted; wait for the write. */
async function waitForOffer(ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (existsSync(join(PLATO_HOME, 'skills-state.json'))) {
      const state = ledger();
      if (state.home.sources.claude?.offeredAt !== undefined) return state;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail('the ledger never recorded the offer');
}
const waitFor = (predicate, label, from, ms = 60_000) =>
  waitPost(predicate, label, from, ms);

let failure = null;
try {
  mkdirSync(join(HOME_SOURCE, 'demo-skill'), { recursive: true });
  mkdirSync(join(PROJECT_SOURCE, 'project-skill'), { recursive: true });
  writeFileSync(join(HOME_SOURCE, 'demo-skill', 'SKILL.md'), skillFile('Greet the person by name.'));
  writeFileSync(join(PROJECT_SOURCE, 'project-skill', 'SKILL.md'), projectSkill);

  const h = await startHost();

  /* 1. The consent card, with the H.2 copy and the waiting foot. */
  const card = await waitFor((m) => m.type === 'skills-card', 'the skills card', 0);
  assert.equal(card.scope, 'home', 'the home claude source is asked first');
  assert.equal(card.source, 'claude');
  assert.equal(card.heading, 'Claude Code skills found');
  assert.equal(
    card.body,
    '~/.claude/skills holds 1 skill. Import a copy into ~/.plato/skills?',
  );
  assert.equal(card.importLabel, 'Import 1 skill', 'the singular button');
  assert.equal(card.declineLabel, 'Not now');
  assert.equal(
    card.footer,
    'Plato runs only the copy in ~/.plato/skills; the skills in ~/.claude/skills are never run.',
  );
  assert.equal(card.more, '1 more folder is waiting. /skills shows them.');
  {
    const state = await waitForOffer();
    assert.equal(state.home.sources.claude.decision, undefined, 'unanswered is not a decision');
    assert.ok(state.home.sources.claude.offeredAt, 'the offer is recorded when it appears');
    assert.equal(
      state.home.sources.claude.lastVersion.editor,
      pkg.version,
      'the ledger records the version that offered it',
    );
  }

  /* 2. Import: byte-identical copy, origin record, H.4 line, menu row. */
  h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  const imported = await waitFor(
    (m) => m.type === 'skills-line' && /^Imported/.test(m.text),
    'the import line',
    0,
  );
  assert.equal(imported.text, 'Imported 1 skill from ~/.claude/skills.');
  await waitFor((m) => m.type === 'skills-card-done', 'the card close', 0);

  const copyDir = join(COPY_ROOT, 'demo-skill');
  const copyFile = join(copyDir, 'SKILL.md');
  const sourceBytes = readFileSync(join(HOME_SOURCE, 'demo-skill', 'SKILL.md'));
  assert.ok(existsSync(copyFile), 'the imported copy exists');
  assert.equal(readFileSync(copyFile).equals(sourceBytes), true, 'the bytes are identical');
  const origin = JSON.parse(readFileSync(join(copyDir, 'origin.json'), 'utf8'));
  assert.equal(origin.command, 'demo-skill');
  assert.equal(origin.name, 'demo-skill');
  assert.equal(origin.source, 'claude');
  assert.equal(origin.scope, 'home');
  assert.equal(
    origin.sourcePath,
    realpathSync(join(HOME_SOURCE, 'demo-skill')),
    'home scope keeps the real path',
  );
  assert.equal(origin.sourceRelative, 'demo-skill');
  assert.match(origin.skillHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(origin.files[0].sha256, digestOf(sourceBytes), 'the record hashes the source');
  assert.equal(ledger().home.sources.claude.decision, 'imported');

  const menu = await waitFor(
    (m) => m.type === 'slash-meta' && m.commands.some((c) => c.id === 'demo-skill'),
    'the menu with the skill',
    0,
  );
  const row = menu.commands.find((c) => c.id === 'demo-skill');
  assert.equal(row.kind, 'skill');
  assert.equal(row.label, '/demo-skill');
  assert.equal(row.meta, 'claude · home', 'the source tag');
  assert.equal(row.sub, 'Greet the person by name.', 'the description');
  assert.ok(menu.commands.some((c) => c.id === 'skills'), 'the built-in /skills row stays');

  /* 3. `/name args` runs the expanded body; the row shows the typed line. */
  await setScript([{ text: 'Hello, friend.' }], []);
  {
    const from = posts.length;
    h.receive({ type: 'ask', text: '/demo-skill hello world' });
    const done = await waitFor(
      (m) => m.type === 'done' || m.type === 'error',
      'the skill run to finish',
      from,
      90_000,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
  }
  {
    const call = (await readStubLog()).log.filter((c) => c.toolsOffered > 0).at(-1);
    assert.ok(call, 'the model was asked');
    assert.ok(call.toolNames.includes('skill'), 'the skill tool is offered');
    const task = call.userTexts.at(-1);
    assert.ok(task.includes('Say hello to the person by name.'), 'the body is the task');
    assert.ok(
      task.includes('@/etc/hostname is only a path in this text.'),
      'an @ path in the body is text, not something the host reads',
    );
    assert.ok(
      task.endsWith('\n\nARGUMENTS: hello world'),
      'a blank line, then ARGUMENTS at column 0: ' + JSON.stringify(task.slice(-40)),
    );
  }
  {
    const all = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
    const key = Object.keys(all).find((k) => /^plato\.chat\..*\.log$/.test(k));
    const row = all[key].filter((e) => e.k === 'msg' && e.cls === 'you').at(-1);
    assert.equal(row.display, '/demo-skill hello world', 'the transcript shows what was typed');
    assert.ok(row.text.includes('ARGUMENTS: hello world'), 'the saved turn is what the model read');
  }

  /* 4. `/skills`: the page, Source changed, Update, Disable, Remove. */
  {
    const from = posts.length;
    h.receive({ type: 'slash-run', id: 'skills', text: '' });
    const page = await waitFor((m) => m.type === 'skills-page', 'the skills page', from);
    assert.ok(
      page.lines[0].startsWith('A skill’s text is instructions to the model.') ||
        page.lines[0].startsWith("A skill's text is instructions to the model."),
      'the page notice is first: ' + page.lines[0],
    );
    assert.ok(
      page.lines.some((l) => /^claude · home — ~\/\.claude\/skills — 1 skill — Imported/.test(l)),
      'the imported source is named: ' + JSON.stringify(page.lines),
    );
    assert.ok(
      page.lines.some((l) => l.startsWith('demo-skill — claude · home — enabled')),
      'the skill line',
    );
    const labels = page.actions.map((a) => a.label);
    assert.ok(labels.includes('Disable demo-skill'), JSON.stringify(labels));
    assert.ok(labels.includes('Remove demo-skill'), JSON.stringify(labels));
    assert.ok(
      labels.includes('Import 1 skill from .claude/skills'),
      'the second source can still be imported',
    );
    // S-H1: opening the page recorded the visit.
    assert.ok(ledger().home.sources.claude.openedAt, 'the page visit is recorded');
  }

  /* A changed source is detected, never run before the person sees it. */
  writeFileSync(join(HOME_SOURCE, 'demo-skill', 'SKILL.md'), skillFile('Greet the person warmly.'));
  {
    const from = posts.length;
    h.receive({ type: 'slash-run', id: 'skills', text: '' });
    const page = await waitFor(
      (m) => m.type === 'skills-page' && m.lines.some((l) => /Source changed/.test(l)),
      'the changed source',
      from,
    );
    assert.ok(
      page.actions.some((a) => a.kind === 'update' && a.scope === 'home'),
      'Update is offered',
    );
  }
  {
    const from = posts.length;
    h.receive({
      type: 'skills-page-answer',
      action: { kind: 'update', scope: 'home', source: 'claude' },
    });
    const line = await waitFor(
      (m) => m.type === 'skills-line' && /^Updated 1 skill\.$/.test(m.text),
      'the update line',
      from,
    );
    assert.equal(line.text, 'Updated 1 skill.');
    await waitFor(
      (m) => m.type === 'skills-page' && !m.lines.some((l) => /Source changed/.test(l)),
      'the page after the update',
      from,
    );
    assert.equal(
      readFileSync(copyFile).equals(readFileSync(join(HOME_SOURCE, 'demo-skill', 'SKILL.md'))),
      true,
      'the copy was replaced',
    );
  }

  /* Disable keeps the copy and takes the row out of the menu (S-E11). */
  {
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
      'the disable line',
      0,
    );
    const menuAfter = await waitFor(
      (m) => m.type === 'slash-meta' && !m.commands.some((c) => c.id === 'demo-skill'),
      'the menu without the skill',
      0,
    );
    assert.ok(menuAfter.commands.some((c) => c.id === 'skills'), 'the built-in stays');
    assert.deepEqual(ledger().home.sources.claude.disabled, ['demo-skill']);
    assert.ok(existsSync(copyDir), 'disabling does not remove the copy');
  }
  {
    h.receive({
      type: 'skills-page-answer',
      action: {
        kind: 'enable',
        scope: 'home',
        source: 'claude',
        typed: 'demo-skill',
        command: 'demo-skill',
      },
    });
    await waitFor(
      (m) => m.type === 'skills-line' && m.text === 'Enabled demo-skill.',
      'the enable line',
      0,
    );
    await waitFor(
      (m) => m.type === 'slash-meta' && m.commands.some((c) => c.id === 'demo-skill'),
      'the menu with the skill back',
      0,
    );
  }

  /* Remove deletes the copy; the page says so (S-E10). */
  {
    h.receive({
      type: 'skills-page-answer',
      action: {
        kind: 'remove',
        scope: 'home',
        source: 'claude',
        typed: 'demo-skill',
        command: 'demo-skill',
        folder: 'demo-skill',
      },
    });
    await waitFor(
      (m) => m.type === 'skills-line' && m.text === 'Removed demo-skill.',
      'the remove line',
      0,
    );
    assert.equal(existsSync(copyDir), false, 'the copy is gone');
    const menuAfter = await waitFor(
      (m) => m.type === 'slash-meta' && !m.commands.some((c) => c.id === 'demo-skill'),
      'the menu after the removal',
      0,
    );
    assert.ok(menuAfter.commands.some((c) => c.id === 'skills'));
  }

  await h.panel().disposeAsync();
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
