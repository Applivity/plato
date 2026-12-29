/**
 * Canonical provider contract (D25b). The agent loop speaks ONLY these
 * types; each adapter maps them onto its wire protocol. Keeping the loop
 * provider-blind is what lets Anthropic-native and OpenAI-compatible
 * endpoints share one supervision pipeline.
 */

/** The image types both wire formats accept. Narrow on purpose. */
export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/**
 * A PDF the user attached (2026-11-30). `data` is base64 WITHOUT a `data:`
 * URL prefix — the prefix is a wire detail each adapter spells its own way —
 * and `name` is the file's base name, which the OpenAI-compatible wire needs
 * as `filename`.
 */
export interface DocumentAttachment {
  mime: 'application/pdf';
  /** base64, no `data:` prefix. */
  data: string;
  /** The file's base name, e.g. `spec.pdf`. */
  name: string;
}

export type CanonicalContent =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | {
      /**
       * D49n: an attached image. **User turns only** — a model never sends one
       * back, and an image in an assistant turn is invalid on both wires.
       *
       * `data` is base64 WITHOUT a `data:` URL prefix: the prefix is a wire
       * detail, and each adapter spells it differently. `mime` is the sniffed
       * type, never the file extension.
       *
       * The loop only ever puts these in the OPENING user turn, which keeps them
       * out of `run-started` and therefore out of the transcript. Nothing here
       * may be put on the bus — base64 in an event would write megabytes into
       * the JSONL for every run.
       */
      type: 'image';
      mime: ImageMime;
      data: string;
      /**
       * 2026-12-01 (image round): the sent image's pixel size, when known.
       * The context estimator bills an image by `ceil(w/28) * ceil(h/28)`
       * visual tokens (capped at 4,800), so these are the numbers it needs.
       * Absent means the old flat fallback; adapters ignore them.
       */
      width?: number;
      height?: number;
    }
  | {
      /**
       * 2026-11-30: an attached PDF, sent as the provider's native document.
       * User turns only, like an image, and for the same reason never on the
       * bus. Anthropic takes a `document` block with a base64 source;
       * OpenAI-compatible wires take a `file` content part with a data URL and
       * this `name` as the filename.
       */
      type: 'document';
      mime: 'application/pdf';
      /** base64, no `data:` prefix. */
      data: string;
      /** The file's base name, e.g. `spec.pdf`. */
      name: string;
    };

/** A tool result flowing back to the model inside a user turn. */
export interface ToolResultBlock {
  type: 'tool_result';
  toolUseId: string;
  content: string;
  isError: boolean;
}

export interface CanonicalMessage {
  role: 'user' | 'assistant';
  content: (CanonicalContent | ToolResultBlock)[];
}

export interface CanonicalTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ReasoningConfig {
  effort: 'low' | 'medium' | 'high';
}

export interface TurnUsage {
  /**
   * TOTAL input tokens for the turn — cache reads and cache writes included.
   * Normalised across adapters on purpose: Anthropic reports `input_tokens`
   * net of cache and OpenAI reports `prompt_tokens` gross, so mapping either
   * one straight through would make the context ring and the cost display
   * silently disagree between providers.
   */
  inputTokens: number;
  outputTokens: number;
  /** D49g: input tokens served from the prompt cache, billed at a discount. */
  cacheReadTokens?: number;
  /** D49g: input tokens written into the prompt cache, billed at a premium. */
  cacheWriteTokens?: number;
}

/**
 * Result of a tool call a provider ran while its turn was in flight. Mirrors
 * the tool_result the loop would hand back after completeTurn returns.
 */
export interface ToolInvocationResult {
  /** True when the tool ran (or was answered) without refusal or failure. */
  ok: boolean;
  /** The exact tool-result text the loop would give the model post-turn. */
  output: string;
}

export interface TurnResponse {
  content: CanonicalContent[];
  usage: TurnUsage;
  /**
   * Why the turn ended. 'max_tokens' means the output was truncated by the
   * token cap — callers must not treat such a turn as a complete answer.
   */
  stopReason?: 'stop' | 'max_tokens' | 'tool_use' | 'other';
}

export interface TurnRequest {
  /** Composite ref ('provider:model'); adapters strip their own prefix. */
  model: string;
  system: string;
  messages: CanonicalMessage[];
  tools: CanonicalTool[];
  maxTokens: number;
  reasoning?: ReasoningConfig;
  /**
   * D49g: ask the adapter to mark the STABLE PREFIX (the system prompt and the
   * tool schemas) as cacheable, when the provider has explicit prompt caching.
   * A no-op where caching is automatic (OpenAI) or absent.
   *
   * Only the stable prefix is marked. The conversation is deliberately left
   * out: compaction REPLACES the history, so a history cache would be thrown
   * away and re-written at a premium every time it fired.
   */
  cache?: boolean;
  /**
   * D49hz: a stable key for the run or conversation, used only by providers
   * that need one to turn prompt caching on (Mistral's `prompt_cache_key`).
   * The loop passes the run id while `cache` is on; every other adapter
   * ignores it.
   */
  cacheKey?: string;
  /**
   * D49i: aborts the in-flight request. Without it a cancel could only be
   * honoured at a safe point, so a hung provider call hung the whole run.
   * Adapters pass it to their HTTP layer.
   */
  signal?: AbortSignal;
  /**
   * D49j: receives the turn's text as it comes off the wire. When set the
   * adapter streams; when absent it makes one blocking request. The returned
   * TurnResponse is IDENTICAL either way — streaming changes only WHEN the
   * text is visible, never what it says — so no caller has to branch on it.
   */
  onDelta?: (text: string) => void;
  /**
   * Runs one of Plato's tools through the loop's normal path while the
   * provider is still inside completeTurn. A host-supplied provider whose API
   * runs tools only as a live callback during the request (VS Copilot) needs
   * this; the loop attaches the field only when the provider declares
   * `midTurnTools: true`, so every other provider receives the same request
   * object as before (including structured-clone snapshots). It uses the same
   * permission gate, approval card, tool events, skills/MCP/ask_user/undo
   * capture and cancel signal as a post-turn tool call. Calls are serialized,
   * one at a time.
   *
   * The loop executes `tool_use` blocks returned in TurnResponse after
   * completeTurn resolves and does NOT de-duplicate them: a provider that
   * already ran a call through invokeTool MUST NOT also return that call as a
   * `tool_use` block. It returns only the final answer content.
   *
   * Rejects with an AbortError when the run is cancelled or when a stale turn
   * tries to call after its request has ended.
   */
  invokeTool?: (name: string, args: unknown) => Promise<ToolInvocationResult>;
}

/** One API turn. Instances bind their credentials. */
export interface ChatProvider {
  /**
   * The wire the provider speaks. `copilot` names a host-supplied provider,
   * not a connection: the VS Code host backs it with VS Code's Language Model
   * API (GitHub Copilot), so it has no key and `createProvider` never returns
   * it. The CLI and Visual Studio cannot construct one.
   */
  readonly id: 'anthropic' | 'openai' | 'copilot';
  /**
   * True when completeTurn calls `TurnRequest.invokeTool` during the request
   * (a host-supplied provider that runs tools as a live callback, like VS
   * Copilot). The loop attaches invokeTool only for such providers, so all
   * other requests keep their exact shape.
   */
  readonly midTurnTools?: boolean;
  completeTurn(req: TurnRequest): Promise<TurnResponse>;
}
