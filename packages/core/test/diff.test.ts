import { describe, expect, it } from 'vitest';
import { applyBlocks, previewDiff } from '../src/tools/diff.js';

describe('applyBlocks', () => {
  it('applies a simple replacement', () => {
    const out = applyBlocks('hello world', [
      { search: 'world', replace: 'plato' },
    ]);
    expect(out.content).toBe('hello plato');
    expect(out.applied).toBe(1);
  });

  it('is idempotent: re-applying an applied change is a no-op', () => {
    const original = 'int x = 0;';
    const blocks = [{ search: 'int x = 0;', replace: 'int x = 1;' }];
    const once = applyBlocks(original, blocks);
    expect(once.applied).toBe(1);
    const twice = applyBlocks(once.content, blocks);
    expect(twice.applied).toBe(0);
    expect(twice.noop).toBe(1);
    expect(twice.content).toBe(once.content);
  });

  it('rejects ambiguous SEARCH (multiple matches)', () => {
    expect(() =>
      applyBlocks('a a a', [{ search: 'a', replace: 'b' }]),
    ).toThrow('more than one');
  });

  it('rejects missing SEARCH when REPLACE is not present either', () => {
    expect(() =>
      applyBlocks('abc', [{ search: 'zzz', replace: 'yyy' }]),
    ).toThrow('SEARCH not found');
  });

  it('rejects empty SEARCH', () => {
    expect(() => applyBlocks('abc', [{ search: '', replace: 'x' }])).toThrow(
      'empty SEARCH',
    );
  });

  /**
   * A real run hit this: SEARCH and REPLACE were identical, the engine counted
   * the block as applied, and the caller reported success for a file that never
   * changed. An identical block is not an edit; it must not be counted as one.
   */
  it('counts an identical SEARCH and REPLACE as unchanged, never applied', () => {
    const out = applyBlocks('const x = 1;', [
      { search: 'const x = 1;', replace: 'const x = 1;' },
    ]);
    expect(out.applied).toBe(0);
    expect(out.unchanged).toBe(1);
    expect(out.content).toBe('const x = 1;');
  });

  it('keeps a genuine block alongside an identical one', () => {
    const out = applyBlocks('a b', [
      { search: 'a', replace: 'a' },
      { search: 'b', replace: 'c' },
    ]);
    expect(out.applied).toBe(1);
    expect(out.unchanged).toBe(1);
    expect(out.content).toBe('a c');
  });

  it('applies multiple blocks in order', () => {
    const out = applyBlocks('one two three', [
      { search: 'two', replace: 'TWO' },
      { search: 'three', replace: 'THREE' },
    ]);
    expect(out.content).toBe('one TWO THREE');
    expect(out.applied).toBe(2);
  });
});

describe('line-ending aware matching (D49hw)', () => {
  const hasBareLf = (s: string): boolean => s.replace(/\r\n/g, '').includes('\n');

  it('applies an LF block to a CRLF file and leaves no bare LF in the result', () => {
    const out = applyBlocks('a\r\nb\r\nc\r\n', [
      { search: 'b\nc', replace: 'B\nC' },
    ]);
    expect(out.applied).toBe(1);
    expect(out.noop).toBe(0);
    expect(out.content).toBe('a\r\nB\r\nC\r\n');
    expect(hasBareLf(out.content)).toBe(false);
  });

  it('applies a CRLF block to an LF file and leaves no CRLF in the result', () => {
    const out = applyBlocks('a\nb\nc\n', [
      { search: 'b\r\nc', replace: 'B\r\nC' },
    ]);
    expect(out.applied).toBe(1);
    expect(out.content).toBe('a\nB\nC\n');
    expect(out.content).not.toContain('\r');
  });

  it('an exact match still wins, unchanged — its replace is not converted', () => {
    // The LF search occurs exactly once even though the file also has CRLF.
    const out = applyBlocks('x\ny\r\nz', [{ search: 'x\ny', replace: 'R\nS' }]);
    expect(out.applied).toBe(1);
    expect(out.content).toBe('R\nS\r\nz');
  });

  it('throws the ambiguity error when the converted search matches twice', () => {
    expect(() =>
      applyBlocks('a\r\nb\r\nmid\r\na\r\nb\r\n', [
        { search: 'a\nb', replace: 'c' },
      ]),
    ).toThrow('SEARCH matches more than one location');
  });

  it('replace_all replaces every converted match', () => {
    const out = applyBlocks('a\r\nb\r\nx\r\na\r\nb\r\n', [
      { search: 'a\nb', replace: 'a\nB', replaceAll: true },
    ]);
    expect(out.applied).toBe(1);
    expect(out.content).toBe('a\r\nB\r\nx\r\na\r\nB\r\n');
  });

  it('re-applying the same LF block to the CRLF file is a no-op', () => {
    const blocks = [{ search: 'b\nc', replace: 'B\nC' }];
    const once = applyBlocks('a\r\nb\r\nc\r\n', blocks);
    expect(once.applied).toBe(1);
    const twice = applyBlocks(once.content, blocks);
    expect(twice.applied).toBe(0);
    expect(twice.noop).toBe(1);
    expect(twice.content).toBe(once.content);
  });

  it('a genuine miss in a CRLF file names the CRLF/LF mismatch', () => {
    expect(() =>
      applyBlocks('a\r\nb\r\nc\r\n', [{ search: 'zz\nqq', replace: 'r\ns' }]),
    ).toThrow('SEARCH not found (the file uses CRLF line endings; the search block uses LF)');
  });

  it('a genuine miss in an LF file names the LF/CRLF mismatch', () => {
    expect(() =>
      applyBlocks('a\nb\nc\n', [{ search: 'zz\r\nqq', replace: 'r\r\ns' }]),
    ).toThrow('SEARCH not found (the file uses LF line endings; the search block uses CRLF)');
  });

  it('a mixed search block is named as mixed in the hint', () => {
    expect(() =>
      applyBlocks('a\r\nb\r\n', [{ search: 'zz\nqq\r\nww', replace: 'r' }]),
    ).toThrow('SEARCH not found (the file uses CRLF line endings; the search block uses mixed CRLF and LF)');
  });

  it('single-line search is unaffected', () => {
    const out = applyBlocks('a\r\nb\r\n', [{ search: 'b', replace: 'B' }]);
    expect(out.content).toBe('a\r\nB\r\n');
    let message = '';
    try {
      applyBlocks('a\r\nb\r\n', [{ search: 'zz', replace: 'yy' }]);
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toBe('SEARCH not found');
  });

  it('content with no line break has no fallback', () => {
    let message = '';
    try {
      applyBlocks('abc', [{ search: 'a\r\nb', replace: 'x' }]);
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toBe('SEARCH not found');
  });

  it('a mixed file uses the majority convention', () => {
    const out = applyBlocks('a\r\nb\r\nc\nd\r\ne\r\n', [
      { search: 'a\nb', replace: 'A\nB' },
    ]);
    expect(out.applied).toBe(1);
    expect(out.content).toBe('A\r\nB\r\nc\nd\r\ne\r\n');
  });

  it('a tied mixed file goes to the first line break in the file', () => {
    const out = applyBlocks('a\r\nb\nc', [{ search: 'a\nb', replace: 'A\nB' }]);
    expect(out.applied).toBe(1);
    expect(out.content).toBe('A\r\nB\nc');
  });
});

describe('previewDiff', () => {
  it('marks changed lines and keeps context', () => {
    const d = previewDiff('a\nb\nc', 'a\nB\nc');
    expect(d).toContain('- b');
    expect(d).toContain('+ B');
    expect(d).toContain('  a');
  });
});
