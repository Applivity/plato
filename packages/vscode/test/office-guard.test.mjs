/**
 * The Office container guard, host side (2026-12-02, founder decision).
 *
 * A .docx/.xlsx/.pptx is a ZIP or OLE container, not text. Before this round a
 * picked one fell through to the text path, was decoded as UTF-8 and reached
 * the model as replacement characters. Core's `officeRefusalReason` decides
 * from the first bytes and gives the sentence; the host refuses in the attach
 * result's one slot, before the text path, without decoding the file.
 *
 * What is proved here, against this package's compiled host and the field
 * harness's scripted model:
 *
 *   1. a Word (ZIP) file is refused in core's Word sentence, and is NOT
 *      accepted as text — its body is plain ASCII, so the text path would have
 *      taken it if the guard were missing;
 *   2. an Excel (OLE) file is refused in the encrypted/old-format Excel
 *      sentence; a PowerPoint (ZIP) file in the PowerPoint sentence;
 *   3. the container decides, the extension names: a plain .zip gets the
 *      generic compressed-file sentence and an upper-case .DOCX still gets the
 *      Word one;
 *   4. an ordinary text file still attaches — the guard does not swallow it.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, posts, settings, startHost, stub, waitPost } from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const WORD = 'this is a Word document, which Plato cannot read; save it as PDF and attach that';
const EXCEL_ENC =
  'this Excel workbook is encrypted or in an old format, which Plato cannot read; save it as CSV and attach that';
const POWERPOINT =
  'this is a PowerPoint presentation, which Plato cannot read; save it as PDF and attach that';
const GENERIC_ZIP =
  'this is a compressed file, which Plato cannot read; unpack it and attach the document, or save it as PDF';

/** A container signature followed by ASCII a text reader would have accepted. */
const container = (signature) =>
  Buffer.concat([signature, Buffer.from('This body is plain ASCII and would attach as text.\n')]);

async function attach(host, paths) {
  const from = posts.length;
  host.receive({ type: 'attach-paths', paths });
  return await waitPost((m) => m.type === 'attach-result', 'the attach result', from);
}

function refused(r, sentence) {
  assert.equal(r.accepted.length, 0, 'the container is not accepted');
  assert.equal(r.rejected.length, 1, JSON.stringify(r.rejected));
  assert.equal(r.rejected[0].sentence, sentence, 'core’s sentence is the refusal');
  assert.equal(r.rejected[0].error, sentence, 'and it is the error text as well');
}

let failure = null;
try {
  const h = await startHost();

  /* 1. Word: refused before the text path can decode it. */
  {
    const file = join(ROOT, 'brief.docx');
    writeFileSync(file, container(ZIP));
    refused(await attach(h, [file]), WORD);
  }

  /* 2. Excel (OLE) and PowerPoint (ZIP): the extension names the app. */
  {
    const xls = join(ROOT, 'book.xls');
    writeFileSync(xls, container(OLE));
    refused(await attach(h, [xls]), EXCEL_ENC);

    const pptx = join(ROOT, 'deck.pptx');
    writeFileSync(pptx, container(ZIP));
    refused(await attach(h, [pptx]), POWERPOINT);
  }

  /* 3. The signature decides the container; the extension is case-blind. */
  {
    const zip = join(ROOT, 'archive.zip');
    writeFileSync(zip, container(ZIP));
    refused(await attach(h, [zip]), GENERIC_ZIP);

    const upper = join(ROOT, 'UPPER.DOCX');
    writeFileSync(upper, container(ZIP));
    refused(await attach(h, [upper]), WORD);
  }

  /* 4. Ordinary text is untouched. */
  {
    const txt = join(ROOT, 'notes.txt');
    writeFileSync(txt, 'ordinary notes\n', 'utf8');
    const r = await attach(h, [txt]);
    assert.equal(r.rejected.length, 0, JSON.stringify(r.rejected));
    assert.equal(r.accepted.length, 1, 'a text file still attaches');
    assert.equal(r.accepted[0].size, Buffer.byteLength('ordinary notes\n'), 'with its size');
  }

  await h.panel().disposeAsync();
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
