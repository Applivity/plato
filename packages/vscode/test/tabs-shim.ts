/**
 * The `vscode` module for the file-link focus tests (D49iv).
 *
 * Everything behaves as the Visual Studio shim does, except the tab-group API
 * and `vscode.open`: `window.tabGroups.all` reads the groups the test seeded
 * on `globalThis.__tabs`, and `commands.executeCommand('vscode.open', uri,
 * options)` is recorded on `globalThis.__opens` instead of opening a file. So
 * a test can prove which group the host chose — the existing tab's group, a
 * regular editor group, never a split beside the chat.
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
import * as shim from '../../vs/host/shim/vscode';

export * from '../../vs/host/shim/vscode';

export const window = Object.create(shim.window) as shim.WindowApi & {
  tabGroups?: unknown;
};

Object.defineProperty(window, 'tabGroups', {
  get(): unknown {
    const s = (globalThis as unknown as { __tabs?: { all?: unknown[] } })
      .__tabs;
    return s === undefined ? { activeTabGroup: { activeTab: undefined } } : s;
  },
  configurable: true,
});

export const commands = Object.create(shim.commands) as typeof shim.commands;

commands.executeCommand = (async (
  id: string,
  ...args: unknown[]
): Promise<unknown> => {
  if (id === 'vscode.open') {
    const s = (globalThis as unknown as { __opens?: unknown[][] }).__opens;
    if (s !== undefined) s.push(args);
    return undefined;
  }
  return await (
    shim.commands.executeCommand as (...a: unknown[]) => Promise<unknown>
  )(id, ...args);
}) as typeof shim.commands.executeCommand;
