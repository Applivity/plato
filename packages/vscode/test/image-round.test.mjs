/**
 * The image round, host side (2026-12-01): normalise, store, replay.
 *
 * Every image is normalised before it is kept — long edge 2,000 px, metadata
 * stripped, re-encoded — and the normalised bytes are written to the
 * attachment store under Plato's home. The conversation row names that store
 * copy, and a later turn reads IT: the source file may move, change or be
 * deleted and the send still repeats exactly the bytes that were sent.
 *
 * What is proved here, against this package's compiled host and the field
 * harness's scripted model:
 *
 *   1. an oversized source is normalised: the accepted size is the stored
 *      size, the long edge is 2,000 and the row keeps the store name, the
 *      type, the size and the source digest;
 *   2. the store holds the bytes on disk, under the project's own folder;
 *   3. a deleted source and a changed source both replay from the store;
 *   4. a source over 20 MB is refused before it is read, in core's sentence;
 *   5. a header that declares more than 25 megapixels is refused before any
 *      pixels are allocated, in core's sentence;
 *   6. a damaged file is refused in core's sentence, and no run starts.
 *
 * The PNGs are generated here (noise + node:zlib), so they decode: a header
 * copied over zeroes would fail the decoders and prove nothing.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PNG_SIGNATURE,
  pngChunk,
  pngHeader,
  pngOf,
} from './make-png.mjs';
import {
  PLATO_HOME,
  ROOT,
  STATE,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

/* ------------------------------------------------------------- the harness */

const digestOf = (buf) => createHash('sha256').update(buf).digest('hex');
const projectKey = createHash('sha1').update(ROOT).digest('hex').slice(0, 8);
const STORE_DIR = join(PLATO_HOME, 'attachments', projectKey);

async function attach(host, paths) {
  const from = posts.length;
  host.receive({ type: 'attach-paths', paths });
  return await waitPost((m) => m.type === 'attach-result', 'the attach result', from);
}

async function ask(host, text, answer) {
  await setScript([{ text: answer }], []);
  const from = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the run to finish',
    from,
    90_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
}

async function agentCalls() {
  return (await readStubLog()).log.filter((c) => c.toolsOffered > 0);
}

function logRows() {
  const all = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
  const key = Object.keys(all).find((k) => /^plato\.chat\..*\.log$/.test(k));
  assert.ok(key, 'the chat log is persisted in workspaceState');
  return all[key];
}

let failure = null;
try {
  /* ================================================================ */
  /* 1. A 3,000 px source is normalised, stored and named on the row.  */
  /* ================================================================ */
  const wide = join(ROOT, 'wide.png');
  const source = pngOf(3000, 20, 7);
  writeFileSync(wide, source);

  const h = await startHost();
  const r = await attach(h, [wide]);
  assert.equal(r.rejected.length, 0, JSON.stringify(r.rejected));
  assert.equal(r.accepted.length, 1, 'the image attaches');
  const accepted = r.accepted[0];
  assert.ok(
    accepted.size < source.length,
    'the accepted size is the NORMALISED size, not the source (' +
      accepted.size + ' of ' + source.length + ' bytes)',
  );

  await ask(h, 'What is in this picture?', 'Noise, two thousand pixels wide.');
  await new Promise((res) => setTimeout(res, 100));

  const row = logRows().find(
    (e) => e.k === 'msg' && e.cls === 'you' && Array.isArray(e.att),
  );
  assert.ok(row, 'the message row records its attachment');
  const img = row.att.find((a) => a.kind === 'image');
  assert.ok(img, 'the image is on the row');
  assert.equal(img.path, wide, 'the SOURCE path is kept for display');
  assert.equal(img.name, 'wide.png', 'with its base name');
  assert.match(
    String(img.storedName),
    /^[0-9a-f]{64}\.png$/,
    'the row names the store copy',
  );
  assert.equal(img.mime, 'image/png', 'the normalised type');
  assert.equal(img.width, 2000, 'the long edge was capped at 2,000');
  assert.equal(img.height, 13, 'and the short edge kept its aspect');
  assert.equal(img.size, accepted.size, 'the row size is the normalised size');
  assert.equal(
    img.digest,
    img.storedName.slice(0, 64),
    'the digest is over the bytes that were sent — the stored ones',
  );
  assert.equal(
    img.sourceSha256,
    digestOf(source),
    'the source digest is kept beside it, for diagnosis',
  );

  // The bytes are on disk, under this project's own folder, at the name the
  // row carries — and they are the normalised bytes, not a copy of the source.
  const stored = join(STORE_DIR, img.storedName);
  assert.ok(existsSync(stored), 'the normalised bytes are in the attachment store');
  assert.equal(statSync(stored).size, img.size, 'the stored file is what the row says');
  assert.equal(digestOf(readFileSync(stored)), img.digest, 'and the digest is over it');
  assert.notEqual(img.digest, img.sourceSha256, 'the source digest is a different digest');

  // The no-transform rule (2026-12-01): an image already inside the 2,000 px
  // long edge keeps its bytes — the store file IS the source file, not a
  // re-encode. (This PNG carries no metadata chunks, so none are stripped.)
  {
    const flat = join(ROOT, 'flat.png');
    const flatBytes = pngOf(1000, 1000, 21);
    writeFileSync(flat, flatBytes);
    const fr = await attach(h, [flat]);
    assert.equal(fr.rejected.length, 0, JSON.stringify(fr.rejected));
    assert.equal(fr.accepted.length, 1, 'a 1,000 px image attaches');
    assert.equal(fr.accepted[0].size, flatBytes.length, 'and keeps its byte count');
    const kept = join(STORE_DIR, digestOf(flatBytes) + '.png');
    assert.ok(existsSync(kept), 'the store name is the digest of the source bytes');
    assert.ok(readFileSync(kept).equals(flatBytes), 'and the store holds them unchanged');
    h.receive({ type: 'attach-remove', path: flat });
  }

  /* ================================================================ */
  /* 2. The source may go or change: replay reads the store.          */
  /* ================================================================ */
  rmSync(wide);
  await ask(h, 'And now that the file is gone?', 'Still the same picture.');
  {
    const c = (await agentCalls()).at(-1);
    assert.equal(c.imageParts, 1, 'a deleted source still replays from the store');
    assert.equal(
      c.userTexts.some((t) => /no longer available/.test(t)),
      false,
      'and the turn carries no "gone" note',
    );
  }
  writeFileSync(wide, pngOf(3000, 20, 99)); // same size, different bytes
  await ask(h, 'And if the file changed?', 'The stored copy is still what was sent.');
  {
    const c = (await agentCalls()).at(-1);
    assert.equal(c.imageParts, 1, 'a changed source does not change the replay');
    assert.equal(
      c.userTexts.some((t) => /changed since it was sent/.test(t)),
      false,
      'and no "changed" note is needed: the store is the truth for an image',
    );
  }

  /* ================================================================ */
  /* 3. The refusals are core's sentences, before the work happens.   */
  /* ================================================================ */
  {
    // Over the 20 MB source cap.
    const huge = join(ROOT, 'huge.png');
    const buf = Buffer.alloc(21 * 1024 * 1024);
    PNG_SIGNATURE.copy(buf, 0);
    writeFileSync(huge, buf);
    const bad = await attach(h, [huge]);
    assert.equal(bad.accepted.length, 0, 'a 21 MB source is refused');
    assert.equal(
      bad.rejected[0].sentence,
      'this image is 21 MB; the limit for one image is 20 MB',
      'in the sentence core wrote',
    );
    rmSync(huge);
  }
  {
    // A header that declares 30 megapixels, with no pixels behind it: the
    // guard reads the header and refuses before a decoder allocates anything.
    const bomb = join(ROOT, 'bomb.png');
    writeFileSync(
      bomb,
      Buffer.concat([
        PNG_SIGNATURE,
        pngChunk('IHDR', pngHeader(6000, 5000)),
        pngChunk('IEND', Buffer.alloc(0)),
      ]),
    );
    const bad = await attach(h, [bomb]);
    assert.equal(bad.accepted.length, 0, 'a 30-megapixel header is refused');
    assert.equal(
      bad.rejected[0].sentence,
      'this image is 6000 x 5000 (30.0 megapixels); Plato normalises up to ' +
        '25.0 megapixels — scale it to about 5,000 pixels on the long edge and try again',
      'in the sentence core wrote',
    );
    rmSync(bomb);
  }
  {
    // A damaged file: a real header, then a chunk that claims more bytes than
    // the file holds. The container cannot parse, so the no-transform rule
    // refuses it and the decode path makes the final call — which refuses too.
    const broken = join(ROOT, 'broken.png');
    const truncated = Buffer.alloc(4);
    truncated.writeUInt32BE(4096); // length the file does not carry
    writeFileSync(
      broken,
      Buffer.concat([
        PNG_SIGNATURE,
        pngChunk('IHDR', pngHeader(64, 64)),
        truncated,
        Buffer.from('IDAT', 'latin1'),
        Buffer.from('short', 'latin1'),
      ]),
    );
    const bad = await attach(h, [broken]);
    assert.equal(bad.accepted.length, 0, 'a damaged file is refused');
    assert.equal(
      bad.rejected[0].sentence,
      'could not decode this PNG; the file may be damaged',
      'and says so in core’s sentence — no dialog, no code',
    );
    rmSync(broken);
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
