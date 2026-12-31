import {
  mkdtempSync,
  readFileSync,
  readdirSync,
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
): ChatProvider {
  let step = 0;
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      onTurn?.(request);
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

const BODY =
  'HEAD-' + 'a'.repeat(1200) + 'RAW_FULL_MARKER' + 'b'.repeat(1200) + '-TAIL';

describe('Plato Memory settings and per-chat mode', () => {
  it('runs a fresh chat in Full results, whatever the config or the saved file says (D49kp)', () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const fresh = session({
      root,
      env,
      provider: scripted([{ text: 'Done.' }]),
      configOverrides: { memoryMode: 'short' },
    });
    expect(fresh.memoryMode).toBe('full');

    // A legacy saved session with no memory mode field reads as full.
    const legacy = createSession('stub:test-model', 'auto', 'solo');
    delete legacy.memoryMode;
    saveSession(root, env, legacy);
    const loadedLegacy = loadSession(root, env, legacy.id);
    expect(loadedLegacy?.memoryMode).toBe('full');
    const resumedLegacy = session({
      root,
      env,
      provider: scripted([{ text: 'Done.' }]),
      configOverrides: { memoryMode: 'short' },
      stored: loadedLegacy ?? undefined,
    });
    expect(resumedLegacy.memoryMode).toBe('full');

    // A session stored under Short notes also reads and runs as full.
    const shortSaved = createSession('stub:test-model', 'auto', 'solo', new Date(), 'short');
    saveSession(root, env, shortSaved);
    const loadedShort = loadSession(root, env, shortSaved.id);
    expect(loadedShort?.memoryMode).toBe('full');
    const resumedShort = session({
      root,
      env,
      provider: scripted([{ text: 'Done.' }]),
      configOverrides: { memoryMode: 'short' },
      stored: loadedShort ?? undefined,
    });
    expect(resumedShort.memoryMode).toBe('full');
  });

  it('answers /memory as an unknown command and keeps the chat in Full results (D49kp)', async () => {
    const active = session({ provider: scripted([{ text: 'Done.' }]) });
    await active.handleCommand('/memory');
    await active.handleCommand('/memory short');
    expect(
      active
        .getSnapshot()
        .rows.filter((row) => row.kind === 'error')
        .map((row) => row.text),
    ).toEqual(['Unknown command /memory. Try /help.', 'Unknown command /memory. Try /help.']);
    expect(active.memoryMode).toBe('full');

    await active.handleCommand('/help');
    const help = noticeTexts(active).join('\n');
    expect(help).not.toContain('/memory');
    expect(help).not.toContain('Plato Memory');
  });

  it('/new keeps the next chat in Full results (D49kp)', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const active = session({
      root,
      env,
      provider: scripted([{ text: 'One.' }, { text: 'Two.' }]),
    });
    await active.submit('first');
    expect(loadSession(root, env, active.sessionId)?.memoryMode).toBe('full');

    await active.handleCommand('/new');
    expect(active.memoryMode).toBe('full');
    await active.submit('second');
    const saved = loadSession(root, env, active.sessionId);
    expect(saved?.memoryMode).toBe('full');
    expect(JSON.stringify(saved?.rawMessages)).toContain('second');
  });
});

describe('Plato Memory full results and replay', () => {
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

  it('records raw history from the first run and replays it on the next run (D49kp)', async () => {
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
          { text: 'Followed up.' },
        ],
        (request) => requests.push(snapshotRequest(request)),
      ),
    });
    await active.submit('read sample');
    const saved = loadSession(root, env, active.sessionId);
    expect(saved?.memoryMode).toBe('full');
    expect(JSON.stringify(saved?.rawMessages)).toContain('RAW_FULL_MARKER');
    expect(requests[0]).not.toContain('RAW_FULL_MARKER');

    await active.submit('follow up');
    expect(requests.at(-1)).toContain('RAW_FULL_MARKER');
    expect(requests.at(-1)).toContain('read sample');
    const again = loadSession(root, env, active.sessionId);
    expect(again?.memoryMode).toBe('full');
    expect(JSON.stringify(again?.rawMessages)).toContain('follow up');
  });

  it('continues a chat saved under Short notes in Full results, with its earlier history (D49kp)', async () => {
    const root = tempDir('plato-cli-memory-root-');
    const env = environment();
    const stored: StoredSession = {
      ...createSession('stub:test-model', 'edit', 'solo'),
      memoryMode: 'short',
      history: [
        { role: 'user', text: 'first question' },
        { role: 'assistant', text: 'First answer.' },
      ],
      log: [
        { k: 'msg', cls: 'you', text: 'first question' },
        { k: 'msg', cls: 'bot', text: 'First answer.' },
      ],
    };
    saveSession(root, env, stored);
    const loaded = loadSession(root, env, stored.id);
    expect(loaded?.memoryMode).toBe('full');
    expect(loaded?.rawMessages).toBeUndefined();

    const requests: string[] = [];
    const active = session({
      root,
      env,
      stored: loaded ?? undefined,
      provider: scripted([{ text: 'Second answer.' }], (request) => {
        requests.push(snapshotRequest(request));
      }),
    });
    expect(active.memoryMode).toBe('full');
    await active.submit('second question');
    const sent = requests[0] ?? '';
    expect(sent).toContain('first question');
    expect(sent).toContain('First answer.');
    expect(sent).toContain('second question');
    const saved = loadSession(root, env, stored.id);
    expect(saved?.memoryMode).toBe('full');
    const raw = JSON.stringify(saved?.rawMessages);
    expect(raw).toContain('first question');
    expect(raw).toContain('second question');
  });

  it('reads a file left with stale raw results under a short label without them and strips them on save (D49kp)', async () => {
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
    expect(loaded?.memoryMode).toBe('full');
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
    expect(resumed.memoryMode).toBe('full');
    await resumed.handleCommand('/title named');
    const file = readFileSync(path, 'utf8');
    expect(file).not.toContain('STALE_RAW_MARKER');
    expect(file).toContain('"memoryMode": "full"');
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
