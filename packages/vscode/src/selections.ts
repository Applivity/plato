/**
 * A selection staged from the editor for the next message (2026-12-07).
 *
 * The excerpt is captured when the user asks for it — the text they can see —
 * and that snapshot is what the payload carries. A send-time re-read by line
 * range could quietly send different lines after an edit; the chip promised an
 * excerpt, not a moving window. The path is display/log only for files outside
 * the workspace, where the label is the base name.
 */
export interface PendingSelection {
  /** Stable id: the chip's removal key, never the path (a file may have two). */
  id: string;
  /** Absolute path, used for the payload entry and the secret re-check. */
  path: string;
  /** What the chip and the attachment block show: file and line range. */
  label: string;
  startLine: number;
  endLine: number;
  /** The selection as it was when added. */
  body: string;
}

/**
 * The one label shape both the chip and the model block use:
 * `src/foo.ts:12-20 (9 lines)` or `src/foo.ts:12 (1 line)`.
 */
export function selectionLabel(
  file: string,
  startLine: number,
  endLine: number,
): string {
  const lines = endLine - startLine + 1;
  const range =
    startLine === endLine ? String(startLine) : startLine + '-' + endLine;
  return file + ':' + range + ' (' + lines + (lines === 1 ? ' line)' : ' lines)');
}

/**
 * The line range a selection really covers. A selection that stops at column 0
 * of the next line does not include that line — counting it would claim a line
 * the user never selected.
 */
export function selectedLineRange(
  startLine: number,
  endLine: number,
  endCharacter: number,
): { startLine: number; endLine: number } {
  const realEnd =
    endCharacter === 0 && endLine > startLine ? endLine - 1 : endLine;
  return { startLine, endLine: realEnd };
}

/**
 * The send-time gate (2026-12-07): a selection added while its file was
 * allowed must not travel after the file joins the secret deny-list. Only the
 * path is re-checked — the body is already the snapshot the user saw.
 */
export function selectionAllowedAtSend(
  sel: PendingSelection,
  isSecret: (path: string) => boolean,
): boolean {
  return sel.body.length > 0 && !isSecret(sel.path);
}

/** A quoted chat excerpt, as data on the message (2026-12-07). */
export interface PendingQuote {
  /** "Plato", "You", or a session's display name. */
  from: string;
  /** The moment it was said, as the row showed it. Data only. */
  at?: string;
  text: string;
  shortened?: boolean;
}

/** Keeps only usable quotes: a string author and text, at most twenty. */
export function normaliseQuotes(raw: unknown): PendingQuote[] {
  if (!Array.isArray(raw)) return [];
  const out: PendingQuote[] = [];
  for (const item of raw.slice(0, 20)) {
    if (item === null || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const text = typeof q['text'] === 'string' ? q['text'] : '';
    if (text.length === 0) continue;
    const from = typeof q['from'] === 'string' && q['from'].length > 0 ? q['from'] : 'Plato';
    const at = typeof q['at'] === 'string' && q['at'].length > 0 ? q['at'] : undefined;
    out.push({ from, text, shortened: q['shortened'] === true, ...(at === undefined ? {} : { at }) });
  }
  return out;
}

/** The model's plain form: an author label, then "> " lines. */
export function quoteBlockForModel(quotes: PendingQuote[]): string {
  let out = '';
  for (const q of quotes) {
    out += '[quoted from ' + q.from + ']\n';
    for (const line of q.text.split('\r\n').join('\n').split('\n')) {
      out += '> ' + line + '\n';
    }
    if (q.shortened === true) out += '> \u2026 [quote shortened]\n';
    out += '\n';
  }
  return out;
}

/**
 * Hold a chip until the page says ready (2026-12-07). Returns true when it was
 * queued; false means the caller posts it now. The first-use path — the editor
 * command opening a closed chat — is exactly the window this covers.
 */
export function holdChipPost(
  held: Record<string, unknown>[],
  pageReady: boolean,
  message: Record<string, unknown>,
): boolean {
  if (pageReady) return false;
  held.push(message);
  return true;
}

/**
 * Drop a held chip by id. A removal that arrives before the page was ready
 * must not resurrect when the queue flushes.
 */
export function dropHeldChip(
  held: Record<string, unknown>[],
  id: string,
): Record<string, unknown>[] {
  return held.filter(
    (m) => !(m['type'] === 'attach-selection' && m['id'] === id),
  );
}

/** Empty the held-chip queue (New Chat and a host clear both use it). */
export function clearHeldChips(held: Record<string, unknown>[]): void {
  held.length = 0;
}
