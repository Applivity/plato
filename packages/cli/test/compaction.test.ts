import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';import {
  DEFAULT_CONTEXT_WINDOW,
  planRequest,
  type ChatProvider,
  type TurnRequest,
  type TurnResponse,
} from '@applivity/plato-core';
import {
  foldConversation,
  foldNotice,
  requestHistory,
  resolveContextWindow,
  resolveContextWindowInfo,
  type ChatRow,
} from '../src/compaction.js';

/**
 * The fold rules through the CLI's own path. The thresholds here are tiny on
 * purpose: a real window would need hundreds of kilobytes of conversation to
 * cross a line that is arithmetic, not behaviour.
 */
function longRows(count: number, length = 2000): ChatRow[] {
  const rows: ChatRow[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      k: 'msg',
      cls: index % 2 === 0 ? 'you' : 'bot',
      text: `message ${index} ${'x'.repeat(length)}`,
    });
  }
  return rows;
}

function summaryProvider(calls: TurnRequest[], text = 'The summary.'): ChatProvider {
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      calls.push(request);
      return {
        content: [{ type: 'text', text }],
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'stop',
      };
    },
  };
}

describe('conversation fold', () => {
  it('folds only once the history reaches the threshold, and keeps a quarter of the window', async () => {
    const below = longRows(2);
    const silent: TurnRequest[] = [];
    const notYet = await foldConversation({
      rows: below,
      provider: summaryProvider(silent),
      model: 'stub:test-model',
      maxContext: 4000,
      threshold: 0.5,
      cause: 'auto',
    });
    expect(notYet.folded).toBe(false);
    expect(notYet.notice).toBeNull();
    expect(silent).toHaveLength(0);

    const rows = longRows(4);
    const calls: TurnRequest[] = [];
    const outcome = await foldConversation({
      rows,
      provider: summaryProvider(calls),
      model: 'stub:test-model',
      maxContext: 4000,
      threshold: 0.5,
      cause: 'auto',
    });

    expect(outcome.folded).toBe(true);
    expect(calls).toHaveLength(1);
    // The summary asks for the OLDER exchange only: the keep budget is a
    // quarter of the window, and the newest exchange is the floor.
    const prompt = JSON.stringify(calls[0]);
    expect(prompt).toContain('message 0');
    expect(prompt).toContain('message 1');
    expect(prompt).not.toContain('message 3');

    // Nothing is removed: the four originals are still there, plus the summary
    // written at the cut.
    expect(outcome.rows).toHaveLength(5);
    const summaryAt = outcome.rows.findIndex((row) => row.k === 'compact');
    expect(summaryAt).toBe(2);
    expect(outcome.rows.filter((row) => row.k === 'msg')).toHaveLength(4);
    expect(outcome.notice).toContain('reached 50%');
    expect(outcome.notice).toContain('Nothing was removed from the transcript.');

    // The next request is the summary plus the kept tail, not the flat history.
    const next = planRequest(outcome.rows).turns;
    expect(next[0]?.text).toContain('[Summary of the earlier conversation]');
    expect(next[0]?.text).toContain('The summary.');
    expect(next).toHaveLength(3);
    expect(next[1]?.text).toContain('message 2');
    expect(next[2]?.text).toContain('message 3');
  });

  it('a manual fold says the user asked, and does nothing when every message fits', async () => {
    const small = await foldConversation({
      rows: longRows(2),
      provider: summaryProvider([]),
      model: 'stub:test-model',
      maxContext: 4000,
      threshold: 0.8,
      cause: 'manual',
    });
    expect(small.folded).toBe(false);
    expect(small.notice).toBeNull();
    expect(small.share).toBe(25);

    const calls: TurnRequest[] = [];
    const folded = await foldConversation({
      rows: longRows(4),
      provider: summaryProvider(calls),
      model: 'stub:test-model',
      maxContext: 4000,
      threshold: 0.8,
      cause: 'manual',
    });
    expect(folded.folded).toBe(true);
    expect(folded.notice).toBe(
      'Summary added for 2 earlier messages, as you asked. ' +
        'Nothing was removed from the transcript.',
    );
  });

  it('the idle notice writes the token count in k and M, as the desktop chat does (D49kv)', () => {
    const tail =
      ' — earlier messages were summarised so the conversation stays within ' +
      'the context window. Nothing was removed from the transcript.';
    expect(foldNotice('idle', 2, 18_948, 0.8)).toBe(`Compacted while idle at 18.9k tok${tail}`);
    expect(foldNotice('idle', 2, 1_234_567, 0.8)).toBe(`Compacted while idle at 1.2M tok${tail}`);
    expect(foldNotice('idle', 1, 950, 0.8)).toBe(`Compacted while idle at 950 tok${tail}`);
  });

  it('an empty summary leaves the conversation as it was', async () => {
    const rows = longRows(4);
    const outcome = await foldConversation({
      rows,
      provider: summaryProvider([], '   '),
      model: 'stub:test-model',
      maxContext: 4000,
      threshold: 0.5,
      cause: 'auto',
    });
    expect(outcome.folded).toBe(false);
    expect(outcome.rows).toEqual(rows);
    expect(outcome.notice).toContain('no summary');
  });

  it('folds on overhead plus history, not history alone', async () => {
    const rows = longRows(4);
    const calls: TurnRequest[] = [];
    const without = await foldConversation({
      rows,
      provider: summaryProvider(calls),
      model: 'stub:test-model',
      maxContext: 8000,
      threshold: 0.5,
      cause: 'auto',
    });
    expect(without.folded).toBe(false);
    expect(calls).toHaveLength(0);
    const withOverhead = await foldConversation({
      rows,
      provider: summaryProvider(calls),
      model: 'stub:test-model',
      maxContext: 8000,
      threshold: 0.5,
      cause: 'auto',
      overheadTokens: 2500,
    });
    expect(withOverhead.folded).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('the request cap is the user line, measured in tokens', () => {
    const rows = longRows(8);
    const plan = requestHistory(rows, 1000, 0.5);
    expect(plan.omitted).toBeGreaterThan(0);
    const first = plan.turns[0]?.text ?? '';
    expect(first).toContain('Earlier messages omitted');
  });
});

describe('the context window', () => {
  it('prefers a window stored on the connection', async () => {
    const config = {
      connections: [
        {
          id: 'mine',
          kind: 'openai' as const,
          baseUrl: 'http://localhost:1/v1',
          contextWindow: 4096,
        },
      ],
      model: 'mine:any',
      team: 'solo' as const,
      mode: 'edit' as const,
      reasoning: 'off' as const,
      compactionThreshold: 0.8,
      respectGitignore: false,
    };
    const window = await resolveContextWindow({
      config,
      model: 'mine:any',
      env: { PLATO_DISABLE_KEYRING: '1' },
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    expect(window).toBe(4096);
  });

  it('says whether the number came from the endpoint or is the fallback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-cli-window-'));
    try {
      const env = {
        PLATO_DATA_DIR: dir,
        PLATO_CONFIG_DIR: dir,
        PLATO_DISABLE_KEYRING: '1',
      };
      const config = {
        connections: [{ id: 'mine', kind: 'openai' as const, baseUrl: 'http://stub/v1' }],
        model: 'mine:any',
        team: 'solo' as const,
        mode: 'edit' as const,
        reasoning: 'off' as const,
        compactionThreshold: 0.8,
        respectGitignore: false,
      };
      const advertised = await resolveContextWindowInfo({
        config,
        model: 'mine:any',
        env,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ data: [{ id: 'any', context_length: 1_048_576 }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as unknown as typeof fetch,
      });
      expect(advertised).toEqual({ window: 1_048_576, approximate: false });

      // The same connection offline: the fold still has to plan against a
      // number, and that number is a guess, so it says so.
      const fallback = await resolveContextWindowInfo({
        config,
        model: 'mine:any',
        env,
        now: 2_000_000_000_000,
        fetchImpl: (async () => {
          throw new Error('offline');
        }) as unknown as typeof fetch,
      });
      expect(fallback).toEqual({
        window: DEFAULT_CONTEXT_WINDOW,
        approximate: true,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
