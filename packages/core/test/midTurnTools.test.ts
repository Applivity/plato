import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAgentLoop } from '../src/runtime/loop.js';
import { AgentBus, RunController } from '../src/runtime/bus.js';
import { ProviderError } from '../src/providers/errors.js';
import type {
  ChatProvider,
  ToolInvocationResult,
  TurnRequest,
  TurnResponse,
} from '../src/providers/types.js';

const BASE = {
  root: process.cwd(),
  task: 'test task',
  getMode: () => 'edit' as const,
  approve: () => Promise.resolve(true),
  model: 'anthropic:claude-3-5-haiku-latest',
};

const reply = (text: string): TurnResponse => ({
  content: [{ type: 'text', text }],
  usage: { inputTokens: 10, outputTokens: 5 },
  stopReason: 'stop',
});

const tempDir = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));

describe('mid-turn invokeTool (host-supplied providers)', () => {
  it('runs through the approval card, tool events, undo capture and returns the result', async () => {
    const root = tempDir('plato-mid-');
    const undoDir = tempDir('plato-mid-undo-');
    const cards: string[] = [];
    const phases: string[] = [];
    let result: ToolInvocationResult | undefined;
    const bus = new AgentBus();
    bus.on((event) => {
      if (event.type === 'tool-event') {
        phases.push(`${event.tool}:${event.phase}`);
      }
    });
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        expect(req.invokeTool).toBeTypeOf('function');
        result = await req.invokeTool!('write_file', {
          path: 'out.txt',
          content: 'hello',
        });
        return reply('All done.');
      },
    };
    const r = await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      undoStore: { dir: undoDir },
      approve: async (req) => {
        cards.push(req.tool);
        return true;
      },
    });
    expect(r.reason).toBe('complete');
    expect(r.finalText).toBe('All done.');
    expect(r.turns).toBe(1);
    expect(cards).toEqual(['write_file']);
    expect(result).toEqual({ ok: true, output: expect.any(String) });
    expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('hello');
    expect(phases).toEqual([
      'write_file:requested',
      'write_file:allowed',
      'write_file:done',
    ]);
    expect(existsSync(join(undoDir, 'index.json'))).toBe(true);
    expect(readFileSync(join(undoDir, 'index.json'), 'utf8')).toContain('out.txt');
  });

  it('honours the permission gate: plan mode denies a mid-turn write', async () => {
    const root = tempDir('plato-mid-plan-');
    const cards: string[] = [];
    const phases: string[] = [];
    let result: ToolInvocationResult | undefined;
    const bus = new AgentBus();
    bus.on((event) => {
      if (event.type === 'tool-event') {
        phases.push(`${event.tool}:${event.phase}`);
      }
    });
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        result = await req.invokeTool!('write_file', {
          path: 'never.txt',
          content: 'x',
        });
        return reply('done');
      },
    };
    const r = await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      getMode: () => 'plan',
      approve: async (req) => {
        cards.push(req.tool);
        return true;
      },
    });
    expect(r.reason).toBe('complete');
    expect(result?.ok).toBe(false);
    expect(result?.output).toContain('not permitted in plan mode');
    expect(cards).toEqual([]);
    expect(existsSync(join(root, 'never.txt'))).toBe(false);
    expect(phases).toContain('write_file:denied');
  });

  it('returns a declined approval as ok:false without running the tool', async () => {
    const root = tempDir('plato-mid-decline-');
    const phases: string[] = [];
    let result: ToolInvocationResult | undefined;
    const bus = new AgentBus();
    bus.on((event) => {
      if (event.type === 'tool-event') {
        phases.push(`${event.tool}:${event.phase}`);
      }
    });
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        result = await req.invokeTool!('write_file', {
          path: 'never.txt',
          content: 'x',
        });
        return reply('done');
      },
    };
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      approve: async () => false,
    });
    expect(result).toEqual({
      ok: false,
      output: 'user declined this action',
    });
    expect(phases).toContain('write_file:declined');
    expect(existsSync(join(root, 'never.txt'))).toBe(false);
  });

  it('routes ask_user mid-turn through the host callback', async () => {
    const root = tempDir('plato-mid-ask-');
    const questions: string[] = [];
    let result: ToolInvocationResult | undefined;
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        result = await req.invokeTool!('ask_user', {
          questions: [
            { question: 'Which path?', options: ['A', 'B'] },
          ],
        });
        return reply('got it');
      },
    };
    const r = await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      askUser: async (req) => {
        questions.push(...req.questions.map((q) => q.question));
        return ['I prefer B'];
      },
    });
    expect(r.reason).toBe('complete');
    expect(questions).toEqual(['Which path?']);
    expect(result).toEqual({ ok: true, output: 'I prefer B' });
  });

  it('serializes concurrent mid-turn calls so approval cards do not race', async () => {
    const root = tempDir('plato-mid-serial-');
    let active = 0;
    let maxActive = 0;
    const cards: string[] = [];
    let results: ToolInvocationResult[] = [];
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        results = await Promise.all([
          req.invokeTool!('write_file', { path: 'a.txt', content: 'a' }),
          req.invokeTool!('write_file', { path: 'b.txt', content: 'b' }),
        ]);
        return reply('done');
      },
    };
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      approve: async (req) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        cards.push(req.tool);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return true;
      },
    });
    expect(maxActive).toBe(1);
    expect(cards).toEqual(['write_file', 'write_file']);
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('a');
    expect(readFileSync(join(root, 'b.txt'), 'utf8')).toBe('b');
  });

  it('refuses a mid-turn call after the run is cancelled', async () => {
    const root = tempDir('plato-mid-cancel-');
    const ctrl = new RunController();
    const phases: string[] = [];
    let caught: unknown;
    const bus = new AgentBus();
    bus.on((event) => {
      if (event.type === 'tool-event') {
        phases.push(`${event.tool}:${event.phase}`);
      }
    });
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        ctrl.cancel();
        try {
          await req.invokeTool!('write_file', {
            path: 'never.txt',
            content: 'x',
          });
        } catch (e) {
          caught = e;
        }
        return reply('stopped');
      },
    };
    const r = await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      controller: ctrl,
      bus,
      pauseFinalAnswer: true,
    });
    expect(r.reason).toBe('cancelled');
    expect((caught as Error).name).toBe('AbortError');
    expect(phases).toEqual([]);
    expect(existsSync(join(root, 'never.txt'))).toBe(false);
  });

  it('stops a paused mid-turn call with AbortError when the run is cancelled', async () => {
    const root = tempDir('plato-mid-pause-');
    const ctrl = new RunController();
    let caught: unknown;
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        const call = req.invokeTool!('write_file', {
          path: 'never.txt',
          content: 'x',
        });
        ctrl.pause();
        setTimeout(() => ctrl.cancel(), 0);
        try {
          await call;
        } catch (e) {
          caught = e;
        }
        return reply('stopped');
      },
    };
    const r = await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      controller: ctrl,
      pauseFinalAnswer: true,
    });
    expect(r.reason).toBe('cancelled');
    expect((caught as Error).name).toBe('AbortError');
    expect(existsSync(join(root, 'never.txt'))).toBe(false);
  });

  it('rejects a stale invokeTool after its turn has ended', async () => {
    const root = tempDir('plato-mid-stale-');
    let saved: TurnRequest['invokeTool'];
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        saved = req.invokeTool;
        return reply('done');
      },
    };
    await runAgentLoop({ ...BASE, root, provider: p });
    await expect(
      saved!('write_file', { path: 'late.txt', content: 'x' }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(existsSync(join(root, 'late.txt'))).toBe(false);
  });

  it('does not retry a turn after a mid-turn tool has run', async () => {
    const root = tempDir('plato-mid-retry-');
    let attempts = 0;
    const retries: string[] = [];
    const bus = new AgentBus();
    bus.on((event) => {
      if (event.type === 'notice' && event.text.includes('retrying')) {
        retries.push(event.text);
      }
    });
    const p: ChatProvider = {
      id: 'copilot',
      midTurnTools: true,
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        attempts += 1;
        const res = await req.invokeTool!('write_file', {
          path: 'once.txt',
          content: 'x',
        });
        expect(res.ok).toBe(true);
        throw new ProviderError(null, 'socket hang up', 'copilot');
      },
    };
    await expect(
      runAgentLoop({
        ...BASE,
        root,
        provider: p,
        bus,
        retry: {
          policy: { attempts: 3, baseDelayMs: 1, maxDelayMs: 1, maxElapsedMs: 1000 },
          sleep: async () => undefined,
        },
      }),
    ).rejects.toThrow(/socket hang up/);
    expect(attempts).toBe(1);
    expect(retries).toEqual([]);
    expect(readFileSync(join(root, 'once.txt'), 'utf8')).toBe('x');
  });
});
