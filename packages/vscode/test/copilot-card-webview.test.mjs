/**
 * The GitHub Copilot card in Settings (2026-12-11, D49gy).
 *
 * The card has no key field and no price; it has three states. The page source
 * is what this test can prove here; the installed-build run proves the pixels.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));

/* --------------------------------------------------------------- the card */

const cardAt = script.indexOf('const cop = d.copilot;');
assert.ok(cardAt >= 0, 'the page reads the Copilot payload');
const card = script.slice(cardAt, script.indexOf("const list = el('div', 'conn-list');", cardAt));

assert.match(card, /cop\.hostAvailable/, 'the card appears only where the host has vscode.lm');
assert.match(card, /'Experimental'/, 'the heading says Experimental');
assert.match(
  card,
  /must be signed in in this window/,
  'a signed-out window is told what to do, in the card',
);
assert.match(
  card,
  /No key is needed, and no price is shown/,
  'the card says there is no key and shows no price',
);
assert.match(
  card,
  /type: 'settings-copilot-connect'/,
  'Connect asks the host to run the consent flow',
);
assert.match(
  card,
  /type: 'settings-copilot-disconnect'/,
  'Disconnect removes the connection',
);
assert.equal(
  /settings-set-key|keyinput|settings-fetch/.test(card),
  false,
  'the Copilot card has no key field and no HTTP refresh',
);
assert.match(
  card,
  /call tools/,
  'models that cannot call tools are named instead of failing mid-run',
);

/* ------------------------------------- one card for one Copilot connection */

const loopAt = script.indexOf("for (const c of d.connections || []) {", cardAt);
assert.ok(loopAt > cardAt, 'the generic connection list follows the card');
const loop = script.slice(loopAt, loopAt + 300);
assert.match(
  loop,
  /if \(c\.kind === 'copilot'\) \{ continue; \}/,
  'the generic card is skipped for Copilot, so it is drawn once',
);

console.log('copilot card: 10 checks passed');
