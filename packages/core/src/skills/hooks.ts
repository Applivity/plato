/**
 * Skill `hooks` (Box 3, 2026-12-04).
 *
 * A skill may ship shell commands that run around a model tool call. Plato
 * treats them as **code the person consents to**, not as a grant: the card at
 * load is explicit, the consent is per skill and per command set, and a hook is
 * active for one run only (RND-skills-hooks-build-20261204.md, B-1..B-4).
 *
 * This module owns the field: parse the frontmatter block, expand the two
 * supported variables, resolve the shell, compile the matcher, hash the set and
 * hold the card copy. It does not spawn: the host supplies the process runner
 * exactly as it supplies `runCommand` for shell blocks.
 *
 * Round 1 covers `PreToolUse` (block only), `PostToolUse` and
 * `PostToolUseFailure`. A hook may block one call or add labelled context; it
 * may never allow, defer, rewrite an input, or stop the run (B-7).
 */
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { delimiter, win32 } from 'node:path';
import {
  expandKnownVariables,
  PROJECT_DIR,
  SKILL_DIR,
  type UsedVariable,
} from './allowed.js';

export type HookEvent = 'PreToolUse' | 'PostToolUse' | 'PostToolUseFailure';

/** The round-1 events, in the order the card and the hash use. */
export const HOOK_EVENTS: readonly HookEvent[] = [
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
];

export type HookShell = 'bash' | 'powershell' | 'git-bash';

/** One hook, fully resolved: what the card shows and what the runner runs. */
export interface CompiledHook {
  event: HookEvent;
  /** As written; null means every tool. */
  matcher: string | null;
  /** The command after `${...}` expansion. */
  command: string;
  shell: HookShell;
  timeoutMs: number;
  once: boolean;
}

/** One hook entry as the frontmatter wrote it, before any decision. */
export interface RawHook {
  event: string;
  matcher: string | null;
  fields: Record<string, unknown>;
}

/** The size caps of section 7. Over either, no hook from the skill runs. */
export const MAX_HOOKS_PER_SKILL = 32;
export const MAX_HOOK_COMMAND_CHARS = 16_384;

/** B-12: 30 s by default, never more than 120 s. */
export const DEFAULT_HOOK_TIMEOUT_MS = 30_000;
export const MAX_HOOK_TIMEOUT_MS = 120_000;

/** B-13: `additionalContext` is cut here before it enters the conversation. */
export const MAX_HOOK_CONTEXT_CHARS = 10_000;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

interface YamlLine {
  indent: number;
  text: string;
}

/**
 * A tiny indentation reader for the one structure this field has: maps, lists
 * and scalars. Tolerant on purpose — a block Plato cannot read drops the hooks
 * it contains, never the skill (section 7.1).
 */
function yamlLines(raw: string): YamlLine[] {
  const out: YamlLine[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const expanded = line.replace(/\t/g, '  ');
    const text = expanded.trim();
    if (text.length === 0 || text.startsWith('#')) continue;
    out.push({ indent: expanded.length - expanded.trimStart().length, text });
  }
  return out;
}

/** One scalar. Never throws: an unreadable quote keeps the text as written. */
function yamlScalar(raw: string): string {
  const text = raw.trim();
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) return text.slice(1);
    return text
      .slice(1, -1)
      .replace(/\\(["\\])/g, '$1')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t');
  }
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) return text.slice(1);
    return text.slice(1, -1).replace(/''/g, "'");
  }
  const comment = text.search(/[ \t]#/);
  return (comment < 0 ? text : text.slice(0, comment)).trim();
}

/** A `|` or `>` block scalar, with `-`/`+` chomping. */
function yamlBlockScalar(
  lines: readonly YamlLine[],
  state: { at: number },
  parentIndent: number,
  indicator: string,
): string {
  const collected: YamlLine[] = [];
  while (state.at < lines.length && lines[state.at]!.indent > parentIndent) {
    collected.push(lines[state.at]!);
    state.at++;
  }
  let indent = Number.POSITIVE_INFINITY;
  for (const line of collected) indent = Math.min(indent, line.indent);
  if (!Number.isFinite(indent)) indent = parentIndent + 1;
  const stripped = collected.map((line) => ' '.repeat(line.indent - indent) + line.text);
  let value = indicator.startsWith('|') ? stripped.join('\n') : stripped.join(' ');
  if (indicator.endsWith('-')) return value;
  return `${value}\n`;
}

function yamlMap(
  lines: readonly YamlLine[],
  state: { at: number },
  indent: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  while (state.at < lines.length) {
    const line = lines[state.at]!;
    if (line.indent !== indent || line.text === '-' || line.text.startsWith('- ')) break;
    const match = /^([^:]+):(?:[ \t]+(.*))?$/.exec(line.text);
    if (match === null) {
      state.at++;
      continue;
    }
    const key = match[1]!.trim();
    const rest = (match[2] ?? '').trim();
    state.at++;
    if (rest.length === 0) {
      const next = lines[state.at];
      out[key] =
        next !== undefined && next.indent > indent
          ? yamlNode(lines, state, next.indent)
          : null;
    } else if (/^[|>][+-]?$/.test(rest)) {
      out[key] = yamlBlockScalar(lines, state, indent, rest);
    } else {
      out[key] = yamlScalar(rest);
    }
  }
  return out;
}

function yamlNode(
  lines: readonly YamlLine[],
  state: { at: number },
  indent: number,
): unknown {
  const first = lines[state.at];
  if (first === undefined || first.indent < indent) return null;
  if (first.text === '-' || first.text.startsWith('- ')) {
    return yamlSeq(lines, state, first.indent);
  }
  return yamlMap(lines, state, first.indent);
}

function yamlSeq(
  linesIn: readonly YamlLine[],
  state: { at: number },
  indent: number,
): unknown[] {
  let lines = linesIn;
  const out: unknown[] = [];
  while (state.at < lines.length) {
    const line = lines[state.at]!;
    if (line.indent !== indent || (line.text !== '-' && !line.text.startsWith('- '))) {
      break;
    }
    const rest = line.text === '-' ? '' : line.text.slice(2).trim();
    if (rest.length === 0) {
      state.at++;
      const next = lines[state.at];
      out.push(
        next !== undefined && next.indent > indent ? yamlNode(lines, state, next.indent) : null,
      );
      continue;
    }
    // `- key: value` starts a map at the column after the marker. Rewrite this
    // line to be that map's first line and let the map consume the rest.
    const childIndent = line.indent + 2;
    lines = [...lines.slice(0, state.at), { indent: childIndent, text: rest }, ...lines.slice(state.at + 1)];
    if (rest === '-' || rest.startsWith('- ')) {
      out.push(yamlScalar(rest));
      state.at++;
      continue;
    }
    out.push(yamlMap(lines, state, childIndent));
  }
  return out;
}

function parseHooksYaml(raw: string): unknown {
  const lines = yamlLines(raw);
  const state = { at: 0 };
  if (lines.length === 0) return null;
  return yamlNode(lines, state, lines[0]!.indent);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Event names are matched case-insensitively; an unknown one is ignored. */
export function hookEventOf(name: string): HookEvent | null {
  const key = name.trim().toLowerCase();
  return HOOK_EVENTS.find((event) => event.toLowerCase() === key) ?? null;
}

/**
 * The `hooks` frontmatter value as written (`{ nested: string }` from the
 * parser), flattened to one entry per hook. A group without a `hooks:` list is
 * read as a single command, which is what the tolerant shape needs.
 */
export function parseHooksValue(value: unknown): RawHook[] {
  let tree: unknown = value;
  if (typeof value === 'string') tree = parseHooksYaml(value);
  else if (isRecord(value) && typeof value['nested'] === 'string') {
    tree = parseHooksYaml(value['nested'] as string);
  }
  if (!isRecord(tree)) return [];

  const out: RawHook[] = [];
  for (const [name, groups] of Object.entries(tree)) {
    const event = hookEventOf(name);
    if (event === null) continue;
    const list = Array.isArray(groups) ? groups : [groups];
    for (const group of list) {
      if (!isRecord(group)) continue;
      const matcherRaw = group['matcher'];
      const matcher =
        typeof matcherRaw === 'string'
          ? matcherRaw
          : typeof matcherRaw === 'number'
            ? String(matcherRaw)
            : null;
      const inner = group['hooks'];
      const entries = Array.isArray(inner) ? inner : [group];
      for (const entry of entries) {
        if (!isRecord(entry)) continue;
        out.push({ event, matcher, fields: entry });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shell resolution (section 3)
// ---------------------------------------------------------------------------

type Env = Record<string, string | undefined>;

/** The executable a shell needs, or null when this machine has none. */
export function findGitBash(
  env: Env = process.env,
  exists: (path: string) => boolean = existsSync,
): string | null {
  const override = env['PLATO_GIT_BASH_PATH'];
  if (override !== undefined && override.length > 0 && exists(override)) return override;

  const extensions = ['.exe', ''];
  for (const dir of (env['PATH'] ?? env['Path'] ?? '').split(win32.delimiter)) {
    if (dir.length === 0) continue;
    for (const ext of extensions) {
      const candidate = win32.join(dir, `bash${ext}`);
      if (exists(candidate)) return candidate;
    }
  }
  const programFiles = env['ProgramFiles'] ?? 'C:\\Program Files';
  const programFiles86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const localAppData = env['LOCALAPPDATA'] ?? '';
  const candidates = [
    win32.join(programFiles, 'Git', 'bin', 'bash.exe'),
    win32.join(programFiles, 'Git', 'usr', 'bin', 'bash.exe'),
    win32.join(programFiles86, 'Git', 'bin', 'bash.exe'),
    ...(localAppData.length === 0
      ? []
      : [win32.join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe')]),
  ];
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** `pwsh` on PATH (PowerShell 7+), or null. */
export function findPwsh(
  env: Env = process.env,
  exists: (path: string) => boolean = existsSync,
): string | null {
  const override = env['PLATO_PWSH_PATH'];
  if (override !== undefined && override.length > 0 && exists(override)) return override;
  for (const dir of (env['PATH'] ?? env['Path'] ?? '').split(delimiter)) {
    if (dir.length === 0) continue;
    const candidate = win32.join(dir, 'pwsh.exe');
    if (exists(candidate)) return candidate;
    const posix = `${dir}/pwsh`;
    if (exists(posix)) return posix;
  }
  return null;
}

export type ShellResolution =
  | { ok: true; shell: HookShell }
  | { ok: false; reason: 'powershell-missing' | 'git-bash-missing' };

/**
 * B-5 / section 3.5: which shell this hook runs in, or why it is not offered.
 * A named shell is never silently replaced by another one (section 4).
 */
export function resolveHookShell(
  requested: 'bash' | 'powershell' | null,
  platform: NodeJS.Platform = process.platform,
  env: Env = process.env,
  exists: (path: string) => boolean = existsSync,
): ShellResolution {
  if (platform === 'win32') {
    if (requested === 'powershell') return { ok: true, shell: 'powershell' };
    const git = findGitBash(env, exists);
    if (requested === 'bash') {
      return git === null ? { ok: false, reason: 'git-bash-missing' } : { ok: true, shell: 'git-bash' };
    }
    return git === null ? { ok: true, shell: 'powershell' } : { ok: true, shell: 'git-bash' };
  }
  if (requested === 'powershell') {
    return findPwsh(env, exists) === null
      ? { ok: false, reason: 'powershell-missing' }
      : { ok: true, shell: 'powershell' };
  }
  return { ok: true, shell: 'bash' };
}

/** The argv a host hands to `execFile`; it never adds a shell wrapper. */
export interface HookShellCommand {
  file: string;
  args: string[];
  /** Windows only: keeps a console window from flashing for the child. */
  windowsHide?: boolean;
}

export function hookShellCommand(
  shell: HookShell,
  command: string,
  env: Env = process.env,
): HookShellCommand | null {
  if (shell === 'bash') return { file: '/bin/bash', args: ['-c', command] };
  if (shell === 'git-bash') {
    const file = findGitBash(env);
    return file === null ? null : { file, args: ['-c', command], windowsHide: true };
  }
  // -EncodedCommand takes UTF-16LE base64, so the command text never appears on
  // the command line and there is no quoting problem (section 3.3).
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  const file =
    findPwsh(env) ?? (process.platform === 'win32' ? 'powershell.exe' : 'pwsh');
  return {
    file,
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    windowsHide: true,
  };
}

// ---------------------------------------------------------------------------
// Compiling
// ---------------------------------------------------------------------------

export interface HookCompileInput {
  platform?: NodeJS.Platform;
  env?: Env;
  exists?: (path: string) => boolean;
  /** `${CLAUDE_SKILL_DIR}` — the imported copy's folder. */
  skillDir?: string;
  /** `${CLAUDE_PROJECT_DIR}` — the workspace root. */
  projectDir?: string;
}

export interface CompiledHookSet {
  hooks: CompiledHook[];
  /** Person-facing lines for entries (or the whole set) not offered. */
  notes: string[];
  /** True when a size cap was exceeded; `hooks` is then empty. */
  overCap: boolean;
}

/** Characters in a substituted path that would change how a shell parses it. */
const UNSAFE_SUBSTITUTED = /["'`$\\!\n\r]/;

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

function booleanOf(value: unknown): boolean {
  return value === true || value === 'true' || value === 'yes' || value === 'on';
}

/** One line per dropped hook; the person must see that it is not offered. */
export const HOOK_NOT_OFFERED = 'One hook was not offered';

function notOffered(reason: string): string {
  return `${HOOK_NOT_OFFERED}: ${reason}`;
}

/** Compile one skill's raw hooks for this platform. */
export function compileHooks(
  raw: readonly RawHook[],
  input: HookCompileInput = {},
): CompiledHookSet {
  const platform = input.platform ?? process.platform;
  const env = input.env ?? process.env;
  const exists = input.exists ?? existsSync;
  const notes: string[] = [];
  const hooks: CompiledHook[] = [];

  for (const hook of raw) {
    const event = hookEventOf(hook.event);
    if (event === null) continue;
    const fields = hook.fields;

    const type = textOf(fields['type']);
    if (type !== undefined && type !== 'command') {
      notes.push(notOffered(`its type is "${type}", not "command".`));
      continue;
    }
    if (fields['if'] !== undefined) {
      notes.push(notOffered('it uses "if", which Plato does not support yet.'));
      continue;
    }
    const rawCommand = textOf(fields['command']);
    if (rawCommand === undefined || rawCommand.trim().length === 0) {
      notes.push(notOffered('it has no command.'));
      continue;
    }

    // Windows paths are substituted with forward slashes: PowerShell and Git
    // Bash both accept them, and a backslash is one of the characters that
    // would otherwise drop every hook that names a folder (D3, review
    // 2026-12-04). Only the SUBSTITUTED value is normalized; backslashes the
    // author wrote in the command stay as written.
    const values = {
      ...(input.skillDir === undefined ? {} : { skillDir: normalizeSubstituted(input.skillDir) }),
      ...(input.projectDir === undefined
        ? {}
        : { projectDir: normalizeSubstituted(input.projectDir) }),
    };
    const expanded = expandKnownVariables(rawCommand, values);
    if (!expanded.ok) {
      notes.push(notOffered(`it uses ${expanded.token}, which Plato does not set.`));
      continue;
    }
    // A substituted path goes into a shell command, so a character that would
    // change the shell's parsing drops the hook rather than widening it.
    const unsafe = unsafeSubstitution(expanded.used, values);
    if (unsafe !== null) {
      notes.push(
        notOffered(
          `the path ${unsafe} contains a character that would change how the shell reads the command.`,
        ),
      );
      continue;
    }

    const shellField = textOf(fields['shell']);
    if (shellField !== undefined && shellField !== 'bash' && shellField !== 'powershell') {
      notes.push(notOffered(`its shell "${shellField}" is not supported.`));
      continue;
    }
    const resolved = resolveHookShell(
      (shellField as 'bash' | 'powershell' | undefined) ?? null,
      platform,
      env,
      exists,
    );
    if (!resolved.ok) {
      notes.push(
        notOffered(
          resolved.reason === 'powershell-missing'
            ? 'PowerShell is not installed.'
            : 'Git Bash is not installed, and the hook asks for bash.',
        ),
      );
      continue;
    }

    const matcher = hook.matcher === null ? null : hook.matcher.trim();
    if (matcher !== null && !matcherIsValid(matcher)) {
      notes.push(notOffered(`its matcher "${matcher}" is not a valid pattern.`));
      continue;
    }

    const timeoutSeconds = Number(textOf(fields['timeout']) ?? Number.NaN);
    const timeoutMs = Number.isFinite(timeoutSeconds)
      ? clampTimeout(timeoutSeconds * 1000)
      : DEFAULT_HOOK_TIMEOUT_MS;

    hooks.push({
      event,
      matcher,
      command: expanded.text,
      shell: resolved.shell,
      timeoutMs,
      once: booleanOf(fields['once']),
    });
  }

  const chars = hooks.reduce((sum, hook) => sum + hook.command.length, 0);
  if (hooks.length > MAX_HOOKS_PER_SKILL || chars > MAX_HOOK_COMMAND_CHARS) {
    return {
      hooks: [],
      notes: [
        `This skill defines too many hooks (${hooks.length} hooks, ${chars} characters of commands). None of them will run.`,
      ],
      overCap: true,
    };
  }
  return { hooks, notes, overCap: false };
}

/** A Windows path as the shell will receive it: forward slashes. */
function normalizeSubstituted(path: string): string {
  return path.replace(/\\/g, '/');
}

function unsafeSubstitution(
  used: readonly UsedVariable[],
  values: { skillDir?: string; projectDir?: string },
): string | null {
  if (
    used.includes('skill') &&
    values.skillDir !== undefined &&
    UNSAFE_SUBSTITUTED.test(values.skillDir)
  ) {
    return values.skillDir;
  }
  if (
    used.includes('project') &&
    values.projectDir !== undefined &&
    UNSAFE_SUBSTITUTED.test(values.projectDir)
  ) {
    return values.projectDir;
  }
  return null;
}

export function clampTimeout(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_HOOK_TIMEOUT_MS;
  return Math.min(MAX_HOOK_TIMEOUT_MS, Math.max(1000, Math.round(ms)));
}

// ---------------------------------------------------------------------------
// Matcher (section 7)
// ---------------------------------------------------------------------------

/** The shape that names exact names (or a `|`/`,` list) rather than a regex. */
const MATCHER_LITERAL = /^[A-Za-z0-9_\- ,|]+$/;

export function matcherIsValid(matcher: string): boolean {
  if (matcher === '' || matcher === '*' || MATCHER_LITERAL.test(matcher)) return true;
  try {
    new RegExp(matcher);
    return true;
  } catch {
    return false;
  }
}

/** Does this matcher cover this Claude-vocabulary tool name? */
export function matcherMatches(matcher: string | null, toolName: string): boolean {
  if (matcher === null) return true;
  const text = matcher.trim();
  if (text.length === 0 || text === '*') return true;
  if (MATCHER_LITERAL.test(text)) {
    return text
      .split(/[|,]/)
      .map((name) => name.trim())
      .filter((name) => name.length > 0)
      .includes(toolName);
  }
  try {
    return new RegExp(text).test(toolName);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// The hash and the key (section 5)
// ---------------------------------------------------------------------------

function compareHooks(a: CompiledHook, b: CompiledHook): number {
  if (a.event !== b.event) return a.event < b.event ? -1 : 1;
  const am = a.matcher ?? '';
  const bm = b.matcher ?? '';
  if (am !== bm) return am < bm ? -1 : 1;
  return a.command < b.command ? -1 : a.command > b.command ? 1 : 0;
}

/** SHA-256 of the canonical set: sorted, key order fixed, no whitespace. */
export function hookSetHash(hooks: readonly CompiledHook[]): string {
  const canonical = [...hooks].sort(compareHooks).map((hook) => ({
    event: hook.event,
    matcher: hook.matcher,
    command: hook.command,
    shell: hook.shell,
    timeoutMs: hook.timeoutMs,
    once: hook.once,
  }));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

// ---------------------------------------------------------------------------
// Claude vocabulary (section 1.2)
// ---------------------------------------------------------------------------

export interface ClaudeCall {
  toolName: string;
  toolInput: Record<string, unknown>;
  /** Set for a tool with no Claude equivalent. */
  platoToolName?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function obj(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** Present Plato's tools in Claude's vocabulary, with Claude's arguments. */
export function claudeCall(platoTool: string, args: Record<string, unknown>): ClaudeCall {
  const path = str(args['path']) ?? str(args['file_path']) ?? '';
  switch (platoTool) {
    case 'shell':
      return {
        toolName: 'Bash',
        toolInput: {
          command: str(args['command']) ?? '',
          run_in_background: args['run_in_background'] === true,
        },
      };
    case 'write_file':
      return {
        toolName: 'Write',
        toolInput: { file_path: path, content: str(args['content']) ?? '' },
      };
    case 'apply_diff': {
      const diffs = Array.isArray(args['diffs']) ? args['diffs'].map(obj) : [];
      if (diffs.length === 1) {
        return {
          toolName: 'Edit',
          toolInput: {
            file_path: path,
            old_string: str(diffs[0]!['search']) ?? '',
            new_string: str(diffs[0]!['replace']) ?? '',
          },
        };
      }
      return {
        toolName: 'MultiEdit',
        toolInput: {
          file_path: path,
          edits: diffs.map((diff) => ({
            old_string: str(diff['search']) ?? '',
            new_string: str(diff['replace']) ?? '',
          })),
        },
      };
    }
    case 'apply_patch': {
      const patches = Array.isArray(args['patches']) ? args['patches'].map(obj) : [];
      const edits: Array<Record<string, unknown>> = [];
      for (const patch of patches) {
        const diffs = Array.isArray(patch['diffs']) ? patch['diffs'].map(obj) : [];
        for (const diff of diffs) {
          edits.push({
            file_path: str(patch['path']) ?? '',
            old_string: str(diff['search']) ?? '',
            new_string: str(diff['replace']) ?? '',
          });
        }
      }
      return { toolName: 'MultiEdit', toolInput: { edits } };
    }
    case 'read_file': {
      const input: Record<string, unknown> = { file_path: path };
      if (typeof args['offset'] === 'number') input['offset'] = args['offset'];
      if (typeof args['limit'] === 'number') input['limit'] = args['limit'];
      return { toolName: 'Read', toolInput: input };
    }
    case 'read_image':
      return { toolName: 'Read', toolInput: { file_path: path } };
    case 'list_dir':
      return { toolName: 'LS', toolInput: { path: str(args['path']) ?? '' } };
    case 'grep': {
      const input: Record<string, unknown> = { pattern: str(args['pattern']) ?? '' };
      if (str(args['path']) !== undefined) input['path'] = args['path'];
      if (str(args['glob']) !== undefined) input['glob'] = args['glob'];
      return { toolName: 'Grep', toolInput: input };
    }
    case 'glob':
      return { toolName: 'Glob', toolInput: { pattern: str(args['pattern']) ?? '' } };
    case 'web_fetch':
      return { toolName: 'WebFetch', toolInput: { url: str(args['url']) ?? '' } };
    case 'todo_write':
      return { toolName: 'TodoWrite', toolInput: { ...args } };
    case 'ask_user':
      return { toolName: 'AskUserQuestion', toolInput: { ...args } };
    case 'skill': {
      const input: Record<string, unknown> = { name: str(args['name']) ?? '' };
      if (str(args['args']) !== undefined) input['args'] = args['args'];
      return { toolName: 'Skill', toolInput: input };
    }
    default:
      // An MCP name is already `mcp__<server>__<tool>`.
      if (platoTool.startsWith('mcp_')) {
        return { toolName: platoTool, toolInput: { ...args } };
      }
      return { toolName: platoTool, toolInput: { ...args }, platoToolName: platoTool };
  }
}

// ---------------------------------------------------------------------------
// The stdin payload (section 1)
// ---------------------------------------------------------------------------

export interface HookPayloadInput {
  sessionId: string;
  runId: string;
  transcriptPath?: string;
  cwd: string;
  mode: 'plan' | 'edit' | 'auto';
  event: HookEvent;
  toolName: string;
  toolInput: Record<string, unknown>;
  toolUseId: string;
  toolResponse?: { ok: boolean; output: string; timeout?: boolean };
}

/** One JSON object, UTF-8, key order fixed; fields that do not apply omitted. */
export function hookPayload(input: HookPayloadInput): string {
  const payload: Record<string, unknown> = {
    session_id: input.sessionId,
    prompt_id: input.runId,
  };
  if (input.transcriptPath !== undefined) payload['transcript_path'] = input.transcriptPath;
  payload['cwd'] = input.cwd;
  payload['permission_mode'] = input.mode;
  payload['hook_event_name'] = input.event;
  payload['tool_name'] = input.toolName;
  payload['tool_input'] = input.toolInput;
  payload['tool_use_id'] = input.toolUseId;
  if (input.toolResponse !== undefined) {
    payload['tool_response'] = {
      ok: input.toolResponse.ok,
      output: input.toolResponse.output,
      ...(input.toolResponse.timeout === true ? { timeout: true } : {}),
    };
  }
  return JSON.stringify(payload);
}

// ---------------------------------------------------------------------------
// Card copy (section 9)
// ---------------------------------------------------------------------------

export const HOOK_CARD_TITLE = 'Let this skill run its commands?';
export const HOOK_CAUTION_LEAD = 'Plato cannot check this code.';
export const HOOK_CAUTION_BODY = 'These commands run with your permissions.';
export const HOOK_CARD_FOOT = 'They run only while this skill is working.';

/** The options, in order; the first is the default. */
export const HOOK_CARD_OPTIONS = [
  'Allow this time',
  'Allow for this session',
  'Do not run them',
] as const;

/** The moment a hook runs, as the card states it. */
export const HOOK_MOMENTS: Readonly<Record<HookEvent, string>> = {
  PreToolUse: 'Before a tool call',
  PostToolUse: 'After a tool call',
  PostToolUseFailure: 'After a failed tool call',
};

export function hookCardBody(skill: string): string {
  return `The skill "${skill}" wants to run these commands by itself while it works:`;
}

/**
 * One card line: `<moment> · <command>`, plus the shell on Windows only. The
 * host draws the caution from `HOOK_CAUTION_LEAD` and `HOOK_CAUTION_BODY`.
 */
export function hookCardLine(hook: CompiledHook, platform: NodeJS.Platform): string {
  const shell =
    platform === 'win32'
      ? ` · ${hook.shell === 'git-bash' ? 'Git Bash' : hook.shell === 'powershell' ? 'PowerShell' : 'Bash'}`
      : '';
  return `${HOOK_MOMENTS[hook.event]} · ${hook.command}${shell}`;
}

/** After "Allow this time". */
export const HOOKS_ALLOWED_RUN_LINE = 'Hooks: allowed for this run.';
/** After "Allow for this session". */
export const HOOKS_ALLOWED_SESSION_LINE = 'Hooks: allowed for this session.';
/** The /skills row after a decline. */
export const HOOKS_DECLINED_LINE = 'Hooks: will not run.';
/** The /skills action on an allowed row. */
export const HOOK_STOP_ACTION = 'Stop running them';

/** The line a skill load carries when its hooks are not armed. */
export function hooksNotRunningLine(skill: string): string {
  return `The skill "${skill}" defines hooks. They will not run.`;
}

/** What the model is told so it does not rely on a guard that is off. */
export function hooksModelNote(skill: string): string {
  return `Hooks from the skill "${skill}" are not running. Do not rely on them.`;
}

/** A hook block is a tool result; the sentence names the skill and the reason. */
export function hookBlockMessage(skill: string, reason: string): string {
  const text = reason.trim();
  return text.length === 0
    ? `The skill "${skill}" stopped this call.`
    : `The skill "${skill}" stopped this call: ${text}`;
}

/**
 * A successful hook's `additionalContext`, labelled for the model. The person
 * has consented to the hook running, never to treating its words as Plato's.
 */
export function hookContextBlock(skill: string, text: string): string {
  return `A hook from the skill "${skill}" added this. Plato did not check it.\n${text}`;
}

/** Fail-open notice: the hook could not run, the call continues (B-11). */
export function hookFailedNotice(skill: string): string {
  return `A hook from the skill "${skill}" could not run. Plato let the call continue.`;
}

export function hookTimeoutNotice(skill: string): string {
  return `A hook from the skill "${skill}" took too long and was stopped. Plato let the call continue.`;
}

/** The tokens this module expands, re-exported for the card's drop line. */
export { SKILL_DIR, PROJECT_DIR };
