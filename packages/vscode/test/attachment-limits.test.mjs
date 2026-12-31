/**
 * The message limits and PDFs (2026-11-30/12-01, founder's option A).
 *
 * A per-file cap does not bound a message: four files each just under their own
 * limit still make one request no endpoint will take. A message holds at most
 * 10 MB of raw bytes across all its files, and at most 20 files; the check runs
 * when a file is accepted AND again at send, where the bytes are re-read.
 *
 * A refusal is a sentence that names the file, its size, the limit and the way
 * forward — never a code. A PDF is recognised by its `%PDF-` header, stored like
 * an image (path, name, size, digest — never bytes), and replayed newest-one.
 * Text is included up to 400,000 characters per message, with a note naming the
 * path when a file is cut.
 *
 * Against this package's compiled host and the field harness's scripted model.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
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
// The image round decodes every image, so a header over zeroes is no longer a
// sendable fixture; these PNGs are real. The normaliser is imported from the
// same core the host runs, so the expected sizes and sentences are core's own
// arithmetic rather than a copy of it.
import { pngOf } from './make-png.mjs';
import { humanBytes } from '../../core/dist/src/runtime/attachments.js';
import { normaliseImage } from '../../core/dist/src/runtime/imageNormalise.js';

settings['plato.orchestration'] = 'solo';
// D49jh: the additive worker prompt made the system ~470 tokens longer, and
// section 5's 400,000-character attachment sat ~4.5k tokens under the default
// 80% auto-compaction threshold — the longer prompt pushed turn 2 over it and
// the loop folded the history before the request (Core's arithmetic: 104,864
// tokens vs 104,857.6). The highest threshold keeps auto-compaction out of a
// test about attachment limits, so the later turn still carries the message.
settings['plato.compaction.threshold'] = 0.95;

const MB = 1024 * 1024;

/** What one fixture costs once normalised — the number a message is charged. */
async function normalisedSize(buf) {
  const r = await normaliseImage(buf);
  assert.ok(r.ok, 'the fixture normalises');
  return r.image.bytes.length;
}

/** A file the PDF sniffer accepts, of exactly `size` bytes. */
function fakePdf(size, tag = 'spec') {
  const buf = Buffer.alloc(size, 0x20);
  Buffer.from('%PDF-1.4\n% ' + tag + '\n').copy(buf, 0);
  return buf;
}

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
  return done;
}

async function agentCalls() {
  return (await readStubLog()).log.filter((c) => c.toolsOffered > 0);
}

let failure = null;
try {
  /* ================================================================ */
  /* 1. The per-image cap is the SOURCE cap, and it is 20 MB.         */
  /* ================================================================ */
  {
    const h1 = await startHost();
    // A 4 MB image attached: the old 3 MB rule refused exactly the ordinary
    // phone photo this round exists to admit. It normalises and attaches now.
    const photo = join(ROOT, 'photo.png');
    const photoBytes = pngOf(1000, 1000, 5);
    writeFileSync(photo, photoBytes);
    assert.ok(photoBytes.length > 3 * MB, 'the fixture is over the OLD 3 MB cap');
    let r = await attach(h1, [photo]);
    assert.equal(r.rejected.length, 0, JSON.stringify(r.rejected));
    assert.equal(r.accepted.length, 1, 'a 4 MB image attaches now');
    assert.ok(r.accepted[0].size > 3 * MB, 'and it is still a many-megabyte image');

    // The cap that remains is 20 MB of SOURCE bytes, refused before the file
    // is read, in the sentence the normaliser uses.
    const huge = join(ROOT, 'huge.png');
    const buf = Buffer.alloc(21 * MB);
    pngOf(1, 1).copy(buf, 0);
    writeFileSync(huge, buf);
    r = await attach(h1, [huge]);
    assert.equal(r.accepted.length, 0, 'a 21 MB source is refused');
    assert.equal(
      r.rejected[0].sentence,
      'this image is 21 MB; the limit for one image is 20 MB',
      'in the one sentence that states the source cap',
    );
    await h1.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 2. The aggregate at attach: over refused, the way forward works. */
  /* ================================================================ */
  const h2 = await startHost();
  const a1 = join(ROOT, 'a1.png');
  const a2 = join(ROOT, 'a2.png');
  const a3 = join(ROOT, 'a3.png');
  const bytes3 = pngOf(1000, 1000, 3);
  writeFileSync(a1, pngOf(1000, 1000, 1));
  writeFileSync(a2, pngOf(1000, 1000, 2));
  writeFileSync(a3, bytes3);

  let r = await attach(h2, [a1, a2]);
  assert.equal(r.accepted.length, 2, 'two large images attach');
  const na = r.accepted[0].size;
  const nb = r.accepted[1].size;
  assert.ok(na > 3 * MB && nb > 3 * MB, 'and both really are large after normalisation');
  assert.ok(na + nb <= 10 * MB, 'together they are still under the message cap');

  // The third crosses the message cap. Its normalised size is computed here
  // from the same bytes, so the sentence names the total the host measured.
  const nc = await normalisedSize(bytes3);
  r = await attach(h2, [a3]);
  assert.equal(r.accepted.length, 0, 'the image that would cross 10 MB is refused');
  assert.equal(
    r.rejected[0].sentence,
    'These files add up to ' + humanBytes(na + nb + nc) +
      '. One message can hold 10 MB — remove a file, or send it in a second message.',
    'the refusal names the normalised total and the way forward',
  );

  // Removing a chip lets the file through, as the sentence says.
  h2.receive({ type: 'attach-remove', path: a2 });
  r = await attach(h2, [a3]);
  assert.equal(r.accepted.length, 1, 'after removing one file, the same image attaches');
  await h2.panel().disposeAsync();

  /* ================================================================ */
  /* 3. The aggregate at send, on the bytes as they are NOW.          */
  /* ================================================================ */
  {
    const h3 = await startHost();
    const p = join(ROOT, 'grow.pdf');
    const g1 = join(ROOT, 'g1.png');
    const g2 = join(ROOT, 'g2.png');
    writeFileSync(p, fakePdf(2 * MB, 'small'));
    writeFileSync(g1, pngOf(1000, 1000, 11));
    writeFileSync(g2, pngOf(1000, 1000, 12));
    r = await attach(h3, [p, g1, g2]); // under 10 MB at attach
    assert.equal(r.accepted.length, 3, 'the small PDF and two images attach');
    const n1 = r.accepted[1].size;
    const n2 = r.accepted[2].size;

    // The PDF is replaced by a larger one between attach and send. (Images are
    // not re-read: the store copy is what was sent. The PDF is, by decision.)
    writeFileSync(p, fakePdf(7 * MB, 'big'));
    await setScript([{ text: 'This must not run.' }], []);
    const from = posts.length;
    h3.receive({ type: 'ask', text: 'Read the big PDF.' });
    const ended = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'the refused run to end',
      from,
      90_000,
    );
    assert.equal(ended.type, 'error', 'the run ends as an error, not a reply');
    assert.equal(
      ended.text,
      'These files add up to ' + humanBytes(n1 + n2 + 7 * MB) +
        '. One message can hold 10 MB — remove a file, or send it in a second message.',
      'the send-time refusal is the same sentence, measured on the bytes re-read',
    );
    assert.equal(
      (await readStubLog()).log.filter((c) => c.toolsOffered > 0).length,
      0,
      'nothing reached the model',
    );
    await h3.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 4. A PDF round-trips, replays newest-one, and says when gone.    */
  /* ================================================================ */
  {
    const h4 = await startHost();
    const p1 = join(ROOT, 'one.pdf');
    const p2 = join(ROOT, 'two.pdf');
    const pdf1 = fakePdf(40 * 1024, 'one');
    const pdf2 = fakePdf(50 * 1024, 'two');
    writeFileSync(p1, pdf1);
    writeFileSync(p2, pdf2);
    r = await attach(h4, [p1, p2]);
    assert.equal(r.accepted.length, 2, 'two PDFs attach');
    assert.equal(r.accepted[0].pdf, true, 'and are named as PDFs');

    let done = await ask(h4, 'Compare these two specs.', 'They differ.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    let calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 2, 'both PDFs ride the opening turn');
    assert.deepEqual(calls.at(-1).documentNames, ['one.pdf', 'two.pdf'], 'by base name');

    // The stored row keeps paths, sizes and digests — never bytes. The page's
    // payload is display-only, so the stored copy is what is read here.
    {
      const all = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
      const key = Object.keys(all).find((k) => /^plato\.chat\..*\.log$/.test(k));
      const stored = all[key].find(
        (e) => e.k === 'msg' && e.cls === 'you' && Array.isArray(e.att),
      );
      assert.ok(stored, 'the message row records its PDFs');
      const pdfRow1 = stored.att.find((a) => a.kind === 'pdf' && a.name === 'one.pdf');
      assert.equal(pdfRow1.path, p1, 'stored by path');
      assert.equal(pdfRow1.size, pdf1.length, 'with the byte count');
      assert.equal(
        pdfRow1.digest,
        createHash('sha256').update(pdf1).digest('hex'),
        'and the digest of the bytes sent',
      );
      assert.equal(
        JSON.stringify(stored).includes('JVBERi'),
        false,
        'no base64 PDF bytes are stored',
      );
    }

    // D49ko: every chat runs Full results, so a later turn replays the exact
    // raw conversation — both PDFs as they were sent. (The newest-one replay
    // rule with placeholders belongs to the hidden Short notes path.)
    done = await ask(h4, 'Which one changed?', 'The second.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 2, 'full raw replay carries both PDFs again');
    assert.deepEqual(calls.at(-1).documentNames, ['one.pdf', 'two.pdf'], 'as they were sent');
    assert.equal(
      calls.at(-1).userTexts.some((t) => t.includes('[PDF: one.pdf — not included]')),
      false,
      'no PDF is replaced by a placeholder in full raw replay',
    );

    // Gone from disk: full raw replay sends the stored bytes from the raw
    // history, so the turn still carries both PDFs and nothing crashes.
    rmSync(p2);
    done = await ask(h4, 'And now?', 'The file is gone.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 2, 'the stored raw PDF bytes still replay');
    assert.equal(
      calls.at(-1).userTexts.some((t) => t.includes('no longer available')),
      false,
      'raw replay needs no "no longer available" note',
    );

    // Changed on disk: the raw history still holds the bytes that were sent.
    writeFileSync(p2, fakePdf(50 * 1024, 'changed'));
    done = await ask(h4, 'And now?', 'The file changed.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 2, 'changed bytes on disk do not change raw replay');
    assert.equal(
      calls.at(-1).userTexts.some((t) => t.includes('changed since it was sent')),
      false,
      'and no "changed" note is needed for the stored raw bytes',
    );
    await h4.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 5. Text: the per-message budget, the cut note, the real chip size. */
  /* ================================================================ */
  {
    const h5 = await startHost();
    const long = join(ROOT, 'long.txt');
    const body = 'A'.repeat(500_000) + '\nEND OF FILE\n';
    writeFileSync(long, body, 'utf8');
    r = await attach(h5, [long]);
    assert.equal(r.accepted.length, 1, 'a 500,000-character text file attaches');
    assert.equal(
      r.accepted[0].size,
      Buffer.byteLength(body, 'utf8'),
      'the chip reports the file’s REAL size',
    );

    const done = await ask(h5, 'Read the log.', 'It is long.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    const calls = await agentCalls();
    const said = calls.at(-1).userTexts.join('\n');
    assert.ok(
      said.includes(
        '[attachment: long.txt — first 400,000 characters shown; the file is at long.txt]',
      ),
      'the cut is named, with the path the model can read',
    );
    assert.equal(
      said.includes('END OF FILE'),
      false,
      'the part beyond the budget was not sent',
    );

    // The stored body is the part that was sent: a later turn repeats the note
    // rather than presenting a partial file as a whole one.
    await ask(h5, 'Anything else?', 'Nothing.');
    const again = (await agentCalls()).at(-1).userTexts.join('\n');
    assert.ok(
      again.includes('first 400,000 characters shown'),
      'the later turn repeats the cut note',
    );
    await h5.panel().disposeAsync();
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
