import { copyFileSync, mkdirSync } from 'node:fs';
import { chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import esbuild from 'esbuild';

/**
 * The seven codec wasm files, copied beside the bundle (2026-12-01, image
 * round). Core's `imageCodecs.ts` is the HOST CONTRACT these names come from:
 * a bundled host calls `setImageWasmDir` with a directory holding exactly
 * these flat names. Core's vendored tree keeps them under the original package
 * paths, which are the values here.
 */
const WASM_FILES = {
  'mozjpeg_dec.wasm': '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
  'mozjpeg_enc.wasm': '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
  'squoosh_png_bg.wasm': '@jsquash/png/codec/pkg/squoosh_png_bg.wasm',
  'webp_dec.wasm': '@jsquash/webp/codec/dec/webp_dec.wasm',
  'webp_enc_simd.wasm': '@jsquash/webp/codec/enc/webp_enc_simd.wasm',
  'webp_enc.wasm': '@jsquash/webp/codec/enc/webp_enc.wasm',
  'squoosh_resize_bg.wasm': '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm',
};

const require = createRequire(import.meta.url);
const coreRoot = dirname(require.resolve('@applivity/plato-core/package.json'));
const vendorDir = join(coreRoot, 'vendor', 'image-codecs');

/**
 * Ink loads React DevTools only when DEV is set and `react-devtools-core` is
 * installed; it resolves it with `import.meta.resolve` first. The CLI does not
 * ship a devtools client, and a bare static import of an absent package would
 * fail at startup, so the module is stubbed at build time.
 */
const stubDevtools = {
  name: 'stub-devtools',
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
      path: 'devtools-stub',
      namespace: 'stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export default { initialize() {}, connectToDevTools() {} };',
      loader: 'js',
    }));
  },
};

// One file, no source and no readable identifiers in the shipped bundle. The
// map stays on disk for local debugging and the `files` allowlist keeps it out
// of the tarball. `@napi-rs/keyring` is a native optional dependency and must
// stay external; the CLI runs without it.
await esbuild.build({
  entryPoints: ['out/src/cli.js'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'dist/cli.js',
  sourcemap: true,
  minify: true,
  banner: {
    js:
      '#!/usr/bin/env node\n' +
      // Ink's dependency tree contains CommonJS modules that call require().
      // A real require in the banner lets esbuild's shim serve them from ESM.
      'import{createRequire as __platoCreateRequire}from"node:module";' +
      'const require=__platoCreateRequire(import.meta.url);',
  },
  external: ['@napi-rs/keyring'],
  plugins: [stubDevtools],
  // The bundle carries the relative directory; core's host contract keeps the
  // seven file names out of the code.
  define: { __PLATO_WASM_DIR__: JSON.stringify('./wasm') },
});
await chmod('dist/cli.js', 0o755);

// The runtime ships with the terminal: the wasm rides the npm tarball beside
// the bundle, because a packaged host has no repository to resolve from.
mkdirSync('dist/wasm', { recursive: true });
for (const [name, inside] of Object.entries(WASM_FILES)) {
  copyFileSync(join(vendorDir, inside), join('dist/wasm', name));
}
