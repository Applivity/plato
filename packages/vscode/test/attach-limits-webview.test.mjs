/**
 * The composer states its room, and the rules are behind it (2026-12-01).
 *
 * The founder read the first shape — a four-clause legend printed under the
 * chips — as a spec sheet, and chose this instead: while something is attached
 * the row shows ONLY the room used, and the rules live in a popover that the
 * same words open on hover or focus. Near the cap the number becomes what is
 * left. No (i) icon anywhere.
 *
 * The numbers come from the host (which takes them from core); the page only
 * formats them. `PLATO_WEBVIEW_OUT` points these assertions at an older build.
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
  'the composer carries one limits row, hidden until it has something to say',
);
assert.match(
  html,
  /<button class="al-total" id="alTotal" type="button" hidden><\/button>/,
  'whose one control is the total itself, focusable and hidden with it',
);
assert.equal(
  html.includes('id="alLimits"'),
  false,
  'the four-clause legend is gone from the row',
);

/* --------------------------------------------------------------- the CSS */

assert.match(
  html,
  /\.attach-limits\[hidden\]/,
  'the hidden state is real (author display beats the user agent rule)',
);
assert.match(
  html,
  /\.attach-limits \{ display:flex;[^}]*font-size:10\.5px;[^}]*color:var\(--pl-muted\);/,
  'the row is small, quiet and muted',
);
assert.match(
  html,
  /\.attach-rules \{ display:none;[^}]*border:1px solid var\(--pl-border\);/,
  'the rules popover uses the attachment-preview language',
);

/* ------------------------------------------------------------- the rules */

const paint = around('function paintAttachLimits', 2_000);
assert.match(paint, /attachRow\.children/, 'the total comes from the chips on screen');
assert.match(paint, /c\.dataset\.size/, 'adding the size each chip carries');
assert.match(
  paint,
  /if \(attachLimits === null \|\| chips\.length === 0\) \{\s*row\.hidden = true;/,
  'the row hides itself when nothing is attached',
);
assert.match(
  paint,
  /used >= limit \* 0\.8/,
  'at 80% the wording changes to what is left',
);
assert.match(
  paint,
  /' left this message'/,
  'and it says the room left, not the total used',
);
assert.match(
  paint,
  /used >= limit\s*\?\s*'This message is full\.'/,
  'a full message says so in words, never "0 B left"',
);
assert.match(
  paint,
  /tot\.setAttribute\('aria-label', tot\.textContent \+ '\. Open for the limits\.'\)/,
  'the control has an accessible name',
);

const rules = around('function attachRulesText', 900);
assert.match(rules, /'Images up to ' \+ fmtLimit\(attachLimits\.image\)/);
assert.match(rules, /'Text files up to ' \+ fmtLimit\(attachLimits\.text\)/);
assert.match(rules, /'PDFs up to ' \+ fmtLimit\(attachLimits\.pdf\)/);
assert.match(rules, /'The message holds ' \+ fmtLimit\(attachLimits\.message\) \+ ' in total'/);

assert.match(
  around('function fmtLeft', 400),
  /' MB'[\s\S]*?fmtLimit\(/,
  'room left is one decimal for MB and the chip formatter under one',
);
assert.match(
  around('function fmtUsed', 500),
  /fmtLimit\(n\)/,
  'the used part is never rounded away to "0 KB" while something is attached',
);

/* ------------------------------------------------------- open and close */

const open = around("tot.addEventListener('mouseenter', rulesShow)", 800);
assert.match(open, /tot\.addEventListener\('focus', rulesShow\)/, 'and so does focus');
assert.match(open, /e\.key !== 'Escape'/, 'Escape closes them');
assert.match(open, /tot\.addEventListener\('blur', rulesHide\)/, 'and losing focus closes them');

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
