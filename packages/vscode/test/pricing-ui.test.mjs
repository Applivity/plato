/**
 * D49ii: no price in the product UI.
 *
 * The founder, 2026-12-30: drop every user-visible dollar/price string from
 * the editor UI. Token counts stay; the run record keeps its cost internally.
 *
 *   - the page the host renders carries no dollar figure and no price
 *     formatter; the History row, the per-turn usage line, the run-completed
 *     line and the done line read tokens and turns only;
 *   - the compiled host bundle carries no dollar figure either;
 *   - a finished run's done payload has its token count and no cost field.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { ROOT, posts, setScript, stub, startHost, waitPost } from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
const DOLLAR = '\u2248$';

assert.equal(script.includes(DOLLAR), false, 'the page shows no dollar price');
assert.equal(script.includes('toFixed(4)'), false, 'the page has no four-decimal price formatter');
assert.equal(script.includes("+ (i.cost ?"), false, 'the done line has no cost part');
assert.equal(script.includes('r.costUsd'), false, 'the run History row reads no cost');
assert.equal(script.includes('e.costUsd'), false, 'the run detail lines read no cost');

const bundle = readFileSync(join(HERE, '..', 'out', 'extension.js'), 'utf8');
assert.equal(bundle.includes(DOLLAR), false, 'the host bundle shows no dollar price');
assert.equal(bundle.includes('toFixed(4)'), false, 'the host bundle has no price formatter');

let failure = null;
try {
  writeFileSync(join(ROOT, 'note.txt'), 'a stable note\n', 'utf8');
  const host = await startHost();
  await setScript([
    { calls: [{ tool: 'read_file', args: { path: 'note.txt' } }] },
    { text: 'Read and done.' },
  ]);
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read note.txt.' });
  const done = await waitPost((m) => m.type === 'done', 'the finished run', mark);
  assert.equal('cost' in (done.text ?? {}), false, 'the done payload carries no cost');
  assert.match(String(done.text.tok), /tok$/, 'the done payload keeps its token count');
  assert.equal(done.text.note, '', 'and no stray separator where the price was');
  await new Promise((r) => setTimeout(r, 400));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log('pricing-ui: no dollar figure in the page or the host bundle, tokens kept');
