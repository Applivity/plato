/**
 * SEARCH/REPLACE diff engine (D22b). Exact match, single location,
 * idempotent re-apply. Pure string logic; no filesystem access.
 */
export interface DiffBlock {
  search: string;
  replace: string;
  /**
   * D49l: replace EVERY occurrence rather than requiring exactly one. Off by
   * default, because the ambiguity error is the safety feature — renaming a
   * symbol used five times is the case this exists for, and it has to be asked
   * for explicitly.
   */
  replaceAll?: boolean;
}

export interface ApplyOutcome {
  content: string;
  applied: number;
  noop: number;
  /**
   * D49cd: blocks whose SEARCH and REPLACE are identical. They are not edits —
   * nothing changes — and counting them as applied is how a model was told
   * "success" three times for a file it never touched.
   */
  unchanged: number;
}

/**
 * Parses the model's `diffs` array into blocks. Throws with a plain reason so
 * both `apply_diff` and `apply_patch` reject malformed input identically.
 */
export function parseDiffBlocks(raw: unknown): DiffBlock[] {
  if (!Array.isArray(raw)) {
    throw new Error('diffs must be an array');
  }
  const blocks: DiffBlock[] = [];
  for (const d of raw) {
    const rec = d as unknown as Record<string, unknown>;
    if (
      typeof d === 'object' &&
      d !== null &&
      typeof rec['search'] === 'string' &&
      typeof rec['replace'] === 'string'
    ) {
      blocks.push({
        search: rec['search'],
        replace: rec['replace'],
        ...(rec['replace_all'] === true ? { replaceAll: true } : {}),
      });
    } else {
      throw new Error('each diff needs string search and replace');
    }
  }
  return blocks;
}

type LineEnding = '\n' | '\r\n';

/**
 * D49hw: the line-ending convention of a text. Only CRLF and LF are counted;
 * in a mixed text the majority wins, and a tie goes to the first break. Null
 * when the text has no line break to match.
 */
function contentLineEnding(text: string): LineEnding | null {
  let crlf = 0;
  let lf = 0;
  let first: LineEnding | null = null;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) !== 10) continue;
    const eol: LineEnding = i > 0 && text.charCodeAt(i - 1) === 13 ? '\r\n' : '\n';
    if (eol === '\r\n') crlf += 1;
    else lf += 1;
    if (first === null) first = eol;
  }
  if (first === null) return null;
  if (crlf === lf) return first;
  return crlf > lf ? '\r\n' : '\n';
}

/** Converts every CRLF or LF break in `text` to `eol`. */
function withLineEnding(text: string, eol: LineEnding): string {
  return text.replace(/\r?\n/g, eol);
}

function lineEndingLabel(eol: LineEnding): string {
  return eol === '\r\n' ? 'CRLF' : 'LF';
}

/** Names the breaks the search block itself uses, for the miss hint. */
function searchLineEndingLabel(search: string): string {
  const crlf = search.includes('\r\n');
  const lf = search.replace(/\r\n/g, '').includes('\n');
  if (crlf && lf) return 'mixed CRLF and LF';
  return crlf ? 'CRLF' : 'LF';
}

/**
 * Applies blocks in order. Each SEARCH must occur exactly once; if it is
 * absent but REPLACE is already present, the block counts as a no-op
 * (idempotence). Anything ambiguous throws with a plain reason.
 *
 * D49hw: an exact SEARCH is tried first and behaves as it always has. Only
 * when it is not found is the block converted to the file's own line-ending
 * convention and tried again — a model builds a multi-line block with LF from
 * what read_file showed of a CRLF file (and the reverse). The REPLACE is
 * converted too, so inserted lines carry the file's endings instead of mixing
 * two conventions.
 */
export function applyBlocks(
  content: string,
  blocks: DiffBlock[],
): ApplyOutcome {
  let next = content;
  let applied = 0;
  let noop = 0;
  let unchanged = 0;
  for (const b of blocks) {
    if (b.search.length === 0) {
      throw new Error('empty SEARCH block');
    }
    // D49cd: an identical block is a change that changes nothing. Reporting it
    // as applied is a false success, which is what kept a real run looping.
    if (b.search === b.replace) {
      unchanged += 1;
      continue;
    }
    const first = next.indexOf(b.search);
    if (first !== -1) {
      if (b.replaceAll) {
        // split/join, NOT String.replace: in a replacement string `$&`, `$1` and
        // `$$` are substitution patterns, so `.replace()` would silently mangle
        // any replacement that legitimately contains them — a real hazard for
        // code that touches shell variables or regexes.
        next = next.split(b.search).join(b.replace);

        applied += 1;
        continue;
      }
      const second = next.indexOf(b.search, first + b.search.length);
      if (second !== -1) {
        throw new Error('SEARCH matches more than one location');
      }
      next = next.slice(0, first) + b.replace + next.slice(first + b.search.length);
      applied += 1;
      continue;
    }
    if (next.includes(b.replace)) {
      noop += 1;
      continue;
    }
    const fileEol = contentLineEnding(next);
    if (fileEol !== null) {
      const search = withLineEnding(b.search, fileEol);
      if (search !== b.search) {
        const replace = withLineEnding(b.replace, fileEol);
        const at = next.indexOf(search);
        if (at !== -1) {
          if (b.replaceAll) {
            // split/join for the same reason as the exact path above.
            next = next.split(search).join(replace);
            applied += 1;
            continue;
          }
          if (next.indexOf(search, at + search.length) !== -1) {
            throw new Error('SEARCH matches more than one location');
          }
          next = next.slice(0, at) + replace + next.slice(at + search.length);
          applied += 1;
          continue;
        }
        if (next.includes(replace)) {
          noop += 1;
          continue;
        }
        throw new Error(
          `SEARCH not found (the file uses ${lineEndingLabel(fileEol)} line endings; the search block uses ${searchLineEndingLabel(b.search)})`,
        );
      }
    }
    throw new Error('SEARCH not found');
  }
  return { content: next, applied, noop, unchanged };
}

/** Builds a unified-style diff preview (used by the approval UI). */
export function previewDiff(before: string, after: string): string {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const lines: string[] = [];
  const max = Math.max(beforeLines.length, afterLines.length);
  for (let i = 0; i < max; i++) {
    const b = beforeLines[i];
    const a = afterLines[i];
    if (b !== a) {
      if (b !== undefined) lines.push(`- ${b}`);
      if (a !== undefined) lines.push(`+ ${a}`);
    } else {
      lines.push(`  ${b ?? ''}`);
    }
  }
  return lines.join('\n');
}
