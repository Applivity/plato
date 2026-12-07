/**
 * The Answer row and the narrow composer bar (2026-12-07).
 *
 * ITEM 1: an answered question used to be echoed as a "You" bubble, so the
 * transcript read as the user asking and answering their own question. The
 * live echo is an Answer row now, and the host records the same row (that half
 * is proved by the installed-build reload). This pins the page's half: the
 * class, the exact arrow text, and the rule that makes it read as an answer
 * rather than the user's own turn.
 *
 * ITEM 2: at ~400px the one-row toolbar shrank under its content and Pause/
 * Stop painted over the mode and tool buttons. The host lets the panel go
 * narrower than any min-width, so the bar wraps: left cluster first, run
 * controls right on the second row, nothing shrinking into another control.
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

/* ------------------------------------------------------- ITEM 1: the row */

const submit = script.slice(
  script.indexOf("vsapi.postMessage({ type: 'user-answer', answers });"),
  script.indexOf("vsapi.postMessage({ type: 'user-answer', answers });") + 900,
);
assert.match(
  submit,
  /addMsg\('answer', 'Answer',/,
  'the live echo is an Answer row, not a You bubble',
);
assert.match(
  submit,
  /String\(qq\.question\) \+ ' → ' \+ answers\[i\]/,
  'the text is question, one space, an arrow, one space, answer',
);
assert.equal(
  /addMsg\('you', 'You'/.test(submit),
  false,
  'the You-bubble echo is gone',
);

const cssAt = html.indexOf('.msg.answer {');
assert.ok(cssAt >= 0, 'the Answer row has its own rule');
const css = html.slice(cssAt, cssAt + 400);
assert.match(css, /margin:8px 0/, 'its margin sits it apart without a bubble');
assert.match(css, /max-width:90%/, 'it never spans the whole column');
assert.match(css, /border-left:2px solid var\(--pl-border\)/, 'a 2px rule is the cue, not a colour wash');
assert.match(css, /padding-left:8px/, 'and the text indents from it');
assert.match(css, /color:var\(--pl-muted\)/, 'muted text');
assert.match(css, /font-size:12px/, 'at 12px');
assert.equal(/border-radius/.test(css), false, 'not a bubble');
assert.equal(/color-mix|--pl-accent/.test(css), false, 'no accent wash');

/* ------------------------------------------------ ITEM 2: the narrow bar */

const barAt = html.indexOf('@media (max-width: 420px)');
assert.ok(barAt >= 0, 'the composer bar adapts under 420px');
const bar = html.slice(barAt, barAt + 900);
assert.match(bar, /\.composer-bar \{ flex-wrap:wrap; row-gap:6px; \}/, 'the bar wraps with a 6px row gap');
assert.match(bar, /\.composer-bar \.bar-spacer \{ display:none; \}/, 'the spacer is gone at narrow widths');
assert.match(bar, /\.composer-bar \.bar-left \{ flex:1 0 100%; \}/, 'the left cluster takes row one, so the run group wraps as a unit');
assert.match(bar, /#modeBtn, #go, \.run-btn \{ flex:0 0 auto; \}/, 'no control shrinks into another');
assert.match(bar, /#pp \{ margin-left:auto; \}/, 'the run controls start at the right of row two');
assert.match(bar, /#goWrap \{ margin-left:auto; flex:0 0 auto; \}/, 'and Send takes that place when idle');

console.log('answer row and narrow bar: 18 checks passed');
