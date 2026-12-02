/**
 * Image normalisation (2026-12-01, the image round).
 *
 * An image is TRANSFORMED only when it needs one: a long edge over 2,000 px
 * (resized, never enlarged), or a PNG/JPEG/WebP whose EXIF orientation is 2-8
 * (rotated). A transform decodes, applies orientation, resizes, and re-encodes
 * — JPEG q82, WebP q80, PNG (RGB when every pixel is opaque and materially
 * smaller). Orientation is applied before the resize, so the long edge is
 * measured on the upright image.
 *
 * Everything else is stripped at the CONTAINER level and its compressed data
 * copied untouched: a PNG loses only eXIf/tEXt/zTXt/iTXt/tIME, a JPEG loses
 * APP1/APP2/APP13/COM before the scan, and a clean WebP passes through. A clean
 * file comes back BYTE-IDENTICAL. Every pass-through is still decoded once to
 * validate the stream, so a corrupt image is refused with a sentence instead of
 * failing the provider turn. A GIF is never resized or re-encoded; only its
 * Comment and XMP blocks are dropped, and the frames stay byte-for-byte.
 *
 * Three guards run BEFORE any pixels are allocated:
 *
 * - the source byte cap (`DEFAULT_MAX_IMAGE_BYTES`);
 * - the pixel cap (`MAX_IMAGE_PIXELS`), read from the file header — a 48 MP
 *   decode is ~1.1 GB and 6.3 s, which must never happen in an editor;
 * - the type, from the bytes, never the extension.
 *
 * The decoders themselves live behind `imageCodecs.ts`; this file only calls
 * that adapter, so the codec dependency form can change underneath it.
 */
import {
  DEFAULT_MAX_IMAGE_BYTES,
  IMAGE_LONG_EDGE,
  MAX_IMAGE_PIXELS,
  heicNotReadableReason,
  humanBytes,
  looksLikeHeic,
  notAnImageReason,
  sniffImageMime,
} from './attachments.js';
import { decodeRgba, encodeRgba, orientRgba, resizeRgba, setImageWasmDir, type RgbaImage } from './imageCodecs.js';
import {
  jpegIsComplete,
  pngOrientation,
  stripGifMetadata,
  stripJpegMetadata,
  stripPngMetadata,
  webpHasMetadata,
  webpOrientation,
} from './imageContainer.js';
import type { ImageMime } from '../providers/types.js';

export { setImageWasmDir };

/** What a normalised image is: bytes, the type they really are, and their size. */
export interface NormalisedImage {
  /** The bytes to send. */
  bytes: Buffer;
  mime: ImageMime;
  /** After EXIF orientation and after any resize. */
  width: number;
  height: number;
}

export type NormaliseImageResult =
  | { ok: true; image: NormalisedImage }
  | { ok: false; reason: string };

/**
 * The pixel size a file's header declares, or null when it cannot be read.
 * This is deliberately a header parser, not a decoder: it is the guard that
 * keeps a decode bomb from being decoded.
 */
export function imagePixelSize(bytes: Buffer): { width: number; height: number } | null {
  const mime = sniffImageMime(bytes);
  if (mime === 'image/png') return pngSize(bytes);
  if (mime === 'image/jpeg') return jpegSize(bytes);
  if (mime === 'image/webp') return webpSize(bytes);
  if (mime === 'image/gif') return gifSize(bytes);
  return null;
}

function pngSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 24) return null;
  if (b.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpegSize(b: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    let marker = b[i + 1]!;
    while (marker === 0xff) {
      i += 1;
      if (i + 2 > b.length) return null;
      marker = b[i + 1]!;
    }
    if (marker === 0xda || marker === 0xd9) return null; // scan data: no SOF read yet
    if (marker >= 0xd0 && marker <= 0xd7) {
      i += 2; // RSTn carries no length
      continue;
    }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (i + 9 > b.length) return null;
      const height = b.readUInt16BE(i + 5);
      const width = b.readUInt16BE(i + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + len;
  }
  return null;
}

function webpSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  const chunk = b.subarray(12, 16).toString('latin1');
  if (chunk === 'VP8X') {
    return {
      width: 1 + b.readUIntLE(24, 3),
      height: 1 + b.readUIntLE(27, 3),
    };
  }
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return {
      width: b.readUInt16LE(26) & 0x3fff,
      height: b.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

function gifSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 10) return null;
  const width = b.readUInt16LE(6);
  const height = b.readUInt16LE(8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function megapixels(n: number): string {
  return (n / 1_000_000).toFixed(1);
}

function tooManyPixels(width: number, height: number): string {
  return (
    `this image is ${width} x ${height} (${megapixels(width * height)} megapixels); ` +
    `Plato normalises up to ${megapixels(MAX_IMAGE_PIXELS)} megapixels — ` +
    'scale it to about 5,000 pixels on the long edge and try again'
  );
}

function labelOf(mime: ImageMime): string {
  return mime === 'image/jpeg'
    ? 'JPEG'
    : mime === 'image/png'
      ? 'PNG'
      : mime === 'image/gif'
        ? 'GIF'
        : 'WebP';
}

/** The one sentence a damaged image gets, wherever it is detected. */
function decodeFailure(mime: ImageMime): string {
  return `could not decode this ${labelOf(mime)}; the file may be damaged`;
}

/** The one sentence an incomplete JPEG gets (2026-12-02). */
const JPEG_INCOMPLETE_REASON =
  'this JPEG is incomplete; the file is cut off — download or copy it again';

/**
 * A no-transform result still has to be a real image (2026-12-01).
 *
 * The container rewrite can be structurally valid while the image stream is
 * corrupt (a flipped IDAT, a truncated scan). Sending that would fail the whole
 * provider turn with an opaque error, so the STRIPPED bytes are decoded once
 * here and the pixels are thrown away. Pass-through only happens at or under
 * 2,000 px, so this stays inside the same pixel guard by construction.
 */
async function keptAsIs(
  mime: ImageMime,
  bytes: Buffer,
  width: number,
  height: number,
): Promise<NormaliseImageResult> {
  try {
    await decodeRgba(mime, bytes);
  } catch {
    return { ok: false, reason: decodeFailure(mime) };
  }
  return { ok: true, image: { bytes, mime, width, height } };
}

/**
 * Normalise one image, or say why it cannot be sent.
 *
 * Never throws: a corrupt file, an OOM-sized header and a decode failure all
 * come back as `{ ok: false, reason }`, so a host can show the sentence and the
 * run continues.
 */
export async function normaliseImage(bytes: Buffer): Promise<NormaliseImageResult> {
  if (bytes.length > DEFAULT_MAX_IMAGE_BYTES) {
    return {
      ok: false,
      reason:
        `this image is ${humanBytes(bytes.length)}; the limit for one image is ` +
        `${humanBytes(DEFAULT_MAX_IMAGE_BYTES)}`,
    };
  }
  if (looksLikeHeic(bytes)) {
    return { ok: false, reason: heicNotReadableReason() };
  }
  const mime = sniffImageMime(bytes);
  if (mime === null) return { ok: false, reason: notAnImageReason() };
  const size = imagePixelSize(bytes);
  if (size === null) return { ok: false, reason: 'could not read the image header' };
  if (size.width * size.height > MAX_IMAGE_PIXELS) {
    return { ok: false, reason: tooManyPixels(size.width, size.height) };
  }
  // A JPEG cut off mid-stream still decodes far enough that libjpeg conceals
  // the damage, so the validation decode cannot catch it. Walk the marker
  // stream first, on the source bytes, for every JPEG (2026-12-02).
  if (mime === 'image/jpeg' && !jpegIsComplete(bytes)) {
    return { ok: false, reason: JPEG_INCOMPLETE_REASON };
  }
  // A GIF is never resized and never re-encoded; only its Comment and XMP
  // blocks are dropped. A stream that does not parse cleanly is passed through
  // untouched (2026-12-02).
  if (mime === 'image/gif') {
    const stripped = stripGifMetadata(bytes);
    return {
      ok: true,
      image: { bytes: stripped ?? bytes, mime, width: size.width, height: size.height },
    };
  }
  // A PNG or WebP whose EXIF orientation is 2-8 needs a real pixel transform.
  // The JPEG decoder applies orientation itself (see decodeRgba), so only these
  // two come here. Orientation 1, absent, or unreadable keeps today's path.
  if (mime === 'image/png' || mime === 'image/webp') {
    const orientation = mime === 'image/png' ? pngOrientation(bytes) : webpOrientation(bytes);
    if (orientation !== null && orientation >= 2 && orientation <= 8) {
      return transform(mime, bytes, orientation);
    }
  }
  // No transform needed: strip metadata at the CONTAINER level and keep the
  // compressed data exactly. Re-encoding here can grow the file and adds a
  // generation of loss for nothing (2026-12-01). Each helper returns null when
  // the container does not parse safely, and the decode path below is the
  // fallback — a corrupt attachment is worse than a larger one.
  const long = Math.max(size.width, size.height);
  if (long <= IMAGE_LONG_EDGE) {
    if (mime === 'image/png') {
      const stripped = stripPngMetadata(bytes);
      if (stripped !== null) {
        return keptAsIs(mime, stripped, size.width, size.height);
      }
    } else if (mime === 'image/jpeg') {
      const stripped = stripJpegMetadata(bytes);
      // Orientation 2-8 is a real transform: it belongs to the decoder.
      if (stripped !== null && stripped.orientation <= 1) {
        return keptAsIs(mime, stripped.bytes, size.width, size.height);
      }
    } else if (mime === 'image/webp') {
      if (webpHasMetadata(bytes) === false) {
        return keptAsIs(mime, bytes, size.width, size.height);
      }
    }
  }
  return transform(mime, bytes, 1);
}

/**
 * Decode -> orientation -> resize -> encode (2026-12-02).
 *
 * Orientation runs BEFORE the resize on purpose: the long edge must be
 * measured on the upright image. A 4000x3000 photo tagged orientation 6 is
 * displayed 3000x4000, so its long edge is 4000 and it shrinks to 2000 —
 * measuring the stored 3000 would let it through untouched.
 *
 * Orientation 1 is the identity; the JPEG decoder already rotated the pixels,
 * so its caller always passes 1.
 */
async function transform(
  mime: ImageMime,
  bytes: Buffer,
  orientation: number,
): Promise<NormaliseImageResult> {
  let decoded: RgbaImage;
  try {
    decoded = await decodeRgba(mime, bytes);
  } catch {
    return { ok: false, reason: decodeFailure(mime) };
  }
  const upright = orientation >= 2 ? orientRgba(decoded, orientation) : decoded;
  let pixels = upright;
  const decodedLong = Math.max(upright.width, upright.height);
  if (decodedLong > IMAGE_LONG_EDGE) {
    const scale = IMAGE_LONG_EDGE / decodedLong;
    const width = Math.max(1, Math.round(upright.width * scale));
    const height = Math.max(1, Math.round(upright.height * scale));
    try {
      pixels = await resizeRgba(upright, width, height);
    } catch {
      return { ok: false, reason: `could not resize this ${labelOf(mime)}` };
    }
  }
  let encoded: Buffer;
  try {
    encoded = await encodeRgba(mime, pixels);
  } catch {
    return {
      ok: false,
      reason: `could not re-encode this ${labelOf(mime)}; the file may be damaged`,
    };
  }
  return {
    ok: true,
    image: { bytes: encoded, mime, width: pixels.width, height: pixels.height },
  };
}
