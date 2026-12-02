/**
 * The image codecs, behind one door (2026-12-01).
 *
 * The normaliser calls decode/resize/encode here; nothing else in core imports
 * a codec or a wasm file. The codecs are VENDORED at
 * `packages/core/vendor/image-codecs/` (see PROVENANCE.md and FILES.sha256
 * there) and reached through the package alias `#image-codecs/*` declared in
 * packages/core/package.json. No third-party package enters the dependency
 * graph, and no vendored file is modified.
 *
 * HOST CONTRACT — the lanes wiring the hosts need exactly this:
 *
 * 1. Before the first image, a bundled host calls
 *    `setImageWasmDir(<dir>)` with a directory holding these SEVEN files:
 *      mozjpeg_dec.wasm, mozjpeg_enc.wasm, squoosh_png_bg.wasm,
 *      webp_dec.wasm, webp_enc_simd.wasm, webp_enc.wasm,
 *      squoosh_resize_bg.wasm
 *    The JS is bundled from the vendored tree, so only the wasm is shipped.
 * 2. The VS Code extension's CJS esbuild bundle must be built with
 *    `--define:import.meta.url="file:///"`, or the codec glue's top-level URL
 *    construction throws. The CLI bundle is ESM and needs no define. The
 *    modules are always preloaded, so the URL itself is never used.
 * 3. A host that does not call setImageWasmDir falls back to the repository
 *    location, which is what the tests use; a packaged host has no such path.
 *
 * Two Node facts this module owns, learned from the gate:
 *
 * - The codecs' glue calls `fetch()` on a `file:` URL when it initialises,
 *   which fails on Node 18 and later. Every codec is therefore initialised
 *   with a COMPILED `WebAssembly.Module` read from disk; fetch is never used.
 * - The webp encoder has a SIMD and a non-SIMD wasm build. The probe below is
 *   the standard i8x16 check (the one `wasm-feature-detect` uses), inlined so
 *   the choice cannot disagree with the module we preload.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import decodeJpeg, { init as initJpegDec } from '#image-codecs/@jsquash/jpeg/decode.js';
import encodeJpeg, { init as initJpegEnc } from '#image-codecs/@jsquash/jpeg/encode.js';
import decodePng, { init as initPngDec } from '#image-codecs/@jsquash/png/decode.js';
import decodeWebp, { init as initWebpDec } from '#image-codecs/@jsquash/webp/decode.js';
import webpEnc from '#image-codecs/@jsquash/webp/codec/enc/webp_enc.js';
import webpEncSimd from '#image-codecs/@jsquash/webp/codec/enc/webp_enc_simd.js';
import { defaultOptions as WEBP_DEFAULTS } from '#image-codecs/@jsquash/webp/meta.js';
import { initEmscriptenModule } from '#image-codecs/@jsquash/webp/utils.js';
import resizeRgbaWasm, { initResize } from '#image-codecs/@jsquash/resize/index.js';
import { PNG } from '#image-codecs/pngjs/lib/png.js';
import type { ImageMime } from '../providers/types.js';

/** RGBA pixels, the shape every codec call uses. */
export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** JPEG quality 82 and WebP quality 80 are the round's re-encode settings. */
export const JPEG_QUALITY = 82;
export const WEBP_QUALITY = 80;

/**
 * The seven flat names a HOST directory holds (see the HOST CONTRACT).
 */
const FILES = {
  jpegDec: 'mozjpeg_dec.wasm',
  jpegEnc: 'mozjpeg_enc.wasm',
  png: 'squoosh_png_bg.wasm',
  webpDec: 'webp_dec.wasm',
  webpEncSimd: 'webp_enc_simd.wasm',
  webpEnc: 'webp_enc.wasm',
  resize: 'squoosh_resize_bg.wasm',
} as const;

/** Where each wasm sits inside the vendored tree (the in-repo fallback). */
const VENDORED_PATHS = {
  jpegDec: '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
  jpegEnc: '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
  png: '@jsquash/png/codec/pkg/squoosh_png_bg.wasm',
  webpDec: '@jsquash/webp/codec/dec/webp_dec.wasm',
  webpEncSimd: '@jsquash/webp/codec/enc/webp_enc_simd.wasm',
  webpEnc: '@jsquash/webp/codec/enc/webp_enc.wasm',
  resize: '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm',
} as const;

interface WebpEncoder {
  encode(
    data: Uint8ClampedArray,
    width: number,
    height: number,
    options: Record<string, unknown>,
  ): Uint8Array;
}

let wasmDir: string | null = null;
let ready: Promise<void> | null = null;
let webpEncode: WebpEncoder | null = null;

/**
 * Where a bundled host keeps the seven wasm files (2026-12-01). See the HOST
 * CONTRACT above. `null` restores the repository fallback (tests).
 */
export function setImageWasmDir(dir: string | null): void {
  wasmDir = dir;
  ready = null;
}

const WASM = (globalThis as unknown as {
  WebAssembly: {
    Module: new (bytes: Uint8Array) => object;
    validate(bytes: Uint8Array): boolean;
  };
}).WebAssembly;

/** `wasm-feature-detect`'s SIMD probe, inlined; see the module comment. */
function hasSimd(): boolean {
  return WASM.validate(
    new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10,
      1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
    ]),
  );
}

/**
 * The vendored wasm beside this module, for the tests and any in-repo run.
 * Source sits at src/runtime (2 up), the build at dist/src/runtime (3 up).
 * Hosts call `setImageWasmDir` instead; a packaged host has no repository.
 */
function defaultWasmDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '../../vendor/image-codecs'),
    join(here, '../../../vendor/image-codecs'),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, VENDORED_PATHS.jpegDec))) return dir;
  }
  throw new Error(
    'image codecs: setImageWasmDir() was not called and the vendored wasm was not found',
  );
}

function moduleOf(key: keyof typeof FILES): object {
  const path = wasmDir !== null
    ? join(wasmDir, FILES[key])
    : join(defaultWasmDir(), VENDORED_PATHS[key]);
  return new WASM.Module(readFileSync(path));
}

function init(): Promise<void> {
  ready ??= (async () => {
    const simd = hasSimd();
    await initJpegDec(moduleOf('jpegDec') as never);
    await initJpegEnc(moduleOf('jpegEnc') as never);
    await initPngDec(moduleOf('png') as never);
    await initWebpDec(moduleOf('webpDec') as never);
    // The package wrapper (webp/encode.js) is not used: it imports the bare
    // package wasm-feature-detect, which a vendored tree cannot resolve.
    // Calling the glue directly is byte-identical — see PROVENANCE.md note 6.
    webpEncode = (await initEmscriptenModule(
      simd ? webpEncSimd : webpEnc,
      moduleOf(simd ? 'webpEncSimd' : 'webpEnc'),
    )) as WebpEncoder;
    await initResize(moduleOf('resize') as never);
  })();
  return ready;
}

/**
 * Decode to RGBA. The JPEG decoder applies EXIF orientation here; its option
 * is named backwards — `preserveOrientation: true` means "rotate to upright".
 */
export async function decodeRgba(mime: ImageMime, bytes: Buffer): Promise<RgbaImage> {
  await init();
  const copy = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const image =
    mime === 'image/jpeg'
      ? await decodeJpeg(copy, { preserveOrientation: true })
      : mime === 'image/png'
        ? await decodePng(copy)
        : await decodeWebp(copy);
  const rgba = image as unknown as RgbaImage;
  return { data: rgba.data, width: rgba.width, height: rgba.height };
}

/**
 * Apply an EXIF orientation of 2-8 to the pixels (2026-12-02). Orientation 1
 * and any out-of-range value are the identity. Codes 5-8 swap width and height.
 *
 * The mapping is the standard `exif_transpose` one (1=identity, 2=flip H,
 * 3=180, 4=flip V, 5=transpose, 6=rotate 90 CW, 7=transverse, 8=rotate 270 CW).
 * `imageNormalise.test.ts` pins all eight codes on a 3x2 grid.
 */
export function orientRgba(image: RgbaImage, orientation: number): RgbaImage {
  if (orientation <= 1 || orientation > 8) return image;
  const W = image.width;
  const H = image.height;
  const swap = orientation >= 5;
  const width = swap ? H : W;
  const height = swap ? W : H;
  const src = image.data;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sx: number;
      let sy: number;
      switch (orientation) {
        case 2: sx = W - 1 - x; sy = y; break;
        case 3: sx = W - 1 - x; sy = H - 1 - y; break;
        case 4: sx = x; sy = H - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = H - 1 - x; break;
        case 7: sx = W - 1 - y; sy = H - 1 - x; break;
        default: sx = W - 1 - y; sy = x; break; // 8
      }
      const so = (sy * W + sx) * 4;
      const to = (y * width + x) * 4;
      out[to] = src[so]!;
      out[to + 1] = src[so + 1]!;
      out[to + 2] = src[so + 2]!;
      out[to + 3] = src[so + 3]!;
    }
  }
  return { data: out, width, height };
}

/** Lanczos3, the method the round specifies, to an exact target size. */
export async function resizeRgba(
  image: RgbaImage,
  width: number,
  height: number,
): Promise<RgbaImage> {
  await init();
  const out = await resizeRgbaWasm(
    image as unknown as Parameters<typeof resizeRgbaWasm>[0],
    {
      width,
      height,
      method: 'lanczos3',
    } as Parameters<typeof resizeRgbaWasm>[1],
  );
  const rgba = out as unknown as RgbaImage;
  return { data: rgba.data, width: rgba.width, height: rgba.height };
}

/** Re-encode from RGBA. PNG goes through pngjs: ~27% smaller on screenshots. */
export async function encodeRgba(mime: ImageMime, image: RgbaImage): Promise<Buffer> {
  await init();
  if (mime === 'image/jpeg') {
    return Buffer.from(
      await encodeJpeg(image as unknown as Parameters<typeof encodeJpeg>[0], {
        quality: JPEG_QUALITY,
      }),
    );
  }
  if (mime === 'image/webp') {
    if (webpEncode === null) throw new Error('webp encoder not initialised');
    const out = webpEncode.encode(image.data, image.width, image.height, {
      ...WEBP_DEFAULTS,
      quality: WEBP_QUALITY,
    });
    return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
  }
  const rgba = pngBytes(image, undefined);
  // A resized screenshot is usually fully opaque. RGB saves ~9% on a real
  // screenshot and is pixel-identical; keep RGBA when any pixel is transparent,
  // and only take RGB when the saving is material (2026-12-01).
  if (!hasTransparency(image.data)) {
    const rgb = pngBytes(image, { colorType: 2, inputColorType: 6, inputHasAlpha: true });
    if (rgb.length < rgba.length * 0.98) return rgb;
  }
  return rgba;
}

function pngBytes(
  image: RgbaImage,
  options: { colorType: number; inputColorType: number; inputHasAlpha: boolean } | undefined,
): Buffer {
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  return PNG.sync.write(png, options);
}

function hasTransparency(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return true;
  }
  return false;
}
