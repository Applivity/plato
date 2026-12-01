/**
 * Container-level metadata stripping (2026-12-01, image round).
 *
 * Re-encoding an image that needs no resize only adds a generation of loss and
 * can GROW the file — a real 1920x1080 screenshot grew 64% through pngjs, and a
 * low-quality JPEG grows at any encoder setting above its own. So an image that
 * needs no transform keeps its compressed data exactly: only the metadata
 * segments/chunks are removed, and every other byte is copied verbatim.
 *
 * Every function here is deliberately paranoid. Anything that does not parse
 * cleanly returns `null`, and the caller falls back to the decode/re-encode
 * path: a corrupt attachment is worse than a larger one.
 */

const PNG_STRIP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Rewrite a PNG with the five metadata chunk types removed: `eXIf`, `tEXt`,
 * `zTXt`, `iTXt`, `tIME`. Every other chunk — including `IDAT`, `tRNS`, `iCCP`
 * and the APNG `acTL`/`fcTL`/`fdAT` chunks — is copied byte-for-byte with its
 * CRC untouched. Returns the ORIGINAL buffer when nothing was stripped, and
 * null when the chunk stream does not parse safely.
 */
export function stripPngMetadata(bytes: Buffer): Buffer | null {
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  const parts: Buffer[] = [bytes.subarray(0, 8)];
  let off = 8;
  let stripped = false;
  let first = true;
  let sawIend = false;
  while (off + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(off);
    if (length > 0x7fffffff) return null;
    const end = off + 12 + length;
    if (end > bytes.length) return null;
    const type = bytes.subarray(off + 4, off + 8).toString('latin1');
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (first && type !== 'IHDR') return null; // IHDR must be first
    first = false;
    if (PNG_STRIP.has(type)) {
      stripped = true;
    } else {
      parts.push(bytes.subarray(off, end));
    }
    if (type === 'IEND') {
      sawIend = true;
      off = end;
      break;
    }
    off = end;
  }
  if (!sawIend || off !== bytes.length) return null; // trailing bytes are not ours
  return stripped ? Buffer.concat(parts) : bytes;
}

/** The EXIF orientation in an APP1 payload, or null when it is not EXIF/orientation. */
function exifOrientation(payload: Buffer): number | null {
  if (payload.length < 6 + 8) return null;
  if (payload.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return null;
  const tiff = payload.subarray(6);
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  const be = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!le && !be) return null;
  const u16 = (o: number): number => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number): number => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd < 8 || ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return null;
}

/**
 * Rewrite a JPEG with the metadata segments before SOS removed: APP1 (EXIF and
 * XMP), APP2 (ICC), APP13 (IPTC) and COM. Everything else — APP0, APP14, the
 * tables, SOF, and the entire scan from SOS to EOF — is copied unchanged.
 *
 * Also reports the EXIF orientation it found (1 when absent). The caller must
 * NOT use this path when the orientation is 2-8: that is a real transform, and
 * it belongs to the decode/rotate/re-encode path.
 *
 * Returns null when the stream does not parse safely (including no SOS).
 */
export function stripJpegMetadata(bytes: Buffer): { bytes: Buffer; orientation: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const strip = new Set([0xe1, 0xe2, 0xed, 0xfe]);
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let stripped = false;
  let orientation = 1;
  let i = 2;
  while (i + 2 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    if (marker === 0xff) return null; // fill bytes: not a shape we rewrite
    if (marker === 0xd9) return null; // EOI before any scan: no compressed data
    if (marker === 0xda) {
      parts.push(bytes.subarray(i));
      const out = stripped ? Buffer.concat(parts) : bytes;
      return { bytes: out, orientation };
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      return null; // standalone markers do not occur before SOS in a JPEG file
    }
    if (i + 4 > bytes.length) return null;
    const length = bytes.readUInt16BE(i + 2);
    if (length < 2) return null;
    const end = i + 2 + length;
    if (end > bytes.length) return null;
    if (strip.has(marker)) {
      stripped = true;
      // The orientation still matters even though the segment is dropped: it
      // decides whether this path may be used at all.
      if (marker === 0xe1) {
        const found = exifOrientation(bytes.subarray(i + 4, end));
        if (found !== null) orientation = found;
      }
    } else {
      parts.push(bytes.subarray(i, end));
    }
    i = end;
  }
  return null;
}

/**
 * Whether a WebP carries an EXIF or XMP RIFF chunk. `false` means the file is
 * clean and may pass through byte-for-byte; `true` means the caller keeps the
 * decode/re-encode path (WebP orientation is not applied by the codecs, so
 * there is no transform to preserve). Null means the RIFF stream is malformed.
 */
export function webpHasMetadata(bytes: Buffer): boolean | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 4).toString('latin1') !== 'RIFF') return null;
  if (bytes.subarray(8, 12).toString('latin1') !== 'WEBP') return null;
  let i = 12;
  while (i + 8 <= bytes.length) {
    const fourcc = bytes.subarray(i, i + 4).toString('latin1');
    const size = bytes.readUInt32LE(i + 4);
    const end = i + 8 + size + (size % 2);
    if (end > bytes.length) return null;
    if (fourcc === 'EXIF' || fourcc === 'XMP ') return true;
    i = end;
  }
  return i === bytes.length ? false : null;
}
