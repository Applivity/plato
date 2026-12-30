/**
 * The `vscode` module for the Protected-files picker tests (D49iu).
 *
 * Everything behaves as the Visual Studio shim does, except
 * `window.showOpenDialog`: it answers with the paths the test queued on
 * `globalThis.__openDialog` and records each call's options, so a test can
 * prove the dialog opened at the workspace root and that the host stored the
 * workspace-relative path (or refused a file outside the workspace).
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
import * as shim from '../../vs/host/shim/vscode';

export * from '../../vs/host/shim/vscode';

export interface OpenDialogState {
  /** Paths the next dialog answers with; undefined is Cancel. */
  answer: string[] | undefined;
  calls: unknown[];
}

function state(): OpenDialogState | undefined {
  return (globalThis as unknown as { __openDialog?: OpenDialogState })
    .__openDialog;
}

export const window = Object.create(shim.window) as shim.WindowApi;

window.showOpenDialog = async (
  options?: unknown,
): Promise<shim.Uri[] | undefined> => {
  const s = state();
  if (s === undefined) return undefined;
  s.calls.push(options);
  return s.answer?.map((p) => shim.Uri.file(p));
};
