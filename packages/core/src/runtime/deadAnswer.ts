/**
 * D49jc (2026-12-30): the dead-answer guard.
 *
 * Real runs on 2026-12-30 ended "complete" on a text-only reply that repeated
 * one line ("Let me read." up to 74 times) and made no tool call, and one run
 * wrote a raw tool call (`<invoke name="shell">…`) as answer text. A reply
 * like that is not an answer: the model is trying to keep working, but its
 * tool call never became a call. StuckWatch cannot see it — it counts repeated
 * tool CALLS, and these runs make none.
 *
 * `detectDeadAnswer` is pure and model-free: the same text always gives the
 * same verdict. The thresholds were tuned against the 79 real run records of
 * 2026-12-16 to 2026-12-30 (raw/1cd76c97): all 12 dead replies are flagged
 * (11 by repetition, the 17:05 markup reply by the markup check) and none of
 * the working runs' final answers or the plain text-only answers are.
 *
 * Lines that are not prose do not count as chant lines: a line inside a code
 * block (` ```ts `, `}`, `| col |`) can repeat legitimately in a real answer,
 * and working runs in the corpus repeat fences up to 6 times. Only a line
 * that contains a letter and is not a code fence or a table row is counted.
 */
import type { DeadAnswerKind } from './deadAnswerCopy.js';

export type { DeadAnswerKind } from './deadAnswerCopy.js';

export interface DeadAnswerVerdict {
  kind: DeadAnswerKind;
  /** `repeat`: the prose line that repeated most. `markup`: the marker found. */
  detail: string;
  /** `repeat` only: how many times that line appeared. */
  count?: number;
}

/** A prose line longer than this is a paragraph, not a chant line. */
export const REPEAT_LINE_MAX_CHARS = 80;
/** A short prose line repeated this many times can trip with the share rule. */
export const REPEAT_SHORT_MIN = 5;
/**
 * Repeated short prose lines must be more than this share of the reply's
 * non-empty lines. Calibrated on the corpus: the dead replies measure 0.27 to
 * 0.70, and the closest plain reply (a real answer with three repeated lines)
 * measures 0.11. A long ordinary answer that happens to repeat one short line
 * five times stays far below it.
 */
export const REPEAT_SHARE_MIN = 0.25;
/** Any single prose line repeated this many times trips on its own. */
export const REPEAT_ANY_MIN = 8;

/**
 * Raw tool-call markup that must never be an answer: the model wrote the call
 * as text, so nothing ran. Compared case-insensitively.
 */
export const MARKUP_MARKERS: readonly string[] = [
  '<invoke',
  '</invoke>',
  '<parameter name=',
  '<tool_call>',
  '<function=',
  '<|tool_call',
];

function isProseLine(line: string): boolean {
  if (!/\p{L}/u.test(line)) return false;
  if (line.startsWith('```') || line.startsWith('~~~') || line.startsWith('|')) return false;
  return true;
}

/**
 * Returns why a text-only reply is degenerate, or null for an ordinary reply.
 *
 * Markup first: a raw `<invoke …>` reply is flagged whatever its line counts.
 * Repetition then: the reply trips when any single prose line appears 8 or
 * more times, or when a short (≤ 80 chars) prose line appears 5 or more times
 * and short lines that repeat (2 or more times) make up more than a quarter of
 * the reply's non-empty lines.
 */
export function detectDeadAnswer(text: string): DeadAnswerVerdict | null {
  const lower = text.toLowerCase();
  for (const marker of MARKUP_MARKERS) {
    if (lower.includes(marker)) return { kind: 'markup', detail: marker };
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return null;
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (!isProseLine(line)) continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  let maxAny = 0;
  let maxAnyLine = '';
  let maxShort = 0;
  let maxShortLine = '';
  let repeatedShort = 0;
  for (const [line, count] of counts) {
    if (count > maxAny) {
      maxAny = count;
      maxAnyLine = line;
    }
    if (line.length <= REPEAT_LINE_MAX_CHARS) {
      if (count > maxShort) {
        maxShort = count;
        maxShortLine = line;
      }
      if (count >= 2) repeatedShort += count;
    }
  }
  if (maxAny >= REPEAT_ANY_MIN) {
    return { kind: 'repeat', detail: maxAnyLine, count: maxAny };
  }
  if (maxShort >= REPEAT_SHORT_MIN && repeatedShort / lines.length > REPEAT_SHARE_MIN) {
    return { kind: 'repeat', detail: maxShortLine, count: maxShort };
  }
  return null;
}
