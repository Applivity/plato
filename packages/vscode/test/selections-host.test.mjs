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

import { posts, requests, startHost, stub } from './host-harness.mjs';

try {
const host = await startHost();

const before = posts.length;
await host.execute('plato.addSelectionToChat');
assert.equal(
  posts.slice(before).some((m) => m.type === 'attach-selection'),
  false,
  'no chip is posted without a selection',
);

// 2026-12-09: with a provider configured, staging is silent. The no-provider
// line belongs to the other state only; here the composer is on screen and
// the chip speaks for itself.
host.setSelection({
  path: '/tmp/plato-selection/README.md',
  startLine: 1,
  endLine: 1,
  startCharacter: 0,
  endCharacter: 12,
  body: 'staged lines',
});
const reqBefore = requests.length;
const postBefore = posts.length;
await host.execute('plato.addSelectionToChat');
assert.ok(
  posts.slice(postBefore).some((m) => m.type === 'attach-selection'),
  'the selection is staged when a provider exists',
);
assert.equal(
  requests.slice(reqBefore).some((r) => r.method === 'ui.message'),
  false,
  'and no notice is shown',
);

// A stray removal for an id that was never staged is inert.
host.receive({ type: 'selection-remove', id: 'never-staged' });

// The host is still healthy after both: a reload restores the conversation.
await startHost();
assert.ok(
  posts.some((m) => m.type === 'restore'),
  'the host still restores a conversation after the command and a stray removal',
);

console.log('selection command host: 5 checks passed');
} finally {
  // The harness's scripted model keeps the event loop alive; its own tests
  // kill it the same way so the file can exit.
  stub.kill();
}
