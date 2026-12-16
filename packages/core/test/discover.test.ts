import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROVIDER_PRESETS } from '../src/providers/presets.js';
import { fetchModelIds, fetchModelPool } from '../src/providers/discover.js';

describe('PROVIDER_PRESETS', () => {
  it('offers the curated 15-20 provider list', () => {
    expect(PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(15);
    expect(PROVIDER_PRESETS.length).toBeLessThanOrEqual(20);
  });

  it('has unique ids and valid kinds/urls', () => {
    const ids = new Set(PROVIDER_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(PROVIDER_PRESETS.length);
    for (const p of PROVIDER_PRESETS) {
      expect(['anthropic', 'openai']).toContain(p.kind);
      expect(p.baseUrl.startsWith('http')).toBe(true);
      expect(p.label.length).toBeGreaterThan(0);
    }
  });
});

describe('fetchModelIds', () => {
  it('queries openai-compatible /models with bearer auth, sorted ids', async () => {
    const fn = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ id: 'm2' }, { id: 'm1' }] }), {
        status: 200,
      }),
    ) as unknown as typeof fetch;
    const models = await fetchModelIds({
      kind: 'openai',
      apiKey: 'sk-x',
      baseUrl: 'https://router.example/v1',
      fetchImpl: fn,
    });
    expect(models).toEqual(['m1', 'm2']);
    const [url, init] = (fn as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://router.example/v1/models');
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer sk-x',
    );
  });

  it('uses anthropic headers on the anthropic route', async () => {
    const fn = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ id: 'claude-x' }] }), {
        status: 200,
      }),
    ) as unknown as typeof fetch;
    const models = await fetchModelIds({
      kind: 'anthropic',
      apiKey: 'ak-x',
      fetchImpl: fn,
    });
    expect(models).toEqual(['claude-x']);
    const [url, init] = (fn as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/models');
    const h = init.headers as Record<string, string>;
    expect(h['x-api-key']).toBe('ak-x');
    expect(h['anthropic-version']).toBe('2023-06-01');
  });

  it('throws a readable error on non-200', async () => {
    const fn = vi.fn(async () =>
      new Response('denied', { status: 401 }),
    ) as unknown as typeof fetch;
    await expect(
      fetchModelIds({ kind: 'openai', apiKey: 'k', fetchImpl: fn }),
    ).rejects.toThrow(/401/);
  });
});

describe('fetchModelPool (D37)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads Anthropic max_input_tokens + max_tokens', async () => {
    const fn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'claude-sonnet-4-5', max_input_tokens: 200000, max_tokens: 64000 },
            { id: 'claude-haiku', max_input_tokens: 200000, max_tokens: 8192 },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const pool = await fetchModelPool({
      kind: 'anthropic',
      apiKey: 'sk',
      fetchImpl: fn,
    });
    expect(pool).toEqual([
      { id: 'claude-haiku', maxContext: 200000, maxOutput: 8192 },
      { id: 'claude-sonnet-4-5', maxContext: 200000, maxOutput: 64000 },
    ]);
  });

  it('reads OpenRouter context_length and top_provider.context_length', async () => {
    const fn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'openai/gpt-4o',
              context_length: 128000,
              top_provider: { max_completion_tokens: 16384 },
            },
            {
              id: 'meta/llama-3',
              top_provider: { context_length: 8192, max_completion_tokens: 4096 },
            },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const pool = await fetchModelPool({
      kind: 'openai',
      apiKey: 'k',
      baseUrl: 'https://openrouter.ai/api/v1',
      fetchImpl: fn,
    });
    expect(pool).toEqual([
      { id: 'meta/llama-3', maxContext: 8192, maxOutput: 4096 },
      { id: 'openai/gpt-4o', maxContext: 128000, maxOutput: 16384 },
    ]);
  });

  it('leaves fields undefined when the provider does not expose them', async () => {
    // Plain OpenAI /v1/models: only id/object/created/owned_by. No
    // context window. Per D26c we don't fake it.
    const fn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'gpt-4o-mini', object: 'model' },
            { id: 'gpt-4o', object: 'model' },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const pool = await fetchModelPool({
      kind: 'openai',
      apiKey: 'k',
      fetchImpl: fn,
    });
    expect(pool).toEqual([{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }]);
  });

  it('skips entries without a string id and dedupes by id', async () => {
    const fn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: '' },
            { id: 42 },
            null,
            { id: 'dup', max_input_tokens: 100, max_tokens: 10 },
            { id: 'dup', max_input_tokens: 200, max_tokens: 20 },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const pool = await fetchModelPool({
      kind: 'anthropic',
      apiKey: 'k',
      fetchImpl: fn,
    });
    expect(pool).toEqual([{ id: 'dup', maxContext: 100, maxOutput: 10 }]);
  });
});

/**
 * D49t: the numbers a connection reports are what the RUN uses, so the parsing
 * rules stopped being cosmetic. Three things are pinned here, each because it
 * would cause silence rather than an error if it regressed.
 */
describe('fetchModelPool context parsing (D49t)', () => {
  const pool = async (row: Record<string, unknown>) =>
    fetchModelPool({
      kind: 'openai',
      apiKey: 'k',
      baseUrl: 'https://router.example/v1',
      fetchImpl: (async (url: string) =>
        url.endsWith('/models')
          ? new Response(JSON.stringify({ data: [row] }), { status: 200 })
          : new Response('nope', { status: 404 })) as unknown as typeof fetch,
    });

  /**
   * THE trap. `max_tokens` is the OUTPUT cap, not a window. Accepting it meant a
   * proxy echoing `max_tokens: 4096` had Plato record 4096 as the model's whole
   * memory — harmless while it only decorated a label, but a direct fault once
   * the number drives compaction.
   */
  it('never reads max_tokens as a context window', async () => {
    const [e] = await pool({ id: 'm', max_tokens: 4096 });
    expect(e!.maxContext).toBeUndefined();
  });

  it('reads vLLM\'s max_model_len, which is the window actually being served', async () => {
    const [e] = await pool({ id: 'm', max_model_len: 32768 });
    expect(e!.maxContext).toBe(32768);
  });

  /**
   * OpenRouter reports a ceiling across every endpoint serving the model, and
   * the route actually in use separately. When they disagree, the smaller is the
   * safe reading — see minNum.
   */
  it('takes the smaller of the ceiling and the route', async () => {
    const [e] = await pool({
      id: 'm',
      context_length: 131072,
      top_provider: { context_length: 12288 },
    });
    expect(e!.maxContext).toBe(12288);
  });

  it('reads DeepSeek\'s context_window and max_output_tokens', async () => {
    // The real DeepSeek /models shape for deepseek-flash: these two fields and
    // nothing else this parser knows. The window was discarded and the model ran
    // on 131k, so summarising fired far too late.
    const [e] = await pool({
      id: 'deepseek-flash',
      context_window: 1048576,
      max_output_tokens: 393216,
    });
    expect(e!.maxContext).toBe(1048576);
    expect(e!.maxOutput).toBe(393216);
  });

  it('takes the smaller when context_length and context_window disagree', async () => {
    // Same rule as the ceiling/route case: two names for one number, and the
    // smaller is the safe reading — whichever key it came from. Pinned in both
    // directions so a later "first name in the list wins" change cannot widen
    // the window.
    const [e] = await pool({
      id: 'm',
      context_length: 131072,
      context_window: 1048576,
    });
    expect(e!.maxContext).toBe(131072);
    const [f] = await pool({
      id: 'm',
      context_length: 1048576,
      context_window: 131072,
    });
    expect(f!.maxContext).toBe(131072);
  });

  it('keeps reading the fields it always did', async () => {
    const [e] = await pool({ id: 'm', context_length: 200000 });
    expect(e!.maxContext).toBe(200000);
    const [f] = await pool({ id: 'm', max_input_tokens: 128000, max_output_tokens: 8192 });
    expect(f!.maxContext).toBe(128000);
    expect(f!.maxOutput).toBe(8192);
  });
});

/**
 * LiteLLM reports window sizes on /model/info, NOT on /models — which is why a
 * LiteLLM connection looked like an unknown model and ran on the 8192 fallback.
 * This path is **unverified against a live LiteLLM**; what is pinned here is the
 * shape handling and, more importantly, that a refusal is harmless.
 */
describe('LiteLLM /model/info enrichment (D49t)', () => {
  const withInfo = (info: unknown, status = 200) =>
    (async (url: string) => {
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'my-group' }] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify(info), { status });
    }) as unknown as typeof fetch;

  it('fills in what /models did not report', async () => {
    const [e] = await fetchModelPool({
      kind: 'openai',
      apiKey: 'k',
      baseUrl: 'https://llm.example/v1',
      fetchImpl: withInfo({
        data: [
          {
            model_name: 'my-group',
            model_info: { max_input_tokens: 163840, max_output_tokens: 8192 },
          },
        ],
      }),
    });
    expect(e!.maxContext).toBe(163840);
    expect(e!.maxOutput).toBe(8192);
  });

  it('still takes the smaller when both endpoints speak', async () => {
    const fn = (async (url: string) => {
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'g', context_length: 200000 }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ model_name: 'g', model_info: { max_input_tokens: 32768 } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const [e] = await fetchModelPool({
      kind: 'openai',
      apiKey: 'k',
      baseUrl: 'https://llm.example/v1',
      fetchImpl: fn,
    });
    expect(e!.maxContext).toBe(32768);
  });

  // It sits on LiteLLM's management routes, so a restricted key can be refused.
  // A refusal must degrade to "no extra detail", never to a failed discovery.
  it('is silent when the endpoint refuses or 404s', async () => {
    for (const status of [401, 403, 404, 500]) {
      const [e] = await fetchModelPool({
        kind: 'openai',
        apiKey: 'k',
        baseUrl: 'https://llm.example/v1',
        fetchImpl: withInfo({ error: 'denied' }, status),
      });
      expect(e!.id).toBe('my-group');
      expect(e!.maxContext).toBeUndefined();
    }
  });

  it('ignores a shape it does not recognise', async () => {
    const [e] = await fetchModelPool({
      kind: 'openai',
      apiKey: 'k',
      baseUrl: 'https://llm.example/v1',
      fetchImpl: withInfo({ data: [{ unexpected: true }] }),
    });
    expect(e!.maxContext).toBeUndefined();
  });
});

describe('fetchModelPool pricing (D49hf)', () => {
  it('reads OpenRouter per-token pricing into per-million rates', async () => {
    const fn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'anthropic/claude-haiku-5.5',
              context_length: 1000000,
              pricing: {
                prompt: '0.0000001',
                completion: '0.0000005',
                input_cache_read: '0.00000001',
                input_cache_write: '0.000000125',
              },
            },
            { id: 'free/model', pricing: { prompt: '0', completion: '0' } },
            { id: 'no/price', context_length: 8000 },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const pool = await fetchModelPool({
      kind: 'openai',
      apiKey: 'sk',
      baseUrl: 'https://openrouter.ai/api/v1',
      fetchImpl: fn,
    });
    expect(pool.find((e) => e.id === 'anthropic/claude-haiku-5.5')?.price).toEqual({
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
    });
    expect(pool.find((e) => e.id === 'free/model')?.price).toEqual({ input: 0, output: 0 });
    expect(pool.find((e) => e.id === 'no/price')?.price).toBeUndefined();
  });
});
