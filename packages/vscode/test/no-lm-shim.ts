/**
 * The `vscode` module for a host WITHOUT a Language Model API (2026-12-15).
 *
 * The Visual Studio shim gained `vscode.lm` for the Copilot prototype
 * (commit c75bd0c), so the plain shim is no longer a host without one. The
 * guard-rail tests still need that host: bundle the same shim with `lm`
 * removed.
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
export * from '../../vs/host/shim/vscode';
export const lm = undefined;
