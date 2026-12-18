/**
 * The `vscode` module for the keep-state dispose tests (2026-12-18).
 *
 * Everything behaves exactly as the Visual Studio shim does, except that the
 * panel it creates exposes the real dispose contract to the test:
 * `disposeAsync(keepState = false)` takes a boolean and calls every
 * `onDidDispose` listener with `{ keepState }`, and `dispose()` is
 * `disposeAsync(false)`. The real Visual Studio shell passes `keepState = true`
 * when the IDE shuts the window down. This shim awaits the listeners' promises,
 * the same way the real shim does on shutdown.
 *
 * The Visual Studio shim itself is not edited: this file wraps its
 * `window.createWebviewPanel`, `__panel` and `__receive`.
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
import * as shim from '../../vs/host/shim/vscode';

export * from '../../vs/host/shim/vscode';

type DisposeEvent = { keepState?: boolean };
type DisposeListener = (event?: DisposeEvent) => void | Promise<void>;

interface WrappedPanel {
  webview: shim.WebviewPanel['webview'];
  title: string;
  readonly active: boolean;
  reveal(viewColumn?: number, preserveFocus?: boolean): void;
  onDidDispose(listener: DisposeListener): { dispose(): void };
  dispose(): void;
  disposeAsync(keepState?: boolean): Promise<void>;
}

let current: WrappedPanel | null = null;
let currentReal: { receiveMessage?(msg: unknown): void } | null = null;
let transport: shim.ShimConfig['transport'] | undefined;

export function __configure(config: shim.ShimConfig): void {
  transport = config.transport;
  shim.__configure(config);
}

export const window = Object.create(shim.window) as shim.WindowApi;

window.createWebviewPanel = (
  viewType: string,
  title: string,
  viewColumn: number,
  options: unknown,
): shim.WebviewPanel => {
  const real = shim.window.createWebviewPanel(viewType, title, viewColumn, options);
  const listeners = new Set<DisposeListener>();
  let disposal: Promise<void> | null = null;
  const wrapper: WrappedPanel = {
    get webview() {
      return real.webview;
    },
    get title() {
      return real.title;
    },
    set title(value: string) {
      real.title = value;
    },
    get active() {
      return real.active;
    },
    reveal(viewColumn?: number, preserveFocus?: boolean): void {
      real.reveal(viewColumn, preserveFocus);
    },
    onDidDispose(listener: DisposeListener) {
      listeners.add(listener);
      return {
        dispose() {
          listeners.delete(listener);
        },
      };
    },
    dispose(): void {
      void wrapper.disposeAsync(false);
    },
    disposeAsync(keepState = false): Promise<void> {
      disposal ??= (async () => {
        const event: DisposeEvent = { keepState };
        const results = [...listeners].map((listener) => listener(event));
        listeners.clear();
        await Promise.all(results.map((result) => Promise.resolve(result)));
        transport?.disposed();
      })();
      return disposal;
    },
  };
  current = wrapper;
  currentReal = real as unknown as { receiveMessage?(msg: unknown): void };
  return wrapper as unknown as shim.WebviewPanel;
};

export function __panel(): unknown {
  return current;
}

export function __receive(msg: unknown): void {
  currentReal?.receiveMessage?.(msg);
}
