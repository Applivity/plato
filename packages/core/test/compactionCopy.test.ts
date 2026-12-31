import { describe, expect, it } from 'vitest';
import {
  compactedTranscriptLine,
  fmtTokens,
} from '../src/runtime/compactionCopy.js';

/**
 * A field run read "(summary used 13 tok tokens)": `fmtTokens` ends in "tok"
 * and the sentence appended the word again. The unit and the sentence are one
 * module so this cannot come back.
 */
describe('compaction copy', () => {
  it('the token unit carries its own "tok"', () => {
    expect(fmtTokens(13)).toBe('13 tok');
    expect(fmtTokens(13_000)).toBe('13.0k tok');
  });

  it('uses k under a million and M from there on (D49kt)', () => {
    expect(fmtTokens(0)).toBe('0 tok');
    expect(fmtTokens(999)).toBe('999 tok');
    expect(fmtTokens(1_000)).toBe('1.0k tok');
    expect(fmtTokens(18_948)).toBe('18.9k tok');
    expect(fmtTokens(211_100)).toBe('211.1k tok');
    expect(fmtTokens(999_949)).toBe('999.9k tok');
    // Boundary: no "1000.0k" after rounding.
    expect(fmtTokens(999_950)).toBe('1.0M tok');
    expect(fmtTokens(1_000_000)).toBe('1.0M tok');
    expect(fmtTokens(1_234_567)).toBe('1.2M tok');
  });

  it('the compacted line names the unit exactly once', () => {
    const line = compactedTranscriptLine({
      mode: 'auto',
      beforeTokens: 13_000,
      afterTokens: 3_000,
      summaryTokens: 13,
    });
    expect(line).toBe(
      '[plato] context compacted (auto) — 13.0k tok → 3.0k tok'
        + ' (summary used 13 tok)',
    );
    expect(line).not.toMatch(/tok\s+tok/);
    expect(line).not.toMatch(/tok tokens/);
  });
});
