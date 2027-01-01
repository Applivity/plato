/**
 * D49kr + D49kw: switching the orchestration mode from Settings.
 *
 * 1. A real change shows in the chat at once: the host posts a background
 *    settings payload (open:false) with the new mode and the flash, posts the
 *    muted system line, and keeps that line in the chat log. Re-clicking the
 *    active card changes nothing — no line, no flash.
 * 2. Choosing Academy just works, like Duo: with no ~/.plato/ACADEMY.yaml the
 *    host writes the default Academy (the same body open-academy writes) and
 *    switches in the same step, with the same flash and chat line. An existing
 *    ACADEMY.yaml is never overwritten; a failed write shows the error and
 *    leaves the mode as it was.
 * 3. Running Academy with the file missing (deleted outside the app) writes
 *    the default Academy and continues. A broken file still refuses with its
 *    TeamConfigError message.
 */
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  STATE,
  posts,
  setScript,
  settings as baseSettings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const LINE_DUO = 'Orchestration: Duo — applies from the next message.';
const LINE_ACADEMY = 'Orchestration: Academy — applies from the next message.';

let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const eq = (a, b, why) => {
  assert.equal(a, b, why);
  checks += 1;
};

const stateFile = () => join(STATE, 'workspace-state.json');
function logRows() {
  const all = JSON.parse(readFileSync(stateFile(), 'utf8'));
  const key = Object.keys(all).find((k) => /^plato\.chat\..*\.log$/.test(k));
  assert.ok(key, 'the chat log is persisted in workspaceState');
  return all[key];
}
const noticesOf = (from) =>
  posts.slice(from).filter((m) => m.type === 'notice');
/** The stored log is written asynchronously; poll until the row lands. */
async function waitLog(predicate, label, timeoutMs = 3000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const rows = logRows();
    if (rows.some(predicate)) return rows;
    if (Date.now() > until) {
      assert.fail(`timeout waiting for ${label} in the chat log`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}
const academyFile = join(PLATO_HOME, 'ACADEMY.yaml');

const host = await startHost({
  settings: { ...baseSettings, 'plato.orchestration': 'solo' },
});

// 1. A real mode change: background settings payload, flash and chat line.
{
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'duo' });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'duo'
      && typeof m.flash === 'string',
    'the settings payload for the duo switch',
    from,
  );
  eq(settings.open, false, 'the settings payload is a background one (open:false)');
  eq(settings.flash, LINE_DUO, 'the flash wording matches the chat line');
  eq(settings.orchestration.mode, 'duo', 'the payload carries the new mode');

  const notice = noticesOf(from).find((m) => m.text === LINE_DUO);
  ok(notice !== undefined, 'the muted chat line is posted to the page');
  const rows = await waitLog(
    (r) => r.k === 'msg' && r.text === LINE_DUO,
    'the mode-change chat line',
  );
  const last = rows[rows.length - 1];
  ok(
    last && last.k === 'msg' && last.cls === 'sys' && last.text === LINE_DUO,
    'the chat line is pushed to the chat log as a system row',
  );
  ok(
    posts.slice(from).filter((m) => m.type === 'settings').every((m) => m.open === false),
    'no settings payload asks the page to open Settings',
  );
}

// Re-clicking the active card: nothing changed, so no line and no flash.
{
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'duo' });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'duo',
    'the settings payload for the same-mode click',
    from,
  );
  eq(settings.flash, undefined, 'a same-mode click carries no flash');
  ok(
    noticesOf(from).every((m) => m.text !== LINE_DUO),
    'a same-mode click posts no chat line',
  );
  await new Promise((r) => setTimeout(r, 150));
  const rows = logRows();
  eq(
    rows.filter((r) => r.k === 'msg' && r.text === LINE_DUO).length,
    1,
    'the chat log gains no second line',
  );
}

// 2. Choosing Academy with no ACADEMY.yaml: the default Academy is written and
//    the mode switches in the same step — no confirm, no extra flag.
{
  ok(!existsSync(academyFile), 'no ACADEMY.yaml before the switch');
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'academy' });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'academy'
      && typeof m.flash === 'string',
    'the settings payload for the Academy switch',
    from,
  );
  eq(settings.flash, LINE_ACADEMY, 'the flash is the ordinary Academy line');
  eq(settings.open, false, 'the Academy switch payload is also background');
  ok(existsSync(academyFile), 'ACADEMY.yaml is written before the switch');
  const text = readFileSync(academyFile, 'utf8');
  ok(/Aristotle/.test(text) && /Pythagoras/.test(text),
    'the default Academy names Aristotle and Pythagoras');
  eq((text.match(/^  - name: /gm) || []).length, 2,
    'the default Academy has two philosophers (Plato is the implicit doer)');
  ok(/^academy:\n  name: Lyceum$/m.test(text),
    'the default Academy is named Lyceum in the file');
  ok(
    noticesOf(from).some((m) => m.text === LINE_ACADEMY),
    'the mode change posts the Academy chat line',
  );
  const st = settings.orchestration.academy;
  ok(st && st.available === true, 'the payload reports the Academy file as available');
  eq(st.name, 'Lyceum', 'the payload names the default Academy Lyceum');
  eq(st.members.filter((m) => m.kind === 'philosopher').length, 2,
    'two philosophers are in the default Academy');

  // open-academy writes the same body when the file is missing.
  const created = text;
  rmSync(academyFile);
  const reopenMark = posts.length;
  host.receive({ type: 'open-academy' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.academy?.available === true,
    'the settings payload after open-academy',
    reopenMark,
  );
  eq(readFileSync(academyFile, 'utf8'), created,
    'open-academy writes the same default Academy body');
}

// An existing ACADEMY.yaml is never overwritten by choosing Academy.
{
  const soloFrom = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'solo' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'solo'
      && typeof m.flash === 'string',
    'the settings payload for the Solo switch',
    soloFrom,
  );
  // Take the file the host wrote and change its name; it stays valid.
  const custom = readFileSync(academyFile, 'utf8').replace(
    /^  name: Lyceum$/m,
    '  name: MyAcademy',
  );
  writeFileSync(academyFile, custom, 'utf8');
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'academy' });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'academy'
      && typeof m.flash === 'string',
    'the settings payload for the switch with an existing Academy',
    from,
  );
  eq(settings.flash, LINE_ACADEMY, 'the ordinary Academy flash still shows');
  eq(readFileSync(academyFile, 'utf8'), custom, 'the existing ACADEMY.yaml is untouched');
  eq(settings.orchestration.academy.name, 'MyAcademy', 'the payload reports the existing Academy');
}

// A failed write shows the error and leaves the mode as it was.
{
  const soloFrom = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'solo' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'solo'
      && typeof m.flash === 'string',
    'the settings payload for Solo before the failed write',
    soloFrom,
  );
  rmSync(academyFile);
  chmodSync(PLATO_HOME, 0o555);
  try {
    const from = posts.length;
    host.receive({ type: 'set-orchestration', mode: 'academy' });
    const settings = await waitPost(
      (m) => m.type === 'settings' && typeof m.flash === 'string',
      'the settings payload with the write error',
      from,
    );
    eq(settings.flashError, true, 'the flash is an error');
    ok(String(settings.flash).startsWith('ACADEMY.yaml could not be created — '),
      'the error names the file that could not be created');
    eq(settings.orchestration.mode, 'solo', 'the mode did not switch');
    ok(!existsSync(academyFile), 'no ACADEMY.yaml was written');
    ok(noticesOf(from).every((m) => m.text !== LINE_ACADEMY),
      'no Academy chat line is posted');
  } finally {
    chmodSync(PLATO_HOME, 0o755);
  }
}

// 3. Running Academy with the file missing: the default Academy is written
//    and the run continues.
{
  const acadFrom = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'academy' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'academy'
      && typeof m.flash === 'string',
    'the settings payload for Academy before the delete',
    acadFrom,
  );
  rmSync(academyFile);
  ok(!existsSync(academyFile), 'ACADEMY.yaml is deleted outside the app');
  await setScript(
    [{ text: 'I fixed the bug.' }],
    [{ action: 'noop' }, { action: 'noop' }, { action: 'noop' }],
  );
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Say hello.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the Academy run with a missing file to finish',
    mark,
    30_000,
  );
  eq(done.type, 'done', `the run continues: ${String(done.text || '')}`);
  ok(existsSync(academyFile), 'the default Academy is written and the run continues');
  ok(/Aristotle/.test(readFileSync(academyFile, 'utf8')), 'the written file is the default Academy');
  ok(String(done.text.obs).startsWith('observers 2 checks'),
    'both default philosophers watched the run');
  ok(/^academy:\n  name: Lyceum$/m.test(readFileSync(academyFile, 'utf8')),
    'the run-time default file is named Lyceum');
  // D49lc: the run-start notice names the team with the default name, then
  // the team card payload carries the same name (the card heading is just
  // "Team" on the page).
  const teamPost = posts.slice(mark).find((m) => m.type === 'team');
  eq(teamPost?.name, 'Lyceum', 'the team card payload carries the default name');
  const activeNotices = posts.slice(mark).filter(
    (m) => m.type === 'notice' && /^Academy ".*" active$/.test(String(m.text)),
  );
  eq(activeNotices.length, 1, 'one run-start Academy notice is posted');
  eq(activeNotices[0]?.text, 'Academy "Lyceum" active',
    'the run-start notice names the default Academy');
  ok(
    !posts.slice(mark).some((m) => String(m.text ?? '').includes('unnamed')),
    'nothing posted at run start says unnamed',
  );
  await new Promise((r) => setTimeout(r, 300));
}

// 3b. An existing ACADEMY.yaml with no name is displayed as "Lyceum"
//     everywhere: the settings payload and the team card.
{
  const body = readFileSync(academyFile, 'utf8').replace(/^  name: Lyceum\n/m, '');
  ok(!/name: Lyceum/.test(body), 'the test file has no academy name line');
  writeFileSync(academyFile, body, 'utf8');
  const stFrom = posts.length;
  host.receive({ type: 'openSettings' });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.academy?.available === true,
    'the settings payload for an unnamed file',
    stFrom,
  );
  eq(settings.orchestration.academy.name, 'Lyceum',
    'an unnamed Academy file is shown as Lyceum in Settings');
  await setScript(
    [{ text: 'Done again.' }],
    [{ action: 'noop' }, { action: 'noop' }, { action: 'noop' }],
  );
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Say hello again.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the run with an unnamed Academy file to finish',
    mark,
    30_000,
  );
  eq(done.type, 'done', `the run continues: ${String(done.text || '')}`);
  const teamPost = posts.slice(mark).find((m) => m.type === 'team');
  eq(teamPost?.name, 'Lyceum', 'the team payload shows Lyceum for an unnamed file');
  const activeNotices = posts.slice(mark).filter(
    (m) => m.type === 'notice' && /^Academy ".*" active$/.test(String(m.text)),
  );
  eq(activeNotices.length, 1, 'one run-start Academy notice is posted');
  eq(activeNotices[0]?.text, 'Academy "Lyceum" active',
    'the run-start notice shows Lyceum for an unnamed file');
  ok(
    !posts.slice(mark).some((m) => String(m.text ?? '').includes('unnamed')),
    'nothing posted says unnamed for an unnamed file',
  );
  await new Promise((r) => setTimeout(r, 300));
}

// A broken ACADEMY.yaml still refuses with its TeamConfigError message.
{
  writeFileSync(
    academyFile,
    [
      'academy:',
      'members:',
      '  - name: only',
      '    model: stub:stub-model',
      '',
    ].join('\n'),
    'utf8',
  );
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Say hello.' });
  const err = await waitPost(
    (m) => m.type === 'error' || m.type === 'done',
    'the broken-file refusal',
    mark,
    30_000,
  );
  eq(err.type, 'error', 'a broken file refuses the run');
  eq(
    err.text,
    'ACADEMY.yaml: 1 philosopher — an Academy needs at least 2',
    'the refusal is the parser error, in Academy words',
  );
}

console.log(`orchestration switch: ${checks} checks passed`);
await host.panel().disposeAsync();
stub.kill();
process.exit(0);
