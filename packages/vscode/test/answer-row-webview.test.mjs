/**
 * The Answer row and the narrow composer bar (2026-12-07, reshaped 2026-12-08).
 *
 * ITEM 1: an answered question used to be echoed as a "You" bubble, so the
 * transcript read as the user asking and answering their own question. The
 * live echo is an Answer row now, and the host records the same row (that half
 * is proved by the installed-build reload). 2026-12-08: the question and the
 * answer each carry inline attribution — "Plato: <question>" muted, then
 * "You: <answer>" in the foreground. The labels are sentence case, muted and
 * only slightly emphasised. This pins the page's half: the fields, the two
 * lines, the labels, the rule, and the fallback for records written before the
 * split.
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

/* ------------------------------------------------------- ITEM 1: the row */

const submit = script.slice(
  script.indexOf("vsapi.postMessage({ type: 'user-answer', answers });"),
  script.indexOf("vsapi.postMessage({ type: 'user-answer', answers });") + 900,
);
assert.match(
  submit,
  /addMsg\('answer', '', answers\[i\] \?\? '', false, undefined, undefined,/,
  'the live echo is an Answer row: no who label, the answer as its text',
);
assert.match(
  submit,
  /undefined, String\(qq\.question\), 'Plato'\)/,
  'and the question rides in the row, attributed to Plato',
);
assert.equal(
  submit.includes(String.fromCharCode(0x2192)) || submit.includes('\\u2192'),
  false,
  'no arrow: the question has its own line',
);
assert.equal(
  /addMsg\('you', 'You'/.test(submit),
  false,
  'the You-bubble echo is gone',
);

const cssAt = html.indexOf('.msg.answer {');
assert.ok(cssAt >= 0, 'the Answer row has its own rule');
const css = html.slice(cssAt, html.indexOf('.msg .who {', cssAt));
assert.match(css, /margin:0 0 12px/, 'its margin leaves room after it');
assert.match(css, /max-width:90%/, 'it never spans the whole column');
assert.match(css, /border-left:2px solid var\(--pl-border\)/, 'a 2px rule is the cue, not a colour wash');
assert.match(css, /padding-left:8px/, 'and the text indents from it');
assert.match(css, /color:var\(--vscode-editor-foreground\)/, 'the answer is foreground text');
assert.match(css, /font-size:12\.5px/, 'at 12.5px');
assert.equal(/\.msg\.answer \+ \.msg\.answer/.test(css), false,
  'no negative margin: pairs sit a full 12px apart while the lines inside a pair stay 2px apart');
assert.match(css, /\.msg\.answer \.who \{ display:none; \}/, 'no who label sits on the row');
assert.match(css, /\.msg\.answer \.q \{[^}]*font-size:11\.5px;/, 'the question is 11.5px');
assert.match(css, /\.msg\.answer \.q \{[^}]*color:var\(--pl-muted\);/, 'and muted above the answer');
assert.match(css, /\.msg\.answer \.lab \{[^}]*font-weight:600;/, 'the labels are only slightly emphasised');
assert.match(css, /\.msg\.answer \.lab \{[^}]*color:var\(--pl-muted\);/, 'and muted');
assert.equal(/text-transform|uppercase|letter-spacing/.test(css), false,
  'nothing in the row is uppercased or letter-spaced');
assert.equal(/border-radius/.test(css), false, 'not a bubble');
assert.equal(/color-mix|--pl-accent/.test(css), false, 'no accent wash');

assert.equal(/answer-group/.test(html), false,
  'the group heading is gone: attribution is per line');

const addAt = script.indexOf(
  'function addMsg(cls, who, text, asHtml, at, att, quotes, question, by)',
);
assert.ok(addAt >= 0, 'addMsg takes the question and the asker as its last arguments');
const add = script.slice(addAt, addAt + 3400);
assert.match(add, /typeof question === 'string' && question\.length > 0/,
  'a record without a question keeps its whole line as the answer');
assert.match(add, /qEl\.className = 'q';/, 'the question line has the q class');
assert.match(add, /askLab\.textContent = \(by \|\| 'Plato'\) \+ ':';/,
  'the question line names who asked, defaulting to Plato');
assert.match(add, /qEl\.appendChild\(document\.createTextNode\(' ' \+ question\)\);/,
  'and the question follows the label as ordinary wrapped text');
assert.match(add, /youLab\.textContent = 'You:';/, 'the answer line is attributed to You');
assert.match(add, /body\.appendChild\(document\.createTextNode\(' ' \+ text\)\);/,
  'with the answer as ordinary wrapped text');
assert.match(script, /t\.cls === 'answer' \? t\.q : undefined,\s*t\.cls === 'answer' \? t\.by : undefined/,
  'a replayed row passes its recorded question and who asked');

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

console.log('answer row and narrow bar: 30 checks passed');
