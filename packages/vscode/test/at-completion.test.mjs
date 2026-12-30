/**
 * D49ie: @ file completion in the composer.
 *
 * The page: an @ at a word start opens a menu; picking a row inserts "@path "
 * as plain text (no attachment chip), a directory row inserts "@dir/" and
 * keeps the menu open; the list is asked from the host when the menu opens.
 *
 * The host: the file-list answer carries the workspace files from the shared
 * walker — a protected file is never offered — and an open-tabs array (empty
 * under the shim, which has no tab model).
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { ROOT, posts, startHost, stub, waitPost } from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
const need = (text, why) => {
  assert.ok(script.includes(text), why);
};

need('function fileTokenAt()', 'the page has the @ token reader');
need("vsapi.postMessage({ type: 'file-list' })", 'the @ menu asks the host for the list');
need("if (at > 0 && !isGap(line.charAt(at - 1))) { return null; }", 'an @ inside a word (an email) is not a token');
need("const text = c.kind === 'dir' ? '@' + c.path + '/' : '@' + c.path + ' ';", 'a pick inserts @path text and nothing else');
need("row.dataset.kind = c.kind;", 'rows carry their kind');
need("row.appendChild(el('span', 'pr-name', c.kind === 'dir' ? c.path + '/' : c.path));", 'a directory row shows its trailing slash');
need("if (c.kind === 'tab') { row.appendChild(el('span', 'pr-meta', 'open tab')); }", 'tab rows are marked');
need("out.push({ path: t, kind: 'tab' });", 'open tabs come first');
need("if (!fileAsked) { fileAsked = true; vsapi.postMessage({ type: 'file-list' }); }", 'the list is asked once per open menu');
need("if (e.key === 'Enter' || e.key === 'Tab') {", 'Enter or Tab inserts the highlighted path');
need("function syncFilePop()", 'the menu refreshes with the token');
// D49il: a long match list scrolls inside the popover (the model picker's
// list shape), and the arrow-key highlight scrolls into view with it.
need("const list = el('div', 'popover-list');", 'the rows sit in a scrolling list');
need("list.appendChild(row);", 'rows are appended to that list, not the bare popover');
need("fileRows[fileActiveIdx].scrollIntoView({ block: 'nearest' });", 'the active row scrolls into view');
// D49im: Escape closes the menu and the keyup that follows does not reopen it.
need("let fileEscapedKey = null;", 'the dismissed token is remembered');
need("if (fileEscapedKey === tokKey) { return; }", 'the same token stays closed after Escape');
need("if (tok !== null) { fileEscapedKey = tok.start + ':' + tok.query; }", 'Escape records the token it dismissed');
assert.equal(
  /attach|addChip/.test(script.slice(script.indexOf('function insertFileChoice'), script.indexOf('function syncFilePop'))),
  false,
  'a pick never adds an attachment chip',
);

let failure = null;
try {
  mkdirSync(join(ROOT, 'src'), { recursive: true });
  writeFileSync(join(ROOT, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
  writeFileSync(join(ROOT, 'README.md'), '# r\n', 'utf8');
  writeFileSync(join(ROOT, '.env'), 'SECRET=1\n', 'utf8');
  const host = await startHost();

  const from = posts.length;
  host.receive({ type: 'file-list' });
  const list = await waitPost((m) => m.type === 'file-list', 'the file list', from);
  assert.ok(Array.isArray(list.tabs), 'the answer carries an open-tabs array');
  assert.ok(Array.isArray(list.files), 'the answer carries a files array');
  assert.ok(list.files.includes('README.md'), 'root files are listed');
  assert.ok(list.files.includes('src/app.ts'), 'nested files are listed as workspace paths');
  assert.equal(list.files.includes('.env'), false, 'a protected file is never offered');
  // Let activation's background model fetch settle before the stub is stopped.
  await new Promise((r) => setTimeout(r, 400));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log('at-completion: token, insertion, tab rows and host list checked');
