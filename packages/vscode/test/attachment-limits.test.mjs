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

settings['plato.orchestration'] = 'solo';

const MB = 1024 * 1024;
const PNG_HEAD = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A file the image sniffer accepts, of exactly `size` bytes. */
function fakePng(size) {
  const buf = Buffer.alloc(size);
  PNG_HEAD.copy(buf, 0);
  return buf;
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

const TOTAL_SENTENCE =
  'These files add up to 11 MB. One message can hold 10 MB — remove a file, or send it in a second message.';

let failure = null;
try {
  /* ================================================================ */
  /* 1. The aggregate at attach: over refused, at the limit accepted. */
  /* ================================================================ */
  const h1 = await startHost();
  const a1 = join(ROOT, 'a1.png');
  const a2 = join(ROOT, 'a2.png');
  const a3 = join(ROOT, 'a3.png');
  const b = join(ROOT, 'b.png');
  const c = join(ROOT, 'c.png');
  const d = join(ROOT, 'd.png');
  writeFileSync(a1, fakePng(3 * MB));
  writeFileSync(a2, fakePng(3 * MB));
  writeFileSync(a3, fakePng(3 * MB));
  writeFileSync(b, fakePng(2 * MB));
  writeFileSync(c, fakePng(2 * MB));
  writeFileSync(d, fakePng(1 * MB));

  let r = await attach(h1, [a1, a2, a3]);
  assert.equal(r.accepted.length, 3, '9 MB of images attach');
  r = await attach(h1, [b]);
  assert.equal(r.accepted.length, 0, 'the file that would make 11 MB is refused');
  assert.equal(r.rejected[0].sentence, TOTAL_SENTENCE, 'the refusal is the plain sentence');

  // Removing a chip lets the file through, as the sentence says.
  h1.receive({ type: 'attach-remove', path: a3 });
  r = await attach(h1, [b]);
  assert.equal(r.accepted.length, 1, 'after removing one file, the same file attaches');

  // 3 + 3 + 2 + 2 = exactly 10 MB: the limit itself passes.
  r = await attach(h1, [c]);
  assert.equal(r.accepted.length, 1, 'a message at exactly 10 MB is accepted');

  // One more megabyte is over.
  r = await attach(h1, [d]);
  assert.equal(r.accepted.length, 0, 'one megabyte past the limit is refused');
  assert.equal(r.rejected[0].sentence, TOTAL_SENTENCE, 'with the same sentence');

  // A file over its OWN cap gets its own sentence.
  const huge = join(ROOT, 'huge.png');
  writeFileSync(huge, fakePng(4 * MB));
  r = await attach(h1, [huge]);
  assert.equal(r.accepted.length, 0, 'a 4 MB image is refused');
  assert.equal(
    r.rejected[0].sentence,
    'huge.png is 4 MB. One image can be at most 3 MB.',
    'and the sentence names the file, the size and the cap',
  );
  await h1.panel().disposeAsync();

  /* ================================================================ */
  /* 2. The aggregate at send, on the bytes as they are NOW.          */
  /* ================================================================ */
  {
    const h2 = await startHost();
    const p = join(ROOT, 'grow.pdf');
    const g1 = join(ROOT, 'g1.png');
    const g2 = join(ROOT, 'g2.png');
    writeFileSync(p, fakePdf(2 * MB, 'small'));
    writeFileSync(g1, fakePng(3 * MB));
    writeFileSync(g2, fakePng(3 * MB));
    r = await attach(h2, [p, g1, g2]); // 8 MB at attach
    assert.equal(r.accepted.length, 3, '8 MB attaches');

    // The PDF is replaced by a larger one between attach and send.
    writeFileSync(p, fakePdf(7 * MB, 'big'));
    await setScript([{ text: 'This must not run.' }], []);
    const from = posts.length;
    h2.receive({ type: 'ask', text: 'Read the big PDF.' });
    const ended = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'the refused run to end',
      from,
      90_000,
    );
    assert.equal(ended.type, 'error', 'the run ends as an error, not a reply');
    assert.equal(
      ended.text,
      'These files add up to 13 MB. One message can hold 10 MB — remove a file, or send it in a second message.',
      'the send-time refusal is the same sentence, measured on the bytes re-read',
    );
    assert.equal(
      (await readStubLog()).log.filter((c) => c.toolsOffered > 0).length,
      0,
      'nothing reached the model',
    );
    await h2.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 3. A PDF round-trips, replays newest-one, and says when gone.    */
  /* ================================================================ */
  {
    const h3 = await startHost();
    const p1 = join(ROOT, 'one.pdf');
    const p2 = join(ROOT, 'two.pdf');
    const pdf1 = fakePdf(40 * 1024, 'one');
    const pdf2 = fakePdf(50 * 1024, 'two');
    writeFileSync(p1, pdf1);
    writeFileSync(p2, pdf2);
    r = await attach(h3, [p1, p2]);
    assert.equal(r.accepted.length, 2, 'two PDFs attach');
    assert.equal(r.accepted[0].pdf, true, 'and are named as PDFs');

    let done = await ask(h3, 'Compare these two specs.', 'They differ.');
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

    // A later turn replays the newest PDF only.
    done = await ask(h3, 'Which one changed?', 'The second.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 1, 'the newest PDF replays');
    assert.deepEqual(calls.at(-1).documentNames, ['two.pdf'], 'and it is the newest one');
    assert.ok(
      calls.at(-1).userTexts.some((t) => t.includes('[PDF: one.pdf — not included]')),
      'the older PDF keeps a placeholder',
    );

    // Gone: the next turn says so, and nothing crashes.
    rmSync(p2);
    done = await ask(h3, 'And now?', 'The file is gone.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 0, 'a deleted PDF is not re-sent');
    assert.ok(
      calls.at(-1).userTexts.some((t) => t.includes('[PDF: two.pdf — no longer available]')),
      'the turn says the file is gone',
    );

    // Changed: the digest refuses it rather than send stale bytes.
    writeFileSync(p2, fakePdf(50 * 1024, 'changed'));
    done = await ask(h3, 'And now?', 'The file changed.');
    assert.equal(done.type, 'done', JSON.stringify(done));
    calls = await agentCalls();
    assert.equal(calls.at(-1).documentParts, 0, 'a changed PDF is refused');
    assert.ok(
      calls.at(-1).userTexts.some(
        (t) => t.includes('[PDF: two.pdf — changed since it was sent]'),
      ),
      'and the turn says the file changed',
    );
    await h3.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 4. Text: the per-message budget, the cut note, the real chip size. */
  /* ================================================================ */
  {
    const h4 = await startHost();
    const long = join(ROOT, 'long.txt');
    const body = 'A'.repeat(500_000) + '\nEND OF FILE\n';
    writeFileSync(long, body, 'utf8');
    r = await attach(h4, [long]);
    assert.equal(r.accepted.length, 1, 'a 500,000-character text file attaches');
    assert.equal(
      r.accepted[0].size,
      Buffer.byteLength(body, 'utf8'),
      'the chip reports the file’s REAL size',
    );

    const done = await ask(h4, 'Read the log.', 'It is long.');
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
    await ask(h4, 'Anything else?', 'Nothing.');
    const again = (await agentCalls()).at(-1).userTexts.join('\n');
    assert.ok(
      again.includes('first 400,000 characters shown'),
      'the later turn repeats the cut note',
    );
    await h4.panel().disposeAsync();
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
