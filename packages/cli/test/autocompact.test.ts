import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatProvider, TurnResponse } from '@applivity/plato-core';
import {
  AUTOCOMPACT_INVALID,
  AUTOCOMPACT_PENDING,
  autocompactNotice,
  parseAutocompact,
} from '../src/autocompact.js';
import { loadConfig, type PlatoConfig } from '../src/config.js';
import { Session } from '../src/session.js';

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

function environment(): Record<string, string> {
  const dir = tempDir('plato-cli-autocompact-state-');
  return {
    PLATO_CONFIG_DIR: join(dir, 'config'),
    PLATO_DATA_DIR: join(dir, 'data'),
    PLATO_HOME: join(dir, 'home'),
    PLATO_DISABLE_KEYRING: '1',
  };
}

function config(overrides: Partial<PlatoConfig> = {}): PlatoConfig {
  return {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode: 'edit',
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
    ...overrides,
  };
}

const offline = (async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

function doneProvider(): ChatProvider {
  return {
    id: 'openai',
    async completeTurn(): Promise<TurnResponse> {
      return {
        content: [{ type: 'text', text: 'Done.' }],
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'stop',
      };
    },
  };
}

function noticeTexts(active: Session): string[] {
  return active
    .getSnapshot()
    .rows.filter((row) => row.kind === 'notice')
    .map((row) => row.text);
}

function errorTexts(active: Session): string[] {
  return active
    .getSnapshot()
    .rows.filter((row) => row.kind === 'error')
    .map((row) => row.text);
}

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function activeSession(
  options: { env?: Record<string, string>; threshold?: number; provider?: ChatProvider } = {},
): { active: Session; env: Record<string, string> } {
  const env = options.env ?? environment();
  const active = new Session({
    root: tempDir('plato-cli-autocompact-root-'),
    config: config(
      options.threshold === undefined ? {} : { compactionThreshold: options.threshold },
    ),
    env,
    provider: options.provider ?? doneProvider(),
    fetchImpl: offline,
  });
  return { active, env };
}

describe('/autocompact', () => {
  it('takes a whole percentage from 50 to 95, and no argument is the 80% default', () => {
    expect(parseAutocompact('')).toBe(0.8);
    expect(parseAutocompact('   ')).toBe(0.8);
    expect(parseAutocompact('50')).toBe(0.5);
    expect(parseAutocompact('95')).toBe(0.95);
    expect(parseAutocompact('70')).toBe(0.7);
    expect(parseAutocompact(' 70 ')).toBe(0.7);
    for (let percent = 50; percent <= 95; percent += 1) {
      const threshold = parseAutocompact(String(percent));
      expect(threshold).not.toBeNull();
      expect(autocompactNotice(threshold ?? 0)).toBe(`Auto-compaction set to ${percent}%.`);
    }
  });

  it('refuses out-of-range values, fractions and words', () => {
    for (const bad of [
      '49',
      '96',
      '100',
      '40',
      '0',
      '-70',
      '+70',
      '70.5',
      '70%',
      '70 80',
      '1e2',
      '0x46',
      'seventy',
      '70abc',
    ]) {
      expect(parseAutocompact(bad)).toBeNull();
    }
  });

  it('states the value in the notice, and that a mid-run change waits for the run end', () => {
    expect(autocompactNotice(0.8)).toBe('Auto-compaction set to 80%.');
    expect(autocompactNotice(0.7)).toBe('Auto-compaction set to 70%.');
    expect(autocompactNotice(0.7, true)).toBe(
      'Auto-compaction set to 70%. Applies when this run ends.',
    );
  });

  it('with no argument sets 80%, saves it, and says so', async () => {
    const { active, env } = activeSession({ threshold: 0.95 });
    expect(await active.handleCommand('/autocompact')).toBe('handled');
    expect(noticeTexts(active)).toContain('Auto-compaction set to 80%.');
    expect(loadConfig(env).compactionThreshold).toBe(0.8);
  });

  it('sets the threshold, saves it, and reads back the stored value', async () => {
    const { active, env } = activeSession();
    expect(await active.handleCommand('/autocompact 70')).toBe('handled');
    expect(noticeTexts(active)).toContain('Auto-compaction set to 70%.');
    expect(loadConfig(env).compactionThreshold).toBe(0.7);

    expect(await active.handleCommand('/autocompact 50')).toBe('handled');
    expect(loadConfig(env).compactionThreshold).toBe(0.5);
    expect(await active.handleCommand('/autocompact 95')).toBe('handled');
    expect(loadConfig(env).compactionThreshold).toBe(0.95);
    expect(errorTexts(active)).toEqual([]);
  });

  it('refuses a bad value with one sentence, and changes nothing', async () => {
    const { active, env } = activeSession();
    await active.handleCommand('/autocompact 70');
    const noticesBefore = noticeTexts(active).length;

    for (const bad of ['49', '96', '100', '40', 'seventy', '70.5']) {
      await active.handleCommand(`/autocompact ${bad}`);
    }
    expect(errorTexts(active)).toEqual([
      AUTOCOMPACT_INVALID,
      AUTOCOMPACT_INVALID,
      AUTOCOMPACT_INVALID,
      AUTOCOMPACT_INVALID,
      AUTOCOMPACT_INVALID,
      AUTOCOMPACT_INVALID,
    ]);
    expect(noticeTexts(active)).toHaveLength(noticesBefore);
    expect(loadConfig(env).compactionThreshold).toBe(0.7);
  });

  it('is allowed mid-run and says the change applies when the run ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = false;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        started = true;
        await gate;
        return {
          content: [{ type: 'text', text: 'Done.' }],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'stop',
        };
      },
    };
    const { active, env } = activeSession({ provider });
    const running = active.submit('do the work');
    await waitUntil(() => started, 'the run to start');

    expect(await active.handleCommand('/autocompact 70')).toBe('handled');
    expect(noticeTexts(active)).toContain(`Auto-compaction set to 70%. ${AUTOCOMPACT_PENDING}`);
    expect(errorTexts(active)).toEqual([]);
    expect(loadConfig(env).compactionThreshold).toBe(0.7);

    release();
    await running;
    expect(loadConfig(env).compactionThreshold).toBe(0.7);
  });

  it('is listed in /help and in the menu, apart from /compact', async () => {
    const { active } = activeSession();
    await active.handleCommand('/help');
    const help = active.getSnapshot().rows.at(-1)?.text ?? '';
    expect(help).toContain('/autocompact');
    expect(help).toContain('Set when auto-compaction starts (50–95%; alone, 80%)');
    // The dispatcher matches the whole name: /autocompact is not a /compact.
    await active.handleCommand('/autocompact 70');
    expect(active.log.some((row) => row.k === 'compact')).toBe(false);
  });
});
