import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ATTACHMENT_STORE_MAX_AGE_MS } from '@applivity/plato-core';
import type { ChatProvider, TurnResponse } from '@applivity/plato-core';
import { sweepAttachmentStoreOnce } from '../src/attachments.js';
import type { PlatoConfig } from '../src/config.js';
import { executeTask, type RunSink } from '../src/host.js';

/**
 * The store's housekeeping (2026-12-01). The terminal writes every normalised
 * image into `<plato home>/attachments/<project key>`; these tests pin the one
 * sweep it runs at startup.
 */
const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function storedFile(home: string, name: string, ageMs: number): string {
  const dir = join(home, 'attachments', 'abc12345');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, 'copy');
  const at = new Date(Date.now() - ageMs);
  utimesSync(path, at, at);
  return path;
}

const OLD = ATTACHMENT_STORE_MAX_AGE_MS + 24 * 60 * 60 * 1000;
const FRESH = 60 * 1000;

describe('sweeping the attachment store at startup', () => {
  it('removes an old file under a project key, and keeps a fresh one', async () => {
    const home = tempDir('plato-store-sweep-');
    const old = storedFile(home, `${'a'.repeat(64)}.png`, OLD);
    const fresh = storedFile(home, `${'b'.repeat(64)}.png`, FRESH);

    await sweepAttachmentStoreOnce(home);

    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  it('runs the sweep when the first run starts', async () => {
    const home = tempDir('plato-store-sweep-');
    const old = storedFile(home, `${'d'.repeat(64)}.png`, OLD);
    const root = tempDir('plato-store-root-');
    const config: PlatoConfig = {
      connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
      model: 'stub:test-model',
      team: 'solo',
      mode: 'edit',
      reasoning: 'off',
      compactionThreshold: 0.8,
      respectGitignore: false,
    };
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: 'Reply.' }],
          usage: { inputTokens: 5, outputTokens: 2 },
          stopReason: 'stop',
        };
      },
    };
    const sink: RunSink = {
      textDelta: () => {},
      textCommitted: () => {},
      tool: () => {},
      approve: async () => true,
      askUser: async () => [],
      stuck: async () => ({ action: 'stop' }),
      reveal: async () => false,
      notice: () => {},
    };
    await executeTask(
      {
        root,
        task: 'say ok',
        mode: 'auto',
        config,
        env: {
          PLATO_HOME: home,
          PLATO_DISABLE_KEYRING: '1',
          PLATO_KEY_STUB: 'sk-test',
        },
        provider,
        fetchImpl: (async () => {
          throw new Error('offline');
        }) as unknown as typeof fetch,
      },
      sink,
    );
    // The sweep is fire-and-forget, so wait for the housekeeping to land.
    for (let attempt = 0; attempt < 50 && existsSync(old); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(existsSync(old)).toBe(false);
  });

  it('sweeps one home once per process', async () => {
    const home = tempDir('plato-store-sweep-');
    await sweepAttachmentStoreOnce(home);

    // A file that arrives after the sweep is left for the next process.
    const late = storedFile(home, `${'c'.repeat(64)}.png`, OLD);
    await sweepAttachmentStoreOnce(home);

    expect(existsSync(late)).toBe(true);
  });
});
