import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CORE_FIXED_PROMPT,
  DEFAULT_PLATO_BODY,
  fixedOverheadTokens,
  historyTokens,
  retainedTokens,
  toolDeclarations,
  type ChatProvider,
  type TurnRequest,
  type TurnResponse,
} from '@applivity/plato-core';
import {
  LEGACY_OVERHEAD_TOKENS,
  overheadFor,
  resolveCompactionInsert,
  retainedContextTokens,
  toolRowFromEvent,
  withCompactionRow,
  type ChatRow,
  type PendingCompaction,
} from '../src/compaction.js';
import type { PlatoConfig } from '../src/config.js';
import { runsDir } from '../src/host.js';
import { Session } from '../src/session.js';
import {
  latestSession,
  loadSession,
  saveSession,
  sessionsDir,
  type StoredSession,
} from '../src/sessions.js';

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
  const dir = tempDir('plato-cli-carry-state-');
  return {
    PLATO_CONFIG_DIR: join(dir, 'config'),
    PLATO_DATA_DIR: join(dir, 'data'),
    PLATO_HOME: join(dir, 'home'),
    PLATO_DISABLE_KEYRING: '1',
  };
}

function config(
  mode: PlatoConfig['mode'] = 'edit',
  overrides: Partial<PlatoConfig> = {},
): PlatoConfig {
  return {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode,
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
    ...overrides,
  };
}

const offline = (async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

const COMPACT_PREFIX = 'You are a context compactor';

function textResponse(text: string): TurnResponse {
  return {
    content: [{ type: 'text', text }],
    usage: { inputTokens: 10, outputTokens: 5 },
    stopReason: 'stop',
  };
}

function toolResponse(id: string, name: string, input: Record<string, unknown>): TurnResponse {
  return {
    content: [{ type: 'tool_use', id, name, input }],
    usage: { inputTokens: 10, outputTokens: 5 },
    stopReason: 'tool_use',
  };
}

type Step = { tool?: { name: string; input: Record<string, unknown> }; text?: string };

function scripted(steps: Step[], onTurn?: (request: TurnRequest) => void): ChatProvider {
  let step = 0;
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      onTurn?.(request);
      const next = steps[step] ?? { text: 'Done.' };
      step += 1;
      if (next.tool !== undefined) {
        return toolResponse(`call-${step}`, next.tool.name, next.tool.input);
      }
      return textResponse(next.text ?? '');
    },
  };
}

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe('persisted compaction boundary mapping (2026-12-19)', () => {
  const rows: ChatRow[] = [
    { k: 'msg', cls: 'you', text: 'task' },
    { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'a.ts', callId: 'call-1' },
    { k: 'msg', cls: 'bot', text: 'answer' },
    { k: 'tool', tool: 'shell', phase: 'done', ok: true, digest: 'ls', callId: 'call-2' },
  ];

  it('maps task, tool, row and end boundaries to the right insert index', () => {
    expect(resolveCompactionInsert(rows, { kind: 'task' }, 0)).toBe(0);
    expect(resolveCompactionInsert(rows, { kind: 'task' }, 1)).toBe(1);
    expect(resolveCompactionInsert(rows, { kind: 'tool', callId: 'call-2' }, 0)).toBe(3);
    expect(resolveCompactionInsert(rows, { kind: 'tool', callId: 'missing' }, 0)).toBe(
      rows.length,
    );
    expect(resolveCompactionInsert(rows, { kind: 'row', index: 2 }, 0)).toBe(2);
    expect(resolveCompactionInsert(rows, { kind: 'row', index: 99 }, 0)).toBe(rows.length);
    expect(resolveCompactionInsert(rows, { kind: 'end' }, 0)).toBe(rows.length);
  });

  it('inserts one summary row at the boundary and keeps every original row', () => {
    const pending: PendingCompaction = {
      summary: 'S',
      keptFrom: { kind: 'tool', callId: 'call-2' },
    };
    const out = withCompactionRow(rows, pending, 0);
    expect(out).toHaveLength(rows.length + 1);
    expect(out.filter((row) => row.k === 'compact')).toEqual([{ k: 'compact', text: 'S' }]);
    expect(out[3]).toEqual({ k: 'compact', text: 'S' });
    const originals = out.filter((row) => row.k !== 'compact');
    expect(originals.every((row, index) => row === rows[index])).toBe(true);
    expect(rows).toHaveLength(4);
  });

  it('builds a tool row with digest, excerpt, callId and refusal reason', () => {
    const row = toolRowFromEvent({
      tool: 'read_file',
      phase: 'done',
      ok: true,
      id: 't1',
      excerpt: 'bounded piece',
      args: { path: 'a.ts' },
    });
    expect(row).toMatchObject({
      k: 'tool',
      tool: 'read_file',
      phase: 'done',
      ok: true,
      callId: 't1',
      excerpt: 'bounded piece',
      digest: 'a.ts',
    });
    expect(row.digest).not.toContain('bounded piece');
    const refused = toolRowFromEvent({
      tool: 'shell',
      phase: 'refused',
      reason: 'containment',
      id: 't2',
      args: { command: 'cat ../outside' },
    });
    expect(refused.reason).toBe('containment');
    expect(refused.digest).toBe('cat ../outside');
    expect(refused.excerpt).toBeUndefined();
  });

  it('measures 0 for an empty log and the legacy estimate only with a known window', () => {
    expect(overheadFor([], 500, 1000)).toBe(0);
    expect(overheadFor([], undefined, 1000)).toBe(0);
    const log: ChatRow[] = [{ k: 'msg', cls: 'you', text: 'hello' }];
    expect(overheadFor(log, 1234, 1000)).toBe(1234);
    expect(overheadFor(log, undefined, undefined)).toBe(0);
    expect(overheadFor(log, undefined, 1000)).toBe(LEGACY_OVERHEAD_TOKENS);
    expect(LEGACY_OVERHEAD_TOKENS).toBeGreaterThan(0);
  });

  it('counts the core fixed layer in the legacy overhead estimate (D49jk)', () => {
    // The built-in core layer plus the bundled body and the host's default
    // tools — compared with the current prompt, not a frozen number, because
    // the core prompt keeps moving (D49jm, D49jo).
    const tools = toolDeclarations({
      modeRequest: true,
      listSessions: true,
      sendToSession: true,
    });
    const withCore = fixedOverheadTokens(
      CORE_FIXED_PROMPT + '\n\n' + DEFAULT_PLATO_BODY,
      tools,
    );
    expect(LEGACY_OVERHEAD_TOKENS).toBe(withCore);
    // The core layer adds real weight over the bundled body alone.
    expect(withCore).toBeGreaterThan(fixedOverheadTokens(DEFAULT_PLATO_BODY, tools));
  });

  it('measures status with the request cap while the fold threshold stays uncapped', () => {
    const many: ChatRow[] = Array.from({ length: 6 }, (_, index) => ({
      k: 'msg',
      cls: index % 2 === 0 ? 'you' : 'bot',
      text: `m${index} `.padEnd(1000, 'x'),
    }));
    expect(retainedContextTokens(many, 500, undefined, 0.8)).toBe(
      retainedTokens(many, 500),
    );
    const capped = retainedContextTokens(many, 500, 1000, 0.8);
    expect(capped).toBe(retainedTokens(many, 500, 800));
    expect(capped).toBeLessThan(retainedTokens(many, 500));
  });
});

describe('retained context status (2026-12-19)', () => {
  it('shows measured overhead plus history and recomputes it after a run', async () => {
    const root = tempDir('plato-cli-carry-status-');
    const env = environment();
    const active = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'done' }]),
      fetchImpl: offline,
      maxContext: 50_000,
    });
    await active.submit('hello');
    const status = active.getSnapshot().status;
    const saved = latestSession(root, env);
    expect(saved?.overheadTokens).toBeGreaterThan(0);
    const overhead = saved!.overheadTokens!;
    expect(status.contextWindow).toBe(50_000);
    expect(status.contextTokens).toBe(
      retainedContextTokens(active.log, overhead, 50_000, 0.8),
    );
    expect(status.contextTokens).toBe(
      overhead + historyTokens(active.log, Math.floor(50_000 * 0.8)),
    );
    expect(status.contextDue).toBe(false);
  });

  it('uses stored overhead on resume, a legacy fallback without it, and marks due from the uncapped total', async () => {
    const root = tempDir('plato-cli-carry-resume-');
    const env = environment();
    const log: ChatRow[] = [
      { k: 'msg', cls: 'you', text: 'question' },
      { k: 'msg', cls: 'bot', text: 'answer' },
    ];
    const base: StoredSession = {
      id: 's1',
      title: '',
      createdAt: '2026-12-19T00:00:00.000Z',
      updatedAt: '2026-12-19T00:00:00.000Z',
      model: 'stub:test-model',
      mode: 'auto',
      team: 'solo',
      history: [],
      log,
      overheadTokens: 9000,
    };
    const stored = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'should not run' }]),
      fetchImpl: offline,
      maxContext: 10_000,
      stored: base,
    });
    await waitUntil(
      () => stored.getSnapshot().status.contextWindow !== undefined,
      'the known window',
    );
    const status = stored.getSnapshot().status;
    expect(status.contextTokens).toBe(
      retainedContextTokens(log, 9000, 10_000, 0.8),
    );
    // History alone is tiny; only overhead pushes the retained total over the line.
    expect(retainedTokens(log, 0)).toBeLessThan(10_000 * 0.8);
    expect(status.contextDue).toBe(true);

    const legacyBase: StoredSession = { ...base, id: 's2' };
    delete legacyBase.overheadTokens;
    const legacy = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'should not run' }]),
      fetchImpl: offline,
      maxContext: 10_000,
      stored: legacyBase,
    });
    await waitUntil(
      () => legacy.getSnapshot().status.contextWindow !== undefined,
      'the legacy window',
    );
    expect(legacy.getSnapshot().status.contextTokens).toBe(
      retainedContextTokens(log, LEGACY_OVERHEAD_TOKENS, 10_000, 0.8),
    );
    expect(legacy.getSnapshot().status.contextTokens).toBeGreaterThan(historyTokens(log));

    // An empty conversation retains nothing even when an earlier run measured
    // the overhead for this model.
    const emptyBase: StoredSession = { ...base, id: 's3', log: [] };
    const empty = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'should not run' }]),
      fetchImpl: offline,
      maxContext: 10_000,
      stored: emptyBase,
    });
    await waitUntil(
      () => empty.getSnapshot().status.contextWindow !== undefined,
      'the empty window',
    );
    expect(empty.getSnapshot().status.contextTokens).toBe(0);

    await stored.handleCommand('/new');
    expect(stored.getSnapshot().status.contextTokens).toBe(0);
  });

  it('does not count streaming text as retained context', async () => {
    const root = tempDir('plato-cli-carry-stream-');
    const env = environment();
    let emit: ((text: string) => void) | undefined;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        emit = request.onDelta;
        return await new Promise<TurnResponse>((_, reject) => {
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      },
    };
    const active = new Session({
      root,
      config: config('auto'),
      env,
      provider,
      fetchImpl: offline,
      maxContext: 50_000,
    });
    const done = active.submit('go');
    await waitUntil(() => emit !== undefined, 'the streaming callback');
    emit!('short');
    await waitUntil(() => active.getSnapshot().streaming === 'short', 'the first delta');
    const first = active.getSnapshot().status.contextTokens;
    // onDelta takes deltas, so the cumulative streamed text grows past 20k.
    emit!('x'.repeat(20_000));
    await waitUntil(
      () => active.getSnapshot().streaming.length > 20_000,
      'the long delta',
    );
    expect(active.getSnapshot().status.contextTokens).toBe(first);
    active.cancel();
    await done;
    expect(active.getSnapshot().status.contextTokens).toBe(first);
  });
});

describe('tool receipts through session save and transcript (2026-12-19)', () => {
  it('persists excerpt, callId, digest and reason, never raw output or args', async () => {
    const root = tempDir('plato-cli-carry-session-');
    const env = environment();
    const body =
      'HEAD-' + 'a'.repeat(2000) + 'MIDDLE_RAW_MARKER' + 'b'.repeat(2000) + '-TAIL';
    writeFileSync(join(root, 'big.txt'), body);
    const active = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([
        { tool: { name: 'read_file', input: { path: 'big.txt' } } },
        { text: 'done' },
      ]),
      fetchImpl: offline,
      maxContext: 50_000,
    });
    await active.submit('read the big file');

    const toolRow = active.log.find((row) => row.k === 'tool');
    expect(toolRow).toBeDefined();
    expect(toolRow?.callId).toBe('call-1');
    expect(toolRow?.digest).toBe('big.txt');
    expect(toolRow?.excerpt).toContain('HEAD-');
    expect(toolRow?.excerpt).toContain('-TAIL');
    expect(toolRow?.excerpt).not.toContain('MIDDLE_RAW_MARKER');

    const saved = latestSession(root, env);
    expect(saved).not.toBeNull();
    const savedTool = saved?.log?.find((row) => row.k === 'tool');
    expect(savedTool?.callId).toBe('call-1');
    expect(savedTool?.excerpt).toBe(toolRow?.excerpt);
    const filePath = join(sessionsDir(root, env), `${saved!.id}.json`);
    const raw = readFileSync(filePath, 'utf8');
    expect(raw).toContain('HEAD-');
    // The row log keeps the bounded excerpt; Full results keeps the exact
    // tool result in the session's raw history (D49kp).
    expect(JSON.stringify(saved?.log)).not.toContain('MIDDLE_RAW_MARKER');
    expect(JSON.stringify(saved?.rawMessages)).toContain('MIDDLE_RAW_MARKER');
    expect(raw).not.toContain('"args"');
    expect(raw).not.toContain('"output"');
    expect(statSync(filePath).mode & 0o777).toBe(0o600);

    const loaded = loadSession(root, env, saved!.id);
    expect(loaded?.overheadTokens).toBe(saved?.overheadTokens);
    expect(loaded?.log?.find((row) => row.k === 'tool')?.excerpt).toBe(
      toolRow?.excerpt,
    );
    expect(loaded?.log?.find((row) => row.k === 'tool')?.callId).toBe('call-1');

    // The run transcript carries no raw output, arguments or excerpt.
    const runs = readdirSync(runsDir(root, env)).filter((name) => name.endsWith('.jsonl'));
    expect(runs.length).toBeGreaterThan(0);
    const transcript = readFileSync(join(runsDir(root, env), runs[0]!), 'utf8');
    expect(transcript).not.toContain('MIDDLE_RAW_MARKER');
    expect(transcript).not.toContain('HEAD-');
    expect(transcript).not.toContain('big.txt');
    expect(transcript).not.toContain('"args"');
  });

  it('saves a refused guard call with its digest and reason', async () => {
    const root = tempDir('plato-cli-carry-refusal-');
    const env = environment();
    writeFileSync(join(root, '.env'), 'API_KEY=protected-value\n');
    const active = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([
        { tool: { name: 'shell', input: { command: 'cat .env' } } },
        { text: 'done' },
      ]),
      fetchImpl: offline,
      maxContext: 50_000,
    });
    await active.submit('read the env file');
    const row = active.log.find((entry) => entry.k === 'tool');
    expect(row?.phase).toBe('refused');
    expect(row?.reason).toBe('secret');
    expect(row?.digest).toBe('cat .env');
    const saved = latestSession(root, env);
    const savedRow = saved?.log?.find((entry) => entry.k === 'tool');
    expect(savedRow?.reason).toBe('secret');
    expect(savedRow?.digest).toBe('cat .env');
  });
});

describe('in-run compaction persisted once (2026-12-19)', () => {
  it('previews the pending summary in the live share and writes one compact row at run end', async () => {
    const root = tempDir('plato-cli-carry-compact-');
    const env = environment();
    writeFileSync(join(root, 'tiny.txt'), 'small tool output');
    const window = 5000;
    let active!: Session;
    let normalCalls = 0;
    let compactorCalls = 0;
    let secondStarted!: () => void;
    let releaseSecond!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      secondStarted = resolve;
    });
    const releasePromise = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let recordedTokens: number | undefined;
    let logDuringRun: ChatRow[] | undefined;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        if (request.system.startsWith(COMPACT_PREFIX)) {
          compactorCalls += 1;
          return textResponse('RUN SUMMARY');
        }
        normalCalls += 1;
        if (normalCalls === 1) {
          void active.handleCommand('/compact');
          return toolResponse('call-1', 'read_file', { path: 'tiny.txt' });
        }
        secondStarted();
        await releasePromise;
        recordedTokens = active.getSnapshot().status.contextTokens;
        logDuringRun = [...active.log];
        return textResponse('Done.');
      },
    };
    active = new Session({
      root,
      config: config('auto'),
      env,
      provider,
      fetchImpl: offline,
      maxContext: window,
    });
    const done = active.submit('t'.repeat(10_000));
    await startedPromise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    releaseSecond();
    await done;

    // One compact row, at the tool receipt's boundary, originals kept in order.
    const compactRows = active.log.filter((row) => row.k === 'compact');
    expect(compactRows).toHaveLength(1);
    expect(compactRows[0]?.text).toBe('RUN SUMMARY');
    expect(active.log.findIndex((row) => row.k === 'compact')).toBe(1);
    const withoutCompact = active.log.filter((row) => row.k !== 'compact');
    expect(withoutCompact.map((row) => row.k)).toEqual(['msg', 'tool', 'msg']);
    expect(withoutCompact[1]?.callId).toBe('call-1');
    expect(withoutCompact[2]?.text).toBe('Done.');

    // The displayed share during the run used the preview, not the unsummarised log.
    const saved = latestSession(root, env);
    expect(saved?.overheadTokens).toBeGreaterThan(0);
    const overhead = saved!.overheadTokens!;
    expect(logDuringRun).toBeDefined();
    const preview = withCompactionRow(
      logDuringRun!,
      { summary: 'RUN SUMMARY', keptFrom: { kind: 'tool', callId: 'call-1' } },
      0,
    );
    expect(recordedTokens).toBe(
      retainedContextTokens(preview, overhead, window, 0.8),
    );
    expect(recordedTokens).toBeLessThan(
      retainedContextTokens(logDuringRun!, overhead, window, 0.8),
    );

    // No second fold after the run: the run already compacted.
    expect(compactorCalls).toBe(1);

    // The transcript never carries the summary; the session log keeps every row.
    const runs = readdirSync(runsDir(root, env)).filter((name) => name.endsWith('.jsonl'));
    const transcript = readFileSync(join(runsDir(root, env), runs[0]!), 'utf8');
    expect(transcript).not.toContain('RUN SUMMARY');
    expect(saved?.log?.filter((row) => row.k === 'compact')).toHaveLength(1);
    expect(saved?.log?.filter((row) => row.k !== 'compact')).toHaveLength(3);
  });

  it('reloads a saved session and recomputes the same retained figure', async () => {
    const root = tempDir('plato-cli-carry-reload-');
    const env = environment();
    const log: ChatRow[] = [
      { k: 'msg', cls: 'you', text: 'old question' },
      { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'a.ts', excerpt: 'piece' },
      { k: 'compact', text: 'earlier fact' },
      { k: 'msg', cls: 'bot', text: 'old answer' },
    ];
    const session: StoredSession = {
      id: '20261219000000-abcd',
      title: 'saved',
      createdAt: '2026-12-19T00:00:00.000Z',
      updatedAt: '2026-12-19T00:00:00.000Z',
      model: 'stub:test-model',
      mode: 'edit',
      team: 'solo',
      history: [],
      log,
      overheadTokens: 4039,
    };
    saveSession(root, env, session);
    const loaded = loadSession(root, env, session.id);
    expect(loaded?.log).toEqual(log);
    const active = new Session({
      root,
      config: config('edit'),
      env,
      provider: scripted([{ text: 'x' }]),
      fetchImpl: offline,
      stored: loaded!,
    });
    await waitUntil(
      () => active.getSnapshot().status.contextWindow !== undefined,
      'the window',
    );
    const window = active.getSnapshot().status.contextWindow!;
    expect(active.getSnapshot().status.contextTokens).toBe(
      retainedContextTokens(active.log, 4039, window, 0.8),
    );
  });
});
