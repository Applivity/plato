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

/**
 * The EXIF orientation (tag 0x0112) in a TIFF block that starts at `start`, or
 * null when it is not readable TIFF or carries no orientation.
 *
 * The same reader serves three containers: a JPEG APP1 payload begins
 * "Exif\0\0" (start 6), a PNG `eXIf` chunk is bare TIFF (start 0), and a WebP
 * `EXIF` chunk may carry either form. Hence the offset rather than a fixed 0.
 */
export function tiffOrientation(bytes: Buffer, start = 0): number | null {
  if (bytes.length - start < 8) return null;
  const le = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
  const be = bytes[start] === 0x4d && bytes[start + 1] === 0x4d;
  if (!le && !be) return null;
  const u16 = (o: number): number => (le ? bytes.readUInt16LE(start + o) : bytes.readUInt16BE(start + o));
  const u32 = (o: number): number => (le ? bytes.readUInt32LE(start + o) : bytes.readUInt32BE(start + o));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd < 8 || ifd + 2 > bytes.length - start) return null;
  const count = u16(ifd);
  if (ifd + 2 + count * 12 > bytes.length - start) return null;
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return null;
}

/** The EXIF orientation in a JPEG APP1 payload, or null when it is not EXIF. */
function exifOrientation(payload: Buffer): number | null {
  if (payload.length < 6 + 8) return null;
  if (payload.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return null;
  return tiffOrientation(payload, 6);
}

/** The EXIF orientation in a PNG `eXIf` chunk, or null when absent/unreadable. */
export function pngOrientation(bytes: Buffer): number | null {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let off = 8;
  while (off + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(off);
    if (length > 0x7fffffff) return null;
    const end = off + 12 + length;
    if (end > bytes.length) return null;
    const type = bytes.subarray(off + 4, off + 8).toString('latin1');
    if (type === 'eXIf') return tiffOrientation(bytes.subarray(off + 8, off + 8 + length));
    if (type === 'IEND') return null;
    off = end;
  }
  return null;
}

/** The EXIF orientation in a WebP `EXIF` chunk, or null when absent/unreadable. */
export function webpOrientation(bytes: Buffer): number | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 4).toString('latin1') !== 'RIFF') return null;
  if (bytes.subarray(8, 12).toString('latin1') !== 'WEBP') return null;
  let i = 12;
  while (i + 8 <= bytes.length) {
    const fourcc = bytes.subarray(i, i + 4).toString('latin1');
    const size = bytes.readUInt32LE(i + 4);
    const end = i + 8 + size + (size % 2);
    if (end > bytes.length) return null;
    if (fourcc === 'EXIF') {
      const payload = bytes.subarray(i + 8, i + 8 + size);
      const prefixed =
        payload.length >= 6 && payload.subarray(0, 6).toString('latin1') === 'Exif\0\0';
      return tiffOrientation(payload, prefixed ? 6 : 0);
    }
    i = end;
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
 * Rewrite a GIF with its Comment extensions and XMP application extension
 * removed (2026-12-02). Every other block — the logical screen descriptor, the
 * global colour table, graphic-control extensions (frame timing), the NETSCAPE
 * loop extension, plain-text extensions, image descriptors, local colour
 * tables and LZW data — is copied byte-for-byte, so an animation is unchanged.
 *
 * Returns the ORIGINAL buffer when nothing was stripped, and null when the
 * block stream does not parse safely (no trailer, trailing bytes, a short
 * block). The caller then passes the file through untouched, exactly as the
 * PNG and JPEG strips do.
 */
export function stripGifMetadata(bytes: Buffer): Buffer | null {
  if (bytes.length < 13) return null;
  const sig = bytes.subarray(0, 6).toString('latin1');
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  const packed = bytes[10]!;
  let off = 13;
  if (packed & 0x80) {
    off += 3 * (1 << ((packed & 0x07) + 1)); // global colour table
    if (off > bytes.length) return null;
  }
  const kept: Buffer[] = [bytes.subarray(0, off)];
  let stripped = false;
  let i = off;
  for (;;) {
    if (i >= bytes.length) return null; // no trailer
    const block = bytes[i]!;
    if (block === 0x3b) {
      if (i + 1 !== bytes.length) return null; // trailing bytes are not ours
      kept.push(bytes.subarray(i, i + 1));
      break;
    }
    if (block === 0x21) {
      const start = i;
      if (i + 2 > bytes.length) return null;
      const label = bytes[i + 1]!;
      let j = i + 2;
      let xmp = false;
      if (
        label === 0xff &&
        j + 12 <= bytes.length &&
        bytes[j] === 0x0b &&
        bytes.subarray(j + 1, j + 12).toString('latin1') === 'XMP DataXMP'
      ) {
        xmp = true;
      }
      // Walk the size-prefixed blocks to the terminator; this also consumes the
      // 11-byte application identifier and the fixed graphic-control block.
      for (;;) {
        if (j >= bytes.length) return null;
        const size = bytes[j]!;
        j += 1;
        if (size === 0) break;
        if (j + size > bytes.length) return null;
        j += size;
      }
      if (label === 0xfe || xmp) stripped = true; // Comment Extension or XMP
      else kept.push(bytes.subarray(start, j));
      i = j;
      continue;
    }
    if (block === 0x2c) {
      const start = i;
      if (i + 10 > bytes.length) return null;
      const imagePacked = bytes[i + 9]!;
      let j = i + 10;
      if (imagePacked & 0x80) {
        j += 3 * (1 << ((imagePacked & 0x07) + 1)); // local colour table
        if (j > bytes.length) return null;
      }
      if (j + 1 > bytes.length) return null;
      j += 1; // LZW minimum code size
      for (;;) {
        if (j >= bytes.length) return null;
        const size = bytes[j]!;
        j += 1;
        if (size === 0) break;
        if (j + size > bytes.length) return null;
        j += size;
      }
      kept.push(bytes.subarray(start, j));
      i = j;
      continue;
    }
    return null; // an unknown block introducer
  }
  return stripped ? Buffer.concat(kept) : bytes;
}

/**
 * Whether a JPEG's marker stream is structurally complete (2026-12-02).
 *
 * A download cut off mid-scan, or a file with no EOI, still decodes far enough
 * that libjpeg CONCEALS the damage and returns pixels — so the validation
 * decode cannot catch it. This walk does: SOI first, well-formed segment
 * lengths in bounds, at least one SOS, scan data skipped to the next real
 * marker (ignoring FF 00 stuffing and RSTn), several SOS allowed (progressive),
 * and EOI required. Bytes AFTER EOI are accepted; a trailing newline or
 * appended data is not corruption.
 */
export function jpegIsComplete(bytes: Buffer): boolean {
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let i = 2;
  let sawSos = false;
  for (;;) {
    if (i >= bytes.length) return false; // ended before EOI
    if (bytes[i] !== 0xff) return false;
    // Fill bytes (FF FF ...) before a marker are legal padding.
    while (i + 1 < bytes.length && bytes[i] === 0xff && bytes[i + 1] === 0xff) i += 1;
    if (i + 1 >= bytes.length) return false;
    const marker = bytes[i + 1]!;
    if (marker === 0xd9) return sawSos;
    if (marker === 0xda) {
      if (i + 4 > bytes.length) return false;
      const len = bytes.readUInt16BE(i + 2);
      if (len < 2) return false;
      const end = i + 2 + len;
      if (end > bytes.length) return false;
      sawSos = true;
      // Skip the entropy-coded data to the next marker.
      let j = end;
      let next = -1;
      while (j < bytes.length - 1) {
        if (bytes[j] === 0xff) {
          const nx = bytes[j + 1]!;
          if (nx === 0x00 || (nx >= 0xd0 && nx <= 0xd7)) { j += 2; continue; } // stuffed / RST
          if (nx === 0xff) { j += 1; continue; } // fill byte
          next = j;
          break;
        }
        j += 1;
      }
      if (next === -1) return false; // scan ended without a marker: truncated
      i = next;
      continue;
    }
    if (marker === 0x01) { i += 2; continue; } // TEM, standalone
    if (marker >= 0xd0 && marker <= 0xd7) return false; // RST outside a scan
    if (marker === 0xd8) return false; // nested SOI
    if (i + 4 > bytes.length) return false;
    const len = bytes.readUInt16BE(i + 2);
    if (len < 2) return false;
    const end = i + 2 + len;
    if (end > bytes.length) return false;
    i = end;
  }
}

/**
 * Whether a WebP carries an EXIF or XMP RIFF chunk. `false` means the file is
 * clean and may pass through byte-for-byte; `true` means the caller keeps the
 * decode/re-encode path (an EXIF orientation of 2-8 is handled by
 * `webpOrientation` on the transform path, before this is consulted). Null
 * means the RIFF stream is malformed.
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
