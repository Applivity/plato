/**
 * Binary attachments (D49n).
 *
 * A text attachment goes through `loadProjectFile`; an image cannot, because it
 * must stay bytes — decoding it as UTF-8 would corrupt it silently, and the
 * corrupted string is what would reach the model.
 *
 * **The MIME comes from the bytes, never from the extension.** A file called
 * `screenshot.png` that is not a PNG is refused, because the provider rejects a
 * `media_type` that disagrees with the content, and a lying extension is the
 * easiest possible way to send one.
 */
import { open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveInRoot } from '../security/paths.js';
import { isSecretPath } from '../security/secrets.js';
import type { ImageMime } from '../providers/types.js';

export type { ImageMime };

interface Signature {
  mime: ImageMime;
  /** `label` is only for the refusal message. */
  label: string;
  test: (b: Buffer) => boolean;
}

const SIGNATURES: Signature[] = [
  {
    mime: 'image/png',
    label: 'PNG',
    // 89 50 4E 47 0D 0A 1A 0A
    test: (b) =>
      b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  {
    mime: 'image/jpeg',
    label: 'JPEG',
    test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'image/gif',
    label: 'GIF',
    test: (b) => {
      if (b.length < 6) return false;
      const head = b.subarray(0, 6).toString('latin1');
      return head === 'GIF87a' || head === 'GIF89a';
    },
  },
  {
    mime: 'image/webp',
    label: 'WebP',
    // RIFF....WEBP — the four bytes between are the chunk size.
    test: (b) =>
      b.length >= 12 &&
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

/** The sniffed type, or null when the bytes are not an image we can send. */
export function sniffImageMime(buf: Buffer): ImageMime | null {
  for (const s of SIGNATURES) {
    if (s.test(buf)) return s.mime;
  }
  return null;
}

/**
 * Extensions we will even attempt to load as an image.
 *
 * `heic`/`heif` are here so a terminal mention or a picker ROUTES the file to
 * the image path, where it is refused with a sentence that names the format.
 * Without them the bytes would go down the text path and the person would read
 * mojibake instead of "save it as JPEG".
 */
export const IMAGE_EXTENSIONS: readonly string[] = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'heic',
  'heif',
];

/** The HEIC/HEIF brands an iPhone or a camera writes in the ftyp box. */
const HEIC_BRANDS = new Set([
  'heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1',
]);

/**
 * Whether these bytes are a HEIC/HEIF image (2026-12-01).
 *
 * One home: the attach loader uses it to refuse with a useful sentence BEFORE
 * the generic sniff, and the normaliser uses it for the same reason. The bytes
 * decide — a JPEG named `.heic` is a JPEG.
 */
export function looksLikeHeic(bytes: Buffer): boolean {
  if (bytes.length < 12) return false;
  if (bytes.subarray(4, 8).toString('latin1') !== 'ftyp') return false;
  return HEIC_BRANDS.has(bytes.subarray(8, 12).toString('latin1'));
}

/** The one sentence a HEIC gets, wherever it is refused. */
export function heicNotReadableReason(): string {
  return 'this is a HEIC photo, which Plato cannot read; save it as JPEG and attach that';
}

/**
 * The NAME says "try as an image"; the bytes decide whether it is one.
 *
 * The two checks are deliberately separate. Without this one, a text file would
 * be sniffed, fail, and fall back to the text path — and a *corrupt* PNG would
 * then be attached as mojibake text instead of being refused. With it, anything
 * offered as an image must actually be one.
 */
export function looksLikeImage(rel: string): boolean {
  const dot = rel.lastIndexOf('.');
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.includes(rel.slice(dot + 1).toLowerCase());
}

/**
 * The SOURCE-byte cap for one image, shared by the attach picker and
 * `read_image` so the tool cannot admit what the picker refuses (or the
 * reverse).
 *
 * 2026-12-01 (image round): 20 MB, and deliberately not a user-facing wire
 * limit any more. Every image is normalised before it is sent (long edge
 * 2,000 px, metadata stripped), so the cap that governs a request is
 * `MAX_MESSAGE_ATTACH_BYTES`, measured on the NORMALISED bytes. The old 3 MB
 * number refused ordinary phone photos and protected nothing.
 */
export const DEFAULT_MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Refuse an image BEFORE decoding it when its header says it holds more
 * source pixels than this (2026-12-01).
 *
 * The hazard is memory, not the wire: the decoder and the resize step hold
 * several RGBA copies at once. Measured on an 8 GB M1 with the chosen codecs:
 * 12 MP peaks near 677 MB, 25 MP near 773 MB, 48 MP near 1.13 GB and 6.3 s.
 * 25,000,000 admits every ordinary camera photo up to 24 MP (6000 x 4000)
 * and refuses a 48 MP scan or composite before any pixels are allocated.
 */
export const MAX_IMAGE_PIXELS = 25_000_000;

/** The long edge every stored attachment is normalised to (2026-12-01). */
export const IMAGE_LONG_EDGE = 2000;

/**
 * Attachments older than this are swept from the store (2026-12-01). The old
 * pasted-image sweep kept a week; the store also holds attached files, which
 * a conversation may replay for much longer, so the age is 90 days.
 */
export const ATTACHMENT_STORE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The raw-byte cap for one PDF (2026-11-30). PDFs are sent natively, and the
 * providers' own document limits are the far end; 8 MB keeps a normal report
 * inside the request without inviting a scan of a whole book.
 */
export const MAX_PDF_BYTES = 8 * 1024 * 1024;

/**
 * The raw-byte cap for ONE message's attachments, all kinds together
 * (2026-11-30, founder's option A). Per-file caps do not bound a message: ten
 * files each just under their own limit still make one request no endpoint
 * will take. The host and the CLI read this constant, and nothing re-declares
 * the number.
 *
 * 2026-12-01 (image round): for images this total is measured on the
 * NORMALISED bytes, not the source files. A 12 MB photo that normalises to
 * 400 KB costs 400 KB of the message, because that is what the provider is
 * sent and what the user's limit is about.
 */
export const MAX_MESSAGE_ATTACH_BYTES = 10 * 1024 * 1024;

/**
 * The files one message may carry, all kinds together (2026-12-01, founder).
 *
 * A byte cap does not bound the COUNT: twenty tiny screenshots and twenty
 * reports are the same request to the wire and a different one to a person
 * reading the chips. The VS Code host and the CLI both enforce this number,
 * so it has one home here — neither re-declares it.
 */
export const MAX_MESSAGE_ATTACH_FILES = 20;

/**
 * The character cap for one text attachment (2026-12-01, founder). A text file
 * is inlined into the request, so its own cap is in CHARACTERS, not bytes: one
 * megabyte of UTF-8 is still a lot of prompt, but a spec or a log of this size
 * is a normal thing to attach.
 */
export const MAX_TEXT_ATTACH_BYTES = 1024 * 1024;

/**
 * The characters one MESSAGE may include across its text attachments
 * (2026-12-01). Per-file caps do not bound a message: four files each just
 * under their own cap would still put four megabytes of text in one request
 * and turn a normal send into a context-window failure. The hosts include at
 * most this many characters and replace the rest with a note naming the path;
 * core does not truncate, it only owns the number.
 */
export const MAX_TEXT_INCLUDE_CHARS = 400_000;

/** `400000` → `400,000`, without depending on the runtime's locale data. */
function withThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * The note a host puts where a text attachment was cut (2026-12-01).
 *
 * One sentence, produced here so the hosts and the CLI cannot drift: the user
 * must be able to tell what the model saw, and the model must be able to read
 * the rest itself — hence the path. `name` is the path as stored
 * (workspace-relative or absolute). Core does not truncate; it only owns the
 * words for the cut.
 */
export function textCutNote(name: string): string {
  return (
    '[attachment: ' + name + ' — first ' +
    withThousands(MAX_TEXT_INCLUDE_CHARS) +
    ' characters shown; the file is at ' + name + ']'
  );
}

/** What a supported image looks like once loaded. */
export interface ImageAttachment {
  /** Workspace-relative path, for display and the transcript's metadata. */
  name: string;
  mime: ImageMime;
  /** base64, no `data:` prefix. */
  data: string;
  /** Raw byte count — base64 inflates by ~33%, so this is what a cap must use. */
  bytes: number;
}

export type ImageLoad =
  | { ok: true; image: ImageAttachment }
  | { ok: false; reason: string };

/**
 * Reads one image, or says why it cannot be sent. `maxBytes` is on RAW bytes:
 * a text-sized char cap is meaningless here, and measuring the base64 instead
 * would refuse files that are comfortably inside the limit.
 */
export async function loadImageAttachment(
  rel: string,
  root: string,
  maxBytes: number,
): Promise<ImageLoad> {
  // Defense in depth: the host checks containment before reading anything, and
  // this is the same rule where the bytes are actually touched (D49k). This is
  // the MODEL-facing path; a file the user picked by hand is `loadImageFile`.
  if (resolveInRoot(root, rel) === null) {
    return { ok: false, reason: 'outside the workspace' };
  }
  const r = await loadImageFile(join(root, rel), maxBytes);
  return r.ok ? { ok: true, image: { ...r.image, name: rel } } : r;
}

/**
 * D49cd: an image the USER picked, named by its absolute path.
 *
 * The workspace rule belongs to tool calls the model makes; a person attaching
 * a screenshot from their Desktop is not a tool call, and telling them to move
 * the file into the project is not a useful answer. Containment is therefore
 * not applied here — but every other guard is: the secret deny-list is checked
 * on the absolute path, the raw-byte cap holds, and the bytes (not the name)
 * decide the type.
 */
export async function loadImageFile(abs: string, maxBytes: number): Promise<ImageLoad> {
  if (isSecretPath(abs)) {
    return { ok: false, reason: 'on the secret deny-list' };
  }
  let buf: Buffer;
  try {
    buf = await readFile(abs);
  } catch (e) {
    return { ok: false, reason: readErrorReason(e) };
  }
  if (buf.length > maxBytes) {
    return { ok: false, reason: tooBig(buf.length, maxBytes) };
  }
  // 2026-12-01: before the generic sniff, so a HEIC gets the sentence that
  // names the format and the fix rather than "not a PNG, JPEG, WebP or GIF".
  if (looksLikeHeic(buf)) {
    return { ok: false, reason: heicNotReadableReason() };
  }
  const mime = sniffImageMime(buf);
  if (mime === null) {
    return { ok: false, reason: notAnImageReason() };
  }
  const cut = Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\'));
  const name = cut >= 0 ? abs.slice(cut + 1) : abs;
  return {
    ok: true,
    image: { name, mime, data: buf.toString('base64'), bytes: buf.length },
  };
}

/**
 * D49dj (2026-11-12): what a refusal SAYS.
 *
 * A client was given a perfectly good 9.8 KB PNG and remembers being refused
 * for "invalid data". None of the real causes was named, so the one useful
 * thing a refusal can do — tell the user what to fix — was missing. Every
 * reason below names its cause, and a read failure carries the platform code
 * (EACCES, ENOENT, EISDIR...) because that is what a user can act on.
 */
export function readErrorReason(e: unknown): string {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === 'ENOENT') return 'file not found (ENOENT)';
  if (code === 'EACCES' || code === 'EPERM') {
    return `permission denied (${code})`;
  }
  if (code === 'EISDIR') return 'that is a folder, not a file (EISDIR)';
  return code === undefined ? 'could not be read' : `could not be read (${code})`;
}

/** A size a person can compare at a glance, in the unit that fits it. */
export function humanBytes(n: number): string {
  if (n >= 1024 * 1024) {
    return (n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') + ' MB';
  }
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + (n === 1 ? ' byte' : ' bytes');
}

function tooBig(bytes: number, maxBytes: number): string {
  return `${humanBytes(bytes)} is over the ${humanBytes(maxBytes)} limit`;
}

/**
 * The refusal for bytes that are not one of the four supported formats. One
 * home: the picker path, the probe and the normaliser all say the same words.
 */
export function notAnImageReason(): string {
  return 'not a PNG, JPEG, WebP or GIF — the bytes are not an image, whatever the name says';
}

/** What a thumbnail needs to know: is it an image, how big, and which type. */
export type ImageProbe =
  | { ok: true; mime: ImageMime; bytes: number }
  | { ok: false; reason: string };

/**
 * D49dj: check an image WITHOUT reading it whole.
 *
 * A thumbnail is shown by the webview from a resource URI, so the bytes never
 * need to cross the message channel. Reading a screenshot whole just to sniff
 * its first bytes would do that work on every render; this reads the header
 * only. The size comes from `stat`, so the cap is still the same source cap
 * the picker uses.
 */
export async function probeImageFile(
  abs: string,
  maxBytes: number,
): Promise<ImageProbe> {
  if (isSecretPath(abs)) {
    return { ok: false, reason: 'on the secret deny-list' };
  }
  let size: number;
  try {
    const st = await stat(abs);
    if (!st.isFile()) return { ok: false, reason: 'that is a folder, not a file' };
    size = st.size;
  } catch (e) {
    return { ok: false, reason: readErrorReason(e) };
  }
  if (size > maxBytes) return { ok: false, reason: tooBig(size, maxBytes) };
  let head: Buffer;
  try {
    const fh = await open(abs, 'r');
    try {
      head = Buffer.alloc(Math.min(16, Math.max(size, 1)));
      await fh.read(head, 0, head.length, 0);
    } finally {
      await fh.close();
    }
  } catch (e) {
    return { ok: false, reason: readErrorReason(e) };
  }
  const mime = sniffImageMime(head);
  if (mime === null) return { ok: false, reason: notAnImageReason() };
  return { ok: true, mime, bytes: size };
}

/*
 * The pasted-image sweep moved to `attachmentStore.ts` in the image round
 * (2026-12-01): the store holds every normalised attachment, not only pasted
 * bytes, and one sweep over it replaces the old pasted-only one.
 */
