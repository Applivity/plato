import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ChatProvider,
  TurnRequest,
  TurnResponse,
} from '@applivity/plato-core';
import type { PlatoConfig } from '../src/config.js';
import { withoutRawFoldSummaries, type ChatRow } from '../src/compaction.js';
import { runsDir, runTask } from '../src/host.js';
import {
  MEMORY_CONFIRM_BODY,
  MEMORY_CONFIRM_OPTIONS,
  MEMORY_INVALID,
  MEMORY_PENDING,
} from '../src/memory.js';
import { Session } from '../src/session.js';
import { runSessions } from '../src/sessionsCommand.js';
import {
  createSession,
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
  const dir = tempDir('plato-cli-memory-state-');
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

type Step = { tool?: { name: string; input: Record<string, unknown> }; text?: string };

function scripted(
  steps: Step[],
  onTurn?: (request: TurnRequest) => void,
  gate?: { atStep?: number; started: Promise<void>; release: Promise<void> },
): ChatProvider {
  let step = 0;
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      onTurn?.(request);
      if (gate !== undefined && step === (gate.atStep ?? 0)) {
        await gate.started;
        await gate.release;
      }
      const next = steps[step] ?? { text: 'Done.' };
      step += 1;
      if (next.tool !== undefined) {
        return {
          content: [
            {
              type: 'tool_use',
              id: `call-${step}`,
              name: next.tool.name,
              input: next.tool.input,
            },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'tool_use',
        };
      }
      return {
        content: [{ type: 'text', text: next.text ?? '' }],
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'stop',
      };
    },
  };
}

function session(options: {
  root?: string;
  env?: Record<string, string>;
  provider: ChatProvider;
  configOverrides?: Partial<PlatoConfig>;
  stored?: StoredSession;
  maxContext?: number;
}): Session {
  const root = options.root ?? tempDir('plato-cli-memory-root-');
  const env = options.env ?? environment();
  return new Session({
    root,
    config: config(options.configOverrides),
    env,
    provider: options.provider,
    fetchImpl: offline,
    ...(options.stored === undefined ? {} : { stored: options.stored }),
    ...(options.maxContext === undefined ? {} : { maxContext: options.maxContext }),
  });
}

function noticeTexts(active: Session): string[] {
  return active
    .getSnapshot()
    .rows.filter((row) => row.kind === 'notice')
    .map((row) => row.text);
}

function snapshotRequest(request: TurnRequest): string {
  return JSON.stringify(
    request.messages.map((message) => ({ role: message.role, content: message.content })),
  );
}

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const BODY =
  'HEAD-' + 'a'.repeat(1200) + 'RAW_FULL_MARKER' + 'b'.repeat(1200) + '-TAIL';

describe('Plato Memory settings and per-chat mode', () => {
  it('asks before deleting full results, without the dropped reassurance sentence', () => {
    expect(MEMORY_CONFIRM_BODY).toBe(
      'Switch this chat to short notes? Plato will delete the full results saved here. ' +
        'New messages will keep short notes only.',
    );
    expect(MEMORY_CONFIRM_BODY).not.toContain('not affected');
  });

  it('seeds a new chat from the config default, while a saved chat keeps its own mode', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const freshFull = session({
      root,
      env,
      provider: scripted([{ text: 'Done.' }]),
      configOverrides: { memoryMode: 'full' },
    });
    expect(freshFull.getSnapshot().status.memoryMode).toBe('full');

    // A legacy saved session (no memoryMode field) is short even when the
    // config default is now full.
    const legacy = createSession('stub:test-model', 'auto', 'solo');
    delete legacy.memoryMode;
    saveSession(root, env, legacy);
    const resumed = session({
      root,
      env,
      provider: scripted([{ text: 'Done.' }]),
      configOverrides: { memoryMode: 'full' },
      stored: loadSession(root, env, legacy.id) ?? undefined,
    });
    expect(resumed.getSnapshot().status.memoryMode).toBe('short');
  });

  it('persists a switch and reopens with the saved chat mode', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const active = session({
      root,
      env,
      provider: scripted([{ text: 'First.' }, { text: 'Second.' }]),
    });
    await active.submit('first');
    await active.handleCommand('/memory full');
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    expect(noticeTexts(active)).toContain(
      'Full results from your next message on. Earlier messages stay short notes.',
    );
    const saved = loadSession(root, env, active.sessionId);
    expect(saved?.memoryMode).toBe('full');

    // A new session seeded short still resumes the saved chat as full.
    const reopened = session({
      root,
      env,
      provider: scripted([{ text: 'Third.' }]),
      configOverrides: { memoryMode: 'short' },
      stored: loadSession(root, env, active.sessionId) ?? undefined,
    });
    expect(reopened.getSnapshot().status.memoryMode).toBe('full');
    await reopened.handleCommand('/memory');
    expect(noticeTexts(reopened)).toContain('Plato Memory: Full results');
  });

  it('shows /memory, handles invalid arguments, and switches on a new chat', async () => {
    const active = session({
      provider: scripted([{ text: 'Done.' }]),
    });
    await active.handleCommand('/memory');
    expect(noticeTexts(active)).toContain('Plato Memory: Short notes');

    await active.handleCommand('/memory long');
    expect(
      active.getSnapshot().rows.filter((row) => row.kind === 'error').map((row) => row.text),
    ).toContain(MEMORY_INVALID);

    await active.handleCommand('/memory full');
    expect(noticeTexts(active)).toContain('Full results from your next message on.');
    expect(active.getSnapshot().status.memoryMode).toBe('full');

    await active.handleCommand('/memory short');
    expect(noticeTexts(active)).toContain('Plato Memory: Short notes');
    expect(active.getSnapshot().status.memoryMode).toBe('short');
  });

  it('/new seeds the next chat from the config default, not the chat just left', async () => {
    const active = session({
      provider: scripted([{ text: 'Done.' }]),
      configOverrides: { memoryMode: 'short' },
    });
    await active.handleCommand('/memory full');
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    await active.handleCommand('/new');
    expect(active.getSnapshot().status.memoryMode).toBe('short');
  });
});

describe('Plato Memory full results and deletion', () => {
  it('keeps exact raw tool results in the session file, never in run JSONL', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const active = session({
      root,
      env,
      provider: scripted([
        { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
        { text: 'Read it.' },
      ]),
      configOverrides: { memoryMode: 'full' },
    });
    await active.submit('read sample');

    const saved = loadSession(root, env, active.sessionId);
    expect(saved?.memoryMode).toBe('full');
    expect(JSON.stringify(saved?.rawMessages)).toContain('RAW_FULL_MARKER');
    // Row log stays short: the excerpt does not carry the middle marker.
    expect(JSON.stringify(saved?.log)).not.toContain('RAW_FULL_MARKER');

    const path = join(sessionsDir(root, env), `${active.sessionId}.json`);
    expect(statSync(path).mode & 0o777).toBe(0o600);

    for (const name of readdirSync(runsDir(root, env))) {
      if (!name.endsWith('.jsonl')) continue;
      const record = readFileSync(join(runsDir(root, env), name), 'utf8');
      expect(record).not.toContain('RAW_FULL_MARKER');
    }

    // Reopening the saved chat replays the full raw result.
    const seen: string[] = [];
    const reopened = session({
      root,
      env,
      provider: scripted([{ text: 'Again.' }], (request) => {
        seen.push(snapshotRequest(request));
      }),
      configOverrides: { memoryMode: 'short' },
      stored: saved ?? undefined,
    });
    await reopened.submit('follow up');
    expect(seen[0]).toContain('RAW_FULL_MARKER');
  });

  it('confirms before deleting saved full results and removes them from memory, file and export', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const requests: string[] = [];
    const active = session({
      root,
      env,
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'Read it.' },
        ],
        (request) => requests.push(snapshotRequest(request)),
      ),
      configOverrides: { memoryMode: 'full' },
    });
    await active.submit('read sample');
    expect(JSON.stringify(loadSession(root, env, active.sessionId)?.rawMessages)).toContain(
      'RAW_FULL_MARKER',
    );

    // Cancel leaves everything in place.
    const cancelled = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card');
    const card = active.getSnapshot().card;
    expect(card).toMatchObject({
      kind: 'memory',
      body: MEMORY_CONFIRM_BODY,
      options: [...MEMORY_CONFIRM_OPTIONS],
      selected: 0,
    });
    active.cardConfirm();
    await cancelled;
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    expect(JSON.stringify(loadSession(root, env, active.sessionId)?.rawMessages)).toContain(
      'RAW_FULL_MARKER',
    );

    // Confirm deletes raw from memory and the session file at once.
    const confirmed = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card');
    active.cardMove(1);
    active.cardConfirm();
    await confirmed;
    expect(active.getSnapshot().status.memoryMode).toBe('short');
    expect(noticeTexts(active)).toContain(
      'Short notes from your next message on. Saved full results were deleted.',
    );
    const path = join(sessionsDir(root, env), `${active.sessionId}.json`);
    const fileText = readFileSync(path, 'utf8');
    expect(fileText).not.toContain('rawMessages');
    expect(fileText).not.toContain('RAW_FULL_MARKER');
    expect(statSync(path).mode & 0o777).toBe(0o600);

    const loaded = loadSession(root, env, active.sessionId);
    expect(loaded?.memoryMode).toBe('short');
    expect(loaded?.rawMessages).toBeUndefined();

    // The next short-notes run no longer replays the deleted raw result.
    await active.submit('after deletion');
    expect(requests.at(-1)).not.toContain('RAW_FULL_MARKER');
    expect(requests.at(-1)).toContain('read_file sample.txt');

    const out: string[] = [];
    const err: string[] = [];
    expect(
      runSessions(['export', active.sessionId], {
        root,
        env,
        streams: { out: (t) => out.push(t), err: (t) => err.push(t) },
      }),
    ).toBe(0);
    expect(out.join('')).not.toContain('RAW_FULL_MARKER');
    expect(JSON.parse(out.join(''))).not.toHaveProperty('rawMessages');
  });

  it('ignores and strips stale raw results left under short notes', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const base = createSession('stub:test-model', 'auto', 'solo');
    saveSession(root, env, base);
    const path = join(sessionsDir(root, env), `${base.id}.json`);
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    raw['memoryMode'] = 'short';
    raw['rawMessages'] = [
      {
        role: 'user',
        content: [{ type: 'text', text: 'STALE_RAW_MARKER' }],
      },
    ];
    writeFileSync(path, JSON.stringify(raw, null, 2));

    const loaded = loadSession(root, env, base.id);
    expect(loaded?.rawMessages).toBeUndefined();
    const out: string[] = [];
    runSessions(['export', base.id], {
      root,
      env,
      streams: { out: (t) => out.push(t), err: () => {} },
    });
    expect(out.join('')).not.toContain('STALE_RAW_MARKER');

    const resumed = session({
      root,
      env,
      provider: scripted([{ text: 'Done.' }]),
      stored: loaded ?? undefined,
    });
    expect(resumed.getSnapshot().status.memoryMode).toBe('short');
    await resumed.handleCommand('/title named');
    expect(readFileSync(path, 'utf8')).not.toContain('STALE_RAW_MARKER');
  });

  it('rolls back a switch when the session file cannot be saved, and retries cleanly', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const active = session({
      root,
      env,
      provider: scripted([
        { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
        { text: 'Read it.' },
      ]),
      configOverrides: { memoryMode: 'full' },
    });
    await active.submit('read sample');
    const dir = sessionsDir(root, env);
    const path = join(dir, `${active.sessionId}.json`);
    const backup = join(root, 'session-backup.json');
    renameSync(path, backup);
    rmSync(dir, { recursive: true, force: true });
    // A plain file where the sessions directory belongs makes save() fail.
    writeFileSync(dir, 'blocked');

    const failed = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card');
    active.cardMove(1);
    active.cardConfirm();
    await failed;
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    expect(noticeTexts(active)).not.toContain(
      'Short notes from your next message on. Saved full results were deleted.',
    );
    expect(
      active
        .getSnapshot()
        .rows.some((row) => row.kind === 'error' && row.text.includes('Could not save the session')),
    ).toBe(true);
    expect(readFileSync(backup, 'utf8')).toContain('RAW_FULL_MARKER');

    // Restore the store and retry: now the deletion is real.
    rmSync(dir, { force: true });
    mkdirSync(dir, { recursive: true });
    renameSync(backup, path);
    const retried = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card');
    active.cardMove(1);
    active.cardConfirm();
    await retried;
    expect(active.getSnapshot().status.memoryMode).toBe('short');
    expect(noticeTexts(active)).toContain(
      'Short notes from your next message on. Saved full results were deleted.',
    );
    expect(readFileSync(path, 'utf8')).not.toContain('RAW_FULL_MARKER');
  });
});

describe('Plato Memory mixed prefix and replay', () => {
  it('short -> full keeps earlier messages as short notes, then replays raw turns from the switch', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const requests: string[] = [];
    const active = session({
      root,
      env,
      provider: scripted(
        [
          { text: 'First answer.' },
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'Second answer.' },
          { text: 'Third answer.' },
        ],
        (request) => requests.push(snapshotRequest(request)),
      ),
    });
    await active.submit('first question');
    expect(loadSession(root, env, active.sessionId)?.rawMessages).toBeUndefined();

    await active.handleCommand('/memory full');
    expect(noticeTexts(active)).toContain(
      'Full results from your next message on. Earlier messages stay short notes.',
    );
    await active.submit('second question');
    expect(requests[1]).toContain('first question');
    expect(requests[1]).toContain('First answer.');
    expect(requests[1]).not.toContain('RAW_FULL_MARKER');

    await active.submit('third question');
    expect(requests[3]).toContain('second question');
    expect(requests[3]).toContain('RAW_FULL_MARKER');
    expect(requests[3]).toContain('first question');
    const saved = loadSession(root, env, active.sessionId);
    expect(saved?.memoryMode).toBe('full');
    expect(JSON.stringify(saved?.rawMessages)).toContain('RAW_FULL_MARKER');
  });

  it('queues a switch while a run is going and applies it after the reply', async () => {
    const started = deferred();
    const release = deferred();
    const active = session({
      provider: scripted([{ text: 'First answer.' }, { text: 'Second answer.' }], undefined, {
        started: started.promise,
        release: release.promise,
      }),
    });
    const running = active.submit('first question');
    await waitUntil(() => active.getSnapshot().running, 'the run to start');
    await active.handleCommand('/memory full');
    expect(noticeTexts(active)).toContain(MEMORY_PENDING);
    expect(active.getSnapshot().status.memoryMode).toBe('short');
    expect(active.getSnapshot().status.memoryAppliesAfterReply).toBe(true);
    started.resolve();
    release.resolve();
    await running;
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    expect(active.getSnapshot().status.memoryAppliesAfterReply ?? false).toBe(false);
  });

  it('deletes full results after a queued full -> short switch without changing that run', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const started = deferred();
    const release = deferred();
    const requests: string[] = [];
    let secondCallSeen = false;
    const active = session({
      root,
      env,
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'First answer.' },
          { text: 'Second answer.' },
        ],
        (request) => {
          requests.push(snapshotRequest(request));
          if (requests.length === 2) secondCallSeen = true;
        },
        { atStep: 2, started: started.promise, release: release.promise },
      ),
      configOverrides: { memoryMode: 'full' },
    });
    await active.submit('read sample');
    expect(JSON.stringify(loadSession(root, env, active.sessionId)?.rawMessages)).toContain(
      'RAW_FULL_MARKER',
    );

    const running = active.submit('second question');
    await waitUntil(() => secondCallSeen, 'the second run request');
    const switching = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card during run');
    active.cardMove(1);
    active.cardConfirm();
    await switching;
    expect(noticeTexts(active)).toContain(MEMORY_PENDING);
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    expect(active.getSnapshot().status.memoryAppliesAfterReply).toBe(true);
    started.resolve();
    release.resolve();
    await running;
    // The run that just finished still used the full raw history.
    expect(requests[1]).toContain('RAW_FULL_MARKER');
    expect(active.getSnapshot().status.memoryMode).toBe('short');
    expect(noticeTexts(active)).toContain(
      'Short notes from your next message on. Saved full results were deleted.',
    );
    expect(loadSession(root, env, active.sessionId)?.rawMessages).toBeUndefined();
    expect(readFileSync(join(sessionsDir(root, env), `${active.sessionId}.json`), 'utf8')).not.toContain(
      'RAW_FULL_MARKER',
    );
  });

  it('applies a pending full -> short switch before the run-end save and rolls back if it fails', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const started = deferred();
    const release = deferred();
    let calls = 0;
    let secondCallSeen = false;
    const active = session({
      root,
      env,
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'First answer.' },
          { text: 'Second answer.' },
        ],
        () => {
          calls += 1;
          if (calls === 2) secondCallSeen = true;
        },
        { atStep: 2, started: started.promise, release: release.promise },
      ),
      configOverrides: { memoryMode: 'full' },
    });
    await active.submit('read sample');
    const dir = sessionsDir(root, env);
    const path = join(dir, `${active.sessionId}.json`);
    const backup = join(root, 'pending-backup.json');

    const running = active.submit('second question');
    await waitUntil(() => secondCallSeen, 'the second run request');
    const switching = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card during run');
    active.cardMove(1);
    active.cardConfirm();
    await switching;
    expect(noticeTexts(active)).toContain(MEMORY_PENDING);

    // Break the save that the run end is about to make.
    renameSync(path, backup);
    rmSync(dir, { recursive: true, force: true });
    writeFileSync(dir, 'blocked');
    started.resolve();
    release.resolve();
    await running;
    expect(active.getSnapshot().status.memoryMode).toBe('full');
    expect(noticeTexts(active)).not.toContain(
      'Short notes from your next message on. Saved full results were deleted.',
    );
    expect(
      active
        .getSnapshot()
        .rows.some((row) => row.kind === 'error' && row.text.includes('Could not save the session')),
    ).toBe(true);
    expect(readFileSync(backup, 'utf8')).toContain('RAW_FULL_MARKER');
  });

  it('removes a raw-fold summary row on full -> short so the kept tail stays in short requests', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const requests: string[] = [];
    let normalCalls = 0;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        if (request.system.startsWith('You are a context compactor')) {
          return {
            content: [{ type: 'text', text: 'RAW_FOLD_SUMMARY_SENTINEL' }],
            usage: { inputTokens: 10, outputTokens: 5 },
            stopReason: 'stop',
          };
        }
        requests.push(snapshotRequest(request));
        normalCalls += 1;
        return {
          content: [
            {
              type: 'text',
              text:
                normalCalls === 1
                  ? 'First answer.'
                  : normalCalls === 2
                    ? 'Second answer.'
                    : 'Third answer.',
            },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'stop',
        };
      },
    };
    const active = session({
      root,
      env,
      provider,
      configOverrides: { memoryMode: 'full' },
      // Small window so the after-run raw fold has older rows to cover.
      maxContext: 200,
    });
    await active.submit('first question');
    await active.submit('second question');

    const folded = loadSession(root, env, active.sessionId);
    expect(folded?.log?.at(-1)).toMatchObject({
      k: 'compact',
      text: 'RAW_FOLD_SUMMARY_SENTINEL',
      rawFold: true,
    });

    const switching = active.handleCommand('/memory short');
    await waitUntil(() => active.getSnapshot().card?.kind === 'memory', 'memory card');
    active.cardMove(1);
    active.cardConfirm();
    await switching;

    const switched = loadSession(root, env, active.sessionId);
    expect(switched?.memoryMode).toBe('short');
    expect(switched?.rawMessages).toBeUndefined();
    expect(switched?.log?.some((row) => row.k === 'compact')).toBe(false);

    await active.submit('third question');
    const sent = requests.at(-1) ?? '';
    expect(sent).toContain('second question');
    expect(sent).toContain('Second answer.');
    expect(sent).not.toContain('RAW_FOLD_SUMMARY_SENTINEL');
  });

  it('keeps ordinary short-fold and in-run compact rows while dropping only raw-fold rows', () => {
    const rows: ChatRow[] = [
      { k: 'msg', cls: 'you', text: 'a' },
      { k: 'compact', text: 'ordinary short fold' },
      { k: 'compact', text: 'raw fold', rawFold: true },
      { k: 'compact', text: 'in-run compaction' },
      { k: 'msg', cls: 'bot', text: 'b' },
    ];
    expect(withoutRawFoldSummaries(rows)).toEqual([
      { k: 'msg', cls: 'you', text: 'a' },
      { k: 'compact', text: 'ordinary short fold' },
      { k: 'compact', text: 'in-run compaction' },
      { k: 'msg', cls: 'bot', text: 'b' },
    ]);
  });
});

describe('Plato Memory overflow and one-shot host', () => {
  it('says when full raw history overflows the window in a session, without truncation', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const huge = 'LONG_RAW_MARKER-' + 'z'.repeat(360_000);
    const stored = createSession('stub:test-model', 'auto', 'solo', new Date(), 'full');
    stored.rawMessages = [
      { role: 'user', content: [{ type: 'text', text: huge }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Earlier answer.' }] },
    ];
    let seen = '';
    const active = session({
      root,
      env,
      maxContext: 1000,
      stored,
      provider: scripted([{ text: 'Done.' }], (request) => {
        seen = snapshotRequest(request);
      }),
    });
    await active.submit('follow up');
    expect(
      noticeTexts(active).some((text) =>
        text.includes('without cutting them') &&
        text.includes('Compact this chat to summarize earlier messages.'),
      ),
    ).toBe(true);
    expect(seen).toContain('LONG_RAW_MARKER');
  });

  it('shows the overflow warning on the one-shot host and saves raw history', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const huge = 'ONE_SHOT_RAW_MARKER-' + 'z'.repeat(360_000);
    const stored = createSession('stub:test-model', 'auto', 'solo', new Date(), 'full');
    stored.rawMessages = [
      { role: 'user', content: [{ type: 'text', text: huge }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Earlier answer.' }] },
    ];
    const out: string[] = [];
    const err: string[] = [];
    let seen = '';
    const code = await runTask({
      root,
      task: 'follow up',
      mode: 'auto',
      outputFormat: 'text',
      config: config({
        connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1', contextWindow: 1000 }],
      }),
      env,
      io: {
        out: (t) => out.push(t),
        err: (t) => err.push(t),
        input: Readable.from(['']),
      },
      provider: scripted([{ text: 'Done.' }], (request) => {
        seen = snapshotRequest(request);
      }),
      fetchImpl: offline,
      session: stored,
    });
    expect(code).toBe(0);
    expect(seen).toContain('ONE_SHOT_RAW_MARKER');
    expect(err.join('')).toContain('Full results in this chat are about');
    expect(err.join('')).toContain('without cutting them');
    expect(err.join('')).toContain('Compact this chat to summarize earlier messages.');
    const saved = loadSession(root, env, stored.id);
    expect(saved?.memoryMode).toBe('full');
    expect(JSON.stringify(saved?.rawMessages)).toContain('follow up');
  });

  it('replays raw history in the next one-shot continuation instead of short notes', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    writeFileSync(join(root, 'sample.txt'), BODY);
    const first = createSession('stub:test-model', 'auto', 'solo', new Date(), 'full');
    const io1 = { out: () => {}, err: () => {}, input: Readable.from(['']) };
    const code1 = await runTask({
      root,
      task: 'read sample',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env,
      io: io1,
      provider: scripted([
        { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
        { text: 'Read it.' },
      ]),
      fetchImpl: offline,
      session: first,
    });
    expect(code1).toBe(0);
    const saved = latestSession(root, env);
    expect(saved?.memoryMode).toBe('full');
    const requests: string[] = [];
    const io2 = { out: () => {}, err: () => {}, input: Readable.from(['']) };
    const code2 = await runTask({
      root,
      task: 'follow up',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env,
      io: io2,
      provider: scripted([{ text: 'Second.' }], (request) => {
        requests.push(snapshotRequest(request));
      }),
      fetchImpl: offline,
      session: saved ?? undefined,
    });
    expect(code2).toBe(0);
    expect(requests[0]).toContain('RAW_FULL_MARKER');
  });
});
