import { describe, expect, it } from 'vitest';
import {
  detectDeadAnswer,
  MARKUP_MARKERS,
  REPEAT_ANY_MIN,
  REPEAT_LINE_MAX_CHARS,
  REPEAT_SHORT_MIN,
} from '../src/runtime/deadAnswer.js';
import {
  deadAnswerNudge,
  deadAnswerStopNote,
} from '../src/runtime/deadAnswerCopy.js';

/**
 * D49jc (2026-12-30): the dead-answer detector, calibrated on the 79 real run
 * records of 2026-12-16 to 2026-12-30.
 *
 * Measured over the final answer of every record:
 *  - the 11 repeated-line dead replies have a short line repeated 5 to 74
 *    times, and repeated short lines are 27% to 70% of the non-empty lines;
 *  - no working run's final answer, and no plain text-only answer, has any
 *    prose line repeated more than 3 times (the closest: "Let me check." x3
 *    in the 17:30 answer, "Let me list the folder." x3 in the 16:46 answer).
 *    Code fences repeat up to 6 times and are not prose lines.
 *  - the 17:05 reply (raw `<invoke name="shell">` text) has only 14 lines and
 *    is caught by the markup check, not by repetition.
 *
 * The tests below use short texts with the same counts, not the founder's
 * private run text.
 */

/** n short chant lines, then m long answer lines. */
function chant(): string[] {
  return [
    'Let me read.',
    'Let me read.',
    'Let me read.',
    'Let me read.',
    'Let me read.',
    'Let me grep.',
    'Let me grep.',
    'Let me grep.',
    'Let me grep.',
    'Let me read it.',
    'Let me read it.',
    'Let me read the file.',
    'Let me read the file.',
    'Let me grep for the newest ids.',
    'Let me grep for the newest ids.',
    'Let me read it once.',
    'Let me read it once.',
  ];
}

function longLines(n: number): string[] {
  return Array.from(
    { length: n },
    (_, i) =>
      `This is a real answer paragraph number ${i + 1} that explains what was found in the code with enough words to pass the short-line limit.`,
  );
}

describe('detectDeadAnswer — repeated-line loop (D49jc)', () => {
  it('flags a short line repeated many times (the 17:28 shape: one line x13)', () => {
    const text = Array.from({ length: 13 }, () => 'Let me check.').join('\n\n');
    const v = detectDeadAnswer(text);
    expect(v).toEqual({ kind: 'repeat', detail: 'Let me check.', count: 13 });
  });

  it('flags exactly 8 repeats of one line on its own (16:45 and 16:56: x8)', () => {
    for (const line of ['Let me list the folder.', 'Let me write it.']) {
      const text = Array.from({ length: 8 }, () => line).join('\n\n');
      expect(detectDeadAnswer(text)).toEqual({ kind: 'repeat', detail: line, count: 8 });
    }
    // Seven repeats in a long reply is not a dead answer.
    const seven = [...Array.from({ length: 7 }, () => 'Let me write it.'), ...longLines(30)].join('\n\n');
    expect(detectDeadAnswer(seven)).toBeNull();
  });

  it('flags the 17:25 shape: x5 and x4 in a reply that is a third repeats', () => {
    // 50 lines: 17 repeated short lines (x5, x4, x2, x2, x2, x2) + 10 single
    // short lines + 23 long answer lines. Share 17/50 = 0.34, max 5.
    const text = [...chant(), ...Array.from({ length: 10 }, (_, i) => `Let me look at thing ${i}.`), ...longLines(23)].join(
      '\n\n',
    );
    expect(detectDeadAnswer(text)).toEqual({ kind: 'repeat', detail: 'Let me read.', count: 5 });
  });

  it('does not flag the 17:30 shape: x3 repeats before a real answer', () => {
    const text = [
      'The listing still ends at 26070 — nothing newer is in the file. Let me check whether the fetch actually replaced it this time.',
      'Let me check the file timestamp and the MR head.',
      'Let me check the files.',
      'The fetch is still writing the old content. Let me check when these files were last written.',
      'Let me check the timestamps and the sha.',
      'Let me check.',
      'Let me check.',
      'Let me check.',
      'Let me stop. Let me reason from it instead of calling the shell again.',
      ...longLines(19),
    ].join('\n\n');
    expect(detectDeadAnswer(text)).toBeNull();
  });

  it('does not flag the 16:46 shape: x3 repeats before a real answer', () => {
    const text = [
      'Let me diagnose properly instead of guessing.',
      'Let me run a few simple commands.',
      'Let me look at the folder.',
      'Let me list the folder.',
      'Let me list the folder.',
      'Let me list the folder.',
      ...longLines(30),
    ].join('\n\n');
    expect(detectDeadAnswer(text)).toBeNull();
  });

  it('does not flag a short line repeated 5 times in a long ordinary answer', () => {
    // Max is 5, but the repeats are 5 of 65 lines (share 0.08): a normal answer
    // that happens to repeat one short line, e.g. a status line.
    const text = [...Array.from({ length: 5 }, () => 'All checks passed.'), ...longLines(60)].join('\n\n');
    expect(detectDeadAnswer(text)).toBeNull();
  });

  it('counts only prose lines: code fences, table rows and punctuation never trip it', () => {
    // Working final answers in the corpus repeat ```ts x5, ``` x6 and table
    // separators; none of those is a chant line.
    const fenced = [
      '```ts',
      ...longLines(2),
      '```',
      '```ts',
      ...longLines(2),
      '```',
      ...Array.from({ length: 10 }, () => '```'),
      ...Array.from({ length: 10 }, () => '}'),
      ...Array.from({ length: 10 }, () => '|---|---|'),
      ...longLines(20),
    ].join('\n');
    expect(detectDeadAnswer(fenced)).toBeNull();
  });

  it('flags a long line repeated 8 times even though it is not a short line', () => {
    const long = 'This single sentence is longer than eighty characters so the short-line rule does not apply to it at all.';
    expect(long.length).toBeGreaterThan(REPEAT_LINE_MAX_CHARS);
    const text = Array.from({ length: REPEAT_ANY_MIN }, () => long).join('\n');
    expect(detectDeadAnswer(text)).toEqual({ kind: 'repeat', detail: long, count: 8 });
  });

  it('leaves an ordinary answer, an empty reply and a single short line alone', () => {
    expect(detectDeadAnswer('')).toBeNull();
    expect(detectDeadAnswer('Done.')).toBeNull();
    expect(detectDeadAnswer('Let me read.\nLet me read.')).toBeNull();
    expect(
      detectDeadAnswer(
        ['## Summary', 'I changed two files and ran the tests.', '- `a.ts`: fixed the null check', '```ts', 'const x = 1;', '```'].join('\n'),
      ),
    ).toBeNull();
  });

  it('exports the calibrated thresholds it promises', () => {
    expect(REPEAT_SHORT_MIN).toBe(5);
    expect(REPEAT_ANY_MIN).toBe(8);
    expect(REPEAT_LINE_MAX_CHARS).toBe(80);
  });
});

describe('detectDeadAnswer — raw tool-call markup (D49jc)', () => {
  it('flags the 17:05 reply: a raw <invoke> tool call written as answer text', () => {
    const text = [
      'Let me check what is untracked.',
      'Let me check the status.',
      'Let me check git status.',
      'I need to stop and just check git status.',
      '<invoke name="shell">',
      '<parameter name="command">powershell -NoProfile -Command "git status --porcelain"</parameter>',
      '</invoke>',
    ].join('\n\n');
    expect(detectDeadAnswer(text)).toEqual({ kind: 'markup', detail: '<invoke' });
  });

  it('flags each listed marker, in any case', () => {
    for (const marker of MARKUP_MARKERS) {
      const text = `Here is the call:\n${marker.toUpperCase()} x`;
      const v = detectDeadAnswer(text);
      expect(v?.kind).toBe('markup');
      expect(v?.detail).toBe(marker);
    }
    expect(detectDeadAnswer('text <|TOOL_CALL> more')).toEqual({
      kind: 'markup',
      detail: '<|tool_call',
    });
  });

  it('does not flag ordinary prose that mentions a tool by name', () => {
    expect(detectDeadAnswer('I used the shell tool to run git status, then read the output.')).toBeNull();
    expect(detectDeadAnswer('The tool_call field in the provider response was empty.')).toBeNull();
  });
});

describe('dead-answer copy (D49jc)', () => {
  it('gives the model one plain nudge for each kind', () => {
    expect(deadAnswerNudge('repeat')).toBe(
      '[plato] Your last reply repeated itself and did not call a tool. Do not repeat it. Call a tool now and continue the task.',
    );
    expect(deadAnswerNudge('markup')).toBe(
      '[plato] Your last reply contained tool-call text instead of a tool call. It was not run. Call the tool now and continue the task.',
    );
  });

  it('gives the user a closing line that names what happened and what to do', () => {
    expect(deadAnswerStopNote('repeat')).toBe(
      'Stopped — the reply repeated itself and made no tool call. Nothing was lost — tell Plato what to do differently, or rephrase your request.',
    );
    expect(deadAnswerStopNote('markup')).toBe(
      'Stopped — the reply wrote a tool call as text instead of making the call. Nothing was lost — tell Plato what to do differently, or rephrase your request.',
    );
  });
});
