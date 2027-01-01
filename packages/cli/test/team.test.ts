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
    const watchers = watchObservers(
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
    return { handles, bus, controller, events, notices, pauses, watchers };
  }

  it('queues guidance for the next turn', async () => {
    const { controller, events, notices, watchers } = await setup({
      action: 'guidance',
      message: 'check the nulls',
    });
    await watchers.reviewTurn();

    expect(controller.drainGuidance()).toEqual([
      { text: 'check the nulls', from: 'observer' },
    ]);
    expect(notices.some((note) => note.includes('guidance: check the nulls'))).toBe(true);
    expect(events.some((event) => event.includes('guidance: check the nulls'))).toBe(true);
  });

  it('parks the run on pause and resumes it', async () => {
    const { controller, watchers } = await setup({ action: 'pause' });
    await watchers.reviewTurn();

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
    const { notices, pauses, watchers } = await setup({
      action: 'pause',
      message: 'The coder is about to write checkout.js, and price rules live in pricing.js.',
    });
    await watchers.reviewTurn();

    // The answer only asks for a pause. The host says it when the park lands,
    // so it must not arrive here as a notice while the run may still be busy.
    expect(notices.some((note) => note.includes('paused the run'))).toBe(false);
    expect(pauses).toEqual([
      '[Aristotle] paused the run — The coder is about to write checkout.js, and price rules live in pricing.js.',
    ]);
  });

  it('cancels the run', async () => {
    const { controller, notices, watchers } = await setup({ action: 'cancel' });
    await watchers.reviewTurn();

    expect(await controller.gate()).toBe(false);
    // No message from the model: the plain line, with no dangling dash.
    expect(notices).toEqual(['[Aristotle] cancelled the run.']);
  });

  it('carries the philosopher’s reason on the cancel notice', async () => {
    const { notices, watchers } = await setup({
      action: 'cancel',
      message: 'The schema change would drop the audit trail...',
    });
    await watchers.reviewTurn();

    // The sentence arrives as written, and its own trailing punctuation is
    // replaced by the one full stop the line ends on — never both.
    expect(notices).toEqual([
      '[Aristotle] cancelled the run — The schema change would drop the audit trail.',
    ]);
  });

  it('stops instead of parking when the host cannot resume', async () => {
    const { controller, notices, watchers } = await setup({ action: 'pause' }, 5, false);
    await watchers.reviewTurn();

    const outcome = await Promise.race([
      controller.gate().then((ok) => (ok ? 'resumed' : 'stopped')),
      delay(50).then(() => 'parked'),
    ]);
    expect(outcome).toBe('stopped');
    expect(notices.some((note) => note.includes('paused the run'))).toBe(true);
    expect(notices.some((note) => note.includes('cannot be resumed'))).toBe(true);
  });

  it('lets one philosopher intervene up to its own limit, not a shared five', async () => {
    const { controller, handles, watchers } = await setup(
      { action: 'guidance', message: 'again' },
      99,
    );
    for (let n = 0; n < 7; n += 1) {
      await watchers.reviewTurn();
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
    const watchers = watchObservers(
      handles,
      { bus, controller, task: 'do the work' },
      {
        event: () => undefined,
        notice: (text) => notices.push(text),
        paused: () => undefined,
      },
    );
    for (let n = 0; n < 6; n += 1) {
      await watchers.reviewTurn();
    }

    expect(handles.map((handle) => handle.agent.checks)).toEqual([2, 2]);
    expect(notices.filter((note) => note.startsWith('[Aristotle] guidance:'))).toHaveLength(2);
    expect(notices.filter((note) => note.startsWith('[Pythagoras] guidance:'))).toHaveLength(2);
    expect(controller.drainGuidance()).toHaveLength(4);
  });

  it('summarises checks and interventions for the closing line', async () => {
    const { handles, watchers } = await setup({ action: 'guidance', message: 'x' });
    await watchers.reviewTurn();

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
    const watchers = watchObservers(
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
      summary: 'Earlier work summarised.',
      keptFrom: { kind: 'end' },
    });
    await watchers.reviewTurn();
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
    const watchers = watchObservers(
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
    await watchers.reviewTurn();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('FILE CHANGES SINCE YOUR LAST CHECK (truncated):');
    expect(seen[0]).toContain('CODE_LINE = 1');
    expect(seen[0]).toContain(
      'LAST FAILED TOOL OUTPUT — after your last edit (current tree) (truncated):',
    );
    expect(seen[0]).toContain('FAILURE_LINE');
    expect(checks).toHaveLength(1);
    expect(checks[0]?.digest).not.toContain('CODE_LINE');
    expect(checks[0]?.digest).not.toContain('FAILURE_LINE');
    expect(checks[0]?.evidence).toEqual({
      changes: 1,
      failure: true,
      diff: false,
      output: false,
      commands: 1,
      chars: expect.any(Number),
      failureLabel: 'current',
    });
  });

  it('sends the real working-tree diff, command output, and only uncovered tool edits (D49hh)', async () => {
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
    const treeDiff = [
      'diff --git a/a.py b/a.py',
      '--- a/a.py',
      '+++ b/a.py',
      '- CODE_LINE = 0',
      '+ CODE_LINE = 1',
    ].join('\n');
    const watchers = watchObservers(
      handles,
      {
        bus,
        controller,
        task: 'do the work',
        workspaceDiff: async () => ({ text: treeDiff, truncated: false }),
      },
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
      tool: 'write_file',
      phase: 'done',
      ok: true,
      args: { path: 'new_test.py', content: 'NEW_TEST = 1\n' },
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: false,
      args: { command: 'pytest -q' },
      output: 'OLD_FAILURE_LINE',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: 'pytest -q' },
      output: '2 passed in 0.1s',
    });
    await watchers.reviewTurn();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('WORKING TREE DIFF — changes made during THIS run only (actual files, earlier uncommitted changes are not shown; truncated):');
    expect(seen[0]).toContain('+ CODE_LINE = 1');
    // a.py is already in the real diff, so its tool-arg excerpt is not repeated.
    expect(seen[0]).toContain('EDIT TOOL CHANGES FROM THIS RUN NOT SHOWN IN THE WORKING TREE DIFF ABOVE (truncated):');
    expect(seen[0]).toContain('--- new_test.py');
    expect(seen[0]).not.toContain('--- a.py\nCODE_LINE');
    // A successful command supersedes the earlier failure.
    expect(seen[0]).not.toContain('OLD_FAILURE_LINE');
    expect(seen[0]).not.toContain('LAST FAILED TOOL OUTPUT');
    expect(seen[0]).toContain(
      'LAST COMMAND OUTPUT — after your last edit (current tree) (truncated):',
    );
    expect(seen[0]).toContain('2 passed in 0.1s');
    expect(checks).toHaveLength(1);
    expect(checks[0]?.digest).not.toContain('WORKING TREE DIFF');
    expect(checks[0]?.digest).not.toContain('2 passed in 0.1s');
    expect(checks[0]?.evidence).toEqual({
      changes: 1,
      failure: false,
      diff: true,
      output: true,
      commands: 1,
      chars: expect.any(Number),
      diffFilesShown: ['a.py'],
      outputLabel: 'current',
    });
  });

  it('sends only edits since the last check and carries the previous guidance (D49hh)', async () => {
    const seen: string[] = [];
    const checks: Extract<AgentEvent, { type: 'observer-check' }>[] = [];
    let treeDiff = 'diff --git a/a.py b/a.py\n+ FIRST';
    let checkNo = 0;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(req): Promise<TurnResponse> {
        seen.push((req.messages[0]?.content[0] as { text: string }).text);
        checkNo += 1;
        const action =
          checkNo === 1
            ? { action: 'guidance', message: 'Run the tests before reporting done.' }
            : { action: 'noop' };
        return {
          content: [{ type: 'text', text: JSON.stringify(action) }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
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
      {
        config: config(),
        env: { PLATO_KEY_STUB: 'sk-test' },
        provider: () => provider,
      },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    bus.on((event) => {
      if (event.type === 'observer-check') checks.push(event);
    });
    const notes: string[] = [];
    const watchers = watchObservers(
      handles,
      {
        bus,
        controller,
        task: 'do the work',
        workspaceDiff: async () => ({ text: treeDiff, truncated: false }),
      },
      {
        event: () => undefined,
        notice: (text) => notes.push(text),
        paused: () => undefined,
      },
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
      args: { path: 'new_test.py', content: 'FIRST_TOOL_EDIT = 1\n' },
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: 'pytest -q' },
      output: 'FIRST_TEST_OUTPUT',
    });
    await watchers.reviewTurn();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('FIRST_TOOL_EDIT = 1');
    expect(seen[0]).toContain('FIRST_TEST_OUTPUT');
    expect(notes.some((line) => line.includes('Run the tests before reporting done.'))).toBe(
      true,
    );

    // The next check sees the new tree diff, the previous guidance, and only
    // the edit made since the last check; the first edit is not repeated.
    treeDiff = 'diff --git a/a.py b/a.py\n+ SECOND';
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'write_file',
      phase: 'done',
      ok: true,
      args: { path: 'second_test.py', content: 'SECOND_TOOL_EDIT = 1\n' },
    });
    await watchers.reviewTurn();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('YOUR PREVIOUS GUIDANCE: Run the tests before reporting done.');
    expect(seen[1]).toContain('+ SECOND');
    expect(seen[1]).toContain('SECOND_TOOL_EDIT = 1');
    expect(seen[1]).not.toContain('FIRST_TOOL_EDIT = 1');
    expect(seen[1]).not.toContain('+ FIRST');
    expect(checks).toHaveLength(2);
    expect(checks[0]?.digest).not.toContain('YOUR PREVIOUS GUIDANCE');
    expect(checks[1]?.digest).toContain('YOUR PREVIOUS GUIDANCE: Run the tests before reporting done.');
  });

  it('resets the observer narration at each new turn (D49hk)', async () => {
    const seen: string[] = [];
    const checks: Extract<AgentEvent, { type: 'observer-check' }>[] = [];
    const { handles } = await createObservers(
      [
        {
          name: 'Aristotle',
          ref: 'stub:test-model',
          role: '',
          guidance: false,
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
    const watchers = watchObservers(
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
    bus.emit({ type: 'text', runId: 'r', text: 'OLD FINAL SUMMARY: no test added.' });
    bus.emit({ type: 'turn-started', runId: 'r', turn: 2 });
    bus.emit({ type: 'text', runId: 'r', text: 'New reply: added the test and reran it.' });
    await watchers.reviewTurn();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('New reply: added the test and reran it.');
    expect(seen[0]).not.toContain('OLD FINAL SUMMARY');
    expect(checks).toHaveLength(1);
  });

  it('keeps tool edits when the diff is truncated and notes a clean tracked tree (D49hh)', async () => {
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
    let diff = {
      text: 'diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n- old\n+ new\n…',
      truncated: true,
    };
    const watchers = watchObservers(
      handles,
      { bus, controller, task: 'do the work', workspaceDiff: async () => diff },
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
      args: { path: 'a.py', content: 'TRUNCATED_EDIT = 1\n' },
    });
    await watchers.reviewTurn();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('WORKING TREE DIFF — changes made during THIS run only (actual files, earlier uncommitted changes are not shown; truncated):');
    expect(seen[0]).toContain(
      'EDIT TOOL CHANGES SINCE YOUR LAST CHECK (the diff above is truncated):',
    );
    expect(seen[0]).toContain('--- a.py\nTRUNCATED_EDIT = 1');
    expect(checks[0]?.evidence).toEqual({
      changes: 1,
      failure: false,
      diff: true,
      output: false,
      chars: expect.any(Number),
      diffFilesShown: ['a.py'],
    });

    diff = { text: '', truncated: false };
    await watchers.reviewTurn();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('WORKING TREE DIFF: no tracked changes were made during this run (earlier uncommitted work is not shown; files may still be modified from before the run).');
    expect(seen[1]).not.toContain('WORKING TREE DIFF — changes made during THIS run only');
    expect(checks[1]?.evidence).toBeUndefined();
  });

  it('orders command output and handles background shells (D49hh)', async () => {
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
    const watchers = watchObservers(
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
    const shell = (ok: boolean, output: string, extra: Record<string, unknown> = {}) =>
      bus.emit({
        type: 'tool-event',
        runId: 'r',
        tool: 'shell',
        phase: 'done',
        ok,
        args: { command: 'pytest -q', ...extra },
        output,
      });

    shell(true, 'FIRST_PASS');
    await watchers.reviewTurn();
    expect(seen[0]).toContain('LAST COMMAND OUTPUT (truncated):');
    expect(seen[0]).toContain('shell pytest -q succeeded:\nFIRST_PASS');

    // A newer failure clears the older pass; a background relaunch of the same
    // command is not a result and must not clear the failure.
    shell(false, 'SECOND_FAIL');
    shell(true, 'started shell 1 (pid 10)', { run_in_background: true });
    await watchers.reviewTurn();
    expect(seen[1]).toContain('LAST FAILED TOOL OUTPUT (truncated):');
    expect(seen[1]).toContain('SECOND_FAIL');
    expect(seen[1]).not.toContain('FIRST_PASS');
    expect(seen[1]).not.toContain('LAST COMMAND OUTPUT');
    expect(checks[1]?.evidence).toMatchObject({ failure: true, output: false });

    // The background result arrives through bash_output with its status line.
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'bash_output',
      phase: 'done',
      ok: true,
      args: { id: '1' },
      output: 'shell 1 (exited 1)\nBG_FAILED',
    });
    await watchers.reviewTurn();
    expect(seen[2]).toContain('LAST COMMAND OUTPUT (truncated):');
    expect(seen[2]).toContain('bash_output: shell 1 (exited 1)\nBG_FAILED');
    expect(seen[2]).toContain('SECOND_FAIL');

    // The same command passing in the foreground resolves the failure.
    shell(true, 'THIRD_PASS');
    await watchers.reviewTurn();
    expect(seen[3]).toContain('shell pytest -q succeeded:\nTHIRD_PASS');
    expect(seen[3]).not.toContain('SECOND_FAIL');
    expect(checks[3]?.evidence).toMatchObject({ failure: false, output: true });
  });

  it('sends recent shell command history in full with a tree-state note and safe markers (D49hj)', async () => {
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
    const watchers = watchObservers(
      handles,
      { bus, controller, task: 'do the work' },
      { event: () => undefined, notice: () => undefined, paused: () => undefined },
    );
    bus.emit({ type: 'run-started', runId: 'r', task: 'do the work', model: 'stub:test-model', mode: 'auto' });
    const stash = 'git stash push -q -- a.py; python -m pytest -q; git stash pop -q';
    const long = 'python -m pytest tests/test_a.py -k "' + 'flag_'.repeat(120) + '" --maxfail=1';
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: stash },
      output: 'STASH_OUTPUT',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: long },
      output: '2 passed',
    });
    await watchers.reviewTurn();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('RECENT SHELL COMMANDS (most recent last, truncated):');
    expect(seen[0]).toContain(stash);
    expect(seen[0]).toContain('NOTE: this command uses git stash;');
    expect(seen[0]).toContain('flag_');
    expect(seen[0]).toContain('--maxfail=1');
    expect(checks[0]?.digest).not.toContain('RECENT SHELL COMMANDS');
    expect(checks[0]?.evidence).toMatchObject({
      commands: 2,
      commandContext: 'stash',
      commandTruncated: true,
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
    const review = watchers.reviewTurn();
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
    await review;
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
    // The price is metered into the totals and the record, never shown.
    const line = observerSummary(handles) ?? '';
    expect(line).toBe('observer 1 check · 0 interventions · 2 tok');
    expect(line).not.toContain('$');
  });

  it('writes observer token totals in k and M (D49ku)', async () => {
    const summaryFor = async (inputTokens: number, outputTokens: number): Promise<string> => {
      const provider: ChatProvider = {
        id: 'openai',
        async completeTurn(): Promise<TurnResponse> {
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens, outputTokens },
            stopReason: 'stop',
          };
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
        { config: config(), env: { PLATO_KEY_STUB: 'sk-test' }, provider: () => provider },
      );
      await handles[0]!.agent.observe('t', []);
      return observerSummary(handles) ?? '';
    };
    expect(await summaryFor(18_000, 948)).toBe('observer 1 check · 0 interventions · 18.9k tok');
    expect(await summaryFor(1_000_000, 234_567)).toBe('observer 1 check · 0 interventions · 1.2M tok');
    expect(await summaryFor(5, 2)).toBe('observer 1 check · 0 interventions · 7 tok');
  });
});

describe('completion gate (reviewFinal)', () => {
  async function setupObserver(
    provider: () => ChatProvider,
    maxInterventions = 5,
  ) {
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
        provider,
      },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    const events: AgentEvent[] = [];
    const notices: string[] = [];
    bus.on((event) => events.push(event));
    const watchers = watchObservers(
      handles,
      { bus, controller, task: 'fix the bug' },
      {
        event: () => undefined,
        notice: (text) => notices.push(text),
        paused: () => undefined,
      },
    );
    bus.emit({
      type: 'run-started',
      runId: 'r1',
      task: 'fix the bug',
      model: 'stub:test-model',
      mode: 'edit',
    });
    return { handles, bus, controller, events, notices, watchers };
  }

  it('reviews the final answer with evidence and marks the check as final', async () => {
    const seen: string[] = [];
    const { controller, events, notices, watchers } = await setupObserver(() => ({
      id: 'openai',
      async completeTurn(req) {
        seen.push((req.messages[0]?.content[0] as { text: string }).text);
        return {
          content: [
            { type: 'text', text: '{"action":"guidance","message":"add the missing test"}' },
          ],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    }));
    await watchers.reviewFinal('I fixed the bug. All tests pass.');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('FINAL ANSWER REVIEW');
    expect(seen[0]).toContain('I fixed the bug. All tests pass.');
    const check = events.find((e) => e.type === 'observer-check');
    expect(check).toMatchObject({
      type: 'observer-check',
      action: 'guidance',
      final: true,
    });
    expect(controller.drainGuidance()).toEqual([
      { text: 'add the missing test', from: 'observer' },
    ]);
    expect(notices).toContain('[Aristotle] guidance: add the missing test');
  });

  it('runs the final review after the budget is spent, with one guidance beyond the cap', async () => {
    let calls = 0;
    const { handles, events, notices, watchers } = await setupObserver(
      () => ({
        id: 'openai',
        async completeTurn() {
          calls += 1;
          return {
            content: [{ type: 'text', text: `{"action":"guidance","message":"g${calls}"}` }],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: 'stop',
          };
        },
      }),
      1,
    );
    await watchers.reviewTurn();
    expect(calls).toBe(1);
    expect(handles[0]?.agent.exhausted).toBe(true);
    await watchers.reviewFinal('done');
    // Observer hardening A: the spent budget does not skip the final review,
    // and the one guidance beyond the cap is accepted.
    expect(calls).toBe(2);
    expect(handles[0]?.agent.finalGuidanceBeyondCap).toBe(1);
    expect(notices).toContain('[Aristotle] guidance: g2');
    const before = events.filter((e) => e.type === 'observer-check').length;
    await watchers.reviewFinal('done again');
    // A second final answer gets no further guidance: core refuses it after the
    // one beyond-cap guidance has been used, so the check ends as a noop.
    expect(handles[0]?.agent.finalGuidanceBeyondCap).toBe(1);
    expect(notices.filter((n) => n.startsWith('[Aristotle] guidance:'))).toEqual([
      '[Aristotle] guidance: g1',
      '[Aristotle] guidance: g2',
    ]);
    const checks = events.filter((e) => e.type === 'observer-check');
    expect(checks.length).toBe(before + 1);
    expect(checks.at(-1)).toMatchObject({ final: true, action: 'noop' });
  });

  it('shows the other philosopher the guidance sent so far, with its author (observer hardening D)', async () => {
    const seen: Record<string, string[]> = { Aristotle: [], Pythagoras: [] };
    const providerFor = (name: string, action: object): ChatProvider => ({
      id: 'openai',
      async completeTurn(req) {
        const block = req.messages[0]?.content[0] as { text?: string } | undefined;
        seen[name]!.push(block?.text ?? '');
        return {
          content: [{ type: 'text', text: JSON.stringify(action) }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    });
    const spec = (name: string): ObserverSpec => ({
      name,
      ref: 'stub:test-model',
      role: '',
      guidance: true,
      pause: false,
      cancel: false,
      maxInterventions: 5,
      hex: '#ffffff',
    });
    const { handles } = await createObservers([spec('Aristotle'), spec('Pythagoras')], {
      config: config(),
      env: { PLATO_KEY_STUB: 'sk-test' },
      provider: (s) =>
        s.name === 'Aristotle'
          ? providerFor('Aristotle', {
              action: 'guidance',
              message: 'check the parser edge case',
            })
          : providerFor('Pythagoras', { action: 'noop' }),
    });
    const bus = new AgentBus();
    const controller = new RunController();
    const watchers = watchObservers(
      handles,
      { bus, controller, task: 'fix the parser' },
      { event: () => undefined, notice: () => undefined, paused: () => undefined },
    );
    bus.emit({
      type: 'run-started',
      runId: 'r',
      task: 'fix the parser',
      model: 'stub:test-model',
      mode: 'edit',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'read_file',
      phase: 'done',
      ok: true,
      args: { path: 'a.ts' },
    });
    await watchers.reviewTurn();
    await watchers.reviewTurn();
    expect(seen['Pythagoras']).toHaveLength(2);
    expect(seen['Pythagoras']![0]).not.toContain('GUIDANCE SENT SO FAR IN THIS RUN');
    expect(seen['Pythagoras']![1]).toContain('GUIDANCE SENT SO FAR IN THIS RUN (all philosophers):');
    expect(seen['Pythagoras']![1]).toContain('- Aristotle: check the parser edge case');
    expect(seen['Aristotle']![1]).toContain('- Aristotle: check the parser edge case');
  });

  it('reviewTurn awaits the live check before returning its guidance', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const { controller, events, watchers } = await setupObserver(() => ({
      id: 'openai',
      async completeTurn() {
        calls += 1;
        await gate;
        return {
          content: [
            { type: 'text', text: '{"action":"guidance","message":"verify the test"}' },
          ],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    }));
    let done = false;
    const review = watchers.reviewTurn().then(() => {
      done = true;
    });
    await delay(10);
    expect(calls).toBe(1);
    expect(done).toBe(false);
    release();
    await review;
    expect(done).toBe(true);
    const checks = events.filter((e) => e.type === 'observer-check');
    expect(checks).toHaveLength(1);
    expect(checks[0]).not.toHaveProperty('final');
    expect(controller.drainGuidance()).toHaveLength(1);
  });
});

describe('observer digest state labels (observer hardening C)', () => {
  async function setupOne() {
    const seen: string[] = [];
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(req) {
        const block = req.messages[0]?.content[0] as { text?: string } | undefined;
        seen.push(block?.text ?? '');
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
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
      { config: config(), env: { PLATO_KEY_STUB: 'sk-test' }, provider: () => provider },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    const watchers = watchObservers(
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
    return { seen, bus, watchers };
  }

  it('shows the full long command in the tool line and marks a cut command visibly (C1)', async () => {
    const { seen, bus, watchers } = await setupOne();
    const long =
      'python -m pytest tests/test_a.py -k "' + 'flag_'.repeat(24) + '" --maxfail=1';
    const huge = `echo ${'x'.repeat(700)}`;
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: long },
      output: 'PASS',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: huge },
      output: 'PASS',
    });
    await watchers.reviewTurn();
    expect(seen[0]).toContain(`[tool] shell ${long} done`);
    expect(seen[0]).toContain('[INCOMPLETE COMMAND — cut at 600 characters]');
  });

  it('labels output current after an edit and stale when an edit lands later (C2)', async () => {
    const { seen, bus, watchers } = await setupOne();
    const shell = (output: string) =>
      bus.emit({
        type: 'tool-event',
        runId: 'r',
        tool: 'shell',
        phase: 'done',
        ok: true,
        args: { command: 'pytest -q' },
        output,
      });
    shell('OLD_PASS');
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'write_file',
      phase: 'done',
      ok: true,
      args: { path: 'src/a.ts', content: 'export const a = 1;\n' },
    });
    await watchers.reviewTurn();
    expect(seen[0]).toContain(
      'LAST COMMAND OUTPUT — STALE: from before your last edit; not a current result (truncated):',
    );
    shell('NEW_PASS');
    await watchers.reviewTurn();
    expect(seen[1]).toContain(
      'LAST COMMAND OUTPUT — after your last edit (current tree) (truncated):',
    );
    expect(seen[1]).toContain('NEW_PASS');
  });

  it('labels a command and its output run under git stash as the tree without the change (C3)', async () => {
    const { seen, bus, watchers } = await setupOne();
    const shell = (command: string, output: string) =>
      bus.emit({
        type: 'tool-event',
        runId: 'r',
        tool: 'shell',
        phase: 'done',
        ok: true,
        args: { command },
        output,
      });
    shell('git stash push -q -- a.py', 'Saved working directory');
    shell('pytest -q', 'STASHED_PASS');
    await watchers.reviewTurn();
    expect(seen[0]).toContain(
      'LAST COMMAND OUTPUT — TREE WITHOUT YOUR CHANGE: this command ran while git stash was active (truncated):',
    );
    expect(seen[0]).toContain('2. pytest -q [TREE WITHOUT YOUR CHANGE]');
    shell('git stash pop -q', 'Dropped refs/stash');
    shell('pytest -q', 'REAL_PASS');
    await watchers.reviewTurn();
    expect(seen[1]).toContain('LAST COMMAND OUTPUT (truncated):');
    expect(seen[1]).toContain('REAL_PASS');
  });
});

describe('observer digest no-op edits (provenance)', () => {
  it('names an edit-tool call that applied nothing as a no-op on the next check', async () => {
    const seen: string[] = [];
    const checks: Extract<AgentEvent, { type: 'observer-check' }>[] = [];
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(req) {
        const block = req.messages[0]?.content[0] as { text?: string } | undefined;
        seen.push(block?.text ?? '');
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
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
      { config: config(), env: { PLATO_KEY_STUB: 'sk-test' }, provider: () => provider },
    );
    const bus = new AgentBus();
    const controller = new RunController();
    bus.on((event) => {
      if (event.type === 'observer-check') checks.push(event);
    });
    const watchers = watchObservers(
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
      tool: 'apply_diff',
      phase: 'done',
      ok: true,
      args: { path: 'tests/test_residue.py', diffs: [{ search: 'a', replace: 'a' }] },
      output: 'no change: the SEARCH and REPLACE blocks are identical — nothing was written',
    });
    await watchers.reviewTurn();
    expect(seen[0]).toContain('EDIT-TOOL CALLS THAT CHANGED NOTHING (no change applied):');
    expect(seen[0]).toContain('- apply_diff tests/test_residue.py: no change applied');
    expect(checks[0]?.evidence).toMatchObject({ noopEdits: 1 });
    // A real change is not labelled a no-op.
    bus.emit({
      type: 'tool-event',
      runId: 'r',
      tool: 'apply_diff',
      phase: 'done',
      ok: true,
      args: { path: 'src/a.ts', diffs: [{ search: 'a', replace: 'b' }] },
      output: 'applied 1 block(s)',
    });
    await watchers.reviewTurn();
    expect(seen[1]).toContain('- apply_diff tests/test_residue.py: no change applied');
    expect(checks[1]?.evidence).toMatchObject({ noopEdits: 1 });
  });
});
