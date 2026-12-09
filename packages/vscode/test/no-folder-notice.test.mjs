/**
 * A send with no workspace folder open (2026-12-09).
 *
 * It used to be an ERROR row — "Open a folder before asking Plato." — which
 * read as a failure when nothing had failed. It is a notice now, and it names
 * the action that fixes it. The two hosts word the instruction for their own
 * menus; the shared host here (the Visual Studio shim) gets the solution
 * sentence, and the VS Code sentence is pinned from the same module.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { posts, startHost, stub, waitPost } from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_OUT'] ?? join(HERE, '..', 'out', 'no-folder.js');
const { noFolderNotice } = createRequire(import.meta.url)(OUT);

/* ------------------------------------------------------------------ copy */

assert.equal(
  noFolderNotice('vscode', 'send your message again'),
  'Plato works inside a folder. Open one with File → Open Folder, then send your message again.',
  'VS Code names the menu item and the action',
);
assert.equal(
  noFolderNotice('vs', 'send your message again'),
  'Plato works inside a solution or folder. Open one, then send your message again.',
  'Visual Studio names its own object and the action',
);

/* ------------------------------------------------------------- the guard */

try {
  const host = await startHost({ root: '' });
  const from = posts.length;
  host.receive({ type: 'ask', text: 'Hello' });
  const notice = await waitPost(
    (m) => m.type === 'notice' && String(m.text).includes('Plato works inside'),
    'the no-folder notice',
    from,
  );
  assert.equal(
    notice.text,
    'Plato works inside a solution or folder. Open one, then send your message again.',
    'the notice says what to do, in this host’s words',
  );
  assert.equal(
    posts.slice(from).some((m) => m.type === 'error'),
    false,
    'and nothing is reported as an error',
  );

  console.log('no-folder notice: 4 checks passed');

  // Let any host-side request (model discovery) settle before the stub dies;
  // killing it under an open socket surfaces as an unrelated EINVAL crash.
  await new Promise((resolve) => setTimeout(resolve, 300));
} finally {
  stub.kill();
}
