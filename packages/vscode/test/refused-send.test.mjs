/**
 * A refused send, host side (2026-12-09).
 *
 * The send ends before a run starts: the host sends the notice that says why,
 * then `refused` — the message that unlocks the page and restores the draft.
 * It must NOT send a done card, and it must keep the staging, so the person's
 * next send carries the same chips. Once a folder exists, the same send runs.
 *
 * The host here is the shared extension on the Visual Studio shim; the same
 * code path serves VS Code (the installed proof covers that window).
 */
import assert from 'node:assert/strict';

import { posts, setScript, startHost, stub, waitPost } from './host-harness.mjs';
import { ROOT } from './host-harness.mjs';

const SET = {
  path: '/tmp/plato-no-folder/README.md',
  startLine: 2,
  endLine: 2,
  startCharacter: 0,
  endCharacter: 18,
  body: 'stage this excerpt',
};

try {
  /* ------------------------------------ no folder: notice, refused, no run */
  const host = await startHost({ root: '' });

  const chipFrom = posts.length;
  host.setSelection(SET);
  await host.execute('plato.addSelectionToChat');
  await waitPost((m) => m.type === 'attach-selection', 'the staged chip', chipFrom);

  const from = posts.length;
  host.receive({ type: 'ask', text: 'Hello from a window with no folder.' });
  const notice = await waitPost(
    (m) => m.type === 'notice' && String(m.text).startsWith('Plato works inside'),
    'the no-folder notice',
    from,
  );
  const refused = await waitPost((m) => m.type === 'refused', 'the refusal', from);
  assert.ok(notice !== undefined && refused !== undefined);
  await new Promise((resolve) => setTimeout(resolve, 150));

  const after = posts.slice(from);
  assert.equal(after.some((m) => m.type === 'done'), false, 'no done card follows a refusal');
  assert.equal(after.some((m) => m.type === 'error'), false, 'and it is not an error');
  assert.ok(
    after.indexOf(refused) > after.indexOf(notice),
    'the notice explains first, then the page is unlocked',
  );

  /* ----------------------- the staging is kept: the same chip is not re-added */
  const againFrom = posts.length;
  host.setSelection(SET);
  await host.execute('plato.addSelectionToChat');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(
    posts.slice(againFrom).some((m) => m.type === 'attach-selection'),
    false,
    'the host still held the selection, so the same range is not staged twice',
  );

  /* ------------------------------------------- a folder appears: the send runs */
  await setScript([{ text: 'Acknowledged.' }]);
  const folder = await startHost({ root: ROOT });
  const runFrom = posts.length;
  folder.receive({ type: 'ask', text: 'Hello now that a folder is open.' });
  const end = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the run end',
    runFrom,
  );
  assert.equal(end.type, 'done', 'a send with a folder runs to completion');
  assert.equal(
    posts.slice(runFrom).some((m) => m.type === 'refused'),
    false,
    'nothing is refused once a folder is open',
  );

  console.log('refused send host: 7 checks passed');
} finally {
  stub.kill();
}
