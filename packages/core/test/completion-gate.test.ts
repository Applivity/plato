import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentBus, RunController } from '../src/runtime/bus.js';
import type { AgentEvent } from '../src/runtime/bus.js';
import { runAgentLoop } from '../src/runtime/loop.js';
import type {
  ChatProvider,
  TurnRequest,
  TurnResponse,
} from '../src/providers/types.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'plato-gate-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function recording(turns: TurnResponse[]): ChatProvider & {
  requests: TurnRequest[];
} {
  const requests: TurnRequest[] = [];
  let i = 0;
  return {
    id: 'anthropic',
    requests,
    async completeTurn(req: TurnRequest): Promise<TurnResponse> {
      requests.push(req);
      const next = turns[i];
      if (next === undefined) throw new Error('unexpected extra turn');
      i += 1;
      return next;
    },
  };
}

function toolTurn(
  calls: Array<{ id: string; name: string; input: Record<string, unknown> }>,
  text?: string,
): TurnResponse {
  return {
    content: [
      ...(text === undefined ? [] : [{ type: 'text' as const, text }]),
      ...calls.map((c) => ({ type: 'tool_use' as const, ...c })),
    ],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: 'tool_use',
  };
}

function answerTurn(text: string, stopReason: TurnResponse['stopReason'] = 'stop'): TurnResponse {
  return {
    content: [{ type: 'text', text }],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason,
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const BASE = {
  task: 'answer me',
  getMode: () => 'auto' as const,
  approve: () => Promise.resolve(true),
  model: 'anthropic:claude-3-5-haiku-latest',
};

describe('completion gate (finalAnswerReview)', () => {
  it('reviews only the last turn text before completing', async () => {
    const root = tempDir();
    const bus = new AgentBus();
    const controller = new RunController();
    const provider = recording([
      toolTurn([{ id: 'c1', name: 'write_file', input: { path: 'a.txt', content: 'body' } }], 'working'),
      answerTurn('final answer body'),
    ]);
    const seen: string[] = [];
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus,
      controller,
      provider,
      finalAnswerReview: async (answer) => {
        seen.push(answer);
      },
    });
    expect(seen).toEqual(['final answer body']);
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(2);
    expect(result.finalText).toContain('final answer body');
  });

  it('continues the same run when the review sends guidance', async () => {
    const root = tempDir();
    const bus = new AgentBus();
    const controller = new RunController();
    const events: AgentEvent[] = [];
    bus.on((e) => events.push(e));
    const provider = recording([answerTurn('first answer'), answerTurn('second answer')]);
    const seen: string[] = [];
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus,
      controller,
      provider,
      finalAnswerReview: async (answer) => {
        seen.push(answer);
        if (seen.length === 1) {
          controller.sendGuidance('check the failing test before finishing');
        }
      },
    });
    expect(seen).toEqual(['first answer', 'second answer']);
    expect(provider.requests).toHaveLength(2);
    expect(JSON.stringify(provider.requests[1]!.messages)).toContain(
      '[observer guidance] check the failing test before finishing',
    );
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(2);
    expect(result.finalText).toContain('second answer');
  });

  it('parks at the gate when the review pauses and resumes with guidance', async () => {
    const root = tempDir();
    const parked = deferred();
    const controller = new RunController({
      onPark: (p) => {
        if (p) parked.resolve();
      },
    });
    const provider = recording([answerTurn('first answer'), answerTurn('second answer')]);
    let reviews = 0;
    const run = runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller,
      provider,
      finalAnswerReview: async () => {
        reviews += 1;
        if (reviews === 1) controller.pause();
      },
    });
    await parked.promise;
    controller.sendGuidance('finish the test');
    controller.resume();
    const result = await run;
    expect(provider.requests).toHaveLength(2);
    expect(result.reason).toBe('complete');
    expect(result.finalText).toContain('second answer');
  });

  it('cancels at the gate and keeps the final answer', async () => {
    const root = tempDir();
    const controller = new RunController();
    const provider = recording([answerTurn('the answer')]);
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller,
      provider,
      finalAnswerReview: async () => {
        controller.cancel();
      },
    });
    expect(result.reason).toBe('cancelled');
    expect(result.finalText).toContain('the answer');
    expect(provider.requests).toHaveLength(1);
  });

  it('does not review a truncated answer that ends as cap', async () => {
    const root = tempDir();
    const provider = recording([
      answerTurn('cut one', 'max_tokens'),
      answerTurn('cut two', 'max_tokens'),
    ]);
    let reviews = 0;
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller: new RunController(),
      provider,
      finalAnswerReview: async () => {
        reviews += 1;
      },
    });
    expect(result.reason).toBe('cap');
    expect(reviews).toBe(0);
  });

  it('a review callback error never ends the run', async () => {
    const root = tempDir();
    const provider = recording([answerTurn('the answer')]);
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller: new RunController(),
      provider,
      finalAnswerReview: async () => {
        throw new Error('review exploded');
      },
    });
    expect(result.reason).toBe('complete');
    expect(result.finalText).toContain('the answer');
  });
});
