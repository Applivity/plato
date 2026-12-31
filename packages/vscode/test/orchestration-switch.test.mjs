/**
 * D49kr: switching the orchestration mode from Settings.
 *
 * 1. A real change shows in the chat at once: the host posts a background
 *    settings payload (open:false) with the new mode and the flash, posts the
 *    muted system line, and keeps that line in the chat log. Re-clicking the
 *    active card changes nothing — no line, no flash.
 * 2. Academy with no ~/.plato/ACADEMY.yaml: the confirm's Create and switch
 *    (create:true) writes the starter council — the same body open-academy
 *    writes — sets orchestration=academy, and re-pushes settings and the
 *    flash. An existing ACADEMY.yaml is never overwritten.
 * 3. Running Academy with no council file refuses with the plain sentence.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  STATE,
  posts,
  settings as baseSettings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const LINE_DUO = 'Orchestration: Duo — applies from the next message.';
const LINE_ACADEMY = 'Orchestration: Academy — applies from the next message.';
const LINE_CREATED_FLASH = 'Academy council created — applies from the next message.';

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
const settingsOf = (from) =>
  posts.slice(from).filter((m) => m.type === 'settings');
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

const host = await startHost({ settings: { ...baseSettings, 'plato.orchestration': 'solo' } });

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

// 2. Academy confirmed with no council file: the starter council is written
//    and the mode switches.
{
  ok(!existsSync(academyFile), 'no ACADEMY.yaml before the switch');
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'academy', create: true });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'academy'
      && typeof m.flash === 'string',
    'the settings payload for the Academy switch',
    from,
  );
  eq(settings.flash, LINE_CREATED_FLASH, 'the flash names the created council');
  eq(settings.open, false, 'the Academy switch payload is also background');
  ok(existsSync(academyFile), 'ACADEMY.yaml is written before the switch');
  const text = readFileSync(academyFile, 'utf8');
  ok(/Aristotle/.test(text) && /Pythagoras/.test(text), 'the starter council names Aristotle and Pythagoras');
  eq((text.match(/^  - name: /gm) || []).length, 2, 'the starter council has two philosophers (Plato is the implicit doer)');
  ok(
    noticesOf(from).some((m) => m.text === LINE_ACADEMY),
    'the mode change posts the Academy chat line',
  );
  const st = settings.orchestration.academy;
  ok(st && st.available === true, 'the payload now reports the council file as available');
  eq(st.members.filter((m) => m.kind === 'philosopher').length, 2, 'two philosophers are in the starter council');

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
  eq(readFileSync(academyFile, 'utf8'), created, 'open-academy writes the same starter body');
}

// An existing ACADEMY.yaml is never overwritten by create:true.
{
  // Switch away first (a real change), then put a custom council in place.
  host.receive({ type: 'set-orchestration', mode: 'solo' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'solo'
      && typeof m.flash === 'string',
    'the settings payload for the Solo switch',
  );
  // Take the file the host just wrote and change its name; it stays valid.
  const custom = readFileSync(academyFile, 'utf8').replace(
    /^academy:\n/m,
    'academy:\n  name: MyCouncil\n',
  );
  writeFileSync(academyFile, custom, 'utf8');
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'academy', create: true });
  const settings = await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'academy'
      && typeof m.flash === 'string',
    'the settings payload for the switch with an existing council',
    from,
  );
  eq(settings.flash, LINE_ACADEMY, 'no created-council flash when the file already exists');
  eq(readFileSync(academyFile, 'utf8'), custom, 'the existing ACADEMY.yaml is untouched');
  eq(settings.orchestration.academy.name, 'MyCouncil', 'the payload reports the existing council');
}

// 3. Academy running with no council file refuses with the plain sentence.
{
  rmSync(academyFile);
  host.receive({ type: 'set-orchestration', mode: 'solo' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'solo'
      && typeof m.flash === 'string',
    'the settings payload for the Solo switch before the refusal',
  );
  const from = posts.length;
  host.receive({ type: 'set-orchestration', mode: 'academy' });
  await waitPost(
    (m) => m.type === 'settings' && m.orchestration?.mode === 'academy',
    'the settings payload for the Academy switch without a council',
    from,
  );
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Say hello.' });
  const err = await waitPost(
    (m) => m.type === 'error' || m.type === 'done',
    'the Academy refusal',
    mark,
  );
  eq(err.type, 'error', 'the run is refused, not started');
  eq(
    err.text,
    'Academy mode needs a council file (~/.plato/ACADEMY.yaml). Open Settings → Orchestration → Academy to create one, or switch to Solo or Duo.',
    'the refusal names the file and the way forward without jargon',
  );
}

console.log(`orchestration switch: ${checks} checks passed`);
await host.panel().disposeAsync();
stub.kill();
process.exit(0);
