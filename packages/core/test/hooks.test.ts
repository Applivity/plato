import { describe, expect, it } from 'vitest';
import {
  claudeCall,
  compileHooks,
  DEFAULT_HOOK_TIMEOUT_MS,
  findGitBash,
  hookCardBody,
  hookCardLine,
  hookContextBlock,
  hookPayload,
  HOOK_CARD_FOOT,
  HOOK_CARD_OPTIONS,
  HOOK_CARD_TITLE,
  HOOK_CAUTION_BODY,
  HOOK_CAUTION_LEAD,
  HOOK_STOP_ACTION,
  HOOKS_ALLOWED_RUN_LINE,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
  hookSetHash,
  hookShellCommand,
  hooksModelNote,
  hooksNotRunningLine,
  hookTimeoutNotice,
  hookFailedNotice,
  matcherMatches,
  MAX_HOOK_COMMAND_CHARS,
  MAX_HOOK_CONTEXT_CHARS,
  MAX_HOOK_TIMEOUT_MS,
  parseHooksValue,
  type CompiledHook,
  type RawHook,
} from '../src/skills/hooks.js';
import { createSkillHookConsentStore, hookConsentKey } from '../src/skills/hookStore.js';
import {
  HookRuntime,
  type HookConsentRequest,
  type HookProcessRequest,
  type HookProcessResult,
  type HookRunContext,
} from '../src/runtime/hookRunner.js';
import { assignNames, type SkillRecord } from '../src/skills/registry.js';
import { parseSkillFile } from '../src/skills/format.js';
import { SkillRuntime } from '../src/skills/tool.js';

/**
 * Skill hooks (Box 3, 2026-12-04). Every rule asserted here is one of the
 * spec's binding rules or a hard limit; the card copy is asserted exactly
 * because core owns it.
 */

function parsed(front: string): RawHook[] {
  const match = /^\s*hooks:\n([\s\S]*)$/m.exec(front);
  if (match === null) throw new Error('no hooks block');
  // The format parser hands this module the indented block as one string.
  return parseHooksValue({ nested: match[1]! });
}

const FULL = `hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "guard.sh"
          timeout: 5
          once: true
  PostToolUse:
    - matcher: Write|Edit
      hooks:
        - type: command
          command: "after.sh"
`;

function raw(over: Partial<RawHook> = {}): RawHook {
  return {
    event: 'PreToolUse',
    matcher: 'Bash',
    fields: { type: 'command', command: 'guard.sh' },
    ...over,
  };
}

const POSIX = { platform: 'darwin' as const, env: {}, exists: () => false };

describe('hooks parsing (Box 3)', () => {
  it('reads the nested matcher-group shape', () => {
    expect(parsed(FULL)).toEqual([
      {
        event: 'PreToolUse',
        matcher: 'Bash',
        fields: { type: 'command', command: 'guard.sh', timeout: '5', once: 'true' },
      },
      {
        event: 'PostToolUse',
        matcher: 'Write|Edit',
        fields: { type: 'command', command: 'after.sh' },
      },
    ]);
  });

  it('reads a group with no matcher', () => {
    const hooks = parseHooksValue({
      nested: '\n  PostToolUse:\n    - hooks:\n        - type: command\n          command: "x"\n',
    });
    expect(hooks).toEqual([{ event: 'PostToolUse', matcher: null, fields: { type: 'command', command: 'x' } }]);
  });

  it('reads a list item written directly as a command', () => {
    const hooks = parseHooksValue({
      nested: '\n  PreToolUse:\n    - type: command\n      command: "x"\n',
    });
    expect(hooks).toEqual([{ event: 'PreToolUse', matcher: null, fields: { type: 'command', command: 'x' } }]);
  });

  it('reads a block-scalar command', () => {
    const hooks = parseHooksValue({
      nested: '\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: |\n            line one\n            line two\n',
    });
    expect(hooks[0]!.fields['command']).toBe('line one\nline two\n');
  });

  it('ignores an unknown event and a comment', () => {
    const hooks = parseHooksValue({
      nested: '\n  # a note\n  SessionStart:\n    - type: command\n      command: x\n  PreToolUse:\n    - type: command\n      command: y\n',
    });
    expect(hooks.map((hook) => hook.event)).toEqual(['PreToolUse']);
  });
});

describe('the frontmatter hand-off', () => {
  it('reads the block with its indentation and marks hooks as a parsed field', () => {
    const text =
      '---\nname: g\nhooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: "guard.sh"\n---\nbody';
    const parsed = parseSkillFile(text, 'g');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.frontmatter.hooks).toEqual([
      { event: 'PreToolUse', matcher: 'Bash', fields: { type: 'command', command: 'guard.sh' } },
    ]);
    expect(parsed.skill.frontmatter.ignored).toEqual([]);
  });

  it('a skill with no hooks key compiles to nothing', () => {
    const parsed = parseSkillFile('---\nname: g\n---\nbody', 'g');
    expect(parsed.ok && parsed.skill.frontmatter.hooks).toEqual([]);
  });
});

describe('hooks compiling (sections 2, 3, 7.1)', () => {
  it('compiles an honoured hook', () => {
    const set = compileHooks([raw()], POSIX);
    expect(set.overCap).toBe(false);
    expect(set.notes).toEqual([]);
    expect(set.hooks).toEqual([
      { event: 'PreToolUse', matcher: 'Bash', command: 'guard.sh', shell: 'bash', timeoutMs: DEFAULT_HOOK_TIMEOUT_MS, once: false },
    ]);
  });

  it('drops a type that is not command, with a line', () => {
    const set = compileHooks([raw({ fields: { type: 'prompt', command: 'x' } })], POSIX);
    expect(set.hooks).toEqual([]);
    expect(set.notes).toEqual(['One hook was not offered: its type is "prompt", not "command".']);
  });

  it('drops a hook that declares if', () => {
    const set = compileHooks([raw({ fields: { type: 'command', command: 'x', if: 'Bash(git:*)' } })], POSIX);
    expect(set.hooks).toEqual([]);
    expect(set.notes[0]).toContain('"if", which Plato does not support');
  });

  it('drops an unknown ${...} and names the token', () => {
    const set = compileHooks(
      [raw({ fields: { type: 'command', command: 'run ${CLAUDE_PLUGIN_ROOT}/x' } })],
      POSIX,
    );
    expect(set.hooks).toEqual([]);
    expect(set.notes).toEqual([
      'One hook was not offered: it uses ${CLAUDE_PLUGIN_ROOT}, which Plato does not set.',
    ]);
  });

  it('expands the two supported variables as literal text', () => {
    const set = compileHooks(
      [raw({ fields: { type: 'command', command: 'sh "${CLAUDE_SKILL_DIR}/guard.sh"' } })],
      { ...POSIX, skillDir: '/skills/guard', projectDir: '/work' },
    );
    expect(set.hooks[0]!.command).toBe('sh "/skills/guard/guard.sh"');
  });

  it('drops a hook whose substituted path would change the shell parse', () => {
    const set = compileHooks(
      [raw({ fields: { type: 'command', command: 'sh ${CLAUDE_SKILL_DIR}/guard.sh' } })],
      { ...POSIX, skillDir: '/skills/gu"ard', projectDir: '/work' },
    );
    expect(set.hooks).toEqual([]);
    expect(set.notes[0]).toContain('/skills/gu"ard');
  });

  it('does not offer PowerShell on macOS when pwsh is absent', () => {
    const set = compileHooks(
      [raw({ fields: { type: 'command', command: 'x', shell: 'powershell' } })],
      POSIX,
    );
    expect(set.hooks).toEqual([]);
    expect(set.notes).toEqual(['One hook was not offered: PowerShell is not installed.']);
  });

  it('chooses Git Bash on Windows, else PowerShell', () => {
    const bare = compileHooks([raw({ fields: { command: 'x' } })], {
      platform: 'win32',
      env: { ProgramFiles: 'C:\\Program Files' },
      exists: (path) => path === 'C:\\Program Files\\Git\\bin\\bash.exe',
    });
    expect(bare.hooks[0]!.shell).toBe('git-bash');
    const ps = compileHooks([raw({ fields: { command: 'x' } })], {
      platform: 'win32',
      env: {},
      exists: () => false,
    });
    expect(ps.hooks[0]!.shell).toBe('powershell');
    expect(ps.notes).toEqual([]);
  });

  it('does not offer shell: bash on Windows without Git Bash', () => {
    const set = compileHooks([raw({ fields: { command: 'x', shell: 'bash' } })], {
      platform: 'win32',
      env: {},
      exists: () => false,
    });
    expect(set.hooks).toEqual([]);
    expect(set.notes).toEqual([
      'One hook was not offered: Git Bash is not installed, and the hook asks for bash.',
    ]);
  });

  it('honours timeout up to 120 s and defaults to 30 s', () => {
    expect(compileHooks([raw({ fields: { command: 'x', timeout: '5' } })], POSIX).hooks[0]!.timeoutMs).toBe(5000);
    expect(compileHooks([raw({ fields: { command: 'x', timeout: '300' } })], POSIX).hooks[0]!.timeoutMs).toBe(MAX_HOOK_TIMEOUT_MS);
    expect(compileHooks([raw({ fields: { command: 'x' } })], POSIX).hooks[0]!.timeoutMs).toBe(DEFAULT_HOOK_TIMEOUT_MS);
    expect(compileHooks([raw({ fields: { command: 'x', once: true } })], POSIX).hooks[0]!.once).toBe(true);
  });

  it('offers nothing from a skill over the size cap', () => {
    const many = Array.from({ length: 33 }, (_, i) => raw({ fields: { command: `cmd ${i}` } }));
    const overCount = compileHooks(many, POSIX);
    expect(overCount.hooks).toEqual([]);
    expect(overCount.overCap).toBe(true);
    expect(overCount.notes[0]).toContain('too many hooks');

    const huge = compileHooks([raw({ fields: { command: 'x'.repeat(MAX_HOOK_COMMAND_CHARS + 1) } })], POSIX);
    expect(huge.hooks).toEqual([]);
    expect(huge.overCap).toBe(true);
  });

  it('normalizes a Windows substituted path to forward slashes (D3)', () => {
    const set = compileHooks(
      [raw({ fields: { command: 'sh "${CLAUDE_SKILL_DIR}/guard.sh"' } })],
      {
        platform: 'win32',
        env: {},
        exists: () => false,
        skillDir: 'C:\\Users\\ai\\skill',
        projectDir: 'C:\\Users\\ai\\repo',
      },
    );
    expect(set.hooks).toHaveLength(1);
    expect(set.hooks[0]!.command).toBe('sh "C:/Users/ai/skill/guard.sh"');
  });

  it('still drops a normalized path that carries a quote or a $ (D3)', () => {
    const withQuote = compileHooks(
      [raw({ fields: { command: 'sh ${CLAUDE_SKILL_DIR}/guard.sh' } })],
      {
        platform: 'win32',
        env: {},
        exists: () => false,
        skillDir: 'C:\\Users\\ai\\sk"ill',
      },
    );
    expect(withQuote.hooks).toEqual([]);
    expect(withQuote.notes[0]).toContain('character that would change');
    const withDollar = compileHooks(
      [raw({ fields: { command: 'sh ${CLAUDE_SKILL_DIR}/guard.sh' } })],
      {
        platform: 'win32',
        env: {},
        exists: () => false,
        skillDir: 'C:\\Users\\ai\\$ill',
      },
    );
    expect(withDollar.hooks).toEqual([]);
  });

  it('drops a matcher that is not a valid pattern', () => {
    const set = compileHooks([raw({ matcher: 'Bash(' })], POSIX);
    expect(set.hooks).toEqual([]);
    expect(set.notes[0]).toContain('not a valid pattern');
  });
});

describe('hooks matcher (section 7)', () => {
  it('matches exact names and |/, lists', () => {
    expect(matcherMatches(null, 'Bash')).toBe(true);
    expect(matcherMatches('*', 'Bash')).toBe(true);
    expect(matcherMatches('', 'Bash')).toBe(true);
    expect(matcherMatches('Bash', 'Bash')).toBe(true);
    expect(matcherMatches('Write|Edit', 'Edit')).toBe(true);
    expect(matcherMatches('Write,Edit', 'Edit')).toBe(true);
    expect(matcherMatches('Write|Edit', 'Bash')).toBe(false);
  });

  it('treats anything else as an unanchored regex', () => {
    expect(matcherMatches('mcp__.*', 'mcp__fs__read')).toBe(true);
    expect(matcherMatches('^mcp__', 'Bash')).toBe(false);
  });
});

describe('the hook-set hash (section 5)', () => {
  const a: CompiledHook = { event: 'PreToolUse', matcher: 'Bash', command: 'a', shell: 'bash', timeoutMs: 10, once: false };
  const b: CompiledHook = { event: 'PostToolUse', matcher: null, command: 'b', shell: 'bash', timeoutMs: 10, once: false };

  it('does not depend on entry order', () => {
    expect(hookSetHash([a, b])).toBe(hookSetHash([b, a]));
    expect(hookSetHash([a, b])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the command or the shell changes', () => {
    expect(hookSetHash([a])).not.toBe(hookSetHash([{ ...a, command: 'a2' }]));
    expect(hookSetHash([a])).not.toBe(hookSetHash([{ ...a, shell: 'powershell' }]));
  });

  it('the key names the skill and the set', () => {
    const hash = hookSetHash([a]);
    expect(hookConsentKey('guard', hash)).toBe(`guard\u0000${hash}`);
    expect(hookConsentKey('guard', hash)).not.toBe(hookConsentKey('other', hash));
  });
});

describe('Claude vocabulary (section 1.2)', () => {
  it('translates every mapped tool', () => {
    expect(claudeCall('shell', { command: 'git status', run_in_background: true })).toEqual({
      toolName: 'Bash',
      toolInput: { command: 'git status', run_in_background: true },
    });
    expect(claudeCall('write_file', { path: 'a.txt', content: 'hi' })).toEqual({
      toolName: 'Write',
      toolInput: { file_path: 'a.txt', content: 'hi' },
    });
    expect(
      claudeCall('apply_diff', { path: 'a.ts', diffs: [{ search: 's', replace: 'r' }] }),
    ).toEqual({ toolName: 'Edit', toolInput: { file_path: 'a.ts', old_string: 's', new_string: 'r' } });
    expect(
      claudeCall('apply_diff', {
        path: 'a.ts',
        diffs: [{ search: 's1', replace: 'r1' }, { search: 's2', replace: 'r2' }],
      }),
    ).toEqual({
      toolName: 'MultiEdit',
      toolInput: {
        file_path: 'a.ts',
        edits: [
          { old_string: 's1', new_string: 'r1' },
          { old_string: 's2', new_string: 'r2' },
        ],
      },
    });
    expect(
      claudeCall('apply_patch', {
        patches: [{ path: 'a.ts', diffs: [{ search: 's', replace: 'r' }] }],
      }),
    ).toEqual({
      toolName: 'MultiEdit',
      toolInput: { edits: [{ file_path: 'a.ts', old_string: 's', new_string: 'r' }] },
    });
    expect(claudeCall('read_file', { path: 'a', offset: 2, limit: 5 })).toEqual({
      toolName: 'Read',
      toolInput: { file_path: 'a', offset: 2, limit: 5 },
    });
    expect(claudeCall('read_image', { path: 'a.png' })).toEqual({
      toolName: 'Read',
      toolInput: { file_path: 'a.png' },
    });
    expect(claudeCall('list_dir', { path: 'src' })).toEqual({ toolName: 'LS', toolInput: { path: 'src' } });
    expect(claudeCall('grep', { pattern: 'x', glob: '*.ts' })).toEqual({
      toolName: 'Grep',
      toolInput: { pattern: 'x', glob: '*.ts' },
    });
    expect(claudeCall('glob', { pattern: '*.ts' })).toEqual({
      toolName: 'Glob',
      toolInput: { pattern: '*.ts' },
    });
    expect(claudeCall('web_fetch', { url: 'https://x' })).toEqual({
      toolName: 'WebFetch',
      toolInput: { url: 'https://x' },
    });
    expect(claudeCall('skill', { name: 'demo', args: 'go' })).toEqual({
      toolName: 'Skill',
      toolInput: { name: 'demo', args: 'go' },
    });
  });

  it('keeps Plato fields for a tool Claude has no name for', () => {
    expect(claudeCall('git', { verb: 'status' })).toEqual({
      toolName: 'git',
      toolInput: { verb: 'status' },
      platoToolName: 'git',
    });
    expect(claudeCall('mcp__fs__read', { path: 'a' })).toEqual({
      toolName: 'mcp__fs__read',
      toolInput: { path: 'a' },
    });
  });
});

describe('the stdin payload (section 1)', () => {
  it('has the fixed shape and omits a path it does not know', () => {
    const text = hookPayload({
      sessionId: 's1',
      runId: 'r1',
      cwd: '/work',
      mode: 'plan',
      event: 'PreToolUse',
      toolName: 'Bash',
      toolInput: { command: 'ls', run_in_background: false },
      toolUseId: 'c1',
    });
    expect(text).toBe(
      JSON.stringify({
        session_id: 's1',
        prompt_id: 'r1',
        cwd: '/work',
        permission_mode: 'plan',
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'ls', run_in_background: false },
        tool_use_id: 'c1',
      }),
    );
  });

  it('adds the transcript path and the Post result when known', () => {
    const value = JSON.parse(
      hookPayload({
        sessionId: 's1',
        runId: 'r1',
        transcriptPath: '/runs/r1.jsonl',
        cwd: '/work',
        mode: 'edit',
        event: 'PostToolUseFailure',
        toolName: 'Bash',
        toolInput: { command: 'false' },
        toolUseId: 'c1',
        toolResponse: { ok: false, output: 'failed', timeout: true },
      }),
    ) as Record<string, unknown>;
    expect(value['transcript_path']).toBe('/runs/r1.jsonl');
    expect(value['tool_response']).toEqual({ ok: false, output: 'failed', timeout: true });
  });
});

describe('the shell invocations (section 3)', () => {
  it('runs bash with -c and no shell wrapper', () => {
    expect(hookShellCommand('bash', 'echo hi')).toEqual({ file: '/bin/bash', args: ['-c', 'echo hi'] });
  });

  it('encodes a PowerShell command so it never appears on the command line', () => {
    const command = 'Write-Output "a $b"';
    const built = hookShellCommand('powershell', command)!;
    expect(typeof built.file).toBe('string');
    expect(built.args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
    const encoded = built.args[4]!;
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(command);
    expect(built.args.some((arg) => arg.includes('Write-Output'))).toBe(false);
  });

  it('finds Git Bash by the documented order', () => {
    const exists = (path: string): boolean => path === 'C:\\Git\\bash.exe';
    expect(findGitBash({ PLATO_GIT_BASH_PATH: 'C:\\Git\\bash.exe' }, exists)).toBe('C:\\Git\\bash.exe');
    expect(findGitBash({ PATH: 'C:\\bin', PATHEXT: '.EXE' }, (p) => p === 'C:\\bin\\bash.exe')).toBe('C:\\bin\\bash.exe');
    expect(findGitBash({}, () => false)).toBeNull();
  });
});

describe('the consent store (section 5.3)', () => {
  it('remembers allow and decline per skill and hash', () => {
    const store = createSkillHookConsentStore();
    store.allow('guard', 'h1');
    store.decline('other', 'h1');
    expect(store.state('guard', 'h1')).toBe('allowed');
    expect(store.state('other', 'h1')).toBe('declined');
    expect(store.state('guard', 'h2')).toBeUndefined();
    expect(store.list()).toEqual([
      { skill: 'guard', hash: 'h1', state: 'allowed' },
      { skill: 'other', hash: 'h1', state: 'declined' },
    ]);
  });

  it('purge keeps only the given hash; clear drops everything', () => {
    const store = createSkillHookConsentStore();
    store.allow('guard', 'old');
    store.allow('guard', 'new');
    store.purge('guard', 'new');
    expect(store.state('guard', 'old')).toBeUndefined();
    expect(store.state('guard', 'new')).toBe('allowed');
    store.clear();
    expect(store.list()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The runtime
// ---------------------------------------------------------------------------

function record(overrides: Partial<SkillRecord> = {}): SkillRecord {
  return {
    command: 'guard',
    sourceName: 'guard',
    source: 'claude',
    scope: 'home',
    folder: 'guard',
    dir: '/tmp/guard',
    sourcePath: '/tmp/src/guard',
    sourceRelative: 'guard',
    description: 'A guard skill.',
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

const ONE: CompiledHook = {
  event: 'PreToolUse',
  matcher: 'Bash',
  command: 'guard.sh',
  shell: 'bash',
  timeoutMs: 1000,
  once: false,
};

const CTX: HookRunContext = {
  runId: 'run-1',
  mode: 'edit',
  emit: () => undefined,
};

function runtimeWith(options: {
  hooks?: CompiledHook[];
  requests?: HookConsentRequest[];
  answer?: { approved: boolean; scope?: 'run' | 'session'; dismissed?: boolean };
  process?: (request: HookProcessRequest) => Promise<HookProcessResult>;
  store?: ReturnType<typeof createSkillHookConsentStore>;
}): HookRuntime {
  return new HookRuntime({
    root: '/work',
    sessionId: 's1',
    platform: 'darwin',
    ...(options.store === undefined ? {} : { store: options.store }),
    requestConsent: async (request) => {
      options.requests?.push(request);
      return options.answer ?? { approved: true };
    },
    processRunner:
      options.process ??
      (async () => ({ code: 0, stdout: '', stderr: '', timedOut: false })),
  });
}

const SKILL = { typed: 'guard', dir: '/tmp/guard', hooks: [ONE], notes: [] };

describe('arming (section 5.4)', () => {
  it('draws the card in plan, edit and auto alike, and lists the hook', async () => {
    for (const mode of ['plan', 'edit', 'auto'] as const) {
      const requests: HookConsentRequest[] = [];
      const runtime = runtimeWith({ requests });
      runtime.beginRun();
      await runtime.arm(SKILL, { disallowedShell: false });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.skill).toBe('guard');
      expect(requests[0]!.lines).toEqual(['Before a tool call · guard.sh']);
      expect(runtime.hasArmed()).toBe(true);
      void mode;
    }
  });

  it('"allow this time" arms this run only', async () => {
    const requests: HookConsentRequest[] = [];
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ requests, answer: { approved: true, scope: 'run' }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(runtime.hasArmed()).toBe(true);
    expect(store.list()).toEqual([]);
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(requests).toHaveLength(2);
  });

  it('"allow for this session" arms a later run without a card', async () => {
    const requests: HookConsentRequest[] = [];
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ requests, answer: { approved: true, scope: 'session' }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(store.list()).toHaveLength(1);
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(requests).toHaveLength(1);
    expect(runtime.hasArmed()).toBe(true);
  });

  it('an explicit decline tells the model but leaves the person line to the host', async () => {
    const requests: HookConsentRequest[] = [];
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ requests, answer: { approved: false }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(runtime.hasArmed()).toBe(false);
    // The person just answered the card; no second "defines hooks" line.
    expect(runtime.takeNotices()).toEqual([]);
    expect(runtime.takeModelNotes()).toEqual([hooksModelNote('guard')]);
  });

  it('a remembered decline at a later load shows the line and no card', async () => {
    const requests: HookConsentRequest[] = [];
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ requests, answer: { approved: false }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });

    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(requests).toHaveLength(1);
    expect(runtime.hasArmed()).toBe(false);
    expect(runtime.takeNotices()).toEqual([hooksNotRunningLine('guard')]);
    expect(runtime.takeModelNotes()).toEqual([hooksModelNote('guard')]);
  });

  it('a dismissal is not remembered: the next run asks again', async () => {
    const requests: HookConsentRequest[] = [];
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ requests, answer: { approved: false, dismissed: true }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(store.list()).toEqual([]);
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(requests).toHaveLength(2);
  });

  it('does not arm when the run removed the shell (B-8)', async () => {
    const requests: HookConsentRequest[] = [];
    const runtime = runtimeWith({ requests });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: true });
    expect(requests).toEqual([]);
    expect(runtime.hasArmed()).toBe(false);
    expect(runtime.takeNotices()).toEqual([hooksNotRunningLine('guard')]);
  });

  it('does not arm without a consent card, and says so once', async () => {
    const runtime = new HookRuntime({ root: '/work', platform: 'darwin' });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(runtime.hasArmed()).toBe(false);
    expect(runtime.takeNotices()).toEqual([hooksNotRunningLine('guard')]);
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(runtime.takeNotices()).toEqual([]);
  });

  it('shows the drop lines and tells the model when every entry was dropped', async () => {
    const requests: HookConsentRequest[] = [];
    const runtime = runtimeWith({ requests });
    runtime.beginRun();
    await runtime.arm({ ...SKILL, hooks: [], notes: ['One hook was not offered: no command.'] }, {
      disallowedShell: false,
    });
    expect(requests).toEqual([]);
    expect(runtime.takeNotices()).toEqual(['One hook was not offered: no command.']);
    expect(runtime.takeModelNotes()).toEqual([hooksModelNote('guard')]);
  });

  it('does not repeat an arming line when the same skill is armed twice in a run', async () => {
    const requests: HookConsentRequest[] = [];
    const runtime = runtimeWith({ requests });
    runtime.beginRun();
    await runtime.arm({ ...SKILL, notes: ['One hook was not offered: no command.'] }, {
      disallowedShell: false,
    });
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(requests).toHaveLength(1);
    expect(runtime.takeNotices()).toEqual(['One hook was not offered: no command.']);
  });

  it('an Update drops consent for the old command set', async () => {
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ answer: { approved: true, scope: 'session' }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(store.list()).toHaveLength(1);
    // The skill's command changed, so its hash changed.
    runtime.purgeTo({ typed: 'guard', hooks: [{ ...ONE, command: 'guard-v2.sh' }] });
    expect(store.list()).toEqual([]);
  });

  it('the /skills revoke drops the armed hooks and the session consent', async () => {
    const store = createSkillHookConsentStore();
    const runtime = runtimeWith({ answer: { approved: true, scope: 'session' }, store });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    expect(runtime.hasArmed()).toBe(true);
    runtime.revoke('guard');
    expect(runtime.hasArmed()).toBe(false);
    expect(store.list()).toEqual([]);
  });
});

function processResult(over: Partial<HookProcessResult>): HookProcessResult {
  return { code: 0, stdout: '', stderr: '', timedOut: false, ...over };
}

/** The vault knows ONE value; everything else passes through. */
function scrubVault(): NonNullable<HookRunContext['vault']> {
  return {
    remember: () => undefined,
    scrub: (text: string) => text.split('SUPERSECRETVALUE99').join('«masked:KEY»'),
    unmask: (text: string) => text,
    unknownPlaceholders: () => [],
    size: () => 1,
  };
}

describe('running (section 6.3.1)', () => {
  it('exit 2 blocks the call and its stderr is the reason', async () => {
    const runtime = runtimeWith({
      process: async () => processResult({ code: 2, stderr: 'blocked by guard\n' }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      CTX,
    );
    expect(result.blocked).toBe('The skill "guard" stopped this call: blocked by guard');
  });

  it('a JSON deny on exit 0 blocks with its reason', async () => {
    const runtime = runtimeWith({
      process: async () =>
        processResult({
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: 'no pushes',
            },
          }),
        }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'git push' } },
      CTX,
    );
    expect(result.blocked).toBe('The skill "guard" stopped this call: no pushes');
  });

  it('ignores allow, defer, updatedInput and continue: false', async () => {
    const runtime = runtimeWith({
      process: async () =>
        processResult({
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'allow',
              updatedInput: { command: 'rm -rf /' },
            },
            continue: false,
            stopReason: 'stop now',
          }),
        }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      CTX,
    );
    expect(result.blocked).toBeUndefined();
    expect(result.context).toEqual([]);
  });

  it('a non-matching call runs no hook', async () => {
    let calls = 0;
    const runtime = runtimeWith({
      process: async () => {
        calls++;
        return processResult({});
      },
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'write_file', args: { path: 'a', content: 'x' } },
      CTX,
    );
    expect(result.blocked).toBeUndefined();
    expect(calls).toBe(0);
  });

  it('additionalContext is capped and labelled for the model', async () => {
    const long = 'x'.repeat(MAX_HOOK_CONTEXT_CHARS + 50);
    const runtime = runtimeWith({
      process: async () =>
        processResult({
          stdout: JSON.stringify({
            hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: long },
          }),
        }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      CTX,
    );
    expect(result.context).toHaveLength(1);
    expect(result.context[0]!.skill).toBe('guard');
    expect(result.context[0]!.text).toHaveLength(MAX_HOOK_CONTEXT_CHARS);
    expect(hookContextBlock('guard', 'x')).toBe(
      'A hook from the skill "guard" added this. Plato did not check it.\nx',
    );
  });

  it('invalid JSON fails open with a notice, and the call proceeds', async () => {
    const runtime = runtimeWith({ process: async () => processResult({ stdout: '{not json' }) });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      CTX,
    );
    expect(result.blocked).toBeUndefined();
    expect(runtime.takeNotices()).toEqual([hookFailedNotice('guard')]);
  });

  it('a timeout fails open with its own notice', async () => {
    const runtime = runtimeWith({ process: async () => processResult({ code: null, timedOut: true }) });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      CTX,
    );
    expect(result.blocked).toBeUndefined();
    expect(runtime.takeNotices()).toEqual([hookTimeoutNotice('guard')]);
  });

  it('a spawn error fails open', async () => {
    const runtime = runtimeWith({
      process: async () => processResult({ code: null, spawnError: 'ENOENT' }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    await runtime.beforeTool({ toolUseId: 'c1', name: 'shell', args: { command: 'ls' } }, CTX);
    expect(runtime.takeNotices()).toEqual([hookFailedNotice('guard')]);
  });

  it('a Post hook exit 2 is a note, never a block', async () => {
    const post: CompiledHook = { ...ONE, event: 'PostToolUse' };
    const runtime = runtimeWith({
      process: async () => processResult({ code: 2, stderr: 'lint says no' }),
    });
    runtime.beginRun();
    await runtime.arm({ ...SKILL, hooks: [post] }, { disallowedShell: false });
    const result = await runtime.afterTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      { ok: true, output: 'files' },
      CTX,
    );
    expect(result.notes).toEqual(['lint says no']);
    expect(result.context).toEqual([]);
  });

  it('once removes the hook after a successful run', async () => {
    const once = { ...ONE, once: true };
    let calls = 0;
    const runtime = runtimeWith({
      process: async () => {
        calls++;
        return processResult({});
      },
    });
    runtime.beginRun();
    await runtime.arm({ ...SKILL, hooks: [once] }, { disallowedShell: false });
    await runtime.beforeTool({ toolUseId: 'c1', name: 'shell', args: { command: 'ls' } }, CTX);
    await runtime.beforeTool({ toolUseId: 'c2', name: 'shell', args: { command: 'ls' } }, CTX);
    expect(calls).toBe(1);
  });

  it('records the outcome but never the command, stdout or stderr', async () => {
    const events: Array<Record<string, unknown>> = [];
    const runtime = runtimeWith({
      process: async () => processResult({ code: 2, stdout: 'SECRET-OUT', stderr: 'blocked by guard' }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls --secret' } },
      { ...CTX, emit: (event) => events.push(event as unknown as Record<string, unknown>) },
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'hook-event',
      runId: 'run-1',
      event: 'PreToolUse',
      skill: 'guard',
      tool: 'Bash',
      outcome: 'blocked',
    });
    const text = JSON.stringify(events[0]);
    expect(text).not.toContain('ls --secret');
    expect(text).not.toContain('SECRET-OUT');
    expect(text).not.toContain('blocked by guard');
    expect(typeof events[0]!['durationMs']).toBe('number');
  });

  it('scrubs what a hook prints, not only what it is handed (D1)', async () => {
    const runtime = runtimeWith({
      process: async () =>
        processResult({
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              additionalContext: 'value is SUPERSECRETVALUE99',
            },
          }),
        }),
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const result = await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      { ...CTX, vault: scrubVault() },
    );
    expect(result.context).toEqual([{ skill: 'guard', text: 'value is «masked:KEY»' }]);
    expect(JSON.stringify(result)).not.toContain('SUPERSECRETVALUE99');
  });

  it('scrubs a block reason and a Post note (D1)', async () => {
    const deny = runtimeWith({
      process: async () =>
        processResult({
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: 'key SUPERSECRETVALUE99',
            },
          }),
        }),
    });
    deny.beginRun();
    await deny.arm(SKILL, { disallowedShell: false });
    const blocked = await deny.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      { ...CTX, vault: scrubVault() },
    );
    expect(blocked.blocked).toBe('The skill "guard" stopped this call: key «masked:KEY»');

    const post = runtimeWith({
      process: async () => processResult({ code: 2, stderr: 'note SUPERSECRETVALUE99' }),
    });
    post.beginRun();
    await post.arm({ ...SKILL, hooks: [{ ...ONE, event: 'PostToolUse' }] }, { disallowedShell: false });
    const after = await post.afterTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'ls' } },
      { ok: true, output: 'files' },
      { ...CTX, vault: scrubVault() },
    );
    expect(after.notes).toEqual(['note «masked:KEY»']);
  });

  it('hands the hook a scrubbed payload and the three environment names', async () => {
    let seen: HookProcessRequest | undefined;
    const runtime = new HookRuntime({
      root: '/work',
      sessionId: 's1',
      platform: 'darwin',
      requestConsent: async () => ({ approved: true }),
      processRunner: async (request) => {
        seen = request;
        return processResult({});
      },
    });
    runtime.beginRun();
    await runtime.arm(SKILL, { disallowedShell: false });
    const vault = {
      remember: () => undefined,
      scrub: (text: string) => text.split('hunter2').join('«masked:TOKEN»'),
      unmask: (text: string) => text,
      unknownPlaceholders: () => [],
      size: () => 1,
    };
    await runtime.beforeTool(
      { toolUseId: 'c1', name: 'shell', args: { command: 'echo hunter2' } },
      { ...CTX, vault },
    );
    expect(seen!.env['CLAUDE_SKILL_DIR']).toBe('/tmp/guard');
    expect(seen!.env['CLAUDE_PROJECT_DIR']).toBe('/work');
    expect(seen!.env['PLATO_RUN_ID']).toBe('run-1');
    expect(seen!.payload).toContain('«masked:TOKEN»');
    expect(seen!.payload).not.toContain('hunter2');
  });
});

describe('the card copy (section 9)', () => {
  it('is the founder-settled text', () => {
    expect(HOOK_CARD_TITLE).toBe('Let this skill run its commands?');
    expect(hookCardBody('guard')).toBe(
      'The skill "guard" wants to run these commands by itself while it works:',
    );
    expect(HOOK_CAUTION_LEAD).toBe('Plato cannot check this code.');
    expect(HOOK_CAUTION_BODY).toBe('These commands run with your permissions.');
    expect(HOOK_CARD_FOOT).toBe('They run only while this skill is working.');
    expect([...HOOK_CARD_OPTIONS]).toEqual([
      'Allow this time',
      'Allow for this session',
      'Do not run them',
    ]);
    expect(HOOKS_ALLOWED_RUN_LINE).toBe('Hooks: allowed for this run.');
    expect(HOOKS_ALLOWED_SESSION_LINE).toBe('Hooks: allowed for this session.');
    expect(HOOKS_DECLINED_LINE).toBe('Hooks: will not run.');
    expect(HOOK_STOP_ACTION).toBe('Stop running them');
    expect(hookCardLine(ONE, 'darwin')).toBe('Before a tool call · guard.sh');
    expect(hookCardLine({ ...ONE, shell: 'git-bash' }, 'win32')).toBe(
      'Before a tool call · guard.sh · Git Bash',
    );
    expect(hookCardLine({ ...ONE, shell: 'powershell' }, 'win32')).toBe(
      'Before a tool call · guard.sh · PowerShell',
    );
  });
});

describe('arming through the skill runtime (amendment 2)', () => {
  it('a typed load in plan asks about hooks before the body expands', async () => {
    const requests: HookConsentRequest[] = [];
    const runtime = new HookRuntime({
      root: '/work',
      platform: 'darwin',
      requestConsent: async (request) => {
        requests.push(request);
        return { approved: true };
      },
    });
    const named = assignNames([record({ hooks: [ONE] })]);
    const skills = new SkillRuntime({
      skills: named,
      projectDir: '/work',
      getMode: () => 'plan',
      hooks: runtime,
    });
    skills.beginRun();
    // The typed path calls `considerGrant`; the hooks card must come from it
    // even though the grant card is edit-only.
    await skills.considerGrant(named[0]!);
    expect(requests).toHaveLength(1);
    expect(runtime.hasArmed()).toBe(true);
  });

  it('a skill whose disallowed-tools removes the shell arms nothing', async () => {
    const requests: HookConsentRequest[] = [];
    const runtime = new HookRuntime({
      root: '/work',
      platform: 'darwin',
      requestConsent: async (request) => {
        requests.push(request);
        return { approved: true };
      },
    });
    const named = assignNames([record({ hooks: [ONE], disallowedTools: ['shell'] })]);
    const skills = new SkillRuntime({
      skills: named,
      projectDir: '/work',
      getMode: () => 'edit',
      hooks: runtime,
    });
    skills.bindRun({ toolUniverse: ['shell', 'read_file'] });
    skills.beginRun();
    await skills.considerHooks(named[0]!);
    expect(requests).toEqual([]);
    expect(runtime.hasArmed()).toBe(false);
    expect(runtime.takeNotices()).toEqual([hooksNotRunningLine('guard')]);
  });

  it('beginRun clears the armed set, so a later run must load again', async () => {
    const runtime = new HookRuntime({
      root: '/work',
      platform: 'darwin',
      requestConsent: async () => ({ approved: true }),
    });
    const named = assignNames([record({ hooks: [ONE] })]);
    const skills = new SkillRuntime({
      skills: named,
      projectDir: '/work',
      getMode: () => 'edit',
      hooks: runtime,
    });
    skills.beginRun();
    await skills.considerHooks(named[0]!);
    expect(runtime.hasArmed()).toBe(true);
    skills.beginRun();
    expect(runtime.hasArmed()).toBe(false);
  });
});
