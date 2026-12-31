/**
 * The Protected files section of Settings.
 *
 * D49iu: the text field sits in a .duo box (theme input colours, including the
 * placeholder) and "Add name" stays a typed field.
 * D49jy (founder decision, 2026-12-31): the "Shown without hiding" allow list
 * is removed from the product. The Protected names list (built-in names shown
 * and locked, the user's own names removable) is the only list the panel edits;
 * the file picker and the allow-list host messages are gone. The protected-name
 * add/remove handlers and their refusals are exercised through the host here;
 * rendered-DOM checks (theme colours, height, narrow width) are in
 * scripts/render/secrets.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  STATE,
  posts,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const has = (text, why) => ok(script.includes(text), why);
const gone = (text, why) => ok(!script.includes(text), why);

/* ------------------------------------------------------------- the page */

has(
  'Plato hides the values in these files from the model: it replaces each value with a placeholder, so the model sees the keys and the comments, not the values. A command cannot print a value into the chat either.',
  'the Protected files intro is short and plain',
);
gone('Plato does not send the values in these files to a model.', 'the old long intro is gone');
has(
  "'A name protects every file with that name in any folder. A \"*\" is allowed at the start or the end, as in *.pem.'",
  'the names help says what a name matches and allows edge wildcards',
);
has(
  "const recBox = el('div', 'duo');\n    recBody.appendChild(recBox);",
  'the list controls sit in a .duo box so the text field takes the theme input colours',
);
has(
  "{ label: 'Add name', type: 'secrets-add-name', placeholder: 'File name, for example *.pem' },",
  'Add name is a typed field posting secrets-add-name',
);
has(
  "vsapi.postMessage({ type: add.type, value: v });",
  'the add button posts the typed value under the add message',
);
ok(
  html.includes('.duo .ctl::placeholder { color:var(--vscode-input-placeholderForeground, var(--pl-muted)); }'),
  'the placeholder takes the theme placeholder colour',
);
ok(
  html.includes('.secbody .row input.ctl { flex:1 1 140px; }'),
  'the add-row text field fills the row beside its button',
);

// D49jy: the allow list ("Shown without hiding") and the file picker are gone.
gone("'Shown without hiding'", 'the allow-list heading is gone from the page');
gone("'Plato does not hide the values in these files", 'the allow-list help is gone');
gone("'Shown in full'", 'the old heading stays gone');
gone('secrets-pick-allow', 'the page no longer sends secrets-pick-allow');
gone('secrets-remove-allow', 'the page no longer sends secrets-remove-allow');
gone('secrets-add-allow', 'the page never sends secrets-add-allow');
gone("label: 'Add file'", 'the Add file button is gone');
gone('if (add.pick) {', 'the picker branch of the list renderer is gone');
ok(
  !/secrets\.allow/.test(script),
  'the page does not mention secrets.allow',
);
const props = pkg.contributes.configuration.properties;
ok(props['plato.secrets.protect'] !== undefined, 'plato.secrets.protect stays in package.json');
ok(props['plato.secrets.allow'] === undefined, 'plato.secrets.allow is removed from package.json');
ok(!readFileSync(join(HERE, '..', 'package.json'), 'utf8').includes('plato.secrets.allow'),
  'no description text about plato.secrets.allow remains');

/* ------------------------------------------------------------- the host */

const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms));
const stateSettings = () => JSON.parse(readFileSync(join(STATE, 'settings.json'), 'utf8'));
const extraOf = (list, from) =>
  list.slice(from)
    .filter((m) => m.type === 'settings' && Array.isArray(m.secrets?.extra))
    .map((m) => m.secrets.extra)
    .at(-1) ?? [];

settings['plato.secrets.protect'] = [];
delete settings['plato.secrets.allow'];

let failure = null;
try {
  const host = await startHost();

  // 1. The settings payload carries the protected names only — no allow list.
  let from = posts.length;
  host.receive({ type: 'openSettings' });
  const s0 = await waitPost((m) => m.type === 'settings' && m.open === true, 'settings', from);
  ok(
    Array.isArray(s0.secrets.builtin) && s0.secrets.builtin.length > 0
      && Array.isArray(s0.secrets.extra) && s0.secrets.extra.length === 0
      && !('allow' in s0.secrets),
    'the secrets payload has builtin and extra and no allow field: '
      + JSON.stringify(Object.keys(s0.secrets)),
  );

  // 2. Add a protected name: listed and persisted to plato.secrets.protect.
  from = posts.length;
  host.receive({ type: 'secrets-add-name', value: 'local.properties' });
  const s1 = await waitPost(
    (m) => m.type === 'settings' && (m.secrets?.extra ?? []).includes('local.properties'),
    'the added name',
    from,
  );
  ok(s1.secrets.extra.includes('local.properties'), 'the name is listed once added');
  ok(
    (stateSettings()['plato.secrets.protect'] ?? []).includes('local.properties'),
    'the name is persisted to plato.secrets.protect',
  );
  ok(!('plato.secrets.allow' in stateSettings()), 'nothing is written to plato.secrets.allow');

  // 3. An edge wildcard is accepted; a repeat is listed once.
  from = posts.length;
  host.receive({ type: 'secrets-add-name', value: '*.pem' });
  await waitPost(
    (m) => m.type === 'settings' && (m.secrets?.extra ?? []).includes('*.pem'),
    'the wildcard name',
    from,
  );
  from = posts.length;
  host.receive({ type: 'secrets-add-name', value: 'local.properties' });
  await waitPost(
    (m) => m.type === 'settings' && Array.isArray(m.secrets?.extra),
    'the re-rendered settings',
    from,
  );
  await settle(120);
  ok(
    extraOf(posts, from).filter((v) => v === 'local.properties').length === 1
      && JSON.stringify(stateSettings()['plato.secrets.protect']) === '["local.properties","*.pem"]',
    'a repeat add is listed once: ' + JSON.stringify(stateSettings()['plato.secrets.protect']),
  );

  // 4. An entry that could never match is refused with its reason; nothing is stored.
  from = posts.length;
  host.receive({ type: 'secrets-add-name', value: 'a/b' });
  const badPath = await waitPost(
    (m) => m.type === 'settings' && typeof m.flash === 'string',
    'the invalid name flash',
    from,
  );
  ok(badPath.flash === 'A protected name is a file name, not a path. Remove the "/".',
    'a name with a slash is refused in plain words: ' + badPath.flash);
  ok(badPath.flashError !== true, 'the refusal is a plain flash, not an error tone');
  ok(JSON.stringify(stateSettings()['plato.secrets.protect']) === '["local.properties","*.pem"]',
    'the refused name is not stored');

  // 5. A blank entry changes nothing.
  from = posts.length;
  host.receive({ type: 'secrets-add-name', value: '   ' });
  const blank = await waitPost(
    (m) => m.type === 'settings' && typeof m.flash === 'string',
    'the blank name flash',
    from,
  );
  ok(blank.flash === 'Enter a file name.', 'a blank name asks for a name: ' + blank.flash);
  ok(JSON.stringify(stateSettings()['plato.secrets.protect']) === '["local.properties","*.pem"]',
    'a blank entry changes nothing');

  // 6. Remove: the name leaves the list; removing one that is not there is a no-op.
  from = posts.length;
  host.receive({ type: 'secrets-remove-name', value: 'local.properties' });
  const s2 = await waitPost(
    (m) => m.type === 'settings' && Array.isArray(m.secrets?.extra)
      && !m.secrets.extra.includes('local.properties'),
    'the removed name',
    from,
  );
  ok(JSON.stringify(s2.secrets.extra) === '["*.pem"]', 'the removed name is gone: '
    + JSON.stringify(s2.secrets.extra));
  ok(JSON.stringify(stateSettings()['plato.secrets.protect']) === '["*.pem"]',
    'the removal is persisted');
  host.receive({ type: 'secrets-remove-name', value: 'not-there.txt' });
  await settle(150);
  ok(JSON.stringify(stateSettings()['plato.secrets.protect']) === '["*.pem"]',
    'removing a name that is not listed changes nothing');

  // 7. The removed allow-list messages are ignored: no list change, no flash.
  from = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  host.receive({ type: 'secrets-remove-allow', value: '*.pem' });
  host.receive({ type: 'secrets-add-allow', value: 'app/.env.example' });
  await settle(300);
  ok(JSON.stringify(stateSettings()['plato.secrets.protect']) === '["*.pem"]',
    'the removed allow-list messages do not touch the protect list');
  ok(!('plato.secrets.allow' in stateSettings()),
    'and write nothing to plato.secrets.allow');
  ok(
    !posts.slice(from).some((m) => m.type === 'settings' && typeof m.flash === 'string'),
    'and raise no flash',
  );

  // Let activation's background model fetch settle before the stub is stopped.
  await new Promise((r) => setTimeout(r, 300));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log(`protected files: ${checks} checks passed`);
process.exit(0);
