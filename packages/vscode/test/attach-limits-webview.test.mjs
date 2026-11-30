/**
 * The composer states its limits, and every chip states its size (2026-11-30).
 *
 * The founder's rule after the limits R&D: a person should know what a message
 * may hold before a refusal teaches him, and a refusal itself must read as a
 * sentence. The numbers live in core and reach the page from the host, so the
 * page asserts only that it renders what it is given.
 *
 * The same `PLATO_WEBVIEW_OUT` override park-hint and history-confirm use, so
 * these assertions can be pointed at the previous build and shown failing.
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

/* ------------------------------------------------------------ the markup */

assert.match(
  html,
  /<div class="attach-limits" id="attachLimits" hidden>/,
  'the composer carries one limits line, hidden until it has something to say',
);
assert.match(html, /id="alLimits"/, 'the line names the limits');
assert.match(html, /id="alTotal"[^>]*hidden/, 'and a total that starts hidden');

/* --------------------------------------------------------------- the CSS */

assert.match(
  html,
  /\.attach-limits\[hidden\]/,
  'the hidden state is real (author display beats the user agent rule)',
);
assert.match(
  html,
  /\.attach-limits \{ display:flex;[^}]*font-size:10\.5px;[^}]*color:var\(--pl-muted\);/,
  'the line is small, quiet and muted — a footnote, not a banner',
);

/* ------------------------------------------------------------- the rules */

const paint = around('function paintAttachLimits', 1_600);
assert.match(paint, /attachRow\.children/, 'the total comes from the chips on screen');
assert.match(paint, /c\.dataset\.size/, 'adding the size each chip carries');
assert.match(
  paint,
  /chips\.length === 0\) \{ row\.hidden = true; return; \}/,
  'the line hides itself when nothing is attached',
);
assert.match(paint, /' of ' \+ fmtLimit\(attachLimits\.message\)/, 'the total names the message limit');

const chip = around('function addChip', 2_000);
assert.match(
  chip,
  /chip\.dataset\.size = String\(size\);/,
  'every chip records its size, whatever the kind',
);
assert.equal(
  /a\.image && a\.size \? shown/.test(chip),
  false,
  'the size is no longer drawn only for images',
);
assert.match(chip, /paintAttachLimits\(\);/, 'adding a chip updates the total');
assert.match(
  around('function clearChips', 200),
  /paintAttachLimits\(\);/,
  'clearing the chips hides the total',
);

/* -------------------------------------------------------- the refusals */

assert.match(
  script,
  /case 'attach-limits': applyLimits\(m\.limits\); break;/,
  'the host sends the numbers; the page never invents them',
);
assert.match(
  around("case 'attach-result'", 800),
  /r\.sentence/,
  'a refusal that is a whole sentence is printed as one',
);
assert.match(
  around("case 'attach-result'", 800),
  /'Attachment refused: '/,
  'and an older, clear reason keeps its frame',
);
