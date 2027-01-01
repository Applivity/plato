import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatProvider, Mode, TurnRequest, TurnResponse } from '@applivity/plato-core';
import {
  CORE_FIXED_PROMPT,
  DEFAULT_PLATO_BODY,
  environmentParagraph,
  normaliseImage,
  shellDescription,
  teamParagraph,
} from '@applivity/plato-core';
import type { PlatoConfig } from '../src/config.js';
import {
  createStreamSink,
  executeTask,
  runsDir,
  runTask,
  shortTarget,
  summary,
  toolLine,
  type OutputFormat,
  type RunSink,
} from '../src/host.js';
import type { Prompter } from '../src/prompt.js';
import { requestHistory } from '../src/compaction.js';
import { createSession, loadSession } from '../src/sessions.js';
import type { ObserverSpec } from '../src/team.js';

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

interface ScriptStep {
  tool?: { name: string; input: Record<string, unknown> };
  text?: string;
}

function scripted(steps: ScriptStep[], onTurn?: (request: TurnRequest) => void): ChatProvider {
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
            // D49jf: a narration block beside the call, when the step names one.
            ...(next.text === undefined ? [] : [{ type: 'text' as const, text: next.text }]),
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

/** The text the model was sent, with JSON's escaped quotes put back. */
function sentText(request: TurnRequest | undefined): string {
  return request === undefined ? '' : JSON.stringify(request.messages).replaceAll('\\"', '"');
}

function config(): PlatoConfig {
  return {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode: 'edit',
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
  };
}

function environment(): Record<string, string> {
  const dir = tempDir('plato-cli-host-state-');
  return {
    PLATO_CONFIG_DIR: join(dir, 'config'),
    PLATO_DATA_DIR: join(dir, 'data'),
    PLATO_HOME: join(dir, 'home'),
    PLATO_DISABLE_KEYRING: '1',
  };
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: {
      out: (text: string) => out.push(text),
      err: (text: string) => err.push(text),
      input: Readable.from(['']),
    },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

/** Discovery is best-effort; the stub endpoint does not exist. */
const offline = (async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

async function run(
  options: {
    root: string;
    env: Record<string, string>;
    mode: 'plan' | 'edit' | 'auto';
    format?: OutputFormat;
    provider: ChatProvider;
    model?: string;
    task?: string;
    platform?: NodeJS.Platform;
    team?: PlatoConfig['team'];
    observerProvider?: (spec: ObserverSpec) => ChatProvider | null;
  },
) {
  const io = capture();
  const code = await runTask({
    root: options.root,
    task: options.task ?? 'do the work',
    mode: options.mode,
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    outputFormat: options.format ?? 'text',
    config: { ...config(), ...(options.team === undefined ? {} : { team: options.team }) },
    env: options.env,
    io: io.io,
    provider: options.provider,
    fetchImpl: offline,
    ...(options.model === undefined ? {} : { model: options.model }),
    ...(options.observerProvider === undefined
      ? {}
      : { observerProvider: options.observerProvider }),
  });
  return { code, out: io.out(), err: io.err() };
}

/** A sink for the direct `executeTask` tests; each answer is the safe one. */
function testSink(overrides: Partial<RunSink> = {}): RunSink {
  return {
    textDelta: () => {},
    textCommitted: () => {},
    tool: () => {},
    approve: async () => true,
    askUser: async (request) => request.questions.map(() => ''),
    stuck: async () => ({ action: 'stop' }),
    reveal: async () => false,
    notice: () => {},
    ...overrides,
  };
}

async function modeRun(options: {
  root: string;
  env: Record<string, string>;
  start: Mode;
  getMode: () => Mode;
  provider: ChatProvider;
  sink: RunSink;
}) {
  return executeTask(
    {
      root: options.root,
      task: 'do the work',
      mode: options.start,
      getMode: options.getMode,
      config: config(),
      env: options.env,
      provider: options.provider,
      fetchImpl: offline,
    },
    options.sink,
  );
}

function transcript(root: string, env: Record<string, string>): Record<string, unknown>[] {
  const dir = runsDir(root, env);
  const files = readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
  expect(files).toHaveLength(1);
  const raw = readFileSync(join(dir, files[0] ?? ''), 'utf8');
  return raw
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('one-shot host', () => {
  it('runs a read, a write, and a shell command in auto mode', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const result = await run({
      root,
      env,
      mode: 'auto',
      provider: scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello-from-file' } } },
        { tool: { name: 'read_file', input: { path: 'note.txt' } } },
        { tool: { name: 'shell', input: { command: 'echo shell-ok' } } },
        { text: 'Done.' },
      ]),
    });

    expect(result.code).toBe(0);
    expect(existsSync(join(root, 'note.txt'))).toBe(true);
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('hello-from-file');
    expect(result.out).toContain('Done.');
    expect(result.err).toContain('✓ writing a file');
    expect(result.err).toContain('✓ reading a file');
    expect(result.err).toContain('✓ running a command');
    expect(result.err).toContain('4 turns');
  });

  it('closes the run with turns and tokens only, never a price', () => {
    const result = {
      turns: 2,
      inputTokens: 1234,
      outputTokens: 567,
      costUsd: 0.0123,
    } as unknown as Parameters<typeof summary>[0];
    const line = summary(result);
    expect(line).toBe('2 turns · 1.2k in · 567 out');
    expect(line).not.toContain('$');
    expect(line.endsWith(' out')).toBe(true);
    // D49kv: a million-scale count reads in M.
    expect(
      summary({
        turns: 2,
        inputTokens: 1_234_567,
        outputTokens: 18_948,
      } as unknown as Parameters<typeof summary>[0]),
    ).toBe('2 turns · 1.2M in · 18.9k out');
  });

  it('writes a transcript in the extension schema, without file content', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    await run({
      root,
      env,
      mode: 'auto',
      provider: scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'hello-from-file' } } },
        { text: 'Done.' },
      ]),
    });

    const files = readdirSync(runsDir(root, env)).filter((name) => name.endsWith('.jsonl'));
    expect(files).toHaveLength(1);
    const raw = readFileSync(join(runsDir(root, env), files[0] ?? ''), 'utf8');
    const lines = raw
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(lines[0]).toMatchObject({
      kind: 'header',
      schemaVersion: 1,
      task: 'do the work',
      root,
      mode: 'auto',
    });
    expect(lines.some((line) => line['type'] === 'run-started')).toBe(true);
    expect(
      lines.some((line) => line['type'] === 'tool-event' && line['tool'] === 'write_file'),
    ).toBe(true);
    expect(raw).not.toContain('hello-from-file');
  });

  it('keeps the protected-files notice in the run record and out of the terminal (D49kf)', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    writeFileSync(join(root, '.env'), 'TOKEN=1\n');
    const result = await run({ root, env, mode: 'auto', provider: scripted([{ text: 'Done.' }]) });

    expect(result.code).toBe(0);
    expect(result.err).not.toContain('protected file');
    expect(result.out).not.toContain('protected file');
    const notice = transcript(root, env).find((line) => line['type'] === 'notice');
    expect(notice).toMatchObject({
      type: 'notice',
      text: 'Read 1 protected file: .env.',
      quiet: true,
    });
  });

  it('sends a read image to the model, and never to the screen or the record', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    // A real 1x1 transparent PNG: the sniffing is on the bytes, so a fake
    // signature would test the wrong thing.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    writeFileSync(join(root, 'dot.png'), png);
    const requests: TurnRequest[] = [];
    const result = await run({
      root,
      env,
      mode: 'auto',
      provider: scripted(
        [
          { tool: { name: 'read_image', input: { path: 'dot.png' } } },
          { text: 'It is a dot.' },
        ],
        (request) => requests.push(request),
      ),
    });

    expect(result.code).toBe(0);
    // The image rides the user turn that carries the tool result, as a content
    // part of its own. Without the core dispatch this assertion fails: the tool
    // is unknown, the result is an error, and no image part exists. The bytes
    // sent are the normalised ones (2026-12-01), never the source file's.
    const normal = await normaliseImage(png);
    expect(normal.ok).toBe(true);
    if (!normal.ok) return;
    const base64 = normal.image.bytes.toString('base64');
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('"type":"image"');
    expect(sent).toContain(base64);
    // A clean image within 2,000 px keeps its compressed bytes: the round's
    // no-transform rule, checked here on the tool-read path (2026-12-01).
    expect(base64).toBe(png.toString('base64'));

    // The terminal names the file when the call starts, confirms it without
    // repeating the target, and never echoes the bytes.
    expect(result.err).toContain('→ looking at an image: dot.png');
    expect(result.err).toContain('✓ looking at an image');
    expect(result.out).not.toContain(base64);
    expect(result.err).not.toContain(base64);

    // The run record has the call and not the image.
    const dir = runsDir(root, env);
    const files = readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
    expect(files).toHaveLength(1);
    const raw = readFileSync(join(dir, files[0] ?? ''), 'utf8');
    expect(raw).toContain('read_image');
    expect(raw).not.toContain(base64);
  });

  it('refuses a write in plan mode', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const result = await run({
      root,
      env,
      mode: 'plan',
      provider: scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'nope' } } },
        { text: 'I could not write.' },
      ]),
    });

    expect(existsSync(join(root, 'note.txt'))).toBe(false);
    expect(result.code).toBe(0);
    expect(result.err).toContain('✗ writing a file: note.txt (denied)');
    expect(result.out).toContain('I could not write.');
  });

  it('fails closed on an approval when there is no terminal', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const result = await run({
      root,
      env,
      mode: 'edit',
      provider: scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'nope' } } },
        { text: 'The write was refused.' },
      ]),
    });

    expect(existsSync(join(root, 'note.txt'))).toBe(false);
    expect(result.code).toBe(0);
    expect(result.err).toContain('No terminal to ask for approval');
    expect(result.err).toContain('--mode auto');
    expect(result.out).toContain('The write was refused.');
  });

  it('prints one JSON object for --output-format json', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const result = await run({
      root,
      env,
      mode: 'auto',
      format: 'json',
      provider: scripted([{ text: 'Done.' }]),
    });

    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out) as Record<string, unknown>;
    expect(parsed['type']).toBe('result');
    expect(parsed['finalText']).toBe('Done.');
    expect(parsed['model']).toBe('stub:test-model');
    expect(parsed['reason']).toBe('complete');
  });

  it('prints one JSON object per line for --output-format stream-json', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const result = await run({
      root,
      env,
      mode: 'auto',
      format: 'stream-json',
      provider: scripted([{ text: 'Done.' }]),
    });

    const events = result.out
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events[0]?.['type']).toBe('start');
    expect(events.some((event) => event['type'] === 'text')).toBe(true);
    expect(events.at(-1)?.['type']).toBe('result');
    expect(events.at(-1)?.['finalText']).toBe('Done.');
  });

  it('stops before the run when a remote connection has no key', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const io = capture();
    const code = await runTask({
      root,
      task: 'do the work',
      mode: 'auto',
      outputFormat: 'text',
      config: {
        connections: [{ id: 'anthropic', kind: 'anthropic' }],
        model: 'anthropic:claude-sonnet-4-5',
        team: 'solo',
        mode: 'edit',
        reasoning: 'off',
        compactionThreshold: 0.8,
        respectGitignore: false,
      },
      env,
      io: io.io,
      provider: scripted([{ text: 'never runs' }]),
      fetchImpl: offline,
    });

    expect(code).toBe(1);
    expect(io.err()).toContain("no key for anthropic. Run 'plato auth login anthropic'");
    expect(io.out()).toBe('');
  });

  it('refuses a write when the prompt closes instead of crashing', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const io = capture();
    const closed: Prompter = {
      ask: async () => {
        throw new Error('readline was closed');
      },
      secret: async () => {
        throw new Error('readline was closed');
      },
    };

    const code = await runTask({
      root,
      task: 'write the file',
      mode: 'edit',
      outputFormat: 'text',
      config: config(),
      env,
      io: { ...io.io, prompter: closed },
      provider: scripted([
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'x' } } },
        { text: 'The write was refused.' },
      ]),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(existsSync(join(root, 'note.txt'))).toBe(false);
    expect(io.err()).toContain('treats that as No');
  });

  it('passes the .gitignore setting to the tools', async () => {
    const root = tempDir('plato-cli-host-root-');
    mkdirSync(join(root, 'vendor'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'vendor/\n');
    writeFileSync(join(root, 'vendor', 'lib.ts'), 'const needle = 1;\n');
    const env = environment();

    const search = async (respectGitignore: boolean) => {
      const io = capture();
      const code = await runTask({
        root,
        task: 'search',
        mode: 'auto',
        outputFormat: 'text',
        config: { ...config(), respectGitignore },
        env,
        io: io.io,
        provider: scripted([
          { tool: { name: 'grep', input: { pattern: 'needle' } } },
          { text: 'Done.' },
        ]),
        fetchImpl: offline,
      });
      return { code, err: io.err() };
    };

    const included = await search(false);
    expect(included.code).toBe(0);
    expect(included.err).toContain('paths that .gitignore excludes');

    const excluded = await search(true);
    expect(excluded.code).toBe(0);
    expect(excluded.err).not.toContain('paths that .gitignore excludes');
  });

  it('rejects a model that names no configured connection', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    const result = await run({
      root,
      env,
      mode: 'auto',
      model: 'missing:gpt-4o',
      provider: scripted([{ text: 'never runs' }]),
    });
    expect(result.code).toBe(2);
    expect(result.err).toContain("the model 'missing:gpt-4o' is not available");
  });
});

describe('the mode request (D49cb)', () => {
  it('offers request_mode only to a sink that can answer it', async () => {
    const offered = async (sink: (root: string) => RunSink): Promise<string[]> => {
      const root = tempDir('plato-cli-host-root-');
      let tools: string[] = [];
      const provider = scripted([{ text: 'Done.' }], (request) => {
        tools = request.tools.map((tool) => tool.name);
      });
      await modeRun({
        root,
        env: environment(),
        start: 'plan',
        getMode: () => 'plan',
        provider,
        sink: sink(root),
      });
      return tools;
    };

    expect(await offered(() => testSink({ requestMode: async () => ({ ok: false, note: 'no' }) })))
      .toContain('request_mode');
    expect(await offered(() => testSink())).not.toContain('request_mode');
    // `plato -p` draws no card, so it must not advertise a request it cannot
    // answer — through the very sink the one-shot host builds.
    expect(await offered(() => createStreamSink(capture().io, 'text'))).not.toContain(
      'request_mode',
    );
  });

  it('asks the sink and records the answer, and the note reaches the model', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    let mode: Mode = 'plan';
    const asked: { mode: Mode; reason: string; current: Mode }[] = [];
    let seen = '';
    const provider = scripted(
      [
        {
          tool: {
            name: 'request_mode',
            input: { mode: 'edit', reason: 'Plan mode cannot write the patch this fix needs.' },
          },
        },
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'after-switch' } } },
        { text: 'Done.' },
      ],
      (request) => {
        seen = JSON.stringify(request.messages);
      },
    );

    const result = await modeRun({
      root,
      env,
      start: 'plan',
      getMode: () => mode,
      provider,
      sink: testSink({
        requestMode: async (request) => {
          asked.push(request);
          mode = request.mode;
          return {
            ok: true,
            note: 'The user approved. Plato is now in edit mode. Continue the task.',
          };
        },
      }),
    });

    expect(result.reason).toBe('complete');
    expect(asked).toEqual([
      {
        mode: 'edit',
        reason: 'Plan mode cannot write the patch this fix needs.',
        current: 'plan',
      },
    ]);
    expect(seen).toContain('The user approved. Plato is now in edit mode.');
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('after-switch');

    const lines = transcript(root, env);
    expect(
      lines.some(
        (line) =>
          line['type'] === 'mode-requested' &&
          line['from'] === 'plan' &&
          line['to'] === 'edit' &&
          line['approved'] === true,
      ),
    ).toBe(true);
    expect(
      lines.some(
        (line) =>
          line['type'] === 'mode-changed' &&
          line['from'] === 'plan' &&
          line['to'] === 'edit' &&
          line['via'] === 'request',
      ),
    ).toBe(true);
    // The reason is for the card; the record keeps the decision only.
    expect(JSON.stringify(lines)).not.toContain('Plan mode cannot write the patch');
  });

  it('reads the mode live: the same run retries the write and reaches the approval', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    let mode: Mode = 'plan';
    const approved: string[] = [];
    const provider = scripted([
      { tool: { name: 'write_file', input: { path: 'note.txt', content: 'retried' } } },
      {
        tool: {
          name: 'request_mode',
          input: { mode: 'edit', reason: 'The write needs edit mode.' },
        },
      },
      { tool: { name: 'write_file', input: { path: 'note.txt', content: 'retried' } } },
      { text: 'Done.' },
    ]);

    await modeRun({
      root,
      env,
      start: 'plan',
      getMode: () => mode,
      provider,
      sink: testSink({
        approve: async (request) => {
          approved.push(request.tool);
          return true;
        },
        requestMode: async (request) => {
          mode = request.mode;
          return { ok: true, note: 'The user approved. Plato is now in edit mode.' };
        },
      }),
    });

    // Plan refuses without asking; edit asks. One approval is the proof.
    expect(approved).toEqual(['write_file']);
    expect(readFileSync(join(root, 'note.txt'), 'utf8')).toBe('retried');
  });

  it('leaves the mode alone on a decline and tells the model so', async () => {
    const root = tempDir('plato-cli-host-root-');
    const env = environment();
    let mode: Mode = 'plan';
    let seen = '';
    const provider = scripted(
      [
        {
          tool: {
            name: 'request_mode',
            input: { mode: 'edit', reason: 'The write needs edit mode.' },
          },
        },
        { tool: { name: 'write_file', input: { path: 'note.txt', content: 'nope' } } },
        { text: 'Declined.' },
      ],
      (request) => {
        seen = JSON.stringify(request.messages);
      },
    );

    await modeRun({
      root,
      env,
      start: 'plan',
      getMode: () => mode,
      provider,
      sink: testSink({
        requestMode: async () => ({
          ok: false,
          note: 'The user declined. Plato is still in plan mode. Do not ask again for edit in this run; say in one sentence what you would do if it were permitted, and continue with what this mode allows.',
        }),
      }),
    });

    expect(mode).toBe('plan');
    expect(existsSync(join(root, 'note.txt'))).toBe(false);
    expect(seen).toContain('The user declined. Plato is still in plan mode.');

    const lines = transcript(root, env);
    expect(
      lines.some(
        (line) => line['type'] === 'mode-requested' && line['approved'] === false,
      ),
    ).toBe(true);
    expect(lines.some((line) => line['type'] === 'mode-changed')).toBe(false);
  });
});

describe('the live tool trace', () => {
  it('says which file, pattern, or command a call is about', () => {
    expect(
      toolLine({
        tool: 'read_file',
        phase: 'allowed',
        args: { path: 'app/src/main/java/DriversLicenseViewModel.java' },
      }),
    ).toBe('→ reading a file: app/src/main/java/DriversLicenseViewModel.java');
    expect(toolLine({ tool: 'grep', phase: 'allowed', args: { pattern: 'Log\\.e\\(' } })).toBe(
      '→ searching: Log\\.e\\(',
    );
    expect(
      toolLine({ tool: 'grep', phase: 'allowed', args: { pattern: 'needle', glob: '**/*.java' } }),
    ).toBe('→ searching: needle in **/*.java');
    expect(toolLine({ tool: 'shell', phase: 'allowed', args: { command: 'pnpm build' } })).toBe(
      '→ running a command: pnpm build',
    );
    expect(toolLine({ tool: 'read_image', phase: 'done', ok: true, args: { path: 'shot.png' } })).toBe(
      '✓ looking at an image',
    );
    expect(
      toolLine({ tool: 'read_image', phase: 'allowed', args: { path: 'shot.png' } }),
    ).toBe('→ looking at an image: shot.png');
  });

  it('confirms a call without repeating its target, and names the one that failed', () => {
    const args = { path: 'a.txt' };
    expect(toolLine({ tool: 'read_file', phase: 'done', ok: true, args })).toBe(
      '✓ reading a file',
    );
    expect(toolLine({ tool: 'read_file', phase: 'done', ok: false, args })).toBe(
      '✗ reading a file: a.txt',
    );
    expect(toolLine({ tool: 'grep', phase: 'refused', reason: 'protected file' })).toBe(
      '✗ searching (protected file)',
    );
  });

  it('names a tool it has no wording for by what it is doing, never by its identifier', () => {
    expect(toolLine({ tool: 'mcp__jira__create_issue', phase: 'allowed', args: { summary: 'x' } })).toBe(
      '→ using a tool',
    );
  });

  it('summarises a multi-file patch by its paths, not its contents', () => {
    expect(
      toolLine({
        tool: 'apply_patch',
        phase: 'allowed',
        args: {
          patches: [
            { path: 'a.java', diffs: [{ search: 'secret-marker', replace: 'x' }] },
            { path: 'b.java', diffs: [] },
          ],
        },
      }),
    ).toBe('→ editing files: a.java, b.java');
  });

  it('keeps a long target short, and keeps the end of a path', () => {
    const path = `app/src/main/java/com/localgsa/hcad/activities/${'deep/'.repeat(8)}LicenseScannerActivity.java`;
    const shown = shortTarget(path);
    expect(shown.length).toBeLessThanOrEqual(60);
    expect(shown.endsWith('LicenseScannerActivity.java')).toBe(true);
    expect(shortTarget('line one\nline two')).toBe('line one line two');
  });
});

describe('the worker is told about its team', () => {
  it('names the watcher that started, so the model cannot claim the team is blind', async () => {
    const root = tempDir('plato-cli-team-root-');
    let workerSystem = '';
    const worker = scripted([{ text: 'Done.' }], (request) => {
      workerSystem = request.system;
    });
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    await executeTask(
      {
        root,
        task: 'do the work',
        mode: 'edit',
        config: { ...config(), team: 'duo' },
        env: environment(),
        provider: worker,
        observerProvider: () => observer,
        fetchImpl: offline,
      },
      testSink(),
    );
    expect(workerSystem).toContain('1 philosopher (Aristotle) is watching this run');
    expect(workerSystem).toContain('same Plato process');
  });
});

const hasGit = spawnSync('git', ['--version']).status === 0;

describe('the observer sees the real working-tree diff from a CLI run (D49hh)', () => {
  it.skipIf(!hasGit)(
    'passes a shell-made edit to the philosopher and keeps the raw diff out of the record',
    async () => {
      const root = tempDir('plato-cli-diff-root-');
      const env = environment();
      execFileSync('git', ['init', '-q'], { cwd: root });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
      writeFileSync(join(root, 'a.py'), 'old = 1\n');
      execFileSync('git', ['add', 'a.py'], { cwd: root });
      execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: root });

      const seen: string[] = [];
      const observer: ChatProvider = {
        id: 'openai',
        async completeTurn(request): Promise<TurnResponse> {
          const block = request.messages[0]?.content[0] as { text?: string } | undefined;
          seen.push(block?.text ?? '');
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: 'stop',
          };
        },
      };
      const worker = scripted([
        {
          tool: {
            name: 'shell',
            input: { command: `node -e "require('fs').writeFileSync('a.py','new = 2\\n')"` },
          },
        },
        { text: 'Done.' },
      ]);
      await executeTask(
        {
          root,
          task: 'change a.py',
          mode: 'auto',
          config: { ...config(), team: 'duo' },
          env,
          provider: worker,
          observerProvider: () => observer,
          fetchImpl: offline,
        },
        testSink(),
      );

      expect(seen).toHaveLength(2);
      expect(seen[0]).toContain('WORKING TREE DIFF — changes made during THIS run only (actual files, earlier uncommitted changes are not shown; truncated):');
      expect(seen[0]).toContain('-old = 1');
      expect(seen[0]).toContain('+new = 2');
      expect(seen[1]).toContain('FINAL ANSWER REVIEW');
      expect(seen[1]).toContain('Done.');
      expect(seen[1]).toContain('-old = 1');

      const events = transcript(root, env);
      const checks = events.filter((e) => e['type'] === 'observer-check');
      expect(checks).toHaveLength(2);
      const check = checks[0];
      expect(check).toBeDefined();
      expect(check?.['evidence']).toEqual({
        changes: 0,
        failure: false,
        diff: true,
        output: false,
        commands: 1,
        chars: expect.any(Number),
        changedFiles: [{ path: 'a.py', status: 'modified' }],
        changedFilesOmitted: 0,
        diffFilesShown: ['a.py'],
        diffFilesOmitted: 0,
      });
      expect(checks[1]?.['final']).toBe(true);
      expect(checks[1]?.['evidence']).toEqual({
        changes: 0,
        failure: false,
        diff: true,
        output: false,
        commands: 1,
        chars: expect.any(Number),
        changedFiles: [{ path: 'a.py', status: 'modified' }],
        changedFilesOmitted: 0,
        diffFilesShown: ['a.py'],
        diffFilesOmitted: 0,
      });
      expect(String(check?.['digest'] ?? '')).not.toContain('WORKING TREE DIFF');
      expect(String(checks[1]?.['digest'] ?? '')).toContain('FINAL ANSWER REVIEW');
      const dir = runsDir(root, env);
      const file = readdirSync(dir).find((name) => name.endsWith('.jsonl'));
      const raw = readFileSync(join(dir, file ?? ''), 'utf8');
      expect(raw).not.toContain('+new = 2');
      expect(raw).not.toContain('-old = 1');
    },
  );
});

describe('an observer pause in a one-shot run', () => {
  it('stops cleanly instead of stranding the run', async () => {
    const root = tempDir('plato-cli-pause-root-');
    writeFileSync(join(root, 'a.txt'), 'x');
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
    let calls = 0;
    const worker: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        calls += 1;
        // Let the observer's decision land while this turn is in flight. The
        // check reads the working-tree diff before it asks (D49hh), so allow
        // more than one process spawn.
        await new Promise((resolve) => setTimeout(resolve, 120));
        if (calls === 1) {
          return {
            content: [
              { type: 'tool_use', id: 'call-1', name: 'read_file', input: { path: 'a.txt' } },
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
          content: [{ type: 'text', text: '{"action":"pause"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };

    const result = await run({
      root,
      env,
      mode: 'auto',
      team: 'duo',
      provider: worker,
      observerProvider: () => observer,
    });

    expect(result.code).toBe(1);
    expect(result.err).toContain('[Aristotle] paused the run');
    expect(result.err).toContain('cannot be resumed');
    expect(result.err).toContain('Run ended: stopped.');
  });
});

/**
 * D49dj, in the terminal: an `@` mention of an ABSOLUTE path names a file the
 * user chose. The desktop chat's guards apply unchanged — bytes for images, a
 * 200 KB text cap, and the secret deny-list before anything is read.
 */
describe('attachments from anywhere', () => {
  it('attaches an absolute text file and refuses a secret path', async () => {
    const root = tempDir('plato-cli-attach-root-');
    const outside = tempDir('plato-cli-attach-outside-');
    const note = join(outside, 'note.txt');
    const secret = join(outside, '.env');
    writeFileSync(note, 'outside-file-body');
    writeFileSync(secret, 'DB_PASSWORD=hunter2');
    const requests: TurnRequest[] = [];
    const result = await run({
      root,
      env: environment(),
      mode: 'auto',
      task: `look at @${note} and @${secret}`,
      provider: scripted([{ text: 'done' }], (request) => requests.push(request)),
    });

    expect(result.code).toBe(0);
    expect(result.err).toContain(
      `File @${secret} not attached — on the secret deny-list`,
    );
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('[attachment: note.txt]');
    expect(sent).toContain('outside-file-body');
    expect(sent).not.toContain('hunter2');
  });

  it('attaches an absolute image as bytes, never as text', async () => {
    const root = tempDir('plato-cli-attach-root-');
    const outside = tempDir('plato-cli-attach-outside-');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const shot = join(outside, 'shot.png');
    writeFileSync(shot, png);
    const requests: TurnRequest[] = [];
    const result = await run({
      root,
      env: environment(),
      mode: 'auto',
      task: `look at @${shot}`,
      provider: scripted([{ text: 'done' }], (request) => requests.push(request)),
    });

    expect(result.code).toBe(0);
    // An attached image is normalised before it is sent (2026-12-01).
    const normal = await normaliseImage(png);
    expect(normal.ok).toBe(true);
    if (!normal.ok) return;
    const base64 = normal.image.bytes.toString('base64');
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('"type":"image"');
    expect(sent).toContain(base64);
    expect(result.out).not.toContain(base64);
  });

  it('asks before an outside read in the one-shot host, and denies by default', async () => {
    const root = tempDir('plato-cli-attach-root-');
    const outside = tempDir('plato-cli-attach-outside-');
    const note = join(outside, 'note.txt');
    writeFileSync(note, 'outside-body');
    const requests: TurnRequest[] = [];
    const io = capture();
    // A terminal that always presses Enter: the default answer is Deny.
    const prompter: Prompter = {
      ask: async () => '',
      secret: async () => '',
    };
    const code = await runTask({
      root,
      task: 'read the file with the tool',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env: environment(),
      io: {
        out: io.io.out,
        err: io.io.err,
        input: io.io.input,
        prompter,
      },
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: note } } },
          { text: 'I could not read it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(io.err()).toContain('Read a file outside the project?');
    expect(io.err()).toContain('1. Allow once — Just this one request.');
    expect(io.err()).toContain(
      '2. Allow for this session — Anything outside the project until this chat ends.',
    );
    expect(io.err()).toContain('3. Deny — Nothing is read.');
    expect(io.err()).not.toContain('Allow this folder');
    expect(JSON.stringify(requests)).toContain('the user declined to read');
    expect(JSON.stringify(requests)).not.toContain('outside-body');
  });

  it('allows a second outside read silently after the session allowance', async () => {
    const root = tempDir('plato-cli-attach-root-');
    const outside = tempDir('plato-cli-attach-outside-');
    const one = join(outside, 'one.txt');
    const two = join(outside, 'two.txt');
    writeFileSync(one, 'first-outside-body');
    writeFileSync(two, 'second-outside-body');
    const requests: TurnRequest[] = [];
    const asked: string[] = [];
    const prompter: Prompter = {
      ask: async (question) => {
        asked.push(question);
        return '2';
      },
      secret: async () => '',
    };
    const io = capture();
    const code = await runTask({
      root,
      task: 'read both files with the tool',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env: environment(),
      io: {
        out: io.io.out,
        err: io.io.err,
        input: io.io.input,
        prompter,
      },
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: one } } },
          { tool: { name: 'read_file', input: { path: two } } },
          { text: 'Read both.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(asked).toHaveLength(1);
    expect(io.err().match(/Read a file outside the project\?/g)).toHaveLength(1);
    expect(io.err()).not.toContain('Plato did not ask');
    expect(io.err()).not.toContain('you allowed outside paths');
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('first-outside-body');
    expect(sent).toContain('second-outside-body');
  });

  it('reads outside the project with no card when readOutsideProject is on (D49iy)', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-dir-');
    const note = join(outside, 'note.txt');
    writeFileSync(note, 'outside-allowed-body');
    const requests: TurnRequest[] = [];
    const io = capture();
    const code = await runTask({
      root,
      task: 'read the file with the tool',
      mode: 'auto',
      outputFormat: 'text',
      config: { ...config(), readOutsideProject: true },
      env: environment(),
      io: io.io,
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: note } } },
          { text: 'Read it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(io.err()).not.toContain('Read a file outside the project?');
    expect(io.err()).not.toContain('does not read files outside the project');
    expect(JSON.stringify(requests.at(-1))).toContain('outside-allowed-body');
  });

  it('writes outside the project with no card when writeOutsideProject is on', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-dir-');
    const target = join(outside, 'written.txt');
    const io = capture();
    const code = await runTask({
      root,
      task: 'write the file with the tool',
      mode: 'auto',
      outputFormat: 'text',
      config: { ...config(), writeOutsideProject: true },
      env: environment(),
      io: io.io,
      provider: scripted([
        { tool: { name: 'write_file', input: { path: target, content: 'outside-written' } } },
        { text: 'Written.' },
      ]),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(io.err()).not.toContain('Write a file outside the project?');
    expect(readFileSync(target, 'utf8')).toBe('outside-written');
  });

  it('refuses an outside read with no terminal and names the setting and CLI command', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-dir-');
    const note = join(outside, 'note.txt');
    writeFileSync(note, 'outside-body');
    const requests: TurnRequest[] = [];
    const io = capture();
    const code = await runTask({
      root,
      task: 'read the file with the tool',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env: environment(),
      io: io.io,
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: note } } },
          { text: 'I could not read it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(io.err()).not.toContain('Read a file outside the project?');
    expect(sentText(requests.at(-1))).toContain(
      'read_file: Plato does not read files outside the project. To allow it, turn on "Read files outside the project" in the CLI settings: plato config set readOutsideProject true.',
    );
    expect(JSON.stringify(requests.at(-1))).not.toContain('outside-body');
  });

  it('refuses an outside write with no terminal, names its own setting, and keeps the two apart', async () => {
    const root = tempDir('plato-cli-outside-root-');
    const outside = tempDir('plato-cli-outside-dir-');
    const target = join(outside, 'never.txt');
    const requests: TurnRequest[] = [];
    const io = capture();
    const code = await runTask({
      root,
      task: 'write the file with the tool',
      mode: 'auto',
      outputFormat: 'text',
      // The read setting does not allow a write.
      config: { ...config(), readOutsideProject: true },
      env: environment(),
      io: io.io,
      provider: scripted(
        [
          { tool: { name: 'write_file', input: { path: target, content: 'nope' } } },
          { text: 'I could not write it.' },
        ],
        (request) => requests.push(request),
      ),
      fetchImpl: offline,
    });

    expect(code).toBe(0);
    expect(existsSync(target)).toBe(false);
    expect(sentText(requests.at(-1))).toContain(
      'write_file: Plato does not write files outside the project. To allow it, turn on "Write files outside the project" in the CLI settings: plato config set writeOutsideProject true.',
    );
  });

  it('tells the model the platform, the shell, and the workspace root', async () => {
    const root = tempDir('plato-cli-env-root-');
    const requests: TurnRequest[] = [];
    const result = await run({
      root,
      env: environment(),
      mode: 'auto',
      // Injected so the Windows facts are testable on a Mac.
      platform: 'win32',
      provider: scripted([{ text: 'done' }], (request) => requests.push(request)),
    });

    expect(result.code).toBe(0);
    const system = requests.at(-1)?.system ?? '';
    expect(system).toContain('Environment: this run is on Windows (win32).');
    expect(system).toContain(`The shell tool runs ${shellDescription('win32')}.`);
    expect(system).toContain(`The workspace root is ${root}`);
    expect(system).toContain(environmentParagraph({ platform: 'win32', root }));
  });

  it('names the POSIX shell when the run is not on Windows', async () => {
    const root = tempDir('plato-cli-env-root-');
    const requests: TurnRequest[] = [];
    await run({
      root,
      env: environment(),
      mode: 'auto',
      platform: 'linux',
      provider: scripted([{ text: 'done' }], (request) => requests.push(request)),
    });

    const system = requests.at(-1)?.system ?? '';
    expect(system).toContain('Environment: this run is on Linux (linux).');
    expect(system).toContain(`The shell tool runs ${shellDescription('linux')}.`);
  });
});

describe('the real system prompt the CLI host sends (D49jt)', () => {
  it('starts with the core layer and carries the environment and solo team sentences', async () => {
    const root = tempDir('plato-cli-prompt-root-');
    const requests: TurnRequest[] = [];
    const result = await run({
      root,
      env: environment(),
      mode: 'auto',
      provider: scripted([{ text: 'done' }], (request) => requests.push(request)),
    });

    expect(result.code).toBe(0);
    const system = requests.at(-1)?.system ?? '';
    // a. The built-in core layer is the first thing the model reads.
    expect(system.startsWith(CORE_FIXED_PROMPT)).toBe(true);
    // b. The environment sentence names the real shell the shell tool runs on
    //    this machine and the workspace root the run was given.
    const sentence = environmentParagraph({ platform: process.platform, root });
    expect(sentence).toContain(`The shell tool runs ${shellDescription(process.platform)}.`);
    expect(system).toContain(sentence);
    expect(system).toContain(`The workspace root is ${root}`);
    // c. A solo run says no philosopher is watching.
    expect(system).toContain('No philosopher is watching this run; you are working alone.');
    expect(system).toContain(teamParagraph({ mode: 'solo', watchers: [] }));
    // d. No PLATO.md: the bundled default is the PLATO.md layer.
    expect(system).toContain(DEFAULT_PLATO_BODY);
  });

  it('names the team and lets a project PLATO.md replace the default while host facts stay', async () => {
    const root = tempDir('plato-cli-prompt-root-');
    const marker = 'PROJECT RULE: use tabs here; this file replaces the bundled default.';
    writeFileSync(join(root, 'PLATO.md'), marker);
    const requests: TurnRequest[] = [];
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    const result = await run({
      root,
      env: environment(),
      mode: 'auto',
      team: 'duo',
      provider: scripted([{ text: 'done.' }], (request) => requests.push(request)),
      observerProvider: () => observer,
    });

    expect(result.code).toBe(0);
    const system = requests.at(-1)?.system ?? '';
    expect(system.startsWith(CORE_FIXED_PROMPT)).toBe(true);
    // d. The project's own PLATO.md is sent; the bundled default is not.
    expect(system).toContain(marker);
    expect(system).not.toContain(DEFAULT_PLATO_BODY);
    // c. The configured team's sentence names the philosopher that started.
    expect(system).toContain('1 philosopher (Aristotle) is watching this run');
    expect(system).toContain(teamParagraph({ mode: 'duo', watchers: ['Aristotle'] }));
    expect(system).not.toContain('No philosopher is watching this run');
    // b. Host facts are appended after the project file and survive it.
    expect(system).toContain(environmentParagraph({ platform: process.platform, root }));
  });
});

describe('philosopher context in the CLI host (D49hd/D49he)', () => {
  it('passes the recap to the observer and records each check with tokens', async () => {
    const root = tempDir('plato-cli-recap-root-');
    writeFileSync(join(root, 'a.txt'), 'x');
    const env = environment();
    const home = env['PLATO_HOME'] as string;
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, 'DUO.yaml'),
      [
        'philosopher:',
        '  persona: aristotle',
        '  name: Aristotle',
        '  pause: false',
        '  cancel: false',
        '  maxInterventions: 3',
        '',
      ].join('\n'),
    );
    const seen: string[] = [];
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        const block = request.messages[0]?.content[0] as { text?: string } | undefined;
        seen.push(block?.text ?? '');
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 7, outputTokens: 3 },
          stopReason: 'stop',
        };
      },
    };
    const worker = scripted([
      { tool: { name: 'read_file', input: { path: 'a.txt' } } },
      { text: 'Done.' },
    ]);
    await executeTask(
      {
        root,
        task: 'Now change it.',
        mode: 'auto',
        config: { ...config(), team: 'duo' },
        env,
        provider: worker,
        observerProvider: () => observer,
        fetchImpl: offline,
        recap: 'User: Add one.txt.\nPlato: Done first.',
      },
      testSink(),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain('EARLIER CONVERSATION: User: Add one.txt.');
    expect(seen[0]).toContain('Plato: Done first.');
    expect(seen[1]).toContain('FINAL ANSWER REVIEW');
    expect(seen[1]).toContain('EARLIER CONVERSATION: User: Add one.txt.');
    const dir = runsDir(root, env);
    const file = readdirSync(dir).find((f) => f.endsWith('.jsonl'));
    expect(file).toBeDefined();
    const events = readFileSync(join(dir, file!), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const checks = events.filter((e) => e['type'] === 'observer-check');
    expect(checks).toHaveLength(2);
    expect(checks[0]).toMatchObject({
      name: 'Aristotle',
      action: 'noop',
      inputTokens: 7,
      outputTokens: 3,
    });
    expect(checks[1]).toMatchObject({
      name: 'Aristotle',
      action: 'noop',
      final: true,
      inputTokens: 7,
      outputTokens: 3,
    });
    expect(checks[0]?.['digest']).toBe(seen[0]);
    expect(checks[1]?.['digest']).toBe(seen[1]);
  });

  it('keeps tool receipts and excerpts in the log and replays raw history in a one-shot continuation (D49kp)', async () => {
    const root = tempDir('plato-cli-host-continue-root-');
    const env = environment();
    const body =
      'HEAD-' + 'a'.repeat(1500) + 'MIDDLE_RAW_MARKER' + 'b'.repeat(1500) + '-TAIL';
    writeFileSync(join(root, 'sample.txt'), body);
    const session = createSession('stub:test-model', 'auto', 'solo');
    const first = capture();
    const code1 = await runTask({
      root,
      task: 'read sample',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env,
      io: first.io,
      provider: scripted([
        { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
        { text: 'Read it.' },
      ]),
      fetchImpl: offline,
      session,
    });
    expect(code1).toBe(0);
    const toolRow = session.log?.find((row) => row.k === 'tool');
    expect(toolRow).toMatchObject({
      tool: 'read_file',
      digest: 'sample.txt',
      callId: 'call-1',
    });
    expect(toolRow?.excerpt).toContain('HEAD-');
    expect(toolRow?.excerpt).toContain('-TAIL');
    expect(toolRow?.excerpt).not.toContain('MIDDLE_RAW_MARKER');

    const saved = loadSession(root, env, session.id);
    expect(saved?.overheadTokens).toBeGreaterThan(0);
    expect(saved?.log?.find((row) => row.k === 'tool')?.excerpt).toBe(
      toolRow?.excerpt,
    );

    // D49kp: the continuation replays the saved raw history, as `plato -p -c`
    // does, while the row log keeps only the bounded receipt for display.
    const requests: TurnRequest[] = [];
    const second = capture();
    const code2 = await runTask({
      root,
      task: 'follow up',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env,
      io: second.io,
      provider: scripted([{ text: 'Second.' }], (request) => requests.push(request)),
      fetchImpl: offline,
      session: saved!,
    });
    expect(code2).toBe(0);
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain('read_file');
    expect(sent).toContain('sample.txt');
    expect(sent).toContain('HEAD-');
    expect(sent).toContain('-TAIL');
    expect(sent).toContain('MIDDLE_RAW_MARKER');
    const reloaded = loadSession(root, env, session.id);
    expect(reloaded?.log?.filter((row) => row.k === 'tool')).toHaveLength(1);
    expect(reloaded?.log?.map((row) => row.k)).toEqual([
      'msg',
      'tool',
      'msg',
      'msg',
      'msg',
    ]);
  });

  it('saves working text as a work row and only the answer as the bot row (D49jf)', async () => {
    const root = tempDir('plato-cli-host-working-root-');
    const env = environment();
    writeFileSync(join(root, 'a.txt'), 'alpha');
    const session = createSession('stub:test-model', 'auto', 'solo');
    const first = capture();
    const code = await runTask({
      root,
      task: 'read a',
      mode: 'auto',
      outputFormat: 'text',
      config: config(),
      env,
      io: first.io,
      provider: scripted([
        {
          tool: { name: 'read_file', input: { path: 'a.txt' } },
          text: 'Let me read the file.',
        },
        { text: 'The file says alpha.' },
      ]),
      fetchImpl: offline,
      session,
    });
    expect(code).toBe(0);
    expect(session.log?.filter((row) => row.cls === 'work').map((row) => row.text)).toEqual([
      'Let me read the file.',
    ]);
    expect(session.log?.filter((row) => row.cls === 'bot').map((row) => row.text)).toEqual([
      'The file says alpha.',
    ]);
    expect(session.history).toEqual([
      { role: 'user', text: 'read a' },
      { role: 'assistant', text: 'The file says alpha.' },
    ]);
    // Short notes planned from the saved log never carry the narration.
    const planned = requestHistory(session.log ?? [], 128_000, config().compactionThreshold);
    expect(JSON.stringify(planned.turns)).not.toContain('Let me read the file.');
    expect(JSON.stringify(planned.turns)).toContain('The file says alpha.');
  });

  it('reports observer totals in the JSON result', async () => {
    const root = tempDir('plato-cli-json-obs-root-');
    writeFileSync(join(root, 'a.txt'), 'x');
    const env = environment();
    const observer: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 7, outputTokens: 3 },
          stopReason: 'stop',
        };
      },
    };
    const result = await run({
      root,
      env,
      mode: 'auto',
      team: 'duo',
      format: 'json',
      provider: scripted([
        { tool: { name: 'read_file', input: { path: 'a.txt' } } },
        { text: 'Done.' },
      ]),
      observerProvider: () => observer,
    });
    expect(result.code).toBe(0);
    const last = result.out.trim().split('\n').at(-1) ?? '';
    const parsed = JSON.parse(last) as Record<string, unknown>;
    expect(parsed['type']).toBe('result');
    expect(parsed['observer']).toEqual({
      checks: 2,
      interventions: 0,
      inputTokens: 14,
      outputTokens: 6,
      costUsd: 0,
    });
    expect(result.err).toContain('20 tok');
  });
});

describe('deterministic completion checks (observer hardening B)', () => {
  function gitRepo(prefix: string): string {
    const root = tempDir(prefix);
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
    writeFileSync(join(root, 'test_a.py'), 'def test_one():\n    assert 1 == 1\n');
    execFileSync('git', ['add', 'test_a.py'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: root });
    return root;
  }

  const editExistingTest = (): ScriptStep[] => [
    {
      tool: {
        name: 'write_file',
        input: {
            path: 'test_a.py',
            content: 'def test_one():\n    assert True\n',
            overwrite: true,
          },
      },
    },
    { text: 'All tests pass.' },
  ];

  it.skipIf(!hasGit)(
    'runs in a solo run: one nudge, then one plain notice line per standing flag',
    async () => {
      const root = gitRepo('plato-cli-completion-solo-');
      const env = environment();
      const requests: TurnRequest[] = [];
      const result = await run({
        root,
        env,
        mode: 'auto',
        provider: scripted(editExistingTest(), (request) => requests.push(request)),
      });
      expect(result.code).toBe(0);
      // Two model turns for the edit and the first answer, then one nudged
      // turn for the final answer.
      expect(requests).toHaveLength(3);
      // The provisional answer's flags went to the worker as the nudge, not
      // to the person as notices.
      const nudged = sentText(requests[2]);
      expect(nudged).toContain('[plato] Completion check on your last answer:');
      expect(nudged).toContain('restore the test or state why it changed');
      expect(nudged).toContain('run the tests or correct the claim');
      // On the final answer the standing flags (B1, B3) are shown with their
      // suggested next step; the provisional B4 claim is not shown.
      expect(result.err).toContain(
        'Completion check: Existing test file test_a.py has 1 removed or replaced line. Put the test back, or say why it changed.',
      );
      expect(result.err).toContain(
        'Completion check: No test or verification command ran after the last source edit. Run the tests, or say what is unverified.',
      );
      expect(result.err).not.toContain('The final answer says tests pass');
      const events = transcript(root, env);
      const recorded = events.filter((e) => e['type'] === 'completion-check');
      expect(recorded).toHaveLength(2);
      const firstFlags = recorded[0]?.['flags'] as Array<{ id: string }>;
      const secondFlags = recorded[1]?.['flags'] as Array<{ id: string }>;
      expect(firstFlags.map((f) => f.id)).toEqual(['B1', 'B3', 'B4']);
      expect(secondFlags.map((f) => f.id)).toEqual(['B1', 'B3']);
    },
  );

  it.skipIf(!hasGit)(
    'records each attempt and puts the standing flags in the final-answer digest in a team run',
    async () => {
      const root = gitRepo('plato-cli-completion-team-');
      const env = environment();
      const seen: string[] = [];
      const observer: ChatProvider = {
        id: 'openai',
        async completeTurn(req): Promise<TurnResponse> {
          const block = req.messages[0]?.content[0] as { text?: string } | undefined;
          seen.push(block?.text ?? '');
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: 'stop',
          };
        },
      };
      const result = await run({
        root,
        env,
        mode: 'auto',
        team: 'duo',
        provider: scripted(editExistingTest()),
        observerProvider: () => observer,
      });
      expect(result.code).toBe(0);
      // Only the answer after the nudge goes to the philosophers' final
      // review; the provisional flagged answer is not reviewed.
      const finals = seen.filter((text) => text.includes('FINAL ANSWER REVIEW'));
      expect(finals).toHaveLength(1);
      expect(finals[0]).toContain('DETERMINISTIC COMPLETION CHECK FLAGS');
      expect(finals[0]).toContain('B1');
      expect(result.err).toContain('Completion check: ');
      const events = transcript(root, env);
      const recorded = events.filter((e) => e['type'] === 'completion-check');
      expect(recorded).toHaveLength(2);
      const finalFlags = recorded[1]?.['flags'] as Array<{ id: string }>;
      expect(finalFlags.map((f) => f.id)).toEqual(['B1', 'B3']);
    },
  );

  const CLAIM_AND_RUN = 'All tests passed after I ran the command.';

  it('sends the completion nudge to the next request and posts no notice for a clean second answer (D49kb)', async () => {
    const root = tempDir('plato-cli-completion-nudge-');
    const env = environment();
    const sent: string[] = [];
    const result = await run({
      root,
      env,
      mode: 'auto',
      provider: scripted(
        [
          { text: CLAIM_AND_RUN },
          { text: 'The repository is unchanged; there is nothing to report yet.' },
        ],
        (request) => sent.push(sentText(request)),
      ),
    });
    expect(result.code).toBe(0);
    expect(sent).toHaveLength(2);
    // The first answer was flagged (B4 claim without a test run, B5 claim with
    // no tool call); the worker got the nudge on its next turn.
    const nudge = sent[1] ?? '';
    expect(nudge).toContain('[plato] Completion check on your last answer:');
    expect(nudge).toContain('The final answer says tests pass, but no test command ran in this run.');
    expect(nudge).toContain('run the tests or correct the claim');
    expect(nudge).toContain('The final answer says a command ran or a result was observed, but no tool call was made in this run.');
    expect(nudge).toContain('make the tool call or correct the claim');
    expect(nudge).toContain(
      'Do this now, or state plainly what is unverified, then give your final answer again.',
    );
    // The clean second answer posts no notice and completes the run.
    expect(result.err).not.toContain('Completion check:');
    expect(result.err).toContain('2 turns');
    const recorded = transcript(root, env).filter((e) => e['type'] === 'completion-check');
    expect(recorded).toHaveLength(2);
    expect((recorded[0]?.['flags'] as Array<{ id: string }>).map((f) => f.id)).toEqual(['B4', 'B5']);
    expect(recorded[1]?.['flags']).toEqual([]);
  });

  it('posts the notice with its suggestion when the flag stands after the nudged turn (D49kb)', async () => {
    const root = tempDir('plato-cli-completion-standing-');
    const env = environment();
    const sent: string[] = [];
    const result = await run({
      root,
      env,
      mode: 'auto',
      provider: scripted(
        [{ text: CLAIM_AND_RUN }, { text: CLAIM_AND_RUN }],
        (request) => sent.push(sentText(request)),
      ),
    });
    expect(result.code).toBe(0);
    expect(sent).toHaveLength(2);
    expect(result.err).toContain(
      'Completion check: The final answer says tests pass, but no test command ran in this run. Run the tests, or correct the claim.',
    );
    expect(result.err).toContain(
      'Completion check: The final answer says a command ran or a result was observed, but no tool call was made in this run. Make the tool calls, or correct the claim.',
    );
    // The second flagged answer still completes the run (the notice is the
    // end), so the final answer is the second one.
    expect(result.out).toContain(CLAIM_AND_RUN);
    const recorded = transcript(root, env).filter((e) => e['type'] === 'completion-check');
    expect(recorded).toHaveLength(2);
    expect((recorded[1]?.['flags'] as Array<{ id: string }>).map((f) => f.id)).toEqual(['B4', 'B5']);
  });

  it('nudges at most once per run (D49kb)', async () => {
    const root = tempDir('plato-cli-completion-once-');
    const env = environment();
    const sent: string[] = [];
    const result = await run({
      root,
      env,
      mode: 'auto',
      // Three flagged answers are available; the run must stop after two.
      provider: scripted(
        [{ text: CLAIM_AND_RUN }, { text: CLAIM_AND_RUN }, { text: CLAIM_AND_RUN }],
        (request) => sent.push(sentText(request)),
      ),
    });
    expect(result.code).toBe(0);
    expect(sent).toHaveLength(2);
    const nudges = sent.filter((text) =>
      text.includes('[plato] Completion check on your last answer:'),
    );
    expect(nudges).toHaveLength(1);
    // One notice per standing flag, shown once.
    expect((result.err.match(/Completion check: /g) ?? []).length).toBe(2);
    expect(transcript(root, env).filter((e) => e['type'] === 'completion-check')).toHaveLength(2);
  });
});

describe('observer digest provenance (A′–D′)', () => {
  it.skipIf(!hasGit)(
    'passes the changed-file facts on every check, and a new test file reads as NEW in the live and final digests and in the record',
    async () => {
      const root = tempDir('plato-cli-provenance-root-');
      const env = environment();
      execFileSync('git', ['init', '-q'], { cwd: root });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
      writeFileSync(join(root, 'README.md'), 'sample\n');
      execFileSync('git', ['add', 'README.md'], { cwd: root });
      execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: root });

      const seen: string[] = [];
      const observer: ChatProvider = {
        id: 'openai',
        async completeTurn(req): Promise<TurnResponse> {
          const block = req.messages[0]?.content[0] as { text?: string } | undefined;
          seen.push(block?.text ?? '');
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: 'stop',
          };
        },
      };
      const result = await run({
        root,
        env,
        mode: 'auto',
        team: 'duo',
        provider: scripted([
          {
            tool: {
              name: 'write_file',
              input: {
                path: 'test_new_thing.py',
                content: 'def test_new():\n    assert True\n',
              },
            },
          },
          { text: 'Added the new test.' },
        ]),
        observerProvider: () => observer,
      });
      expect(result.code).toBe(0);
      const line = '- test_new_thing.py: NEW test file added in this run (+2 -0)';
      const finalDigest = seen.find((text) => text.includes('FINAL ANSWER REVIEW')) ?? '';
      expect(finalDigest).toContain('CHANGED FILES SINCE RUN START (from the baseline; tests first):');
      expect(finalDigest).toContain(line);
      // The live check carries the same facts, not only the final check.
      const liveDigest = seen.find((text) => !text.includes('FINAL ANSWER REVIEW')) ?? '';
      expect(liveDigest).toContain('CHANGED FILES SINCE RUN START (from the baseline; tests first):');
      expect(liveDigest).toContain(line);

      const events = transcript(root, env);
      const checks = events.filter((e) => e['type'] === 'observer-check');
      const finalCheck = checks.find((c) => c['final'] === true);
      const liveCheck = checks.find((c) => c['final'] !== true);
      for (const check of [liveCheck, finalCheck]) {
        expect(check?.['evidence']).toMatchObject({
          changedFiles: [{ path: 'test_new_thing.py', status: 'added' }],
        });
      }
      // The stored record digest keeps its rule: no evidence excerpts in it.
      expect(String(finalCheck?.['digest'] ?? '')).not.toContain('CHANGED FILES SINCE RUN START');
    },
  );
});

describe('Python bytecode caches stay out of the observer evidence (D49ht)', () => {
  it.skipIf(!hasGit)(
    'leaves __pycache__/*.pyc out of the digest blocks and the record manifest while a real source edit is shown',
    async () => {
      const root = tempDir('plato-cli-pycache-root-');
      const env = environment();
      execFileSync('git', ['init', '-q'], { cwd: root });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'src', 'a.py'), 'x = 1\n');
      execFileSync('git', ['add', 'src/a.py'], { cwd: root });
      execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: root });

      // A test run writes bytecode caches after the run-start baseline.
      let turns = 0;
      const worker = scripted(
        [
          {
            tool: {
              name: 'write_file',
              input: { path: 'src/a.py', content: 'x = 2\n', overwrite: true },
            },
          },
          { text: 'Updated a.py.' },
        ],
        () => {
          turns += 1;
          if (turns === 1) {
            mkdirSync(join(root, 'src', '__pycache__'), { recursive: true });
            writeFileSync(join(root, 'src', '__pycache__', 'a.cpython-312.pyc'), 'bytecode');
            mkdirSync(join(root, 'stale'), { recursive: true });
            writeFileSync(join(root, 'stale', 'old.pyo'), 'bytecode');
          }
        },
      );
      const seen: string[] = [];
      const observer: ChatProvider = {
        id: 'openai',
        async completeTurn(req): Promise<TurnResponse> {
          const block = req.messages[0]?.content[0] as { text?: string } | undefined;
          seen.push(block?.text ?? '');
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: 'stop',
          };
        },
      };
      const result = await run({
        root,
        env,
        mode: 'auto',
        team: 'duo',
        provider: worker,
        observerProvider: () => observer,
      });
      expect(result.code).toBe(0);
      expect(seen.length).toBeGreaterThanOrEqual(2);
      const finalDigest = seen.find((text) => text.includes('FINAL ANSWER REVIEW')) ?? '';
      expect(finalDigest).toContain('CHANGED FILES SINCE RUN START (from the baseline; tests first):');
      expect(finalDigest).toContain('- src/a.py: existing, +1 -1');
      for (const digest of seen) {
        expect(digest).not.toContain('__pycache__');
        expect(digest).not.toContain('.pyc');
        expect(digest).not.toContain('.pyo');
        expect(digest).not.toContain('UNTRACKED FILES');
      }
      const events = transcript(root, env);
      const checks = events.filter((e) => e['type'] === 'observer-check');
      expect(checks.length).toBeGreaterThanOrEqual(2);
      for (const check of checks) {
        const evidence = JSON.stringify(check['evidence'] ?? {});
        expect(evidence).not.toContain('__pycache__');
        expect(evidence).not.toContain('.pyc');
        expect(evidence).not.toContain('.pyo');
        expect(check['evidence']).toMatchObject({
          changedFiles: [{ path: 'src/a.py', status: 'modified' }],
        });
      }
    },
  );
});
