import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentBus,
  CONVERSATION_SUMMARY_PREFIX,
  DEFAULT_MEMORY_MODE,
  RAW_FOLD_PROMPT_MAX_TOKENS,
  RunController,
  buildRawFoldPrompt,
  compactMaxTokensFor,
  estimateTokens,
  finalizeRawConversation,
  foldRawHistory,
  isMemoryMode,
  nextRawHistory,
  normalizeMemoryMode,
  parseRawHistory,
  planRawFold,
  promptBreakdown,
  rawFoldPromptBudget,
  rawHistoryForMode,
  rawHistoryTokens,
  rawOverflow,
  rawOverflowForTotal,
  rawOverflowNotice,
  rawRetainedFromTotal,
  rawRetainedTokens,
  rawThresholdTokens,
  renderRawMessage,
  runAgentLoop,
  shortHistoryToRawMessages,
  stripRawHistory,
  type CanonicalMessage,
  type ChatProvider,
  type RequestTurn,
  type TurnRequest,
  type TurnResponse,
} from '../src/index.js';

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

function rawText(role: 'user' | 'assistant', text: string): CanonicalMessage {
  return { role, content: [{ type: 'text', text }] };
}

function toolExchange(
  id: string,
  name: string,
  input: Record<string, unknown>,
  content: string,
  isError = false,
): CanonicalMessage[] {
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
    {
      role: 'user',
      content: [{ type: 'tool_result', toolUseId: id, content, isError }],
    },
  ];
}

function toolResults(
  messages: readonly CanonicalMessage[],
): { toolUseId: string; content: string; isError: boolean }[] {
  const out: { toolUseId: string; content: string; isError: boolean }[] = [];
  for (const message of messages) {
    for (const block of message.content) {
      if (block.type === 'tool_result') {
        out.push({
          toolUseId: block.toolUseId,
          content: block.content,
          isError: block.isError,
        });
      }
    }
  }
  return out;
}

function pairingErrors(messages: readonly CanonicalMessage[]): string[] {
  const errors: string[] = [];
  let expected: string[] | null = null;
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    if (message.role === 'assistant') {
      if (expected !== null && expected.length > 0) {
        errors.push(`unresolved ${expected.join(',')} before assistant ${i}`);
      }
      expected = message.content
        .filter((b) => b.type === 'tool_use')
        .map((b) => (b.type === 'tool_use' ? b.id : ''));
      continue;
    }
    const results = message.content
      .filter((b) => b.type === 'tool_result')
      .map((b) => (b.type === 'tool_result' ? b.toolUseId : ''));
    if (expected !== null && expected.length > 0) {
      for (const id of expected) {
        if (!results.includes(id)) errors.push(`missing result for ${id}`);
      }
      for (const id of results) {
        if (!expected.includes(id)) errors.push(`orphan result ${id} near ${i}`);
      }
    } else if (results.length > 0) {
      errors.push(`orphan result ${results.join(',')} at ${i}`);
    }
    expected = null;
  }
  if (expected !== null && expected.length > 0) {
    errors.push(`unresolved ${expected.join(',')} at end`);
  }
  return errors;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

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

function snap(request: TurnRequest): TurnRequest {
  return clone(request);
}

function requestText(request: TurnRequest): string {
  return request.messages
    .flatMap((m) => m.content)
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('\n');
}

function isCompactor(request: TurnRequest): boolean {
  return request.system.startsWith('You are a context compactor');
}

function summaryProvider(
  summary: string,
  prompts: string[],
  requests?: TurnRequest[],
): ChatProvider {
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      prompts.push(requestText(request));
      requests?.push(snap(request));
      return {
        content: [{ type: 'text', text: summary }],
        usage: { inputTokens: 5, outputTokens: 2 },
        stopReason: 'stop',
      };
    },
  };
}

function base(root: string, task = 'test task') {
  return {
    root,
    task,
    getMode: () => 'auto' as const,
    approve: () => Promise.resolve(true),
    model: 'anthropic:claude-3-5-haiku-latest',
  };
}

const RAW_BODY =
  'RAW_UNIQUE_START_' +
  'a'.repeat(1_500) +
  'RAW_UNIQUE_MIDDLE' +
  'b'.repeat(1_500) +
  'RAW_UNIQUE_END';

describe('Plato Memory mode helpers', () => {
  it('defaults to full and validates stored or configured values (D49kn)', () => {
    expect(DEFAULT_MEMORY_MODE).toBe('full');
    expect(isMemoryMode('short')).toBe(true);
    expect(isMemoryMode('full')).toBe(true);
    expect(isMemoryMode('bogus')).toBe(false);
    expect(isMemoryMode(null)).toBe(false);
    expect(normalizeMemoryMode('full')).toBe('full');
    // Short notes stays in the code and still accepts an explicit 'short'.
    expect(normalizeMemoryMode('short')).toBe('short');
    expect(normalizeMemoryMode('bogus')).toBe('full');
    expect(normalizeMemoryMode(undefined)).toBe('full');
    expect(normalizeMemoryMode(null)).toBe('full');
    expect(normalizeMemoryMode('')).toBe('full');
  });

  it('is host- and ACP-neutral', () => {
    const source = readFileSync(
      new URL('../src/runtime/memory.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/\b(acp|vscode|visual ?studio)\b/i);
    const pkg = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((name) => /acp/i.test(name))).toEqual([]);
  });
});

describe('strict raw-history parsing', () => {
  it('rejects missing, empty, or wholly malformed input', () => {
    expect(parseRawHistory(undefined)).toBeUndefined();
    expect(parseRawHistory(null)).toBeUndefined();
    expect(parseRawHistory('nope')).toBeUndefined();
    expect(parseRawHistory({})).toBeUndefined();
    expect(parseRawHistory([])).toBeUndefined();
    expect(
      parseRawHistory([
        { role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'bogus' }] },
      ]),
    ).toBeUndefined();
    expect(parseRawHistory([{ role: 'user', content: [] }])).toBeUndefined();
    expect(parseRawHistory([{ role: 'system', content: [{ type: 'text', text: 'x' }] }])).toBeUndefined();
  });

  it('keeps primitive tool arguments and paired raw results', () => {
    const raw = parseRawHistory([
      rawText('user', 'old question'),
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'call-prim', name: 'read_file', input: 'literal-argument' },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: 'call-prim', content: 'RAW_TOOL_BODY', isError: false },
        ],
      },
      rawText('assistant', 'old answer'),
    ]);
    expect(raw).toBeDefined();
    expect(raw).toHaveLength(4);
    const call = raw![1]!.content[0];
    expect(call?.type).toBe('tool_use');
    expect((call as { input: unknown }).input).toBe('literal-argument');
    expect(toolResults(raw!)[0]?.content).toBe('RAW_TOOL_BODY');
    expect(pairingErrors(raw!)).toEqual([]);
  });

  it('invalidates a message with a malformed block but keeps other valid messages', () => {
    const raw = parseRawHistory([
      rawText('user', 'keep'),
      { role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'bogus' }] },
      rawText('assistant', 'also keep'),
      { role: 'user', content: [{ type: 'image', mime: 'image/bmp', data: 'x' }] },
    ]);
    expect(raw).toEqual([rawText('user', 'keep'), rawText('assistant', 'also keep')]);
  });

  it('drops orphan results and broken pairs together', () => {
    const orphan = parseRawHistory([
      rawText('user', 'keep me'),
      {
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: 'ghost', content: 'ORPHAN_RESULT', isError: false },
        ],
      },
    ]);
    expect(orphan).toEqual([rawText('user', 'keep me')]);

    expect(
      parseRawHistory([
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 'ghost', content: 'ONLY_ORPHAN', isError: false },
          ],
        },
      ]),
    ).toBeUndefined();

    const broken = parseRawHistory([
      rawText('user', 'keep earlier'),
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call-bad', name: 'read_file', input: {} }],
      },
      rawText('user', 'later unrelated'),
    ]);
    expect(broken).toEqual([rawText('user', 'keep earlier')]);

    const extraTwin = parseRawHistory([
      rawText('user', 'start'),
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'call-a', name: 'read_file', input: {} },
          { type: 'tool_use', id: 'call-b', name: 'read_file', input: {} },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: 'call-a', content: 'A', isError: false },
        ],
      },
      rawText('assistant', 'after broken'),
    ]);
    expect(extraTwin).toEqual([
      rawText('user', 'start'),
      rawText('assistant', 'after broken'),
    ]);
  });

  it('preserves images and PDF documents in a JSON roundtrip', () => {
    const original: CanonicalMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'image', mime: 'image/png', data: 'aW1n', width: 200, height: 100 },
          { type: 'document', mime: 'application/pdf', data: 'cGRm', name: 'spec.pdf' },
          { type: 'text', text: 'look at these' },
        ],
      },
      ...toolExchange('c1', 'read_file', { path: 'a.txt' }, 'body'),
      rawText('assistant', 'done'),
    ];
    const parsed = parseRawHistory(clone(original));
    expect(parsed).toEqual(original);
    expect(pairingErrors(parsed!)).toEqual([]);
  });
});

describe('token, status and overflow helpers', () => {
  const messages = [
    rawText('user', 'a'.repeat(400)),
    rawText('assistant', 'b'.repeat(400)),
  ];

  it('measures canonical tokens and retained memory with the standard cap', () => {
    const tokens = rawHistoryTokens(messages);
    expect(tokens).toBe(promptBreakdown('', messages, []).total);
    expect(rawThresholdTokens(messages, 50)).toBe(tokens + 50);
    expect(rawRetainedFromTotal(1_000, 1_000, 0.8)).toBe(800);
    expect(rawRetainedFromTotal(1_000, undefined, 0.8)).toBe(1_000);
    expect(rawRetainedTokens(messages, 50, 1_000, 0.8)).toBe(tokens + 50);
    expect(rawRetainedTokens(messages, 50, 100, 0.8)).toBe(80);
    expect(rawRetainedTokens(messages, 50, 10_000, 0.8)).toBe(tokens + 50);
  });

  it('reports overflow only above a known positive window', () => {
    expect(rawOverflowForTotal(100, 100)).toBeNull();
    expect(rawOverflowForTotal(100, 0)).toBeNull();
    expect(rawOverflowForTotal(100, Number.NaN)).toBeNull();
    expect(rawOverflowForTotal(150, 100)).toEqual({ total: 150, window: 100, over: 50 });
    const total = rawThresholdTokens(messages, 50);
    expect(rawOverflow(messages, 50, total - 1)).toEqual({
      total,
      window: total - 1,
      over: 1,
    });
    expect(rawOverflow(messages, 50, total)).toBeNull();
    expect(rawOverflowNotice({ total: 150, window: 100, over: 50 })).toBe(
      "Full results in this chat are about 150 tokens, which is 50 tokens more than " +
        "this model's 100-token context window. Plato sends them without cutting them; " +
        'the model may reject the request. Compact this chat to summarize earlier messages.',
    );
  });

  it('ignores stale raw history in short mode and strips it for saving', () => {
    const raw = parseRawHistory([
      rawText('user', 'RAW_STALE_SENTINEL'),
      rawText('assistant', 'stale answer'),
    ])!;
    expect(rawHistoryForMode('short', raw)).toBeUndefined();
    expect(rawHistoryForMode('full', raw)).toBe(raw);
    expect(rawHistoryForMode('full', [])).toBeUndefined();
    expect(rawHistoryForMode('full', undefined)).toBeUndefined();

    const record = { id: 'chat-1', history: [{ role: 'user', text: 'row' }], rawMessages: raw };
    const stripped = stripRawHistory(record);
    expect(stripped).toEqual({ id: 'chat-1', history: [{ role: 'user', text: 'row' }] });
    expect('rawMessages' in stripped).toBe(false);
    expect(record.rawMessages).toBe(raw);
  });
});

describe('raw conversation finalisation', () => {
  it('repairs a trailing unresolved tool call for cancel, stuck and error endings', () => {
    const partial: CanonicalMessage[] = [
      rawText('user', 'task'),
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'call-a', name: 'read_file', input: { path: 'a' } },
          { type: 'tool_use', id: 'call-b', name: 'read_file', input: { path: 'b' } },
        ],
      },
    ];
    const before = clone(partial);
    const cancelled = finalizeRawConversation(partial, 'cancelled');
    expect(partial).toEqual(before);
    expect(pairingErrors(cancelled)).toEqual([]);
    expect(toolResults(cancelled).map((r) => r.toolUseId)).toEqual(['call-a', 'call-b']);
    for (const result of toolResults(cancelled)) {
      expect(result.isError).toBe(true);
      expect(result.content).toContain('cancelled');
    }

    for (const [reason, word] of [
      ['stuck', 'stopped'],
      ['error', 'failed'],
      ['complete', 'ended'],
      ['cap', 'ended'],
    ] as const) {
      const finalized = finalizeRawConversation(partial, reason);
      expect(pairingErrors(finalized)).toEqual([]);
      expect(toolResults(finalized)[0]?.content).toContain(word);
    }
  });

  it('drops an earlier broken pair from the assistant turn onward', () => {
    const broken: CanonicalMessage[] = [
      rawText('user', 'keep'),
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call-bad', name: 'read_file', input: {} }],
      },
      rawText('user', 'unrelated later message'),
      rawText('assistant', 'later answer'),
    ];
    expect(finalizeRawConversation(broken, 'error')).toEqual([rawText('user', 'keep')]);
  });

  it('leaves a valid conversation unchanged', () => {
    const valid = [
      rawText('user', 'q'),
      ...toolExchange('c1', 'read_file', { path: 'a' }, 'raw result'),
      rawText('assistant', 'answer'),
    ];
    expect(finalizeRawConversation(valid, 'complete')).toEqual(valid);
  });
});

describe('full-mode loop replay', () => {
  it('replays exact raw tool calls and results across runs in the same process', async () => {
    const root = tempDir('plato-core-memory-same-');
    writeFileSync(join(root, 'sample.txt'), RAW_BODY);
    let toolTextSent = '';
    const firstRequests: TurnRequest[] = [];
    const first = await runAgentLoop({
      ...base(root, 'First question'),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'First answer.' },
        ],
        (request) => {
          firstRequests.push(snap(request));
          const results = toolResults(request.messages);
          if (toolTextSent.length === 0 && results.length > 0) {
            toolTextSent = results[0]!.content;
          }
        },
      ),
    });
    expect(first.reason).toBe('complete');
    expect(first.conversation.length).toBeGreaterThan(0);
    expect(toolTextSent).toContain('RAW_UNIQUE_MIDDLE');
    expect(toolTextSent.length).toBeGreaterThan(1_000);
    expect(toolResults(first.conversation)[0]?.content).toBe(toolTextSent);
    expect(pairingErrors(first.conversation)).toEqual([]);

    let secondRequest: TurnRequest | undefined;
    const second = await runAgentLoop({
      ...base(root, 'Second question'),
      provider: scripted([{ text: 'Second answer.' }], (request) => {
        secondRequest = snap(request);
      }),
      historyMessages: first.conversation,
    });
    const request = secondRequest!;
    const replayed = toolResults(request.messages);
    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed[0]!.toolUseId).toBe('call-1');
    expect(replayed[0]!.content).toBe(toolTextSent);
    const assistantTool = request.messages.find((m) =>
      m.content.some((b) => b.type === 'tool_use' && b.name === 'read_file'),
    );
    expect(assistantTool?.role).toBe('assistant');
    const serialized = JSON.stringify(request.messages);
    expect(serialized.split('Second question').length - 1).toBe(1);
    expect(request.messages.at(-1)).toEqual(rawText('user', 'Second question'));
    expect(pairingErrors(request.messages)).toEqual([]);
    expect(toolResults(second.conversation)[0]?.content).toBe(toolTextSent);
  });

  it('replays raw history after a JSON persistence roundtrip (resume)', async () => {
    const root = tempDir('plato-core-memory-resume-');
    writeFileSync(join(root, 'sample.txt'), RAW_BODY);
    let toolTextSent = '';
    const first = await runAgentLoop({
      ...base(root, 'First task'),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'First done.' },
        ],
        (request) => {
          const results = toolResults(request.messages);
          if (toolTextSent.length === 0 && results.length > 0) {
            toolTextSent = results[0]!.content;
          }
        },
      ),
    });
    const saved = nextRawHistory(first.summary, first.conversation);
    const parsed = parseRawHistory(clone(saved));
    expect(parsed).toBeDefined();
    expect(toolResults(parsed!)[0]?.content).toBe(toolTextSent);
    expect(pairingErrors(parsed!)).toEqual([]);

    let resumedRequest: TurnRequest | undefined;
    const resumed = await runAgentLoop({
      ...base(root, 'Follow up task'),
      provider: scripted([{ text: 'Follow up done.' }], (request) => {
        resumedRequest = snap(request);
      }),
      historyMessages: parsed!,
    });
    const request = resumedRequest!;
    expect(toolResults(request.messages)[0]?.content).toBe(toolTextSent);
    expect(JSON.stringify(request.messages).split('Follow up task').length - 1).toBe(1);
    expect(pairingErrors(request.messages)).toEqual([]);
    expect(toolResults(resumed.conversation)[0]?.content).toBe(toolTextSent);
  });

  it('keeps the standard short path unchanged when no raw history is present', async () => {
    const root = tempDir('plato-core-memory-short-');
    let shortRequest: TurnRequest | undefined;
    const result = await runAgentLoop({
      ...base(root, 'Short task'),
      provider: scripted([{ text: 'Short answer.' }], (request) => {
        shortRequest = snap(request);
      }),
      history: [
        { role: 'user', text: 'Q1' },
        { role: 'assistant', text: 'A1' },
        { role: 'user', text: 'Q2' },
        { role: 'assistant', text: 'A2' },
      ],
    });
    const request = shortRequest!;
    expect(request.messages).toEqual([
      rawText('user', 'Q1'),
      rawText('assistant', 'A1'),
      rawText('user', 'Q2'),
      rawText('assistant', 'A2'),
      rawText('user', 'Short task'),
    ]);
    expect(result.summary).toBeUndefined();
    expect(result.contextOverflow).toBeUndefined();
    expect(result.conversation).toEqual([
      rawText('user', 'Q1'),
      rawText('assistant', 'A1'),
      rawText('user', 'Q2'),
      rawText('assistant', 'A2'),
      rawText('user', 'Short task'),
      rawText('assistant', 'Short answer.'),
    ]);
  });

  it('persists an in-run compaction summary plus the raw tail and restores both on resume', async () => {
    const root = tempDir('plato-core-memory-compact-');
    const history: CanonicalMessage[] = [
      rawText('user', 'old first question'),
      rawText('assistant', 'old first answer'),
      rawText('user', 'old second question'),
      rawText('assistant', 'old second answer'),
      rawText('user', 'read task'),
      ...toolExchange('call-raw-1', 'read_file', { path: 'sample.txt' }, RAW_BODY),
      rawText('assistant', 'Done with read.'),
    ];
    const seen: TurnRequest[] = [];
    let compactions = 0;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        seen.push(snap(request));
        if (isCompactor(request)) {
          compactions += 1;
          return {
            content: [{ type: 'text', text: 'COMPACTED_SUMMARY_SENTINEL' }],
            usage: { inputTokens: 5, outputTokens: 2 },
            stopReason: 'stop',
          };
        }
        return {
          content: [{ type: 'text', text: 'Done after compaction.' }],
          usage: { inputTokens: 5, outputTokens: 2 },
          stopReason: 'stop',
        };
      },
    };
    const controller = new RunController();
    controller.requestCompact();
    const result = await runAgentLoop({
      ...base(root, 'Compact task'),
      provider,
      controller,
      compact: { mode: 'manual' },
      historyMessages: history,
    });
    expect(compactions).toBe(1);
    expect(result.summary).toBe('COMPACTED_SUMMARY_SENTINEL');
    expect(result.conversation.length).toBeGreaterThan(0);
    expect(toolResults(result.conversation)[0]?.content).toBe(RAW_BODY);
    const normalized = nextRawHistory(result.summary, result.conversation);
    const json = JSON.stringify(normalized);
    expect(json).toContain('COMPACTED_SUMMARY_SENTINEL');
    expect(json).not.toContain('old first question');
    expect(toolResults(normalized)[0]?.content).toBe(RAW_BODY);
    expect(pairingErrors(normalized)).toEqual([]);

    let resumeRequest: TurnRequest | undefined;
    await runAgentLoop({
      ...base(root, 'Resume question'),
      provider: scripted([{ text: 'Resumed answer.' }], (request) => {
        resumeRequest = snap(request);
      }),
      historyMessages: parseRawHistory(clone(normalized))!,
    });
    const resumed = resumeRequest!;
    const resumedJson = JSON.stringify(resumed.messages);
    expect(resumedJson).toContain('COMPACTED_SUMMARY_SENTINEL');
    expect(resumedJson).toContain(CONVERSATION_SUMMARY_PREFIX.trim());
    expect(toolResults(resumed.messages)[0]?.content).toBe(RAW_BODY);
    expect(resumedJson.split('Resume question').length - 1).toBe(1);
    expect(pairingErrors(resumed.messages)).toEqual([]);
  });
});

describe('request-only recent work', () => {
  it('reaches the provider but never returns or persists in conversation', async () => {
    const root = tempDir('plato-core-memory-recent-');
    const history = [rawText('user', 'old question'), rawText('assistant', 'old answer')];
    const recent: CanonicalMessage[] = [
      rawText('user', 'RECENT_WORK_SENTINEL: file is fresh now'),
    ];
    let request: TurnRequest | undefined;
    const first = await runAgentLoop({
      ...base(root, 'Third task'),
      provider: scripted([{ text: 'Answer.' }], (seen) => {
        request = snap(seen);
      }),
      historyMessages: history,
      requestOnlyMessages: recent,
    });
    const sent = request!;
    expect(pairingErrors(sent.messages)).toEqual([]);
    const sentJson = JSON.stringify(sent.messages);
    expect(sentJson).toContain('RECENT_WORK_SENTINEL');
    expect(sentJson.split('RECENT_WORK_SENTINEL').length - 1).toBe(1);
    expect(sentJson.split('Third task').length - 1).toBe(1);
    const last = sent.messages.at(-1)!;
    expect(last.role).toBe('user');
    expect(requestText({ ...sent, messages: [last] })).toContain('Third task');
    expect(requestText({ ...sent, messages: [last] })).toContain('RECENT_WORK_SENTINEL');

    const returned = JSON.stringify(first.conversation);
    expect(returned).not.toContain('RECENT_WORK_SENTINEL');
    expect(returned).toContain('Third task');
    expect(returned).not.toContain('request-only');
    expect(JSON.stringify(nextRawHistory(first.summary, first.conversation))).not.toContain(
      'RECENT_WORK_SENTINEL',
    );

    let request2: TurnRequest | undefined;
    const second = await runAgentLoop({
      ...base(root, 'Fourth task'),
      provider: scripted([{ text: 'Second answer.' }], (seen) => {
        request2 = snap(seen);
      }),
      historyMessages: first.conversation,
      requestOnlyMessages: recent,
    });
    expect(JSON.stringify(request2!.messages)).toContain('RECENT_WORK_SENTINEL');
    expect(
      JSON.stringify(request2!.messages).split('RECENT_WORK_SENTINEL').length - 1,
    ).toBe(1);
    expect(JSON.stringify(request2!.messages).split('Third task').length - 1).toBe(1);
    expect(JSON.stringify(second.conversation)).not.toContain('RECENT_WORK_SENTINEL');
  });

  it('merges safely when history already ends on a user turn', async () => {
    const root = tempDir('plato-core-memory-recent-user-');
    const history: CanonicalMessage[] = [
      rawText('user', 'old question'),
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call-cancel', name: 'read_file', input: { path: 'x' } }],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolUseId: 'call-cancel',
            content: '[plato] the run was cancelled before this tool returned.',
            isError: true,
          },
        ],
      },
    ];
    let request: TurnRequest | undefined;
    const result = await runAgentLoop({
      ...base(root, 'After cancel'),
      provider: scripted([{ text: 'Recovered.' }], (seen) => {
        request = snap(seen);
      }),
      historyMessages: history,
      requestOnlyMessages: [rawText('user', 'RECENT_ON_USER_END')],
    });
    const sent = request!;
    // No consecutive same-role messages.
    for (let i = 1; i < sent.messages.length; i += 1) {
      expect(sent.messages[i]!.role).not.toBe(sent.messages[i - 1]!.role);
    }
    expect(pairingErrors(sent.messages)).toEqual([]);
    const json = JSON.stringify(sent.messages);
    expect(json).toContain('RECENT_ON_USER_END');
    expect(json.split('After cancel').length - 1).toBe(1);
    expect(json).toContain('cancelled before this tool returned');
    const returnedJson = JSON.stringify(result.conversation);
    expect(returnedJson).not.toContain('RECENT_ON_USER_END');
    expect(returnedJson).toContain('After cancel');
    expect(returnedJson).toContain('cancelled before this tool returned');
    expect(pairingErrors(result.conversation)).toEqual([]);
  });

  it('never leaks a request-only block through in-run compaction with reused kept messages', async () => {
    const root = tempDir('plato-core-memory-recent-compact-');
    const history: CanonicalMessage[] = [
      rawText('user', 'old one'),
      rawText('assistant', 'old two'),
      rawText('user', 'old three'),
      rawText('assistant', 'old four'),
      rawText('user', 'old five'),
      rawText('assistant', 'old six'),
    ];
    let compactions = 0;
    let normalRequest: TurnRequest | undefined;
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        if (isCompactor(request)) {
          compactions += 1;
          return {
            content: [{ type: 'text', text: 'RUN_SUMMARY_SENTINEL' }],
            usage: { inputTokens: 5, outputTokens: 2 },
            stopReason: 'stop',
          };
        }
        normalRequest = snap(request);
        return {
          content: [{ type: 'text', text: 'Final answer.' }],
          usage: { inputTokens: 5, outputTokens: 2 },
          stopReason: 'stop',
        };
      },
    };
    const controller = new RunController();
    controller.requestCompact();
    const result = await runAgentLoop({
      ...base(root, 'New task'),
      provider,
      controller,
      compact: { mode: 'manual' },
      historyMessages: history,
      requestOnlyMessages: [rawText('user', 'RECENT_COMPACT_SENTINEL')],
    });
    expect(compactions).toBe(1);
    expect(result.summary).toBe('RUN_SUMMARY_SENTINEL');
    expect(result.reason).toBe('complete');
    // The kept tail was reused after compaction and still carried the
    // request-only block to the model.
    const sentJson = JSON.stringify(normalRequest!.messages);
    expect(sentJson).toContain('RECENT_COMPACT_SENTINEL');
    expect(sentJson.split('RECENT_COMPACT_SENTINEL').length - 1).toBe(1);
    expect(sentJson.split('New task').length - 1).toBe(1);
    expect(sentJson).not.toContain('old one');

    const returnedJson = JSON.stringify(result.conversation);
    expect(returnedJson).not.toContain('RECENT_COMPACT_SENTINEL');
    expect(returnedJson).toContain('New task');
    expect(returnedJson).not.toContain('RUN_SUMMARY_SENTINEL');
    const persisted = nextRawHistory(result.summary, result.conversation);
    const persistedJson = JSON.stringify(persisted);
    expect(persistedJson).not.toContain('RECENT_COMPACT_SENTINEL');
    expect(persistedJson).toContain('RUN_SUMMARY_SENTINEL');
    expect(persistedJson).toContain('New task');
  });

  it('works with request-only messages and no history', async () => {
    const root = tempDir('plato-core-memory-recent-empty-');
    let request: TurnRequest | undefined;
    const result = await runAgentLoop({
      ...base(root, 'Only task'),
      provider: scripted([{ text: 'Done.' }], (seen) => {
        request = snap(seen);
      }),
      requestOnlyMessages: [rawText('user', 'RECENT_ONLY')],
    });
    expect(request!.messages).toHaveLength(1);
    expect(requestText(request!)).toContain('RECENT_ONLY');
    expect(requestText(request!)).toContain('Only task');
    expect(JSON.stringify(result.conversation)).not.toContain('RECENT_ONLY');
    expect(JSON.stringify(result.conversation)).toContain('Only task');
  });
});

describe('Short to Full switching', () => {
  it('builds the canonical prefix from existing short request history', () => {
    const turns: RequestTurn[] = [
      { role: 'assistant', text: 'leading assistant dropped' },
      { role: 'user', text: 'one' },
      { role: 'user', text: 'two' },
      { role: 'assistant', text: 'reply' },
      {
        role: 'user',
        text: 'look',
        images: [{ mime: 'image/png', data: 'aW1n', width: 10, height: 20 }],
        documents: [{ mime: 'application/pdf', data: 'cGRm', name: 'doc.pdf' }],
      },
      { role: 'assistant', text: 'done' },
    ];
    expect(shortHistoryToRawMessages(turns)).toEqual([
      rawText('user', 'one\n\ntwo'),
      rawText('assistant', 'reply'),
      {
        role: 'user',
        content: [
          { type: 'image', mime: 'image/png', data: 'aW1n', width: 10, height: 20 },
          { type: 'document', mime: 'application/pdf', data: 'cGRm', name: 'doc.pdf' },
          { type: 'text', text: 'look' },
        ],
      },
      rawText('assistant', 'done'),
    ]);
  });

  it('matches the short loop history shape and then appends raw turns', async () => {
    const root = tempDir('plato-core-memory-switch-');
    writeFileSync(join(root, 'sample.txt'), RAW_BODY);
    const turns: RequestTurn[] = [
      { role: 'user', text: 'Q1' },
      { role: 'user', text: 'Q1b' },
      { role: 'assistant', text: 'A1' },
      { role: 'user', text: 'Q2' },
      { role: 'assistant', text: 'A2' },
    ];
    let shortRequest: TurnRequest | undefined;
    await runAgentLoop({
      ...base(root, 'short probe'),
      provider: scripted([{ text: 'short answer' }], (request) => {
        shortRequest = snap(request);
      }),
      history: turns,
    });
    const prefix = shortHistoryToRawMessages(turns);
    expect(shortRequest!.messages.slice(0, prefix.length)).toEqual(prefix);

    let fullStart: TurnRequest | undefined;
    const firstFull = await runAgentLoop({
      ...base(root, 'Full question'),
      provider: scripted(
        [
          { tool: { name: 'read_file', input: { path: 'sample.txt' } } },
          { text: 'Full answer.' },
        ],
        (request) => {
          if (fullStart === undefined) fullStart = snap(request);
        },
      ),
      historyMessages: prefix,
    });
    const firstJson = JSON.stringify(fullStart!.messages);
    expect(firstJson).toContain('Q1\\n\\nQ1b');
    expect(firstJson).toContain('A2');
    expect(firstJson).toContain('Full question');
    expect(firstJson.split('Full question').length - 1).toBe(1);
    expect(toolResults(firstFull.conversation)[0]?.content).toContain('RAW_UNIQUE_MIDDLE');
    expect(pairingErrors(firstFull.conversation)).toEqual([]);

    const persisted = nextRawHistory(firstFull.summary, firstFull.conversation);
    expect(JSON.stringify(persisted)).toContain('Q1\\n\\nQ1b');
    expect(JSON.stringify(persisted)).toContain('RAW_UNIQUE_MIDDLE');
    expect(pairingErrors(persisted)).toEqual([]);
  });
});

describe('Full to Short switching', () => {
  it('ignores stale raw history in short requests and allows stripping it', async () => {
    const root = tempDir('plato-core-memory-stale-');
    const staleRaw = parseRawHistory([
      rawText('user', 'RAW_STALE_SENTINEL'),
      rawText('assistant', 'stale answer'),
    ])!;
    const record = {
      id: 'chat-1',
      history: [{ role: 'user', text: 'ROW_HISTORY' }],
      rawMessages: staleRaw,
    };
    const stripped = stripRawHistory(record);
    expect(JSON.stringify(stripped)).not.toContain('RAW_STALE_SENTINEL');

    const selected = rawHistoryForMode('short', staleRaw);
    expect(selected).toBeUndefined();
    let request: TurnRequest | undefined;
    const result = await runAgentLoop({
      ...base(root, 'short task'),
      provider: scripted([{ text: 'Short answer.' }], (seen) => {
        request = snap(seen);
      }),
      history: [{ role: 'user', text: 'ROW_HISTORY' }],
      historyMessages: selected,
    });
    const json = JSON.stringify(request!.messages);
    expect(json).toContain('ROW_HISTORY');
    expect(json).not.toContain('RAW_STALE_SENTINEL');
    expect(JSON.stringify(result.conversation)).not.toContain('RAW_STALE_SENTINEL');
  });
});

describe('cancel, stuck and error repair in the loop', () => {
  it('repairs a cancel during tools and replays a valid next request', async () => {
    const root = tempDir('plato-core-memory-cancel-');
    const controller = new RunController();
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        controller.cancel();
        return {
          content: [
            { type: 'tool_use', id: 'call-cancel-a', name: 'read_file', input: { path: 'a' } },
            { type: 'tool_use', id: 'call-cancel-b', name: 'read_file', input: { path: 'b' } },
          ],
          usage: { inputTokens: 5, outputTokens: 2 },
          stopReason: 'tool_use',
        };
      },
    };
    const result = await runAgentLoop({
      ...base(root, 'Cancel this run'),
      provider,
      controller,
    });
    expect(result.reason).toBe('cancelled');
    expect(pairingErrors(result.conversation)).toEqual([]);
    const results = toolResults(result.conversation);
    expect(results.map((r) => r.toolUseId).sort()).toEqual(['call-cancel-a', 'call-cancel-b']);
    for (const resultBlock of results) {
      expect(resultBlock.content).toContain('cancelled');
      expect(resultBlock.isError).toBe(true);
    }

    let nextRequest: TurnRequest | undefined;
    const next = await runAgentLoop({
      ...base(root, 'After cancel'),
      provider: scripted([{ text: 'Recovered.' }], (request) => {
        nextRequest = snap(request);
      }),
      historyMessages: parseRawHistory(clone(result.conversation))!,
    });
    expect(pairingErrors(nextRequest!.messages)).toEqual([]);
    expect(JSON.stringify(nextRequest!.messages).split('After cancel').length - 1).toBe(1);
    expect(JSON.stringify(nextRequest!.messages)).toContain('call-cancel-a');
    expect(pairingErrors(next.conversation)).toEqual([]);
    expect(JSON.stringify(next.conversation).split('After cancel').length - 1).toBe(1);
  });

  it('repairs a stuck stop and replays a valid next request', async () => {
    const root = tempDir('plato-core-memory-stuck-');
    const call = { name: 'read_file', input: { path: 'missing.txt' } };
    const result = await runAgentLoop({
      ...base(root, 'read a missing file'),
      provider: scripted(Array.from({ length: 12 }, () => ({ tool: call }))),
    });
    expect(result.reason).toBe('stuck');
    expect(pairingErrors(result.conversation)).toEqual([]);
    expect(JSON.stringify(result.conversation)).toContain(
      'the run was stopped before this tool returned',
    );

    let resumeRequest: TurnRequest | undefined;
    await runAgentLoop({
      ...base(root, 'After stuck'),
      provider: scripted([{ text: 'Recovered.' }], (request) => {
        resumeRequest = snap(request);
      }),
      historyMessages: parseRawHistory(clone(result.conversation))!,
    });
    expect(pairingErrors(resumeRequest!.messages)).toEqual([]);
    expect(JSON.stringify(resumeRequest!.messages).split('After stuck').length - 1).toBe(1);
  });

  it('finalises a provider-error partial conversation as failed', () => {
    const partial: CanonicalMessage[] = [
      rawText('user', 'Second failing task'),
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call-failed-run', name: 'read_file', input: {} }],
      },
    ];
    const finalized = finalizeRawConversation(partial, 'error');
    expect(pairingErrors(finalized)).toEqual([]);
    expect(toolResults(finalized)[0]?.content).toContain('failed');
    expect(toolResults(finalized)[0]?.isError).toBe(true);
  });
});

describe('between-run fold helpers', () => {
  it('computes a bounded prompt budget', () => {
    expect(rawFoldPromptBudget(1_000)).toBe(256);
    expect(rawFoldPromptBudget(10_000)).toBe(2_500);
    expect(rawFoldPromptBudget(100_000)).toBe(16_000);
    expect(rawFoldPromptBudget(1_000_000)).toBe(RAW_FOLD_PROMPT_MAX_TOKENS);
    expect(rawFoldPromptBudget(100)).toBe(256);
  });

  it('does nothing for a short conversation or below the auto threshold', async () => {
    const short = [rawText('user', 'hi'), rawText('assistant', 'hello')];
    const prompts: string[] = [];
    const out = await foldRawHistory({
      messages: short,
      provider: summaryProvider('SHOULD_NOT_RUN', prompts),
      model: 'stub:test-model',
      maxContext: 1_000,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
    });
    expect(prompts).toHaveLength(0);
    expect(out.folded).toBe(false);
    expect(out.status).toBe('nothing-older');
    expect(out.messages).toEqual(short);
    expect(out.messages).not.toBe(short);

    const below = await foldRawHistory({
      messages: short,
      provider: summaryProvider('SHOULD_NOT_RUN', prompts),
      model: 'stub:test-model',
      maxContext: 1_000,
      threshold: 0.8,
      cause: 'auto',
      overheadTokens: 0,
    });
    expect(prompts).toHaveLength(0);
    expect(below.status).toBe('below-threshold');
    expect(below.folded).toBe(false);
  });

  it('follows the 25% budget keep policy, focus and standard prompt shape', async () => {
    const messages: CanonicalMessage[] = Array.from({ length: 12 }, (_, i) => {
      const tag = `[MSG_${i}]`;
      return rawText(i % 2 === 0 ? 'user' : 'assistant', tag + 'x'.repeat(400 - tag.length));
    });
    const prompts: string[] = [];
    const requests: TurnRequest[] = [];
    const out = await foldRawHistory({
      messages,
      provider: summaryProvider('BUDGET_SUMMARY', prompts, requests),
      model: 'stub:test-model',
      maxContext: 1_000,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
      focus: 'keep the widget plan',
      maxPromptTokens: 4_000,
    });
    expect(out.folded).toBe(true);
    expect(out.status).toBe('folded');
    expect(out.summary).toBe('BUDGET_SUMMARY');
    expect(out.coveredMessageRows).toBe(10);
    expect(out.messages).toHaveLength(2);
    const keptJson = JSON.stringify(out.messages);
    expect(keptJson).toContain('BUDGET_SUMMARY');
    expect(keptJson).toContain('[MSG_10]');
    expect(keptJson).toContain('[MSG_11]');
    expect(keptJson).not.toContain('[MSG_9]');
    expect(keptJson).toContain(CONVERSATION_SUMMARY_PREFIX.trim());
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('[the user asked the summary to keep]\nkeep the widget plan');
    expect(prompts[0]).toContain('[MSG_0]');
    expect(prompts[0]).toContain('[MSG_9]');
    expect(prompts[0]).not.toContain('[MSG_10]');
    expect(requests[0]!.tools).toEqual([]);
    expect(requests[0]!.system.startsWith('You are a context compactor')).toBe(true);
    expect(requests[0]!.maxTokens).toBe(compactMaxTokensFor('stub:test-model'));
    expect(out.promptTokens).toBe(estimateTokens(prompts[0]!));
  });

  it('extracts a prior summary and excludes it from the covered transcript', async () => {
    const messages: CanonicalMessage[] = Array.from({ length: 5 }, (_, i) =>
      rawText(i % 2 === 0 ? 'user' : 'assistant', `[ROW_${i}]` + 'y'.repeat(400)),
    );
    messages[0] = {
      role: 'user',
      content: [
        { type: 'text', text: `${CONVERSATION_SUMMARY_PREFIX}PRIOR_FACT` },
        { type: 'text', text: '[ROW_0]' + 'y'.repeat(400) },
      ],
    };
    const prompts: string[] = [];
    const out = await foldRawHistory({
      messages,
      provider: summaryProvider('NEW_SUMMARY', prompts),
      model: 'stub:test-model',
      maxContext: 1_000,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
      maxPromptTokens: 2_000,
    });
    expect(out.folded).toBe(true);
    expect(prompts[0]).toContain('[existing summary of the earlier conversation]\nPRIOR_FACT');
    const transcript = prompts[0]!.slice(prompts[0]!.indexOf('--- USER ---'));
    expect(transcript).not.toContain(CONVERSATION_SUMMARY_PREFIX);
    expect(transcript).toContain('[ROW_0]');
  });

  it('matches the row-log no-op for leading tool exchanges', async () => {
    const exchangeOnly = toolExchange('c1', 'read_file', { path: 'a' }, 'raw body');
    const prompts: string[] = [];
    const noRows = await foldRawHistory({
      messages: exchangeOnly,
      provider: summaryProvider('NO', prompts),
      model: 'stub:test-model',
      maxContext: 100,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
    });
    expect(noRows.status).toBe('nothing-older');
    expect(noRows.folded).toBe(false);
    expect(prompts).toHaveLength(0);

    const leading = [
      ...toolExchange('c0', 'read_file', { path: 'a' }, 'raw body'),
      rawText('assistant', 'hello'),
      rawText('user', 'hi'),
      rawText('assistant', 'there'),
    ];
    const firstPlan = planRawFold(leading, {
      maxContext: 1_000_000,
      threshold: 0.8,
      manual: true,
      overheadTokens: 0,
    });
    expect(firstPlan).toBeNull();
    const leadingOut = await foldRawHistory({
      messages: leading,
      provider: summaryProvider('NO', prompts),
      model: 'stub:test-model',
      maxContext: 1_000_000,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
    });
    expect(leadingOut.status).toBe('nothing-older');
    expect(prompts).toHaveLength(0);
  });

  it('keeps leading tool rows inside the covered prefix when a cut is needed', () => {
    const messages: CanonicalMessage[] = [
      ...toolExchange('c0', 'read_file', { path: 'a' }, 'TOOL_BODY'.repeat(200)),
      rawText('user', 'message one ' + 'a'.repeat(200)),
      rawText('assistant', 'message two ' + 'b'.repeat(200)),
      rawText('user', 'message three ' + 'c'.repeat(200)),
      rawText('assistant', 'message four ' + 'd'.repeat(200)),
    ];
    const plan = planRawFold(messages, {
      maxContext: 500,
      threshold: 0.8,
      manual: true,
      overheadTokens: 0,
    });
    expect(plan).not.toBeNull();
    expect(plan!.covered[0]).toEqual(messages[0]);
    expect(plan!.covered[1]).toEqual(messages[1]);
    expect(plan!.kept[0]!.role).toBe('user');
    expect(plan!.kept[0]!.content.some((b) => b.type === 'tool_result')).toBe(false);
  });

  it('bounds a huge summary prompt with explicit omission and clipping markers', async () => {
    const covered: CanonicalMessage[] = Array.from({ length: 30 }, (_, i) =>
      rawText(i % 2 === 0 ? 'user' : 'assistant', `[M${i}]` + 'x'.repeat(40_000)),
    );
    const built = buildRawFoldPrompt({
      priorSummary: 'PRIOR_' + 'p'.repeat(20_000),
      covered,
      focus: 'FOCUS_' + 'f'.repeat(10_000),
      maxTokens: 1_024,
    });
    expect(built.tokens).toBeLessThanOrEqual(1_024);
    expect(built.prompt.length).toBeLessThanOrEqual(4_096);
    expect(built.clipped).toBe(true);
    expect(built.omittedMessages).toBeGreaterThan(0);
    expect(built.includedMessages + built.omittedMessages).toBe(covered.length);
    expect(built.prompt).toContain('clipped to bound this summary prompt');
    expect(built.prompt).toContain('earlier messages omitted from this summary prompt to keep it bounded');

    const tiny = buildRawFoldPrompt({
      priorSummary: 'p'.repeat(10_000),
      covered,
      maxTokens: 8,
    });
    expect(tiny.tokens).toBeLessThanOrEqual(8);
    expect(tiny.prompt.length).toBeLessThanOrEqual(32);
    expect(tiny.clipped).toBe(true);
  });

  it('bounds the end-to-end between-run summary request for huge raw history', async () => {
    const messages: CanonicalMessage[] = Array.from({ length: 24 }, (_, i) =>
      rawText(i % 2 === 0 ? 'user' : 'assistant', `[BIG_${i}]` + 'z'.repeat(80_000)),
    );
    const prompts: string[] = [];
    const requests: TurnRequest[] = [];
    const out = await foldRawHistory({
      messages,
      provider: summaryProvider('BOUNDED_SUMMARY', prompts, requests),
      model: 'stub:test-model',
      maxContext: 1_000_000,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
    });
    expect(out.folded).toBe(true);
    expect(out.status).toBe('folded');
    expect(prompts).toHaveLength(1);
    expect(out.promptTokens).toBeLessThanOrEqual(RAW_FOLD_PROMPT_MAX_TOKENS);
    expect(prompts[0]!.length).toBeLessThanOrEqual(RAW_FOLD_PROMPT_MAX_TOKENS * 4);
    expect(out.promptClipped || out.promptOmittedMessages > 0).toBe(true);
    expect(prompts[0]).toMatch(/clipped to bound this summary prompt|omitted from this summary prompt to keep it bounded/);
    expect(requests[0]!.messages).toHaveLength(1);
    expect(requests[0]!.tools).toEqual([]);
    expect(JSON.stringify(out.messages)).toContain('BOUNDED_SUMMARY');
    expect(pairingErrors(out.messages)).toEqual([]);
  });

  it('leaves messages unchanged when the summariser returns no text', async () => {
    const messages: CanonicalMessage[] = Array.from({ length: 8 }, (_, i) =>
      rawText(i % 2 === 0 ? 'user' : 'assistant', `[E${i}]` + 'q'.repeat(400)),
    );
    const prompts: string[] = [];
    const out = await foldRawHistory({
      messages,
      provider: summaryProvider('   ', prompts),
      model: 'stub:test-model',
      maxContext: 1_000,
      threshold: 0.8,
      cause: 'manual',
      overheadTokens: 0,
    });
    expect(prompts).toHaveLength(1);
    expect(out.folded).toBe(false);
    expect(out.status).toBe('empty-summary');
    expect(out.summary).toBe('');
    expect(out.messages).toEqual(messages);
  });

  it('folds on the auto cause once the threshold is reached', async () => {
    const messages: CanonicalMessage[] = Array.from({ length: 6 }, (_, i) =>
      rawText(i % 2 === 0 ? 'user' : 'assistant', `[A${i}]` + 'k'.repeat(2_000)),
    );
    const prompts: string[] = [];
    const out = await foldRawHistory({
      messages,
      provider: summaryProvider('AUTO_SUMMARY', prompts),
      model: 'stub:test-model',
      maxContext: 1_000,
      threshold: 0.8,
      cause: 'auto',
      overheadTokens: 0,
    });
    expect(prompts).toHaveLength(1);
    expect(out.folded).toBe(true);
    expect(out.status).toBe('folded');
    expect(JSON.stringify(out.messages)).toContain('AUTO_SUMMARY');
    expect(pairingErrors(out.messages)).toEqual([]);
  });

  it('renders raw messages for the summary transcript', () => {
    expect(renderRawMessage(rawText('user', 'hello'))).toBe('hello');
    expect(
      renderRawMessage({
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'c1', name: 'read_file', input: { path: 'a' } }],
      }),
    ).toContain('[tool call read_file (c1)]');
    expect(
      renderRawMessage({
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: 'c1', content: 'BODY', isError: true },
          { type: 'image', mime: 'image/png', data: 'x' },
          { type: 'document', mime: 'application/pdf', data: 'y', name: 'a.pdf' },
        ],
      }),
    ).toBe('[tool result c1 (error)]\nBODY\n[image image/png]\n[document a.pdf]');
  });
});

describe('full-mode overflow visibility', () => {
  it('sends overflow untruncated and emits a notice plus structured result', async () => {
    const root = tempDir('plato-core-memory-overflow-');
    const huge = 'OVERFLOW_RAW_SENTINEL_' + 'x'.repeat(20_000);
    const history = [rawText('user', huge), rawText('assistant', 'old answer')];
    const bus = new AgentBus();
    const notices: string[] = [];
    bus.on((event) => {
      if (event.type === 'notice') notices.push(event.text);
    });
    let request: TurnRequest | undefined;
    const result = await runAgentLoop({
      ...base(root, 'overflow task'),
      provider: scripted([{ text: 'Done.' }], (seen) => {
        request = snap(seen);
      }),
      bus,
      historyMessages: history,
      advertised: { context: 1_000 },
      compact: { mode: 'manual', threshold: 0.8 },
    });
    expect(result.reason).toBe('complete');
    expect(result.contextOverflow).toBeDefined();
    expect(result.contextOverflow!.window).toBe(1_000);
    expect(result.contextOverflow!.total).toBeGreaterThan(1_000);
    expect(result.contextOverflow!.over).toBe(result.contextOverflow!.total - 1_000);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toBe(rawOverflowNotice(result.contextOverflow!));
    expect(notices[0]).toContain('without cutting them');
    expect(notices[0]).toContain('Compact this chat to summarize earlier messages.');
    // The request and returned conversation still carry the full raw content.
    expect(requestText(request!)).toContain(huge);
    expect(JSON.stringify(result.conversation)).toContain(huge);
  });

  it('detects overflow for request-only messages too', async () => {
    const root = tempDir('plato-core-memory-overflow-req-');
    const huge = 'REQ_ONLY_OVERFLOW_' + 'y'.repeat(20_000);
    const bus = new AgentBus();
    const notices: string[] = [];
    bus.on((event) => {
      if (event.type === 'notice') notices.push(event.text);
    });
    const result = await runAgentLoop({
      ...base(root, 'short task'),
      provider: scripted([{ text: 'Done.' }]),
      bus,
      requestOnlyMessages: [rawText('user', huge)],
      advertised: { context: 1_000 },
      compact: { mode: 'manual', threshold: 0.8 },
    });
    expect(result.contextOverflow).toBeDefined();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('without cutting them');
  });
});
