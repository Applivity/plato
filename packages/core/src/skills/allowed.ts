/**
 * `allowed-tools` as a card-gated grant (Box 2, 2026-12-03).
 *
 * A grant may turn `ask` into `allow` and nothing else. `deny` stays deny, a
 * secret or containment refusal still comes first, and `disallowed-tools` is
 * subtracted before a grant is offered or consulted. The grammar follows
 * Claude's (RND-skills-allowed-tools-20261203.md): a bare name is the whole
 * tool, `Bash(...)` is matched as exact, trailing-`:*` prefix or wildcard, and
 * a name this build does not know is inert.
 *
 * Two things are deliberately NOT Claude's:
 *
 * 1. **A shell grant applies only to a command `tokenize()` can prove** is a
 *    plain sequence of words. A command with `;`, `&&`, `|`, a redirection, a
 *    substitution or a glob asks as it does today. The trade is the read-only
 *    allowlist's: a false negative costs one click, a false positive runs a
 *    command.
 * 2. **A `${...}` value is inserted as ONE LITERAL SEGMENT and never
 *    re-scanned.** A skill folder whose path holds `*`, `)`, `\` or `:*`
 *    therefore widens nothing; an unresolvable variable drops the entry.
 *
 * On Windows every shell entry is inert: the tokenizer describes bash, not
 * `cmd.exe` (M0, D49cf). File-tool entries still work.
 */
import { decide } from '../runtime/modes.js';
import { tokenize } from '../security/readOnlyShell.js';
import { platoToolsFor } from './disallowed.js';

export type GrantKind = 'whole' | 'exact' | 'prefix' | 'wildcard';

/** One literal run, or one `*`. A variable value is always ONE literal. */
export type GrantSegment = { literal: string } | { wildcard: true };

/** One compiled rule: one entry mapped to one Plato tool. */
export interface ToolGrant {
  /** The entry as written, trimmed; what the card and /skills row show. */
  display: string;
  /** One Plato tool this entry grants. */
  tool: string;
  kind: GrantKind;
  /** Content segments; a single literal for exact/prefix, empty for whole. */
  segments: readonly GrantSegment[];
}

export interface GrantCompileInput {
  /** Defaults to `process.platform`. Shell entries are inert on `win32`. */
  platform?: NodeJS.Platform;
  /** `${CLAUDE_SKILL_DIR}` — the imported copy's folder. */
  skillDir?: string;
  /** `${CLAUDE_PROJECT_DIR}` — the workspace root. */
  projectDir?: string;
}

export const SKILL_DIR = '${CLAUDE_SKILL_DIR}';
export const PROJECT_DIR = '${CLAUDE_PROJECT_DIR}';

/** Any `${...}` token; the two supported ones are checked by value. */
const VARIABLE = /\$\{([^}]*)\}/g;

/** Which of the two supported variables a piece of text used. */
export type UsedVariable = 'skill' | 'project';

/**
 * The result of expanding the two supported variables. On failure `token` is
 * the first `${...}` that could not be honoured — either an unknown name or a
 * supported one with no value. Box 3's hooks report that token to the person;
 * Box 2's grants simply drop the entry.
 */
export type VariableExpansion =
  | { ok: true; text: string; used: readonly UsedVariable[] }
  | { ok: false; token: string };

/**
 * Expand `${CLAUDE_SKILL_DIR}` and `${CLAUDE_PROJECT_DIR}` as plain text. One
 * implementation, two callers (Box 2 grants, Box 3 hooks). The replacement is
 * a function, so a `$` or a backtick in a value is never rescanned.
 */
export function expandKnownVariables(
  text: string,
  values: { skillDir?: string; projectDir?: string },
): VariableExpansion {
  const used = new Set<UsedVariable>();
  let unknown: string | null = null;
  const out = text.replace(VARIABLE, (whole) => {
    if (whole === SKILL_DIR && values.skillDir !== undefined) {
      used.add('skill');
      return values.skillDir;
    }
    if (whole === PROJECT_DIR && values.projectDir !== undefined) {
      used.add('project');
      return values.projectDir;
    }
    if (unknown === null) unknown = whole;
    return whole;
  });
  if (unknown !== null) return { ok: false, token: unknown };
  return { ok: true, text: out, used: [...used] };
}

/** Split `Tool` or `Tool(content)`; `content` is null for a bare name. */
function splitEntry(entry: string): { name: string; content: string | null } {
  const match = /^([^()]*)\((.*)\)$/s.exec(entry);
  if (match === null) return { name: entry.trim(), content: null };
  return { name: match[1]!.trim(), content: match[2]! };
}

/**
 * Expand the two supported variables, as plain text. Returns null when one is
 * unresolved OR when the entry names any other `${...}` token: an unknown
 * variable is not something Plato can honour, so the entry buys nothing and is
 * dropped (review 2026-12-03, the plugin-root case). A bare `$` is literal.
 * The replacement is a function, so a `$` in a value is never re-scanned.
 */
function expandVariables(text: string, input: GrantCompileInput): string | null {
  const expanded = expandKnownVariables(text, {
    ...(input.skillDir === undefined ? {} : { skillDir: input.skillDir }),
    ...(input.projectDir === undefined ? {} : { projectDir: input.projectDir }),
  });
  return expanded.ok ? expanded.text : null;
}

/**
 * Compile a wildcard content into literal and wildcard segments. Every
 * `${...}` value becomes ONE literal segment and is never scanned again, so a
 * `*` in a path stays a `*` in the path.
 */
function compileSegments(content: string, input: GrantCompileInput): GrantSegment[] | null {
  const segments: GrantSegment[] = [];
  let literal = '';
  const flush = (): void => {
    if (literal.length > 0) segments.push({ literal });
    literal = '';
  };
  let i = 0;
  while (i < content.length) {
    if (content[i] === '$' && content[i + 1] === '{') {
      const close = content.indexOf('}', i + 2);
      if (close >= 0) {
        const token = content.slice(i, close + 1);
        if (token !== SKILL_DIR && token !== PROJECT_DIR) return null;
        const value = token === SKILL_DIR ? input.skillDir : input.projectDir;
        if (value === undefined) return null;
        flush();
        segments.push({ literal: value });
        i = close + 1;
        continue;
      }
      // An unclosed `${` is not a token; it stays literal below.
    }
    if (content[i] === '*') {
      flush();
      segments.push({ wildcard: true });
      i++;
      continue;
    }
    literal += content[i]!;
    i++;
  }
  flush();
  return segments;
}

/** A stable key for a compiled rule, used to dedupe and to compare grants. */
export function grantKey(grant: Pick<ToolGrant, 'tool' | 'kind' | 'segments'>): string {
  const segments = grant.segments
    .map((segment) => ('literal' in segment ? `L${segment.literal.length}:${segment.literal}` : 'W'))
    .join('');
  return `${grant.tool}\u0000${grant.kind}\u0000${segments}`;
}

/**
 * Compile every entry this build honours on this platform. Foreign names,
 * non-shell entries with content, shell entries on Windows, and entries with
 * an unresolvable variable are dropped silently.
 */
export function compiledGrants(
  entries: readonly string[],
  input: GrantCompileInput = {},
): ToolGrant[] {
  const platform = input.platform ?? process.platform;
  const out: ToolGrant[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) continue;
    const { name, content } = splitEntry(trimmed);
    if (name.length === 0) continue;
    const tools = platoToolsFor(name);
    if (tools === undefined) continue;
    const isShell = tools.length === 1 && tools[0] === 'shell';

    let kind: GrantKind;
    let segments: GrantSegment[] = [];
    if (content === null) {
      kind = 'whole';
    } else {
      const rule = content.trim();
      if (rule.length === 0 || rule === '*') {
        kind = 'whole';
      } else if (!isShell) {
        // A non-shell `Name(content)` is inert this round: Plato has no path
        // matcher wired for a grant yet, and a whole-tool grant it cannot
        // honour would overstate what approval buys.
        continue;
      } else if (platform === 'win32') {
        continue;
      } else {
        const prefix = /^(.*):\*$/s.exec(rule);
        if (prefix !== null) {
          const text = expandVariables(prefix[1]!, input);
          if (text === null || text.length === 0) continue;
          kind = 'prefix';
          segments = [{ literal: text }];
        } else if (rule.includes('*')) {
          const compiled = compileSegments(rule, input);
          if (compiled === null) continue;
          if (wildcardHead(compiled).length === 0) {
            // An empty head (`Bash(*foo)`, `Bash(**)`, or an empty variable
            // value before the `*`) matches every tokenisable command already.
            // Compile it as the whole tool, which is what the matcher does, so
            // the card carries the whole-shell warning (review 2026-12-03).
            kind = 'whole';
            segments = [];
          } else {
            kind = 'wildcard';
            segments = compiled;
          }
        } else {
          const text = expandVariables(rule, input);
          if (text === null || text.length === 0) continue;
          kind = 'exact';
          segments = [{ literal: text }];
        }
      }
    }
    // A shell entry on Windows is inert even as a bare name.
    if (isShell && platform === 'win32') continue;

    for (const tool of tools) {
      const grant: ToolGrant = { display: trimmed, tool, kind, segments };
      const key = grantKey(grant);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(grant);
    }
  }
  return out;
}

/** The text before the first `*`; what a wildcard rule anchors on. */
function wildcardHead(segments: readonly GrantSegment[]): string {
  let head = '';
  for (const segment of segments) {
    if (!('literal' in segment)) break;
    head += segment.literal;
  }
  return head;
}

/**
 * Does this grant cover this call? A shell grant needs a string command that
 * `tokenize()` can split; anything else fails closed.
 */
export function grantMatches(
  grant: ToolGrant,
  tool: string,
  args: Record<string, unknown>,
): boolean {
  if (grant.tool !== tool) return false;
  if (tool !== 'shell') return grant.kind === 'whole';

  const command = args['command'];
  if (typeof command !== 'string') return false;
  if (tokenize(command) === null) return false;
  if (grant.kind === 'whole') return true;

  const text = command.trim();
  if (grant.kind === 'exact') {
    const literal = grant.segments[0];
    return literal !== undefined && 'literal' in literal && text === literal.literal;
  }
  if (grant.kind === 'prefix') {
    const literal = grant.segments[0];
    if (literal === undefined || !('literal' in literal)) return false;
    return text === literal.literal || text.startsWith(`${literal.literal} `);
  }
  const head = wildcardHead(grant.segments);
  if (text.startsWith(head)) return true;
  // A trailing `" *"` also matches the bare command: `mkdir *` covers `mkdir`.
  return head.endsWith(' ') && text === head.slice(0, -1);
}

/**
 * The entries that change a verdict in `edit` on this platform (amendment 1).
 * A `Read` is already allowed in edit, so listing it would overstate the
 * grant. Inert entries are absent from `compiledGrants` already.
 */
export function cardGrants(
  grants: readonly ToolGrant[],
): ToolGrant[] {
  return grants.filter((grant) => decide(grant.tool, 'edit') === 'ask');
}

/**
 * The entries a grant card (and the import card's count line) may show:
 * honoured on this platform and verdict-changing in edit. Hosts use this so
 * the line and the list cannot disagree.
 */
export function grantCardDisplays(
  entries: readonly string[],
  input: GrantCompileInput = {},
): string[] {
  return grantDisplays(cardGrants(compiledGrants(entries, input)));
}

/** The distinct entries as written, in order, for the card and /skills row. */
export function grantDisplays(grants: readonly ToolGrant[]): string[] {
  const out: string[] = [];
  for (const grant of grants) {
    if (!out.includes(grant.display)) out.push(grant.display);
  }
  return out;
}

/** True when a grant covers every shell command; the card must warn about it. */
export function hasWholeShellGrant(grants: readonly ToolGrant[]): boolean {
  return grants.some((grant) => grant.tool === 'shell' && grant.kind === 'whole');
}

/**
 * The card's caution for a whole-tool shell grant. The sentence carries no
 * glyph: the host draws the icon (CLI `⚠`, editors a sized caution icon) and
 * attaches the tooltip (founder amendment 2026-12-03).
 */
export const EVERY_SHELL_WARNING = 'This allows every command.';

/** The editor tooltip for that caution. */
export const EVERY_SHELL_TOOLTIP =
  'This skill is asking for every command, not a specific one.';

/**
 * The exact user-facing copy for the grant card and the /skills rows (Box 2
 * copy brief, settled by the founder 2026-12-03). Hosts render these strings;
 * they must not invent their own. The user-facing word is "session", never
 * "conversation" or "card".
 */
export const GRANT_CARD_TITLE = 'Let this skill use these tools?';

/** The options, in order; the first is the default. */
export const GRANT_CARD_OPTIONS = [
  'Allow this time',
  'Allow for this session',
  'Ask every time',
] as const;

/** Body after the person declines the card. */
export const GRANT_KEEP_ASKING = 'The skill will run. Plato will ask before using these tools.';

/** The /skills section heading for session-lifetime grants. */
export const GRANT_CONVERSATION_HEADING = 'Allowed for this session';

/**
 * The card body: the intro line, a blank line, and one pattern per line with
 * two leading spaces. The whole-shell caution is the host's job — it renders
 * the icon and the sentence from `EVERY_SHELL_WARNING` when `wholeShell` is
 * true (founder amendment 2026-12-03). There is no plan line.
 */
export function grantCardBody(skill: string, patterns: readonly string[]): string {
  return [
    `The skill "${skill}" wants to use these tools without asking you each time:`,
    '',
    ...patterns.map((pattern) => `  ${pattern}`),
  ].join('\n');
}

/** After choosing the message scope: `Allowed this time: Read, Edit.` */
export function allowedForMessageLine(displays: readonly string[]): string {
  return `Allowed this time: ${displays.join(', ')}.`;
}

/** After choosing the session scope. */
export function allowedForConversationLine(displays: readonly string[]): string {
  return `Allowed for this session: ${displays.join(', ')}. You can change this in /skills.`;
}

/** The `/skills` per-skill row. */
export function skillsRowGrantLine(displays: readonly string[]): string {
  return `Wants to use without asking: ${displays.join(', ')}.`;
}

/** One row in the session section: `<pattern> (from <skill>)`. */
export function grantStoreRow(pattern: string, skill: string): string {
  return `${pattern} (from ${skill})`;
}

/** The /skills action label: `Ask again for <pattern>`. */
export function grantAskAgainAction(pattern: string): string {
  return `Ask again for ${pattern}`;
}

/** After a revoke: `Revoked. Plato asks before using <patterns> again.` */
export function grantRevokedLine(displays: readonly string[]): string {
  return `Revoked. Plato asks before using ${displays.join(', ')} again.`;
}
