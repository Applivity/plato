import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * D49g. The Anthropic adapter had NO test at all before this — the plan flagged
 * that gap before phase 2 rewrites the file. The SDK is mocked so the request
 * body can be inspected, which is the only way to prove where the cache
 * breakpoints actually land.
 */
const { mockCreate, ctorCalls } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  // D49u: what Plato hands the SDK, which is the only thing it controls.
  ctorCalls: [] as Record<string, unknown>[],
}));

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: mockCreate };
    constructor(opts: Record<string, unknown>) {
      ctorCalls.push(opts);
    }
  },
}));

import { AnthropicNativeProvider } from '../src/providers/anthropic-native.js';
import {
  blockCachePlacement,
  requestCacheControl,
} from '../src/providers/openai-compat.js';
import { createProvider } from '../src/providers/registry.js';
import type {
  CanonicalMessage,
  CanonicalTool,
  TurnResponse,
} from '../src/providers/types.js';

const tool = (name: string): CanonicalTool => ({
  name,
  description: name,
  parameters: { type: 'object', properties: {} },
});

const REPLY = {
  content: [{ type: 'text', text: 'hi' }],
  usage: {
    input_tokens: 10,
    output_tokens: 2,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
  stop_reason: 'end_turn',
};

function anthopicTurn(over: Record<string, unknown> = {}) {
  return {
    model: 'anthropic:claude-sonnet-4-5',
    system: 'SYS',
    messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'q' }] }],
    tools: [tool('a'), tool('b')],
    maxTokens: 100,
    ...over,
  };
}

describe('Anthropic prompt caching (D49g)', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue(REPLY);
  });

  it('marks the system prompt cacheable', async () => {
    const p = new AnthropicNativeProvider('sk-test');
    await p.completeTurn(anthopicTurn({ cache: true }));
    const body = mockCreate.mock.calls[0]![0] as Record<string, unknown>;
    expect(body['system']).toEqual([
      { type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } },
    ]);
  });

  // A breakpoint on the last tool is what caches the whole tool array.
  it('marks only the LAST tool cacheable', async () => {
    const p = new AnthropicNativeProvider('sk-test');
    await p.completeTurn(anthopicTurn({ cache: true }));
    const body = mockCreate.mock.calls[0]![0] as {
      tools: { name: string; cache_control?: unknown }[];
    };
    expect(body.tools).toHaveLength(2);
    expect(body.tools[0]!.cache_control).toBeUndefined();
    expect(body.tools[1]!.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('sends a plain system string and no tool breakpoints when cache is off', async () => {
    const p = new AnthropicNativeProvider('sk-test');
    await p.completeTurn(anthopicTurn());
    const body = mockCreate.mock.calls[0]![0] as {
      system: unknown;
      tools: { cache_control?: unknown }[];
    };
    expect(body.system).toBe('SYS');
    expect(body.tools.every((t) => t.cache_control === undefined)).toBe(true);
  });

  it('does not crash on a tool-less turn with cache on', async () => {
    const p = new AnthropicNativeProvider('sk-test');
    await p.completeTurn(anthopicTurn({ cache: true, tools: [] }));
    const body = mockCreate.mock.calls[0]![0] as Record<string, unknown>;
    expect(body['tools']).toBeUndefined(); // D40b: omitted, not empty
  });

  // Anthropic reports input_tokens NET of cache, so the adapter must add the
  // cache figures back or the context ring and the cost would both be wrong.
  it('normalises inputTokens to the true total', async () => {
    mockCreate.mockResolvedValue({
      ...REPLY,
      usage: {
        input_tokens: 10,
        output_tokens: 2,
        cache_creation_input_tokens: 300,
        cache_read_input_tokens: 700,
      },
    });
    const p = new AnthropicNativeProvider('sk-test');
    const res: TurnResponse = await p.completeTurn(anthopicTurn({ cache: true }));
    expect(res.usage.inputTokens).toBe(1010);
    expect(res.usage.cacheWriteTokens).toBe(300);
    expect(res.usage.cacheReadTokens).toBe(700);
  });
});

describe('OpenAI-compatible cache reporting (D49g)', () => {
  const mockFetch = (payload: unknown, status = 200) =>
    vi.fn(async () =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

  const REPLY_JSON = (usage: Record<string, unknown>) => ({
    choices: [{ finish_reason: 'stop', message: { content: 'hi' } }],
    usage,
  });

  const ask = async (fetchMock: typeof fetch) => {
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: 'https://router.example/v1/',
      fetchImpl: fetchMock,
    });
    return p.completeTurn({
      model: 'openai:gpt-4o',
      system: 'SYS',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
      tools: [],
      maxTokens: 100,
      cache: true,
    });
  };

  // OpenAI caches implicitly: `prompt_tokens` is already GROSS, so unlike
  // Anthropic there is no arithmetic to do — only the subset to report.
  it('reports the cached subset without changing the total', async () => {
    const res = await ask(
      mockFetch(REPLY_JSON({ prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 800 } })),
    );
    expect(res.usage.inputTokens).toBe(1000);
    expect(res.usage.cacheReadTokens).toBe(800);
    expect(res.usage.cacheWriteTokens).toBe(0);
  });

  it('reports zero when the endpoint omits the details object', async () => {
    const res = await ask(
      mockFetch(REPLY_JSON({ prompt_tokens: 1000, completion_tokens: 20 })),
    );
    expect(res.usage.inputTokens).toBe(1000);
    expect(res.usage.cacheReadTokens).toBe(0);
  });

  // D49hx: compatible endpoints that omit `prompt_tokens_details` report the
  // same counts under their own names. Each is read only as a fallback.
  it('reads DeepSeek\'s top-level prompt_cache_hit_tokens', async () => {
    const res = await ask(
      mockFetch(
        REPLY_JSON({
          prompt_tokens: 1000,
          completion_tokens: 20,
          prompt_cache_hit_tokens: 600,
          prompt_cache_miss_tokens: 400,
        }),
      ),
    );
    expect(res.usage.inputTokens).toBe(1000);
    expect(res.usage.cacheReadTokens).toBe(600);
    expect(res.usage.cacheWriteTokens).toBe(0);
  });

  it('reads Together\'s top-level cached_tokens', async () => {
    const res = await ask(
      mockFetch(
        REPLY_JSON({ prompt_tokens: 1000, completion_tokens: 20, cached_tokens: 450 }),
      ),
    );
    expect(res.usage.cacheReadTokens).toBe(450);
  });

  it('reads LiteLLM\'s Anthropic-style cache reads and writes at the top level', async () => {
    const res = await ask(
      mockFetch(
        REPLY_JSON({
          prompt_tokens: 1000,
          completion_tokens: 20,
          cache_read_input_tokens: 700,
          cache_creation_input_tokens: 150,
        }),
      ),
    );
    expect(res.usage.cacheReadTokens).toBe(700);
    expect(res.usage.cacheWriteTokens).toBe(150);
  });

  it('prefers the standard prompt_tokens_details when both shapes are present', async () => {
    const res = await ask(
      mockFetch(
        REPLY_JSON({
          prompt_tokens: 1000,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 800, cache_write_tokens: 100 },
          prompt_cache_hit_tokens: 999,
          cache_creation_input_tokens: 200,
        }),
      ),
    );
    expect(res.usage.cacheReadTokens).toBe(800);
    expect(res.usage.cacheWriteTokens).toBe(100);
  });
});

/**
 * D49u. The Anthropic SDK defaults `baseURL` to `process.env.ANTHROPIC_BASE_URL`
 * and `authToken` to `process.env.ANTHROPIC_AUTH_TOKEN`. Plato passed neither,
 * so the ambient environment overruled its own configuration: a connection whose
 * settings said api.anthropic.com was sent to whatever that variable named, and
 * an unrelated environment token rode along on every request.
 *
 * The founder hit it exactly — every "Anthropic" connection was going to his
 * LiteLLM proxy, which refused the model, while the model LIST shown beside it
 * had been fetched correctly (discovery always passed a base URL). Two surfaces
 * disagreeing about which server they were talking to.
 *
 * The assertion is on what Plato PASSES. That is the whole defect: with the
 * environment left in charge there is nothing to assert, because the SDK decides.
 */
describe('the Anthropic client never inherits from the environment (D49u)', () => {
  it('passes an explicit endpoint and refuses an ambient token', () => {
    ctorCalls.length = 0;
    new AnthropicNativeProvider('sk-plato');
    expect(ctorCalls[0]).toEqual({
      apiKey: 'sk-plato',
      baseURL: 'https://api.anthropic.com',
      authToken: null,
      maxRetries: 0,
    });
  });

  it('uses the connection\'s own base URL when it has one', () => {
    ctorCalls.length = 0;
    new AnthropicNativeProvider('sk-plato', 'https://gateway.internal/v1');
    expect(ctorCalls[0]!['baseURL']).toBe('https://gateway.internal/v1');
    expect(ctorCalls[0]!['authToken']).toBeNull();
  });

  // The route from connection config to the client, which is where the base URL
  // used to be dropped on the floor.
  it('carries the base URL through createProvider', () => {
    ctorCalls.length = 0;
    createProvider('anthropic', {
      apiKey: 'sk-plato',
      baseUrl: 'https://gateway.internal/v1',
    });
    expect(ctorCalls[0]!['baseURL']).toBe('https://gateway.internal/v1');
  });
});

/**
 * D49hu. OpenRouter's chat-completions route takes a request-root
 * `cache_control: {type: 'ephemeral'}` for Anthropic models: OpenRouter puts
 * the breakpoint on the last cacheable block and advances it as the
 * conversation grows. Every other route on this adapter caches automatically
 * (DeepSeek, OpenAI, Gemini) or does not accept the field, so the marker is
 * gated on the endpoint and the Anthropic model family — never a single model
 * id — and every other request stays byte-identical.
 */
describe('OpenRouter request-root prompt caching (D49hu)', () => {
  type Req = Record<string, unknown>;
  const OPENROUTER = 'https://openrouter.ai/api/v1';

  const recorder = () => {
    const bodies: Req[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Req);
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: 'hi' } }],
          usage: { prompt_tokens: 100, completion_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    return { bodies, fetchImpl: fetchMock as unknown as typeof fetch };
  };

  const send = async (opts: {
    baseUrl?: string;
    model: string;
    cache?: boolean;
    streaming?: boolean;
  }): Promise<Req> => {
    const { bodies, fetchImpl } = recorder();
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: opts.baseUrl ?? OPENROUTER,
      fetchImpl,
    });
    await p.completeTurn({
      model: `openrouter:${opts.model}`,
      system: 'SYS',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
      tools: [tool('a')],
      maxTokens: 100,
      ...(opts.cache === undefined ? {} : { cache: opts.cache }),
      ...(opts.streaming ? { onDelta: () => {} } : {}),
    });
    expect(bodies).toHaveLength(1);
    return bodies[0]!;
  };

  it('adds the root marker for an Anthropic model on OpenRouter when cache is on', async () => {
    const body = await send({ model: 'anthropic/claude-haiku-5.5', cache: true });
    expect(body['cache_control']).toEqual({ type: 'ephemeral' });
    // The marker is the root field only: message shapes and tools stay plain.
    const messages = body['messages'] as { role: string; content: unknown }[];
    expect(messages[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(messages[1]).toEqual({ role: 'user', content: 'q' });
    expect(JSON.stringify(body['tools'])).not.toContain('cache_control');
  });

  it('recognises the ~ vendor-latest alias as the Anthropic family', async () => {
    const body = await send({
      model: '~anthropic/claude-sonnet-latest',
      cache: true,
    });
    expect(body['cache_control']).toEqual({ type: 'ephemeral' });
  });

  it('leaves automatic-caching models untouched on OpenRouter', async () => {
    for (const model of [
      'deepseek/deepseek-v4.1-flash-1214',
      'openai/gpt-5.1',
      'google/gemini-3.8-flash',
      'qwen/qwen3-coder',
    ]) {
      const body = await send({ model, cache: true });
      expect(body).not.toHaveProperty('cache_control');
    }
  });

  it('sends no marker to other OpenAI-compatible endpoints', async () => {
    for (const baseUrl of [
      'https://router.example/v1',
      'https://openrouter.ai.example.com/api/v1',
      'https://litellm.local/v1',
    ]) {
      const body = await send({
        baseUrl,
        model: 'anthropic/claude-haiku-5.5',
        cache: true,
      });
      expect(body).not.toHaveProperty('cache_control');
    }
  });

  it('sends no marker when cache is off or absent', async () => {
    for (const cache of [false, undefined]) {
      const body = await send({
        model: 'anthropic/claude-haiku-5.5',
        ...(cache === undefined ? {} : { cache }),
      });
      expect(body).not.toHaveProperty('cache_control');
    }
  });

  it('carries the marker on the streaming request too', async () => {
    const body = await send({
      model: 'anthropic/claude-haiku-5.5',
      cache: true,
      streaming: true,
    });
    expect(body['stream']).toBe(true);
    expect(body['cache_control']).toEqual({ type: 'ephemeral' });
  });

  it('reports cache writes alongside reads, with inputTokens still gross', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: 'hi' } }],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 20,
            prompt_tokens_details: { cached_tokens: 800, cache_write_tokens: 200 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: OPENROUTER,
      fetchImpl: fetchMock,
    });
    const res = await p.completeTurn({
      model: 'openrouter:anthropic/claude-haiku-5.5',
      system: 'SYS',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
      tools: [],
      maxTokens: 100,
      cache: true,
    });
    expect(res.usage.inputTokens).toBe(1000);
    expect(res.usage.cacheReadTokens).toBe(800);
    expect(res.usage.cacheWriteTokens).toBe(200);
  });

  it('reports cache writes on the streaming usage path', async () => {
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}`,
      `data: ${JSON.stringify({
        choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 700, cache_write_tokens: 200 },
        },
      })}`,
      'data: [DONE]',
      '',
    ].join('\n\n');
    const fetchMock = vi.fn(async () =>
      new Response(sse, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    ) as unknown as typeof fetch;
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: OPENROUTER,
      fetchImpl: fetchMock,
    });
    let text = '';
    const res = await p.completeTurn({
      model: 'openrouter:anthropic/claude-haiku-5.5',
      system: 'SYS',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
      tools: [],
      maxTokens: 100,
      cache: true,
      onDelta: (t) => {
        text += t;
      },
    });
    expect(text).toBe('hi');
    expect(res.usage.inputTokens).toBe(1000);
    expect(res.usage.cacheReadTokens).toBe(700);
    expect(res.usage.cacheWriteTokens).toBe(200);
  });

  it('gates on OpenRouter + Anthropic family in the helper itself', () => {
    expect(requestCacheControl(OPENROUTER, 'anthropic/claude-haiku-5.5')).toEqual({
      type: 'ephemeral',
    });
    expect(requestCacheControl(OPENROUTER, 'deepseek/deepseek-v4.1-flash-1214')).toBeUndefined();
    expect(requestCacheControl(undefined, 'anthropic/claude-haiku-5.5')).toBeUndefined();
  });
});

describe('Mistral prompt_cache_key (D49hz)', () => {
  type Req = Record<string, unknown>;
  const MISTRAL = 'https://api.mistral.ai/v1';

  const recorder = () => {
    const bodies: Req[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Req);
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: 'hi' } }],
          usage: { prompt_tokens: 100, completion_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    return { bodies, fetchImpl: fetchMock as unknown as typeof fetch };
  };

  const send = async (opts: {
    baseUrl?: string;
    cache?: boolean;
    cacheKey?: string;
    streaming?: boolean;
  }): Promise<Req> => {
    const { bodies, fetchImpl } = recorder();
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: opts.baseUrl ?? MISTRAL,
      fetchImpl,
    });
    await p.completeTurn({
      model: 'mistral:mistral-large-latest',
      system: 'SYS',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
      tools: [tool('a')],
      maxTokens: 100,
      ...(opts.cache === undefined ? {} : { cache: opts.cache }),
      ...(opts.cacheKey === undefined ? {} : { cacheKey: opts.cacheKey }),
      ...(opts.streaming ? { onDelta: () => {} } : {}),
    });
    expect(bodies).toHaveLength(1);
    return bodies[0]!;
  };

  it('sends prompt_cache_key on Mistral when cache is on and a key is given', async () => {
    const body = await send({ cache: true, cacheKey: 'run-abc' });
    expect(body['prompt_cache_key']).toBe('run-abc');
    // No Anthropic-style marker is added to Mistral.
    expect(body).not.toHaveProperty('cache_control');
  });

  it('omits prompt_cache_key when cache is off, no key is given, or the endpoint is not Mistral', async () => {
    expect(await send({ cache: false, cacheKey: 'run-abc' })).not.toHaveProperty(
      'prompt_cache_key',
    );
    expect(await send({ cacheKey: 'run-abc' })).not.toHaveProperty('prompt_cache_key');
    expect(await send({ cache: true })).not.toHaveProperty('prompt_cache_key');
    for (const baseUrl of [
      'https://router.example/v1',
      'https://mistral.ai.example.com/v1',
      'https://api.mistral.ai.example.com/v1',
    ]) {
      expect(
        await send({ baseUrl, cache: true, cacheKey: 'run-abc' }),
      ).not.toHaveProperty('prompt_cache_key');
    }
  });

  it('carries prompt_cache_key on the streaming request too', async () => {
    const body = await send({ cache: true, cacheKey: 'run-abc', streaming: true });
    expect(body['stream']).toBe(true);
    expect(body['prompt_cache_key']).toBe('run-abc');
  });
});

/**
 * D49ia. Explicit cache markers on message content blocks. Two routes that
 * cached nothing with Plato before:
 * - Qwen models that OpenRouter's prompt-caching guide lists (openrouter.ai
 *   host only, exact documented ids): cache_control on the text block of the
 *   last user or tool message, sent as a content array.
 * - Claude models behind a LiteLLM proxy (gated on the `litellm` preset
 *   connection id in the model ref, NOT a hostname): the system message as a
 *   text-block array with cache_control, and cache_control nested in the final
 *   tool's `function` object.
 * Gemini behind LiteLLM is deliberately excluded (it caches implicitly for
 * free; explicit markers bill cachedContents storage). Every other route and
 * model stays byte-identical to a request made without `cache`.
 */
describe('block-level cache markers (D49ia)', () => {
  type Req = Record<string, unknown>;
  const OPENROUTER = 'https://openrouter.ai/api/v1';
  const LITELLM = 'http://localhost:4000/v1';

  const recorder = () => {
    const bodies: Req[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Req);
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: 'hi' } }],
          usage: { prompt_tokens: 100, completion_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    return { bodies, fetchImpl: fetchMock as unknown as typeof fetch };
  };

  const userText = (text: string): CanonicalMessage => ({
    role: 'user',
    content: [{ type: 'text', text }],
  });

  const send = async (opts: {
    baseUrl: string;
    model: string;
    cache?: boolean;
    messages?: CanonicalMessage[];
    tools?: CanonicalTool[];
    streaming?: boolean;
  }): Promise<Req> => {
    const { bodies, fetchImpl } = recorder();
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: opts.baseUrl,
      fetchImpl,
    });
    await p.completeTurn({
      model: opts.model,
      system: 'SYS',
      messages: opts.messages ?? [userText('q')],
      tools: opts.tools ?? [tool('a')],
      maxTokens: 100,
      ...(opts.cache === undefined ? {} : { cache: opts.cache }),
      ...(opts.streaming ? { onDelta: () => {} } : {}),
    });
    expect(bodies).toHaveLength(1);
    return bodies[0]!;
  };

  it('marks the last user text block for a documented Qwen model on OpenRouter', async () => {
    const body = await send({
      baseUrl: OPENROUTER,
      model: 'openrouter:qwen/qwen3-coder-plus',
      cache: true,
    });
    expect(body).not.toHaveProperty('cache_control');
    const messages = body['messages'] as { role: string; content: unknown }[];
    expect(messages[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(messages[1]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'q', cache_control: { type: 'ephemeral' } }],
    });
    // OpenRouter documents no tool-definition marker for Qwen.
    expect(JSON.stringify(body['tools'])).not.toContain('cache_control');
  });

  it('marks the last tool result when a tool result is the final message', async () => {
    const body = await send({
      baseUrl: OPENROUTER,
      model: 'openrouter:qwen/qwen3-coder-plus',
      cache: true,
      messages: [
        userText('q'),
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'a', input: {} }],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 't1', content: 'out', isError: false },
          ],
        },
      ],
    });
    const messages = body['messages'] as { role: string; content: unknown }[];
    expect(messages[1]).toEqual({ role: 'user', content: 'q' });
    expect(messages[3]).toEqual({
      role: 'tool',
      tool_call_id: 't1',
      content: [{ type: 'text', text: 'out', cache_control: { type: 'ephemeral' } }],
    });
  });

  it('marks the last text part when the final user message carries an image', async () => {
    const body = await send({
      baseUrl: OPENROUTER,
      model: 'openrouter:qwen/qwen3-coder-plus',
      cache: true,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'look' },
            { type: 'image', mime: 'image/png', data: 'AAAA' },
            { type: 'text', text: 'describe' },
          ],
        },
      ],
    });
    const parts = (body['messages'] as { content: unknown }[])[1]!
      .content as Record<string, unknown>[];
    expect(parts[0]!['cache_control']).toBeUndefined();
    expect(parts[1]!['type']).toBe('image_url');
    expect(parts[2]!['cache_control']).toEqual({ type: 'ephemeral' });
  });

  it('gates Qwen on the five documented ids and on OpenRouter only', async () => {
    const ids = [
      'qwen/qwen3-max',
      'qwen/qwen-plus',
      'qwen/qwen3.6-plus',
      'qwen/qwen3-coder-plus',
      'qwen/qwen3-coder-flash',
    ];
    for (const id of ids) {
      expect(blockCachePlacement(OPENROUTER, `openrouter:${id}`)).toBe('last-message');
    }
    for (const id of [
      'qwen/qwen3-coder',
      'qwen/qwen3.5-plus-02-15',
      'qwen/qwen3.5-flash-02-23',
      '~qwen/qwen3-coder-plus',
      'anthropic/claude-haiku-5.5',
    ]) {
      expect(blockCachePlacement(OPENROUTER, `openrouter:${id}`)).toBeUndefined();
    }
    expect(
      blockCachePlacement('https://router.example/v1', 'openrouter:qwen/qwen3-coder-plus'),
    ).toBeUndefined();
    // An unsupported Qwen id gets no marker on the wire.
    const body = await send({
      baseUrl: OPENROUTER,
      model: 'openrouter:qwen/qwen3.5-plus-02-15',
      cache: true,
    });
    expect(JSON.stringify(body)).not.toContain('cache_control');
  });

  it('keeps an allowlisted Qwen request byte-identical when cache is off', async () => {
    const base = {
      baseUrl: OPENROUTER,
      model: 'openrouter:qwen/qwen3-coder-plus',
    };
    const off = JSON.stringify(await send({ ...base, cache: false }));
    const absent = JSON.stringify(await send(base));
    expect(off).toBe(absent);
    expect(off).not.toContain('cache_control');
  });

  it('marks the system block and the final tool function for Claude behind LiteLLM', async () => {
    const body = await send({
      baseUrl: LITELLM,
      model: 'litellm:anthropic/claude-sonnet-5',
      cache: true,
      tools: [tool('a'), tool('b')],
    });
    expect(body).not.toHaveProperty('cache_control');
    const messages = body['messages'] as { role: string; content: unknown }[];
    expect(messages[0]).toEqual({
      role: 'system',
      content: [{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }],
    });
    expect(messages[1]).toEqual({ role: 'user', content: 'q' });
    const tools = body['tools'] as { function: Record<string, unknown> }[];
    expect(tools[0]!.function['cache_control']).toBeUndefined();
    expect(tools[1]!.function['cache_control']).toEqual({ type: 'ephemeral' });
  });

  it('recognises bare Claude ids behind LiteLLM and omits tools when there are none', async () => {
    const { bodies, fetchImpl } = recorder();
    const p = createProvider('openai', {
      apiKey: 'sk-test',
      baseUrl: LITELLM,
      fetchImpl,
    });
    await p.completeTurn({
      model: 'litellm:claude-sonnet-5',
      system: 'SYS',
      messages: [userText('q')],
      tools: [],
      maxTokens: 100,
      cache: true,
    });
    const body = bodies[0]!;
    expect((body['messages'] as { content: unknown }[])[0]!.content).toEqual([
      { type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } },
    ]);
    expect(body).not.toHaveProperty('tools');
  });

  it('gates LiteLLM on the preset connection id, never the hostname, and skips other families', async () => {
    expect(blockCachePlacement(LITELLM, 'litellm:claude-sonnet-5')).toBe('system-and-tools');
    expect(blockCachePlacement(LITELLM, 'litellm:anthropic/claude-sonnet-5')).toBe(
      'system-and-tools',
    );
    expect(
      blockCachePlacement(
        LITELLM,
        'litellm:bedrock/anthropic.claude-3-5-sonnet-20241022-v2:0',
      ),
    ).toBe('system-and-tools');
    for (const ref of [
      'litellm:gpt-4o',
      'litellm:deepseek-chat',
      'litellm:gemini/gemini-2.5-pro',
      'litellm:vertex_ai/gemini-2.5-pro',
      'openai:claude-sonnet-5',
    ]) {
      expect(blockCachePlacement(LITELLM, ref)).toBeUndefined();
    }
    // A self-hosted LiteLLM on any host still gets markers from the preset ref.
    const viaPreset = await send({
      baseUrl: 'https://gateway.internal/v1',
      model: 'litellm:claude-sonnet-5',
      cache: true,
    });
    expect(JSON.stringify(viaPreset)).toContain('cache_control');
    // A hostname that looks like LiteLLM but a different connection does not.
    const viaOtherConn = await send({
      baseUrl: 'https://litellm.local/v1',
      model: 'openai:claude-sonnet-5',
      cache: true,
    });
    expect(JSON.stringify(viaOtherConn)).not.toContain('cache_control');
  });

  it('leaves ungated providers byte-identical with cache on or off', async () => {
    const cases = [
      { baseUrl: 'https://api.openai.com/v1', model: 'openai:gpt-4o' },
      { baseUrl: 'https://api.deepseek.com', model: 'deepseek:deepseek-v4-pro' },
      { baseUrl: LITELLM, model: 'litellm:gpt-4o' },
      { baseUrl: LITELLM, model: 'litellm:gemini/gemini-2.5-pro' },
    ];
    for (const c of cases) {
      const on = JSON.stringify(await send({ ...c, cache: true }));
      const off = JSON.stringify(await send(c));
      expect(on).toBe(off);
      expect(on).not.toContain('cache_control');
    }
  });

  it('carries the block markers on the streaming request too', async () => {
    const qwen = await send({
      baseUrl: OPENROUTER,
      model: 'openrouter:qwen/qwen3-coder-plus',
      cache: true,
      streaming: true,
    });
    expect(qwen['stream']).toBe(true);
    expect(JSON.stringify(qwen['messages'])).toContain('cache_control');

    const claude = await send({
      baseUrl: LITELLM,
      model: 'litellm:claude-sonnet-5',
      cache: true,
      streaming: true,
    });
    expect(claude['stream']).toBe(true);
    expect(JSON.stringify(claude['messages'])).toContain('cache_control');
    expect(JSON.stringify(claude['tools'])).toContain('cache_control');
  });
});
