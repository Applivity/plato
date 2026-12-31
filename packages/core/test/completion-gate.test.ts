import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentBus, RunController } from '../src/runtime/bus.js';
import type { AgentEvent } from '../src/runtime/bus.js';
import { runAgentLoop } from '../src/runtime/loop.js';
import { completionNudge } from '../src/runtime/completion-check.js';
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

describe('live turn review (turnReview)', () => {
  it('runs after tool results and injects its guidance into the next worker turn', async () => {
    const root = tempDir();
    const controller = new RunController();
    const provider = recording([
      toolTurn([{ id: 'c1', name: 'write_file', input: { path: 'a.txt', content: 'body' } }], 'working'),
      answerTurn('done'),
    ]);
    const reviewedTurns: number[] = [];
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller,
      provider,
      turnReview: async (completedTurn) => {
        reviewedTurns.push(completedTurn);
        controller.sendGuidance('check the file you wrote');
      },
    });
    expect(reviewedTurns).toEqual([1]);
    expect(provider.requests).toHaveLength(2);
    const second = JSON.stringify(provider.requests[1]!.messages);
    expect(second).toContain('body'); // tool result already in the transcript
    expect(second).toContain('[observer guidance] check the file you wrote');
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(2);
  });

  it('resets the stuck watch when live review delivers guidance', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'note.txt'), 'same note\n', 'utf8');
    const controller = new RunController();
    const reads = Array.from({ length: 5 }, (_, i) =>
      toolTurn([{ id: `c${i}`, name: 'read_file', input: { path: 'note.txt' } }]),
    );
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller,
      provider: recording([...reads, answerTurn('finished')]),
      turnReview: async () => {
        controller.sendGuidance('check something else');
      },
    });
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(6);
  });

  it('is not called on the final-answer turn and a callback error never ends the run', async () => {
    const root = tempDir();
    let reviews = 0;
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller: new RunController(),
      provider: recording([answerTurn('the answer')]),
      turnReview: async () => {
        reviews += 1;
        throw new Error('live review exploded');
      },
    });
    expect(reviews).toBe(0);
    expect(result.reason).toBe('complete');
    expect(result.finalText).toContain('the answer');
  });

  it('a throwing live review after a tool turn leaves the ordinary run intact', async () => {
    const root = tempDir();
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus: new AgentBus(),
      controller: new RunController(),
      provider: recording([
        toolTurn([{ id: 'c1', name: 'write_file', input: { path: 'a.txt', content: 'body' } }]),
        answerTurn('finished'),
      ]),
      turnReview: async () => {
        throw new Error('live review exploded');
      },
    });
    expect(result.reason).toBe('complete');
    expect(result.finalText).toContain('finished');
  });
});

/**
 * D49jz (2026-12-31): the completion gate may return a nudge string — the
 * host's completion-check note. The loop pushes that text unchanged as a user
 * turn and continues the run, at most ONCE per run; a later returned string
 * is ignored and the run ends as complete.
 */
describe('completion gate: the one bounded nudge turn (D49jz)', () => {
  /** Snapshots each request: the loop keeps mutating the live messages array. */
  function snapshotting(turns: TurnResponse[]): { provider: ChatProvider; requests: TurnRequest[] } {
    const requests: TurnRequest[] = [];
    let i = 0;
    return {
      requests,
      provider: {
        id: 'anthropic',
        async completeTurn(req: TurnRequest): Promise<TurnResponse> {
          requests.push({
            ...req,
            messages: req.messages.map((m) => ({
              ...m,
              content: m.content.map((b) => ({ ...b })),
            })),
          });
          const next = turns[i];
          i += 1;
          if (next === undefined) throw new Error('unexpected extra turn');
          return next;
        },
      },
    };
  }

  const FLAG = {
    id: 'B3' as const,
    name: 'no-test-after-edit' as const,
    message: 'No test or verification command ran after the last source edit.',
    evidence: 'e',
  };
  const NUDGE = completionNudge([FLAG]);

  it('continues the run once with the returned nudge as a user message, then completes', async () => {
    const root = tempDir();
    const bus = new AgentBus();
    const controller = new RunController();
    const { provider, requests } = snapshotting([answerTurn('first answer'), answerTurn('second answer')]);
    const seen: string[] = [];
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus,
      controller,
      provider,
      finalAnswerReview: async (answer) => {
        seen.push(answer);
        if (seen.length === 1) return NUDGE;
        return undefined;
      },
    });
    expect(seen).toEqual(['first answer', 'second answer']);
    expect(requests).toHaveLength(2);
    // The nudge reached the model as the last user turn, unchanged.
    const messages = requests[1]!.messages;
    const last = messages[messages.length - 1]!;
    expect(last.role).toBe('user');
    const texts = last.content
      .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
      .map((b) => b.text);
    expect(texts).toEqual([NUDGE]);
    expect(NUDGE).toContain('[plato] Completion check on your last answer:');
    expect(NUDGE).toContain('then give your final answer again.');
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(2);
    expect(result.finalText).toContain('second answer');
  });

  it('ignores a second returned string: the run still ends after the second answer', async () => {
    const root = tempDir();
    const bus = new AgentBus();
    const controller = new RunController();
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
        return seen.length === 1 ? NUDGE : 'SECOND-RETURNED-NUDGE-MUST-BE-IGNORED';
      },
    });
    expect(seen).toEqual(['first answer', 'second answer']);
    expect(provider.requests).toHaveLength(2);
    // The ignored text never reached the model.
    expect(JSON.stringify(provider.requests[1]!.messages)).not.toContain(
      'SECOND-RETURNED-NUDGE-MUST-BE-IGNORED',
    );
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(2);
  });

  it('returning undefined behaves as today: one answer ends the run', async () => {
    const root = tempDir();
    const bus = new AgentBus();
    const controller = new RunController();
    const provider = recording([answerTurn('only answer')]);
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus,
      controller,
      provider,
      finalAnswerReview: async () => undefined,
    });
    expect(provider.requests).toHaveLength(1);
    expect(result.reason).toBe('complete');
    expect(result.turns).toBe(1);
  });

  it('delivers the nudge and observer guidance together in one user turn', async () => {
    const root = tempDir();
    const bus = new AgentBus();
    const controller = new RunController();
    const { provider, requests } = snapshotting([answerTurn('first answer'), answerTurn('second answer')]);
    let calls = 0;
    const result = await runAgentLoop({
      ...BASE,
      root,
      bus,
      controller,
      provider,
      finalAnswerReview: async () => {
        calls += 1;
        if (calls === 1) {
          controller.sendGuidance('check the failing test before finishing');
          return NUDGE;
        }
        return undefined;
      },
    });
    expect(result.reason).toBe('complete');
    expect(requests).toHaveLength(2);
    const messages = requests[1]!.messages;
    const last = messages[messages.length - 1]!;
    expect(last.role).toBe('user');
    const texts = last.content
      .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
      .map((b) => b.text);
    expect(texts).toEqual([NUDGE, '[observer guidance] check the failing test before finishing']);
  });
});
