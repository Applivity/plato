import { describe, expect, it } from 'vitest';
import { allowedCountLine, parseSkillFile } from '../src/skills/format.js';
import {
  allowedForConversationLine,
  allowedForMessageLine,
  cardGrants,
  compiledGrants,
  EVERY_SHELL_TOOLTIP,
  EVERY_SHELL_WARNING,
  GRANT_CARD_OPTIONS,
  GRANT_CARD_TITLE,
  GRANT_CONVERSATION_HEADING,
  GRANT_KEEP_ASKING,
  grantAskAgainAction,
  grantCardBody,
  grantCardDisplays,
  grantDisplays,
  grantMatches,
  grantRevokedLine,
  grantStoreRow,
  hasWholeShellGrant,
  skillsRowGrantLine,
  type GrantCompileInput,
  type ToolGrant,
} from '../src/skills/allowed.js';
import { assignNames, type SkillRecord } from '../src/skills/registry.js';
import {
  createSkillGrantStore,
  SkillRuntime,
  type SkillGrantAnswer,
  type SkillGrantRequest,
} from '../src/skills/tool.js';

/**
 * `allowed-tools` as a grant (Box 2, 2026-12-03). The grammar is Claude's;
 * the two deliberate differences are asserted here: a shell grant applies
 * only to a tokenisable command, and a `${...}` value never widens a rule.
 */

function entries(front: string): string[] {
  const parsed = parseSkillFile(`---\n${front}\n---\nbody`, 'folder');
  if (!parsed.ok) throw new Error(`parse failed: ${front}`);
  return parsed.skill.frontmatter.allowedTools;
}

function compile(front: string, input: GrantCompileInput = {}): ToolGrant[] {
  return compiledGrants(entries(front), input);
}

/** One entry compiled as one shell grant, for the matcher tests. */
function shellGrant(entry: string, input: GrantCompileInput = {}): ToolGrant {
  const grants = compiledGrants([entry], input);
  const grant = grants.find((g) => g.tool === 'shell');
  if (grant === undefined) throw new Error(`no shell grant for ${entry}`);
  return grant;
}

function matches(entry: string, command: string, input: GrantCompileInput = {}): boolean {
  return grantMatches(shellGrant(entry, input), 'shell', { command });
}

function record(overrides: Partial<SkillRecord>): SkillRecord {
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
    allowedTools: [],
    disallowedTools: [],
    hooks: [],
    hookNotes: [],
    disableModelInvocation: false,
    userInvocable: true,
    body: 'Do the thing.',
    shellCount: 0,
    ignored: [],
    enabled: true,
    ...overrides,
  };
}

interface RuntimeOptions {
  mode?: 'plan' | 'edit' | 'auto';
  approved?: SkillGrantAnswer;
  store?: ReturnType<typeof createSkillGrantStore>;
  skillDir?: string;
  requests?: SkillGrantRequest[];
  requestGrant?: (request: SkillGrantRequest) => Promise<SkillGrantAnswer>;
}

function runtime(overrides: Partial<SkillRecord>[], opts: RuntimeOptions = {}): SkillRuntime {
  const skills = assignNames(overrides.map((o) => record(o)));
  const mode = opts.mode ?? 'edit';
  return new SkillRuntime({
    skills,
    projectDir: '/work/repo',
    getMode: () => mode,
    ...(opts.store === undefined ? {} : { grantStore: opts.store }),
    requestGrant: async (request) => {
      opts.requests?.push(request);
      if (opts.requestGrant !== undefined) return opts.requestGrant(request);
      return opts.approved ?? { approved: false };
    },
  });
}

describe('allowed-tools parsing (Box 2)', () => {
  it('reads a space string, a comma string, a flow list, a block list and the alias', () => {
    expect(entries('allowed-tools: Read Edit Bash(git status, git log)')).toEqual([
      'Read',
      'Edit',
      'Bash(git status, git log)',
    ]);
    expect(entries('allowed-tools: Read, Edit, Bash(git:*)')).toEqual([
      'Read',
      'Edit',
      'Bash(git:*)',
    ]);
    expect(entries('allowed-tools: [Read, Edit, Bash(git status, git log)]')).toEqual([
      'Read',
      'Edit',
      'Bash(git status, git log)',
    ]);
    expect(entries('allowed-tools:\n  - Read\n  - Edit\n  - Bash(git:*)')).toEqual([
      'Read',
      'Edit',
      'Bash(git:*)',
    ]);
    expect(entries('allowedTools: Bash(git:*)')).toEqual(['Bash(git:*)']);
  });

  it('does not split a comma inside parentheses', () => {
    // The brief's exact case: three entries, not four.
    expect(entries('allowed-tools: Read Edit Bash(git status, git log)')).toHaveLength(3);
  });

  it('keeps order and removes only exact duplicates', () => {
    expect(entries('allowed-tools: Read Read Edit read')).toEqual(['Read', 'Edit', 'read']);
  });

  it('is no longer an ignored field, so the card note does not name it', () => {
    const parsed = parseSkillFile(
      '---\nallowed-tools: Read\ncontext: fork\n---\nbody',
      'folder',
    );
    expect(parsed.ok && parsed.skill.frontmatter.ignored).toEqual(['context']);
  });

  it('parses every corpus value from SKILLS-FIELDS section 3', () => {
    expect(entries('allowed-tools: Bash(git:*)')).toEqual(['Bash(git:*)']);
    expect(
      entries('allowed-tools: Read Edit Bash(git:*) Bash(gh issue:*) Bash(gh pr:*)'),
    ).toEqual(['Read', 'Edit', 'Bash(git:*)', 'Bash(gh issue:*)', 'Bash(gh pr:*)']);
    expect(entries('allowed-tools: Bash(mkdir *)')).toEqual(['Bash(mkdir *)']);
    expect(entries('allowed-tools: Bash(cp *)')).toEqual(['Bash(cp *)']);
    expect(entries('allowed-tools: Bash(python3 ${CLAUDE_SKILL_DIR}/scripts/ledger.py *)')).toEqual([
      'Bash(python3 ${CLAUDE_SKILL_DIR}/scripts/ledger.py *)',
    ]);
    expect(entries('allowed-tools: shell(git:*)')).toEqual(['shell(git:*)']);
    expect(entries("allowed-tools: ['Azure MCP/documentation', 'Azure MCP/search']")).toEqual([
      'Azure MCP/documentation',
      'Azure MCP/search',
    ]);
    expect(entries('allowed-tools: ask_user, sql, fetch_copilot_cli_documentation')).toEqual([
      'ask_user',
      'sql',
      'fetch_copilot_cli_documentation',
    ]);
  });

  it('compiles the honoured corpus values and leaves the foreign ones inert', () => {
    // Unknown names, a lower-case `shell` (not Claude's `Bash`) and a
    // non-shell entry with content produce no grant this round.
    expect(compiledGrants(['shell(git:*)'])).toEqual([]);
    expect(compiledGrants(['sql', 'fetch_copilot_cli_documentation'])).toEqual([]);
    expect(compiledGrants(['Read(src/**)'])).toEqual([]);
    expect(compiledGrants(['mcp__plugin_asana_asana__*'])).toEqual([]);
    expect(compiledGrants(['Bash(git:*)']).map((g) => g.kind)).toEqual(['prefix']);
    expect(compiledGrants(['Read']).map((g) => g.tool).sort()).toEqual([
      'read_file',
      'read_image',
    ]);
  });

  it('the count line is silent at zero and singular at one', () => {
    expect(allowedCountLine(0)).toBeNull();
    expect(allowedCountLine(1)).toBe(
      'This skill wants to use 1 tool without asking.',
    );
    expect(allowedCountLine(3)).toBe(
      'This skill wants to use 3 tools without asking.',
    );
  });
});

describe('the grant matcher (Box 2)', () => {
  it('a trailing :* is a prefix: git and git status, not github', () => {
    expect(matches('Bash(git:*)', 'git')).toBe(true);
    expect(matches('Bash(git:*)', 'git status')).toBe(true);
    expect(matches('Bash(git:*)', 'github')).toBe(false);
    expect(matches('Bash(gh issue:*)', 'gh issue list')).toBe(true);
    expect(matches('Bash(gh issue:*)', 'gh pr list')).toBe(false);
  });

  it('a wildcard anchors on the text before the first *, and covers the bare head', () => {
    expect(matches('Bash(mkdir *)', 'mkdir')).toBe(true);
    expect(matches('Bash(mkdir *)', 'mkdir x')).toBe(true);
    expect(matches('Bash(mkdir *)', 'mkdir x && rm y')).toBe(false);
    expect(matches('Bash(ls*)', 'lsof')).toBe(true);
    expect(matches('Bash(ls *)', 'lsof')).toBe(false);
  });

  it('an exact rule matches only that command', () => {
    expect(matches('Bash(git status)', 'git status')).toBe(true);
    expect(matches('Bash(git status)', 'git status -s')).toBe(false);
    expect(matches('Bash(git commit -m "msg")', 'git commit -m "msg"')).toBe(true);
  });

  it('Bash(*) is the whole tool', () => {
    expect(shellGrant('Bash(*)').kind).toBe('whole');
    expect(matches('Bash(*)', 'anything at all')).toBe(true);
  });

  it('a leading wildcard is the whole tool, and the card warns', () => {
    // `Bash(*foo)` and `Bash(**)` have an empty head, so they already match
    // every tokenisable command; they must compile as `whole` so the warning
    // line appears (review 2026-12-03).
    for (const entry of ['Bash(*foo)', 'Bash(**)']) {
      const grant = shellGrant(entry);
      expect(grant.kind).toBe('whole');
      expect(grant.segments).toEqual([]);
      expect(grantMatches(grant, 'shell', { command: 'rm -rf .' })).toBe(true);
      expect(hasWholeShellGrant([grant])).toBe(true);
    }
    expect(hasWholeShellGrant(compile('allowed-tools: Bash(*foo)'))).toBe(true);
    expect(hasWholeShellGrant(compile('allowed-tools: Bash(**)'))).toBe(true);
  });

  it('an empty variable value leaves an empty head, so the rule is whole', () => {
    const grants = compiledGrants(['Bash(${CLAUDE_PROJECT_DIR}*)'], { projectDir: '' });
    expect(grants).toHaveLength(1);
    expect(grants[0]?.kind).toBe('whole');
    expect(grants[0]?.segments).toEqual([]);
    expect(grantMatches(grants[0]!, 'shell', { command: 'rm -rf .' })).toBe(true);
    expect(hasWholeShellGrant(grants)).toBe(true);
  });

  it('refuses a command the tokenizer cannot prove: ; | $ a glob or a newline', () => {
    for (const command of [
      'git status; rm -rf .',
      'git status && rm -rf .',
      'git status | sh',
      'git $(rm -rf .)',
      'git status > out.txt',
      'git *',
      'git status\nrm -rf .',
      'git `rm -rf .`',
    ]) {
      expect(matches('Bash(*)', command)).toBe(false);
    }
  });

  it('a non-shell command is matched only as a whole tool', () => {
    const grants = compiledGrants(['Read', 'Edit']);
    const readFile = grants.find((g) => g.tool === 'read_file')!;
    const applyDiff = grants.find((g) => g.tool === 'apply_diff')!;
    expect(grantMatches(readFile, 'read_file', { path: 'src/a.ts' })).toBe(true);
    expect(grantMatches(applyDiff, 'apply_diff', { path: 'src/a.ts' })).toBe(true);
    expect(grantMatches(readFile, 'read_image', { path: 'a.png' })).toBe(false);
  });
});

describe('a ${...} value is one literal segment (Box 2)', () => {
  it('expands the skill dir after splitting the name and content', () => {
    const [grant] = compiledGrants(
      ['Bash(python3 ${CLAUDE_SKILL_DIR}/scripts/ledger.py *)'],
      { skillDir: '/skills/ledger' },
    );
    expect(grant?.kind).toBe('wildcard');
    expect(grant?.segments).toEqual([
      { literal: 'python3 ' },
      { literal: '/skills/ledger' },
      { literal: '/scripts/ledger.py ' },
      { wildcard: true },
    ]);
  });

  it('a path holding * ) \\ or :* widens nothing', () => {
    // `*` in the folder stays inside one literal segment; only the explicit
    // trailing `*` is a wildcard.
    const star = compiledGrants(['Bash(python3 ${CLAUDE_SKILL_DIR}/*)'], {
      skillDir: '/skills/a*b',
    })[0]!;
    expect(star.segments.filter((s) => !('literal' in s))).toHaveLength(1);
    expect(grantMatches(star, 'shell', { command: 'python3 /skills/axb/run.py' })).toBe(false);

    // `)` cannot end the rule early: the value is literal, not re-parsed.
    const paren = compiledGrants(['Bash(echo ${CLAUDE_SKILL_DIR})'], {
      skillDir: '/skills/a)b',
    })[0]!;
    expect(paren.segments).toEqual([{ literal: 'echo /skills/a)b' }]);

    // `:*` inside the value cannot turn an exact rule into a prefix.
    const colon = compiledGrants(['Bash(git ${CLAUDE_SKILL_DIR})'], {
      skillDir: '/skills/a:*',
    })[0]!;
    expect(colon.kind).toBe('exact');
    expect(colon.segments).toEqual([{ literal: 'git /skills/a:*' }]);

    // A backslash in the value is literal; the command that would carry it is
    // refused by the tokenizer, so it fails closed.
    const backslash = compiledGrants(['Bash(python3 ${CLAUDE_SKILL_DIR}/*)'], {
      skillDir: '/skills/a\\b',
    })[0]!;
    expect(grantMatches(backslash, 'shell', { command: 'python3 /skills/a\\b/run.py' })).toBe(false);
  });

  it('drops an entry whose variable cannot be resolved', () => {
    expect(compiledGrants(['Bash(git ${CLAUDE_SKILL_DIR}:*)'], {})).toEqual([]);
    expect(compiledGrants(['Bash(git ${CLAUDE_PROJECT_DIR}:*)'], {})).toEqual([]);
  });

  it('drops an entry naming an unknown ${...} variable, like the plugin root', () => {
    const siege = 'Bash(python3 ${CLAUDE_PLUGIN_ROOT}/skills/siege/scripts/ledger.py *)';
    expect(compiledGrants([siege])).toEqual([]);
    expect(compiledGrants(['Bash(git ${CLAUDE_SESSION_ID}:*)'])).toEqual([]);
    expect(grantCardDisplays(entries(`allowed-tools: ${siege}`))).toEqual([]);
    // A bare `$` is not a `${...}` token: it is literal and does not drop the
    // entry (the rule still cannot match, because `tokenize()` refuses `$`).
    const bare = compiledGrants(['Bash(echo $HOME)']);
    expect(bare).toHaveLength(1);
    expect(bare[0]?.kind).toBe('exact');
  });
});

describe('the card filter and its copy (Box 2)', () => {
  it('lists only entries that change a verdict in edit', () => {
    const grants = compile('allowed-tools: Read Edit Bash(git:*) WebFetch');
    expect(grantDisplays(cardGrants(grants))).toEqual(['Edit', 'Bash(git:*)', 'WebFetch']);
  });

  it('draws nothing when every honoured entry is already allowed', () => {
    expect(cardGrants(compile('allowed-tools: Read Glob')).length).toBe(0);
    expect(grantCardDisplays(entries('allowed-tools: Read Glob'))).toEqual([]);
  });

  it('the card and the import-line count use the same list', () => {
    expect(grantCardDisplays(entries('allowed-tools: Read Edit WebFetch'))).toEqual([
      'Edit',
      'WebFetch',
    ]);
    // Windows drops the shell entry from both places.
    expect(grantCardDisplays(entries('allowed-tools: Read Edit Bash(git:*)'), { platform: 'win32' })).toEqual([
      'Edit',
    ]);
  });

  it('warns when a whole-tool shell grant is present', () => {
    expect(hasWholeShellGrant(compile('allowed-tools: Bash(*)'))).toBe(true);
    expect(hasWholeShellGrant(compile('allowed-tools: Bash(git:*)'))).toBe(false);
    expect(EVERY_SHELL_WARNING).toBe('This allows every command.');
    expect(EVERY_SHELL_TOOLTIP).toBe(
      'This skill is asking for every command, not a specific one.',
    );
  });

  it('owns the exact user-facing copy hosts render', () => {
    const displays = ['Read', 'Edit', 'Bash(git:*)'];
    expect(GRANT_CARD_TITLE).toBe('Let this skill use these tools?');
    expect(grantCardBody('demo', displays)).toBe(
      'The skill "demo" wants to use these tools without asking you each time:\n\n' +
        '  Read\n  Edit\n  Bash(git:*)',
    );
    // The whole-shell caution is NOT in the body: the host draws it.
    expect(grantCardBody('demo', ['Bash(*)'])).toBe(
      'The skill "demo" wants to use these tools without asking you each time:\n\n  Bash(*)',
    );
    expect(GRANT_CARD_OPTIONS).toEqual([
      'Allow this time',
      'Allow for this session',
      'Ask every time',
    ]);
    expect(allowedForMessageLine(displays)).toBe(
      'Allowed this time: Read, Edit, Bash(git:*).',
    );
    expect(allowedForConversationLine(displays)).toBe(
      'Allowed for this session: Read, Edit, Bash(git:*). You can change this in /skills.',
    );
    expect(GRANT_KEEP_ASKING).toBe(
      'The skill will run. Plato will ask before using these tools.',
    );
    expect(skillsRowGrantLine(displays)).toBe(
      'Wants to use without asking: Read, Edit, Bash(git:*).',
    );
    expect(GRANT_CONVERSATION_HEADING).toBe('Allowed for this session');
    expect(grantStoreRow('Bash(git:*)', 'demo')).toBe('Bash(git:*) (from demo)');
    expect(grantAskAgainAction('Bash(git:*)')).toBe('Ask again for Bash(git:*)');
    expect(grantRevokedLine(displays)).toBe(
      'Revoked. Plato asks before using Read, Edit, Bash(git:*) again.',
    );
  });
});

describe('the grant on Windows (Box 2)', () => {
  it('makes every shell entry inert and keeps file-tool entries', () => {
    expect(compiledGrants(['Bash(git:*)', 'Bash', 'Bash(*)'], { platform: 'win32' })).toEqual([]);
    const file = compiledGrants(['Read', 'Edit'], { platform: 'win32' });
    expect(file.map((g) => g.tool).sort()).toEqual([
      'apply_diff',
      'apply_patch',
      'read_file',
      'read_image',
    ]);
  });
});

describe('the grant runtime (Box 2)', () => {
  it('asks once in edit and skips the card after approval', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime([{ allowedTools: ['Edit'] }], {
      approved: { approved: true, scope: 'run' },
      requests,
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(requests).toEqual([{ skill: 'demo', patterns: ['Edit'], wholeShell: false }]);
    expect(r.grantFor('apply_diff', { path: 'a.txt' })).toBe(true);
    expect(r.grantFor('apply_patch', { patches: [] })).toBe(true);
    expect(r.grantFor('write_file', { path: 'a.txt' })).toBe(false);
    // A second load in a later turn does not ask again: one request per skill
    // per run.
    r.beginTurn();
    await r.load({ name: 'demo' });
    expect(requests).toHaveLength(1);
  });

  it('marks a whole-tool shell grant on the request so the host warns', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime([{ allowedTools: ['Bash(*)'] }], {
      approved: { approved: true },
      requests,
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(requests).toEqual([{ skill: 'demo', patterns: ['Bash(*)'], wholeShell: true }]);
  });

  it('asks no card in plan or auto', async () => {
    for (const mode of ['plan', 'auto'] as const) {
      const requests: SkillGrantRequest[] = [];
      const r = runtime([{ allowedTools: ['Write'] }], {
        mode,
        approved: { approved: true },
        requests,
      });
      r.beginRun();
      await r.load({ name: 'demo' });
      r.beginTurn();
      await r.load({ name: 'demo' });
      expect(requests).toEqual([]);
      expect(r.grantFor('write_file', { path: 'a.txt' })).toBe(false);
    }
  });

  it('a decline still loads the skill and is remembered for the run', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime([{ allowedTools: ['Write'], body: 'plain text' }], {
      approved: { approved: false },
      requests,
    });
    r.beginRun();
    const result = await r.load({ name: 'demo' });
    expect(result.ok).toBe(true);
    expect(r.grantFor('write_file', { path: 'a' })).toBe(false);
    r.beginTurn();
    await r.load({ name: 'demo' });
    expect(requests).toHaveLength(1);
  });

  it('a conversation grant survives runs; a new store starts empty', async () => {
    const store = createSkillGrantStore();
    const r = runtime([{ allowedTools: ['Write'] }], {
      store,
      approved: { approved: true, scope: 'conversation' },
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(store.list()).toEqual([{ pattern: 'Write', skills: ['demo'] }]);
    r.beginRun();
    expect(r.grantFor('write_file', { path: 'a' })).toBe(true);

    const other = runtime([{ allowedTools: ['Write'] }], {
      store: createSkillGrantStore(),
      approved: { approved: true, scope: 'conversation' },
    });
    other.beginRun();
    expect(other.grantFor('write_file', { path: 'a' })).toBe(false);
  });

  it('two skills union in one run', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime(
      [
        { command: 'a', folder: 'a', allowedTools: ['Bash(git:*)'] },
        { command: 'b', folder: 'b', allowedTools: ['WebFetch'] },
      ],
      { approved: { approved: true }, requests },
    );
    r.beginRun();
    await r.load({ name: 'a' });
    await r.load({ name: 'b' });
    expect(requests.map((x) => x.skill)).toEqual(['a', 'b']);
    expect(r.grantFor('shell', { command: 'git push origin main' })).toBe(true);
    expect(r.grantFor('web_fetch', { url: 'https://example.com' })).toBe(true);
  });

  it('a run grant does not survive a new run', async () => {
    const r = runtime([{ allowedTools: ['Write'] }], {
      approved: { approved: true, scope: 'run' },
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(r.grantFor('write_file', { path: 'a' })).toBe(true);
    r.beginRun();
    expect(r.grantFor('write_file', { path: 'a' })).toBe(false);
  });

  it('a dismissed card is not a conversation decline', async () => {
    const store = createSkillGrantStore();
    const requests: SkillGrantRequest[] = [];
    const r = runtime([{ allowedTools: ['Write'] }], {
      store,
      requests,
      requestGrant: async () => ({ approved: false, dismissed: true }),
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(store.isDeclined('demo', ['Write'])).toBe(false);
    // No re-ask inside the same run.
    r.beginTurn();
    await r.load({ name: 'demo' });
    expect(requests).toHaveLength(1);
    // The next run offers it again.
    r.beginRun();
    r.beginTurn();
    await r.load({ name: 'demo' });
    expect(requests).toHaveLength(2);
  });

  it('an explicit refusal is a conversation decline', async () => {
    const store = createSkillGrantStore();
    const requests: SkillGrantRequest[] = [];
    const r = runtime([{ allowedTools: ['Write'] }], {
      store,
      requests,
      requestGrant: async () => ({ approved: false }),
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(store.isDeclined('demo', ['Write'])).toBe(true);
    // The next run is silent.
    r.beginRun();
    r.beginTurn();
    await r.load({ name: 'demo' });
    expect(requests).toHaveLength(1);
  });

  it('a conversation decline remembers the exact set across runs', async () => {
    const store = createSkillGrantStore();
    const first = runtime([{ allowedTools: ['Write'] }], {
      store,
      approved: { approved: false },
    });
    first.beginRun();
    await first.load({ name: 'demo' });
    first.beginRun();
    const requests: SkillGrantRequest[] = [];
    const again = runtime([{ allowedTools: ['Write'] }], {
      store,
      approved: { approved: true },
      requests,
    });
    again.beginRun();
    await again.load({ name: 'demo' });
    expect(requests).toEqual([]);

    const changed = runtime([{ allowedTools: ['Edit'] }], {
      store,
      approved: { approved: true },
      requests,
    });
    changed.beginRun();
    await changed.load({ name: 'demo' });
    expect(requests).toEqual([{ skill: 'demo', patterns: ['Edit'], wholeShell: false }]);
  });

  it('without a store, a new run asks again', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime([{ allowedTools: ['Write'] }], {
      approved: { approved: false },
      requests,
    });
    r.beginRun();
    await r.load({ name: 'demo' });
    r.beginRun();
    r.beginTurn();
    await r.load({ name: 'demo' });
    expect(requests).toHaveLength(2);
  });

  it('subtracts disallowed-tools before the card and at the gate', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime(
      [{ allowedTools: ['Write'], disallowedTools: ['write_file'] }],
      { approved: { approved: true }, requests },
    );
    r.bindRun({ toolUniverse: ['write_file', 'apply_patch', 'apply_diff'] });
    r.beginRun();
    await r.load({ name: 'demo' });
    expect(requests).toEqual([{ skill: 'demo', patterns: ['Write'], wholeShell: false }]);
    expect(r.grantFor('write_file', { path: 'a' })).toBe(false);
    expect(r.grantFor('apply_patch', { patches: [] })).toBe(true);
  });

  it('a grant for a tool another loaded skill removed is dropped before the card', async () => {
    const requests: SkillGrantRequest[] = [];
    const r = runtime(
      [
        { command: 'blocker', folder: 'blocker', disallowedTools: ['write_file'] },
        { command: 'granter', folder: 'granter', allowedTools: ['Write'] },
      ],
      { approved: { approved: true }, requests },
    );
    r.beginRun();
    await r.load({ name: 'blocker' });
    await r.load({ name: 'granter' });
    expect(requests).toEqual([{ skill: 'granter', patterns: ['Write'], wholeShell: false }]);
    expect(r.grantFor('write_file', { path: 'a' })).toBe(false);
  });

  it('askPendingGrants asks a skill loaded earlier when edit begins', async () => {
    let mode: 'plan' | 'edit' = 'plan';
    const requests: SkillGrantRequest[] = [];
    // The runtime reads the live mode through its own getter.
    const live = new SkillRuntime({
      skills: assignNames([record({ allowedTools: ['Write'] })]),
      projectDir: '/work/repo',
      getMode: () => mode,
      requestGrant: async (request) => {
        requests.push(request);
        return { approved: true };
      },
    });
    live.beginRun();
    live.beginTurn();
    expect((await live.load({ name: 'demo' })).ok).toBe(true);
    expect(requests).toEqual([]);
    mode = 'edit';
    await live.askPendingGrants();
    expect(requests).toEqual([{ skill: 'demo', patterns: ['Write'], wholeShell: false }]);
    expect(live.grantFor('write_file', { path: 'a' })).toBe(true);
  });

  it('the typed path uses considerGrant directly', async () => {
    const requests: SkillGrantRequest[] = [];
    const skills = assignNames([record({ allowedTools: ['Bash(git:*)'] })]);
    const r = new SkillRuntime({
      skills,
      projectDir: '/work/repo',
      getMode: () => 'edit',
      requestGrant: async (request) => {
        requests.push(request);
        return { approved: true, scope: 'conversation' as const };
      },
    });
    r.beginRun({ name: 'demo' });
    await r.considerGrant(skills[0]!);
    expect(requests).toEqual([{ skill: 'demo', patterns: ['Bash(git:*)'], wholeShell: false }]);
    expect(r.grantFor('shell', { command: 'git push origin main' })).toBe(true);
    expect(r.grantFor('shell', { command: 'rm -rf /' })).toBe(false);
  });
});
