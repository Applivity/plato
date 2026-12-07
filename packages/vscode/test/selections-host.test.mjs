/**
 * The editor-selection command, host side (2026-12-07).
 *
 * The editor itself is not part of this harness (the shim has no
 * activeTextEditor), so what is proved here is the command's existence and its
 * refusal path: with nothing selected it resolves quietly, posts no chip, and
 * leaves the host working. The staging, the guards, the payload and the clears
 * are proved against the installed extension, where a real editor exists.
 */
import assert from 'node:assert/strict';

import { posts, startHost, stub } from './host-harness.mjs';

try {
const host = await startHost();

const before = posts.length;
await host.execute('plato.addSelectionToChat');
assert.equal(
  posts.slice(before).some((m) => m.type === 'attach-selection'),
  false,
  'no chip is posted without a selection',
);

// A stray removal for an id that was never staged is inert.
host.receive({ type: 'selection-remove', id: 'never-staged' });

// The host is still healthy after both: a reload restores the conversation.
await startHost();
assert.ok(
  posts.some((m) => m.type === 'restore'),
  'the host still restores a conversation after the command and a stray removal',
);

console.log('selection command host: 3 checks passed');
} finally {
  // The harness's scripted model keeps the event loop alive; its own tests
  // kill it the same way so the file can exit.
  stub.kill();
}
