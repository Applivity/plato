/**
 * Real PNGs for the attachment tests (2026-12-01, the image round).
 *
 * The image round decodes every image before it is sent, so a header copied
 * over zeroes — the old fixture — now proves a refusal rather than a send.
 * These files are valid 8-bit RGBA PNGs whose pixels are pseudo-random, so
 * the compressed stream does not collapse and the file has the size its
 * pixels imply.
 */
import { deflateSync } from 'node:zlib';

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

export function pngHeader(width, height) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(width, 0);
  b.writeUInt32BE(height, 4);
  b[8] = 8; // bit depth
  b[9] = 6; // colour type: RGBA
  return b;
}

/** A valid 8-bit RGBA PNG of `width` x `height`, filled with pseudo-random pixels. */
export function pngOf(width, height, seed = 0x9e3779b9) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  let s = seed >>> 0;
  for (let y = 0; y < height; y += 1) {
    const at = y * stride;
    raw[at] = 0; // filter: none
    for (let x = 0; x < width * 4; x += 1) {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      raw[at + 1 + x] = s & 0xff;
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', pngHeader(width, height)),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
