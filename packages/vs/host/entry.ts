/**
 * M1 entry: start the existing VS Code host against the shim.
 *
 * The extension source is imported unchanged from its compiled output. The
 * esbuild alias in `esbuild.mjs` replaces its `vscode` import with the shim.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
// The same compiled core the shared host requires. The VS package has no
// runtime dependencies of its own; the relative path keeps it that way.
import { setImageWasmDir } from '../../core/dist/src/index.js';
import { activate } from '../../vscode/out/extension.js';
import * as vscode from 'vscode';
import type { ShimConfig } from './shim/vscode.ts';

/**
 * Where the codec wasm files are, relative to this bundle (image round,
 * 2026-12-01). `packages/vs/esbuild.mjs` puts them in `dist/wasm`; the VSIX
 * puts the bundle at `sidecar/plato-host.cjs` and the same files at
 * `sidecar/dist/wasm`. The shim's `extensionPath` is the open solution, not
 * either directory, so it cannot name them.
 */
function wasmDirectory(): string {
  const packaged = join(__dirname, 'dist', 'wasm');
  return existsSync(packaged) ? packaged : join(__dirname, 'wasm');
}

export interface StartedHost {
  ctx: unknown;
  execute(id: string, ...args: unknown[]): Promise<unknown>;
  panel(): unknown;
  receive(msg: unknown): void;
  /**
   * 2026-12-07: the Visual Studio shell's editor selection, presented to the
   * shared command as `vscode.window.activeTextEditor` for one invocation.
   */
  setSelection(selection: vscode.StagedSelection | null): void;
}

export function start(config: ShimConfig): StartedHost {
  vscode.__configure(config);
  const ctx = vscode.__createContext();
  activate(ctx);
  // After activate: the shared host points the codecs at its own extension
  // directory, which in VS is the solution root. This call must run second to
  // win, and before the first image can be attached.
  setImageWasmDir(wasmDirectory());
  return {
    ctx,
    execute: (id: string, ...args: unknown[]) =>
      vscode.commands.executeCommand(id, ...args),
    panel: () => vscode.__panel(),
    receive: (msg: unknown) => vscode.__receive(msg),
    setSelection: (selection) => vscode.__setStagedSelection(selection),
  };
}

export { activate };
