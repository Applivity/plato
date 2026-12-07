/**
 * The question card's tab strip, as the page actually ships (2026-12-07).
 *
 * The founder reported that the tabs read as buttons and that the active
 * label is unreadable. Both were one defect: the card's generic `button` rule
 * (`.card button`) outranks a bare `.q-tab`, so idle tabs painted as filled
 * buttons and the active one kept a 3px button radius. The strip is panel
 * titles now — underline, no fill — and every rule is scoped under `.q-tabs`
 * so the generic rule cannot win again. This pins the treatment, the scoped
 * selectors that make it effective, and the answered glyph the design calls
 * for. The render suite and the field run prove the pixels; this proves the
 * page source cannot quietly drift back to pills.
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

function around(needle, chars) {
  const at = script.indexOf(needle);
  assert.ok(at >= 0, `the page no longer carries "${needle}"`);
  return script.slice(at, at + chars);
}

const CSS_AT = html.indexOf('.q-tabs { display:flex');
assert.ok(CSS_AT >= 0, 'the page no longer carries the tab strip rules');
const css = html.slice(CSS_AT, CSS_AT + 3_200);

/* ------------------------------------------------------------- the strip */

assert.match(css, /\.q-tabs \{[^}]*gap:16px/, 'the strip is spaced like a title row');
assert.match(
  css,
  /\.q-tabs \{[^}]*padding:0/,
  'and carries no padding of its own',
);
assert.match(
  css,
  /\.q-tabs \{[^}]*flex-wrap:wrap/,
  'the strip wraps instead of clipping',
);
assert.match(
  css,
  /\.q-tabs \{[^}]*border-bottom:1px solid var\(--vscode-panel-border, var\(--pl-border\)\)/,
  'a 1px hairline closes the strip',
);

/* ------------------------------------------- the tab, and why it is scoped */

assert.match(
  css,
  /\.q-tabs \.q-tab \{/,
  'every tab rule is scoped under .q-tabs, so the card’s button rule cannot win',
);
assert.match(css, /\.q-tabs \.q-tab \{[^}]*border:none/, 'a tab has no box border');
assert.match(css, /\.q-tabs \.q-tab \{[^}]*border-radius:0/, 'and no pill radius');
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*background:transparent/,
  'and no fill',
);
assert.match(css, /\.q-tabs \.q-tab \{[^}]*font-size:12px/, 'the label is 12px');
assert.match(css, /\.q-tabs \.q-tab \{[^}]*font-weight:400/, 'idle weight is 400');
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*color:var\(--pl-muted\)/,
  'idle label is muted',
);
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*padding:6px 0 4px/,
  'the underline sits under a zero-side padding',
);
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*margin-bottom:-1px/,
  'and is pulled down over the hairline',
);
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*border-bottom:2px solid transparent/,
  'an idle tab reserves the underline without painting it',
);
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*white-space:nowrap/,
  'a label is one line',
);
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*text-overflow:ellipsis/,
  'a long label ends in an ellipsis',
);
assert.match(css, /\.q-tabs \.q-tab \{[^}]*max-width:9em/, 'capped at about 9em');
assert.match(
  css,
  /\.q-tabs \.q-tab \{[^}]*flex:0 0 auto/,
  'a label is never shrunk — the strip wraps instead',
);

/* ----------------------------------------------------------- the states */

const slice = (text, needle, chars) => {
  const at = text.indexOf(needle);
  assert.ok(at >= 0, `the page no longer carries "${needle}"`);
  return text.slice(at, at + chars);
};
const active = slice(css, '.q-tabs .q-tab.active', 320);
assert.match(active, /color:var\(--vscode-editor-foreground\)/, 'the active label is the foreground');
assert.match(active, /font-weight:600/, 'and is weighted');
assert.match(active, /background:transparent/, 'with no fill');
assert.match(
  active,
  /border-bottom-color:var\(--vscode-panelTitle-activeBorder, var\(--vscode-focusBorder, #4a90d9\)\)/,
  'and an active underline in the panel-title colour',
);

const hover = slice(css, '.q-tabs .q-tab:hover', 320);
assert.match(hover, /color:var\(--vscode-editor-foreground\)/, 'hover lifts the label');
assert.match(
  hover,
  /border-bottom-color:var\(--vscode-panel-border, var\(--pl-border\)\)/,
  'but its underline is the hairline, not the active colour — hover must not read as selected',
);

assert.match(
  slice(css, '.q-tabs .q-tab.answered', 200),
  /color:var\(--pl-muted\)/,
  'an answered tab keeps its muted label; the glyph carries the state',
);
assert.match(
  slice(css, '.q-tabs .q-tab:focus-visible', 240),
  /outline:1px solid var\(--pl-accent\)/,
  'focus paints its own outline',
);

/* ------------------------------------------------------- the old pill is gone */

assert.equal(
  /border-radius:11px/.test(css),
  false,
  'the old pill radius is gone from the strip',
);
assert.equal(
  /min-height:22px/.test(css),
  false,
  'and so is the pill height',
);
assert.equal(
  /\.q-tabs \.q-tab\.active \{[^}]*color:#fff/.test(css),
  false,
  'no label is painted #fff on the accent',
);

/* ------------------------------------------------ the answered glyph, in the loop */

const loop = around('questions.forEach((_qq, i)', 1_600);
assert.match(loop, /const answered = Boolean\(answerOf\(i\)\);/, 'the loop knows the answered state');
assert.match(
  loop,
  /tab\.textContent = label;/,
  'the text contract is the bare header — the render harness and the field driver match on it',
);
assert.equal(/✓/.test(loop), false, 'no check glyph is put into the tab text');
assert.equal(/sr-only/.test(loop), false, 'and no extra span joins the text');
assert.match(loop, /tab\.title = label;/, 'the full header is the tooltip');
assert.match(
  loop,
  /tab\.setAttribute\('aria-label', label \+ ' \(answered\)'\);/,
  'the accessible name carries the answered state',
);
assert.match(loop, /tab\.classList\.add\('answered'\);/, 'the class is still set');

const tick = html.slice(html.indexOf('.q-tabs .q-tab.answered::before'), html.indexOf('.q-tabs .q-tab.answered::before') + 120);
assert.match(
  tick,
  /content:"\\2713  ";/,
  'the tick is a pseudo-element, so it paints without entering textContent',
);

console.log('question tab strip: 36 checks passed');
