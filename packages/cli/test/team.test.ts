import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentBus,
  COMPACTED_DIGEST_NOTE,
  RunController,
  type AgentEvent,
  type ChatProvider,
  type TurnResponse,
} from '@applivity/plato-core';
import type { PlatoConfig } from '../src/config.js';
import { HostError } from '../src/errors.js';
import {
  createObservers,
  observerSpecs,
  observerSummary,
  watchObservers,
  type ObserverSpec,
} from '../src/team.js';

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

function config(): PlatoConfig {
  return {
    connections: [
      { id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' },
      { id: 'remote', kind: 'anthropic' },
    ],
    model: 'stub:test-model',
    team: 'solo',
    mode: 'edit',
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
  };
}

function observerProvider(action: object): ChatProvider {
  return {
    id: 'openai',
    async completeTurn(): Promise<TurnResponse> {
      return {
        content: [{ type: 'text', text: JSON.stringify(action) }],
        usage: { inputTokens: 1, outputTokens: 1 },
        stopReason: 'stop',
      };
    },
  };
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('team specs', () => {
  it('returns nothing for solo', () => {
    expect(observerSpecs('solo', 'stub:test-model', tempDir('plato-team-'))).toEqual([]);
  });

  it('runs the built-in Duo philosopher when no file exists', () => {
    const specs = observerSpecs('duo', 'stub:test-model', tempDir('plato-team-'));
    expect(specs).toHaveLength(1);
    expect(specs[0]?.name).toBe('Aristotle');
    expect(specs[0]?.ref).toBe('stub:test-model');
    expect(specs[0]?.guidance).toBe(true);
    expect(specs[0]?.maxInterventions).toBe(5);
  });

  it('reads DUO.yaml from the shared home', () => {
    const home = tempDir('plato-team-');
    writeFileSync(
      join(home, 'DUO.yaml'),
      [
        'philosopher:',
        '  persona: pythagoras',
        '  name: Pythagoras',
        '  model: stub:philosopher',
        '  pause: true',
        '  maxInterventions: 3',
      ].join('\n'),
    );
    const specs = observerSpecs('duo', 'stub:test-model', home);
    expect(specs[0]).toMatchObject({
      name: 'Pythagoras',
      ref: 'stub:philosopher',
      pause: true,
      maxInterventions: 3,
    });
  });

  it('rejects a broken DUO.yaml loudly', () => {
    const home = tempDir('plato-team-');
    writeFileSync(join(home, 'DUO.yaml'), 'philosopher:\n  name: Nobody\n');
    expect(() => observerSpecs('duo', 'stub:test-model', home)).toThrow(HostError);
    expect(() => observerSpecs('duo', 'stub:test-model', home)).toThrow(/DUO\.yaml/);
  });

  it('runs the starter council when no ACADEMY.yaml exists', () => {
    const specs = observerSpecs('academy', 'stub:test-model', tempDir('plato-team-'));
    expect(specs).toHaveLength(2);
    expect(specs.map((spec) => spec.name)).toEqual(['Aristotle', 'Pythagoras']);
    expect(specs.every((spec) => spec.ref === 'stub:test-model')).toBe(true);
  });

  it('reads ACADEMY.yaml members', () => {
    const home = tempDir('plato-team-');
    writeFileSync(
      join(home, 'ACADEMY.yaml'),
      [
        'academy:',
        '  name: lyceum',
        'members:',
        '  - name: Socrates',
        '    kind: philosopher',
        '    model: stub:socrates',
        '    persona: socrates',
        '    maxInterventions: 2',
        '  - name: Plato',
        '    kind: philosopher',
        '    model: stub:plato',
        '    persona: plato',
      ].join('\n'),
    );
    const specs = observerSpecs('academy', 'stub:test-model', home);
    expect(specs).toHaveLength(2);
    expect(specs[0]).toMatchObject({ name: 'Socrates', ref: 'stub:socrates', maxInterventions: 2 });
  });

  it('rejects a broken ACADEMY.yaml loudly', () => {
    const home = tempDir('plato-team-');
    writeFileSync(join(home, 'ACADEMY.yaml'), 'members:\n  - name: Nobody\n    kind: robot\n');
    expect(() => observerSpecs('academy', 'stub:test-model', home)).toThrow(HostError);
    expect(() => observerSpecs('academy', 'stub:test-model', home)).toThrow(/ACADEMY\.yaml/);
  });
});

describe('observer construction', () => {
  const spec = (overrides: Partial<ObserverSpec> = {}): ObserverSpec => ({
    name: 'Aristotle',
    ref: 'stub:test-model',
    role: '',
    guidance: true,
    pause: false,
    cancel: false,
    maxInterventions: 5,
    hex: '#ffffff',
    ...overrides,
  });

  it('builds an observer when its connection has a key', async () => {
    const { handles, skipped } = await createObservers([spec()], {
      config: config(),
      env: { PLATO_KEY_STUB: 'sk-test' },
      provider: () => observerProvider({ action: 'noop' }),
    });
    expect(skipped).toEqual([]);
    expect(handles).toHaveLength(1);
    expect(handles[0]?.name).toBe('Aristotle');
  });

  it('skips a remote observer with no key and says how to fix it', async () => {
    const { handles, skipped } = await createObservers(
      [spec({ name: 'Remote', ref: 'remote:claude-sonnet-4-5' })],
      {
        config: config(),
        env: { PLATO_DISABLE_KEYRING: '1' },
      },
    );
    expect(handles).toEqual([]);
    expect(skipped[0]?.reason).toContain("plato auth login remote");
  });

  it('skips an unknown connection and a malformed ref', async () => {
    const { skipped } = await createObservers(
      [
        spec({ ref: 'missing:m' }),
        spec({ name: 'Bad', ref: 'not-a-ref' }),
      ],
      { config: config(), env: {}, provider: () => observerProvider({ action: 'noop' }) },
    );
    expect(skipped.map((entry) => entry.name)).toEqual(['Aristotle', 'Bad']);
    expect(skipped[0]?.reason).toContain("'missing' is not configured");
    expect(skipped[1]?.reason).toContain('not connection:model');
  });
});

describe('observer actions', () => {
  async function setup(action: object, maxInterventions = 5, resumable = true) {
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: true,
          cancel: true,
          maxInterventions,
          hex: '#ffffff',
        },
      ],
      {
        config: config(),
        env: { PLATO_KEY_STUB: 'sk-test' },
        provider: () => observerProvider(action),
      },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    const events: string[] = [];
    const notices: string[] = [];
    const pauses: string[] = [];
    watchObservers(
      handles,
      { bus, controller, task: 'do the work', resumable },
      {
        event: (event) =>
          events.push(
            event.type === 'state'
              ? `state:${event.state}${event.last === undefined ? '' : `:${event.last}`}`
              : event.type,
          ),
        notice: (text) => notices.push(text),
        paused: (text) => pauses.push(text),
      },
    );
    return { handles, bus, controller, events, notices, pauses };
  }

  it('queues guidance for the next turn', async () => {
    const { bus, controller, events, notices } = await setup({
      action: 'guidance',
      message: 'check the nulls',
    });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    expect(controller.drainGuidance()).toEqual([
      { text: 'check the nulls', from: 'observer' },
    ]);
    expect(notices.some((note) => note.includes('guidance: check the nulls'))).toBe(true);
    expect(events.some((event) => event.includes('guidance: check the nulls'))).toBe(true);
  });

  it('parks the run on pause and resumes it', async () => {
    const { bus, controller } = await setup({ action: 'pause' });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    const gate = controller.gate();
    const outcome = await Promise.race([
      gate.then(() => 'resumed'),
      delay(50).then(() => 'parked'),
    ]);
    expect(outcome).toBe('parked');
    controller.resume();
    await gate;
  });

  it('gives the philosopher’s reason to the host, not to the run’s notices', async () => {
    const { bus, notices, pauses } = await setup({
      action: 'pause',
      message: 'The coder is about to write checkout.js, and price rules live in pricing.js.',
    });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    // The answer only asks for a pause. The host says it when the park lands,
    // so it must not arrive here as a notice while the run may still be busy.
    expect(notices.some((note) => note.includes('paused the run'))).toBe(false);
    expect(pauses).toEqual([
      '[Aristotle] paused the run — The coder is about to write checkout.js, and price rules live in pricing.js.',
    ]);
  });

  it('cancels the run', async () => {
    const { bus, controller, notices } = await setup({ action: 'cancel' });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    expect(await controller.gate()).toBe(false);
    // No message from the model: the plain line, with no dangling dash.
    expect(notices).toEqual(['[Aristotle] cancelled the run.']);
  });

  it('carries the philosopher’s reason on the cancel notice', async () => {
    const { bus, notices } = await setup({
      action: 'cancel',
      message: 'The schema change would drop the audit trail...',
    });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    // The sentence arrives as written, and its own trailing punctuation is
    // replaced by the one full stop the line ends on — never both.
    expect(notices).toEqual([
      '[Aristotle] cancelled the run — The schema change would drop the audit trail.',
    ]);
  });

  it('stops instead of parking when the host cannot resume', async () => {
    const { bus, controller, notices } = await setup({ action: 'pause' }, 5, false);
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    const outcome = await Promise.race([
      controller.gate().then((ok) => (ok ? 'resumed' : 'stopped')),
      delay(50).then(() => 'parked'),
    ]);
    expect(outcome).toBe('stopped');
    expect(notices.some((note) => note.includes('paused the run'))).toBe(true);
    expect(notices.some((note) => note.includes('cannot be resumed'))).toBe(true);
  });

  it('lets one philosopher intervene up to its own limit, not a shared five', async () => {
    const { bus, controller, handles } = await setup(
      { action: 'guidance', message: 'again' },
      99,
    );
    for (let turn = 2; turn <= 8; turn += 1) {
      bus.emit({ type: 'turn-started', runId: 'r', turn });
      await delay(10);
    }

    expect(handles[0]?.agent.checks).toBe(7);
    expect(controller.drainGuidance()).toHaveLength(7);
  });

  it('gives each philosopher its own limit', async () => {
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: true,
          cancel: true,
          maxInterventions: 2,
          hex: '#ffffff',
        },
        {
          name: 'Pythagoras',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: false,
          cancel: false,
          maxInterventions: 2,
          hex: '#000000',
        },
      ],
      {
        config: config(),
        env: { PLATO_KEY_STUB: 'sk-test' },
        provider: () => observerProvider({ action: 'guidance', message: 'again' }),
      },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    const notices: string[] = [];
    watchObservers(
      handles,
      { bus, controller, task: 'do the work' },
      {
        event: () => undefined,
        notice: (text) => notices.push(text),
        paused: () => undefined,
      },
    );
    for (let turn = 2; turn <= 7; turn += 1) {
      bus.emit({ type: 'turn-started', runId: 'r', turn });
      await delay(10);
    }

    expect(handles.map((handle) => handle.agent.checks)).toEqual([2, 2]);
    expect(notices.filter((note) => note.startsWith('[Aristotle] guidance:'))).toHaveLength(2);
    expect(notices.filter((note) => note.startsWith('[Pythagoras] guidance:'))).toHaveLength(2);
    expect(controller.drainGuidance()).toHaveLength(4);
  });

  it('summarises checks and interventions for the closing line', async () => {
    const { bus, handles } = await setup({ action: 'guidance', message: 'x' });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    expect(observerSummary(handles)).toContain('observer 1 check · 1 intervention');
  });

  it('has no summary without observers', () => {
    expect(observerSummary([])).toBeUndefined();
  });
});

describe('philosopher context (D49hd)', () => {
  function capturing(action: object, seen: string[]): ChatProvider {
    return {
      id: 'openai',
      async completeTurn(req): Promise<TurnResponse> {
        const block = req.messages[0]?.content[0] as { text?: string } | undefined;
        seen.push(block?.text ?? '');
        return {
          content: [{ type: 'text', text: JSON.stringify(action) }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
  }

  async function runOne(
    recap?: string,
  ): Promise<{ seen: string[]; checks: Extract<AgentEvent, { type: 'observer-check' }>[] }> {
    const seen: string[] = [];
    const checks: Extract<AgentEvent, { type: 'observer-check' }>[] = [];
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: false,
          cancel: false,
          maxInterventions: 5,
          hex: '#ffffff',
        },
      ],
      {
        config: config(),
        env: { PLATO_KEY_STUB: 'sk-test' },
        provider: () => capturing({ action: 'noop' }, seen),
        ...(recap === undefined ? {} : { recap }),
      },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    bus.on((event) => {
      if (event.type === 'observer-check') checks.push(event);
    });
    watchObservers(
      handles,
      { bus, controller, task: 'do the work' },
      { event: () => undefined, notice: () => undefined, paused: () => undefined },
    );
    bus.emit({
      type: 'run-started',
      runId: 'r',
      task: 'do the work',
      model: 'stub:test-model',
      mode: 'auto',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'read_file',
      phase: 'done',
      ok: true,
      args: { path: 'a.ts' },
    });
    bus.emit({
      type: 'context-compacted',
      runId: 'r',
      turn: 1,
      mode: 'auto',
      beforeTokens: 1000,
      afterTokens: 200,
      summaryTokens: 300,
      keptMessages: 3,
    });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);
    return { seen, checks };
  }

  it('tells the philosopher when Plato compacts the conversation', async () => {
    const { seen, checks } = await runOne();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain(`[note] ${COMPACTED_DIGEST_NOTE}`);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({
      runId: 'r',
      name: 'Aristotle',
      model: 'stub:test-model',
      action: 'noop',
      inputTokens: 1,
      outputTokens: 1,
    });
    expect(checks[0]?.digest).toBe(seen[0]);
  });

  it('carries the folded summary as a recap', async () => {
    const { seen } = await runOne('Goal: migrate billing.');
    expect(seen[0]).toContain('EARLIER CONVERSATION: Goal: migrate billing.');
  });

  it('has no recap line for a fresh conversation', async () => {
    const { seen } = await runOne();
    expect(seen[0]).not.toContain('EARLIER CONVERSATION');
  });

  it('sends bounded edit and failure evidence to the philosopher but not the record (D49hg)', async () => {
    const seen: string[] = [];
    const checks: Extract<AgentEvent, { type: 'observer-check' }>[] = [];
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: false,
          cancel: false,
          maxInterventions: 5,
          hex: '#ffffff',
        },
      ],
      {
        config: config(),
        env: { PLATO_KEY_STUB: 'sk-test' },
        provider: () => capturing({ action: 'noop' }, seen),
      },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    bus.on((event) => {
      if (event.type === 'observer-check') checks.push(event);
    });
    watchObservers(
      handles,
      { bus, controller, task: 'do the work' },
      { event: () => undefined, notice: () => undefined, paused: () => undefined },
    );
    bus.emit({
      type: 'run-started',
      runId: 'r',
      task: 'do the work',
      model: 'stub:test-model',
      mode: 'auto',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'write_file',
      phase: 'done',
      ok: true,
      args: { path: 'a.py', content: 'CODE_LINE = 1\n' },
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: false,
      args: { command: 'python3 -m unittest' },
      output: 'AssertionError: FAILURE_LINE',
    });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    await delay(10);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('RECENT FILE CHANGES (truncated):');
    expect(seen[0]).toContain('CODE_LINE = 1');
    expect(seen[0]).toContain('LAST FAILED TOOL OUTPUT (truncated):');
    expect(seen[0]).toContain('FAILURE_LINE');
    expect(checks).toHaveLength(1);
    expect(checks[0]?.digest).not.toContain('CODE_LINE');
    expect(checks[0]?.digest).not.toContain('FAILURE_LINE');
    expect(checks[0]?.evidence).toEqual({
      changes: 1,
      failure: true,
      chars: expect.any(Number),
    });
  });

  it('settles an in-flight check before the run closes, and reports its tokens', async () => {
    let release: ((value: TurnResponse) => void) | undefined;
    const slow: ChatProvider = {
      id: 'openai',
      completeTurn(): Promise<TurnResponse> {
        return new Promise<TurnResponse>((resolve) => {
          release = resolve;
        });
      },
    };
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: false,
          cancel: false,
          maxInterventions: 5,
          hex: '#ffffff',
        },
      ],
      { config: config(), env: { PLATO_KEY_STUB: 'sk-test' }, provider: () => slow },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    const checks: unknown[] = [];
    bus.on((event) => {
      if (event.type === 'observer-check') checks.push(event);
    });
    const watchers = watchObservers(
      handles,
      { bus, controller, task: 'do the work' },
      { event: () => undefined, notice: () => undefined, paused: () => undefined },
    );
    bus.emit({ type: 'run-started', runId: 'r', task: 'do the work', model: 'stub:test-model', mode: 'auto' });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    let settled = false;
    const waiting = watchers.settle(1000).then(() => {
      settled = true;
    });
    await delay(10);
    expect(settled).toBe(false);
    release!({
      content: [{ type: 'text', text: '{"action":"noop"}' }],
      usage: { inputTokens: 5, outputTokens: 2 },
      stopReason: 'stop',
    });
    await waiting;
    expect(settled).toBe(true);
    expect(checks).toHaveLength(1);
    expect(observerSummary(handles)).toContain('7 tok');
  });

  it('meters a philosopher with the provider-published price when one is given', async () => {
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: true,
          pause: false,
          cancel: false,
          maxInterventions: 5,
          hex: '#ffffff',
        },
      ],
      {
        config: config(),
        env: { PLATO_KEY_STUB: 'sk-test' },
        provider: () => observerProvider({ action: 'noop' }),
        priceFor: () => ({ input: 100, output: 200 }),
      },
    );
    await handles[0]!.agent.observe('t', []);
    expect(handles[0]!.agent.costUsd).toBeCloseTo(0.0003, 9);
    expect(observerSummary(handles)).toContain('≈$0.0003 watching');
  });
});
