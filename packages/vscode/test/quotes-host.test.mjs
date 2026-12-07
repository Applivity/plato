/**
 * Quotes on a sent message, host side (2026-12-07).
 *
 * The page posts the person's words in `text` and the excerpts in `quotes`.
 * This proves the host keeps them apart in the stored row, while the model
 * still reads the plain "> " block, and that a reload delivers the same row
 * with the quotes as fields.
 */
import assert from 'node:assert/strict';

import {
  posts,
  readStubLog,
  setScript,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

try {
  const host = await startHost();
  await setScript([{ text: 'Noted.' }]);
  const from = posts.length;
  host.receive({
    type: 'ask',
    text: 'What does that mean?',
    quotes: [{ from: 'Plato', at: '7:12 PM', text: 'retry waits' }],
  });
  await waitPost((m) => m.type === 'done', 'the run to finish', from);

  const log = await readStubLog();
  const last = log.log[log.log.length - 1];
  const shown = (last.userTexts || []).join('\n');
  assert.ok(
    shown.includes('[quoted from Plato]'),
    'the model reads the quote block',
  );
  assert.ok(shown.includes('> retry waits'), 'with the excerpt as a quoted line');
  assert.ok(shown.includes('What does that mean?'), 'and the person’s own words');

  // A reload: the stored row still carries text and quotes apart.
  const from2 = posts.length;
  await startHost();
  const restore = await waitPost((m) => m.type === 'restore', 'the restore', from2);
  const rows = restore.log.filter((e) => e.k === 'msg' && e.cls === 'you');
  const row = rows[rows.length - 1];
  assert.equal(row.text, 'What does that mean?', 'the row text is the person’s words only');
  assert.deepEqual(
    row.quotes,
    [{ from: 'Plato', at: '7:12 PM', text: 'retry waits', shortened: false }],
    'the quotes ride the row as data',
  );

  console.log('quotes host: 6 checks passed');
} finally {
  stub.kill();
}
