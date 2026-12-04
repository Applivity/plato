/**
 * The terminal's hook process runner (Box 3, 2026-12-04).
 *
 * Core decides what runs and what it is handed; this file is the process
 * primitive only. It spawns exactly the argv `hookShellCommand` builds — never
 * `shell: true` — writes the JSON payload to stdin, and hands the parent
 * environment MERGED with the three names core supplies, so a hook script
 * keeps PATH and everything else the person has. A timeout is a result, not a
 * throw (B-11): core turns it into the notice and the run continues.
 */
import { execFile } from 'node:child_process';
import {
  hookShellCommand,
  type HookProcessRequest,
  type HookProcessResult,
  type HookProcessRunner,
} from '@applivity/plato-core';

/** One hook process. Never rejects: every failure becomes a result. */
export const runHookProcess: HookProcessRunner = (request: HookProcessRequest) =>
  new Promise<HookProcessResult>((resolve) => {
    const shell = hookShellCommand(request.shell, request.command);
    if (shell === null) {
      resolve({
        code: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        spawnError: `${request.shell} is not available`,
      });
      return;
    }
    // The parent environment first, then the three names core added. A hook is
    // an ordinary script: it must see the same PATH the terminal has.
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const [name, value] of Object.entries(request.env)) {
      if (value !== undefined) env[name] = value;
    }
    const child = execFile(
      shell.file,
      shell.args,
      {
        cwd: request.cwd,
        env,
        timeout: request.timeoutMs,
        maxBuffer: 1_000_000,
        ...(shell.windowsHide === undefined ? {} : { windowsHide: shell.windowsHide }),
      },
      (error, stdout, stderr) => {
        const failure = error as (Error & { code?: number | string; killed?: boolean }) | null;
        // The timeout kill leaves no exit code; a normal exit carries one.
        const timedOut =
          failure !== null && failure.killed === true && typeof failure.code !== 'number';
        const spawnError =
          failure === null || timedOut || typeof failure.code === 'number'
            ? undefined
            : failure.message;
        resolve({
          code: failure === null ? 0 : typeof failure.code === 'number' ? failure.code : null,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          timedOut,
          ...(spawnError === undefined ? {} : { spawnError }),
        });
      },
    );
    // A hook that never reads stdin closes the pipe early; that is not an
    // error the person should see, and an unhandled 'error' event would crash.
    child.stdin?.on('error', () => {});
    child.stdin?.end(request.payload);
  });
