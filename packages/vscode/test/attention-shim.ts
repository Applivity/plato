/**
 * The `vscode` module for the attention-toast tests (D49ih).
 *
 * Everything behaves as the Visual Studio shim does, except the pieces a
 * VS Code window reports and the host cannot see through the plain shim:
 * whether the chat panel is the active tab, whether the window is focused,
 * the window's notification (recorded, answered with the queued action), and
 * the panel's reveal count. The test seeds them on `globalThis.__attention`.
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
import * as shim from '../../vs/host/shim/vscode';

export * from '../../vs/host/shim/vscode';

export interface AttentionState {
  active: boolean;
  focused: boolean;
  host: 'vscode' | 'vs';
  notices: Array<{ message: string; actions: unknown[] }>;
  reveals: number;
  /** For each reveal, how many notices had been shown at that moment. */
  revealsAfter: number[];
  answer: string | undefined;
}

function state(): AttentionState | undefined {
  return (globalThis as unknown as { __attention?: AttentionState }).__attention;
}

export const window = Object.create(shim.window) as shim.WindowApi & {
  state?: { readonly focused: boolean };
};

// VS Code's window.state.focused, read live.
window.state = {
  get focused(): boolean {
    const a = state();
    return a === undefined ? true : a.focused;
  },
};

// The VS Code notification: recorded, and answered with the queued action.
window.showInformationMessage = (
  message: string,
  ...actions: unknown[]
): Promise<string | undefined> => {
  const a = state();
  if (a === undefined) {
    return Promise.resolve(undefined);
  }
  a.notices.push({ message, actions });
  return Promise.resolve(a.answer);
};

window.createWebviewPanel = (...args: Parameters<shim.WindowApi['createWebviewPanel']>) => {
  const real = shim.window.createWebviewPanel(...args);
  const wrapper = Object.create(real) as shim.WebviewPanel;
  Object.defineProperty(wrapper, 'active', {
    get(): boolean {
      const a = state();
      return a === undefined ? real.active : a.active;
    },
    configurable: true,
  });
  wrapper.reveal = (viewColumn?: number, preserveFocus?: boolean): void => {
    const a = state();
    if (a !== undefined) {
      a.reveals += 1;
      a.revealsAfter.push(a.notices.length);
    }
    real.reveal(viewColumn, preserveFocus);
  };
  wrapper.onDidDispose = real.onDidDispose.bind(real);
  return wrapper;
};

// hostCapabilities reads ctx.capabilities.host; the test chooses the shell.
export function __createContext(): unknown {
  const c = shim.__createContext() as { capabilities: Record<string, unknown> };
  const a = state();
  if (a !== undefined && a.host === 'vscode') {
    c.capabilities = { ...shim.__capabilities, host: 'vscode' };
  }
  return c;
}
