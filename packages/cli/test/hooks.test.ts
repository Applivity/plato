import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HookProcessRequest } from '@applivity/plato-core';
import { runHookProcess } from '../src/hooks.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'plato-cli-hooks-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The runner spawns /bin/bash; the Windows argv is core's, not this file's.
describe.skipIf(process.platform === 'win32')('the hook process runner', () => {
  function request(command: string, extra: Partial<HookProcessRequest> = {}): HookProcessRequest {
    const cwd = tempDir();
    return {
      event: 'PostToolUse',
      command,
      shell: 'bash',
      cwd,
      env: {
        CLAUDE_SKILL_DIR: '/skill',
        CLAUDE_PROJECT_DIR: cwd,
        PLATO_RUN_ID: 'run-1',
      },
      payload: '{"a":1}',
      timeoutMs: 5000,
      ...extra,
    };
  }

  it('writes the payload to stdin and merges the three names into the environment', async () => {
    const result = await runHookProcess(
      request('cat; printf "|%s|%s" "$PLATO_RUN_ID" "$CLAUDE_SKILL_DIR"'),
    );
    expect(result).toEqual({
      code: 0,
      stdout: '{"a":1}|run-1|/skill',
      stderr: '',
      timedOut: false,
    });
  });

  it('keeps the parent environment, so a script still has PATH', async () => {
    const result = await runHookProcess(request('printf "%s" "$PATH"'));
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(process.env['PATH'] ?? '');
    expect(result.stdout.length).toBeGreaterThan(0);
  });

  it('passes the exit code through', async () => {
    const result = await runHookProcess(request('printf reason >&2; exit 2'));
    expect(result.code).toBe(2);
    expect(result.stderr).toBe('reason');
    expect(result.timedOut).toBe(false);
  });

  it('reports a timeout as a result, not a throw', async () => {
    const result = await runHookProcess(request('sleep 5', { timeoutMs: 500 }));
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
  });
});
