/**
 * Attachments are part of the conversation (2026-11-30).
 *
 * Before this, an image or a text file attached to one message was lost after
 * that message: a follow-up turn saw only the typed words. The user also had no
 * sign, after a reload, that he had sent anything — the "user amnesia" the
 * founder named.
 *
 * What is proved here, against this package's compiled host and the field
 * harness's scripted model:
 *
 *   1. the stored row records the attachments — an image by path, name, size,
 *      mime and a digest of its bytes; a text file by its exact body;
 *   2. no stored LOG ROW, History row or run record carries image bytes or
 *      base64. D49ko: every chat runs Full results, so the exact raw
 *      conversation — including the image bytes the model saw — lives in the
 *      per-chat raw-history store (the one place bytes are kept);
 *   3. a follow-up request carries the earlier text body and the image bytes;
 *   4. a file that changed, or is gone, becomes an honest note — never stale
 *      bytes and never a silent gap;
 *   5. six images replay verbatim in full mode (the newest-five rule belongs
 *      to the hidden Short notes replay path);
 *   6. a queued message carries what was attached when it was queued;
 *   7. the restored page payload keeps only what a marker needs.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  STATE,
  posts,
  readRuns,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

/** A 1x1 PNG — valid enough for the sniffer, and small enough to be harmless. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
/** The same PNG with one byte changed: still a PNG, different digest. */
const PNG_CHANGED = Buffer.from(PNG);
PNG_CHANGED[PNG_CHANGED.length - 1] ^= 0xff;

const BODY_WORD = 'KafkaTimeout';
const BODY =
  'error: KafkaTimeout after 30s\nat consumer.wait (consumer.js:42)\n' +
  'Retry with a longer timeout.\n';

const shot = join(ROOT, 'shot.png');
const note = join(ROOT, 'errors.txt');

const digestOf = (buf) => createHash('sha256').update(buf).digest('hex');

async function attach(host, paths) {
  const from = posts.length;
  host.receive({ type: 'attach-paths', paths });
  const r = await waitPost((m) => m.type === 'attach-result', 'the attach result', from);
  assert.equal(r.rejected.length, 0, JSON.stringify(r.rejected));
  return r;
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

/** The agent turns the model was asked, for the script most recently set. */
async function agentCalls() {
  return (await readStubLog()).log.filter((c) => c.toolsOffered > 0);
}

const stateFile = () => join(STATE, 'workspace-state.json');
const stateJson = () => readFileSync(stateFile(), 'utf8');
const state = () => JSON.parse(stateJson());

/** The live tab's log, by the key the host writes it under. */
function logRows() {
  const all = state();
  const key = Object.keys(all).find((k) => /^plato\.chat\..*\.log$/.test(k));
  assert.ok(key, 'the chat log is persisted in workspaceState');
  return all[key];
}

/** Every file under a directory tree, so a scan cannot miss a store. */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) out.push(...filesUnder(p));
    else out.push(p);
  }
  return out;
}

/**
 * No base64 image bytes in any stored LOG ROW, History row or run record.
 * D49ko: Full results keeps the exact raw conversation — including the image
 * bytes the model saw — in the per-chat raw-history store, so that key (and
 * its archived copy) is the one place bytes live; nothing else may carry them.
 */
function assertNoImageBytes(where) {
  const bad = 'iVBORw0KGgo';
  const st = state();
  for (const [k, v] of Object.entries(st)) {
    if (/\.raw$/.test(k) || /^plato\.chatMemory\./.test(k)) continue;
    assert.ok(
      !JSON.stringify(v).includes(bad),
      `${where}: workspace-state key ${k} carries base64 image bytes`,
    );
  }
  for (const f of filesUnder(PLATO_HOME)) {
    if (!f.endsWith('.json') && !f.endsWith('.jsonl')) continue;
    const text = readFileSync(f, 'utf8');
    assert.ok(
      !text.includes(bad),
      `${where}: ${f} carries base64 image bytes`,
    );
  }
}

let failure = null;
try {
  writeFileSync(shot, PNG);
  writeFileSync(note, BODY, 'utf8');

  /* ================================================================ */
  /* 1. The row records what it carried; the follow-up replays it.    */
  /* ================================================================ */
  const h1 = await startHost();
  const attached = await attach(h1, [shot, note]);
  const imageSize = attached.accepted.find((a) => a.image).size;
  await ask(h1, 'What does this error say?', 'It is a Kafka timeout.');
  // The row is written at send and filled at run start; both writes are
  // synchronous in the shim, so the state on disk is settled by here.
  await new Promise((r) => setTimeout(r, 100));

  const rows = logRows();
  const sent = rows.find((e) => e.k === 'msg' && e.cls === 'you' && Array.isArray(e.att));
  assert.ok(sent, 'the message row records its attachments');
  assert.equal(sent.att.length, 2, 'the image and the text file, both stored');
  const img = sent.att.find((a) => a.kind === 'image');
  const txt = sent.att.find((a) => a.kind === 'text');
  assert.equal(img.path, shot, 'the image is named by its stored path');
  assert.equal(img.name, 'shot.png', 'and by its base name');
  // Image round (2026-12-01): the row is about the NORMALISED image — that is
  // what was sent — and it names the store copy a replay reads.
  assert.equal(img.size, imageSize, 'the size is the normalised byte count');
  assert.equal(img.mime, 'image/png', 'the bytes decided the type');
  assert.equal(img.width, 1, 'the normalised pixel width is kept');
  assert.equal(img.height, 1, 'and the height');
  assert.match(String(img.storedName), /^[0-9a-f]{64}\.png$/, 'the store copy is named');
  assert.equal(img.digest, img.storedName.slice(0, 64), 'the digest is over the bytes sent');
  assert.equal(img.sourceSha256, digestOf(PNG), 'the source digest is kept beside it');
  {
    const store =
      join(PLATO_HOME, 'attachments',
        createHash('sha1').update(ROOT).digest('hex').slice(0, 8), img.storedName);
    assert.ok(existsSync(store), 'the normalised bytes are in the attachment store');
    assert.equal(digestOf(readFileSync(store)), img.digest, 'and the digest is over them');
  }
  assert.equal(txt.path, note, 'the text file is named by its stored path');
  assert.equal(txt.name, 'errors.txt', 'and by its base name');
  assert.equal(txt.body, BODY, 'the EXACT body that was sent is stored');
  assert.ok(
    rows.every((e) => !('images' in e)),
    'no stored row carries an images field',
  );
  assertNoImageBytes('after a send');
  const rawKeyNow = Object.keys(state()).find((k) => /^plato\.chat\..+\.raw$/.test(k));
  assert.ok(
    rawKeyNow !== undefined && stateJson().includes('iVBORw0KGgo'),
    'D49ko: Full results keeps the exact raw conversation (with the image bytes) in its per-chat raw key',
  );
  assert.equal(
    readRuns().flatMap((r) => r.events).some((e) => JSON.stringify(e).includes('iVBORw0KGgo')),
    false,
    'no run record carries base64 image bytes',
  );

  // The follow-up: a new message, no attachments of its own, and the stored
  // turn must still give the model both.
  await ask(h1, 'And what does the text file say?', 'It says you have a timeout.');
  const calls = await agentCalls();
  const follow = calls[calls.length - 1];
  assert.equal(follow.imageParts, 1, 'the follow-up request carries the image');
  assert.deepEqual(follow.imageMimes, ['image/png'], 'and its type');
  assert.ok(
    follow.userTexts.some((t) => t.includes(BODY_WORD)),
    'the follow-up request carries the text file body verbatim',
  );

  // The page is handed only what a marker and a click need. A second `ready`
  // is a webview reload: the host answers with the conversation as it stands.
  const reloadFrom = posts.length;
  h1.receive({ type: 'ready' });
  const restored = await waitPost(
    (m) => m.type === 'restore',
    'the restore after a reload',
    reloadFrom,
  );
  const restoredRow = restored.log.find(
    (e) => e.k === 'msg' && e.cls === 'you' && Array.isArray(e.att),
  );
  assert.ok(restoredRow, 'the restored log still marks the attachments');
  for (const a of restoredRow.att) {
    assert.equal('body' in a, false, 'a restored row carries no text body');
    assert.equal('digest' in a, false, 'a restored row carries no digest');
    assert.ok(['image', 'text'].includes(a.kind), 'the kind is kept');
    assert.equal(typeof a.name, 'string', 'the name is kept');
  }

  // The hover preview: the host answers with a served thumbnail and a size.
  {
    const from = posts.length;
    h1.receive({ type: 'attach-info', paths: [shot, note] });
    const info = await waitPost((m) => m.type === 'attach-info', 'the preview answer', from);
    const byPath = new Map(info.entries.map((e) => [e.path, e]));
    const pi = byPath.get(shot);
    assert.equal(pi.kind, 'image', 'the image preview is an image');
    assert.ok(String(pi.thumb).length > 0, 'the image preview has a source');
    assert.equal(pi.size, imageSize, 'and the normalised image size');
    const pt = byPath.get(note);
    assert.equal(pt.kind, 'text', 'the text preview is text');
    assert.ok(String(pt.lines).includes(BODY_WORD), 'with the stored first lines');
    assert.equal(pt.size, Buffer.byteLength(BODY, 'utf8'), 'and the text size');
  }

  /* ================================================================ */
  /* 2. The source may be deleted or changed: the store is the truth. */
  /* ================================================================ */
  // Image round (2026-12-01): a replay reads the STORE copy, so the source
  // file's fate cannot alter what a later turn shows the model. The honest
  // notes ("no longer available", "changed since it was sent") remain for a
  // row written before the store — see `readReplayImage` — and for PDFs and
  // text, which are still read fresh by decision.
  rmSync(shot);
  await ask(h1, 'Any advice?', 'Retry with a longer timeout.');
  {
    const calls2 = await agentCalls();
    const c = calls2[calls2.length - 1];
    assert.equal(c.imageParts, 1, 'a deleted source still replays, from the store');
    assert.equal(
      c.userTexts.some((t) => /no longer available/.test(t)),
      false,
      'and the turn needs no note about the source',
    );
    assert.ok(
      c.userTexts.some((t) => t.includes(BODY_WORD)),
      'the text body still replays too',
    );
  }
  // The hover is served from the store as well, so it still draws.
  {
    const from = posts.length;
    h1.receive({ type: 'attach-info', paths: [shot] });
    const info = await waitPost((m) => m.type === 'attach-info', 'the store-fed preview', from);
    assert.ok(String(info.entries[0].thumb).length > 0, 'the preview still draws');
    assert.equal(info.entries[0].missing, undefined, 'and does not call the image missing');
  }
  writeFileSync(shot, PNG_CHANGED);
  await ask(h1, 'Try once more.', 'It will time out again.');
  {
    const calls3 = await agentCalls();
    const c = calls3[calls3.length - 1];
    assert.equal(c.imageParts, 1, 'a changed source does not change the replay');
    assert.equal(
      c.userTexts.some((t) => /changed since it was sent/.test(t)),
      false,
      'and no "changed" note is needed: the stored bytes are what was sent',
    );
  }

  // Closing archives the conversation. The archive is the second place image
  // bytes could hide.
  await h1.panel().disposeAsync();
  await new Promise((r) => setTimeout(r, 100));
  assertNoImageBytes('after the archive');

  // ...and the third door: History. A conversation resumed from it must still
  // mark its attachments, because resume copies the stored rows as they are.
  {
    const h1b = await startHost();
    const histFrom = posts.length;
    h1b.receive({ type: 'openHistory' });
    const hist = await waitPost((m) => m.type === 'history', 'the history payload', histFrom);
    const saved = hist.chats.find((c) => c.current !== true);
    assert.ok(saved, 'the closed conversation is in History');
    const resumeFrom = posts.length;
    h1b.receive({ type: 'resumeChat', id: saved.id });
    const resumed = await waitPost(
      (m) => m.type === 'restore',
      'the restore after a resume',
      resumeFrom,
    );
    const resumedRow = resumed.log.find(
      (e) => e.k === 'msg' && e.cls === 'you' && Array.isArray(e.att),
    );
    assert.ok(resumedRow, 'a conversation resumed from History keeps its marker');
    assert.equal(resumedRow.att.length, 2, 'with both attachments');
    assert.equal('body' in resumedRow.att[1], false, 'and still no body on the page');
    await h1b.panel().disposeAsync();
    await new Promise((r) => setTimeout(r, 100));
    assertNoImageBytes('after a resume and close');
  }

  /* ================================================================ */
  /* 3. A queued message carries the attachments it was queued with.  */
  /* ================================================================ */
  {
    const h2 = await startHost();
    const queuedNote = join(ROOT, 'queued.txt');
    writeFileSync(queuedNote, 'QUEUEDBODY: the queued message carried this.\n', 'utf8');
    await attach(h2, [queuedNote]);
    await setScript([{ text: 'Queued and done.' }], []);
    const from = posts.length;
    h2.receive({ type: 'slash-run', id: 'queue', text: 'Answer after the queue.' });
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'the queued run to finish',
      from,
      90_000,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    const queuedRow = logRows().find(
      (e) => e.k === 'msg' && e.cls === 'you' && Array.isArray(e.att),
    );
    assert.ok(queuedRow, 'the queued message records its attachments');
    assert.equal(queuedRow.att[0].body, 'QUEUEDBODY: the queued message carried this.\n',
      'the queued message kept the exact body');

    await ask(h2, 'What did the queued file say?', 'It said QUEUEDBODY.');
    const calls = await agentCalls();
    assert.ok(
      calls[calls.length - 1].userTexts.some((t) => t.includes('QUEUEDBODY')),
      'a later turn replays the queued message\'s attachment',
    );
    await h2.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 4. Six images: Full results replays all six verbatim. */
  {
    const h3 = await startHost();
    const six = [];
    for (let i = 0; i < 6; i += 1) {
      const p = join(ROOT, 'shot-' + i + '.png');
      writeFileSync(p, PNG);
      six.push(p);
    }
    await attach(h3, six);
    await ask(h3, 'Six screenshots.', 'Seen.');
    await ask(h3, 'What is in them?', 'The same pixel, six times.');
    const calls = await agentCalls();
    const c = calls[calls.length - 1];
    assert.equal(c.imageParts, 6, 'D49ko: Full results replays all six images from raw history');
    const said = c.userTexts.join('\n');
    assert.equal(
      (said.match(/\[image: [^\]]*not included\]/g) || []).length,
      0,
      'no image is replaced by a placeholder in full raw replay',
    );
    await h3.panel().disposeAsync();
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
