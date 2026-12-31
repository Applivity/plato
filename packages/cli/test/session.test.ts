import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ChatProvider,
  InboundMessage,
  LiveSession,
  SendOutcome,
  SessionPeer,
  TurnRequest,
  TurnResponse,
} from '@applivity/plato-core';
import { outsidePathCard } from '@applivity/plato-core';
import { loadConfig, type PlatoConfig } from '../src/config.js';
import { Session, type Card } from '../src/session.js';
import { latestSession, listSessions, type StoredSession } from '../src/sessions.js';
import { runsDir } from '../src/paths.js';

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
  const dir = tempDir('plato-cli-session-state-');
  return {
    PLATO_CONFIG_DIR: join(dir, 'config'),
    PLATO_DATA_DIR: join(dir, 'data'),
    PLATO_HOME: join(dir, 'home'),
    PLATO_DISABLE_KEYRING: '1',
  };
}

function config(mode: PlatoConfig['mode'] = 'edit'): PlatoConfig {
  return {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode,
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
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

const offline = (async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

/** The text the model was sent, with JSON's escaped quotes put back. */
function sentText(request: TurnRequest | undefined): string {
  return request === undefined ? '' : JSON.stringify(request.messages).replaceAll('\\"', '"');
}

/**
 * D49jf: a model that narrates while it works — text blocks in a turn that
 * also calls a tool, then a final answer with no tool. `only` sends the text
 * with no tool call, as a dead-end reply does.
 */
function narrating(
  steps: {
    texts: string[];
    tool?: { name: string; input: Record<string, unknown> };
    /** Answer with the text only, never a tool, even when `tool` is set. */
    only?: boolean;
  }[],
  onTurn?: (request: TurnRequest) => void,
): ChatProvider {
  let step = 0;
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      onTurn?.(request);
      const next = steps[step] ?? { texts: ['Done.'] };
      step += 1;
      const content: TurnResponse['content'] = next.texts.map((text) => ({ type: 'text', text }));
      const tool = next.only === true ? undefined : next.tool;
      if (tool !== undefined) {
        content.push({
          type: 'tool_use',
          id: `call-${step}`,
          name: tool.name,
          input: tool.input,
        });
      }
      return {
        content,
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: tool === undefined ? 'stop' : 'tool_use',
      };
    },
  };
}

function session(
  root: string,
  env: Record<string, string>,
  provider: ChatProvider,
  mode: PlatoConfig['mode'] = 'edit',
): Session {
  return new Session({
    root,
    config: config(mode),
    env,
    provider,
    fetchImpl: offline,
  });
}

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

/**
 * The first turn hangs until aborted; every later turn answers at once. Each
 * task text the model is shown is recorded, in order.
 */
function recordingProvider(): ChatProvider & { calls: number; tasks: string[] } {
  const tasks: string[] = [];
  let calls = 0;
  const provider: ChatProvider & { calls: number; tasks: string[] } = {
    id: 'openai',
    calls: 0,
    tasks,
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      calls += 1;
      provider.calls = calls;
      const last = request.messages.filter((message) => message.role === 'user').at(-1);
      tasks.push(
        (last?.content ?? [])
          .filter((block) => block.type === 'text')
          .map((block) => (block.type === 'text' ? block.text : ''))
          .join(''),
      );
      if (calls === 1) {
        return await new Promise<TurnResponse>((_, reject) => {
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return {
        content: [{ type: 'text', text: 'Reply.' }],
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'stop',
      };
    },
  };
  return provider;
}

async function waitForCard<K extends Card['kind']>(
  session: Session,
  kind: K,
): Promise<Extract<Card, { kind: K }>> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const card = session.getSnapshot().card;
    if (card !== null && card.kind === kind) {
      return card as Extract<Card, { kind: K }>;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`no ${kind} card appeared`);
}

describe('approval card', () => {
  it('defaults to No and refuses the write', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'x' } } },
        { text: 'Refused.' },
      ]),
    );
    const done = active.submit('write a file');
    const card = await waitForCard(active, 'approval');
    expect(card.kind).toBe('approval');
    if (card.kind === 'approval') {
      expect(card.options[0]).toBe('No');
      expect(card.selected).toBe(0);
    }
    active.cardConfirm();
    await done;

    expect(existsSync(join(root, 'note.txt'))).toBe(false);
  });

  it('allows the write when Yes is chosen', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Written.' },
      ]),
    );
    const done = active.submit('write a file');
    await waitForCard(active, 'approval');
    active.cardMove(1);
    active.cardConfirm();
    await done;

    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('hello');
  });

  it('records a declined decision as a row', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Refused.' },
      ]),
    );
    const done = active.submit('write a file');
    await waitForCard(active, 'approval');
    active.cardConfirm();
    await done;
    const decisions = active
      .getSnapshot()
      .rows.filter((row) => row.kind === 'notice' && row.outcome !== undefined);
    expect(decisions).toHaveLength(1);
    // The same shape as the chat panel: mark, the situation, the word.
    expect(decisions[0]?.text).toBe('✕ Let Plato write note.txt — denied');
    expect(decisions[0]?.outcome).toBe('denied');
    expect(decisions[0]?.word).toBe('denied');
  });

  it('records an approval in the tool\'s words', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Written.' },
      ]),
    );
    const done = active.submit('write a file');
    await waitForCard(active, 'approval');
    active.cardMove(1);
    active.cardConfirm();
    await done;
    const decisions = active
      .getSnapshot()
      .rows.filter((row) => row.kind === 'notice' && row.outcome !== undefined);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.text).toBe('✓ Let Plato write note.txt — allowed');
    expect(decisions[0]?.outcome).toBe('allowed');
  });

  it('records a session approval in its own words', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Written.' },
      ]),
    );
    const done = active.submit('write a file');
    await waitForCard(active, 'approval');
    active.cardMove(2);
    active.cardConfirm();
    await done;
    const decisions = active
      .getSnapshot()
      .rows.filter((row) => row.kind === 'notice' && row.outcome !== undefined);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.text).toBe(
      '✓ Let Plato write note.txt — allowed for the rest of this session',
    );
    // The session grant is its own outcome, not a wider "allowed".
    expect(decisions[0]?.outcome).toBe('session');
    expect(decisions[0]?.word).toBe('allowed for the rest of this session');
  });

  it('denies and stops the run in one press, and records it', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Written.' },
      ]),
    );
    const done = active.submit('write a file');
    await waitForCard(active, 'approval');
    active.cardStop();
    await done;
    const rows = active.getSnapshot().rows;
    const decisions = rows.filter((row) => row.kind === 'notice' && row.outcome !== undefined);
    expect(decisions).toHaveLength(1);
    // Esc is an answer, not a cancel: the footer promises it denies, and the
    // person pressed it. Only a close on their behalf reads "cancelled".
    expect(decisions[0]?.text).toBe('✕ Let Plato write note.txt — denied');
    expect(decisions[0]?.outcome).toBe('denied');
    expect(rows.some((row) => row.outcome === 'cancelled')).toBe(false);
    expect(rows.some((row) => row.kind === 'notice' && row.text === 'Run ended: stopped.')).toBe(
      true,
    );
    expect(active.getSnapshot().running).toBe(false);
    expect(existsSync(join(root, 'note.txt'))).toBe(false);
  });

  it('asks the situation on the card, never the tool\'s internal name', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Written.' },
      ]),
    );
    const done = active.submit('write a file');
    const card = await waitForCard(active, 'approval');
    expect(card.kind === 'approval' ? card.heading : undefined).toBe(
      'Let Plato write note.txt?',
    );
    expect(card.kind === 'approval' ? card.heading.includes('write_file') : true).toBe(false);
    active.cardConfirm();
    await done;
  });

  it('records a card closed with Ctrl+C as cancelled, and the run continues', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello' } } },
        { text: 'Refused.' },
      ]),
    );
    const done = active.submit('write a file');
    await waitForCard(active, 'approval');
    active.cardCancel();
    await done;
    const rows = active.getSnapshot().rows;
    const decisions = rows.filter((row) => row.kind === 'notice' && row.outcome !== undefined);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.text).toBe('– Let Plato write note.txt — cancelled');
    expect(rows.some((row) => row.outcome === 'denied')).toBe(false);
    // The safe choice was taken for the user; the run itself was not stopped.
    expect(active.getSnapshot().running).toBe(false);
    expect(rows.some((row) => row.kind === 'notice' && row.text === 'Run ended: stopped.')).toBe(
      false,
    );
    expect(existsSync(join(root, 'note.txt'))).toBe(false);
  });

  it('remembers "allow for this session" across calls', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'one.txt', content: '1' } } },
        { tool: { name: 'write_file', input: { path: 'one.txt', content: '1' } } },
        { text: 'Written twice.' },
      ]),
    );
    const done = active.submit('write twice');
    const card = await waitForCard(active, 'approval');
    if (card.kind === 'approval') {
      expect(card.options[2]).toContain('for this session');
    }
    active.cardMove(2);
    active.cardConfirm();
    await done;

    expect(readFileSync(join(root, 'one.txt'), 'utf8')).toBe('1');
    // The second call found no card: the session remembered the answer.
    expect(active.getSnapshot().card).toBeNull();
  });

  it('remembers a patch per file, and asks again for a file it has not seen', async () => {
    const root = tempDir('plato-cli-session-root-');
    for (const name of ['a.txt', 'b.txt', 'c.txt']) {
      writeFileSync(join(root, name), 'old');
    }
    // One patch call, one entry per file it touches.
    const call = (files: [path: string, search: string, replace: string][]) => ({
      tool: {
        name: 'apply_patch',
        input: {
          patches: files.map(([path, search, replace]) => ({
            path,
            diffs: [{ search, replace }],
          })),
        },
      },
    });
    const active = session(
      root,
      environment(),
      scripted([
        call([
          ['a.txt', 'old', 'a1'],
          ['b.txt', 'old', 'b1'],
        ]),
        call([
          ['b.txt', 'b1', 'b2'],
          ['c.txt', 'old', 'c1'],
        ]),
        call([['b.txt', 'b2', 'b3']]),
        { text: 'Patched.' },
      ]),
    );
    const done = active.submit('patch the files');

    // A and B: one card, and the button says it covers more than one file.
    const first = await waitForCard(active, 'approval');
    if (first.kind === 'approval') {
      expect(first.options[2]).toBe('Yes, allow these files for this session');
    }
    active.cardMove(2);
    active.cardConfirm();

    // B and C: C is new, so one card — even though B was allowed a moment ago.
    const second = await waitForCard(active, 'approval');
    if (second.kind === 'approval') {
      expect(second.options[2]).toBe('Yes, allow these files for this session');
    }
    active.cardMove(1);
    active.cardConfirm();

    // B alone was covered by the first answer: the run reaches its end with no
    // third card. A card nobody answers would hold it here.
    await waitUntil(() => !active.getSnapshot().running, 'the run to finish');
    await done;
    expect(active.getSnapshot().card).toBeNull();
  });

  it('offers no session option for a write that names no path', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'apply_patch', input: { patches: [] } } },
        { text: 'Nothing to patch.' },
      ]),
    );
    const done = active.submit('patch nothing');
    const card = await waitForCard(active, 'approval');
    if (card.kind === 'approval') {
      // Nothing could be remembered, so the card must not promise it.
      expect(card.options).toEqual(['No', 'Yes']);
    }
    active.cardConfirm();
    await done;
  });

  it('names a command as a command, and remembers the widened answer', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        // A read-only command runs without a card in `edit`; these change the
        // project, so each one asks on its own.
        { tool: { name: 'shell', input: { command: 'touch one.txt' } } },
        { tool: { name: 'shell', input: { command: 'touch two.txt' } } },
        { text: 'Ran both.' },
      ]),
    );
    const done = active.submit('run two commands');

    const card = await waitForCard(active, 'approval');
    if (card.kind === 'approval') {
      // A command is not a file: the third answer says what it covers.
      expect(card.options[2]).toBe('Yes, allow every command this session');
    }
    active.cardMove(2);
    active.cardConfirm();

    // The widened wording is the truth of the grant: the second command draws
    // no card, because the session now allows every command.
    await waitUntil(() => !active.getSnapshot().running, 'the run to finish');
    await done;
    expect(active.getSnapshot().card).toBeNull();
  });
});

describe('question card', () => {
  it('returns the chosen option to the model', async () => {
    const root = tempDir('plato-cli-session-root-');
    let seen = '';
    const provider = scripted(
      [
        {
          tool: {
            name: 'ask_user',
            input: {
              questions: [
                { header: 'Colour', question: 'Pick a colour', options: ['Red', 'Blue'] },
              ],
            },
          },
        },
        { text: 'Thanks.' },
      ],
      (request) => {
        if (request.messages.length > 2) {
          seen = JSON.stringify(request.messages);
        }
      },
    );
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('ask me');

    const card = await waitForCard(active, 'question');
    if (card.kind === 'question') {
      expect(card.options).toEqual(['Red', 'Blue']);
      expect(card.header).toBe('Colour');
    }
    active.cardMove(1);
    active.cardConfirm();
    await done;

    expect(seen).toContain('Blue');
  });

  it('joins a multi-select answer with semicolons', async () => {
    const root = tempDir('plato-cli-session-root-');
    let seen = '';
    const provider = scripted(
      [
        {
          tool: {
            name: 'ask_user',
            input: {
              questions: [
                {
                  question: 'Pick colours',
                  options: ['Red', 'Blue', 'Green'],
                  multiple: true,
                },
              ],
            },
          },
        },
        { text: 'Thanks.' },
      ],
      (request) => {
        if (request.messages.length > 2) {
          seen = JSON.stringify(request.messages);
        }
      },
    );
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('ask me');
    await waitForCard(active, 'question');
    active.cardToggle();
    active.cardMove(1);
    active.cardToggle();
    active.cardConfirm();
    await done;

    expect(seen).toContain('Red; Blue');
  });

  it('accepts a typed answer on the last row', async () => {
    const root = tempDir('plato-cli-session-root-');
    let seen = '';
    const provider = scripted(
      [
        {
          tool: {
            name: 'ask_user',
            input: {
              questions: [{ question: 'Name it', options: ['One', 'Two'] }],
            },
          },
        },
        { text: 'Thanks.' },
      ],
      (request) => {
        if (request.messages.length > 2) {
          seen = JSON.stringify(request.messages);
        }
      },
    );
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('ask me');
    await waitForCard(active, 'question');
    active.cardMove(2);
    active.cardConfirm();
    active.cardType('Custom');
    active.cardConfirm();
    await done;

    expect(seen).toContain('Custom');
  });
});

describe('reveal card', () => {
  it('offers a protected text file the masker cannot parse', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'local.properties'), 'a note with no assignments\n');
    let seen = '';
    const provider = scripted(
      [
        { tool: { name: 'read_file', input: { path: 'local.properties' } } },
        { text: 'Read.' },
      ],
      (request) => {
        if (request.messages.length > 2) {
          seen = JSON.stringify(request.messages);
        }
      },
    );
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('read the protected file');
    const card = await waitForCard(active, 'reveal');
    if (card.kind === 'reveal') {
      expect(card.protectedPath).toBe('local.properties');
    }
    active.cardMove(1);
    active.cardConfirm();
    await done;

    expect(seen).toContain('a note with no assignments');
  });

  it('refuses when the card says No', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'local.properties'), 'a note with no assignments\n');
    let seen = '';
    const provider = scripted(
      [
        { tool: { name: 'read_file', input: { path: 'local.properties' } } },
        { text: 'Refused.' },
      ],
      (request) => {
        if (request.messages.length > 2) {
          seen = JSON.stringify(request.messages);
        }
      },
    );
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('read the protected file');
    await waitForCard(active, 'reveal');
    active.cardConfirm();
    await done;

    expect(seen).not.toContain('a note with no assignments');
  });
});

describe('cancel', () => {
  it('stops a run whose provider respects the abort signal', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        return await new Promise<TurnResponse>((_, reject) => {
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      },
    };
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('hang');
    for (let attempt = 0; attempt < 200 && !active.getSnapshot().running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    active.cancel();
    await done;

    expect(active.getSnapshot().running).toBe(false);
  });
});

describe('a long step', () => {
  it('names the tool it is in and records when the run started', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = scripted([
      {
        tool: {
          name: 'shell',
          input: { command: 'node -e "setTimeout(() => {}, 300)"' },
        },
      },
      { text: 'done' },
    ]);
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('run the slow command');
    let named = false;
    for (let attempt = 0; attempt < 400 && !named; attempt += 1) {
      if (active.getSnapshot().status.activity === 'running a command') {
        named = true;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    expect(named).toBe(true);
    expect(active.getSnapshot().status.startedAt).toBeTypeOf('number');
    await done;
    expect(active.getSnapshot().status.activity).toBeUndefined();
    expect(active.getSnapshot().status.startedAt).toBeUndefined();
  });

  it('acknowledges a stop once and keeps the part of the answer that arrived', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        request.onDelta?.('Half an answer.');
        return await new Promise<TurnResponse>((_, reject) => {
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      },
    };
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('go');
    for (let attempt = 0; attempt < 400; attempt += 1) {
      if (active.getSnapshot().streaming.length > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    active.cancel();
    active.cancel();
    await done;

    const rows = active.getSnapshot().rows;
    expect(
      rows.filter((row) => row.kind === 'notice' && row.text === 'Stopping after this step.'),
    ).toHaveLength(1);
    expect(rows.some((row) => row.kind === 'assistant' && row.text === 'Half an answer.')).toBe(true);
    expect(rows.some((row) => row.kind === 'notice' && row.text.includes('what had arrived'))).toBe(
      true,
    );
    expect(rows.some((row) => row.kind === 'notice' && row.text === 'Run ended: stopped.')).toBe(
      true,
    );
    expect(active.getSnapshot().running).toBe(false);
  });
});

describe('a line typed during a run', () => {
  it('is held, shown as queued, and runs when the run ends', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = recordingProvider();
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('first task');
    await waitUntil(() => provider.calls === 1, 'the first request');

    active.queueLine('second task');
    expect(
      active
        .getSnapshot()
        .rows.filter((row) => row.kind === 'notice' && row.text === 'Queued: second task'),
    ).toHaveLength(1);
    expect(provider.calls).toBe(1);

    active.cancel();
    await done;
    await waitUntil(() => provider.calls === 2, 'the queued run');
    await waitUntil(() => !active.getSnapshot().running, 'the queued run to end');
    expect(provider.tasks[1]).toContain('second task');
  });

  it('runs two queued lines in the order they were typed', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = recordingProvider();
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('first task');
    await waitUntil(() => provider.calls === 1, 'the first request');
    active.queueLine('one');
    active.queueLine('two');
    active.cancel();
    await done;
    await waitUntil(() => provider.calls === 3, 'both queued runs');
    await waitUntil(() => !active.getSnapshot().running, 'the queue to drain');
    expect(provider.tasks[1]).toContain('one');
    expect(provider.tasks[2]).toContain('two');
  });

  it('runs a queued command without sending anything to the model', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = recordingProvider();
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('first task');
    await waitUntil(() => provider.calls === 1, 'the first request');
    active.queueLine('/help');
    active.cancel();
    await done;
    await waitUntil(
      () => active.getSnapshot().rows.some((row) => row.text.includes('Commands')),
      'the queued help',
    );
    expect(provider.calls).toBe(1);
  });

  it('runs a typed line before a message from another session', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = recordingProvider();
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('first task');
    await waitUntil(() => provider.calls === 1, 'the first request');
    await active.receive({
      from: { id: 'peer-1', name: 'Peer' },
      text: 'peer task',
    } as InboundMessage);
    active.queueLine('my line');
    active.cancel();
    await done;
    await waitUntil(() => provider.calls === 3, 'both runs');
    expect(provider.tasks[1]).toContain('my line');
    expect(provider.tasks[2]).toContain('peer task');
  });
});

describe('the conversation share', () => {
  it('shows the tokens against the window the fold uses', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider: scripted([{ text: 'x'.repeat(800) }]),
      fetchImpl: offline,
      maxContext: 1000,
    });
    await active.submit('go');
    const status = active.getSnapshot().status;
    expect(status.contextWindow).toBe(1000);
    expect(status.contextTokens).toBeGreaterThan(0);
  });

  it('says the summary is due once the history is at the threshold', async () => {
    const root = tempDir('plato-cli-session-root-');
    let calls = 0;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: [{ type: 'text', text: 'y'.repeat(4000) }],
            usage: { inputTokens: 10, outputTokens: 5 },
            stopReason: 'stop',
          };
        }
        // The fold cannot run, so the history stays where it was.
        throw new Error('no fold');
      },
    };
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider,
      fetchImpl: offline,
      maxContext: 1000,
    });
    await active.submit('go');
    expect(active.getSnapshot().status.contextDue).toBe(true);
  });

  it('shows the default window when the provider advertises none', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([{ text: 'Done.' }]),
      'auto',
    );
    await waitUntil(
      () => active.getSnapshot().status.contextWindow !== undefined,
      'the context window',
    );
    expect(active.getSnapshot().status.contextWindow).toBe(131_072);
  });
});

describe('stuck card', () => {
  it('stops the run when the card says Stop', async () => {
    const root = tempDir('plato-cli-session-root-');
    const call = { name: 'read_file', input: { path: 'missing.txt' } };
    const active = session(
      root,
      environment(),
      scripted([{ tool: call }, { tool: call }, { tool: call }, { tool: call }, { tool: call }], undefined),
      'auto',
    );
    const done = active.submit('read a missing file');
    await waitForCard(active, 'stuck');
    active.cardConfirm();
    await done;

    expect(active.getSnapshot().running).toBe(false);
    expect(active.getSnapshot().rows.some((row) => row.text.includes('stuck'))).toBe(true);
  });
});

describe('mode card (D49cb)', () => {
  it('shows the request, and Switch changes the mode the rest of the run reads', async () => {
    const root = tempDir('plato-cli-session-root-');
    let seen = '';
    const provider = scripted(
      [
        {
          tool: {
            name: 'request_mode',
            input: { mode: 'edit', reason: 'Plan mode cannot write the fix.' },
          },
        },
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'approved' } } },
        { text: 'Done.' },
      ],
      (request) => {
        seen = JSON.stringify(request.messages);
      },
    );
    const active = session(root, environment(), provider, 'plan');
    const done = active.submit('fix it');
    const card = await waitForCard(active, 'mode');
    if (card.kind === 'mode') {
      expect(card.current).toBe('plan');
      expect(card.mode).toBe('edit');
      expect(card.reason).toBe('Plan mode cannot write the fix.');
      expect(card.options).toEqual(['Stay in plan', 'Switch to edit']);
      // Stay is the default, so an unanswered card widens nothing.
      expect(card.selected).toBe(0);
    }
    active.cardMove(1);
    active.cardConfirm();
    // In edit mode the write asks, which is the permission table agreeing with
    // the header: the card the same run raises next is the approval one.
    await waitForCard(active, 'approval');
    active.cardMove(1);
    active.cardConfirm();
    await done;

    expect(active.getSnapshot().status.mode).toBe('edit');
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('approved');
    expect(seen).toContain('The user approved. Plato is now in edit mode.');
    expect(
      active.getSnapshot().rows.some(
        (row) => row.text === "Mode: edit — the user approved Plato's request.",
      ),
    ).toBe(true);
  });

  it('Stay and Esc both leave the mode in force', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = scripted([
      {
        tool: { name: 'request_mode', input: { mode: 'edit', reason: 'Need to write.' } },
      },
      { text: 'Declined.' },
      {
        tool: { name: 'request_mode', input: { mode: 'auto', reason: 'Need a command.' } },
      },
      { text: 'Declined again.' },
    ]);
    const active = session(root, environment(), provider, 'plan');

    const first = active.submit('write it');
    const card = await waitForCard(active, 'mode');
    expect(card.kind).toBe('mode');
    active.cardConfirm();
    await first;
    expect(active.getSnapshot().status.mode).toBe('plan');

    const second = active.submit('run it');
    await waitForCard(active, 'mode');
    active.cardCancel();
    await second;
    expect(active.getSnapshot().status.mode).toBe('plan');

    const notices = active.getSnapshot().rows.map((row) => row.text);
    expect(notices).toContain('Plato asked to switch to edit — the user declined.');
    expect(notices).toContain('Plato asked to switch to auto — the user declined.');
  });

  it('only the plan→edit card carries the persistent-switch foot (Box 3)', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = scripted([
      {
        tool: { name: 'request_mode', input: { mode: 'edit', reason: 'Need to write.' } },
      },
      { text: 'Declined.' },
      {
        tool: { name: 'request_mode', input: { mode: 'auto', reason: 'Need a command.' } },
      },
      { text: 'Declined again.' },
    ]);
    const active = session(root, environment(), provider, 'plan');

    const first = active.submit('write it');
    const edit = await waitForCard(active, 'mode');
    expect(edit.kind).toBe('mode');
    if (edit.kind === 'mode') {
      expect(edit.foot).toBe('Edit stays on until you change it back with Shift+Tab.');
    }
    active.cardCancel();
    await first;

    const second = active.submit('run it');
    const auto = await waitForCard(active, 'mode');
    expect(auto.kind).toBe('mode');
    if (auto.kind === 'mode') {
      expect(auto.foot).toBeUndefined();
    }
    active.cardCancel();
    await second;
  });

  it('refuses the fourth request in one run, without a card', async () => {
    const root = tempDir('plato-cli-session-root-');
    let seen = '';
    const ask = (mode: string): Step => ({
      tool: { name: 'request_mode', input: { mode, reason: `Need ${mode}.` } },
    });
    const provider = scripted(
      [ask('edit'), ask('auto'), ask('edit'), ask('auto'), { text: 'Done.' }],
      (request) => {
        seen = JSON.stringify(request.messages);
      },
    );
    const active = session(root, environment(), provider, 'plan');
    // Count the cards themselves, not the notifications: an unrelated update
    // while a card is open (the skill catalog arriving, say) must not look
    // like a second card.
    const cards = new Set<unknown>();
    active.subscribe(() => {
      const card = active.getSnapshot().card;
      if (card !== null) {
        cards.add(card);
      }
    });

    const done = active.submit('ask four times');
    for (let index = 0; index < 3; index += 1) {
      await waitForCard(active, 'mode');
      active.cardConfirm(); // Stay
    }
    await done;

    expect(
      [...cards].filter((card) => (card as { kind: string }).kind === 'mode'),
    ).toHaveLength(3);
    expect(active.getSnapshot().status.mode).toBe('plan');
    expect(seen).toContain('The user has answered three mode requests this run.');
  });

  it('settles a parked card when the run is cancelled', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = scripted([
      { tool: { name: 'request_mode', input: { mode: 'edit', reason: 'Need to write.' } } },
      { text: 'Done.' },
    ]);
    const active = session(root, environment(), provider, 'plan');
    const done = active.submit('write it');
    await waitForCard(active, 'mode');
    active.cancel();
    await done;

    expect(active.getSnapshot().running).toBe(false);
    expect(active.getSnapshot().status.mode).toBe('plan');
  });
});

describe('Duo', () => {
  it('runs a philosopher that guides the worker', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'a.txt'), 'hello');
    const requests: string[] = [];
    let turn = 0;
    const worker: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        requests.push(JSON.stringify(request.messages));
        turn += 1;
        // Let the observer's decision land while this turn is in flight.
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (turn <= 3) {
          return {
            content: [
              { type: 'tool_use', id: `call-${turn}`, name: 'read_file', input: { path: 'a.txt' } },
            ],
            usage: { inputTokens: 10, outputTokens: 5 },
            stopReason: 'tool_use',
          };
        }
        return {
          content: [{ type: 'text', text: 'Done.' }],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'stop',
        };
      },
    };
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [
            { type: 'text', text: '{"action":"guidance","message":"check the nulls"}' },
          ],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    const active = new Session({
      root,
      config: { ...config('auto'), team: 'duo' },
      env: environment(),
      provider: worker,
      observerProvider: () => observer,
      fetchImpl: offline,
    });

    await active.submit('read the file');

    const state = active.getSnapshot();
    expect(state.observers.map((entry) => entry.name)).toEqual(['Aristotle']);
    expect(state.rows.some((row) => row.text.includes('[Aristotle] watching'))).toBe(true);
    expect(requests.some((request) => request.includes('[observer guidance] check the nulls'))).toBe(
      true,
    );
    expect(
      state.rows.some(
        (row) => row.text.includes('observer') && row.text.includes('intervention'),
      ),
    ).toBe(true);
  });

  it('parks before the next worker turn when the philosopher pauses', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'a.txt'), 'hello');
    const env = environment();
    const home = env['PLATO_HOME'] as string;
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, 'DUO.yaml'),
      [
        'philosopher:',
        '  persona: aristotle',
        '  name: Aristotle',
        '  pause: true',
        '  cancel: false',
        '  maxInterventions: 3',
      ].join('\n'),
    );
    let turns = 0;
    const worker: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        turns += 1;
        return {
          content: [
            { type: 'tool_use', id: `call-${turns}`, name: 'read_file', input: { path: 'a.txt' } },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'tool_use',
        };
      },
    };
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [
            {
              type: 'text',
              text: '{"action":"pause","message":"price rules live in pricing.js."}',
            },
          ],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    const active = new Session({
      root,
      config: { ...config('auto'), team: 'duo' },
      env,
      provider: worker,
      observerProvider: () => observer,
      fetchImpl: offline,
    });

    const run = active.submit('read the file');
    // The live check runs at the turn boundary and is awaited: the pause lands
    // before the worker's next turn is requested, and the notice is spoken
    // only once the run has really parked.
    await waitUntil(() => active.getSnapshot().pause === 'parked', 'the run to park');
    expect(turns).toBe(1);
    const lines = active
      .getSnapshot()
      .rows.filter((row) => row.text.includes('paused the run'));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.text).toContain('price rules live in pricing.js');

    active.cancel();
    await run;
  });

  it('says nothing for a pause that arrives after the run was cancelled', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'a.txt'), 'hello');
    const env = environment();
    const home = env['PLATO_HOME'] as string;
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, 'DUO.yaml'),
      [
        'philosopher:',
        '  persona: aristotle',
        '  name: Aristotle',
        '  pause: true',
        '  cancel: false',
        '  maxInterventions: 3',
      ].join('\n'),
    );
    let releaseObserver = (): void => {};
    const gate = new Promise<void>((resolve) => {
      releaseObserver = resolve;
    });
    let observerStarted = false;
    const worker: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [
            { type: 'tool_use', id: 'call-1', name: 'read_file', input: { path: 'a.txt' } },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'tool_use',
        };
      },
    };
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        observerStarted = true;
        await gate;
        return {
          content: [
            { type: 'text', text: '{"action":"pause","message":"price rules live in pricing.js."}' },
          ],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    const active = new Session({
      root,
      config: { ...config('auto'), team: 'duo' },
      env,
      provider: worker,
      observerProvider: () => observer,
      fetchImpl: offline,
    });

    const run = active.submit('read the file');
    await waitUntil(() => observerStarted, 'the philosopher check to start');
    // Cancel before the philosopher answers: its late pause never becomes a
    // park, so the run must not claim that a philosopher paused it.
    active.cancel();
    releaseObserver();
    await run;

    expect(
      active
        .getSnapshot()
        .rows.filter((row) => row.text.includes('paused the run')),
    ).toEqual([]);
    expect(active.getSnapshot().pause).toBe('none');
  });

  it('runs Solo without an observer strip', async () => {
    const root = tempDir('plato-cli-session-root-');
    const active = session(
      root,
      environment(),
      scripted([
        { tool: { name: 'write_file', input: { path: 'a.txt', content: 'x' } } },
        { text: 'Done.' },
      ]),
      'auto',
    );
    await active.submit('write');
    expect(active.getSnapshot().observers).toEqual([]);
  });
});

describe('Academy', () => {
  it('says the first philosopher to ask, not a later answer', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'a.txt'), 'hello');
    const env = environment();
    const home = env['PLATO_HOME'] as string;
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, 'ACADEMY.yaml'),
      [
        'members:',
        '  - name: Socrates',
        '    kind: philosopher',
        '    model: stub:socrates',
        '    persona: socrates',
        '    pause: true',
        '  - name: Plato',
        '    kind: philosopher',
        '    model: stub:plato',
        '    persona: plato',
        '    pause: true',
      ].join('\n'),
    );
    let turn = 0;
    let releaseTurn = (): void => {};
    const held = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const worker: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        turn += 1;
        if (turn === 2) {
          await held;
        }
        return {
          content: [
            { type: 'tool_use', id: `call-${turn}`, name: 'read_file', input: { path: 'a.txt' } },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'tool_use',
        };
      },
    };
    const active = new Session({
      root,
      config: { ...config('auto'), team: 'academy' },
      env,
      provider: worker,
      observerProvider: (spec) => ({
        id: 'openai',
        async completeTurn(): Promise<TurnResponse> {
          return {
            content: [
              { type: 'text', text: `{"action":"pause","message":"${spec.name} sees a problem."}` },
            ],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: 'stop',
          };
        },
      }),
      fetchImpl: offline,
    });

    const run = active.submit('read the file');
    // Both philosophers answer before the run reaches a safe point. Only the
    // first request parks it, so only that one is the account of the pause.
    await waitUntil(
      () =>
        active
          .getSnapshot()
          .observers.filter((entry) => entry.last === 'paused the run').length === 2,
      'both philosophers to answer',
    );
    releaseTurn();
    await waitUntil(() => active.getSnapshot().pause === 'parked', 'the run to park');
    const lines = active
      .getSnapshot()
      .rows.filter((row) => row.text.includes('paused the run'));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.text).toContain('Socrates sees a problem.');

    active.cancel();
    await run;
  });
});

describe('sessions', () => {
  it('saves the conversation and resumes it', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Hello.' }]), 'auto');
    await active.submit('first task');

    const stored = latestSession(root, env);
    expect(stored?.history).toEqual([
      { role: 'user', text: 'first task' },
      { role: 'assistant', text: 'Hello.' },
    ]);

    const resumed = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
      ...(stored === null ? {} : { stored }),
    });
    expect(resumed.getSnapshot().rows.map((row) => row.text)).toEqual([
      'first task',
      'Hello.',
    ]);
    expect(resumed.history).toEqual(stored?.history);
  });

  it('brings working notes back collapsed, grouped, and out of memory (D49jf)', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    // The shape a run writes: a work row per working-notes block, tool rows
    // between blocks, and the final answer as a bot row. Consecutive work rows
    // are one block, as they were on screen.
    const stored: StoredSession = {
      id: 'working-1',
      title: '',
      createdAt: '',
      updatedAt: '',
      model: 'stub:test-model',
      mode: 'auto',
      team: 'solo',
      history: [{ role: 'user', text: 'fix it' }, { role: 'assistant', text: 'Fixed.' }],
      log: [
        { k: 'msg', cls: 'you', text: 'fix it' },
        { k: 'msg', cls: 'work', text: 'Let me read the file.' },
        { k: 'msg', cls: 'work', text: 'Let me read the file.' },
        { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'read a.ts' },
        { k: 'msg', cls: 'work', text: 'Let me check the tests.' },
        { k: 'msg', cls: 'bot', text: 'Fixed.' },
      ],
    };
    const resumed = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
      stored,
    });
    const rows = resumed.getSnapshot().rows;
    expect(rows.map((row) => row.kind)).toEqual([
      'user',
      'working',
      'tool',
      'working',
      'assistant',
    ]);
    expect(rows[1]?.text).toBe('Let me read the file.\nLet me read the file.');
    expect(rows[3]?.text).toBe('Let me check the tests.');
    expect(rows[4]?.text).toBe('Fixed.');
    // Memory reads only the bot row: working notes never reach the model.
    expect(resumed.history).toEqual(stored.history);

    // The next request carries no working text.
    const requests: TurnRequest[] = [];
    const active = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'Next.' }], (request) => requests.push(request)),
      fetchImpl: offline,
      stored,
    });
    await active.submit('and now');
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('Fixed.');
    expect(sent).not.toContain('Let me read the file.');
    expect(sent).not.toContain('Let me check the tests.');
  });

  it('renders an old log without working notes exactly as before (D49jf)', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const stored: StoredSession = {
      id: 'old-1',
      title: '',
      createdAt: '',
      updatedAt: '',
      model: 'stub:test-model',
      mode: 'auto',
      team: 'solo',
      history: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello.' }],
      log: [
        { k: 'msg', cls: 'you', text: 'hi' },
        { k: 'msg', cls: 'bot', text: 'Hello.' },
      ],
    };
    const resumed = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
      stored,
    });
    expect(resumed.getSnapshot().rows.map((row) => [row.kind, row.text])).toEqual([
      ['user', 'hi'],
      ['assistant', 'Hello.'],
    ]);
    expect(resumed.history).toEqual(stored.history);
  });

  it('shows narration from tool turns as collapsed notes rows, never the answer (D49jf)', async () => {
    const root = tempDir('plato-cli-working-root-');
    const env = environment();
    writeFileSync(join(root, 'a.txt'), 'alpha');
    const read = (): { name: string; input: Record<string, unknown> } => ({
      name: 'read_file',
      input: { path: 'a.txt' },
    });
    const active = session(
      root,
      env,
      narrating([
        { texts: ['Let me read the file.'], tool: read() },
        { texts: ['Let me check the tests.'], tool: read() },
        { texts: ['The file says alpha.'] },
      ]),
      'auto',
    );
    await active.submit('read a.txt');

    const rows = active.getSnapshot().rows;
    const working = rows.filter((row) => row.kind === 'working');
    expect(working.map((row) => row.text)).toEqual([
      'Let me read the file.',
      'Let me check the tests.',
    ]);
    // The answer is the only assistant row; no narration is part of it.
    const answers = rows.filter((row) => row.kind === 'assistant');
    expect(answers.map((row) => row.text)).toEqual(['The file says alpha.']);
    const answerAt = rows.indexOf(answers[0]!);
    // Each working-notes row sits ahead of the tool rows of its turn.
    const firstToolAt = rows.findIndex((row) => row.kind === 'tool');
    expect(rows.indexOf(working[0]!)).toBeLessThan(firstToolAt);
    expect(rows.indexOf(working[1]!)).toBeGreaterThan(firstToolAt);
    expect(rows.indexOf(working[1]!)).toBeLessThan(answerAt);

    // The saved log keeps the notes as work rows, and replay shows them
    // collapsed again — before the answer.
    const stored = latestSession(root, env);
    expect(stored?.log?.filter((row) => row.cls === 'work').map((row) => row.text)).toEqual([
      'Let me read the file.',
      'Let me check the tests.',
    ]);
    // The saved answer and Short-notes history carry the answer alone.
    expect(stored?.log?.filter((row) => row.cls === 'bot').map((row) => row.text)).toEqual([
      'The file says alpha.',
    ]);
    expect(stored?.history).toEqual([
      { role: 'user', text: 'read a.txt' },
      { role: 'assistant', text: 'The file says alpha.' },
    ]);
    const resumed = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
      stored: stored as StoredSession,
    });
    const back = resumed.getSnapshot().rows;
    expect(back.filter((row) => row.kind === 'working').map((row) => row.text)).toEqual([
      'Let me read the file.',
      'Let me check the tests.',
    ]);
    expect(back.filter((row) => row.kind === 'assistant').map((row) => row.text)).toEqual([
      'The file says alpha.',
    ]);
  });

  it('joins consecutive working text into one notes row (D49jf)', async () => {
    const root = tempDir('plato-cli-working-root-');
    const env = environment();
    writeFileSync(join(root, 'a.txt'), 'alpha');
    const active = session(
      root,
      env,
      narrating([
        {
          texts: ['Let me read the file.', 'Then I will check the tests.'],
          tool: { name: 'read_file', input: { path: 'a.txt' } },
        },
        { texts: ['Finished.'] },
      ]),
      'auto',
    );
    await active.submit('read a.txt');
    const rows = active.getSnapshot().rows;
    const working = rows.filter((row) => row.kind === 'working');
    expect(working).toHaveLength(1);
    expect(working[0]?.text).toBe('Let me read the file.\nThen I will check the tests.');
    expect(rows.filter((row) => row.kind === 'assistant').map((row) => row.text)).toEqual([
      'Finished.',
    ]);
    // One work row in the log for the one block.
    expect(latestSession(root, env)?.log?.filter((row) => row.cls === 'work')).toHaveLength(1);
  });

  it('stops on a repeated text-only reply: collapsed note, no answer row, stuck note shown (D49jf)', async () => {
    const root = tempDir('plato-cli-dead-root-');
    const env = environment();
    const dead = Array.from({ length: 10 }, () => 'Let me read the file.').join('\n');
    const requests: TurnRequest[] = [];
    const active = session(
      root,
      env,
      narrating(
        [
          { texts: [dead], only: true },
          { texts: [dead], only: true },
        ],
        (request) => requests.push(request),
      ),
      'auto',
    );
    await active.submit('read the file');

    const rows = active.getSnapshot().rows;
    // The repeated reply is not shown as an answer: no assistant row holds it.
    const answers = rows.filter((row) => row.kind === 'assistant');
    expect(answers).toHaveLength(0);
    expect(rows.filter((row) => row.kind === 'working')).toHaveLength(1);
    expect(rows.find((row) => row.kind === 'working')?.text).toContain('Let me read the file.');
    // The existing stuck end path runs and shows the note it carries.
    const notices = rows.filter((row) => row.kind === 'notice').map((row) => row.text);
    expect(notices).toContain('Run ended: stopped because it looked stuck.');
    const note = notices.find((text) => text.startsWith('Stopped — the reply repeated itself'));
    expect(note).toBeDefined();
    expect(note).toContain('made no tool call');
    // The run made two turns: the first dead reply, then one nudge to the model.
    expect(requests).toHaveLength(2);
    expect(sentText(requests[1])).toContain('repeated itself and did not call a tool');

    // Nothing of the repeated text is saved as the answer or kept in memory.
    const stored = latestSession(root, env);
    expect(stored?.log?.filter((row) => row.cls === 'bot')).toHaveLength(0);
    expect(stored?.log?.filter((row) => row.cls === 'work')).toHaveLength(1);
    expect(stored?.history).toEqual([{ role: 'user', text: 'read the file' }]);

    // Replay shows the collapsed note and no answer row, as the live run did.
    const resumed = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
      stored: stored as StoredSession,
    });
    const back = resumed.getSnapshot().rows;
    expect(back.map((row) => row.kind)).toEqual(['user', 'working']);
  });

  it('puts back a write from the last run', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'note.txt'), 'before');
    const active = session(
      root,
      environment(),
      scripted([
        {
          tool: {
            name: 'write_file',
            input: { path: 'note.txt', content: 'after', overwrite: true },
          },
        },
        { text: 'Done.' },
      ]),
      'auto',
    );
    await active.submit('change the note');
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('after');

    await active.handleCommand('/undo');
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('before');
  });

  it('refuses to undo a file edited since the write', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, 'note.txt'), 'before');
    const active = session(
      root,
      environment(),
      scripted([
        {
          tool: {
            name: 'write_file',
            input: { path: 'note.txt', content: 'after', overwrite: true },
          },
        },
        { text: 'Done.' },
      ]),
      'auto',
    );
    await active.submit('change the note');
    writeFileSync(join(root, 'note.txt'), 'the user edited it');

    await active.handleCommand('/undo');
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('the user edited it');
    expect(active.getSnapshot().rows.some((row) => row.text.includes('refused'))).toBe(true);
  });

  it('says there is nothing to undo when the store is empty', async () => {
    const active = new Session({
      root: tempDir('plato-cli-session-root-'),
      config: config('edit'),
      env: environment(),
      provider: scripted([]),
      fetchImpl: offline,
    });
    await active.handleCommand('/undo');
    expect(active.getSnapshot().rows.some((row) => row.text === 'Nothing to undo.')).toBe(true);
  });

  it('/sessions lists what /new did not delete', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Hi.' }]), 'auto');
    await active.submit('first');
    await active.handleCommand('/new');
    await active.handleCommand('/sessions');
    expect(active.getSnapshot().rows.some((row) => row.text.includes('first'))).toBe(true);
  });
});

describe('commands and mode', () => {
  it('cycles plan, edit, auto', () => {
    const active = new Session({
      root: tempDir('plato-cli-session-root-'),
      config: config('plan'),
      env: environment(),
      provider: scripted([]),
      fetchImpl: offline,
    });
    expect(active.mode).toBe('plan');
    active.cycleMode();
    expect(active.mode).toBe('edit');
    active.cycleMode();
    expect(active.mode).toBe('auto');
    active.cycleMode();
    expect(active.mode).toBe('plan');
  });

  it('persists /mode and /model to the config', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const active = new Session({
      root,
      config: config('edit'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
    });

    expect(await active.handleCommand('/mode auto')).toBe('handled');
    expect(await active.handleCommand('/model stub:other')).toBe('handled');

    const stored = loadConfig(env);
    expect(stored.mode).toBe('auto');
    expect(stored.model).toBe('stub:other');
  });

  it('turns the .gitignore filter on and off, and saves the choice', async () => {
    const env = environment();
    const active = new Session({
      root: tempDir('plato-cli-session-root-'),
      config: config('edit'),
      env,
      provider: scripted([]),
      fetchImpl: offline,
    });

    expect(await active.handleCommand('/gitignore on')).toBe('handled');
    expect(loadConfig(env).respectGitignore).toBe(true);
    expect(
      active.getSnapshot().rows.some((row) => row.text.includes('skips .gitignore paths')),
    ).toBe(true);

    expect(await active.handleCommand('/gitignore off')).toBe('handled');
    expect(loadConfig(env).respectGitignore).toBe(false);

    await active.handleCommand('/gitignore sideways');
    expect(
      active.getSnapshot().rows.some((row) => row.text === 'Usage: /gitignore on|off'),
    ).toBe(true);
  });

  it('offers absolute @ paths only when readOutsideProject is on (D49iy)', () => {
    const build = (extra: Partial<PlatoConfig>): Session =>
      new Session({
        root: tempDir('plato-cli-session-root-'),
        config: { ...config('edit'), ...extra },
        env: environment(),
        provider: scripted([]),
        fetchImpl: offline,
      });
    expect(build({}).readOutsideProject).toBe(false);
    expect(build({ writeOutsideProject: true }).readOutsideProject).toBe(false);
    expect(build({ readOutsideProject: true }).readOutsideProject).toBe(true);
  });

  it('keeps the protected-files notice out of the chat and in the run record once per conversation (D49kf)', async () => {
    const root = tempDir('plato-cli-session-root-');
    writeFileSync(join(root, '.env'), 'TOKEN=1\n');
    const env = environment();
    const active = session(
      root,
      env,
      scripted([{ text: 'One.' }, { text: 'Two.' }, { text: 'Three.' }, { text: 'Four.' }]),
    );
    const onScreen = () =>
      active
        .getSnapshot()
        .rows.filter((row) => row.kind === 'notice' && row.text.includes('protected file'));
    const recorded = () => {
      const dir = runsDir(root, env);
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .flatMap((name) =>
          readFileSync(join(dir, name), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Record<string, unknown>),
        )
        .filter(
          (line) =>
            line['type'] === 'notice' && String(line['text']).includes('protected file'),
        );
    };

    await active.submit('first');
    expect(onScreen()).toEqual([]);
    expect(recorded()).toHaveLength(1);
    expect(recorded()[0]).toMatchObject({
      type: 'notice',
      text: 'Read 1 protected file: .env.',
      quiet: true,
    });

    await active.submit('second');
    expect(onScreen()).toEqual([]);
    expect(recorded()).toHaveLength(1);

    await active.handleCommand('/new');
    await active.submit('third');
    expect(onScreen()).toEqual([]);
    expect(recorded()).toHaveLength(2);

    await active.handleCommand('/clear');
    await active.submit('fourth');
    expect(onScreen()).toEqual([]);
    expect(recorded()).toHaveLength(3);
  });

  it('rejects a model whose connection is not configured', async () => {
    const active = new Session({
      root: tempDir('plato-cli-session-root-'),
      config: config('edit'),
      env: environment(),
      provider: scripted([]),
      fetchImpl: offline,
    });
    await active.handleCommand('/model missing:gpt-4o');
    expect(active.getSnapshot().rows.some((row) => row.kind === 'error')).toBe(true);
    expect(active.model).toBe('stub:test-model');
  });

  it('starts a new conversation', async () => {
    const active = new Session({
      root: tempDir('plato-cli-session-root-'),
      config: config('edit'),
      env: environment(),
      provider: scripted([]),
      fetchImpl: offline,
    });
    active.addNotice('hello');
    await active.handleCommand('/new');
    // An empty list is what draws the start screen again; the terminal's
    // scrollback keeps the previous conversation above it.
    expect(active.getSnapshot().rows).toEqual([]);
    expect(active.history).toEqual([]);
  });

  it('treats /clear as the same command as /new', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Hello.' }]));
    await active.submit('first conversation');
    const firstId = active.sessionId;
    expect(active.getSnapshot().rows.length).toBeGreaterThan(0);
    expect(active.history.length).toBeGreaterThan(0);

    expect(await active.handleCommand('/clear')).toBe('handled');
    expect(active.getSnapshot().rows).toEqual([]);
    expect(active.history).toEqual([]);
    expect(active.sessionId).not.toBe(firstId);
  });

  it('refuses /clear during a run, as it refuses /new', async () => {
    const root = tempDir('plato-cli-session-root-');
    const provider = recordingProvider();
    const active = session(root, environment(), provider, 'auto');
    const done = active.submit('first task');
    await waitUntil(() => provider.calls === 1, 'the first request');
    expect(await active.handleCommand('/clear')).toBe('refused');
    expect(
      active.getSnapshot().rows.some((row) => row.text === 'Finish or stop the run first.'),
    ).toBe(true);
    active.cancel();
    await done;
  });

  it('keeps an empty new conversation out of the saved list', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const active = session(root, env, scripted([]));
    await active.handleCommand('/new');
    await active.handleCommand('/new');
    expect(listSessions(root, env)).toEqual([]);
  });

  it('saves a conversation started with /new under its own id, on its first run', async () => {
    const root = tempDir('plato-cli-session-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Hello again.' }]));
    const firstId = active.sessionId;
    await active.handleCommand('/new');
    const newId = active.sessionId;
    expect(newId).not.toBe(firstId);
    expect(listSessions(root, env)).toEqual([]);
    await active.submit('second conversation');
    const saved = listSessions(root, env);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.id).toBe(newId);
    expect(saved[0]?.history).toEqual([
      { role: 'user', text: 'second conversation' },
      { role: 'assistant', text: 'Hello again.' },
    ]);
  });

  it('exits on /exit', async () => {
    const active = new Session({
      root: tempDir('plato-cli-session-root-'),
      config: config('edit'),
      env: environment(),
      provider: scripted([]),
      fetchImpl: offline,
    });
    expect(await active.handleCommand('/exit')).toBe('exit');
  });
});

/**
 * D49cq. Delivery into the CLI: a peer's message becomes a RUN whose task is
 * marked as agent-origin, and it never displaces a run, a card, or a
 * half-written prompt.
 */
describe('live sessions in the CLI (D49cq)', () => {
  const inbound = {
    from: { id: 'peer1234', name: 'Builder', host: 'cli' as const },
    text: 'report your cwd',
    reply: false,
    receivedAt: '2026-11-03T10:00:00.000Z',
  };

  async function waitFor(predicate: () => boolean, label: string): Promise<void> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  function lastUserText(request: TurnRequest): string {
    const last = request.messages[request.messages.length - 1]!;
    return last.content.map((block) => (block.type === 'text' ? block.text : '')).join(' ');
  }

  /** The peer every fake send reaches, as the registry would describe it. */
  const peer: SessionPeer = {
    id: 'peer1234',
    name: 'Builder',
    summary: '',
    host: 'cli',
    busy: false,
    cwd: '',
    started: '',
  };

  /** Enough of a LiveSession for the run wiring: no peers, and the given send. */
  function fakeLive(send?: LiveSession['send']): LiveSession {
    return {
      id: 'me1234',
      name: 'Plato CLI',
      list: async () => [],
      send: send ?? (async () => ({ ok: true, to: peer, status: 'accepted' })),
      refresh: () => {},
      close: async () => {},
    };
  }

  it('draws a peer’s message with its title and no id, and keeps the id in storage', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const s = session(root, env, scripted([{ text: 'my cwd is /tmp/project' }]));

    expect(await s.receive(inbound)).toBe('started');
    await waitFor(() => !s.getSnapshot().running, 'the inbound run to end');

    // The person reads the session's title, never its registry id (2026-12-01).
    const row = s.getSnapshot().rows.find((entry) => entry.kind === 'inbound');
    expect(row?.text).toBe('↳ from Builder: report your cwd');

    // The id is stored beside the text for diagnosis, and does not print.
    const saved = latestSession(root, env);
    const stored = saved?.log?.find((entry) => entry.k === 'msg' && entry.cls === 'in');
    expect(stored?.text).toBe('↳ from Builder: report your cwd');
    expect(stored?.from).toBe('peer1234');

    // A resumed conversation redraws the row without the id.
    const resumed = new Session({
      root,
      config: config('edit'),
      env,
      stored: saved as StoredSession,
      provider: scripted([]),
      fetchImpl: offline,
    });
    const reshow = resumed.getSnapshot().rows.find((entry) => entry.kind === 'inbound');
    expect(reshow?.text).toBe('↳ from Builder: report your cwd');
  });

  it('draws a queued peer message in the same shape', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const s = session(root, env, scripted([{ text: 'done' }]));
    let empty = false;
    s.setEditorProbe(() => empty);

    expect(await s.receive(inbound)).toBe('queued');
    const notice = s
      .getSnapshot()
      .rows.find((entry) => entry.kind === 'notice' && entry.text.includes('queued'));
    expect(notice?.text).toBe('↳ from Builder: report your cwd — queued');
  });

  it('runs an inbound message with a header that says it is not the user', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    // Snapshot the text: the loop keeps one messages array and appends the
    // answer to it, so a stored request would show the reply as its last turn.
    const seen: string[] = [];
    const s = session(
      root,
      env,
      scripted([{ text: 'my cwd is /tmp/project' }], (request) =>
        seen.push(lastUserText(request)),
      ),
    );

    expect(await s.receive(inbound)).toBe('started');
    await waitFor(() => !s.getSnapshot().running, 'the inbound run to end');

    expect(s.getSnapshot().rows.some((row) => row.kind === 'inbound')).toBe(true);
    expect(seen).toHaveLength(1);
    const task = seen[0]!;
    expect(task).toContain('Message from another Plato session');
    expect(task).toContain('This is not from the user');
    expect(task).toContain('report your cwd');
    // The wrapper is not the session's name.
    expect(s.describe().name).toBe('Plato CLI');
  });

  it('queues while the user is mid-edit, then delivers after their run', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const seen: string[] = [];
    const s = session(
      root,
      env,
      scripted([{ text: 'first done' }, { text: 'second done' }], (request) =>
        seen.push(lastUserText(request)),
      ),
    );

    let empty = false;
    s.setEditorProbe(() => empty);
    expect(await s.receive(inbound)).toBe('queued');
    expect(
      s.getSnapshot().rows.some((row) => row.kind === 'notice' && row.text.includes('queued')),
    ).toBe(true);
    expect(seen).toHaveLength(0);

    empty = true;
    await s.submit('my own task');
    await waitFor(() => seen.length >= 2, 'the queued message to run');
    await waitFor(() => !s.getSnapshot().running, 'the queued run to end');

    expect(seen[1]).toContain('Message from another Plato session');
    expect(seen[1]).toContain('report your cwd');
  });

  it('gives a message-origin run one reply back to its sender', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const tools: string[][] = [];
    const s = session(
      root,
      env,
      scripted([{ text: 'answered' }], (request) =>
        tools.push(request.tools.map((tool) => tool.name)),
      ),
    );
    s.setLive(fakeLive());

    expect(await s.receive(inbound)).toBe('started');
    await waitFor(() => !s.getSnapshot().running, 'the inbound run to end');

    // The sender is passed to the loop, so the run may answer it and only it.
    expect(tools[0]).toContain('send_to_session');
  });

  it('runs a reply as the end of the exchange, with no send tool at all', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const seen: string[] = [];
    const tools: string[][] = [];
    const s = session(
      root,
      env,
      scripted([{ text: 'noted' }], (request) => {
        seen.push(lastUserText(request));
        tools.push(request.tools.map((tool) => tool.name));
      }),
    );
    s.setLive(fakeLive());

    expect(await s.receive({ ...inbound, reply: true })).toBe('started');
    await waitFor(() => !s.getSnapshot().running, 'the reply run to end');

    expect(seen[0]).toContain('Reply from another Plato session');
    expect(seen[0]).toContain('do not reply again');
    expect(tools[0]).not.toContain('send_to_session');
    expect(tools[0]).toContain('list_sessions');
  });

  /**
   * D49fy-style parity (2026-12-01): a send the model makes leaves a row the
   * person can read. Without it, the only trace is tool output that scrolls
   * away — the receiving side shows the message, the sending side shows
   * nothing.
   */
  const sendStep = (text: string): Step => ({
    tool: { name: 'send_to_session', input: { to: 'Builder', text } },
  });

  it('records a delivered send in the conversation, and keeps it in the saved one', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const s = session(
      root,
      env,
      scripted([sendStep('report your cwd'), { text: 'Sent.' }]),
    );
    s.setLive(fakeLive());
    await s.submit('tell Builder where we are');
    await waitUntil(() => !s.getSnapshot().running, 'the run to end');

    const row = s.getSnapshot().rows.find((entry) => entry.kind === 'outbound');
    expect(row?.text).toBe('To Builder · delivered\nreport your cwd');

    // The row is part of the saved conversation, and a resumed session reads
    // it back: the reader is strict, so the stored shape must be accepted.
    // The id does not print, but it IS stored, so two same-named sessions can
    // still be told apart by a reading.
    const saved = latestSession(root, env);
    expect(
      saved?.log?.some(
        (entry) =>
          entry.k === 'msg' &&
          entry.cls === 'out' &&
          entry.to === 'peer1234' &&
          entry.text === 'To Builder · delivered\nreport your cwd',
      ),
    ).toBe(true);
    const resumed = new Session({
      root,
      config: config('edit'),
      env,
      stored: saved as StoredSession,
      provider: scripted([]),
      fetchImpl: offline,
    });
    expect(resumed.getSnapshot().rows.some((entry) => entry.kind === 'outbound')).toBe(true);
  });

  it('says when the send was queued because the other session is busy', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const s = session(
      root,
      env,
      scripted([sendStep('report your cwd'), { text: 'Sent.' }]),
    );
    s.setLive(fakeLive(async () => ({ ok: true, to: peer, status: 'queued' })));
    await s.submit('tell Builder where we are');
    await waitUntil(() => !s.getSnapshot().running, 'the run to end');

    expect(s.getSnapshot().rows.find((entry) => entry.kind === 'outbound')?.text).toBe(
      'To Builder · queued — it is busy\nreport your cwd',
    );
  });

  it('records a failed send with the plain reason, and no message line', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const notSent: SendOutcome = { ok: false, reason: 'unknown' };
    const s = session(
      root,
      env,
      scripted([sendStep('report your cwd'), { text: 'Could not send.' }]),
    );
    s.setLive(fakeLive(async () => notSent));
    await s.submit('tell Builder where we are');
    await waitUntil(() => !s.getSnapshot().running, 'the run to end');

    expect(s.getSnapshot().rows.find((entry) => entry.kind === 'outbound')?.text).toBe(
      'Not delivered — no live session matches "Builder".',
    );
  });

  it('labels a reply as a reply', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const s = session(
      root,
      env,
      scripted([sendStep('the answer'), { text: 'Done.' }]),
    );
    s.setLive(fakeLive());

    expect(await s.receive(inbound)).toBe('started');
    await waitUntil(() => !s.getSnapshot().running, 'the reply run to end');

    expect(s.getSnapshot().rows.find((entry) => entry.kind === 'outbound')?.text).toBe(
      'Reply to Builder · delivered\nthe answer',
    );
  });

  it('names the peer’s folder only when it is not this one', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const elsewhere = { ...peer, cwd: '/elsewhere/project' };
    const s = session(
      root,
      env,
      scripted([sendStep('report your cwd'), { text: 'Sent.' }]),
    );
    s.setLive(fakeLive(async () => ({ ok: true, to: elsewhere, status: 'accepted' })));
    await s.submit('tell Builder where we are');
    await waitUntil(() => !s.getSnapshot().running, 'the run to end');

    expect(s.getSnapshot().rows.find((entry) => entry.kind === 'outbound')?.text).toBe(
      'To Builder (/elsewhere/project) · delivered\nreport your cwd',
    );
  });

  it('queues while a run is in progress instead of overlapping it', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        calls += 1;
        if (calls === 1) {
          await gate;
        }
        return {
          content: [{ type: 'text', text: `turn ${calls}` }],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'stop',
        };
      },
    };
    const s = session(root, env, provider);

    const run = s.submit('a long task');
    await waitFor(() => s.getSnapshot().running, 'the first run to start');
    expect(await s.receive(inbound)).toBe('queued');
    release?.();
    await run;
    await waitFor(() => calls >= 2, 'the queued run');
    await waitFor(() => !s.getSnapshot().running, 'the queued run to end');
  });

  it('describes the title, task, mode and busy state for the registry', async () => {
    const root = tempDir('plato-cli-live-root-');
    const env = environment();
    const s = session(root, env, scripted([{ text: 'done' }]));

    expect(s.describe()).toMatchObject({ name: 'Plato CLI', busy: false });
    expect(s.describe().summary).toContain('No task yet');
    await s.submit('fix the auth test');
    expect(s.describe().name).toBe('fix the auth test');
    expect(s.describe().summary).toContain('fix the auth test');
    expect(s.describe().summary).toContain('edit');
    expect(s.describe().busy).toBe(false);
  });
});

/**
 * 2026-12-01: the terminal can name its conversation, the way the editors'
 * title chip does. A manual name belongs to the person, so the derived-from-
 * first-message rule must not replace it on any later load or save.
 */
describe('naming the session', () => {
  /** A transport that only counts refreshes: that is the peer-visible part. */
  function liveWithRefresh(): { live: LiveSession; refreshes: () => number } {
    let count = 0;
    const live: LiveSession = {
      id: 'me1234',
      name: 'Plato CLI',
      list: async () => [],
      send: async () => ({ ok: false, reason: 'unknown' }),
      refresh: () => {
        count += 1;
      },
      close: async () => {},
    };
    return { live, refreshes: () => count };
  }

  it('sets a manual title, republishes it, and keeps it in the saved file', async () => {
    const root = tempDir('plato-cli-title-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Done.' }]));
    const { live, refreshes } = liveWithRefresh();
    active.setLive(live);

    expect(await active.handleCommand('/title  Fix the   checkout bug ')).toBe('handled');

    expect(active.getSnapshot().rows.at(-1)?.text).toBe('Title: Fix the checkout bug.');
    // What peers read is the session's described name.
    expect(active.describe().name).toBe('Fix the checkout bug');
    expect(refreshes()).toBe(1);
    const saved = latestSession(root, env);
    expect(saved?.title).toBe('Fix the checkout bug');
    expect(saved?.titleManual).toBe(true);
  });

  it('survives the recomputation on load and on every later save', async () => {
    const root = tempDir('plato-cli-title-root-');
    const env = environment();
    const first = session(root, env, scripted([{ text: 'Done.' }]));
    await first.handleCommand('/title The auth fix');

    // Left alone, the name would become the first message's words.
    const resumed = new Session({
      root,
      config: config('edit'),
      env,
      stored: latestSession(root, env) as StoredSession,
      provider: scripted([{ text: 'Done.' }]),
      fetchImpl: offline,
    });
    expect(resumed.describe().name).toBe('The auth fix');

    await resumed.submit('a message with other words');
    expect(resumed.describe().name).toBe('The auth fix');
    expect(latestSession(root, env)?.title).toBe('The auth fix');
  });

  it('prints the current name when no new one is given', async () => {
    const root = tempDir('plato-cli-title-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Done.' }]));
    await active.handleCommand('/title Two words');

    expect(await active.handleCommand('/title')).toBe('handled');
    expect(active.getSnapshot().rows.at(-1)?.text).toBe('Title: Two words.');
  });

  it('prints a placeholder when the conversation has no name yet', async () => {
    const root = tempDir('plato-cli-title-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Done.' }]));

    await active.handleCommand('/title');
    expect(active.getSnapshot().rows.at(-1)?.text).toBe('Title: (untitled).');
  });

  it('caps a long title at the published length', async () => {
    const root = tempDir('plato-cli-title-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Done.' }]));

    await active.handleCommand(`/title ${'x'.repeat(80)}`);
    expect(active.describe().name).toBe(`${'x'.repeat(57)}…`);
  });

  it('lists /title in /help', async () => {
    const root = tempDir('plato-cli-title-root-');
    const env = environment();
    const active = session(root, env, scripted([{ text: 'Done.' }]));

    await active.handleCommand('/help');
    expect(active.getSnapshot().rows.at(-1)?.text).toContain('/title');
  });
});

/**
 * D44d amended, D49dn, D49dk, D49dl: the parity round. The terminal session
 * keeps the same conversation rows the desktop chat does, so a fold, the
 * re-injection block, an outside read and the idle clock behave the same way.
 */
describe('conversation parity in the terminal', () => {
  async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  it('folds on /compact and sends the summary with the next request', async () => {
    const root = tempDir('plato-cli-parity-root-');
    const env = environment();
    const requests: TurnRequest[] = [];
    const firstUser = `first ${'u'.repeat(6000)}`;
    const secondUser = `second ${'v'.repeat(6000)}`;
    const secondAnswer = `second answer ${'b'.repeat(6000)}`;
    const active = new Session({
      root,
      // A high threshold keeps the AUTOMATIC fold out of the way; `/compact`
      // may fold below it, because the user asked.
      config: { ...config('auto'), compactionThreshold: 0.95 },
      env,
      provider: scripted(
        [
          { text: `first answer ${'a'.repeat(6000)}` },
          { text: secondAnswer },
          { text: 'The summary of the earlier work.' },
          { text: 'continued' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
      // Retained memory includes the fixed prompt overhead now, so the window
      // stays large enough that the automatic fold does not fire first while
      // the manual fold still has older messages to cover.
      maxContext: 16_000,
    });

    await active.submit(firstUser);
    await active.submit(secondUser);
    expect(active.log.some((row) => row.k === 'compact')).toBe(false);

    await active.handleCommand('/compact');

    const summary = active.log.find((row) => row.k === 'compact');
    expect(summary?.text).toBe('The summary of the earlier work.');
    // Nothing was removed from the transcript.
    expect(active.log.filter((row) => row.k === 'msg')).toHaveLength(4);
    expect(
      active.getSnapshot().rows.some(
        (row) =>
          row.text ===
          'Summary added for 2 earlier messages, as you asked. ' +
            'Nothing was removed from the transcript.',
      ),
    ).toBe(true);

    await active.submit('continue');
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('[Summary of the earlier conversation]');
    expect(sent).toContain('The summary of the earlier work.');
    // The folded exchange is not in the request; the kept one is.
    expect(sent).not.toContain(firstUser);
    expect(sent).toContain(secondUser);
    expect(sent).toContain(secondAnswer);
  });

  it('re-injects recent work only after a summary exists', async () => {
    const root = tempDir('plato-cli-reinject-root-');
    const env = environment();
    writeFileSync(join(root, 'note.txt'), 'current-note');
    const rows = [
      { k: 'msg' as const, cls: 'you' as const, text: 'read the note' },
      {
        k: 'tool' as const,
        tool: 'read_file',
        phase: 'done',
        ok: true,
        digest: 'note.txt',
      },
      { k: 'msg' as const, cls: 'bot' as const, text: 'read it' },
    ];
    const withoutRequests: TurnRequest[] = [];
    const without = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'done' }], (request) =>
        withoutRequests.push(request),
      ),
      fetchImpl: offline,
      maxContext: 200_000,
      stored: {
        id: 'stored-1',
        title: '',
        createdAt: '',
        updatedAt: '',
        model: 'stub:test-model',
        mode: 'auto',
        team: 'solo',
        history: [],
        log: rows,
      },
    });
    await without.submit('next');
    expect(JSON.stringify(withoutRequests.at(-1))).not.toContain('[recent work');

    const captured: TurnRequest[] = [];
    const withSummary = new Session({
      root,
      config: config('auto'),
      env,
      provider: scripted([{ text: 'done' }], (request) => captured.push(request)),
      fetchImpl: offline,
      maxContext: 200_000,
      stored: {
        id: 'stored-2',
        title: '',
        createdAt: '',
        updatedAt: '',
        model: 'stub:test-model',
        mode: 'auto',
        team: 'solo',
        history: [],
        log: [{ k: 'compact', text: 'Earlier work.' }, ...rows],
      },
    });
    await withSummary.submit('next');
    const sent = JSON.stringify(captured.at(-1));
    expect(sent).toContain('[recent work');
    expect(sent).toContain('current-note');
  });

  it('asks before an outside read and treats deny as a result the run survives', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-file-');
    const abs = join(outside, 'note.txt');
    writeFileSync(abs, 'outside-secret-text');
    const requests: TurnRequest[] = [];
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: abs } } },
          { text: 'I could not read it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    const done = active.submit('read the outside file');
    const card = await waitForCard(active, 'outside');
    // The wording is core's, label and hint, in core's order — the host only
    // adds its own number.
    const expected = outsidePathCard('read', 'read_file', [
      { path: abs, abs },
    ]).answers.map(
      (answer, index) => `${index + 1}. ${answer.label} — ${answer.hint}`,
    );
    expect(card.options).toEqual(expected);
    expect(card.options).toHaveLength(3);
    expect(card.options[0]).toBe('1. Allow once — Just this one request.');
    expect(card.options[2]).toBe('3. Deny — Nothing is read.');
    expect(card.selected).toBe(2);
    // Esc answers with the default, which is deny.
    active.cardCancel();
    await done;

    const sent = JSON.stringify(requests);
    expect(sent).toContain('the user declined to read');
    expect(sent).not.toContain('outside-secret-text');
    expect(
      active.getSnapshot().rows.some((row) => row.text.includes('I could not read it.')),
    ).toBe(true);
  });

  it('allows one outside read and asks again for the next one', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-file-');
    const one = join(outside, 'one.txt');
    const two = join(outside, 'two.txt');
    writeFileSync(one, 'first-outside-body');
    writeFileSync(two, 'second-outside-body');
    const requests: TurnRequest[] = [];
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: one } } },
          { tool: { name: 'read_file', input: { path: two } } },
          { text: 'One read.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    const done = active.submit('read one, then the other');
    await waitForCard(active, 'outside');
    // The first answer: allow this call only.
    active.cardMove(-2);
    active.cardConfirm();
    // The second call is a new question, because "once" is not remembered.
    await waitForCard(active, 'outside');
    active.cardConfirm();
    await done;

    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('first-outside-body');
    expect(sent).not.toContain('second-outside-body');
  });

  it('allows every outside path for the session, read and write, without asking again', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-file-');
    const one = join(outside, 'one.txt');
    const two = join(outside, 'two.txt');
    writeFileSync(one, 'first-outside-body');
    const requests: TurnRequest[] = [];
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: one } } },
          {
            tool: {
              name: 'write_file',
              input: { path: two, content: 'written-outside-body' },
            },
          },
          { text: 'Read and written.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    const done = active.submit('read one, then write the other');
    await waitForCard(active, 'outside');
    // The session answer is the second; it covers the later WRITE too.
    active.cardMove(-1);
    active.cardConfirm();
    await done;

    expect(readFileSync(two, 'utf8')).toBe('written-outside-body');
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('first-outside-body');
    // The session grant is stated on the card, not repeated on later calls.
    expect(
      active.getSnapshot().rows.some(
        (row) =>
          row.text.includes('Plato did not ask') ||
          row.text.includes('you allowed outside paths'),
      ),
    ).toBe(false);
  });

  it('reads outside the project with no card when readOutsideProject is on (D49iy)', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-file-');
    const abs = join(outside, 'note.txt');
    writeFileSync(abs, 'outside-allowed-text');
    const requests: TurnRequest[] = [];
    const active = new Session({
      root,
      config: { ...config('auto'), readOutsideProject: true },
      env: environment(),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: abs } } },
          { text: 'Read it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    await active.submit('read the outside file');

    expect(active.getSnapshot().card).toBeNull();
    expect(JSON.stringify(requests.at(-1))).toContain('outside-allowed-text');
  });

  it('names every path in a call that leaves the project', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-file-');
    const one = join(outside, 'one.txt');
    const two = join(outside, 'two.txt');
    writeFileSync(one, 'a');
    writeFileSync(two, 'b');
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider: scripted([
        {
          tool: {
            name: 'apply_patch',
            input: {
              patches: [
                { path: one, diffs: [{ search: 'a', replace: 'x' }] },
                { path: two, diffs: [{ search: 'b', replace: 'y' }] },
              ],
            },
          },
        },
        { text: 'Declined.' },
      ]),
      fetchImpl: offline,
    });

    const done = active.submit('patch both outside files');
    const card = await waitForCard(active, 'outside');
    if (card.kind !== 'outside') throw new Error('expected an outside card');
    expect(card.lines).toContain(
      'Plato wants to write 2 files outside the project:',
    );
    expect(card.lines).toContain(one);
    expect(card.lines).toContain(two);
    active.cardCancel();
    await done;

    expect(readFileSync(one, 'utf8')).toBe('a');
    expect(readFileSync(two, 'utf8')).toBe('b');
  });

  it('denies an outside write, writes nothing, and continues the run', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-file-');
    const target = join(outside, 'never.txt');
    const requests: TurnRequest[] = [];
    const active = new Session({
      root,
      config: config('auto'),
      env: environment(),
      provider: scripted(
        [
          {
            tool: {
              name: 'write_file',
              input: { path: target, content: 'must-not-land' },
            },
          },
          { text: 'I did not write it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    const done = active.submit('write the outside file');
    const card = await waitForCard(active, 'outside');
    expect(card.options[2]).toBe('3. Deny — Nothing is changed.');
    expect(card.selected).toBe(2);
    active.cardConfirm();
    await done;

    expect(existsSync(target)).toBe(false);
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('the user declined to write');
    expect(sent).toContain('Nothing was written.');
    expect(
      active.getSnapshot().rows.some((row) => row.text.includes('I did not write it.')),
    ).toBe(true);
  });

  it('runs the idle clock only when the setting is on, and cancels it on new input', async () => {
    const root = tempDir('plato-cli-idle-root-');
    const env = environment();
    const rows = [0, 1, 2, 3].map((index) => ({
      k: 'msg' as const,
      cls: index % 2 === 0 ? ('you' as const) : ('bot' as const),
      text: `message ${index} ${'x'.repeat(2000)}`,
    }));
    const stored: StoredSession = {
      id: 'idle-1',
      title: '',
      createdAt: '',
      updatedAt: '',
      model: 'stub:test-model',
      mode: 'auto',
      team: 'solo',
      history: [],
      log: rows,
    };

    let offScheduled = false;
    new Session({
      root,
      config: { ...config('auto'), compactionThreshold: 0.95 },
      env,
      provider: scripted([{ text: 'unused' }]),
      fetchImpl: offline,
      maxContext: 4000,
      stored,
      idle: {
        minTokens: 0,
        setTimer: () => {
          offScheduled = true;
          return 'off';
        },
      },
    });
    expect(offScheduled).toBe(false);

    const clock: { fn: (() => void) | null } = { fn: null };
    let cleared = 0;
    const active = new Session({
      root,
      config: { ...config('auto'), compactionThreshold: 0.95, compactionIdle: true },
      env,
      provider: scripted([{ text: 'run answer' }, { text: 'The idle summary.' }]),
      fetchImpl: offline,
      maxContext: 4000,
      stored,
      idle: {
        minTokens: 0,
        setTimer: (fn) => {
          clock.fn = fn;
          return 'on';
        },
        clearTimer: () => {
          cleared += 1;
          clock.fn = null;
        },
      },
    });
    expect(clock.fn).not.toBeNull();
    // A new message cancels the pending clock; the run end starts a new one.
    const before = clock.fn;
    await active.submit('hello');
    expect(cleared).toBeGreaterThan(0);
    expect(clock.fn).not.toBe(before);

    // The new clock fires: the idle fold runs and writes its summary.
    const fire = clock.fn;
    fire?.();
    await waitUntil(
      () => active.log.some((row) => row.k === 'compact'),
      'the idle fold',
    );
    expect(active.log.find((row) => row.k === 'compact')?.text).toBe(
      'The idle summary.',
    );
  });
});

describe('the run figures the status line keeps', () => {
  it('keeps the finished run\'s output tokens and wall time, and clears the live ones', async () => {
    const env = environment();
    const root = tempDir('plato-cli-session-figures-');
    const active = session(root, env, scripted([{ text: 'Hello.' }]), 'auto');
    await active.submit('hi');
    await waitUntil(() => !active.getSnapshot().running, 'the run to end');
    const status = active.getSnapshot().status;
    // One turn of the scripted provider reports 5 output tokens.
    expect(status.outputTokens).toBe(5);
    expect(status.lastRunOutputTokens).toBe(5);
    expect(status.lastRunMs).toBeGreaterThanOrEqual(0);
    expect(status.runOutputTokens).toBe(0);
    expect(status.runInputTokens).toBe(0);
    expect(active.title).toBe('hi');
  });
});
