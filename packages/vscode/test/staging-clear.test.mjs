/**
 * Per-message staging does not survive a New Chat (2026-12-07).
 *
 * A staged text file, image or PDF whose chip was cleared by the reset must
 * not ride the next message: the person would be sending a file they cannot
 * see. This stages one of each kind, starts a new chat, and proves the next
 * request carries none of them.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ROOT,
  posts,
  readStubLog,
  setScript,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

// A valid 1x1 PNG, so the image path reaches the store rather than refusing.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

try {
  const host = await startHost();

  const textPath = join(ROOT, 'stage-note.txt');
  writeFileSync(textPath, 'hello note\n');
  const imagePath = join(ROOT, 'stage-shot.png');
  writeFileSync(imagePath, PNG);
  const pdfPath = join(ROOT, 'stage-doc.pdf');
  writeFileSync(pdfPath, '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

  let from = posts.length;
  host.receive({ type: 'attach-paths', paths: [textPath, imagePath, pdfPath] });
  const attached = await waitPost(
    (m) => m.type === 'attach-result',
    'the attach result',
    from,
    30000,
  );
  assert.equal(
    attached.accepted.length,
    3,
    'one text, one image and one PDF stage: ' + JSON.stringify(attached.rejected),
  );

  from = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await waitPost((m) => m.type === 'restore', 'the restore', from);

  await setScript([{ text: 'Nothing attached.' }]);
  from = posts.length;
  host.receive({ type: 'ask', text: 'Anything attached?' });
  await waitPost((m) => m.type === 'done', 'the run to finish', from, 60000);

  const log = await readStubLog();
  const last = log.log[log.log.length - 1];
  const shown = (last.userTexts || []).join('\n');
  assert.equal(shown.includes('hello note'), false, 'the staged text did not travel');
  assert.equal(last.documentParts, 0, 'no PDF travelled');
  assert.equal(last.imageParts, 0, 'no image travelled');
  assert.equal(shown.includes('[attachment:'), false, 'no attachment block at all');

  console.log('staging clear: 6 checks passed');
} finally {
  stub.kill();
}
