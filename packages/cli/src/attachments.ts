import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_MAX_IMAGE_BYTES,
  MAX_MESSAGE_ATTACH_BYTES,
  MAX_MESSAGE_ATTACH_FILES,
  MAX_PDF_BYTES,
  MAX_TEXT_ATTACH_BYTES,
  MAX_TEXT_INCLUDE_CHARS,
  humanBytes,
  isSecretPath,
  loadImageAttachment,
  loadImageFile,
  looksLikeImage,
  normaliseImage,
  officeRefusalReason,
  readErrorReason,
  readStoredImage,
  storeNormalisedImage,
  sweepAttachmentRoot,
  textCutNote,
  type DocumentAttachment,
  type ImageMime,
} from '@applivity/plato-core';
import type { ChatRow, StoredAttachment } from './compaction.js';

/**
 * D49dj, carried into the terminal (parity round).
 *
 * An `@` mention of an ABSOLUTE or UNC path names a file the user chose, and a
 * person attaching a screenshot from their Desktop is not a tool call: the
 * workspace rule does not apply, and telling them to move the file into the
 * project is not an answer. Every other guard does apply, and it is the same one
 * the desktop chat uses:
 *
 *   - the bytes decide whether an image is an image, and whether a file is a
 *     PDF; each kind has its own size cap;
 *   - a text file is capped in characters, and one message includes only a
 *     fixed number of them across its text files;
 *   - one message holds at most a fixed number of files and a fixed total;
 *   - the secret deny-list is checked on the path before anything is read;
 *   - a refusal names its cause.
 *
 * A relative mention keeps the old, narrower meaning: an image inside the
 * project is attached, and anything else stays the text the user typed.
 */
export const MAX_IMAGE_BYTES = DEFAULT_MAX_IMAGE_BYTES;

/**
 * Where this project's attachment store lives (2026-12-01): the normalised
 * bytes of every image this conversation carries. The hosts build it from
 * `PLATO_HOME` and the project root; core owns the folder layout.
 */
export interface AttachmentStoreRef {
  home: string;
  projectKey: string;
}

/** Homes already swept in this process: the store is swept once, not per run. */
const sweptHomes = new Set<string>();

/**
 * Sweep every project's attachment store once per home, in the background
 * (2026-12-01). A terminal may run in many projects, so the sweep covers the
 * whole root; it is fire-and-forget because folder housekeeping must never
 * delay a prompt, and a failure stays silent for the same reason. Tests await
 * the returned promise.
 */
export function sweepAttachmentStoreOnce(home: string): Promise<void> {
  if (sweptHomes.has(home)) return Promise.resolve();
  sweptHomes.add(home);
  return sweepAttachmentRoot(home).then(
    () => undefined,
    () => undefined,
  );
}

export interface TaskAttachments {
  /** The task the model reads: the typed text plus any outside text files. */
  task: string;
  /**
   * The normalised image bytes, with the size the context estimator bills by.
   */
  images: { mime: ImageMime; data: string; width: number; height: number }[];
  /** PDFs for this run's opening turn, in the core wire shape. */
  documents: DocumentAttachment[];
  /** What the saved conversation keeps of these attachments — never bytes. */
  stored: StoredAttachment[];
  /**
   * The bytes this message counts against the total: the included text, the
   * NORMALISED bytes for images, and the raw bytes for PDFs — what travels.
   */
  total: number;
  rejected: {
    path: string;
    kind: 'image' | 'file';
    reason: string;
    /** The whole line, when the cause has a plain-sentence form. */
    sentence?: string;
  }[];
}

/**
 * The same rule the desktop picker uses; a Windows path is testable anywhere.
 * D49iy: `~/…` is the home folder, the form `@` completion inserts.
 */
export function isAbsoluteMention(raw: string): boolean {
  return (
    raw.startsWith('/') ||
    raw.startsWith('~/') ||
    /^[A-Za-z]:[\\/]/.test(raw) ||
    raw.startsWith('\\\\')
  );
}

/** The path on disk a mention names: `~/…` is the home folder. */
export function mentionPath(raw: string): string {
  return raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw;
}

/** The base name on either separator, because the path may be a Windows one. */
function baseName(raw: string): string {
  const cut = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
  return cut >= 0 ? raw.slice(cut + 1) : raw;
}

/**
 * A PDF is recognised by its header, never by its name: a `.pdf` that is not
 * one stays a text attachment, and a PDF named anything else is still a PDF.
 */
function isPdf(bytes: Buffer): boolean {
  return bytes.subarray(0, 5).toString('latin1') === '%PDF-';
}

/**
 * The aggregate check. `total` is what the message already holds; `size` is the
 * file about to be accepted. The sentence names the sum as it would be, so the
 * person can see which number is over the line.
 */
function overTotalSentence(total: number, size: number): string | undefined {
  const sum = total + size;
  if (sum <= MAX_MESSAGE_ATTACH_BYTES) return undefined;
  return (
    `These files add up to ${humanBytes(sum)}. One message can hold ` +
    `${humanBytes(MAX_MESSAGE_ATTACH_BYTES)} — remove a file, or send it in a second message.`
  );
}

/**
 * The line a refusal reads as: the file, the limit and the way forward, in the
 * same voice as the per-file and per-message size sentences. One home, because
 * the count and the total must not sound like different rules.
 */
export function tooManyFilesSentence(files: number): string {
  return (
    `That is ${files} files. One message can hold ${MAX_MESSAGE_ATTACH_FILES} — ` +
    'remove a file, or send it in a second message.'
  );
}

/**
 * What the host says when a file was accepted: its name and the size the
 * message carries. An image is scaled before it is sent, so its number is the
 * normalised byte count, not the source file's.
 */
export function attachedNotice(attachment: StoredAttachment): string {
  const size =
    attachment.kind === 'text'
      ? (attachment.size ?? Buffer.byteLength(attachment.body, 'utf8'))
      : attachment.kind === 'image'
        ? attachment.bytes
        : attachment.size;
  return `Attached ${attachment.name} — ${humanBytes(size)}.`;
}

/** The share of the message total at which one quiet line is worth saying. */
export const MESSAGE_TOTAL_NOTICE_AT = 0.8;

/**
 * One quiet line when a message is close to its total — the number alone, in
 * the style the founder chose for the panel. The rules themselves stay on
 * refusals; this is a nudge, not a spec sheet.
 */
export function messageTotalNotice(used: number): string {
  const amount = humanBytes(used).replace(/ MB$/, '');
  return `This message: ${amount} of ${humanBytes(MAX_MESSAGE_ATTACH_BYTES)}.`;
}

/**
 * Everything the typed `@` mentions attach, and the task text the model reads.
 * The order is the order the user typed them; a repeat is attached once.
 */
export async function taskAttachments(
  task: string,
  root: string,
  store: AttachmentStoreRef,
): Promise<TaskAttachments> {
  const images: TaskAttachments['images'] = [];
  const documents: TaskAttachments['documents'] = [];
  const stored: StoredAttachment[] = [];
  const rejected: TaskAttachments['rejected'] = [];
  const seen = new Set<string>();
  let out = task;
  // Every mention that WOULD attach counts, including one the cap refuses: the
  // sentence reports what the message holds as the person typed it.
  let attempted = 0;
  // Raw bytes accepted so far, all kinds together (2026-11-30).
  let total = 0;
  // Characters of text included so far; one message includes at most one
  // budget across its text files (2026-12-01).
  let textIncluded = 0;

  for (const match of task.matchAll(/@([^\s@]+)/g)) {
    const raw = match[1] ?? '';
    if (raw.length === 0 || seen.has(raw)) continue;
    seen.add(raw);
    const absolute = isAbsoluteMention(raw);
    const image = looksLikeImage(raw);

    if (image || absolute) {
      attempted += 1;
      if (attempted > MAX_MESSAGE_ATTACH_FILES) {
        rejected.push({
          path: raw,
          kind: image ? 'image' : 'file',
          reason: `over the ${MAX_MESSAGE_ATTACH_FILES}-file limit`,
          sentence: tooManyFilesSentence(attempted),
        });
        continue;
      }
    }

    if (image) {
      const loaded = absolute
        ? await loadImageFile(mentionPath(raw), MAX_IMAGE_BYTES)
        : await loadImageAttachment(raw, root, MAX_IMAGE_BYTES);
      if (!loaded.ok) {
        rejected.push({ path: raw, kind: 'image', reason: loaded.reason });
        continue;
      }
      // Every image is normalised before it is sent (2026-12-01): the long edge
      // is capped, EXIF is applied and metadata is stripped. The bytes that
      // travel are the bytes that are stored and counted.
      const source = Buffer.from(loaded.image.data, 'base64');
      const normal = await normaliseImage(source);
      if (!normal.ok) {
        rejected.push({ path: raw, kind: 'image', reason: normal.reason });
        continue;
      }
      const sent = normal.image.bytes.length;
      const over = overTotalSentence(total, sent);
      if (over !== undefined) {
        rejected.push({ path: raw, kind: 'image', reason: 'over the message total', sentence: over });
        continue;
      }
      let storedName: string;
      try {
        storedName = (
          await storeNormalisedImage({
            home: store.home,
            projectKey: store.projectKey,
            image: normal.image,
          })
        ).name;
      } catch {
        rejected.push({
          path: raw,
          kind: 'image',
          reason: 'could not keep a copy of this image',
        });
        continue;
      }
      images.push({
        mime: normal.image.mime,
        data: normal.image.bytes.toString('base64'),
        width: normal.image.width,
        height: normal.image.height,
      });
      stored.push({
        kind: 'image',
        storedName,
        sourcePath: raw,
        sourceSha256: createHash('sha256').update(source).digest('hex'),
        name: loaded.image.name,
        mime: normal.image.mime,
        width: normal.image.width,
        height: normal.image.height,
        bytes: sent,
      });
      total += sent;
      continue;
    }

    // A relative path that is not an image keeps its old meaning: it is the
    // user's text, not an instruction to read the file.
    if (!absolute) continue;
    if (isSecretPath(mentionPath(raw))) {
      rejected.push({ path: raw, kind: 'file', reason: 'on the secret deny-list' });
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(mentionPath(raw));
    } catch (error) {
      rejected.push({ path: raw, kind: 'file', reason: readErrorReason(error) });
      continue;
    }

    // An Office or OpenDocument file is a ZIP or OLE container, not text; the
    // bytes decide the container and the extension names the type. It gets a
    // sentence, not a UTF-8 decode (2026-12-02).
    const officeReason = officeRefusalReason(bytes, raw);
    if (officeReason !== null) {
      rejected.push({ path: raw, kind: 'file', reason: officeReason });
      continue;
    }

    // A PDF rides natively, like an image, and is told from text by its bytes.
    if (isPdf(bytes)) {
      const name = baseName(raw);
      if (bytes.length > MAX_PDF_BYTES) {
        rejected.push({
          path: raw,
          kind: 'file',
          reason: `over the PDF limit`,
          sentence:
            `${name} is ${humanBytes(bytes.length)}. ` +
            `One PDF can be at most ${humanBytes(MAX_PDF_BYTES)}.`,
        });
        continue;
      }
      const over = overTotalSentence(total, bytes.length);
      if (over !== undefined) {
        rejected.push({ path: raw, kind: 'file', reason: 'over the message total', sentence: over });
        continue;
      }
      const data = bytes.toString('base64');
      documents.push({ mime: 'application/pdf', data, name });
      stored.push({ kind: 'pdf', path: raw, name, size: bytes.length, digest: digestOf(data) });
      total += bytes.length;
      continue;
    }

    const text = bytes.toString('utf8');
    const fileBytes = Buffer.byteLength(text, 'utf8');
    if (text.length > MAX_TEXT_ATTACH_BYTES) {
      rejected.push({
        path: raw,
        kind: 'file',
        reason: `${text.length} characters is over the text cap`,
        sentence:
          `${baseName(raw)} is ${humanBytes(fileBytes)}. ` +
          `One text file can be at most ${humanBytes(MAX_TEXT_ATTACH_BYTES)}.`,
      });
      continue;
    }
    // The message includes text up to one budget. What does not fit is a note
    // that names the path, so the model can read the rest itself.
    const remaining = Math.max(0, MAX_TEXT_INCLUDE_CHARS - textIncluded);
    const included = text.length > remaining ? text.slice(0, remaining) : text;
    const cut = included.length < text.length;
    const sent = Buffer.byteLength(included, 'utf8');
    const over = overTotalSentence(total, sent);
    if (over !== undefined) {
      rejected.push({ path: raw, kind: 'file', reason: 'over the message total', sentence: over });
      continue;
    }
    out += `\n\n[attachment: ${baseName(raw)}]\n\`\`\`\n${included}\n\`\`\``;
    if (cut) {
      out += `\n\n${textCutNote(raw)}`;
    }
    // The exact characters that were sent: a later run replays them word for
    // word instead of re-reading a file that may have moved on.
    stored.push({
      kind: 'text',
      path: raw,
      name: baseName(raw),
      size: fileBytes,
      body: included,
    });
    textIncluded += included.length;
    total += sent;
  }

  return { task: out, images, documents, stored, total, rejected };
}

/** sha256 of the raw bytes, lowercase hex: the check before a replay. */
function digestOf(base64: string): string {
  return createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
}

/** How many images a later turn carries — newest five, the founder's number. */
export const REPLAY_IMAGE_LIMIT = 5;

/** How many PDFs a later turn carries: the newest one only (2026-11-30). */
export const REPLAY_PDF_LIMIT = 1;

type ImageNoteWhy = 'not included' | 'no longer available' | 'changed since it was sent' | 'could not be read';

function imageNote(name: string, why: ImageNoteWhy): string {
  return `\n\n[image: ${name} — ${why}]`;
}

function pdfNote(name: string, why: ImageNoteWhy): string {
  return `\n\n[PDF: ${name} — ${why}]`;
}

/**
 * The rows a later request is planned from, with what earlier turns carried put
 * back (2026-11-30).
 *
 * A turn's stored text bodies are replayed word for word, because a file the
 * user attached is content they sent, not a live pointer. Images are read again
 * — the newest `REPLAY_IMAGE_LIMIT` only, and the newest `REPLAY_PDF_LIMIT`
 * PDFs — under the same cap rule the picker uses. A file that is gone, or whose
 * digest no longer matches, becomes a short note: never a silent gap, and never
 * stale bytes passed off as the file the user sent. Older attachments keep a
 * placeholder so the model still knows they existed.
 */
export async function replayAttachments(
  rows: readonly ChatRow[],
  root: string,
  store: AttachmentStoreRef,
): Promise<ChatRow[]> {
  type ImageRef = Extract<StoredAttachment, { kind: 'image' }>;
  type PdfRef = Extract<StoredAttachment, { kind: 'pdf' }>;
  const images: { row: number; attachment: ImageRef }[] = [];
  const pdfs: { row: number; attachment: PdfRef }[] = [];
  rows.forEach((row, index) => {
    if (row.k !== 'msg') return;
    for (const attachment of row.attachments ?? []) {
      if (attachment.kind === 'image') images.push({ row: index, attachment });
      else if (attachment.kind === 'pdf') pdfs.push({ row: index, attachment });
    }
  });
  const newestImages = new Set(images.slice(-REPLAY_IMAGE_LIMIT).map((entry) => entry.attachment));
  const newestPdfs = new Set(pdfs.slice(-REPLAY_PDF_LIMIT).map((entry) => entry.attachment));
  const carriedImages = new Map<
    number,
    { mime: ImageMime; data: string; width?: number; height?: number }[]
  >();
  const carriedPdfs = new Map<number, DocumentAttachment[]>();
  const notes = new Map<number, string[]>();
  const note = (row: number, text: string): void => {
    notes.set(row, [...(notes.get(row) ?? []), text]);
  };

  for (const { row, attachment } of images) {
    if (!newestImages.has(attachment)) {
      note(row, imageNote(attachment.name, 'not included'));
      continue;
    }
    // The sent copy first (2026-12-01): the store holds the normalised bytes,
    // so a source that moved, changed or was deleted cannot alter the replay.
    if (attachment.storedName !== undefined) {
      let bytes: Buffer;
      try {
        bytes = await readStoredImage({
          home: store.home,
          projectKey: store.projectKey,
          name: attachment.storedName,
        });
      } catch {
        note(row, imageNote(attachment.name, 'no longer available'));
        continue;
      }
      carriedImages.set(row, [
        ...(carriedImages.get(row) ?? []),
        {
          mime: attachment.mime,
          data: bytes.toString('base64'),
          ...(attachment.width === undefined ? {} : { width: attachment.width }),
          ...(attachment.height === undefined ? {} : { height: attachment.height }),
        },
      ]);
      continue;
    }
    // A row saved before the store: re-read the source and check its digest,
    // exactly as before. It cannot promise the normalised bytes of 2026-12-01.
    const loaded = isAbsoluteMention(attachment.sourcePath)
      ? await loadImageFile(mentionPath(attachment.sourcePath), MAX_IMAGE_BYTES)
      : await loadImageAttachment(attachment.sourcePath, root, MAX_IMAGE_BYTES);
    if (!loaded.ok) {
      note(
        row,
        imageNote(
          attachment.name,
          loaded.reason.startsWith('file not found')
            ? 'no longer available'
            : 'could not be read',
        ),
      );
      continue;
    }
    if (digestOf(loaded.image.data) !== attachment.sourceSha256) {
      note(row, imageNote(attachment.name, 'changed since it was sent'));
      continue;
    }
    carriedImages.set(row, [
      ...(carriedImages.get(row) ?? []),
      { mime: loaded.image.mime, data: loaded.image.data },
    ]);
  }

  for (const { row, attachment } of pdfs) {
    if (!newestPdfs.has(attachment)) {
      note(row, pdfNote(attachment.name, 'not included'));
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(mentionPath(attachment.path));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      note(row, pdfNote(attachment.name, code === 'ENOENT' ? 'no longer available' : 'could not be read'));
      continue;
    }
    const data = bytes.toString('base64');
    if (digestOf(data) !== attachment.digest) {
      note(row, pdfNote(attachment.name, 'changed since it was sent'));
      continue;
    }
    carriedPdfs.set(row, [
      ...(carriedPdfs.get(row) ?? []),
      { mime: 'application/pdf', data, name: attachment.name },
    ]);
  }

  return rows.map((row, index) => {
    if (row.k !== 'msg') return row;
    const extra: string[] = [];
    for (const attachment of row.attachments ?? []) {
      if (attachment.kind === 'text') {
        extra.push(`\n\n[attachment: ${attachment.name}]\n\`\`\`\n${attachment.body}\n\`\`\``);
        // A file that was cut when it was sent is cut again on every later
        // turn, with the same note, so the model is never shown a partial file
        // as if it were whole.
        if (
          attachment.size !== undefined &&
          attachment.size > Buffer.byteLength(attachment.body, 'utf8')
        ) {
          extra.push(`\n\n${textCutNote(attachment.path ?? attachment.name)}`);
        }
      }
    }
    extra.push(...(notes.get(index) ?? []));
    const rowImages = carriedImages.get(index);
    const rowPdfs = carriedPdfs.get(index);
    if (extra.length === 0 && rowImages === undefined && rowPdfs === undefined) return row;
    return {
      ...row,
      ...(extra.length === 0 ? {} : { text: `${row.text ?? ''}${extra.join('')}` }),
      ...(rowImages === undefined ? {} : { images: rowImages }),
      ...(rowPdfs === undefined ? {} : { documents: rowPdfs }),
    };
  });
}
