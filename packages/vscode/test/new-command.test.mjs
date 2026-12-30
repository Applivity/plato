/**
 * D49ig: /new (alias /clear) in the composer.
 *
 * The host offers the row in slash-meta with its alias; the page matches the
 * alias and posts the row's own id (/clear → new). The host runs the header's
 * New chat flow: the conversation is archived and the page is reset, with no
 * confirmation dialog (the chat stays in History, so there is nothing to ask).
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { posts, requests, startHost, stub, waitPost } from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));

assert.ok(
  script.includes('const names = c.alias ? [c.id, c.alias] : [c.id];'),
  'a typed alias is a leading command',
);
assert.ok(
  script.includes('if (c.id === id || (c.alias && c.alias === id)) { return c; }'),
  'an alias resolves to its command row',
);
assert.ok(
  script.includes("vsapi.postMessage({ type: 'slash-run', id: cmd.id, text: payload });"),
  'the host always gets the row id, never the alias',
);

let failure = null;
try {
  const host = await startHost();
  const meta = await waitPost((m) => m.type === 'slash-meta', 'the slash menu table');
  const newRow = (meta.commands ?? []).find((c) => c.id === 'new');
  assert.ok(newRow, 'the menu carries the New chat row');
  assert.equal(newRow.alias, 'clear', 'with /clear as its alias');
  assert.equal(newRow.usage, '/new or /clear');

  const from = posts.length;
  const reqFrom = requests.length;
  host.receive({ type: 'slash-run', id: 'new' });
  const reset = await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length === 0,
    'the blank restore of the new conversation',
    from,
  );
  assert.equal(reset.title, '', 'the new chat has no title yet');
  const dialogs = requests
    .slice(reqFrom)
    .filter((r) => r.method === 'ui.message');
  assert.equal(
    dialogs.length,
    0,
    'no confirmation dialog: the conversation is archived and stays in History',
  );
  await new Promise((r) => setTimeout(r, 400));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log('new-command: /new row, /clear alias and the no-dialog reset checked');
