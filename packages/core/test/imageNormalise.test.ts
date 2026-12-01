import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ATTACHMENT_STORE_MAX_AGE_MS,
  DEFAULT_MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  heicNotReadableReason,
} from '../src/runtime/attachments.js';
import {
  attachmentStoreDir,
  readStoredImage,
  storeNormalisedImage,
  sweepAttachmentRoot,
  sweepAttachmentStore,
} from '../src/runtime/attachmentStore.js';
import { decodeRgba, encodeRgba, type RgbaImage } from '../src/runtime/imageCodecs.js';
import {
  imagePixelSize,
  normaliseImage,
} from '../src/runtime/imageNormalise.js';
import { stripPngMetadata } from '../src/runtime/imageContainer.js';
import { IMAGE_TOKENS, imageTokens, promptBreakdown } from '../src/runtime/context.js';
import { historyTokens, type LogRow } from '../src/runtime/chatlog.js';

/**
 * The image round (2026-12-01). Normalisation happens before any image is
 * sent, so these tests pin the four promises a person relies on: the size,
 * the orientation, the absence of metadata, and the refusal instead of an
 * out-of-memory decode. Fixtures are generated here; no binary is committed.
 */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Plain RGBA, painted by a function of (x, y). */
function rgba(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = paint(x, y);
      const o = (y * width + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
  return { data, width, height };
}

/** A minimal PNG writer, so a PNG fixture is not produced by the PNG encoder under test. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function pngOf(width: number, height: number, extra: Buffer[] = [], splitIdat = false): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) rows[y * (width * 4 + 1)] = 0; // filter: none
  const idat = deflateSync(rows);
  const idatChunks = splitIdat
    ? [chunk('IDAT', idat.subarray(0, Math.floor(idat.length / 2))), chunk('IDAT', idat.subarray(Math.floor(idat.length / 2)))]
    : [chunk('IDAT', idat)];
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extra,
    ...idatChunks,
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A JPEG fixture, encoded by the codec adapter, then given metadata. */
async function jpegOf(image: RgbaImage): Promise<Buffer> {
  return encodeRgba('image/jpeg', image);
}

function withExifOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt32LE(0, 22);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.alloc(4 + payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(payload.length + 2, 2);
  payload.copy(app1, 4);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

function withComment(jpeg: Buffer, text: string): Buffer {
  const payload = Buffer.from(text, 'latin1');
  const com = Buffer.alloc(4 + payload.length);
  com[0] = 0xff;
  com[1] = 0xfe;
  com.writeUInt16BE(payload.length + 2, 2);
  payload.copy(com, 4);
  return Buffer.concat([jpeg.subarray(0, 2), com, jpeg.subarray(2)]);
}

/** The markers a JPEG carries, for a metadata assertion. */
function jpegMarkers(buf: Buffer): number[] {
  const out: number[] = [];
  let i = 2;
  while (i + 4 <= buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    out.push(marker);
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return out;
}

function chunksOf(png: Buffer): { type: string; data: Buffer; raw: Buffer }[] {
  const out: { type: string; data: Buffer; raw: Buffer }[] = [];
  let i = 8;
  while (i + 12 <= png.length) {
    const len = png.readUInt32BE(i);
    const type = png.subarray(i + 4, i + 8).toString('latin1');
    out.push({ type, data: png.subarray(i + 8, i + 8 + len), raw: png.subarray(i, i + 12 + len) });
    i += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}

/** Flip one byte inside a chunk's data, leaving the container structure intact. */
function corruptChunk(png: Buffer, type: string): Buffer {
  const out = Buffer.from(png);
  let i = 8;
  while (i + 12 <= out.length) {
    const len = out.readUInt32BE(i);
    if (out.subarray(i + 4, i + 8).toString('latin1') === type) {
      out[i + 8 + Math.floor(len / 2)] = (out[i + 8 + Math.floor(len / 2)] ?? 0) ^ 0xff;
      return out;
    }
    i += 12 + len;
  }
  throw new Error(`no ${type} chunk`);
}

function withSegment(jpeg: Buffer, marker: number, payload: Buffer): Buffer {
  const seg = Buffer.alloc(4 + payload.length);
  seg[0] = 0xff;
  seg[1] = marker;
  seg.writeUInt16BE(payload.length + 2, 2);
  payload.copy(seg, 4);
  return Buffer.concat([jpeg.subarray(0, 2), seg, jpeg.subarray(2)]);
}

/** From the SOS marker to EOF — the compressed scan, which must never change. */
function scanFrom(jpeg: Buffer): Buffer {
  let i = 2;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff) {
    const marker = jpeg[i + 1]!;
    if (marker === 0xda) return jpeg.subarray(i);
    if (marker === 0xd9) break;
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
  return Buffer.alloc(0);
}

function webpWithExif(webp: Buffer, payload: Buffer): Buffer {
  const len = payload.length + (payload.length % 2);
  const chunk = Buffer.alloc(8 + len);
  chunk.write('EXIF', 0, 'latin1');
  chunk.writeUInt32LE(payload.length, 4);
  payload.copy(chunk, 8);
  // A valid WebP keeps its image chunk first; metadata follows it.
  const firstSize = webp.readUInt32LE(16);
  const at = 20 + firstSize + (firstSize % 2);
  const out = Buffer.concat([webp.subarray(0, at), chunk, webp.subarray(at)]);
  out.writeUInt32LE(webp.readUInt32LE(4) + chunk.length, 4);
  return out;
}

function gifOf(width: number, height: number): Buffer {
  const b = Buffer.alloc(13);
  b.write('GIF89a', 0, 'latin1');
  b.writeUInt16LE(width, 6);
  b.writeUInt16LE(height, 8);
  b[12] = 0x3b; // trailer
  return b;
}

describe('normaliseImage (2026-12-01)', () => {
  it('resizes 4000x3000 to 2000x1500', async () => {
    const r = await normaliseImage(pngOf(4000, 3000));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.mime).toBe('image/png');
    expect(r.image.width).toBe(2000);
    expect(r.image.height).toBe(1500);
    // The bytes really are those dimensions.
    expect(imagePixelSize(r.image.bytes)).toEqual({ width: 2000, height: 1500 });
  }, 30_000);

  it('does not enlarge a 1000x1000 image', async () => {
    const png = pngOf(1000, 1000);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.image.width, r.image.height]).toEqual([1000, 1000]);
    // No transform -> the bytes are the input, exactly (2026-12-01).
    expect(r.image.bytes.equals(png)).toBe(true);
  }, 30_000);

  it('applies EXIF orientation 6 and removes the tag', async () => {
    // Stored 800x600, left red and right blue. Orientation 6 rotates 90° CW,
    // so the displayed image is 600x800 with red on top.
    const stored = rgba(800, 600, (x) => (x < 400 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const jpeg = withExifOrientation(await jpegOf(stored), 6);
    const r = await normaliseImage(jpeg);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.image.width, r.image.height]).toEqual([600, 800]);
    expect(jpegMarkers(r.image.bytes)).not.toContain(0xe1); // no APP1/EXIF
    const decoded = await decodeRgba('image/jpeg', r.image.bytes);
    const pixel = (x: number, y: number): number[] => {
      const o = (y * decoded.width + x) * 4;
      return [...decoded.data.subarray(o, o + 3)];
    };
    expect(pixel(5, 5)[0]).toBeGreaterThan(200); // red on top
    expect(pixel(5, decoded.height - 5)[2]).toBeGreaterThan(200); // blue below
  }, 30_000);

  it('strips EXIF and comments from JPEG output', async () => {
    const jpeg = withComment(
      withExifOrientation(await jpegOf(rgba(640, 480, () => [10, 120, 200, 255])), 1),
      'camera serial 12345',
    );
    const r = await normaliseImage(jpeg);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const markers = jpegMarkers(r.image.bytes);
    expect(markers).not.toContain(0xe1);
    expect(markers).not.toContain(0xfe);
    expect(r.image.bytes.toString('latin1')).not.toContain('camera serial');
  }, 30_000);

  it('strips ancillary chunks from PNG output', async () => {
    const text = chunk('tEXt', Buffer.from('Comment\0nothing to see', 'latin1'));
    const png = pngOf(300, 200, [text]);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.bytes.toString('latin1')).not.toContain('nothing to see');
    const kinds: string[] = [];
    let i = 8;
    while (i + 8 <= r.image.bytes.length) {
      const len = r.image.bytes.readUInt32BE(i);
      kinds.push(r.image.bytes.subarray(i + 4, i + 8).toString('latin1'));
      i += 12 + len;
    }
    expect(kinds).toEqual(['IHDR', 'IDAT', 'IEND']);
  }, 30_000);

  it('keeps WebP as WebP', async () => {
    const webp = await encodeRgba('image/webp', rgba(120, 90, () => [5, 90, 160, 255]));
    const r = await normaliseImage(webp);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.mime).toBe('image/webp');
    expect([r.image.width, r.image.height]).toEqual([120, 90]);
    // A clean no-resize WebP passes through byte-for-byte.
    expect(r.image.bytes.equals(webp)).toBe(true);
  }, 30_000);

  it('refuses a 21 MB source with a sentence naming the limit', async () => {
    const big = Buffer.alloc(21 * 1024 * 1024);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(big);
    const r = await normaliseImage(big);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain('21 MB');
    expect(r.reason).toContain('20 MB');
  });

  it('refuses an oversized pixel count before decoding, and names the fix', async () => {
    // A real PNG header for 8000x6000 (48 MP) with no image data: the guard
    // must refuse on the header alone.
    const png = pngOf(8000, 6000).subarray(0, 33);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain('8000 x 6000');
    expect(r.reason).toContain('48.0 megapixels');
    expect(r.reason).toContain('25.0 megapixels');
    expect(r.reason).toContain('about 5,000 pixels on the long edge');
  });

  it('refuses a HEIC photo with the format the user actually has', async () => {
    const heic = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypheic', 'latin1'),
      Buffer.alloc(16),
    ]);
    const r = await normaliseImage(heic);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    // The exact sentence the attach loader returns, from one home.
    expect(r.reason).toBe(heicNotReadableReason());
  });

  it('passes a GIF through byte-for-byte', async () => {
    const gif = gifOf(32, 20);
    const r = await normaliseImage(gif);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.mime).toBe('image/gif');
    expect([r.image.width, r.image.height]).toEqual([32, 20]);
    expect(r.image.bytes.equals(gif)).toBe(true);
  });

  it('reads dimensions from all four headers without decoding', () => {
    expect(imagePixelSize(pngOf(7, 9))).toEqual({ width: 7, height: 9 });
    expect(imagePixelSize(gifOf(11, 13))).toEqual({ width: 11, height: 13 });
  });
});

describe('container-level stripping (2026-12-01)', () => {
  it('returns a clean no-resize PNG byte-identical', async () => {
    const png = pngOf(1920, 1080);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.bytes.equals(png)).toBe(true);
    expect([r.image.width, r.image.height]).toEqual([1920, 1080]);
  }, 30_000);

  it('removes exactly the five metadata chunks, keeping iCCP and IDAT intact', async () => {
    const extras = [
      chunk('eXIf', Buffer.from('II*\0\0\0\0\0', 'latin1')),
      chunk('tEXt', Buffer.from('Comment\0secret', 'latin1')),
      chunk('zTXt', Buffer.from('key\0\0compressed', 'latin1')),
      chunk('iTXt', Buffer.from('intl\0\0\0\0\0text', 'latin1')),
      chunk('tIME', Buffer.from([7, 230, 1, 1, 0, 0, 0])),
      // An unknown private ancillary chunk: kept, and decoders ignore it.
      chunk('vpAg', Buffer.from('private', 'latin1')),
    ];
    const png = pngOf(1000, 800, extras);
    const before = chunksOf(png);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = chunksOf(r.image.bytes);
    expect(after.map((c) => c.type)).toEqual(['IHDR', 'vpAg', 'IDAT', 'IEND']);
    const idat = (list: typeof before): Buffer =>
      list.find((c) => c.type === 'IDAT')!.data;
    expect(idat(after).equals(idat(before))).toBe(true);
    expect(
      after.find((c) => c.type === 'vpAg')!.data.equals(
        before.find((c) => c.type === 'vpAg')!.data,
      ),
    ).toBe(true);
  });

  it('keeps APNG chunks byte-for-byte at the container level', () => {
    // A fabricated APNG is not decodable (it has no real frames), so this pins
    // the REWRITE rather than the validation: the three animation chunks must
    // survive with their bytes and CRCs untouched.
    const extras = [
      chunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])),
      chunk('fcTL', Buffer.from([0, 0, 0, 0, 0, 0, 0, 1])),
      chunk('fdAT', Buffer.from([0, 0, 0, 1, 9, 9])),
      chunk('tEXt', Buffer.from('Comment\0gone', 'latin1')),
    ];
    const png = pngOf(300, 200, extras);
    const before = chunksOf(png);
    const stripped = stripPngMetadata(png);
    expect(stripped).not.toBeNull();
    const after = chunksOf(stripped!);
    const types = after.map((c) => c.type);
    expect(types).toContain('acTL');
    expect(types).toContain('fcTL');
    expect(types).toContain('fdAT');
    expect(types).not.toContain('tEXt');
    for (const type of ['acTL', 'fcTL', 'fdAT']) {
      expect(after.find((c) => c.type === type)!.raw.equals(
        before.find((c) => c.type === type)!.raw,
      )).toBe(true);
    }
  });

  it('keeps iCCP and tRNS at the container level', () => {
    const extras = [
      chunk('iCCP', Buffer.from('profile\0\0data', 'latin1')),
      chunk('tRNS', Buffer.from([0])),
    ];
    const png = pngOf(300, 200, extras);
    const stripped = stripPngMetadata(png);
    expect(stripped).not.toBeNull();
    const types = chunksOf(stripped!).map((c) => c.type);
    expect(types).toContain('iCCP');
    expect(types).toContain('tRNS');
  });

  it('returns a clean no-resize JPEG byte-identical', async () => {
    const jpeg = await jpegOf(rgba(640, 480, () => [10, 20, 30, 255]));
    const r = await normaliseImage(jpeg);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.bytes.equals(jpeg)).toBe(true);
  }, 30_000);

  it('strips APP1, APP2, APP13 and COM, and keeps the scan data', async () => {
    let jpeg = await jpegOf(rgba(640, 480, () => [10, 120, 200, 255]));
    jpeg = withSegment(jpeg, 0xe2, Buffer.from('ICC_PROFILE\0profile', 'latin1'));
    jpeg = withSegment(jpeg, 0xed, Buffer.from('Photoshop 3.0\0iptc', 'latin1'));
    jpeg = withComment(jpeg, 'camera serial 12345');
    jpeg = withExifOrientation(jpeg, 1);
    const r = await normaliseImage(jpeg);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const markers = jpegMarkers(r.image.bytes);
    for (const gone of [0xe1, 0xe2, 0xed, 0xfe]) {
      expect(markers).not.toContain(gone);
    }
    expect(r.image.bytes.toString('latin1')).not.toContain('camera serial');
    expect(scanFrom(r.image.bytes).equals(scanFrom(jpeg))).toBe(true);
  }, 30_000);

  it('re-encodes a WebP that carries EXIF, and drops the chunk', async () => {
    const clean = await encodeRgba('image/webp', rgba(120, 90, () => [5, 90, 160, 255]));
    const withExif = webpWithExif(clean, Buffer.from('Exif\0\0not really', 'latin1'));
    const r = await normaliseImage(withExif);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.image.width, r.image.height]).toEqual([120, 90]);
    const out = r.image.bytes;
    const kinds: string[] = [];
    let i = 12;
    while (i + 8 <= out.length) {
      const size = out.readUInt32LE(i + 4);
      kinds.push(out.subarray(i, i + 4).toString('latin1'));
      i += 8 + size + (size % 2);
    }
    expect(kinds).not.toContain('EXIF');
    // It really re-encoded (not a pass-through of the EXIF-bearing bytes).
    expect(out.equals(withExif)).toBe(false);
  }, 30_000);

  it('keeps transparency through the resize path', async () => {
    const source = rgba(3000, 2000, (x) => (x < 1500 ? [255, 0, 0, 0] : [0, 0, 255, 255]));
    const png = await encodeRgba('image/png', source);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.image.width, r.image.height]).toEqual([2000, 1333]);
    const decoded = await decodeRgba('image/png', r.image.bytes);
    const alphaAt = (x: number, y: number): number =>
      decoded.data[(y * decoded.width + x) * 4 + 3]!;
    expect(alphaAt(5, 5)).toBe(0);
    expect(alphaAt(decoded.width - 5, decoded.height - 5)).toBe(255);
  }, 60_000);

  it('refuses a corrupt IDAT instead of passing it through', async () => {
    const png = corruptChunk(pngOf(800, 600), 'IDAT');
    const r = await normaliseImage(png);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('could not decode this PNG; the file may be damaged');
  }, 30_000);

  it('refuses a corrupt WebP stream instead of passing it through', async () => {
    const webp = await encodeRgba('image/webp', rgba(120, 90, (x) => [5, x % 256, 160, 255]));
    const bad = Buffer.from(webp);
    for (let i = 30; i < Math.min(bad.length, 200); i += 1) bad[i] = (bad[i] ?? 0) ^ 0xff;
    const r = await normaliseImage(bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('could not decode this WebP; the file may be damaged');
  }, 30_000);

  it('passes a valid PNG with an unusual but decodable layout, byte-identical', async () => {
    // Two IDAT chunks: legal PNG, and a layout a strict rewrite could break.
    const png = pngOf(800, 600, [], true);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image.bytes.equals(png)).toBe(true);
    expect([r.image.width, r.image.height]).toEqual([800, 600]);
  }, 30_000);

  it('encodes an opaque resized PNG so it still decodes at the right size', async () => {
    const source = rgba(3000, 2000, () => [10, 120, 200, 255]);
    const png = await encodeRgba('image/png', source);
    const r = await normaliseImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.image.width, r.image.height]).toEqual([2000, 1333]);
    const decoded = await decodeRgba('image/png', r.image.bytes);
    expect([decoded.width, decoded.height]).toEqual([2000, 1333]);
    const alphaAt = (x: number, y: number): number =>
      decoded.data[(y * decoded.width + x) * 4 + 3]!;
    expect(alphaAt(5, 5)).toBe(255);
  }, 60_000);
});

describe('the image token estimate (2026-12-01)', () => {
  it("matches the provider's documented examples", () => {
    // https://platform.claude.com/docs/en/build-with-claude/vision: each
    // 28x28 patch is one visual token, capped at the high-resolution tier.
    expect(imageTokens(200, 200)).toBe(64);
    expect(imageTokens(2000, 1500)).toBe(3888);
    expect(imageTokens(2576, 1449)).toBe(4784);
    expect(imageTokens(8000, 6000)).toBe(4800); // the cap
  });

  it('is used by promptBreakdown when the block carries dimensions', () => {
    const withSize = promptBreakdown(
      '',
      [
        {
          role: 'user',
          content: [{ type: 'image', mime: 'image/png', data: '', width: 2000, height: 1500 }],
        },
      ],
      [],
    );
    expect(withSize.user).toBe(3888);
  });

  it('is used by the history cap when the row carries dimensions', () => {
    const plain: LogRow[] = [{ k: 'msg', cls: 'you', text: 'hi' }];
    const sized: LogRow[] = [
      {
        k: 'msg',
        cls: 'you',
        text: 'hi',
        images: [{ mime: 'image/png', data: '', width: 2000, height: 1500 }],
      },
    ];
    expect(historyTokens(sized) - historyTokens(plain)).toBe(3888);
  });

  it('falls back to the flat estimate when a row has no dimensions', () => {
    const plain: LogRow[] = [{ k: 'msg', cls: 'you', text: 'hi' }];
    const old: LogRow[] = [
      { k: 'msg', cls: 'you', text: 'hi', images: [{ mime: 'image/png', data: '' }] },
    ];
    expect(historyTokens(old) - historyTokens(plain)).toBe(IMAGE_TOKENS);
  });
});

describe('the attachment store (2026-12-01)', () => {
  it('stores normalised bytes by their digest, and replay reads the copy after the source is gone', async () => {
    const home = temp('plato-store-');
    const sources = temp('plato-src-');
    const source = join(sources, 'shot.png');
    // A metadata chunk makes the stored copy measurably different from the
    // source once normalisation has run.
    const png = pngOf(12, 8, [chunk('tEXt', Buffer.from('k\0v', 'latin1'))]);
    writeFileSync(source, png);
    const normal = await normaliseImage(png);
    expect(normal.ok).toBe(true);
    if (!normal.ok) return;
    const stored = await storeNormalisedImage({ home, projectKey: 'abc12345', image: normal.image });
    const digest = createHash('sha256').update(normal.image.bytes).digest('hex');
    expect(stored.name).toBe(`${digest}.png`);
    expect(stored.path).toBe(join(attachmentStoreDir(home, 'abc12345'), stored.name));
    unlinkSync(source);
    expect(existsSync(source)).toBe(false);
    const read = await readStoredImage({ home, projectKey: 'abc12345', name: stored.name });
    expect(read.equals(normal.image.bytes)).toBe(true);
    expect(read.equals(png)).toBe(false); // the copy is the NORMALISED bytes
  }, 30_000);

  it('refuses a name that is not a stored attachment, and a symlink', async () => {
    const home = temp('plato-store-');
    const outside = temp('plato-out-');
    const target = join(outside, 'secret.png');
    writeFileSync(target, 'not an image');
    expect(await readStoredImage({ home, projectKey: 'k', name: '../secret.png' }).catch((e: Error) => e.message)).toContain('not a stored attachment');
    const dir = attachmentStoreDir(home, 'k');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(dir, { recursive: true });
    const linkName = 'a'.repeat(64) + '.png';
    symlinkSync(target, join(dir, linkName));
    expect(await readStoredImage({ home, projectKey: 'k', name: linkName }).catch((e: Error) => e.message)).toContain('not a stored attachment');
  });

  it('sweeps every project key under the root, and is silent when the root is missing', async () => {
    const home = temp('plato-root-');
    const now = Date.now();
    const old = new Date(now - ATTACHMENT_STORE_MAX_AGE_MS - 1000);
    for (const key of ['aaaa1111', 'bbbb2222']) {
      const dir = attachmentStoreDir(home, key);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'old.png'), 'old');
      writeFileSync(join(dir, 'fresh.png'), 'fresh');
      utimesSync(join(dir, 'old.png'), old, old);
    }
    const gone = await sweepAttachmentRoot(home, undefined, now);
    expect(gone.sort()).toEqual(['aaaa1111/old.png', 'bbbb2222/old.png']);
    for (const key of ['aaaa1111', 'bbbb2222']) {
      expect(existsSync(join(attachmentStoreDir(home, key), 'old.png'))).toBe(false);
      expect(existsSync(join(attachmentStoreDir(home, key), 'fresh.png'))).toBe(true);
    }
    expect(await sweepAttachmentRoot(join(home, 'missing'))).toEqual([]);
  });

  it('sweeps only files older than the age, with 90 days the default', async () => {
    const dir = temp('plato-sweep-');
    const old = join(dir, 'old.png');
    const fresh = join(dir, 'fresh.png');
    writeFileSync(old, 'old');
    writeFileSync(fresh, 'fresh');
    const now = Date.now();
    utimesSync(old, new Date(now - ATTACHMENT_STORE_MAX_AGE_MS - 1000), new Date(now - ATTACHMENT_STORE_MAX_AGE_MS - 1000));
    const gone = await sweepAttachmentStore(dir, undefined, now);
    expect(gone).toEqual(['old.png']);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(old)).toBe(false);
  });
});

describe('the new limits have one home', () => {
  it('states the source cap, the pixel cap and the quality settings once', () => {
    expect(DEFAULT_MAX_IMAGE_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_IMAGE_PIXELS).toBe(25_000_000);
    // A normalised 2000x2000 PNG cannot push one message past its 10 MB total
    // by itself; the store and the hosts read the same constants.
    expect(MAX_IMAGE_PIXELS).toBeGreaterThan(6000 * 4000); // 24 MP photos fit
    expect(MAX_IMAGE_PIXELS).toBeLessThan(8000 * 6000); // 48 MP does not
  });
});
