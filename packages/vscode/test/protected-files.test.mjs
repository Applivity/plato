/**
 * D49iu: the Protected files section of Settings.
 *
 * The founder reported that the text field was unstyled (white, unthemed),
 * that "Add file" asked the user to type a path instead of choosing one, and
 * that "Shown in full" was not understood. The field now sits in a .duo box
 * (theme input colours, including the placeholder); "Add file" opens the OS
 * file picker through the host message `secrets-pick-allow` and stores the
 * workspace-relative path (a pick outside the workspace is refused with a
 * plain flash); "Add name" stays a typed field. The second list is now "Shown
 * without hiding".
 *
 * The page assertions read the page both hosts render (`chatHtml()`); the host
 * assertions run the compiled host under the picker shim, which answers
 * showOpenDialog with the path the test queues. Rendered-DOM checks (theme
 * colours, height, narrow width) are in scripts/render/secrets.mjs.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  PICKER_STATE,
  ROOT,
  posts,
  settings,
  startPickerHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const has = (text, why) => ok(script.includes(text), why);
const gone = (text, why) => ok(!script.includes(text), why);

has(
  'Plato hides the values in these files from the model: it replaces each value with a placeholder, so the model sees the keys and the comments, not the values. A command cannot print a value into the chat either.',
  'the Protected files intro is short and plain',
);
gone('Plato does not send the values in these files to a model.', 'the old long intro is gone');
has(
  "'A name protects every file with that name in any folder. A \"*\" is allowed at the start or the end, as in *.pem.'",
  'the names help says what a name matches and allows edge wildcards',
);
has("'Shown without hiding'", 'the second list has a heading that says what it means');
has(
  "'Plato does not hide the values in these files: the model reads them as they are. Each entry is one exact path from the workspace root. Wildcards are not allowed here.'",
  'the second list says values are not hidden, paths are exact and wildcards are refused',
);
gone("'Shown in full'", 'the old heading is gone');
gone('unprotect every file that matches it', 'the old long help is gone');
has(
  "const recBox = el('div', 'duo');\n    recBody.appendChild(recBox);",
  'the list controls sit in a .duo box so the text field takes the theme input colours',
);
has(
  "{ label: 'Add name', type: 'secrets-add-name', placeholder: 'File name, for example *.pem' },",
  'Add name stays a typed field posting secrets-add-name',
);
has(
  "{ label: 'Add file', type: 'secrets-pick-allow', pick: true },",
  'Add file is a picker button posting secrets-pick-allow',
);
has(
  'vsapi.postMessage({ type: add.type });',
  'the picker button posts the add message with no typed value',
);
gone("'secrets-add-allow'", 'the page no longer sends the typed allow message');
ok(
  html.includes('.duo .ctl::placeholder { color:var(--vscode-input-placeholderForeground, var(--pl-muted)); }'),
  'the placeholder takes the theme placeholder colour',
);
ok(
  html.includes('.secbody .row input.ctl { flex:1 1 140px; }'),
  'the add-row text field fills the row beside its button',
);

/* ------------------------------------------------------------ the host */

let failure = null;
try {
  // Existing files inside the workspace (root and subfolder) and one outside.
  writeFileSync(join(ROOT, 'local.properties'), 'sdk.dir=/x\n', 'utf8');
  mkdirSync(join(ROOT, 'app'), { recursive: true });
  writeFileSync(join(ROOT, 'app', '.env.example'), 'KEY=\n', 'utf8');
  const outsideDir = mkdtempSync(join(tmpdir(), 'plato-outside-'));
  const outside = join(outsideDir, 'secret.env');
  writeFileSync(outside, 'X=1\n', 'utf8');

  settings['plato.secrets.allow'] = [];
  const dialect = { answer: undefined, calls: [] };
  globalThis.__openDialog = dialect;
  const host = await startPickerHost();

  // 1. Pick a file at the root: the dialog opens at the workspace root for one
  //    file, and the relative path is stored.
  dialect.answer = [join(ROOT, 'local.properties')];
  let from = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  const first = await waitPost(
    (m) => m.type === 'settings' && (m.secrets?.allow ?? []).includes('local.properties'),
    'the picked file in the allow list',
    from,
  );
  ok(first.secrets.allow.includes('local.properties'), 'the picked file is listed by its workspace-relative path');
  const call = dialect.calls[0];
  ok(call?.canSelectMany === false && call?.canSelectFiles === true && call?.canSelectFolders === false,
    'the dialog picks one file, not a folder');
  ok(call?.defaultUri?.fsPath === ROOT, 'the dialog opens at the workspace root');
  const stored = JSON.parse(readFileSync(join(PICKER_STATE, 'settings.json'), 'utf8'));
  ok(Array.isArray(stored['plato.secrets.allow'])
    && stored['plato.secrets.allow'].includes('local.properties'),
  'the setting is persisted');

  // 2. A nested file keeps its workspace-relative path with forward slashes.
  dialect.answer = [join(ROOT, 'app', '.env.example')];
  from = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  const second = await waitPost(
    (m) => m.type === 'settings' && (m.secrets?.allow ?? []).includes('app/.env.example'),
    'the nested picked file',
    from,
  );
  ok(second.secrets.allow.includes('app/.env.example'), 'a nested file is stored relative to the workspace root');

  // 3. Picking the same file again does not duplicate it.
  dialect.answer = [join(ROOT, 'local.properties')];
  from = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  const again = await waitPost(
    (m) => m.type === 'settings' && Array.isArray(m.secrets?.allow),
    'the re-rendered settings',
    from,
  );
  ok(again.secrets.allow.filter((v) => v === 'local.properties').length === 1,
    'a repeat pick is listed once');

  // 4. A file outside the workspace is refused with a plain flash, and nothing
  //    is stored.
  dialect.answer = [outside];
  from = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  const refused = await waitPost(
    (m) => m.type === 'settings' && typeof m.flash === 'string',
    'the outside-workspace flash',
    from,
  );
  ok(
    refused.flash === 'That file is outside the workspace. Files here are listed by their path from the workspace root.',
    'the refusal says plainly that the file is outside the workspace',
  );
  ok(refused.flashError === true, 'the refusal carries the error tone');
  ok(!(refused.secrets?.allow ?? []).some((v) => v.includes('secret.env')),
    'the outside file is not stored');

  // 5. Cancel posts nothing and changes nothing. Wait until the host has
  //    actually asked the dialog, then let its answer settle: a background
  //    model refresh can post a settings payload at any time, so the assertion
  //    is on what changed (nothing), not on which messages arrived.
  dialect.answer = undefined;
  const callsBefore = dialect.calls.length;
  host.receive({ type: 'secrets-pick-allow' });
  const deadline = Date.now() + 8000;
  while (dialect.calls.length === callsBefore && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 250));
  const afterCancel = JSON.parse(readFileSync(join(PICKER_STATE, 'settings.json'), 'utf8'));
  ok(dialect.calls.length === callsBefore + 1, 'the dialog was asked once for the cancel');
  ok((afterCancel['plato.secrets.allow'] ?? []).join('|') === 'local.properties|app/.env.example',
    'cancelling the dialog changes nothing');

  // Let activation's background model fetch settle before the stub is stopped.
  await new Promise((r) => setTimeout(r, 400));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log(`protected files: ${checks} checks passed`);
