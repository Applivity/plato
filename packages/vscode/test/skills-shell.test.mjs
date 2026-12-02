/**
 * Skills that run shell blocks, editor side (phase 2, D49gd).
 *
 * Core owns the block scan, the argument substitution and the pinned
 * sentences. This package owns the runner: a skill's command must meet the
 * same mode rule, the same approval card and the same executor as a command
 * the model typed, and a body with no block must behave exactly as before.
 *
 * What is proved here:
 *
 *   1. a body with no block delegates to the plain expansion (`/name args`);
 *   2. in plan, a read-only command runs with no card and its output lands in
 *      the task;
 *   3. in plan, a writing command draws the mode card with the actual command;
 *      Not now sends the pinned sentence and runs nothing, and approving
 *      switches to edit, asks on the ordinary approval card, then runs;
 *   4. in edit, a command asks on the ordinary card; a failed command sends
 *      core's failed sentence and no body;
 *   5. in auto, a command runs with no card;
 *   6. the final-text cap sends core's too-long sentence and no body;
 *   7. `/skills` carries core's one-line note under a skill with blocks.
 *
 * Not covered here: the timeout sentence. The host leaves the executor's
 * 120s timeout unset, and a test cannot wait that long; core covers the
 * outcome-to-sentence mapping, and the host's mapping line is shared with
 * `failed`.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ROOT,
  STATE,
  posts,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');
const MARKER = join(ROOT, 'skill-shell-marker.txt');

const skillFile = (name, description, body) =>
  ['---', `name: ${name}`, `description: ${description}`, '---', '', body].join('\n');
const SKILLS = {
  quiet: skillFile('quiet-skill', 'A skill with no commands.', 'Plain body.\n'),
  read: skillFile('read-skill', 'A read-only command.', 'Read it: !`pwd`\n'),
  write: skillFile('write-skill', 'A writing command.', 'Write it: !`touch skill-shell-marker.txt`\n'),
  fail: skillFile('fail-skill', 'A command that fails.', 'Fail: !`false`\n'),
  long: skillFile(
    'long-skill',
    'A body that grows past the cap.',
    'a'.repeat(127_900) + '\n!`head -c 8000 /dev/zero | tr \'\\0\' \'a\'`\n',
  ),
};
const SHELL_LINE =
  '  This skill runs 1 shell command; each one follows the current mode and its approval card.';
const DECLINED = 'Plato did not run this skill: the command was not approved.';
const FAILED = 'Plato stopped this skill: the command failed. The skill text was not sent.';

const waitFor = (predicate, label, from, ms = 60_000) => waitPost(predicate, label, from, ms);
const slice = (from) => posts.slice(from);
const lastYouRow = () => {
  const all = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
  const key = Object.keys(all).find((k) => /^plato\.chat\..*\.log$/.test(k));
  return all[key].filter((e) => e.k === 'msg' && e.cls === 'you').at(-1);
};

let failure = null;
try {
  for (const [name, text] of Object.entries(SKILLS)) {
    mkdirSync(join(SOURCE, name), { recursive: true });
    writeFileSync(join(SOURCE, name, 'SKILL.md'), text);
  }

  const h = await startHost();
  // Import the whole source through the consent card.
  await waitFor((m) => m.type === 'skills-card', 'the skills card', 0);
  h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  await waitFor((m) => m.type === 'skills-card-done', 'the card answer', 0);

  /* 7. The page note sits under each skill that runs commands. */
  {
    const from = posts.length;
    h.receive({ type: 'slash-run', id: 'skills', text: '' });
    const page = await waitFor((m) => m.type === 'skills-page', 'the skills page', from);
    assert.equal(
      page.lines.filter((l) => l === SHELL_LINE).length,
      4,
      'one note under each of the four command skills',
    );
    const quietAt = page.lines.findIndex((l) => /^quiet-skill — /.test(l));
    assert.ok(quietAt >= 0, 'the quiet skill is listed');
    assert.notEqual(page.lines[quietAt + 1], SHELL_LINE, 'no note under a skill with no commands');
  }

  /* 1. No block: the plain expansion, with the ARGUMENTS line. */
  {
    await setScript([{ text: 'Quiet done.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/quiet-skill x' });
    const done = await waitFor(
      (m) => m.type === 'done' || m.type === 'error',
      'the quiet run',
      from,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(lastYouRow().text.endsWith('\n\nARGUMENTS: x'), 'the plain append is unchanged');
    assert.equal(
      slice(from).some((m) => m.type === 'approval' || m.type === 'mode-request'),
      false,
      'no card for a body with no command',
    );
  }

  /* 2. Plan + a read-only command: runs with no card, output in the task. */
  h.receive({ type: 'mode', value: 'plan' });
  {
    await setScript([{ text: 'Read done.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/read-skill' });
    const done = await waitFor(
      (m) => m.type === 'done' || m.type === 'error',
      'the read-only run',
      from,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(lastYouRow().text.includes(ROOT), 'pwd output replaced the block: ' + lastYouRow().text);
    assert.equal(
      slice(from).some((m) => m.type === 'approval' || m.type === 'mode-request'),
      false,
      'plan runs a read-only command without a card',
    );
  }

  /* 3a. Plan + a writing command: the mode card names the command; Not now. */
  {
    rmSync(MARKER, { force: true });
    const from = posts.length;
    h.receive({ type: 'ask', text: '/write-skill' });
    const card = await waitFor((m) => m.type === 'mode-request', 'the mode card', from);
    assert.equal(card.current, 'plan');
    assert.equal(card.mode, 'edit');
    assert.ok(
      card.reason.includes('touch skill-shell-marker.txt'),
      'the card shows the actual command: ' + card.reason,
    );
    h.receive({ type: 'mode-request-answer', allow: false });
    const err = await waitFor(
      (m) => m.type === 'error' && m.text === DECLINED,
      'the declined sentence',
      from,
    );
    assert.ok(err);
    assert.equal(existsSync(MARKER), false, 'Not now runs nothing');
    assert.equal(slice(from).some((m) => m.type === 'run-started'), false, 'no run started');
  }

  /* 3b. Approving the mode card asks on the ordinary card, then runs. */
  {
    const from = posts.length;
    h.receive({ type: 'ask', text: '/write-skill' });
    await waitFor((m) => m.type === 'mode-request', 'the mode card again', from);
    h.receive({ type: 'mode-request-answer', allow: true });
    const approval = await waitFor((m) => m.type === 'approval', 'the shell approval', from);
    assert.ok(
      approval.preview.includes('touch skill-shell-marker.txt'),
      'the ordinary card previews the command: ' + approval.preview,
    );
    await setScript([{ text: 'Write done.' }], []);
    h.receive({ type: 'approve', value: 'yes' });
    const done = await waitFor(
      (m) => m.type === 'done' || m.type === 'error',
      'the approved write run',
      from,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(existsSync(MARKER), true, 'the approved command ran');
  }

  /* 4. Edit + a failing command: the ordinary card, then the failed sentence. */
  {
    const from = posts.length;
    h.receive({ type: 'ask', text: '/fail-skill' });
    await waitFor((m) => m.type === 'approval', 'the failing approval', from);
    h.receive({ type: 'approve', value: 'yes' });
    const err = await waitFor((m) => m.type === 'error' && m.text === FAILED, 'the failed sentence', from);
    assert.ok(err);
    assert.equal(slice(from).some((m) => m.type === 'run-started'), false, 'no body was sent');
  }

  /* 5. Auto: no card, the command runs. */
  h.receive({ type: 'mode', value: 'auto' });
  {
    rmSync(MARKER, { force: true });
    await setScript([{ text: 'Auto done.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/write-skill' });
    const done = await waitFor(
      (m) => m.type === 'done' || m.type === 'error',
      'the auto run',
      from,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(existsSync(MARKER), true, 'auto ran the command');
    assert.equal(
      slice(from).some((m) => m.type === 'approval' || m.type === 'mode-request'),
      false,
      'auto draws no card',
    );
  }

  /* 6. The final-text cap: core's sentence, and no body. */
  {
    const from = posts.length;
    h.receive({ type: 'ask', text: '/long-skill' });
    const err = await waitFor(
      (m) => m.type === 'error' && /^Skill "long-skill" is too long to load \(\d+ characters\)\.$/.test(String(m.text)),
      'the too-long sentence',
      from,
    );
    assert.ok(err);
    assert.equal(slice(from).some((m) => m.type === 'run-started'), false, 'no body was sent');
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
