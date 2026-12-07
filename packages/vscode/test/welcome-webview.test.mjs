/**
 * The welcome block on a configured new chat (2026-12-07).
 *
 * Before this, a chat with a provider connected was a blank panel: #emptyState
 * is the no-provider state, so the moment a connection existed it hid and the
 * transcript had nothing to show until the first message. The welcome fills
 * that space. The founder approved the copy, so this test pins the exact
 * sentences as text — never innerHTML — plus the one-way show rule and the
 * places it must be re-evaluated. Pixels are proved by the installed-build
 * run; this proves the page source.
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

function at(needle) {
  const i = html.indexOf(needle);
  assert.ok(i >= 0, `the page no longer carries "${needle}"`);
  return i;
}

/* ----------------------------------------------------------- placement */

assert.ok(
  at('<div id="log"></div>') < at('<div id="welcome" hidden>'),
  'the welcome sits below the transcript',
);
assert.ok(
  at('<div id="welcome" hidden>') < at('<div id="emptyState" hidden>'),
  'and above the no-provider state, which keeps its own job',
);
assert.match(
  html,
  /<div id="welcome" hidden>/,
  'it starts hidden — the host state, not the markup, decides when it shows',
);

/* --------------------------------------------------------------- copy */

const welcome = html.slice(at('<div id="welcome" hidden>'), at('<div id="emptyState" hidden>'));
const MUST = [
  '<h3>What are we building today?</h3>',
  '<p>Type a task below and Plato will take it from there.</p>',
  '<p>Solo works alone; Duo adds a philosopher reading along; Academy seats up to five, each watching for something different.</p>',
  '<p class="welcome-hint">Type / for commands.</p>',
];
for (const line of MUST) {
  assert.ok(welcome.includes(line), `the approved copy changed: missing ${line}`);
}
assert.equal(
  /<div id="welcome"[^>]*>[^]*innerHTML/.test(welcome),
  false,
  'the copy is markup text, never assembled through innerHTML',
);
assert.match(
  welcome,
  /<svg class="welcome-owl" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"/,
  'the owl is 28px, decorative, and reuses the mark',
);
assert.equal(
  /<(button|a)\b/.test(welcome),
  false,
  'nothing in the block is focusable — no example actions',
);

/* ---------------------------------------------------------------- style */

const cssAt = html.indexOf('#welcome { flex:1');
assert.ok(cssAt >= 0, 'the welcome has its own style rule');
const css = html.slice(cssAt, cssAt + 1_400);
assert.match(css, /max-width:280px/, 'the text column is capped at 280px');
assert.match(
  css,
  /welcome-owl \{[^}]*margin:0 auto 10px/,
  'the owl is centred above a left-aligned column',
);
assert.match(css, /font-size:13\.5px; font-weight:600/, 'the heading is 13.5px semibold');
assert.match(css, /#welcome p \{[^}]*font-size:12px; line-height:1\.5/, 'body is 12px on 1.5');
assert.match(css, /welcome-hint \{[^}]*font-size:11px/, 'the hint is 11px');
assert.match(css, /color:var\(--pl-muted\)/, 'muted text uses the host token');
assert.equal(/border:/.test(css), false, 'no card border');
assert.equal(/box-shadow/.test(css), false, 'no shadow');
assert.equal(/animation/.test(css), false, 'no animation');

/* ------------------------------------------------------- the show rule */

const fn = script.slice(script.indexOf('function updateWelcome'), script.indexOf('function updateWelcome') + 1_200);
assert.match(fn, /const rows = logEl \? logEl\.children\.length : 0;/, 'the log row count is the witness');
assert.match(fn, /if \(rows > 0\) welcomeSpent = true;/, 'a row spends the welcome for good');
assert.match(
  fn,
  /hasConnections && !welcomeSpent && rows === 0\s*&& !openApprovalCard && !openQuestionCard/,
  'it needs a provider, an empty log and no open card',
);
assert.match(fn, /el\.hidden = !show;/, 'the DOM state is derived, never toggled from one place only');

assert.match(
  script,
  /welcomeSpent = entries\.length > 0;/,
  'a replay resets it for a new chat and keeps it spent for a conversation',
);

/* --------------------------------------------- where it must re-evaluate */

for (const [where, re] of [
  ['addMsg', /function addMsg[\s\S]{0,2600}updateWelcome\(\);[\s\S]{0,80}return div;/],
  ['applyEmptyState', /function applyEmptyState[\s\S]{0,2600}updateWelcome\(\);/],
  ['render', /function render\(entries\)[\s\S]{0,1800}updateWelcome\(\);/],
  ['showApprovalCard', /openApprovalCard = card;[\s\S]{0,120}updateWelcome\(\);/],
  ['dismissApproval', /clearStatus\(\);\s*updateWelcome\(\);\s*}/],
  ['showUserQuestion', /openQuestionCard = card;\s*updateWelcome\(\);/],
  ['dismissQuestion', /openQuestionCard = null;\s*clearStatus\(\);\s*updateWelcome\(\);/],
]) {
  assert.match(script, re, `the welcome is not re-evaluated from ${where}`);
}

console.log('welcome block: 24 checks passed');
