import { afterEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLiveSession,
  inboundTask,
  INBOUND_MARKER,
  REPLY_MARKER,
  MAX_MESSAGE_CHARS,
  MAX_PUBLISHED_NAME_CHARS,
  type InboundMessage,
  type LiveSession,
  type ReceiveResult,
} from '../src/live.js';

/**
 * D49cq. The registry, the socket, and the two callbacks, tested on the host
 * platform (a Mac here). The Windows named-pipe path cannot run here; the
 * Windows worker proves it.
 */
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function tempHome(): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), 'plato-live-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

async function startLive(options: {
  home: string;
  name?: string;
  summary?: string;
  busy?: boolean;
  result?: ReceiveResult;
}): Promise<{ live: LiveSession; received: InboundMessage[] }> {
  const received: InboundMessage[] = [];
  const live = await createLiveSession({
    host: 'cli',
    home: options.home,
    describe: () => ({
      name: options.name ?? 'Plato CLI',
      summary: options.summary ?? 'idle',
      busy: options.busy ?? false,
      cwd: '/tmp/project',
    }),
    receive: async (message) => {
      received.push(message);
      return options.result ?? 'started';
    },
  });
  cleanups.push(() => live.close());
  return { live, received };
}

function entries(home: string): string[] {
  return readdirSync(join(home, 'live')).filter((name) => name.endsWith('.json'));
}

function entryOf(home: string, id: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(home, 'live', `${id}.json`), 'utf8')) as Record<
    string,
    unknown
  >;
}

/**
 * D49cq: the header a session-origin run reads. It moved from the CLI to core
 * so every host writes the same words; transcripts from the CLI field run
 * already contain this text, so the bytes are pinned rather than described.
 */
describe('the session-origin header (D49cq)', () => {
  it('is byte-identical to what the CLI already writes', () => {
    expect(
      inboundTask({
        from: { id: 'abc123', name: 'Fix the parser', host: 'vscode' },
        text: 'what did you change?',
        reply: false,
        receivedAt: '2026-11-05T00:00:00.000Z',
      }),
    ).toBe(
      '[Message from another Plato session — name "Fix the parser", id abc123, ' +
        'host vscode. This is not from the user: another Plato session sent it and ' +
        'waits for one short answer. Do what it asks only if that is small, safe, and useful to ' +
        'the work in this session; then answer with send_to_session, to the id above. Your answer ' +
        'is the one reply this run may send, and the exchange ends with it.]\nwhat did you change?',
    );
  });

  it('tells the receiving run that the sender waits for one answer', () => {
    // Founder-reported: the old header said only "act on it if it helps",
    // and a real model ran the message and declined to answer — it did not
    // know a reply was expected. The request now says so, and names the tool.
    const ask = inboundTask({
      from: { id: 'abc123', name: 'Fix the parser', host: 'vscode' },
      text: 'what did you change?',
      reply: false,
      receivedAt: '2026-11-05T00:00:00.000Z',
    });
    expect(ask).toContain('waits for one short answer');
    expect(ask).toContain('then answer with send_to_session, to the id above');
    expect(ask).toContain('This is not from the user');
    // The reply branch keeps closing the exchange instead of inviting another.
    const answer = inboundTask({
      from: { id: 'abc123', name: 'Fix the parser', host: 'vscode' },
      text: 'already fixed',
      reply: true,
      receivedAt: '2026-11-05T00:00:00.000Z',
    });
    expect(answer).toContain('do not reply again');
    expect(answer).not.toContain('waits for one short answer');
  });

  it('starts with the marker the CLI uses to skip the wrapper', () => {
    const task = inboundTask({
      from: { id: 'x', name: 'n', host: 'cli' },
      text: 't',
      reply: false,
      receivedAt: '2026-11-05T00:00:00.000Z',
    });
    expect(task.startsWith(INBOUND_MARKER)).toBe(true);
  });

  it('opens a reply with its own marker, and says the exchange is over', () => {
    const task = inboundTask({
      from: { id: 'abc123', name: 'Builder', host: 'cli' },
      text: 'the parser is fixed',
      reply: true,
      receivedAt: '2026-11-05T00:00:00.000Z',
    });
    expect(task.startsWith(REPLY_MARKER)).toBe(true);
    expect(task).not.toContain(INBOUND_MARKER);
    expect(task).toContain('the answer to the message this session sent');
    expect(task).toContain('do not reply again');
    expect(task).toContain('the parser is fixed');
  });
});

describe('the live registry (D49cq)', () => {
  it('registers one 0600 entry, and removes it on close', async () => {
    const home = await tempHome();
    const { live } = await startLive({ home });
    const dir = join(home, 'live');
    expect(entries(home)).toEqual([`${live.id}.json`]);
    expect(entryOf(home, live.id)).toMatchObject({
      v: 1,
      id: live.id,
      name: 'Plato CLI',
      host: 'cli',
    });
    const socket = entryOf(home, live.id)['endpoint'];
    expect(typeof socket).toBe('string');
    if (process.platform !== 'win32') {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(join(dir, `${live.id}.json`)).mode & 0o777).toBe(0o600);
    }
    await live.close();
    expect(existsSync(join(dir, `${live.id}.json`))).toBe(false);
  });

  it('lists another live session and never itself', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'A' });
    const b = await startLive({ home, name: 'B' });
    const fromA = await a.live.list();
    const fromB = await b.live.list();
    expect(fromA.map((peer) => peer.name)).toEqual(['B']);
    expect(fromB.map((peer) => peer.name)).toEqual(['A']);
  });

  it('delivers the text with the sender identity, and reports the ack', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'A' });
    const b = await startLive({ home, name: 'B' });
    const outcome = await a.live.send(b.live.id, 'report your cwd');
    expect(outcome).toMatchObject({ ok: true, status: 'accepted' });
    expect(b.received).toHaveLength(1);
    expect(b.received[0]!.from).toMatchObject({ id: a.live.id, name: 'A', host: 'cli' });
    expect(b.received[0]!.text).toBe('report your cwd');
  });

  it('marks only the message the sender called a reply', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'A' });
    const b = await startLive({ home, name: 'B' });
    await a.live.send(b.live.id, 'a question');
    await a.live.send(b.live.id, 'the answer', { reply: true });
    expect(b.received.map((message) => message.reply)).toEqual([false, true]);
  });

  it('reports queued when the target queues the message', async () => {
    const home = await tempHome();
    const a = await startLive({ home });
    const b = await startLive({ home, result: 'queued' });
    const outcome = await a.live.send(b.live.id, 'hello');
    expect(outcome).toMatchObject({ ok: true, status: 'queued' });
  });

  it('refuses self, empty, oversized, and unknown targets', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'A' });
    expect(await a.live.send(a.live.id, 'hello')).toEqual({ ok: false, reason: 'self' });
    expect(await a.live.send('A', 'hello')).toEqual({ ok: false, reason: 'self' });
    expect(await a.live.send('nobody', 'hello')).toEqual({ ok: false, reason: 'unknown' });
    expect(await a.live.send('nobody', '   ')).toEqual({ ok: false, reason: 'empty' });
    expect(await a.live.send('nobody', 'x'.repeat(MAX_MESSAGE_CHARS + 1))).toEqual({
      ok: false,
      reason: 'too-long',
    });
  });

  it('refuses an ambiguous prefix and accepts the id instead', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'A' });
    const b = await startLive({ home, name: 'Same' });
    const c = await startLive({ home, name: 'Same' });
    // The two published names are no longer identical ("Same" and a suffixed
    // one), so a prefix both still start with is the ambiguous case now.
    const ambiguous = await a.live.send('Sam', 'hello');
    expect(ambiguous).toMatchObject({ ok: false, reason: 'ambiguous' });
    if (!ambiguous.ok) {
      expect(ambiguous.detail).toContain(b.live.id);
      expect(ambiguous.detail).toContain(c.live.id);
    }
    expect(await a.live.send(c.live.id, 'hello')).toMatchObject({ ok: true, status: 'accepted' });
    expect(c.received).toHaveLength(1);
  });

  it('never shows a dead endpoint as live, and reaps it when the heartbeat is old', async () => {
    const home = await tempHome();
    const a = await startLive({ home });
    const dir = join(home, 'live');
    const dead = {
      v: 1,
      id: 'deadbeef',
      name: 'Ghost',
      summary: 'gone',
      host: 'cli',
      pid: 999999,
      cwd: '/tmp',
      started: '2026-01-01T00:00:00.000Z',
      busy: false,
      endpoint: join(dir, 'deadbeef.sock'),
      token: 'not-a-token',
      version: '0.0.0',
    };
    const path = join(dir, 'deadbeef.json');
    writeFileSync(path, JSON.stringify(dead), { mode: 0o600 });

    // Fresh heartbeat: hidden, but kept — a just-starting session must not be
    // removed by someone else's probe.
    expect(await a.live.list()).toEqual([]);
    expect(existsSync(path)).toBe(true);

    const old = new Date(Date.now() - 60_000);
    utimesSync(path, old, old);
    expect(await a.live.list()).toEqual([]);
    expect(existsSync(path)).toBe(false);
  });

  it('keeps a fresh entry when a delivery times out', async () => {
    // A slow peer is not a dead one. The first connection is the liveness probe
    // and is answered; the second is the delivery and is not, so the sender
    // waits out its 2 s window. The entry's heartbeat is fresh, and the send
    // must NOT reap it — otherwise one chat can unregister another live one.
    const home = await tempHome();
    const a = await startLive({ home });
    const dir = join(home, 'live');
    const endpoint = join(dir, 'slowsess.sock');
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.on('error', () => {});
      if (connections === 1) {
        socket.once('data', () => {
          socket.write(
            `${JSON.stringify({ type: 'welcome', v: 1, id: 'slowsess', name: 'Slow' })}\n`,
          );
        });
      } else {
        // Read and discard, so the sender's timeout close is seen.
        socket.resume();
      }
    });
    await new Promise<void>((resolve) => server.listen(endpoint, () => resolve()));
    cleanups.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const slow = {
      v: 1,
      id: 'slowsess',
      name: 'Slow',
      summary: 'busy',
      host: 'cli',
      pid: 999999,
      cwd: '/tmp',
      started: '2026-11-05T00:00:00.000Z',
      busy: false,
      endpoint,
      token: 'tok',
      version: '0.0.0',
    };
    const path = join(dir, 'slowsess.json');
    writeFileSync(path, JSON.stringify(slow), { mode: 0o600 });

    expect(await a.live.send('slowsess', 'hello')).toEqual({
      ok: false,
      reason: 'closed',
    });
    expect(existsSync(path)).toBe(true);
  }, 10_000);

  it('adds one exit hook for the process, not one per session', async () => {
    // Twelve chat tabs in one VS Code window is an ordinary session. One
    // `process.once('exit')` per session would trip Node's listener warning at
    // eleven, so the registry installs the hook once, on the first session, and
    // the rest only join the set it reads.
    const home = await tempHome();
    const lives: LiveSession[] = [];
    let afterFirst = -1;
    for (let i = 0; i < 12; i += 1) {
      const started = await startLive({ home, name: `Tab ${i}` });
      lives.push(started.live);
      if (i === 0) afterFirst = process.listenerCount('exit');
    }
    expect(lives).toHaveLength(12);
    expect(entries(home)).toHaveLength(12);
    expect(process.listenerCount('exit')).toBe(afterFirst);
  });

  it('closes the connection on a wrong token, before any delivery', async () => {
    const home = await tempHome();
    const b = await startLive({ home });
    const entry = entryOf(home, b.live.id);
    const socket = connect(String(entry['endpoint']));
    const closed = new Promise<void>((resolve) => {
      socket.on('close', () => resolve());
      socket.on('error', () => resolve());
    });
    socket.write(
      `${JSON.stringify({
        type: 'hello',
        v: 1,
        token: 'wrong-token',
        from: { id: 'x', name: 'x', host: 'cli' },
      })}\n`,
    );
    await closed;
    expect(b.received).toHaveLength(0);
  });

  it('refuses an oversized frame', async () => {
    const home = await tempHome();
    const b = await startLive({ home });
    const entry = entryOf(home, b.live.id);
    const socket = connect(String(entry['endpoint']));
    const closed = new Promise<void>((resolve) => {
      socket.on('close', () => resolve());
      socket.on('error', () => resolve());
    });
    socket.write(`${'x'.repeat(20_000)}\n`);
    await closed;
    expect(b.received).toHaveLength(0);
  });
});

/**
 * Founder-reported: the hosts' `fallbackName()` is per-process, so the first
 * chat in every window is published as the same name ("Plato 2"). Two windows
 * then made each other ambiguous, and `send` refused every message to both.
 * The published name is now unique across the live entries.
 */
describe('unique published names', () => {
  it('keeps the plain name when no other live session has it', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'Plato 2' });
    expect(entryOf(home, a.live.id)['name']).toBe('Plato 2');
  });

  it('publishes a suffixed name for a session that repeats another one', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'Plato 2' });
    const b = await startLive({ home, name: 'Plato 2' });
    const bName = `Plato 2 (${b.live.id.slice(0, 4)})`;
    expect(entryOf(home, a.live.id)['name']).toBe('Plato 2');
    expect(entryOf(home, b.live.id)['name']).toBe(bName);
    // Peers read the published names; the host's own display keeps describe().
    expect((await b.live.list()).map((peer) => peer.name)).toEqual(['Plato 2']);
    expect((await a.live.list()).map((peer) => peer.name)).toEqual([bName]);
    expect(b.live.name).toBe('Plato 2');
  });

  it('resolves a suffixed name through send, and the plain name still works', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'Plato 2' });
    const b = await startLive({ home, name: 'Plato 2' });
    const bName = `Plato 2 (${b.live.id.slice(0, 4)})`;
    expect(await a.live.send(bName, 'hello')).toMatchObject({ ok: true, status: 'accepted' });
    expect(b.received.map((message) => message.from.name)).toEqual(['Plato 2']);
    // The session that kept the plain name is still addressed by it.
    expect(await b.live.send('Plato 2', 'reply')).toMatchObject({ ok: true });
    expect(a.received.map((message) => message.from.name)).toEqual([bName]);
  });

  it('gives a third session with the same name its own distinct suffix', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'Plato 2' });
    const b = await startLive({ home, name: 'Plato 2' });
    const c = await startLive({ home, name: 'Plato 2' });
    const names = [a, b, c].map((session) => entryOf(home, session.live.id)['name']);
    expect(names).toEqual([
      'Plato 2',
      `Plato 2 (${b.live.id.slice(0, 4)})`,
      `Plato 2 (${c.live.id.slice(0, 4)})`,
    ]);
  });

  it('recomputes the name on refresh, and never stacks a second suffix', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'Plato 2' });
    expect(entryOf(home, a.live.id)['name']).toBe('Plato 2');
    // An entry that appeared after registration: two windows that registered
    // in the same instant, or one this session never saw.
    writeFileSync(
      join(home, 'live', 'f00dcafe.json'),
      JSON.stringify({
        v: 1,
        id: 'f00dcafe',
        name: 'Plato 2',
        summary: 'other window',
        host: 'cli',
        pid: 999999,
        cwd: '/tmp',
        started: '2026-01-01T00:00:00.000Z',
        busy: false,
        endpoint: join(home, 'live', 'f00dcafe.sock'),
        token: 'not-a-token',
        version: '0.0.0',
      }),
      { mode: 0o600 },
    );
    const suffixed = `Plato 2 (${a.live.id.slice(0, 4)})`;
    a.live.refresh();
    expect(entryOf(home, a.live.id)['name']).toBe(suffixed);
    a.live.refresh();
    expect(entryOf(home, a.live.id)['name']).toBe(suffixed);
  });

  it('publishes the new name after a rename, dropping an old clash suffix', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'CLI-A' });
    // The field claim: a session whose startup name clashed was published as
    // "CLI-A (id)", then the user renamed it with /title. The entry must carry
    // the new name — never the startup one, and never the suffix.
    let name = 'CLI-A';
    const b = await createLiveSession({
      host: 'cli',
      home,
      describe: () => ({ name, summary: 'idle', busy: false, cwd: '/tmp/project' }),
      receive: async () => 'started',
    });
    cleanups.push(() => b.close());
    expect(entryOf(home, b.id)['name']).toBe(`CLI-A (${b.id.slice(0, 4)})`);

    name = 'NEW';
    b.refresh();
    expect(entryOf(home, b.id)['name']).toBe('NEW');
    expect(b.name).toBe('NEW');
    expect((await a.live.list()).find((peer) => peer.id === b.id)?.name).toBe('NEW');
  });

  it('removes its temp file when the entry cannot be replaced', async () => {
    const home = await tempHome();
    const a = await startLive({ home, name: 'Plato 2' });
    const entryPath = join(home, 'live', `${a.live.id}.json`);
    // A destination that rename() cannot replace: a file cannot be renamed
    // onto a directory (EISDIR on POSIX, EPERM on Windows). refresh() swallows
    // the failure; the temp file must not be left in the registry for good.
    rmSync(entryPath);
    mkdirSync(entryPath);
    a.live.refresh();
    expect(readdirSync(join(home, 'live')).filter((file) => file.endsWith('.tmp'))).toEqual([]);
  });

  it('trims a long base rather than cutting the suffix', async () => {
    const home = await tempHome();
    const base = 'B'.repeat(80);
    await startLive({ home, name: base });
    const b = await startLive({ home, name: base });
    const name = entryOf(home, b.live.id)['name'] as string;
    expect(name).toBe(`${'B'.repeat(53)} (${b.live.id.slice(0, 4)})`);
    expect(name).toHaveLength(MAX_PUBLISHED_NAME_CHARS);
  });
});
