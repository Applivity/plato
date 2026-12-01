# Vendored image codecs — provenance (2026-12-01)

These files are vendored for the core image normaliser. They live at
`packages/core/vendor/image-codecs/` and are imported through the package
`imports` alias `#image-codecs/*` declared in `packages/core/package.json`
(one field; no dependency and no lockfile entry). `imageCodecs.ts` is the only
importer. No vendored file has been modified; `FILES.sha256` covers all 73.

## Packages

| Package | Version | npm integrity (sha512) | Licence |
| --- | --- | --- | --- |
| @jsquash/jpeg | 1.6.0 | zwN46Awh1VM6gXlIcALwb5WzqK5H2e6+Awcs1QP8AvS8ohsK/sbE4esvmH4jhlhW7+CgiUUww66vg0aTnlSIMA== | Apache-2.0 (wrapper); libjpeg-turbo BSD-style in codec/LICENSE.codec.md |
| @jsquash/png | 3.1.1 | C10pc+0H6j0h8fENOfnGOvkXCmvpSQTDGlfGd0sHphZhPSGTyLjIrHba0FaZZdsKqA/wlmhYicUHb92vfZphaw== | Apache-2.0; Google BSD-3 in codec/LICENSE.codec.md |
| @jsquash/webp | 1.5.0 | KggLoj2MnRSfIqTeKe1EmbljTX2vuV7mh79k89PCL1pyqiDULcPM1L47twxXt0hkb68F70bXiL31MxsuoZtKFw== | Apache-2.0; Google BSD-3 in codec/LICENSE.codec.md |
| @jsquash/resize | 2.1.1 | 0R5UL1ZLHUT+carjVikcE1QfA+kfNQ2YamYyGVRmhfh4zttU5EY3bQBGxPIPtY2xIAw1P4Kgyxm2xrceRw1r2w== | Apache-2.0; codec licences in lib/*/LICENSE.codec.md (squoosh resize Apache-2.0, hqx, magic-kernel MIT) |
| pngjs | 7.0.0 | LKWqWJRhstyYo9pGvgor/ivk2w94eSjE3RGVuzLGlr3NmD8bf7RcYGze1mNdEHRP6TRP6rMuDHk5t44hnTRyow== | MIT |
| wasm-feature-detect | 1.10.1 | +wz9+WpMKgQ7H1tm41nJbFwAvwX4DqY0jNY8Blw5Qe6hHg1yhCJ+AqU0R4lgX7p3pyo8irYIl1+mMNoBwSj2Zg== | Apache-2.0 |

All six tarballs were downloaded with `npm pack` and their sha512 checked
against the published `dist.integrity` before extraction.

## Footprint

The pngjs entry carries the COMPLETE published `lib/` directory (22 files), not
a chosen subset: pngjs uses conditional synchronous/asynchronous requires, and
a subset chosen by hand missed them. All files are unmodified tarball content.

- 73 files, 1,939,053 bytes (about 1.9 MB) as listed in `FILES.sha256`.
- wasm: 1,552,274 bytes; JavaScript: ~380 KB (glue + pngjs).
- Per package on disk: jpeg 528 KB, png 224 KB, webp 904 KB, resize 260 KB,
  pngjs 108 KB, wasm-feature-detect 20 KB.

## Notes for the vendored form

1. Every codec import already lives in `packages/core/src/runtime/imageCodecs.ts`;
   switching to vendored files changes only that file and the export of
   `setImageWasmDir`.
2. `@jsquash/webp/encode.js` imports the bare package `wasm-feature-detect`.
   Both files are carried (see note 6) but not loaded; the SIMD probe is
   inlined in `imageCodecs.ts`, which also selects the matching wasm module.
3. Runtime assets for a bundled host remain seven wasm files
   (mozjpeg_dec, mozjpeg_enc, squoosh_png_bg, webp_dec, webp_enc_simd,
   webp_enc, squoosh_resize_bg). The hqx and magic-kernel wasm files are
   vendored but are never loaded: the normaliser only calls Lanczos3.
4. The CJS bundle still needs `--define:import.meta.url="file:///"` so the
   codec glue's top-level URL construction does not throw; modules are
   preloaded, so the URL is never used.
5. pngjs 7.0.0's published tarball contains `lib/` with mode `drw-r--r--` (no
   execute bit). pnpm installs it today because it fixes modes; the vendored
   copy is committed with directories at 0755 (fixed locally before the move).
6. **Carried but unused, deliberately:** `@jsquash/webp/encode.js` imports the
   bare package `wasm-feature-detect`, which cannot resolve from a vendored
   tree without a nested `node_modules` (gitignored). Rather than modify the
   file, `imageCodecs.ts` imports the vendored codec glue
   (`codec/enc/webp_enc.js` / `webp_enc_simd.js`) together with `meta.js` and
   `utils.js`, and selects SIMD with the inlined probe. That path was checked
   byte-identical against the package wrapper on a test image (same 96 bytes),
   and the full core suite's WebP fixtures match. `webp/encode.js` and the
   vendored `wasm-feature-detect` package therefore stay in the tree, covered by
   the notices, but are never loaded.
7. Each package keeps its own `package.json` in the tree so ESM/CJS scope is
   preserved (jsquash is `type: module`; pngjs is CommonJS).

## Layout

    packages/core/vendor/image-codecs/@jsquash/{jpeg,png,webp,resize}/...
    packages/core/vendor/image-codecs/pngjs/...
    packages/core/vendor/image-codecs/wasm-feature-detect/...

`FILES.sha256` lists every vendored file with its sha256.
