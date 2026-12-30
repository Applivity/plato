/**
 * D49jj: the Worker prompt view and the former-default PLATO.md notice.
 *
 * Founder decision (2026-12-30): the worker prompt is additive — core fixed
 * prompt, bundled guidance, then the user's files, then host paragraphs.
 *   - /system-prompt and the Settings → Workers row no longer write the
 *     bundled default into PLATO.md; they open a read-only view of every part
 *     and its size, with "Edit my PLATO.md" creating core's short starter
 *     (PLATO_MD_STARTER) when the project file is missing.
 *   - A PLATO.md byte-identical to a shipped default is skipped by core and
 *     the host shows ONE notice per workspace (per file), with Reset to
 *     built-in: PLATO.md.bak is saved next to it, then the starter is written.
 *     Nothing is changed without the click, and a file that changed since the
 *     notice is left alone.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  PLATO_HOME,
  ROOT,
  STATE,
  posts,
  requests,
  setScript,
  settings,
  startHost,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);
const core = await import('../../core/dist/src/index.js');
const { buildPromptView, PROMPT_WARN_TOKENS } = await import('../out/promptView.js');

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const has = (text, why) => ok(script.includes(text), why);

/* ------------------------------------------------------------- the page */

has('function showPrompt(m) {', 'the page has the read-only prompt view renderer');
ok(html.includes('body.show-prompt #promptPage { display:flex;'),
  'the prompt page takes the window when open');
has("case 'system-prompt': showPrompt(m); break;", 'the page opens on the system-prompt message');
has("case 'prompt-copy': showPromptCopy(m); break;", 'the page draws the former-default notice card');
has("case 'prompt-copy-open': showPromptCopy(t); break;", 'replay rebuilds the notice card from the log');
has("mk('Reset to built-in', 'btn btn-primary'", 'the notice offers Reset to built-in');
has("mk('Not now', 'btn btn-secondary'", 'the notice can be dismissed without a change');
has("vsapi.postMessage({ type: 'plato-copy-reset', which: card.dataset.which });",
  'Reset posts the file it belongs to');
has("type: 'plato-edit'", 'the view action posts plato-edit');
has("type: 'plato-copy-reset', which", 'a former-default row in the view offers Reset');
has("line.appendChild(document.createTextNode('Total instructions: '));",
  'the view shows the total instruction size');
has("if (v.total.warn) { tot.appendChild(el('p', 'pwarn', String(v.total.warn))); }",
  'the view shows the soft size warning when the host sends one');
has("sbtn('View worker prompt'", 'the Settings Workers row opens the view');
ok(!script.includes('Create custom PLATO.md'), 'the page no longer offers to copy the bundled default');
ok(!script.includes('Open PLATO.md'), 'the old Open PLATO.md button is gone');
ok(!html.includes('DEFAULT_PLATO_BODY'), 'the bundled default is not referenced by the page');

/* ------------------------------------------------- the pure view builder */

{
  const root = mkdtempSync(join(tmpdir(), 'plato-pv-root-'));
  const home = mkdtempSync(join(tmpdir(), 'plato-pv-home-'));
  const env = { platform: 'darwin', shell: '/bin/bash -c', root };
  const team = { mode: 'duo', watchers: ['Aristotle'] };
  const opts = { root, globalConfigDir: home, modeRequest: true, team, env };
  const buildView = async (o) => {
    const role = await core.buildWorkerRole(o);
    const read = (dir, name) => {
      const p = join(dir, name);
      return existsSync(p) ? readFileSync(p, 'utf8') : null;
    };
    const agentTexts = {};
    for (const rel of core.AGENT_FILE_CANDIDATES) agentTexts[rel] = read(o.root, rel);
    return buildPromptView({
      role,
      globalText: read(o.globalConfigDir, 'PLATO.md'),
      projectText: read(o.root, 'PLATO.md'),
      agentTexts,
      modeText: core.modeParagraph(true),
      teamText: core.teamParagraph(team),
      envText: core.environmentParagraph(env),
    });
  };

  // A. Both user files, one agents file, one duplicate, absent files named.
  const GLOBAL_TEXT = 'Global rule: use tabs.\n';
  const PROJECT_TEXT = 'Project rule: pnpm test.\n';
  const AGENTS_TEXT = 'Agents rule.\n';
  writeFileSync(join(home, 'PLATO.md'), GLOBAL_TEXT, 'utf8');
  writeFileSync(join(root, 'PLATO.md'), PROJECT_TEXT, 'utf8');
  writeFileSync(join(root, 'AGENTS.md'), AGENTS_TEXT, 'utf8');
  writeFileSync(join(root, 'CLAUDE.md'), AGENTS_TEXT, 'utf8');
  const role = await core.buildWorkerRole(opts);
  const view = await buildView(opts);

  ok(
    view.sections.map((s) => s.title).join('|')
      === '1 · Core prompt|2 · Built-in guidance|3 · Your files|Host paragraphs',
    'the sections follow the send order: ' + JSON.stringify(view.sections.map((s) => s.title)),
  );
  const [coreSec, bundledSec, filesSec, hostSec] = view.sections;
  ok(
    coreSec.text === core.CORE_FIXED_PROMPT && coreSec.badge === 'Fixed'
      && coreSec.sub.includes('No file can change it')
      && coreSec.sub.includes(core.CORE_FIXED_PROMPT.length.toLocaleString('en-US') + ' characters'),
    'layer 1 is the fixed core prompt with its size: ' + JSON.stringify(coreSec.sub),
  );
  ok(
    bundledSec.text === core.DEFAULT_PLATO_BODY
      && bundledSec.badge === 'Version ' + core.BUNDLED_GUIDANCE_VERSION
      && bundledSec.sub.includes('cannot replace it')
      && bundledSec.sub.includes(core.DEFAULT_PLATO_BODY.length.toLocaleString('en-US') + ' characters'),
    'layer 2 is the bundled guidance with its version and size: '
      + JSON.stringify(bundledSec.badge),
  );
  ok(
    filesSec.rows.map((r) => r.name).join('|')
      === '~/.plato/PLATO.md|PLATO.md|AGENTS.md|.github/AGENTS.md|CLAUDE.md|.claude/CLAUDE.md',
    'layer 3 lists both user files first, then the agents files in core order: '
      + JSON.stringify(filesSec.rows.map((r) => r.name)),
  );
  ok(
    filesSec.rows[0].state === GLOBAL_TEXT.length + ' characters — added'
      && filesSec.rows[0].text === GLOBAL_TEXT,
    'the global PLATO.md shows its character count and text: '
      + JSON.stringify(filesSec.rows[0].state),
  );
  ok(
    filesSec.rows[1].state === PROJECT_TEXT.length + ' characters — added'
      && filesSec.rows[1].text === PROJECT_TEXT,
    'the project PLATO.md shows its character count and text: '
      + JSON.stringify(filesSec.rows[1].state),
  );
  ok(filesSec.rows[2].state === AGENTS_TEXT.length + ' characters — added',
    'AGENTS.md is used: ' + filesSec.rows[2].state);
  ok(filesSec.rows[3].state === 'Not found — nothing added.', 'a missing agents file is named absent');
  ok(filesSec.rows[4].state === 'Same text as an earlier file — not added again.',
    'a duplicate agents file says why it is not added: ' + filesSec.rows[4].state);
  ok(filesSec.rows[5].state === 'Not found — nothing added.', 'the last missing file is named absent');
  ok(
    filesSec.actions.length === 1 && filesSec.actions[0].label === 'Edit my PLATO.md'
      && filesSec.actions[0].primary === true
      && filesSec.actions[0].message.type === 'plato-edit',
    'the files section offers Edit my PLATO.md',
  );
  ok(
    hostSec.rows.map((r) => r.name).join('|') === 'Mode|Team|Environment'
      && hostSec.rows[0].text === core.modeParagraph(true)
      && hostSec.rows[1].text === core.teamParagraph(team)
      && hostSec.rows[2].text === core.environmentParagraph(env)
      && hostSec.rows[1].text.includes('Aristotle'),
    'the host paragraphs are core\'s own words: ' + JSON.stringify(hostSec.rows.map((r) => r.name)),
  );
  ok(
    view.total.chars === role.system.length
      && view.total.tokens === core.estimatedPromptTokens(role.system)
      && view.total.warn === undefined,
    'the total is the assembled system size, with no warning under the limit: '
      + JSON.stringify(view.total),
  );
  ok(view.intro.includes('read-only'), 'the view says it is read-only');

  // B. Nothing on disk: every user file is named absent.
  const empty = mkdtempSync(join(tmpdir(), 'plato-pv-empty-'));
  const emptyView = await buildView({ ...opts, root: empty, globalConfigDir: mkdtempSync(join(tmpdir(), 'plato-pv-empty-home-')) });
  const er = emptyView.sections[2].rows;
  ok(
    er.every((r) => r.state === 'Not found — nothing added.'),
    'with no files every PLATO.md and agents row is named absent',
  );
  ok(
    emptyView.total.tokens < PROMPT_WARN_TOKENS && emptyView.total.warn === undefined,
    'core + bundled + host paragraphs alone stay under the warning',
  );

  // C. An old copy of the built-in prompt is skipped and offered a reset.
  const oldRoot = mkdtempSync(join(tmpdir(), 'plato-pv-old-'));
  writeFileSync(join(oldRoot, 'PLATO.md'), core.DEFAULT_PLATO_BODY, 'utf8');
  const oldOpts = { ...opts, root: oldRoot, globalConfigDir: mkdtempSync(join(tmpdir(), 'plato-pv-old-home-')) };
  const oldRole = await core.buildWorkerRole(oldOpts);
  ok(
    oldRole.formerDefaults.length === 1 && oldRole.formerDefaults[0].source === 'disk',
    'core reports the copy as a former default',
  );
  const oldView = await buildView(oldOpts);
  const oldRow = oldView.sections[2].rows[1];
  ok(
    oldRow.tone === 'former'
      && oldRow.state === 'A copy of a built-in Plato prompt — not sent.'
      && oldRow.action && oldRow.action.label === 'Reset to built-in'
      && oldRow.action.message.type === 'plato-copy-reset'
      && oldRow.action.message.which === 'project'
      && oldRow.text === undefined,
    'the copy is shown as skipped, with Reset to built-in and no text: ' + JSON.stringify(oldRow),
  );
  ok(
    oldView.total.chars < view.total.chars,
    'the skipped copy adds nothing to the total',
  );

  // D. The soft warning past ~6k tokens.
  const bigRoot = mkdtempSync(join(tmpdir(), 'plato-pv-big-'));
  writeFileSync(join(bigRoot, 'PLATO.md'), 'x'.repeat(20_000), 'utf8');
  const bigView = await buildView({ ...oldOpts, root: bigRoot });
  ok(
    bigView.total.tokens > PROMPT_WARN_TOKENS
      && typeof bigView.total.warn === 'string'
      && bigView.total.warn.includes('more than 6,000'),
    'a long user file triggers the soft warning: ' + JSON.stringify(bigView.total),
  );
  ok(
    bigView.sections[2].rows[1].state.includes('the extra is cut at the layer limit'),
    'a file past the layer limit says the extra is cut: '
      + bigView.sections[2].rows[1].state,
  );
}

/* ------------------------------------------------------------- the host */

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
async function waitFor(predicate, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what);
    await settle(25);
  }
}
const PROJECT_PLATO = join(ROOT, 'PLATO.md');
const GLOBAL_PLATO = join(PLATO_HOME, 'PLATO.md');
const NOTICE_PROJECT = core.formerDefaultNotice({ source: 'disk', path: 'PLATO.md', sha256: '' });
const NOTICE_GLOBAL = core.formerDefaultNotice({ source: 'global', path: '~/.plato/PLATO.md', sha256: '' });

settings['plato.orchestration'] = 'solo';
settings['plato.secrets.protect'] = [];

let failure = null;
try {
  rmSync(PROJECT_PLATO, { force: true });
  rmSync(PROJECT_PLATO + '.bak', { force: true });
  rmSync(GLOBAL_PLATO, { force: true });
  rmSync(GLOBAL_PLATO + '.bak', { force: true });

  const host = await startHost();

  // 1. /system-prompt opens the view and writes nothing.
  let from = posts.length;
  host.receive({ type: 'slash-run', id: 'system-prompt' });
  const opened = await waitPost((m) => m.type === 'system-prompt', 'the prompt view', from);
  ok(
    opened.view && Array.isArray(opened.view.sections)
      && opened.view.sections.length === 4
      && opened.view.sections[0].text === core.CORE_FIXED_PROMPT
      && opened.view.sections[1].badge === 'Version ' + core.BUNDLED_GUIDANCE_VERSION
      && opened.view.sections[2].rows[0].state === 'Not found — nothing added.'
      && opened.view.sections[2].rows[1].state === 'Not found — nothing added.',
    '/system-prompt posts the assembled view with the missing files named absent',
  );
  ok(!existsSync(PROJECT_PLATO), '/system-prompt did not create PLATO.md');
  ok(opened.view.total && opened.view.total.chars > core.DEFAULT_PLATO_BODY.length,
    'the view carries the total size of the assembled prompt');

  // 2. Edit my PLATO.md creates the short starter (never the bundled default).
  const reqFrom = requests.length;
  host.receive({ type: 'plato-edit' });
  await waitFor(() => existsSync(PROJECT_PLATO), 'PLATO.md created');
  ok(
    readFileSync(PROJECT_PLATO, 'utf8') === core.PLATO_MD_STARTER,
    'Edit my PLATO.md creates the file from core\'s short starter',
  );
  ok(
    core.PLATO_MD_STARTER.length < 500 && core.PLATO_MD_STARTER !== core.DEFAULT_PLATO_BODY,
    'the starter is short and is not the bundled default',
  );
  const fresh = await waitPost(
    (m) => m.type === 'system-prompt'
      && m.view.sections[2].rows[1].state.includes('characters — added'),
    'the refreshed view after creation',
    from,
  );
  ok(
    fresh.view.sections[2].rows[1].text === core.PLATO_MD_STARTER,
    'the open view refreshes to show the created file',
  );
  ok(
    requests.slice(reqFrom).some(
      (r) => r.method === 'editor.open' && r.params && r.params.path === PROJECT_PLATO,
    ),
    'the project PLATO.md is opened in the editor',
  );
  // A second click never overwrites the user's text.
  writeFileSync(PROJECT_PLATO, '# my rules\n', 'utf8');
  host.receive({ type: 'plato-edit' });
  await settle(200);
  ok(readFileSync(PROJECT_PLATO, 'utf8') === '# my rules\n',
    'Edit my PLATO.md leaves an existing file alone');

  // 3. Settings Workers payload: ok / missing / copy.
  from = posts.length;
  host.receive({ type: 'openSettings' });
  const s1 = await waitPost((m) => m.type === 'settings' && m.open === true, 'settings', from);
  ok(
    s1.workers && s1.workers.noRoot === false
      && s1.workers.project === 'ok' && s1.workers.global === 'missing',
    'the Workers payload reports the project file ok and the global one missing: '
      + JSON.stringify(s1.workers),
  );
  writeFileSync(PROJECT_PLATO, core.DEFAULT_PLATO_BODY, 'utf8');
  from = posts.length;
  host.receive({ type: 'openSettings' });
  const s2 = await waitPost((m) => m.type === 'settings' && m.open === true, 'settings', from);
  ok(s2.workers.project === 'copy',
    'a former-default project file is reported as copy: ' + JSON.stringify(s2.workers));

  // 4. The notice shows ONCE per workspace: on the next open, not again after.
  await host.panel().disposeAsync();
  await settle(200);
  from = posts.length;
  const host2 = await startHost();
  const notice = await waitPost((m) => m.type === 'prompt-copy', 'the former-default notice', from);
  ok(
    notice.which === 'project' && notice.text === NOTICE_PROJECT
      && notice.editLabel === 'Edit PLATO.md',
    'the notice card names the project file with core\'s sentence: ' + JSON.stringify(notice),
  );
  ok(existsSync(PROJECT_PLATO) && readFileSync(PROJECT_PLATO, 'utf8') === core.DEFAULT_PLATO_BODY,
    'the notice changes nothing on disk');
  const stored = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
  const logKey = Object.keys(stored).find((k) => /^plato\.chat\..+\.log$/.test(k));
  ok(
    stored[logKey].some((e) => e.k === 'prompt-copy-open' && e.text === NOTICE_PROJECT),
    'the notice card is in the stored log',
  );

  await host2.panel().disposeAsync();
  await settle(200);
  from = posts.length;
  const host3 = await startHost();
  await settle(600);
  ok(
    !posts.slice(from).some((m) => m.type === 'prompt-copy'),
    'reopening the workspace does not show the notice again',
  );
  // A run with the copy on disk does not repeat core's bus notice in the chat.
  const runFrom = posts.length;
  await setScript([{ text: 'A plain answer.' }], []);
  host3.receive({ type: 'ask', text: 'hello' });
  const done = await waitPost((m) => m.type === 'done' || m.type === 'error', 'run done', runFrom, 60_000);
  ok(done.type === 'done', JSON.stringify(done));
  await settle(200);
  ok(
    !posts.slice(runFrom).some((m) => m.type === 'notice' && m.text === NOTICE_PROJECT),
    'the run\'s bus notice for the copy is not repeated in the chat',
  );

  // 5. Reset to built-in: .bak saved, starter written; a changed file is kept.
  writeFileSync(PROJECT_PLATO + '.bak', 'older backup\n', 'utf8');
  from = posts.length;
  host3.receive({ type: 'plato-copy-reset', which: 'project' });
  await waitPost(
    (m) => m.type === 'notice' && m.text === 'PLATO.md is now the short starter. The old copy is saved as PLATO.md.bak.',
    'the reset report',
    from,
  );
  ok(readFileSync(PROJECT_PLATO, 'utf8') === core.PLATO_MD_STARTER,
    'Reset writes the short starter');
  ok(readFileSync(PROJECT_PLATO + '.bak', 'utf8') === core.DEFAULT_PLATO_BODY,
    'Reset saves the old copy beside it as PLATO.md.bak');
  await settle(200);
  const afterReset = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
  const resetRows = Object.entries(afterReset)
    .filter(([k, v]) => /^plato\.chat\..+\.log$/.test(k) && Array.isArray(v))
    .flatMap(([, v]) => v);
  ok(
    resetRows.some((e) => e.k === 'prompt-copy-done')
      && resetRows.some((e) => e.k === 'msg' && e.cls === 'sys'
        && String(e.text).includes('PLATO.md is now the short starter')),
    'the reset and its report are recorded in the transcript',
  );

  // Reset clicked after the file changed: nothing is written.
  rmSync(PROJECT_PLATO + '.bak', { force: true });
  writeFileSync(PROJECT_PLATO, '# my own rules\n', 'utf8');
  from = posts.length;
  host3.receive({ type: 'plato-copy-reset', which: 'project' });
  await waitPost(
    (m) => m.type === 'notice' && String(m.text).includes('has changed since the notice'),
    'the changed-file report',
    from,
  );
  ok(readFileSync(PROJECT_PLATO, 'utf8') === '# my own rules\n',
    'a file that changed since the notice is left alone');
  ok(!existsSync(PROJECT_PLATO + '.bak'), 'and no backup was written over it');

  // 6. The global ~/.plato/PLATO.md gets the same notice and reset.
  mkdirSync(PLATO_HOME, { recursive: true });
  writeFileSync(GLOBAL_PLATO, core.DEFAULT_PLATO_BODY, 'utf8');
  await host3.panel().disposeAsync();
  await settle(200);
  from = posts.length;
  const host4 = await startHost();
  const gNotice = await waitPost(
    (m) => m.type === 'prompt-copy' && m.which === 'global',
    'the global former-default notice',
    from,
  );
  ok(
    gNotice.text === NOTICE_GLOBAL && gNotice.editLabel === 'Edit ~/.plato/PLATO.md',
    'the global copy gets its own notice: ' + JSON.stringify(gNotice),
  );
  from = posts.length;
  host4.receive({ type: 'plato-copy-reset', which: 'global' });
  await waitPost(
    (m) => m.type === 'notice'
      && m.text === '~/.plato/PLATO.md is now the short starter. The old copy is saved as ~/.plato/PLATO.md.bak.',
    'the global reset report',
    from,
  );
  ok(readFileSync(GLOBAL_PLATO, 'utf8') === core.PLATO_MD_STARTER,
    'the global file is reset to the short starter');
  ok(readFileSync(GLOBAL_PLATO + '.bak', 'utf8') === core.DEFAULT_PLATO_BODY,
    'the global old copy is saved beside it');
} catch (error) {
  failure = error;
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log('prompt view: ' + checks + ' checks passed');
process.exit(0);
