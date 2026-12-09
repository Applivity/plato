/**
 * Staging with no provider configured (2026-12-09).
 *
 * The page hides the composer in that state, so a staged selection would look
 * like nothing happened. The channel depends on the host: VS Code shows a
 * non-modal toast (the installed proof covers it); the Visual Studio shell
 * renders `showInformationMessage` as a MODAL dialog, so that host must never
 * reach it. There the page draws a line on the connect card instead, and this
 * test — which runs the shared extension through the Visual Studio shim —
 * asserts exactly that: a `staged-waiting` post, and no `ui.message` at all.
 */
import assert from 'node:assert/strict';

import { posts, requests, startHost, stub, waitPost } from './host-harness.mjs';

try {
  const host = await startHost({
    settings: {
      'plato.connections': [],
      'plato.model': '',
      'plato.reasoning': 'off',
      'plato.orchestration': 'solo',
      'plato.compaction.threshold': 0.8,
      'plato.secrets.protect': [],
      'plato.secrets.allow': [],
      'plato.search.respectGitignore': false,
    },
  });

  // The Visual Studio shell stages the editor selection for the duration of
  // the command; the shim presents it as activeTextEditor.
  host.setSelection({
    path: '/tmp/plato-no-provider/README.md',
    startLine: 2,
    endLine: 2,
    startCharacter: 0,
    endCharacter: 42,
    body: 'This line is the staged excerpt for the notice test.',
  });
  const fromPosts = posts.length;
  const fromRequests = requests.length;
  await host.execute('plato.addSelectionToChat');

  const chip = await waitPost(
    (m) => m.type === 'attach-selection',
    'attach-selection',
    fromPosts,
  );
  assert.equal(chip.name, 'README.md:3 (1 line)', 'the chip is staged despite no provider');

  const staged = await waitPost(
    (m) => m.type === 'staged-waiting',
    'staged-waiting',
    fromPosts,
  );
  assert.equal(staged.type, 'staged-waiting', 'the page is told to draw the line');

  const messages = requests.slice(fromRequests).filter((r) => r.method === 'ui.message');
  assert.equal(
    messages.length,
    0,
    'no information message is sent on the Visual Studio path — it would be a modal dialog',
  );

  // A quote takes the same channel; the page reports it and the host answers.
  const quoteFrom = posts.length;
  host.receive({ type: 'no-provider-quote' });
  const quote = await waitPost(
    (m) => m.type === 'staged-waiting',
    'quote staged-waiting',
    quoteFrom,
  );
  assert.equal(quote.kind, undefined, 'the line is chip-derived, not kind-derived');
  assert.equal(
    requests.filter((r) => r.method === 'ui.message' && r.params?.message?.includes?.('Quote')).length,
    0,
    'and still no dialog',
  );

  /* ------------------------------------------- cold open: page not ready */

  // The chat is created by the command itself: Add to Chat opens the pane on
  // the connect card. The chip is held until the page says ready, so the line
  // must be requested again after the flush — or the founder's case shows the
  // card with no line at all.
  const coldFrom = posts.length;
  const coldReqFrom = requests.length;
  await startHost({
    settings: {
      'plato.connections': [],
      'plato.model': '',
      'plato.reasoning': 'off',
      'plato.orchestration': 'solo',
      'plato.compaction.threshold': 0.8,
      'plato.secrets.protect': [],
      'plato.secrets.allow': [],
      'plato.search.respectGitignore': false,
    },
    beforeReady: async (_from, coldHost) => {
      coldHost.setSelection({
        path: '/tmp/plato-no-provider/README.md',
        startLine: 2,
        endLine: 2,
        startCharacter: 0,
        endCharacter: 42,
        body: 'This line is the staged excerpt for the cold-open test.',
      });
      await coldHost.execute('plato.addSelectionToChat');
    },
  });
  const coldPosts = posts.slice(coldFrom);
  const chipAt = coldPosts.findIndex((m) => m.type === 'attach-selection');
  // The command asks before the page is listening (that post is lost to it),
  // and asks again after the flush. The LAST request is the one that matters.
  const noteAt = coldPosts.reduce(
    (last, m, i) => (m.type === 'staged-waiting' ? i : last),
    -1,
  );
  assert.ok(chipAt >= 0, 'the held chip flushed when the page said ready');
  assert.ok(
    noteAt > chipAt,
    'the staged-items line was requested after the chip reached the page',
  );
  assert.equal(
    requests.slice(coldReqFrom).filter((r) => r.method === 'ui.message').length,
    0,
    'the cold open sends no dialog either',
  );

  console.log('no-provider staging: 8 checks passed');
} finally {
  stub.kill();
}
