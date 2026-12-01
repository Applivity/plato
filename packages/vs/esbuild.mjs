import esbuild from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyWasm } from '../vscode/scripts/wasm-files.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shim = join(here, 'host/shim/vscode.ts');

/**
 * Bundle the EXISTING VS Code host with `vscode` replaced by the shim.
 * The extension source is not changed. The compiled `out/` files are used so
 * esbuild sees the same CommonJS the VS Code VSIX ships.
 *
 * The entry is `host/main.ts`: it re-exports `start` for the M1 spike and
 * runs the stdio protocol when executed as the sidecar.
 */
await esbuild.build({
  entryPoints: [join(here, 'host/main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: join(here, 'dist/plato-host.cjs'),
  sourcemap: true,
  logLevel: 'info',
  define: {
    // The bundle is CommonJS, so `import.meta` does not exist in the output.
    // Core's codec module uses `createRequire(import.meta.url)` only when no
    // wasm directory has been set; the sidecar sets one before the first
    // image (host/entry.ts), so this replacement is never called. Without
    // the define esbuild substitutes an empty object and warns on every build.
    'import.meta.url': '"file:///"',
  },
  plugins: [
    {
      name: 'vscode-shim',
      setup(build) {
        build.onResolve({ filter: /^vscode$/ }, () => ({ path: shim }));
      },
    },
  ],
});

/**
 * The image codecs' wasm files (image round, 2026-12-01). The sidecar is one
 * file copied into the VSIX, where no `node_modules` exists beside it, so the
 * seven files travel in `dist/wasm`. The list and its resolution are the VS
 * Code bundle's own (`../vscode/scripts/wasm-files.mjs`), so the two hosts
 * cannot ship different codec files.
 */
await copyWasm(join(here, 'dist/wasm'));
