import { renderToString } from 'ink';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { CardView, RowView, WORKING_PANEL_LINES, WorkingNotesPanel } from '../src/tui/App.js';
import type { Row } from '../src/session.js';

const COLUMNS = 60;

/** The drawn lines of one row, with the blank margin row above it dropped. */
function draw(row: Omit<Row, 'id'>): string[] {
  const out = renderToString(createElement(RowView, { row: { id: 1, ...row }, columns: COLUMNS }), {
    columns: COLUMNS,
  });
  return out.split('\n').filter((line) => line.trim().length > 0);
}

describe('a turn in the transcript', () => {
  // Over 80 characters, so at 60 columns the turn cannot fit on one line.
  const long =
    'ok now again share the summary of what changes are necessary step by step, no code change yet please';

  it('hangs a wrapped turn under its own text, not at the column of a tool line', () => {
    const lines = draw({ kind: 'user', text: long });
    expect(lines.length).toBeGreaterThan(1);
    // The glyph opens the first line, and the text begins at column 2.
    expect(lines[0]?.startsWith('› ')).toBe(true);
    expect(lines[0]?.slice(2).startsWith('ok now again')).toBe(true);
    // Each continuation begins at the text's own column: at column 0 it would
    // read as a bare tool line.
    for (const line of lines.slice(1)) {
      expect(line.startsWith('  ')).toBe(true);
      expect(line.startsWith('›')).toBe(false);
    }
    // Nothing overflows the terminal.
    expect(lines.every((line) => [...line].length <= COLUMNS)).toBe(true);
  });

  it('draws the approval card as core\'s situation, not the tool\'s name', () => {
    const out = renderToString(
      createElement(CardView, {
        card: {
          kind: 'approval',
          tool: 'write_file',
          heading: 'Let Plato write note.txt?',
          options: ['No', 'Yes'],
          selected: 0,
        },
        columns: COLUMNS,
      }),
      { columns: COLUMNS },
    );
    expect(out).toContain('Let Plato write note.txt?');
    expect(out).not.toContain('Allow write_file');
    expect(out).not.toContain('write_file');
  });

  it('leaves the other kinds at column 0', () => {
    const tool = draw({ kind: 'tool', text: '● shell · ls' });
    expect(tool[0]?.startsWith('●')).toBe(true);

    const answer = draw({ kind: 'assistant', text: 'a reply that is short' });
    expect(answer[0]?.startsWith('│')).toBe(true);
  });

  it('draws the hook consent card with its caution, foot and options (Box 3)', () => {
    const out = renderToString(
      createElement(CardView, {
        card: {
          kind: 'hook-consent',
          skill: 'guard',
          body: 'The skill "guard" wants to run these commands by itself while it works:',
          lines: ['Before a tool call · exit 2'],
          options: ['Allow this time', 'Allow for this session', 'Do not run them'],
          selected: 0,
        },
        columns: 90,
        rows: 40,
      }),
      { columns: 90 },
    );
    expect(out).toContain('Let this skill run its commands?');
    expect(out).toContain('Before a tool call · exit 2');
    expect(out).toContain('Plato cannot check this code.');
    expect(out).toContain('These commands run with your permissions.');
    expect(out).toContain('They run only while this skill is working.');
    expect(out).toContain('Allow this time');
    expect(out).toContain('Do not run them');
    expect(out).toContain('↑↓ move · Enter picks · Esc closes');
  });

  it('windows a long hook list so the caution and buttons stay on screen', () => {
    const lines = Array.from({ length: 20 }, (_, index) => `Before a tool call · exit ${index}`);
    const out = renderToString(
      createElement(CardView, {
        card: {
          kind: 'hook-consent',
          skill: 'guard',
          body: 'The skill "guard" wants to run these commands by itself while it works:',
          lines,
          options: ['Allow this time', 'Allow for this session', 'Do not run them'],
          selected: 0,
        },
        columns: 90,
        rows: 20,
      }),
      { columns: 90 },
    );
    // rows 20 → a 2-line list budget: the first and last entries are dropped.
    expect(out).toContain('… 18 more lines. Press v to read them.');
    expect(out).not.toContain('exit 19');
    expect(out).toContain('Plato cannot check this code.');
    expect(out).toContain('Allow this time');
  });

  it('the full-list view shows a line the consent window hid (Box 3)', () => {
    const lines = Array.from({ length: 20 }, (_, index) => `Before a tool call · exit ${index}`);
    const consent = renderToString(
      createElement(CardView, {
        card: {
          kind: 'hook-consent',
          skill: 'guard',
          body: 'The skill "guard" wants to run these commands by itself while it works:',
          lines,
          options: ['Allow this time', 'Allow for this session', 'Do not run them'],
          selected: 2,
        },
        columns: 90,
        rows: 20,
      }),
      { columns: 90 },
    );
    expect(consent).not.toContain('exit 19');

    const list = renderToString(
      createElement(CardView, {
        card: { kind: 'hook-list', skill: 'guard', lines, offset: 16 },
        columns: 90,
        rows: 20,
      }),
      { columns: 90 },
    );
    expect(list).toContain('All commands the skill "guard" will run');
    expect(list).toContain('exit 19');
    expect(list).toContain('↑↓ scroll · Esc back to the card');
    // The window scrolled to the end: the first line is not drawn.
    expect(list).not.toContain('exit 0');
  });
});

describe('working notes (D49jf)', () => {
  it('collapses a block of narration to one muted line that hides its text', () => {
    const lines = draw({
      kind: 'working',
      text: 'Let me read the file.\nLet me read the file.\nLet me read the file.',
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe('▸ Working notes · 3 lines · Ctrl+O to read');
    expect(lines[0]).not.toContain('Let me read');
  });

  it('says "1 line" for a single note', () => {
    const lines = draw({ kind: 'working', text: 'Let me check.' });
    expect(lines[0]).toContain('Working notes · 1 line ·');
  });

  it('Ctrl+O shows the notes themselves, dim, and closes with Ctrl+O', () => {
    const out = renderToString(
      createElement(WorkingNotesPanel, {
        row: {
          id: 1,
          kind: 'working',
          text: 'Let me read the file.\nLet me check the tests.',
        },
        columns: COLUMNS,
      }),
      { columns: COLUMNS },
    );
    expect(out).toContain('Working notes · Ctrl+O closes');
    expect(out).toContain('Let me read the file.');
    expect(out).toContain('Let me check the tests.');
  });

  it('bounds a very long block in the Ctrl+O panel and says how much it hid', () => {
    const many = Array.from({ length: 30 }, (_, index) => `Let me read ${index}.`);
    const out = renderToString(
      createElement(WorkingNotesPanel, {
        row: { id: 1, kind: 'working', text: many.join('\n') },
        columns: COLUMNS,
      }),
      { columns: COLUMNS },
    );
    expect(out).toContain('Let me read 0.');
    expect(out).toContain(`Let me read ${WORKING_PANEL_LINES - 1}.`);
    expect(out).not.toContain(`Let me read ${WORKING_PANEL_LINES}.`);
    expect(out).toContain(`… ${30 - WORKING_PANEL_LINES} more lines`);
  });
});
