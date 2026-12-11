/**
 * The GitHub Copilot block in Settings (2026-12-11, D49gy).
 *
 * Founder feedback after using it signed out: it said "signed out" with no way
 * forward. The block now stands apart from the keyed providers under an OR
 * divider, states the signed-out condition plainly, and gives every state one
 * real primary action. No key field and no price, ever.
 *
 * The page source is what this test can prove here; the installed window proves
 * the pixels and the sign-in click.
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

/* ------------------------------------------ the OR divider and its sentence */

const cssAt = html.indexOf('.or-divider');
assert.ok(cssAt >= 0, 'the OR divider has a rule');
assert.match(
  script,
  /orDivider\.appendChild\(el\('span', null, 'OR'\)\)/,
  'the divider reads OR',
);
assert.match(
  script,
  /Or use the GitHub Copilot plan you already pay for — no API key\./,
  'one sentence says what the Copilot block is for',
);
const divAt = script.indexOf("orDivider.appendChild(el('span', null, 'OR'))");
const cardAt = script.indexOf('const cop = d.copilot;');
const listAt = script.indexOf("const list = el('div', 'conn-list');");
assert.ok(
  listAt >= 0 && listAt < cardAt && cardAt < divAt,
  'the Copilot block, and its OR divider, sit after the keyed provider list',
);

/* --------------------------------------------------------------- the states */

const card = script.slice(cardAt, script.indexOf('sec1Body.appendChild(card);', cardAt) + 40);
assert.match(card, /cop\.hostAvailable/, 'the block appears only where the host has vscode.lm');

// Signed out: the state, plainly, and one real action.
const signedOutAt = card.indexOf('if (!cop.signedIn) {');
const signedOut = card.slice(signedOutAt, card.indexOf('} else {', signedOutAt));
assert.match(
  signedOut,
  /You are not signed in to GitHub Copilot in this window\./,
  'the signed-out sentence names the state and sends nobody elsewhere',
);
assert.match(
  signedOut,
  /type: 'settings-copilot-signin'/,
  'the button starts the sign-in flow itself',
);
assert.match(signedOut, /sbtn\('Sign in with GitHub'/, 'and says what it does');
assert.equal(
  (signedOut.match(/, 'primary'\)/g) || []).length,
  1,
  'the signed-out state has exactly one primary action',
);

// Signed in, not connected: Connect.
const signedIn = card.slice(card.indexOf('} else {'));
assert.match(
  signedIn,
  /type: 'settings-copilot-connect'/,
  'Connect runs the consent probe',
);
assert.equal(
  (signedIn.match(/, 'primary'\)/g) || []).length,
  1,
  'the ready state has exactly one primary action',
);

// Connected: models and Disconnect, no primary action left to press.
const connectedAt = signedIn.indexOf('if (cop.connected) {');
const connectedEnd = signedIn.indexOf('} else {', connectedAt);
const connected = signedIn.slice(connectedAt, connectedEnd);
assert.match(connected, /type: 'settings-copilot-disconnect'/, 'Disconnect removes the connection');
assert.equal(
  (connected.match(/, 'primary'\)/g) || []).length,
  0,
  'the connected state has no primary action',
);
assert.match(signedIn, /No price is shown/, 'the block never quotes a price');
assert.equal(
  /settings-set-key|keyinput|settings-fetch/.test(card),
  false,
  'the Copilot block has no key field and no HTTP refresh',
);

/* ------------------------------------- one card for one Copilot connection */

assert.match(
  script,
  /if \(c\.kind === 'copilot'\) \{ continue; \}/,
  'the generic connection card is skipped for Copilot, so it is drawn once',
);

console.log('copilot card: 14 checks passed');
