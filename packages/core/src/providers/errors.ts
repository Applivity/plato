/**
 * D49d: one error shape for every provider failure.
 *
 * The two adapters surfaced failures differently — the OpenAI-compatible path
 * threw a formatted string, the Anthropic path let the SDK's error escape raw —
 * and the shell then discarded whichever it received and showed a fixed
 * sentence ("Check the API key and network") for a 401, a 429 and a dead socket
 * alike. A typed error keeps the status code available for the retry policy and
 * lets the UI report what actually went wrong.
 */

export class ProviderError extends Error {
  constructor(
    /** HTTP status, or null for a transport failure (DNS, socket, abort). */
    readonly status: number | null,
    /** The provider's own message, already trimmed to a sane length. */
    readonly detail: string,
    /** Which adapter produced it, e.g. 'anthropic'. */
    readonly provider: string,
    /**
     * The provider's own `Retry-After`, in milliseconds, when it sent one. The
     * retry policy prefers this to its own backoff: the provider knows when it
     * will accept work again and guessing wastes an attempt.
     */
    readonly retryAfterMs: number | null = null,
  ) {
    super(ProviderError.describe(status, detail, provider));
    this.name = 'ProviderError';
  }

  private static describe(
    status: number | null,
    detail: string,
    provider: string,
  ): string {
    const head =
      status === null ? `${provider} request failed` : `${provider} HTTP ${status}`;
    return detail.length > 0 ? `${head}: ${detail}` : head;
  }
}

/**
 * 2026-11-30: the sentence a person reads when the model cannot take a PDF.
 *
 * A provider that does not support native documents answers a request that
 * carried one with a 400 whose body is written for an API caller ("Invalid
 * content type", "unknown variant `document`"). The person attached a report
 * and wants to know what to do, so the adapter recognises that rejection and
 * raises THIS message instead; a host that only shows the error text still
 * reads correctly.
 */
export const DOCUMENTS_UNSUPPORTED_SENTENCE =
  'This model cannot read PDFs. Remove the PDF or switch models.';

/**
 * A 4xx rejection of a request that CARRIED a PDF, from a model that cannot
 * read one. Kept a `ProviderError` subclass so the retry policy and every
 * existing caller keep working: status is the provider's, the message is the
 * sentence above.
 */
export class DocumentsUnsupportedError extends ProviderError {
  readonly documentsUnsupported = true as const;
  constructor(status: number | null, detail: string, provider: string) {
    super(status, detail, provider);
    this.name = 'DocumentsUnsupportedError';
    this.message = DOCUMENTS_UNSUPPORTED_SENTENCE;
  }
}

/** True when `e` is the clean "this model cannot read PDFs" rejection. */
export function isDocumentsUnsupported(e: unknown): boolean {
  return e instanceof DocumentsUnsupportedError;
}

/**
 * Does this rejection READ like a refusal of the document itself?
 *
 * Deliberately conservative and only consulted when the request really carried
 * a document: a 400 for an unrelated reason (a bad max_tokens, a malformed
 * tool schema) must keep its own message. The words below are the ones the
 * two wires use for the content part, whichever spelling a proxy chose.
 */
function rejectsDocuments(status: number | null, detail: string): boolean {
  if (status !== 400 && status !== 415 && status !== 422) return false;
  return /(?:document|pdf|file_data|file part|content type|content block)/i.test(detail);
}

/**
 * One place that turns a provider failure into the right typed error, so both
 * adapters agree. `carriedDocuments` is computed by the caller from the
 * request, which is the piece `toProviderError` cannot see.
 */
export function providerFailure(
  status: number | null,
  detail: string,
  provider: string,
  retryAfterMs: number | null,
  carriedDocuments: boolean,
): ProviderError {
  if (carriedDocuments && rejectsDocuments(status, detail)) {
    return new DocumentsUnsupportedError(status, detail, provider);
  }
  return new ProviderError(status, detail, provider, retryAfterMs);
}

/**
 * `Retry-After` is either delta-seconds ("5") or an HTTP-date. Returns
 * milliseconds, or null when the header is absent or unparseable.
 */
export function parseRetryAfter(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const v = raw.trim();
  if (v.length === 0) {
    return null;
  }
  if (/^\d+$/.test(v)) {
    return Number(v) * 1000;
  }
  const when = Date.parse(v);
  return Number.isNaN(when) ? null : Math.max(0, when - Date.now());
}

/** Reads a `Retry-After` off whatever the SDK attached to its error. */
function headerRetryAfter(headers: unknown): number | null {
  if (headers === null || typeof headers !== 'object') {
    return null;
  }
  const get = (headers as { get?: unknown }).get;
  if (typeof get === 'function') {
    return parseRetryAfter(
      (headers as { get: (k: string) => string | null }).get('retry-after'),
    );
  }
  const v = (headers as Record<string, unknown>)['retry-after'];
  return typeof v === 'string' ? parseRetryAfter(v) : null;
}

/** A one-line, user-facing summary of any thrown value. */
export function describeError(e: unknown): string {
  if (e instanceof ProviderError) {
    return e.status === 429
      ? 'Rate limited by the provider. Wait a moment, or switch model.'
      : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

/**
 * Wraps an unknown value thrown by a provider call. The Anthropic SDK throws
 * `APIError` with a numeric `.status`; `fetch` rejects with a TypeError for a
 * transport failure, which has no status. Anything already typed passes through.
 */
export function toProviderError(
  e: unknown,
  provider: string,
  opts: { documents?: boolean } = {},
): ProviderError {
  if (e instanceof ProviderError) {
    return e;
  }
  let status: number | null = null;
  if (typeof e === 'object' && e !== null && 'status' in e) {
    const s = (e as { status: unknown }).status;
    if (typeof s === 'number' && Number.isFinite(s)) {
      status = s;
    }
  }
  const raw = e instanceof Error ? e.message : String(e);
  let retryAfterMs: number | null = null;
  if (typeof e === 'object' && e !== null && 'headers' in e) {
    retryAfterMs = headerRetryAfter((e as { headers: unknown }).headers);
  }
  return providerFailure(
    status,
    raw.slice(0, 300),
    provider,
    retryAfterMs,
    opts.documents === true,
  );
}
