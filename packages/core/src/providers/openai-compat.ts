/**
 * OpenAI-compatible adapter (D25b/D07): plain fetch against any
 * chat-completions endpoint — OpenAI, OpenRouter, Ollama, self-hosted —
 * selected via baseUrl. No SDK dependency. Tool calling uses function
 * tools; reasoning_effort is attached only when requested AND the caller
 * resolved that the model supports it (registry flag).
 */
import { ProviderError, parseRetryAfter, providerFailure, toProviderError } from './errors.js';
import type {
  CanonicalContent,
  ChatProvider,
  TurnRequest,
  TurnResponse,
} from './types.js';

const DEFAULT_BASE = 'https://api.openai.com/v1';

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * D49bp: how long a streaming turn may be SILENT before Plato gives up on it.
 *
 * The turn call had no read timeout: a server that accepted the connection and
 * then stopped talking held the run open until the user pressed Cancel, and the
 * retry policy could not help, because a stalled socket never throws. The clock
 * is reset only by PARSED progress — a model chunk carrying a choice or usage,
 * including reasoning fragments this adapter does not read. SSE comments and
 * other keep-alive frames do not reset it, because a keepalive that reset the
 * clock without carrying progress would defeat the guard. Silence for this
 * long means the socket is dead, not slow.
 */
const STREAM_IDLE_MS = 120_000;

/**
 * D49bp: how long a connection has to produce its headers, or a non-streamed
 * body its whole payload. This path carries no per-chunk progress signal, so
 * the bound is a total deadline rather than an idle one, and it is
 * correspondingly generous.
 */
const RESPONSE_TIMEOUT_MS = 300_000;

/**
 * D49bp: overridable so a test does not wait in real time — the same injection
 * the retry policy uses for its sleep.
 */
export interface OpenAICompatTimeouts {
  /** Max silence, in ms, before a streaming turn is abandoned. */
  streamIdleMs?: number;
  /** Max ms for a connection's headers, or a whole non-streamed body. */
  responseTimeoutMs?: number;
}

interface ChatCompletionsResponse {
  choices?: {
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      tool_calls?: {
        id: string;
        function: { name: string; arguments: string };
      }[];
    };
    /**
     * D49j: the streaming shape. Same information as `message`, delivered as
     * fragments — text arrives in pieces, and tool calls are split across
     * chunks keyed by `index`.
     */
    delta?: {
      content?: string | null;
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    /**
     * D49g: OpenAI and OpenRouter report the cached subset here.
     * D49hu: OpenRouter also reports cache writes here (`cache_write_tokens`);
     * OpenAI has no write premium and omits it.
     */
    prompt_tokens_details?: {
      cached_tokens?: number;
      cache_write_tokens?: number;
    };
    /**
     * D49hx: the same cache counts under other compatible endpoints' names.
     * DeepSeek's cache guide reports `prompt_cache_hit_tokens`; some Together
     * models report top-level `cached_tokens`; LiteLLM reports Anthropic-style
     * `cache_read_input_tokens` / `cache_creation_input_tokens`. Read only as
     * fallbacks when `prompt_tokens_details` lacks the field.
     */
    prompt_cache_hit_tokens?: number;
    cached_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
}

/** A tool call reassembled from its fragments, keyed by the delta's `index`. */
interface ToolCallAcc {
  id: string;
  name: string;
  args: string;
}

/** Why the turn ended, from either wire format. */
function stopReasonFrom(finish: string | null | undefined): TurnResponse['stopReason'] {
  return finish === 'length'
    ? 'max_tokens'
    : finish === 'tool_calls'
      ? 'tool_use'
      : finish === 'stop'
        ? 'stop'
        : 'other';
}

/**
 * D49j: reads a `text/event-stream` body and rebuilds the SAME response object
 * the non-streaming path parses, so both routes share `mapResponse` below and
 * cannot drift. Hand-written because this adapter carries no SDK by doctrine
 * (D07).
 *
 * `onDelta` fires per text fragment. Everything else accumulates.
 *
 * D49bp: the read is watched. A stream that goes silent for `idleMs` is
 * abandoned, and one that ENDS without saying it finished is rejected — see the
 * checks before the return.
 */
async function consumeSse(
  body: ReadableStream<Uint8Array>,
  onDelta: (text: string) => void,
  idleMs: number,
): Promise<ChatCompletionsResponse> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  let finish: string | null = null;
  let usage: ChatCompletionsResponse['usage'];
  const calls = new Map<number, ToolCallAcc>();
  let sawDone = false;
  /** D49bp: set by the watchdog, so a stall is reported as a stall. */
  let stalled = false;

  // D49bp: the read watchdog. Cancelling the reader resolves a pending `read()`
  // with `done: true`, which is how the timer reaches into the await below
  // without racing a second promise — and leaking one abort listener per chunk.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const bump = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      void reader.cancel().catch(() => {});
    }, idleMs);
  };

  bump();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      // `{stream: true}` keeps a multi-byte character split across chunk
      // boundaries whole; a `data:` line split across reads is handled by
      // holding the unterminated tail in `buf`.
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const raw of lines) {
        // CRLF and bare LF both appear in the wild.
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        // ':' is the SSE heartbeat/comment; every other field is ignored
        // because only `data:` carries a payload here.
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') {
          sawDone = true;
          break;
        }
        if (payload.length === 0) continue;
        let chunk: ChatCompletionsResponse;
        try {
          chunk = JSON.parse(payload) as ChatCompletionsResponse;
        } catch {
          continue; // a keep-alive that is not JSON; ignore it
        }
        // Only parsed model progress resets the idle clock. Comments and
        // keep-alives without a choice or usage do not prove the stream lives.
        if (chunk.choices?.[0] !== undefined || chunk.usage !== undefined) {
          bump();
        }
        const choice = chunk.choices?.[0];
        const delta = choice?.delta;
        if (delta?.content) {
          text += delta.content;
          onDelta(delta.content);
        }
        for (const tc of delta?.tool_calls ?? []) {
          const idx = tc.index ?? 0;
          const acc = calls.get(idx) ?? { id: '', name: '', args: '' };
          // Only the first fragment carries the id; name and arguments arrive
          // in pieces and are concatenated by string.
          if (tc.id) acc.id += tc.id;
          if (tc.function?.name) acc.name += tc.function.name;
          if (tc.function?.arguments) acc.args += tc.function.arguments;
          calls.set(idx, acc);
        }
        if (choice?.finish_reason) finish = choice.finish_reason;
        if (chunk.usage) usage = chunk.usage;
      }
      if (sawDone) break;
    }
  } finally {
    if (timer !== null) clearTimeout(timer);
  }

  // D49bp: the stream ended. It FINISHED only if the server said so — the
  // `[DONE]` sentinel, or a `finish_reason` on the choice. With neither, the
  // read stopped early (a proxy timeout, a mid-stream 502, a dropped socket),
  // and the honest report is a retryable transport failure — not a half-written
  // turn, or an empty one, returned as if it were complete. `mapResponse` below
  // would otherwise hand the loop a turn that looks like the model chose to say
  // nothing.
  if (stalled) {
    throw new ProviderError(
      null,
      `the stream stalled with no data for ${Math.round(idleMs / 1000)}s`,
      'openai',
    );
  }
  if (!sawDone && finish === null) {
    throw new ProviderError(
      null,
      'the stream ended before the response finished',
      'openai',
    );
  }

  return {
    // Reassembled into the non-streaming shape. `content` stays null rather
    // than '' so the shared mapping applies the same emptiness rule to both.
    choices: [
      {
        finish_reason: finish,
        message: {
          content: text.length > 0 ? text : null,
          ...(calls.size > 0
            ? {
                tool_calls: [...calls.entries()]
                  .sort((a, b) => a[0] - b[0])
                  .map(([, c]) => ({
                    id: c.id,
                    function: { name: c.name, arguments: c.args },
                  })),
              }
            : {}),
        },
      },
    ],
    ...(usage ? { usage } : {}),
  };
}

/**
 * D49j: the one response mapping, shared by the streaming and non-streaming
 * paths. `consumeSse` rebuilds the non-streaming JSON shape precisely so that
 * both routes land here — the wire format differs, the answer must not.
 */
function mapResponse(json: ChatCompletionsResponse): TurnResponse {
  const msg = json.choices?.[0]?.message;

  const content: CanonicalContent[] = [];
  if (msg?.content && msg.content.length > 0) {
    content.push({ type: 'text', text: msg.content });
  }
  for (const c of msg?.tool_calls ?? []) {
    let input: Record<string, unknown> = {};
    try {
      input = JSON.parse(c.function.arguments) as Record<string, unknown>;
    } catch {
      input = { _raw: c.function.arguments };
    }
    content.push({
      type: 'tool_use',
      id: c.id,
      name: c.function.name,
      input,
    });
  }

  // D49g: `prompt_tokens` is GROSS (it already counts the cached ones), and
  // OpenAI caches implicitly — there is no `cache` request flag and no write
  // premium. Report the cached subset so the saving is visible; the total is
  // already correct, which is why this is the one adapter that needs no
  // arithmetic. D49hu: OpenRouter's explicit cache writes arrive next to the
  // reads (`cache_write_tokens`) and are reported the same way; an endpoint
  // that omits the field still reports 0. D49hx: where the standard field is
  // absent, the provider's own spelling is read instead (see the usage
  // interface); `prompt_tokens` is gross in every one of those shapes.
  const details = json.usage?.prompt_tokens_details;
  const cached =
    details?.cached_tokens ??
    json.usage?.prompt_cache_hit_tokens ??
    json.usage?.cached_tokens ??
    json.usage?.cache_read_input_tokens ??
    0;
  const cacheWritten =
    details?.cache_write_tokens ??
    json.usage?.cache_creation_input_tokens ??
    0;
  return {
    content,
    usage: {
      inputTokens: json.usage?.prompt_tokens ?? 0,
      outputTokens: json.usage?.completion_tokens ?? 0,
      cacheReadTokens: cached,
      cacheWriteTokens: cacheWritten,
    },
    stopReason: stopReasonFrom(json.choices?.[0]?.finish_reason),
  };
}

/** D49hz: true for Mistral's API host and its subdomains; false otherwise. */
function isMistralEndpoint(baseUrl: string | undefined): boolean {
  if (baseUrl === undefined || baseUrl.length === 0) return false;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === 'mistral.ai' || host.endsWith('.mistral.ai');
  } catch {
    return false;
  }
}

/** D49hu: true for OpenRouter and its subdomains; false for anything else. */
function isOpenRouterEndpoint(baseUrl: string | undefined): boolean {
  if (baseUrl === undefined || baseUrl.length === 0) return false;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === 'openrouter.ai' || host.endsWith('.openrouter.ai');
  } catch {
    return false;
  }
}

/**
 * D49hu: the prompt-cache marker this route and model accept on the
 * chat-completions wire, or undefined when none applies.
 *
 * OpenRouter documents a request-root `cache_control: {type: 'ephemeral'}` for
 * Anthropic models on its OpenAI-compatible endpoint: it puts the breakpoint
 * on the last cacheable block and moves it forward as the conversation grows,
 * so the system prompt, the tool schemas and the growing history are read from
 * cache after the first turn. Other providers on the same wire cache
 * automatically (DeepSeek, OpenAI, Gemini) or do not accept the field at all,
 * so this is gated on the endpoint AND the Anthropic model family — never on a
 * single model id — and every other request stays byte-identical.
 */
export function requestCacheControl(
  baseUrl: string | undefined,
  bareModel: string,
): { type: 'ephemeral' } | undefined {
  if (!isOpenRouterEndpoint(baseUrl)) return undefined;
  // OpenRouter's `~` shorthand pins a vendor's latest alias.
  const bare = bareModel.startsWith('~') ? bareModel.slice(1) : bareModel;
  if (!bare.startsWith('anthropic/')) return undefined;
  return { type: 'ephemeral' };
}

/**
 * D49ia: the Qwen models OpenRouter's prompt-caching guide lists as supporting
 * explicit content-block `cache_control` markers (read 2026-12-30 from
 * https://openrouter.ai/docs/guides/features/prompt-caching). Only these
 * exact ids are documented; the guide says snapshot endpoints (for example
 * `qwen/qwen3.5-plus-02-15`) do not support explicit caching and says nothing
 * about the rest of the `qwen/` family, so those stay plain. Refresh this list
 * when the guide changes. (`deepseek/deepseek-v3.2` is on the same list but
 * caches automatically and is out of scope.)
 */
const QWEN_EXPLICIT_CACHE_MODELS: ReadonlySet<string> = new Set([
  'qwen/qwen3-max',
  'qwen/qwen-plus',
  'qwen/qwen3.6-plus',
  'qwen/qwen3-coder-plus',
  'qwen/qwen3-coder-flash',
]);

/** D49ia: how the request carries explicit cache markers, or undefined. */
export type BlockCachePlacement = 'last-message' | 'system-and-tools';

/** D49ia: true for Claude model ids, bare or provider-prefixed. */
function isClaudeModel(model: string): boolean {
  const last = model.slice(model.lastIndexOf('/') + 1).toLowerCase();
  return last.startsWith('claude') || last.startsWith('anthropic.claude');
}

/**
 * D49ia: where this route and model take explicit cache markers on the
 * OpenAI-compatible chat-completions wire, or undefined when none apply.
 *
 * - OpenRouter + a documented Qwen model: `cache_control` on the text block of
 *   the last user or tool message, which caches the growing conversation
 *   prefix. OpenRouter's guide (2026-12-30) documents only per-content-block
 *   markers for Qwen, states no breakpoint limit, and documents no
 *   tool-definition marker. Gated on the host AND the exact id list.
 * - A LiteLLM proxy (gated on the preset's connection id `litellm` in the
 *   model ref, NOT a hostname — LiteLLM is self-hosted) + a Claude model: the
 *   system message as a text-block array with the marker, and the marker
 *   nested in the last tool's `function` object. LiteLLM accepts these in the
 *   OpenAI wire shape and translates them to Anthropic's native caching (min
 *   1,024 tokens for Anthropic in the guide read 2026-12-30; below that it is
 *   silently skipped). Gemini behind LiteLLM is deliberately excluded: Gemini
 *   2.5+ caches implicitly for free, and explicit markers move the prefix into
 *   billed `cachedContents` storage.
 * Every other route and model stays byte-identical.
 */
export function blockCachePlacement(
  baseUrl: string | undefined,
  modelRef: string,
): BlockCachePlacement | undefined {
  const colon = modelRef.indexOf(':');
  const connectionId = colon > 0 ? modelRef.slice(0, colon) : undefined;
  const model = colon >= 0 ? modelRef.slice(colon + 1) : modelRef;
  if (isOpenRouterEndpoint(baseUrl) && QWEN_EXPLICIT_CACHE_MODELS.has(model)) {
    return 'last-message';
  }
  if (connectionId === 'litellm' && isClaudeModel(model)) {
    return 'system-and-tools';
  }
  return undefined;
}

/**
 * D49ia: marks the last text block of the last user or tool message as
 * cacheable, turning string content into the content-part array form. A
 * message that carries only images or documents is skipped in favour of the
 * text before it; when nothing is markable the request stays as built.
 */
function markLastMessageBlock(messages: Record<string, unknown>[]): void {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role !== 'user' && message.role !== 'tool') continue;
    const content = message.content;
    if (typeof content === 'string') {
      if (content.length === 0) continue;
      message.content = [
        { type: 'text', text: content, cache_control: { type: 'ephemeral' } },
      ];
      return;
    }
    if (Array.isArray(content)) {
      for (let j = content.length - 1; j >= 0; j--) {
        const part = content[j] as Record<string, unknown>;
        if (part.type === 'text' && typeof part.text === 'string') {
          content[j] = { ...part, cache_control: { type: 'ephemeral' } };
          return;
        }
      }
    }
  }
}

export class OpenAICompatProvider implements ChatProvider {
  readonly id = 'openai' as const;
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl?: string,
    private readonly fetchImpl: FetchLike = (...a) => fetch(...a),
    private readonly timeouts: OpenAICompatTimeouts = {},
  ) {}

  private strip(ref: string): string {
    const i = ref.indexOf(':');
    return i >= 0 ? ref.slice(i + 1) : ref;
  }

  async completeTurn(req: TurnRequest): Promise<TurnResponse> {
    // 2026-11-30: whether this request carries a PDF decides how a 400 that
    // names a content part is reported — see `providerFailure`.
    const carriedDocuments = req.messages.some((m) =>
      m.content.some((b) => b.type === 'document'),
    );
    // D49ia: explicit block-level cache markers, only where the route and
    // model family take them (see `blockCachePlacement`). Every other request
    // keeps the plain string content built below.
    const blockCache = req.cache
      ? blockCachePlacement(this.baseUrl, req.model)
      : undefined;
    const messages: Record<string, unknown>[] = [
      blockCache === 'system-and-tools'
        ? {
            role: 'system',
            content: [
              {
                type: 'text',
                text: req.system,
                cache_control: { type: 'ephemeral' },
              },
            ],
          }
        : { role: 'system', content: req.system },
    ];
    for (const m of req.messages) {
      if (m.role === 'assistant') {
        const text = m.content
          .filter((b): b is Extract<CanonicalContent, { type: 'text' }> => b.type === 'text')
          .map((b) => b.text)
          .join('');
        const calls = m.content.filter(
          (b): b is Extract<CanonicalContent, { type: 'tool_use' }> =>
            b.type === 'tool_use',
        );
        messages.push({
          role: 'assistant',
          content: text.length > 0 ? text : null,
          ...(calls.length > 0
            ? {
                tool_calls: calls.map((c) => ({
                  id: c.id,
                  type: 'function',
                  function: {
                    name: c.name,
                    arguments: JSON.stringify(c.input),
                  },
                })),
              }
            : {}),
        });
        continue;
      }
      // D49n: an image forces the PARTS ARRAY form for this message, and text
      // and image must share one message — so this branch is checked first.
      // 2026-11-30: a PDF needs the same parts array, through a `file` part.
      // Text-only turns keep the bare-string form below, deliberately: older
      // self-hosted servers reject the array, and nothing here should change
      // for them just because attachments became possible.
      if (m.content.some((b) => b.type === 'image' || b.type === 'document')) {
        const parts: Record<string, unknown>[] = [];
        for (const b of m.content) {
          if (b.type === 'tool_result') {
            // Images ride the opening user turn, which carries no tool results.
            // Kept so the adapter stays honest if that ever changes, rather
            // than dropping one silently.
            messages.push({
              role: 'tool',
              tool_call_id: b.toolUseId,
              content: b.content,
            });
          } else if (b.type === 'text') {
            parts.push({ type: 'text', text: b.text });
          } else if (b.type === 'image') {
            parts.push({
              type: 'image_url',
              image_url: { url: `data:${b.mime};base64,${b.data}` },
            });
          } else if (b.type === 'document') {
            // 2026-11-30: the chat-completions `file` part. `file_data` is a
            // data URL and `filename` is required alongside it; the canonical
            // block keeps the bytes prefix-free, so the prefix is added here.
            parts.push({
              type: 'file',
              file: {
                filename: b.name,
                file_data: `data:${b.mime};base64,${b.data}`,
              },
            });
          }
        }
        if (parts.length > 0) messages.push({ role: 'user', content: parts });
        continue;
      }
      // user turn: tool results and optional guidance text
      for (const b of m.content) {
        if (b.type === 'tool_result') {
          messages.push({
            role: 'tool',
            tool_call_id: b.toolUseId,
            content: b.content,
          });
        } else if (b.type === 'text') {
          messages.push({ role: 'user', content: b.text });
        }
        // tool_use inside a user turn is invalid; skipped.
      }
    }

    if (blockCache === 'last-message') {
      markLastMessageBlock(messages);
    }

    const model = this.strip(req.model);
    const body: Record<string, unknown> = {
      model,
      max_tokens: req.maxTokens,
      messages,
    };
    // D49hu: OpenRouter takes a request-root cache_control marker for the
    // Anthropic family; every other route caches automatically or rejects the
    // field, so it is added only where the caller asked and the route supports
    // it. See `requestCacheControl`.
    const cacheControl = req.cache
      ? requestCacheControl(this.baseUrl, model)
      : undefined;
    if (cacheControl !== undefined) {
      body.cache_control = cacheControl;
    }
    // D49hz: Mistral caches only when requests that share a prefix carry the
    // same top-level `prompt_cache_key`. Added only on Mistral's host, only
    // when the caller asked for caching and supplied a key; other routes
    // cache automatically or ignore the field.
    if (req.cache && req.cacheKey !== undefined && isMistralEndpoint(this.baseUrl)) {
      body.prompt_cache_key = req.cacheKey;
    }
    // D40b: an empty tools array is a 400 on OpenAI-compatible
    // endpoints (minItems: 1). Omit the key entirely for tool-less
    // turns (e.g. the D40 conversation-title call).
    if (req.tools.length > 0) {
      body.tools = req.tools.map((t, i) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
          // D49ia: LiteLLM documents the marker nested in the final tool's
          // `function` object; a breakpoint there caches the whole array.
          ...(blockCache === 'system-and-tools' && i === req.tools.length - 1
            ? { cache_control: { type: 'ephemeral' } }
            : {}),
        },
      }));
    }
    if (req.reasoning) {
      const efforts = { low: 'low', medium: 'medium', high: 'high' } as const;
      body.reasoning_effort = efforts[req.reasoning.effort];
    }
    if (req.onDelta) {
      // D49j: ask for usage on the final chunk. Some compatible servers do not
      // support `stream_options` and simply omit it — mapResponse then reports
      // {0,0} rather than inventing numbers.
      body.stream = true;
      body.stream_options = { include_usage: true };
    }

    const base = (this.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.apiKey.length > 0) {
      headers.authorization = `Bearer ${this.apiKey}`;
    }

    // D49bp: the controller the fetch actually carries. Two things can abort it
    // — the caller's signal (a cancel) and a timeout below — and the caller's
    // own signal is the one consulted when a failure is classified, so a
    // deliberate stop stays distinguishable from a dead socket.
    const abort = new AbortController();
    const relay = (): void => abort.abort();
    if (req.signal) {
      if (req.signal.aborted) abort.abort();
      else req.signal.addEventListener('abort', relay, { once: true });
    }
    const idleMs = this.timeouts.streamIdleMs ?? STREAM_IDLE_MS;
    const responseMs = this.timeouts.responseTimeoutMs ?? RESPONSE_TIMEOUT_MS;
    /** Set when a guard here aborted, not the caller — so the cause is named. */
    let deadlineHit = false;
    const deadline = (): void => {
      deadlineHit = true;
      abort.abort();
    };

    let res: Response;
    // D49bp: even the wait for headers is bounded — a backend that accepts the
    // connection and never answers is the same hang as one that goes silent.
    const connectTimer = setTimeout(deadline, responseMs);
    try {
      res = await this.fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: abort.signal,
      });
    } catch (e) {
      if (deadlineHit) {
        throw new ProviderError(
          null,
          `no response within ${Math.round(responseMs / 1000)}s`,
          'openai',
        );
      }
      // D49d: a rejected fetch (DNS failure, refused socket) has no status —
      // keep it distinguishable from an HTTP error so the retry policy can
      // treat a transport failure as retryable.
      throw toProviderError(e, 'openai', { documents: carriedDocuments });
    } finally {
      clearTimeout(connectTimer);
    }
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      throw providerFailure(
        res.status,
        detail,
        'openai',
        parseRetryAfter(res.headers.get('retry-after')),
        carriedDocuments,
      );
    }
    try {
      // D49j: some compatible servers ignore `stream: true` and answer with a
      // plain JSON body. Trusting the request flag would turn that into a
      // silently EMPTY answer, so the response content-type decides.
      if (
        req.onDelta &&
        res.body !== null &&
        (res.headers.get('content-type') ?? '').includes('text/event-stream')
      ) {
        const body = res.body;
        const onDelta = req.onDelta;
        return mapResponse(await consumeSse(body, onDelta, idleMs));
      }
      // D49bp: no per-chunk signal on this path, so the whole body gets a
      // deadline rather than an idle one.
      const bodyTimer = setTimeout(deadline, responseMs);
      try {
        return mapResponse((await res.json()) as ChatCompletionsResponse);
      } finally {
        clearTimeout(bodyTimer);
      }
    } catch (e) {
      if (deadlineHit) {
        throw new ProviderError(
          null,
          `no response within ${Math.round(responseMs / 1000)}s`,
          'openai',
        );
      }
      // A truncated body (`res.json()` on a half-read socket) and any other
      // read failure land here; a caller cancel arrives as its own abort, which
      // the retry policy refuses to retry because that same signal is aborted.
      throw toProviderError(e, 'openai', { documents: carriedDocuments });
    } finally {
      req.signal?.removeEventListener('abort', relay);
    }
  }
}
