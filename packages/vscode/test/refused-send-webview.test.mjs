/**
 * A refused send unlocks the composer (2026-12-09).
 *
 * The page sets busy and clears the draft and chips when it posts 'ask'. The
 * host can end the send before any run starts (no folder, no provider, a skill
 * refusal); the notice row explains why, and this message is what unlocks the
 * page and restores what the send took. Without it the composer stayed dead
 * and the next Enter became guidance to a run that did not exist.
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

/* ------------------------------------------------------------ the snapshot */

const askAt = script.indexOf('function ask()');
assert.ok(askAt >= 0, 'the page has one send path');
const ask = script.slice(askAt, askAt + 3_600);
const snapAt = ask.indexOf('refusedSnapshot = {');
assert.ok(snapAt >= 0, 'the send keeps what it is about to clear');
const clearAt = ask.indexOf('clearChips();');
assert.ok(clearAt > snapAt, 'the snapshot is taken before the chips are cleared');
assert.match(ask, /pendingQuotes: pendingQuotes\.slice\(\)/, 'quotes are snapshotted too');

/* ------------------------------------------------------------- the handler */

const caseAt = script.indexOf("case 'refused': {");
assert.ok(caseAt >= 0, 'the page handles the refused message');
const branch = script.slice(caseAt, script.indexOf("case 'done'", caseAt));

assert.match(branch, /finish\(\);/, 'it unlocks and clears the status exactly as a finish does');
assert.match(branch, /chipOff\(\);/, 'and turns the run chip off');
assert.match(branch, /q\.value = snap\.text;/, 'the draft comes back into the composer');
assert.match(
  branch,
  /attachRow\.textContent = '';\s*for \(const chip of snap\.chips\) \{ attachRow\.appendChild\(chip\); \}/,
  'the file and selection chips come back',
);
assert.match(
  branch,
  /pendingQuotes = snap\.pendingQuotes;/,
  'the quote state comes back',
);
assert.match(
  branch,
  /quoteRow\.textContent = '';\s*for \(const chip of snap\.quotes\) \{ quoteRow\.appendChild\(chip\); \}/,
  'and the quote chips with it',
);
assert.equal(
  /addMsg\('fin'|done in /.test(branch),
  false,
  'no done card and no run-end time on a refusal',
);

// A later, real run end must not resurrect an old snapshot.
for (const where of ["case 'done': {", "case 'error':"]) {
  const at = script.indexOf(where);
  assert.ok(at >= 0, `${where} exists`);
  assert.match(
    script.slice(at, at + 200),
    /refusedSnapshot = null;/,
    `${where} clears the snapshot`,
  );
}

console.log('refused send: 10 checks passed');
