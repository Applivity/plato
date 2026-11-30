import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  isSecretPath,
  loadImageAttachment,
  loadImageFile,
  looksLikeImage,
  readErrorReason,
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
 *   - the bytes decide whether an image is an image (3 MB raw cap);
 *   - a text file is capped at 200 KB, measured in characters;
 *   - the secret deny-list is checked on the path before anything is read;
 *   - a refusal names its cause.
 *
 * A relative mention keeps the old, narrower meaning: an image inside the
 * project is attached, and anything else stays the text the user typed.
 */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_TEXT_ATTACH_BYTES = 200 * 1024;

export interface TaskAttachments {
  /** The task the model reads: the typed text plus any outside text files. */
  task: string;
  images: { mime: ImageMime; data: string }[];
  /** What the saved conversation keeps of these attachments — never bytes. */
  stored: StoredAttachment[];
  rejected: { path: string; kind: 'image' | 'file'; reason: string }[];
}

/** The same rule the desktop picker uses; a Windows path is testable anywhere. */
export function isAbsoluteMention(raw: string): boolean {
  return raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('\\\\');
}

/** The base name on either separator, because the path may be a Windows one. */
function baseName(raw: string): string {
  const cut = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
  return cut >= 0 ? raw.slice(cut + 1) : raw;
}

async function readOutsideText(
  abs: string,
): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
  let text: string;
  try {
    text = await readFile(abs, 'utf8');
  } catch (error) {
    return { ok: false, reason: readErrorReason(error) };
  }
  if (text.length > MAX_TEXT_ATTACH_BYTES) {
    return {
      ok: false,
      reason: `${text.length} characters is over the 200 KB text cap`,
    };
  }
  return { ok: true, body: text };
}

/**
 * Everything the typed `@` mentions attach, and the task text the model reads.
 * The order is the order the user typed them; a repeat is attached once.
 */
export async function taskAttachments(
  task: string,
  root: string,
): Promise<TaskAttachments> {
  const images: TaskAttachments['images'] = [];
  const stored: StoredAttachment[] = [];
  const rejected: TaskAttachments['rejected'] = [];
  const seen = new Set<string>();
  let out = task;

  for (const match of task.matchAll(/@([^\s@]+)/g)) {
    const raw = match[1] ?? '';
    if (raw.length === 0 || seen.has(raw)) continue;
    seen.add(raw);
    const absolute = isAbsoluteMention(raw);

    if (looksLikeImage(raw)) {
      const loaded = absolute
        ? await loadImageFile(raw, MAX_IMAGE_BYTES)
        : await loadImageAttachment(raw, root, MAX_IMAGE_BYTES);
      if (loaded.ok) {
        images.push({ mime: loaded.image.mime, data: loaded.image.data });
        stored.push({
          kind: 'image',
          path: raw,
          name: loaded.image.name,
          size: loaded.image.bytes,
          mime: loaded.image.mime,
          digest: digestOf(loaded.image.data),
        });
      } else {
        rejected.push({ path: raw, kind: 'image', reason: loaded.reason });
      }
      continue;
    }

    // A relative path that is not an image keeps its old meaning: it is the
    // user's text, not an instruction to read the file.
    if (!absolute) continue;
    if (isSecretPath(raw)) {
      rejected.push({ path: raw, kind: 'file', reason: 'on the secret deny-list' });
      continue;
    }
    const read = await readOutsideText(raw);
    if (!read.ok) {
      rejected.push({ path: raw, kind: 'file', reason: read.reason });
      continue;
    }
    out += `\n\n[attachment: ${baseName(raw)}]\n\`\`\`\n${read.body}\n\`\`\``;
    // The exact body that was sent: a later run replays it word for word
    // instead of re-reading a file that may have moved on.
    stored.push({ kind: 'text', name: baseName(raw), body: read.body });
  }

  return { task: out, images, stored, rejected };
}

/** sha256 of the raw bytes, lowercase hex: the check before a replay. */
function digestOf(base64: string): string {
  return createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
}

/** How many images a later turn carries — newest three, the same rule as the panel. */
export const REPLAY_IMAGE_LIMIT = 3;

type ImageNoteWhy = 'not included' | 'no longer available' | 'changed since it was sent' | 'could not be read';

function imageNote(name: string, why: ImageNoteWhy): string {
  return `\n\n[image: ${name} — ${why}]`;
}

/**
 * The rows a later request is planned from, with what earlier turns carried put
 * back (2026-11-30).
 *
 * A turn's stored text bodies are replayed word for word, because a file the
 * user attached is content they sent, not a live pointer. Images are read again
 * — the newest `REPLAY_IMAGE_LIMIT` only — under the same cap rule the picker
 * uses. A file that is gone, or whose digest no longer matches, becomes a short
 * note: never a silent gap, and never stale bytes passed off as the image the
 * user sent. Older images keep a placeholder so the model still knows they
 * existed.
 */
export async function replayAttachments(
  rows: readonly ChatRow[],
  root: string,
): Promise<ChatRow[]> {
  const references: { row: number; image: Extract<StoredAttachment, { kind: 'image' }> }[] = [];
  rows.forEach((row, index) => {
    if (row.k !== 'msg') return;
    for (const attachment of row.attachments ?? []) {
      if (attachment.kind === 'image') references.push({ row: index, image: attachment });
    }
  });
  const newest = new Set(references.slice(-REPLAY_IMAGE_LIMIT).map((entry) => entry.image));
  const carried = new Map<number, { mime: ImageMime; data: string }[]>();
  const notes = new Map<number, string[]>();
  const note = (row: number, text: string): void => {
    notes.set(row, [...(notes.get(row) ?? []), text]);
  };

  for (const { row, image } of references) {
    if (!newest.has(image)) {
      note(row, imageNote(image.name, 'not included'));
      continue;
    }
    const loaded = isAbsoluteMention(image.path)
      ? await loadImageFile(image.path, MAX_IMAGE_BYTES)
      : await loadImageAttachment(image.path, root, MAX_IMAGE_BYTES);
    if (!loaded.ok) {
      note(
        row,
        imageNote(
          image.name,
          loaded.reason.startsWith('file not found')
            ? 'no longer available'
            : 'could not be read',
        ),
      );
      continue;
    }
    if (digestOf(loaded.image.data) !== image.digest) {
      note(row, imageNote(image.name, 'changed since it was sent'));
      continue;
    }
    carried.set(row, [...(carried.get(row) ?? []), { mime: loaded.image.mime, data: loaded.image.data }]);
  }

  return rows.map((row, index) => {
    if (row.k !== 'msg') return row;
    const extra: string[] = [];
    for (const attachment of row.attachments ?? []) {
      if (attachment.kind === 'text') {
        extra.push(`\n\n[attachment: ${attachment.name}]\n\`\`\`\n${attachment.body}\n\`\`\``);
      }
    }
    extra.push(...(notes.get(index) ?? []));
    const images = carried.get(index);
    if (extra.length === 0 && images === undefined) return row;
    return {
      ...row,
      ...(extra.length === 0 ? {} : { text: `${row.text ?? ''}${extra.join('')}` }),
      ...(images === undefined ? {} : { images }),
    };
  });
}
