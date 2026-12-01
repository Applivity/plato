/**
 * The image codecs' wasm files, as the host ships them (2026-12-01).
 *
 * Core's `imageCodecs.ts` bundles the codec JavaScript from its vendored tree
 * and reads the wasm from a directory the host names. A VSIX (and the test
 * harness's own bundle) has no repository beside it, so the seven files are
 * copied flat beside the bundle — `dist/wasm` in the VSIX. The names are
 * core's `FILES` table, and the sources are the vendored copies; nothing is
 * resolved through `node_modules`.
 */
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const VENDOR = join(HERE, '..', '..', 'core', 'vendor', 'image-codecs');

export const WASM_FILES = {
  'mozjpeg_dec.wasm': '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
  'mozjpeg_enc.wasm': '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
  'squoosh_png_bg.wasm': '@jsquash/png/codec/pkg/squoosh_png_bg.wasm',
  'webp_dec.wasm': '@jsquash/webp/codec/dec/webp_dec.wasm',
  'webp_enc_simd.wasm': '@jsquash/webp/codec/enc/webp_enc_simd.wasm',
  'webp_enc.wasm': '@jsquash/webp/codec/enc/webp_enc.wasm',
  'squoosh_resize_bg.wasm': '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm',
};

/** Copy the seven files into `dir`, creating it. Throws if one is missing. */
export async function copyWasm(dir) {
  await mkdir(dir, { recursive: true });
  for (const [name, source] of Object.entries(WASM_FILES)) {
    await copyFile(join(VENDOR, source), join(dir, name));
  }
}
