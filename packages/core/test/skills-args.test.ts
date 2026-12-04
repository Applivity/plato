import { describe, expect, it } from 'vitest';
import { expandSkillBody, namedArguments, splitArguments } from '../src/skills/expand.js';
import { buildListing, assignNames, type SkillRecord } from '../src/skills/registry.js';

/**
 * The argument table of S-B10 (2026-12-02). Every step has a test, including
 * the escaped, out-of-range and no-re-expansion cases. The append is pinned
 * byte for byte: `\n\nARGUMENTS: <value>` with NO leading spaces.
 */
describe('skill arguments (S-B)', () => {
  it('$0 is the first argument and $1 is the second (S-B1)', () => {
    expect(expandSkillBody({ body: 'one=$0 two=$1', args: 'alpha beta' }).text).toBe('one=alpha two=beta');
  });

  it('$ARGUMENTS is the full string as typed (S-B3)', () => {
    expect(expandSkillBody({ body: 'all=$ARGUMENTS', args: '"a b" c' }).text).toBe('all="a b" c');
  });

  it('$ARGUMENTS[N] indexes from zero (S-B1)', () => {
    expect(
      expandSkillBody({ body: 'first=$ARGUMENTS[0] second=$ARGUMENTS[1]', args: 'alpha beta' }).text,
    ).toBe('first=alpha second=beta');
  });

  it('an out-of-range index stays in the text unchanged (S-B4.1)', () => {
    expect(expandSkillBody({ body: 'third=$3', args: 'one two' }).text).toBe('third=$3\n\nARGUMENTS: one two');
    expect(
      expandSkillBody({ body: 'third=$ARGUMENTS[3]', args: 'one two' }).text,
    ).toBe('third=$ARGUMENTS[3]\n\nARGUMENTS: one two');
  });

  it('a named placeholder takes its positional value, longest name first (S-B8)', () => {
    expect(
      expandSkillBody({ body: '$issue on $i', args: 'BUG-7 main', names: ['issue', 'i'] }).text,
    ).toBe('BUG-7 on main');
  });

  it('a named placeholder with no argument expands to an empty string (S-B4.2)', () => {
    expect(
      expandSkillBody({ body: '$who on $branch', args: 'alice', names: ['who', 'branch'] }).text,
    ).toBe('alice on ');
  });

  it('with no arguments the body is unchanged and nothing is appended (S-B4.3)', () => {
    expect(expandSkillBody({ body: 'Do the thing.' }).text).toBe('Do the thing.');
    expect(expandSkillBody({ body: 'Do $ARGUMENTS now', args: '' }).text).toBe('Do $ARGUMENTS now');
  });

  it('appends a blank line and ARGUMENTS: at column 0 when no placeholder matched (S-B4.4)', () => {
    const result = expandSkillBody({ body: 'Do the thing.', args: 'hello world' });
    expect(result.text).toBe('Do the thing.\n\nARGUMENTS: hello world');
    // The exact bytes: two newlines, then ARGUMENTS: with no indentation.
    expect(result.text.endsWith('\n\nARGUMENTS: hello world')).toBe(true);
    expect(result.text).not.toContain('\n\n  ARGUMENTS:');
    expect(result.substituted).toBe(false);
  });

  it('does not append when a placeholder received a value (S-B4.4)', () => {
    expect(expandSkillBody({ body: 'Do $0.', args: 'it' }).text).toBe('Do it.');
  });

  it('an escaped $ is literal and its backslash is removed (S-B5)', () => {
    expect(expandSkillBody({ body: 'Price \\$1.00', args: 'hello' }).text).toBe(
      'Price $1.00\n\nARGUMENTS: hello',
    );
  });

  it('a doubled backslash does not escape: both stay and $1 expands (S-B5)', () => {
    // The TS literal `\\\\$1` is two backslashes, then `$1` (the second argument).
    expect(expandSkillBody({ body: '\\\\$1', args: 'alpha beta' }).text).toBe('\\\\beta');
  });

  it('an inserted value is not expanded again (S-B6)', () => {
    // The documented example: `Summarize $0` run with "$ARGUMENTS from yesterday".
    const result = expandSkillBody({ body: 'Summarize $0', args: '"$ARGUMENTS from yesterday"' });
    expect(result.text).toBe('Summarize $ARGUMENTS from yesterday');
  });

  it('splits shell-style quoted tokens (S-B2)', () => {
    expect(splitArguments('"hello world" second')).toEqual(['hello world', 'second']);
    expect(splitArguments("'a b' c")).toEqual(['a b', 'c']);
    expect(splitArguments('one two')).toEqual(['one', 'two']);
    expect(expandSkillBody({ body: '$0|$1', args: '"hello world" second' }).text).toBe('hello world|second');
  });

  it('falls back to a whitespace split on an unbalanced quote (S-B2)', () => {
    expect(splitArguments('"a b c')).toEqual(['"a', 'b', 'c']);
  });

  it('substitutes ${CLAUDE_*} and leaves the two with no Plato equivalent literal (S-B7)', () => {
    const text = expandSkillBody({
      body: '${CLAUDE_SKILL_DIR} | ${CLAUDE_PROJECT_DIR} | ${CLAUDE_SESSION_ID} | ${CLAUDE_EFFORT}',
      args: '',
      skillDir: '/home/.plato/skills/demo',
      projectDir: '/work/repo',
      sessionId: 's-1',
    }).text;
    expect(text).toBe('/home/.plato/skills/demo | /work/repo | s-1 | ${CLAUDE_EFFORT}');
  });

  it('re-applies ${CLAUDE_*} after inserting an argument (S-B7)', () => {
    const text = expandSkillBody({
      body: 'Write to $0',
      args: '${CLAUDE_PROJECT_DIR}/out.txt',
      projectDir: '/work/repo',
    }).text;
    expect(text).toBe('Write to /work/repo/out.txt');
  });

  it('limits the named list to 64 names of 64 characters (S-B8)', () => {
    const many = Array.from({ length: 70 }, (_, i) => `n${i}`);
    expect(namedArguments(many)).toHaveLength(64);
    expect(namedArguments(['x'.repeat(65), 'ok'])).toEqual(['ok']);
    expect(namedArguments(['bad-name', 'ok'])).toEqual(['ok']);
  });
});

describe('the Skills listing (S-F5)', () => {
  function skill(overrides: Partial<SkillRecord>): SkillRecord {
    return {
      command: 'demo',
      sourceName: 'demo',
      source: 'claude',
      scope: 'home',
      folder: 'demo',
      dir: '/tmp/demo',
      sourcePath: '/tmp/src/demo',
      sourceRelative: 'demo',
      description: 'A demo skill.',
      argumentsList: [],
      disallowedTools: [],
      hooks: [],
      hookNotes: [],
      disableModelInvocation: false,
      userInvocable: true,
      body: 'body',
      allowedTools: [],
      shellCount: 0,
      ignored: [],
      enabled: true,
      ...overrides,
    };
  }

  it('cuts one skill description at 1,536 characters', () => {
    const long = 'x'.repeat(2_000);
    const listing = buildListing(assignNames([skill({ description: long })]));
    expect(listing.section).toContain(`- demo — ${'x'.repeat(1_536)} (claude, home)`);
    expect(listing.section).not.toContain('x'.repeat(1_537));
  });

  it('orders project scope first, then home, each alphabetical (S-C10)', () => {
    const listing = buildListing(
      assignNames([
        skill({ command: 'zeta', folder: 'zeta', scope: 'home', source: 'claude' }),
        skill({ command: 'alpha', folder: 'alpha', scope: 'home', source: 'claude' }),
        skill({ command: 'repo', folder: 'repo', scope: 'project', source: 'claude' }),
      ]),
    );
    const order = listing.section
      .split('\n')
      .filter((l) => l.startsWith('- '))
      .map((l) => l.slice(2).split(' ')[0]);
    expect(order).toEqual(['repo', 'alpha', 'zeta']);
  });

  it('cuts the whole listing at 12,000 characters and counts the rest', () => {
    const skills = Array.from({ length: 200 }, (_, i) =>
      skill({ command: `s${i}`, folder: `s${i}`, description: 'd'.repeat(100) }),
    );
    const listing = buildListing(assignNames(skills));
    expect(listing.section.length).toBeLessThanOrEqual(12_000);
    expect(listing.overflow).toBeGreaterThan(0);
    expect(listing.overflow).toBe(200 - listing.section.split('\n').filter((l) => l.startsWith('- ')).length);
  });

  it('lists only enabled, model-invocable skills (S-C9)', () => {
    const listing = buildListing(
      assignNames([
        skill({ command: 'listed', folder: 'listed' }),
        skill({ command: 'disabled', folder: 'disabled', enabled: false }),
        skill({ command: 'model-off', folder: 'model-off', disableModelInvocation: true }),
      ]),
    );
    expect(listing.section).toContain('- listed —');
    expect(listing.section).not.toContain('disabled —');
    expect(listing.section).not.toContain('model-off —');
  });
});
