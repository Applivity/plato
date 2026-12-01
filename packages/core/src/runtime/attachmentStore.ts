/**
 * The attachment store (2026-12-01, image round).
 *
 * Normalised image bytes are kept under
 * `<plato home>/attachments/<project-key>/<sha256>.<ext>` so a transcript can
 * replay the exact bytes that were sent, after the source file has moved,
 * changed or been deleted. The row keeps the SOURCE path and its digest for
 * display; replay reads this copy and never the source.
 *
 * The store contains bytes only. Nothing here executes, imports or follows
 * anything in it: reads require a canonical `<64 hex>.<ext>` name and a
 * regular file, and the sweep lstat's rather than stat's.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ATTACHMENT_STORE_MAX_AGE_MS } from './attachments.js';
import type { NormalisedImage } from './imageNormalise.js';
import type { ImageMime } from '../providers/types.js';

/** `<home>/attachments/<project-key>` — the one place the layout is spelled. */
export function attachmentStoreDir(home: string, projectKey: string): string {
  return join(home, 'attachments', projectKey);
}

/** What a row keeps about a stored image; never the bytes. */
export interface StoredImage {
  /** Absolute path of the stored copy. */
  path: string;
  /** `<sha256>.<ext>` — the name `readStoredImage` takes. */
  name: string;
  /** SHA-256 of the STORED (normalised) bytes. */
  sha256: string;
  mime: ImageMime;
  width: number;
  height: number;
  bytes: number;
}

const EXTENSIONS: Record<ImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const STORED_NAME = /^[0-9a-f]{64}\.(?:jpg|png|webp|gif)$/;

/**
 * Write one normalised image into the store and return its row metadata.
 *
 * The name is the digest of the stored bytes, so the same image is stored
 * once however many messages carry it; an existing file is left as it is.
 * Files are 0600 and the project folder 0700 — attachments are personal.
 */
export async function storeNormalisedImage(args: {
  home: string;
  projectKey: string;
  image: NormalisedImage;
}): Promise<StoredImage> {
  const sha256 = createHash('sha256').update(args.image.bytes).digest('hex');
  const name = `${sha256}.${EXTENSIONS[args.image.mime]}`;
  const dir = attachmentStoreDir(args.home, args.projectKey);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, name);
  try {
    await writeFile(path, args.image.bytes, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  return {
    path,
    name,
    sha256,
    mime: args.image.mime,
    width: args.image.width,
    height: args.image.height,
    bytes: args.image.bytes.length,
  };
}

/**
 * Read one stored image by its row name. Refuses anything that is not a
 * canonical name for a regular file, so a tampered row cannot read elsewhere
 * or follow a link.
 */
export async function readStoredImage(args: {
  home: string;
  projectKey: string;
  name: string;
}): Promise<Buffer> {
  if (!STORED_NAME.test(args.name)) {
    throw new Error('not a stored attachment name');
  }
  const path = join(attachmentStoreDir(args.home, args.projectKey), args.name);
  const info = await lstat(path);
  if (!info.isFile()) throw new Error('not a stored attachment');
  return readFile(path);
}

/**
 * Remove stored attachments older than `maxAgeMs` (90 days by default).
 *
 * One sweep covers every normalised image, not only pasted bytes: the store is
 * what a replay reads, so it is what has to stay bounded. Returns the names
 * removed. A missing folder is silent — nothing has been stored yet.
 */
export async function sweepAttachmentStore(
  dir: string,
  maxAgeMs: number = ATTACHMENT_STORE_MAX_AGE_MS,
  now: number = Date.now(),
): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const gone: string[] = [];
  for (const name of names) {
    const abs = join(dir, name);
    try {
      const info = await lstat(abs);
      if (!info.isFile() || now - info.mtimeMs <= maxAgeMs) continue;
      await unlink(abs);
      gone.push(name);
    } catch {
      // Gone already, or not ours to remove: either way, leave it.
    }
  }
  return gone;
}

/**
 * Sweep EVERY project's store under `<home>/attachments/` (2026-12-01).
 *
 * A terminal session may never open the folder the editor last used, so a
 * per-project sweep on one surface leaves the others' stores growing without
 * limit. Hosts call this instead: the CLI at startup, the editors at
 * activation. Missing root and missing project folders are silent.
 *
 * Returns `"<project-key>/<file>"` for each removal, so two projects that hold
 * the same digest filename are still distinguishable in a log.
 */
export async function sweepAttachmentRoot(
  home: string,
  maxAgeMs: number = ATTACHMENT_STORE_MAX_AGE_MS,
  now: number = Date.now(),
): Promise<string[]> {
  const root = join(home, 'attachments');
  let keys: string[];
  try {
    const entries = await readdir(root, { withFileTypes: true });
    keys = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  const gone: string[] = [];
  for (const key of keys) {
    const names = await sweepAttachmentStore(join(root, key), maxAgeMs, now);
    for (const name of names) gone.push(join(key, name));
  }
  return gone;
}
