/**
 * The transcript line for an in-run compaction, and the token unit it uses.
 *
 * They live together because a field run read "(summary used 13 tok tokens)":
 * `fmtTokens` already ends in "tok", and the sentence appended the word again.
 * One definition, one sentence, one test — the two cannot drift apart again.
 */
/**
 * D49kt: k under a million, M from there on. The M threshold is 999,950 so the
 * k form never prints "1000.0k" after rounding.
 */
const MILLION_THRESHOLD = 999_950;

export function fmtTokens(n: number): string {
  if (n >= MILLION_THRESHOLD) return `${(n / 1_000_000).toFixed(1)}M tok`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k tok`;
  return `${n} tok`;
}

export interface CompactedFacts {
  mode: string;
  beforeTokens: number;
  afterTokens: number;
  summaryTokens: number;
}

/** The row the chat shows when the run compacted its own context (D37a). */
export function compactedTranscriptLine(e: CompactedFacts): string {
  return `[plato] context compacted (${e.mode}) — `
    + `${fmtTokens(e.beforeTokens)} → ${fmtTokens(e.afterTokens)}`
    + ` (summary used ${fmtTokens(e.summaryTokens)})`;
}
