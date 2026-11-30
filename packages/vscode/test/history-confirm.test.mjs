/**
 * The History row asks before it deletes — in the row, not in a dialog.
 *
 * The founder's defect: the per-row × used the arm-then-confirm helper, so a
 * double-click deleted with nothing ever said, and the 14px glyph read as "no
 * confirmation at all". The rule now is that the × only opens a question; the
 * word Delete is the only thing that destroys anything.
 *
 * These assertions read the page both hosts render (`chatHtml()`), so the
 * copy, the wiring and the two shapes — chat row and run row — cannot drift
 * without a test failing. Real clicks in a real DOM, and the light/dark
 * screenshots, are the render evidence reported beside this file.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// The same override park-hint uses, so these assertions can be pointed at an
// older build and shown failing there.
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));

/** The source of the nearest section after `needle`. */
function around(needle, chars) {
  const at = script.indexOf(needle);
  assert.ok(at >= 0, `the page no longer carries "${needle}"`);
  return script.slice(at, at + chars);
}

/* ------------------------------------------------- the question helper */

const helper = around('function inlineConfirm', 2_400);
assert.match(
  helper,
  /const yes = sbtn\('Delete', \(e\) => \{\s*e\.stopPropagation\(\);\s*close\(false\);\s*onDelete\(\);\s*\}, 'danger'\);/,
  'the confirming control is a labelled button that says Delete',
);
assert.match(
  helper,
  /const no = sbtn\('Cancel', \(e\) => \{\s*e\.stopPropagation\(\);\s*close\(true\);\s*\}, 'secondary'\);/,
  'and Cancel is a labelled button of its own',
);
assert.match(helper, /yes\.focus\(\);/, 'focus moves to Delete when the question appears');
assert.match(helper, /e\.key !== 'Escape'/, 'Escape closes the question');
assert.match(
  helper,
  /document\.addEventListener\('click', onClick, true\)/,
  'a click anywhere else is watched for, in the capture phase',
);
assert.match(
  helper,
  /if \(item\.contains\(e\.target\)\) e\.stopPropagation\(\);/,
  'a click on the row cancels instead of resuming or opening it',
);

/* ------------------------------------------------------- both row types */

const chats = around('function renderChats', 3_400);
assert.match(chats, /'Delete this conversation\?'/, 'the chat row names the thing');
assert.match(
  chats,
  /inlineConfirm\(\s*item,\s*'Delete this conversation\?',\s*\(\) => vsapi\.postMessage\(\{ type: 'deleteChat', id: c\.id \}\),/,
  'and only the inline Delete posts deleteChat',
);
assert.equal(
  chats.includes("armDanger('\\u00d7'"),
  false,
  'the per-row × no longer uses arm-then-confirm',
);

const runs = around('function renderRuns', 3_200);
assert.match(runs, /'Delete this run record\?'/, 'the run row names the thing');
assert.match(
  runs,
  /vsapi\.postMessage\(\{ type: 'deleteRun', file: r\.file \}\)/,
  'and only the inline Delete posts deleteRun',
);
assert.equal(
  runs.includes("armDanger('\\u00d7'"),
  false,
  'the per-row × no longer uses arm-then-confirm',
);

// Delete-all is the other control, and the instruction kept it as it was.
assert.match(
  around('function renderChats', 3_400),
  /armDanger\(\s*'Delete all',/,
  'Delete all keeps its two-step arm',
);

// The × keeps its own accessible name.
assert.match(chats, /'Delete this chat \(asks once to confirm\)'/);
assert.match(runs, /'Delete this run \(asks once to confirm\)'/);

/* ----------------------------------------------- the shape of the row */

assert.match(
  html,
  /\.runitem\.confirming \.rt, \.runitem\.confirming \.rm,\s*\.runitem\.confirming \.rdel \{ display:none; \}/,
  'the row’s own text makes way for the question',
);
assert.match(
  html,
  /\.runitem \.rdel\.btn-icon \{ width:28px; height:28px; font-size:16px; \}/,
  'the × is 16px in a 28px hit area',
);
assert.match(
  html,
  /\.runitem \.rt \{[^}]*padding-right:34px;/,
  'the title keeps clear of the larger ×',
);
assert.match(
  html,
  /\.rconfirm \.rdel-confirm \{ background:#c62828; border-color:#c62828;\s*color:#fff; \}/,
  'the confirming Delete is filled in the measured AA red',
);
