/**
 * Anthropic-native adapter (D25b): maps the canonical turn contract onto
 * the official SDK. Behavior matches the pre-abstraction loop exactly;
 * extended thinking is enabled only when a reasoning config is supplied.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Message, MessageParam, ContentBlockParam, ToolResultBlockParam } from '@anthropic-ai/sdk/resources/messages';
import { ProviderError, toProviderError } from './errors.js';
import type {
  CanonicalContent,
  ChatProvider,
  TurnRequest,
  TurnResponse,
} from './types.js';

/** How long a streaming turn may be silent before Plato gives up on it. */
const STREAM_IDLE_MS = 120_000;

/** Overridable so a test does not wait in real time. */
export interface AnthropicNativeTimeouts {
  /** Max silence, in ms, before a streaming turn is abandoned. */
  streamIdleMs?: number;
}

function stripPrefix(ref: string): string {
  const i = ref.indexOf(':');
  return i >= 0 ? ref.slice(i + 1) : ref;
}

/**
 * D49j: the one response mapping, shared by the streaming and blocking paths.
 * `messages.stream().finalMessage()` resolves with the same assembled Message
 * `messages.create()` returns, so both callers can hand it to this function —
 * which is what keeps the two paths from drifting apart.
 */
function mapMessage(res: Message): TurnResponse {
  const content: CanonicalContent[] = [];
  for (const block of res.content as ContentBlockParam[]) {
    if (block.type === 'text') {
      content.push({ type: 'text', text: block.text });
    } else if (block.type === 'tool_use') {
      content.push({
        type: 'tool_use',
        id: block.id,
        name: block.name,
        input: (block.input ?? {}) as Record<string, unknown>,
      });
    }
  }

  // D49g: `input_tokens` is reported NET of cache, so add the cache figures
  // back to keep `inputTokens` a true total across both adapters.
  const cacheWriteTokens = res.usage?.cache_creation_input_tokens ?? 0;
  const cacheReadTokens = res.usage?.cache_read_input_tokens ?? 0;
  return {
    content,
    usage: {
      inputTokens:
        (res.usage?.input_tokens ?? 0) + cacheWriteTokens + cacheReadTokens,
      outputTokens: res.usage?.output_tokens ?? 0,
      cacheReadTokens,
      cacheWriteTokens,
    },
    stopReason:
      res.stop_reason === 'max_tokens'
        ? 'max_tokens'
        : res.stop_reason === 'tool_use'
          ? 'tool_use'
          : res.stop_reason === 'end_turn'
            ? 'stop'
            : 'other',
  };
}

export class AnthropicNativeProvider implements ChatProvider {
  readonly id = 'anthropic' as const;
  private readonly client: Anthropic;

  /**
   * D49u: both options are passed EXPLICITLY, and that is the whole point.
   *
   * The SDK defaults `baseURL` to `process.env.ANTHROPIC_BASE_URL` and
   * `authToken` to `process.env.ANTHROPIC_AUTH_TOKEN`. Passing only `apiKey`
   * therefore let the ambient environment overrule Plato's own configuration:
   * a connection whose settings said `https://api.anthropic.com` was actually
   * sent to whatever that variable named, and an unrelated environment token
   * rode along on every request as an extra Authorization header.
   *
   * The founder hit the first half — every "Anthropic" connection was going to
   * his LiteLLM proxy, which refused the model, while the model LIST beside it
   * was fetched correctly (discovery always passed a base URL). Two surfaces
   * disagreeing about which server they were talking to.
   *
   * A connection may still name its own base URL; that is configuration the user
   * can see. What is gone is the invisible third source.
   */
  constructor(
    apiKey: string,
    baseUrl?: string,
    private readonly timeouts: AnthropicNativeTimeouts = {},
  ) {
    this.client = new Anthropic({
      apiKey,
      baseURL: baseUrl ?? 'https://api.anthropic.com',
      authToken: null,
      // Core's withRetry is the single retry authority. SDK retries would
      // multiply the loop's attempts and hide the waits the UI announces.
      maxRetries: 0,
    });
  }

  async completeTurn(req: TurnRequest): Promise<TurnResponse> {
    // 2026-11-30: whether this request carries a PDF decides how a 400 that
    // names a content part is reported — see `providerFailure`.
    const carriedDocuments = req.messages.some((m) =>
      m.content.some((b) => b.type === 'document'),
    );
    const messages: MessageParam[] = req.messages.map((m) => ({
      role: m.role,
      content: m.content.map((b): ContentBlockParam | ToolResultBlockParam => {
        if (b.type === 'tool_result') {
          return {
            type: 'tool_result',
            tool_use_id: b.toolUseId,
            content: b.content,
            is_error: b.isError,
          };
        }
        if (b.type === 'tool_use') {
          return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
        }
        if (b.type === 'image') {
          // D49n: `mime` is the SNIFFED type and `ImageMime` is exactly the
          // union the wire format accepts, so this needs no cast — if the two
          // ever drift, this line stops compiling rather than sending a
          // media_type the API will reject.
          return {
            type: 'image',
            source: { type: 'base64', media_type: b.mime, data: b.data },
          };
        }
        if (b.type === 'document') {
          // 2026-11-30: a PDF as Anthropic's native document block. `name` is
          // ours for the OpenAI-compatible wire; this one takes the bytes and
          // the media type only, and the SDK's DocumentBlockParam accepts
          // exactly this shape.
          return {
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: b.data },
          };
        }
        return { type: 'text', text: b.text };
      }),
    }));

    let maxTokens = req.maxTokens;
    let extra: { thinking?: { type: 'enabled'; budget_tokens: number } } = {};
    if (req.reasoning) {
      const budgets = { low: 2048, medium: 8192, high: 16384 } as const;
      const budget = budgets[req.reasoning.effort];
      if (budget >= maxTokens) {
        maxTokens = budget + 4096; // Anthropic requires max > budget
      }
      extra = { thinking: { type: 'enabled', budget_tokens: budget } };
    }

    // D40b: omit tools entirely for tool-less turns instead of sending
    // an empty array — consistent with the OpenAI-compat adapter.
    // Deliberately un-annotated: this object is handed to BOTH
    // messages.create and messages.stream. Annotating it as the shared base
    // type widens `stream` to `boolean`, which makes `create` resolve to the
    // streaming overload and return a union.
    const params = {
      model: stripPrefix(req.model),
      max_tokens: maxTokens,
      // D49g: mark the stable prefix cacheable. The system prompt is the same
      // on every turn of a run, so after the first turn it is read at a tenth
      // of the input rate instead of re-sent at full price.
      system: req.cache
        ? [
            {
              type: 'text' as const,
              text: req.system,
              cache_control: { type: 'ephemeral' as const },
            },
          ]
        : req.system,
      ...(req.tools.length > 0
        ? {
            tools: req.tools.map((t, i) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters as Anthropic.Messages.Tool.InputSchema,
              // A breakpoint on the LAST tool caches the whole array.
              ...(req.cache && i === req.tools.length - 1
                ? { cache_control: { type: 'ephemeral' as const } }
                : {}),
            })),
          }
        : {}),
      messages,
      ...extra,
    };

    // D49i: the SDK takes request options as a second argument; the signal
    // aborts the request in flight rather than waiting for the response.
    const options = { signal: req.signal };

    let res: Message;
    let stalled = false;
    try {
      if (req.onDelta) {
        // D49j: stream when someone is watching the answer being written.
        // Awaiting `finalMessage()` — rather than only listening for 'error' —
        // is what keeps a mid-stream failure a normal rejection instead of an
        // unhandled one, and it aborts through the same `signal` as `create`.
        const stream = this.client.messages.stream(params, options);
        const idleMs = this.timeouts.streamIdleMs ?? STREAM_IDLE_MS;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const clearWatchdog = (): void => {
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
        };
        // Reset only on parsed stream progress, never on a bare comment.
        const bump = (): void => {
          clearWatchdog();
          timer = setTimeout(() => {
            stalled = true;
            stream.abort();
          }, idleMs);
        };
        stream.on('text', req.onDelta);
        stream.on('streamEvent', bump);
        bump();
        try {
          res = await stream.finalMessage();
        } finally {
          clearWatchdog();
        }
      } else {
        res = await this.client.messages.create(params, options);
      }
    } catch (e) {
      if (stalled) {
        const idle = this.timeouts.streamIdleMs ?? STREAM_IDLE_MS;
        const waited =
          idle >= 1000 ? `${Math.round(idle / 1000)}s` : `${idle}ms`;
        throw new ProviderError(
          null,
          `the stream stalled with no data for ${waited}`,
          'anthropic',
        );
      }
      // D49d: previously this file had NO error handling — the SDK's error
      // escaped raw and the shell replaced it with a fixed sentence. The SDK
      // puts the HTTP status on the error object; keep it.
      throw toProviderError(e, 'anthropic', { documents: carriedDocuments });
    }

    return mapMessage(res);
  }
}
