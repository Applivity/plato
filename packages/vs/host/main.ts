/**
 * M2 sidecar entry: newline-delimited JSON over stdio.
 *
 * The host (the Visual Studio VSIX) starts `node.exe plato-host.cjs` and
 * speaks the protocol in `protocol.ts`. The existing IDE host runs unchanged
 * behind the shim; this file only moves HTML, page messages, UI requests, and
 * credentials between the two processes.
 */
import './silence.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { start, type StartedHost } from './entry.ts';
import { invokeToolCallback } from './copilot-live.ts';
import {
  isResponse,
  timeoutFor,
  type InitParams,
  type RpcMessage,
  type RpcResponse,
} from './protocol.ts';
import type {
  SecretStorageLike,
  ShimTransport,
  StagedSelection,
} from './shim/vscode.ts';
import { __setRoot, __setPanelVisible } from './shim/vscode.ts';

/**
 * D49jw: the shell's solution.changed request. The shim's workspace folders
 * follow the new root and the shared host reads the root fresh at each run
 * start (the Environment paragraph and the project's PLATO.md follow it).
 * Exported so a test can drive the root change through the sidecar's own
 * handler.
 */
export function applySolutionChanged(root: unknown): void {
  if (typeof root === 'string') {
    // 2026-12-09: an empty root is no folder. The shim clears its
    // workspace folders, so the shared host answers a send or an attach
    // with the missing-folder notice instead of acting on a closed
    // solution's folder.
    __setRoot(root);
  }
}

/* -------------------------------------------------------------- transport */

let nextRequestId = 1;
const pending = new Map<
  number,
  {
    resolve(value: unknown): void;
    reject(error: Error): void;
    timer: NodeJS.Timeout | null;
  }
>();

let output: Promise<void> = Promise.resolve();

function send(message: RpcMessage): void {
  const line = `${JSON.stringify(message)}\n`;
  output = output.then(
    () =>
      new Promise<void>((resolve) => {
        process.stdout.write(line, () => resolve());
      }),
  );
}

function notify(method: string, params: Record<string, unknown> = {}): void {
  send({ method, params });
}

function request(
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const id = nextRequestId;
  nextRequestId += 1;
  send({ id, method, params });
  return new Promise<unknown>((resolve, reject) => {
    const timeout = timeoutFor(method);
    const timer =
      timeout > 0
        ? setTimeout(() => {
            pending.delete(id);
            reject(new Error(`${method} timed out after ${timeout} ms`));
          }, timeout)
        : null;
    pending.set(id, { resolve, reject, timer });
  });
}

function log(level: 'info' | 'warn' | 'error', message: string): void {
  notify('log', { level, message });
  if (level !== 'info') {
    console.error(`[plato-host] ${level}: ${message}`);
  }
}

function fail(code: number | string, message: string): never {
  throw Object.assign(new Error(message), { code });
}

/**
 * 2026-12-07: the shell's captured editor selection, or null when the command
 * carries none. A malformed value is a protocol error, not a silent no-op —
 * the shared command would otherwise refuse with "select some text".
 */
function stagedSelectionFrom(raw: unknown): StagedSelection | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'object') {
    fail(-32602, 'command.selection must be an object');
  }
  const s = raw as Record<string, unknown>;
  const path = s['path'];
  const body = s['body'];
  const startLine = s['startLine'];
  const endLine = s['endLine'];
  const startCharacter = s['startCharacter'];
  const endCharacter = s['endCharacter'];
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    typeof body !== 'string' ||
    !Number.isInteger(startLine) ||
    !Number.isInteger(endLine) ||
    !Number.isInteger(startCharacter) ||
    !Number.isInteger(endCharacter) ||
    (startLine as number) < 0 ||
    (endLine as number) < (startLine as number)
  ) {
    fail(-32602, 'command.selection is not a selection');
  }
  return {
    path,
    startLine: startLine as number,
    endLine: endLine as number,
    startCharacter: startCharacter as number,
    endCharacter: endCharacter as number,
    body,
  };
}

const transport: ShimTransport = {
  setHtml(html: string): void {
    notify('webview.html', { html });
  },
  post(message: unknown): void {
    notify('webview.post', { message });
  },
  reveal(): void {
    notify('panel.reveal');
  },
  attention(message: string): void {
    // D49ik: an approval or question card is waiting while the pane is not
    // on screen; the shell flashes and says so.
    notify('panel.attention', { message });
  },
  disposed(): void {
    notify('panel.disposed');
  },
  async request(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<unknown> {
    return await request(method, params);
  },
};

const secretStore: SecretStorageLike = {
  async get(key: string): Promise<string | undefined> {
    const result = (await request('secrets.get', { key })) as
      | { value?: unknown }
      | undefined;
    return typeof result?.value === 'string' ? result.value : undefined;
  },
  async store(key: string, value: string): Promise<void> {
    await request('secrets.store', { key, value });
  },
  async delete(key: string): Promise<void> {
    await request('secrets.delete', { key });
  },
};

/* ----------------------------------------------------------------- state */

let host: StartedHost | null = null;
let stopping = false;

function projectKey(root: string): string {
  return createHash('sha1').update(root).digest('hex').slice(0, 8);
}

function readSettings(file: string): Record<string, unknown> {
  try {
    // A BOM is legal in a UTF-8 file and some editors write one. JSON.parse
    // rejects it, so strip it before parsing.
    const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log('warn', `settings could not be read (${file}): ${String(error)}`);
    }
    return {};
  }
}

function init(params: Record<string, unknown>): unknown {
  const root = params['root'];
  const settingsPath = params['settingsPath'];
  const stateDir = params['stateDir'];
  if (typeof root !== 'string' || root.length === 0) {
    fail(-32602, 'init.root is required');
  }
  if (typeof settingsPath !== 'string' || settingsPath.length === 0) {
    fail(-32602, 'init.settingsPath is required');
  }
  if (typeof stateDir !== 'string' || stateDir.length === 0) {
    fail(-32602, 'init.stateDir is required');
  }
  const workspaceStateFile =
    typeof params['workspaceStateFile'] === 'string'
      ? params['workspaceStateFile']
      : join(stateDir, 'workspace-state', `${projectKey(root)}.json`);
  const sharedStateFile =
    typeof params['sharedStateFile'] === 'string'
      ? params['sharedStateFile']
      : undefined;

  const settings = readSettings(settingsPath);
  host = start({
    root,
    stateDir,
    settings,
    secrets: {},
    secretStore,
    workspaceStateFile,
    sharedStateFile,
    transport,
  });
  log('info', `sidecar started for ${root} (${String(params['version'] ?? '')})`);
  return { ok: true };
}

/* -------------------------------------------------------------- handlers */

async function handleRequest(message: {
  id?: number;
  method: string;
  params?: Record<string, unknown>;
}): Promise<void> {
  const { id, method } = message;
  const params = message.params ?? {};

  try {
    let result: unknown = undefined;
    switch (method) {
      case 'init':
        result = init(params);
        break;
      case 'command': {
        if (host === null) {
          fail(-32000, 'not initialized');
        }
        const command = params['command'];
        if (typeof command !== 'string') {
          fail(-32602, 'command.command is required');
        }
        const args = Array.isArray(params['args']) ? params['args'] : [];
        // 2026-12-07: "Plato: Add to Chat" reads its selection from the shell.
        // The shape is checked here because the shared command trusts it: the
        // shell read it from the real text buffer a moment ago.
        const staged = stagedSelectionFrom(params['selection']);
        if (staged !== null) {
          host.setSelection(staged);
        }
        try {
          result = await host.execute(command, ...args);
        } finally {
          if (staged !== null) {
            host.setSelection(null);
          }
        }
        break;
      }
      case 'webview.message': {
        if (host === null) {
          fail(-32000, 'not initialized');
        }
        host.receive(params['message']);
        result = { ok: true };
        break;
      }
      case 'theme.changed':
        // Visual Studio colors are applied by the C# shell as CSS variables.
        result = { ok: true };
        break;
      case 'panel.close': {
        // The tool window was closed. Disposing the panel stops the run, as
        // closing the chat tab does in the VS Code host. The response is sent
        // only after the run has unwound and the chat has been archived, so
        // the shell can stop the process without cutting its own archive short.
        // An explicit close keeps the tab keys only when it asks (keepState
        // true); the default is a normal close that clears them. The shell's
        // IDE-shutdown path passes true so the next launch restores the
        // conversation.
        const keepState = params['keepState'] === true;
        const panel = host?.panel() as {
          disposeAsync?: (keepState?: boolean) => Promise<void>;
          dispose?: () => void;
        } | null;
        if (panel?.disposeAsync) {
          await panel.disposeAsync(keepState);
        } else {
          panel?.dispose?.();
        }
        result = { ok: true };
        break;
      }
      case 'panel.visible': {
        // D49ik: the shell reports whether this pane is the tab on screen.
        // The shim's panel answers `active` from it, so the shared host's
        // attention check can reach panel.notifyAttention for a hidden tab.
        __setPanelVisible(params['visible'] === true);
        result = { ok: true };
        break;
      }
      case 'solution.changed': {
        applySolutionChanged(params['root']);
        result = { ok: true };
        break;
      }
      case 'copilot.tool.invoke': {
        // The C# bridge runs a tool call from inside a Copilot turn. The
        // requestId names the send that declared the tool, whose live
        // callback is the shared provider's invokeTool runner.
        const requestId = params['requestId'];
        const name = params['name'];
        if (typeof requestId !== 'string' || typeof name !== 'string') {
          fail(-32602, 'copilot.tool.invoke: requestId and name are required');
        }
        try {
          result = await invokeToolCallback(requestId, name, params['args']);
        } catch (error) {
          // A rejected callback (cancel or tool failure) must still leave the
          // model a sentence to read; it becomes an error tool result.
          const reason = error instanceof Error ? error.message : String(error);
          log('warn', `copilot.tool.invoke ${name} failed: ${reason}`);
          result = { output: 'Tool error: ' + reason };
        }
        break;
      }
      case 'shutdown':
        if (typeof id === 'number') {
          send({ id, result: { ok: true } });
        }
        await shutdown();
        return;
      default:
        fail(-32601, `unknown method: ${method}`);
    }
    if (typeof id === 'number') {
      send({ id, result });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log('error', `${method}: ${reason}`);
    if (typeof id === 'number') {
      send({
        id,
        error: {
          code:
            typeof error === 'object' && error !== null && 'code' in error
              ? ((error as { code: number | string }).code as number | string)
              : -32603,
          message: reason,
        },
      });
    }
  }
}

async function shutdown(): Promise<void> {
  if (stopping) {
    return;
  }
  stopping = true;
  try {
    const panel = host?.panel() as {
      disposeAsync?: (keepState?: boolean) => Promise<void>;
      dispose?: () => void;
    } | null;
    if (panel?.disposeAsync) {
      // stdin close, SIGTERM and the RPC shutdown keep the tab state: only an
      // explicit close clears it.
      await panel.disposeAsync(true);
    } else {
      panel?.dispose?.();
    }
  } catch (error) {
    console.error(`[plato-host] shutdown: ${String(error)}`);
  }
  await output;
  // Let the response flush before the process leaves.
  setTimeout(() => process.exit(0), 20);
}

function handleLine(line: string): void {
  const text = line.trim();
  if (text.length === 0) {
    return;
  }
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch (error) {
    log('warn', `discarded a line that is not JSON: ${String(error)}`);
    return;
  }
  if (message === null || typeof message !== 'object') {
    log('warn', 'discarded a message that is not an object');
    return;
  }

  if (isResponse(message as RpcMessage)) {
    const response = message as RpcResponse;
    const waiter = pending.get(response.id);
    if (waiter === undefined) {
      log('warn', `response for an unknown request id: ${response.id}`);
      return;
    }
    pending.delete(response.id);
    if (waiter.timer !== null) {
      clearTimeout(waiter.timer);
    }
    if (response.error !== undefined) {
      waiter.reject(new Error(response.error.message));
    } else {
      waiter.resolve(response.result);
    }
    return;
  }

  const request = message as {
    id?: number;
    method?: unknown;
    params?: Record<string, unknown>;
  };
  if (typeof request.method !== 'string') {
    log('warn', 'discarded a message with no method');
    return;
  }
  void handleRequest({
    id: typeof request.id === 'number' ? request.id : undefined,
    method: request.method,
    params: request.params,
  });
}

/* --------------------------------------------------------------- process */

function main(): void {
  const input = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });
  input.on('line', handleLine);
  input.on('close', () => {
    void shutdown();
  });
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') {
      console.error(`[plato-host] stdout: ${String(error)}`);
    }
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
  process.on('SIGINT', () => {
    void shutdown();
  });
  // A timed-out dialog or a stray rejection must not stop the agent. The
  // shim already turns a failed UI request into "no answer"; this is the
  // last line of defence for anything else.
  process.on('unhandledRejection', (reason) => {
    log('error', `unhandled rejection: ${String(reason)}`);
  });
}

if (require.main === module) {
  main();
}

export { start };
export type { StartedHost };
export type { InitParams };
export {
  WorkspaceMemento,
  __setSharedWriteHook,
  __configure,
  lm,
  LanguageModelChatMessage,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
  LanguageModelToolResultPart,
  LanguageModelDataPart,
  LanguageModelError,
  CancellationTokenSource,
  LanguageModelChatToolMode,
} from './shim/vscode.ts';
export { invokeToolCallback } from './copilot-live.ts';
export { timeoutFor } from './protocol.ts';
