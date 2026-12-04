/**
 * The skill file format (S-A), 2026-12-02.
 *
 * A skill is a folder with `SKILL.md`: optional YAML frontmatter, then the body
 * that becomes instructions to the model. Phase 1 reads a fixed field set and
 * PRESERVES everything else in the file (S-0.1/S-0.2); nothing here rewrites a
 * skill.
 *
 * The rules are the specification's (`RND-skills-build-spec-20261202.md`). The
 * three that were checked against Claude Code 2.1.332 are called out where they
 * appear: the BOM-tolerant frontmatter regex, the shell scanner, and the
 * argument append.
 */

import { parseHooksValue, type RawHook } from './hooks.js';

/** The required file name at a skill folder's root (S-A1). */
export const SKILL_FILE = 'SKILL.md';

/** Import guards measured from Claude's own sync limits (S-A14). */
export const SKILL_MD_MAX_BYTES = 1_048_576;
export const SKILL_FOLDER_MAX_BYTES = 16 * 1024 * 1024;

/** The maximum command-name length (S-A11 step 5). */
export const COMMAND_MAX_CHARS = 64;

/**
 * Fields phase 1 preserves and ignores (S-A2 table, S-A3). The order is the
 * order the note on a skill's card uses, so the sentence is deterministic.
 */
export const IGNORED_FIELDS = [
  'context',
  'agent',
  'model',
  'effort',
  'paths',
  'background',
  'shell',
  'tools',
] as const;

/** The frontmatter phase 1 reads. */
export interface SkillFrontmatter {
  name?: string;
  description?: string;
  whenToUse?: string;
  argumentHint?: string;
  /** The `arguments` list, whitespace-split or YAML list, in order (S-B8). */
  argumentsList: string[];
  /**
   * `allowed-tools` (or `allowedTools`), as written and trimmed: a space-,
   * comma- or YAML-list form. Raw Claude entries; unknown or unhonourable ones
   * are dropped at compile time (Box 2, 2026-12-03).
   */
  allowedTools: string[];
  /**
   * `disallowed-tools` (or `disallowedTools`), as written: a space- or
   * comma-separated string or a YAML list. Raw Claude names; unknown names are
   * ignored at mapping time (phase 2, D49gd).
   */
  disallowedTools: string[];
  /** `hooks`, as the frontmatter wrote them (Box 3, 2026-12-04). */
  hooks: RawHook[];
  disableModelInvocation: boolean;
  userInvocable: boolean;
  license?: string;
  compatibility?: string;
  /** Present but not interpreted (S-A7). */
  metadata?: unknown;
  /** Ignored fields that are present in this file, in IGNORED_FIELDS order. */
  ignored: string[];
  /** Every other top-level field, preserved and not interpreted (S-A4). */
  unknown: string[];
}

export interface ParsedSkill {
  frontmatter: SkillFrontmatter;
  /** The text after the closing delimiter, or the whole file (S-A6). */
  body: string;
  hasFrontmatter: boolean;
}

export type ParseResult =
  | { ok: true; skill: ParsedSkill }
  | { ok: false; reason: 'empty' | 'header' | 'name' };

/**
 * Claude's own frontmatter regex (S-A5), verified against 2.1.332: a BOM and
 * leading blank lines are tolerated before the opening `---`.
 */
const FRONTMATTER =
  /^(\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n)([\s\S]*?)(?=\r?\n---[ \t]*(?:\r?\n|$))/;
const CLOSING = /^\r?\n---[ \t]*(?:\r?\n|$)/;

/** A header we cannot read, with no guessing at a half-parsed one (S-A8). */
class HeaderError extends Error {}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

/** The first line that holds something other than whitespace (S-A10). */
export function firstNonEmptyLine(body: string): string {
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return '';
}

/** A single scalar from the YAML subset (S-A7). */
function scalar(raw: string): string {
  const text = raw.trim();
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) throw new HeaderError('unclosed quote');
    return text
      .slice(1, -1)
      .replace(/\\(["\\])/g, '$1')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t');
  }
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) throw new HeaderError('unclosed quote');
    return text.slice(1, -1).replace(/''/g, "'");
  }
  // A plain scalar's trailing ` #` begins a YAML comment.
  const comment = text.search(/[ \t]#/);
  return (comment < 0 ? text : text.slice(0, comment)).trim();
}

function leadingSpaces(line: string): number {
  let n = 0;
  while (n < line.length && (line[n] === ' ' || line[n] === '\t')) n++;
  return n;
}

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

/** A block scalar, `|` or `>`, with `-`, `+` or default chomping (S-A7). */
function blockScalar(
  lines: readonly string[],
  start: number,
  indicator: string,
): { value: string; next: number } {
  const literals: string[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      literals.push('');
      i++;
      continue;
    }
    if (leadingSpaces(line) === 0) break;
    literals.push(line);
    i++;
  }
  // YAML chomps trailing blank lines out of the content first, then the chomp
  // indicator decides how many come back.
  let end = literals.length;
  while (end > 0 && literals[end - 1] === '') end--;
  const kept = literals.slice(0, end);
  let indent = Number.POSITIVE_INFINITY;
  for (const line of kept) {
    if (line.length > 0) indent = Math.min(indent, leadingSpaces(line));
  }
  if (!Number.isFinite(indent)) indent = 0;
  const stripped = kept.map((line) => (line.length === 0 ? '' : line.slice(indent)));
  const trailing = literals.length - end;
  let value: string;
  if (indicator.startsWith('|')) {
    value = stripped.join('\n');
  } else {
    // Folded: a single newline becomes a space; a blank line becomes a newline.
    let out = '';
    let previousBlank = true;
    for (const line of stripped) {
      if (line.length === 0) {
        out += '\n';
        previousBlank = true;
      } else if (previousBlank) {
        out += line;
        previousBlank = false;
      } else {
        out += ` ${line}`;
      }
    }
    value = out;
  }
  if (indicator.endsWith('+')) {
    value += '\n'.repeat(trailing + 1);
  } else if (indicator.endsWith('-')) {
    // no trailing newline
  } else {
    value += '\n';
  }
  return { value, next: i };
}

/**
 * A top-level value. A nested map or list is kept as an opaque `nested` record:
 * phase 1 preserves it and never interprets it (S-A7), and the file's bytes are
 * copied unchanged (S-0.1), so validating its internal structure would only
 * invent refusals for valid YAML.
 */
type YamlValue = string | string[] | { nested: string };

interface ParsedLine {
  key: string;
  value: YamlValue;
}

/** Parse the YAML subset real skills use (S-A7). Throws HeaderError. */
function parseYaml(lines: readonly string[]): ParsedLine[] {
  const out: ParsedLine[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }
    if (/^[ \t]*#/.test(line)) {
      i++;
      continue;
    }
    if (leadingSpaces(line) > 0) throw new HeaderError('orphan indented line');
    const m = /^([A-Za-z0-9_][A-Za-z0-9_.-]*):(?:[ \t]+(.*))?$/.exec(line);
    if (m === null) throw new HeaderError('not a key');
    const key = m[1]!;
    const raw = (m[2] ?? '').trimEnd();
    i++;

    if (/^[|>][+-]?$/.test(raw)) {
      const block = blockScalar(lines, i, raw);
      out.push({ key, value: block.value });
      i = block.next;
      continue;
    }

    if (raw.length > 0) {
      let value = scalar(raw);
      // A plain scalar may continue on indented lines (folded with spaces).
      while (i < lines.length && !isBlank(lines[i]!) && leadingSpaces(lines[i]!) > 0) {
        const continuation = lines[i]!.trim();
        if (continuation.startsWith('- ') || /^[A-Za-z0-9_][A-Za-z0-9_.-]*:/.test(continuation)) {
          throw new HeaderError('mixed scalar and collection');
        }
        value += ` ${scalar(continuation)}`;
        i++;
      }
      out.push({ key, value });
      continue;
    }

    // An empty value starts a block list, a nested map, or is empty.
    const block: string[] = [];
    // `hooks` is a nested structure, so its block keeps the indentation that
    // says which list a line belongs to (Box 3).
    const rawBlock: string[] = [];
    while (i < lines.length) {
      const next = lines[i]!;
      if (isBlank(next)) {
        block.push('');
        rawBlock.push('');
        i++;
        continue;
      }
      if (leadingSpaces(next) === 0) break;
      block.push(next.trim());
      rawBlock.push(next);
      i++;
    }
    while (block.length > 0 && block[block.length - 1] === '') block.pop();
    if (block.length === 0) {
      out.push({ key, value: '' });
      continue;
    }
    // Comments inside a block are YAML structure, not values.
    const significant = block.filter((line) => line.length > 0 && !line.startsWith('#'));
    if (key === 'hooks') {
      // Box 3: kept as written (indentation included); `hooks.ts` reads it and
      // drops what it cannot honour, never the skill.
      out.push({ key, value: { nested: rawBlock.join('\n') } });
      continue;
    }
    if (key === 'arguments') {
      // The one nested value phase 1 interprets: a list of argument names.
      if (significant.length === 0) {
        out.push({ key, value: '' });
        continue;
      }
      if (!significant.every((line) => line === '-' || line.startsWith('- '))) {
        throw new HeaderError('arguments is not a list');
      }
      const items: string[] = [];
      for (const item of significant) items.push(scalar(item.slice(1)));
      out.push({ key, value: items });
      continue;
    }
    if (key === 'allowed-tools' || key === 'allowedTools') {
      // Box 2: a YAML list or an indented string. Tolerant on purpose, like
      // the subtraction field: a form we cannot read grants nothing rather
      // than refusing a valid skill.
      const items: string[] = [];
      if (significant.length === 0) {
        out.push({ key, value: '' });
        continue;
      }
      for (const line of significant) {
        if (line === '-') continue;
        if (line.startsWith('- ')) {
          const item = unquoteEntry(line.slice(1));
          if (item.length > 0) items.push(item);
        } else {
          items.push(...splitToolEntries(line));
        }
      }
      out.push({ key, value: items });
      continue;
    }
    if (key === 'disallowed-tools' || key === 'disallowedTools') {
      // Phase 2 (D49gd): a YAML list or an indented string. Tolerant on
      // purpose — a form we cannot read removes nothing rather than refusing a
      // valid skill, because the field can only take tools away.
      const items: string[] = [];
      if (significant.length === 0) {
        out.push({ key, value: '' });
        continue;
      }
      for (const line of significant) {
        if (line === '-') continue;
        if (line.startsWith('- ')) items.push(scalar(line.slice(1)));
        else items.push(...splitToolNames(scalar(line)));
      }
      out.push({ key, value: items });
      continue;
    }
    // Everything else is preserved and not interpreted (S-A7): nested maps, a
    // list of maps, deeper maps, and indented comments are all valid YAML and
    // all pass. Four real awesome-copilot skills need exactly this.
    out.push({ key, value: { nested: block.join('\n') } });
  }
  return out;
}

function stringOf(value: YamlValue, key: string): string {
  if (typeof value === 'string') return value;
  throw new HeaderError(`${key} is not a scalar`);
}

function boolOf(value: YamlValue, key: string): boolean {
  const text = stringOf(value, key).trim().toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(text)) return true;
  if (['false', 'no', 'off', '0'].includes(text)) return false;
  throw new HeaderError(`${key} is not a boolean`);
}

/** Split a tool-name string on spaces or commas, trimming (D49gd). */
function splitToolNames(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Split an `allowed-tools` string into entries. Separators are a comma or
 * whitespace OUTSIDE parentheses and quotes, so `Read Edit Bash(git status,
 * git log)` is three entries, not four (Box 2).
 */
function splitToolEntries(text: string): string[] {
  const out: string[] = [];
  let current = '';
  let depth = 0;
  let quote: '"' | "'" | null = null;
  const flush = (): void => {
    const entry = current.trim();
    if (entry.length > 0) out.push(entry);
    current = '';
  };
  for (const ch of text) {
    if (quote !== null) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') {
      depth++;
      current += ch;
      continue;
    }
    if (ch === ')') {
      if (depth > 0) depth--;
      current += ch;
      continue;
    }
    if (depth === 0 && (ch === ',' || /\s/.test(ch))) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return out;
}

/** Strip one wrapping quote pair from a YAML list item; never throws. */
function unquoteEntry(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0]!;
    if ((first === '"' || first === "'") && trimmed.endsWith(first)) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

/**
 * `allowed-tools`: a space/comma string, a flow list, or a YAML list (Box 2).
 * Entries are kept as written and trimmed; exact duplicates are removed and
 * order is kept.
 */
function allowedOf(value: YamlValue | undefined): string[] {
  if (value === undefined) return [];
  let items: string[];
  if (Array.isArray(value)) {
    items = value.map((s) => s.trim()).filter((s) => s.length > 0);
  } else {
    const text = stringOf(value, 'allowed-tools').trim();
    if (text.startsWith('[') && text.endsWith(']')) {
      items = splitToolEntries(text.slice(1, -1)).map(unquoteEntry);
    } else {
      items = splitToolEntries(text).map(unquoteEntry);
    }
  }
  return [...new Set(items.filter((s) => s.length > 0))];
}

/**
 * `disallowed-tools`: a space- or comma-separated string, a flow list, or a
 * YAML list (D49gd). Duplicates are dropped, order kept.
 */
function disallowedOf(value: YamlValue | undefined): string[] {
  if (value === undefined) return [];
  let items: string[];
  if (Array.isArray(value)) {
    items = value.map((s) => s.trim()).filter((s) => s.length > 0);
  } else {
    const text = stringOf(value, 'disallowed-tools').trim();
    if (text.startsWith('[') && text.endsWith(']')) {
      items = text
        .slice(1, -1)
        .split(',')
        .map((s) => scalar(s).trim())
        .filter((s) => s.length > 0);
    } else {
      items = splitToolNames(text);
    }
  }
  return [...new Set(items)];
}

/** `arguments` is a whitespace-separated string or a YAML list (S-B8). */
function argumentsOf(value: YamlValue): string[] {
  if (Array.isArray(value)) {
    return value.map((s) => s.trim()).filter((s) => s.length > 0);
  }
  const text = stringOf(value, 'arguments').trim();
  // A flow list reaches us as one scalar: `[issue, branch]`.
  if (text.startsWith('[') && text.endsWith(']')) {
    return text
      .slice(1, -1)
      .split(',')
      .map((s) => scalar(s))
      .filter((s) => s.length > 0);
  }
  return text.split(/\s+/).filter((s) => s.length > 0);
}

/**
 * Derive Plato's command name (S-A11), steps 2–5. The caller supplies the
 * `name` field when present, otherwise the folder name. An empty result is a
 * refusal (step 6), not a fallback.
 */
export function deriveCommandName(name: string): string {
  let out = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  out = out.replace(/^-+|-+$/g, '').replace(/-+/g, '-');
  if (out.length > COMMAND_MAX_CHARS) {
    out = out.slice(0, COMMAND_MAX_CHARS).replace(/-+$/g, '');
  }
  return out;
}

/**
 * Parse one SKILL.md (S-A5..S-A10). `folderName` is the skill folder's leaf
 * name, used for the fallback name and in refusal sentences.
 */
export function parseSkillFile(text: string, folderName: string): ParseResult {
  const clean = stripBom(text);
  if (clean.trim().length === 0) return { ok: false, reason: 'empty' };

  const match = FRONTMATTER.exec(clean);
  let frontmatter: SkillFrontmatter;
  let body = clean;

  if (match === null) {
    // S-A6: no frontmatter is not an error. The whole file is the body.
    frontmatter = {
      argumentsList: [],
      allowedTools: [],
      disallowedTools: [],
      hooks: [],
      disableModelInvocation: false,
      userInvocable: true,
      ignored: [],
      unknown: [],
    };
  } else {
    let parsed: ParsedLine[];
    try {
      parsed = parseYaml(match[2]!.split(/\r?\n/));
    } catch {
      return { ok: false, reason: 'header' };
    }
    const rest = clean.slice(match.index + match[0]!.length);
    const closing = CLOSING.exec(rest);
    body = closing === null ? '' : rest.slice(closing[0].length);

    const known = new Set([
      'name',
      'description',
      'when_to_use',
      'argument-hint',
      'arguments',
      'allowed-tools',
      'allowedTools',
      'disallowed-tools',
      'disallowedTools',
      'hooks',
      'disable-model-invocation',
      'user-invocable',
      'license',
      'compatibility',
      'metadata',
    ]);
    const ignoredPresent = new Set<string>();
    const unknown: string[] = [];
    const values = new Map<string, YamlValue>();
    for (const entry of parsed) {
      values.set(entry.key, entry.value);
      if ((IGNORED_FIELDS as readonly string[]).includes(entry.key)) {
        ignoredPresent.add(entry.key);
      } else if (!known.has(entry.key)) {
        unknown.push(entry.key);
      }
    }
    try {
      const optional = (key: string): string | undefined => {
        const value = values.get(key);
        return value === undefined ? undefined : stringOf(value, key);
      };
      const flag = (key: string, fallback: boolean): boolean => {
        const value = values.get(key);
        return value === undefined ? fallback : boolOf(value, key);
      };
      const argsValue = values.get('arguments');
      frontmatter = {
        ...(optional('name') === undefined ? {} : { name: optional('name')! }),
        ...(optional('description') === undefined
          ? {}
          : { description: optional('description')! }),
        ...(optional('when_to_use') === undefined ? {} : { whenToUse: optional('when_to_use')! }),
        ...(optional('argument-hint') === undefined
          ? {}
          : { argumentHint: optional('argument-hint')! }),
        argumentsList: argsValue === undefined ? [] : argumentsOf(argsValue),
        allowedTools: [
          ...new Set([
            ...allowedOf(values.get('allowed-tools')),
            ...allowedOf(values.get('allowedTools')),
          ]),
        ],
        disallowedTools: [
          ...new Set([
            ...disallowedOf(values.get('disallowed-tools')),
            ...disallowedOf(values.get('disallowedTools')),
          ]),
        ],
        hooks: parseHooksValue(values.get('hooks')),
        disableModelInvocation: flag('disable-model-invocation', false),
        userInvocable: flag('user-invocable', true),
        ...(optional('license') === undefined ? {} : { license: optional('license')! }),
        ...(optional('compatibility') === undefined
          ? {}
          : { compatibility: optional('compatibility')! }),
        ...(values.has('metadata') ? { metadata: values.get('metadata') } : {}),
        ignored: IGNORED_FIELDS.filter((f) => ignoredPresent.has(f)),
        unknown,
      };
    } catch {
      return { ok: false, reason: 'header' };
    }
  }

  // S-A9: a command name and at least one of description or body text.
  const commandSource = frontmatter.name ?? folderName;
  if (deriveCommandName(commandSource).length === 0) return { ok: false, reason: 'name' };
  const description = (frontmatter.description ?? firstNonEmptyLine(body)).trim();
  if (description.length === 0 && body.trim().length === 0) return { ok: false, reason: 'empty' };

  return { ok: true, skill: { frontmatter, body, hasFrontmatter: match !== null } };
}

/**
 * The one-line note a skill's card carries (S-G5): the ignored fields that are
 * actually present, joined with commas and a final "or".
 */
export function ignoredFieldsNote(ignored: readonly string[]): string | null {
  if (ignored.length === 0) return null;
  const ordered = IGNORED_FIELDS.filter((f) => ignored.includes(f));
  let list: string;
  if (ordered.length === 1) {
    list = ordered[0]!;
  } else {
    list = `${ordered.slice(0, -1).join(', ')} or ${ordered[ordered.length - 1]!}`;
  }
  return `Plato does not use ${list} in this skill yet.`;
}

/** Blank ordinary Markdown code spans, keeping offsets (S-G4). */
function blankCodeSpans(text: string): string {
  const chars = text.split('');
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      i++;
      continue;
    }
    let openRun = 0;
    while (text[i + openRun] === '`') openRun++;
    // S-G4 says CODE SPANS, which in Markdown is the single-backtick form. A
    // triple-backtick fence is a code BLOCK, and Claude's scanner finds
    // `!`cmd`` inside those (the command-development skill is one), so a fence
    // must not be blanked. The 8 innocent awesome-copilot files are spans.
    if (openRun !== 1) {
      i += openRun;
      continue;
    }
    let j = i + openRun;
    let close = -1;
    while (j < text.length) {
      // A span is matched within one line. A backtick in PowerShell (`` `n ``)
      // or an unmatched tick in prose would otherwise open a "span" that
      // swallows a real command many lines later; the corpus has exactly that
      // in image-manipulation-image-magick.
      if (text[j] === '\n') break;
      if (text[j] === '`') {
        let run = 0;
        while (text[j + run] === '`') run++;
        if (run === openRun) {
          close = j;
          break;
        }
        j += run;
      } else {
        j++;
      }
    }
    if (close < 0) {
      i += openRun;
      continue;
    }
    const before = i > 0 ? text[i - 1]! : '';
    if (before === '!' || before === '`') {
      // Not an ordinary code span: leave it for the inline search to see.
      i = close + openRun;
      continue;
    }
    for (let k = i; k < close + openRun; k++) chars[k] = ' ';
    i = close + openRun;
  }
  return chars.join('');
}

/**
 * Claude's shell-block definition (S-G4), copied from 2.1.332. A plain search
 * flags eight innocent awesome-copilot files; this flags none of them.
 */
export function shellBlocks(body: string): { inline: string[]; fenced: string[] } {
  const fenced: string[] = [];
  const fenceRe = /```!\s*\n?([\s\S]*?)\n?```/g;
  for (const m of body.matchAll(fenceRe)) {
    const command = (m[1] ?? '').trim();
    if (command.length > 0) fenced.push(command);
  }
  const inline: string[] = [];
  const inlineRe = /(?<=^|\s)!`([^`]+)`/gm;
  for (const m of blankCodeSpans(body).matchAll(inlineRe)) {
    const command = (m[1] ?? '').trim();
    if (command.length > 0) inline.push(command);
  }
  return { inline, fenced };
}

/** True when the body holds any shell block (S-G3). */
export function hasShellBlock(body: string): boolean {
  const blocks = shellBlocks(body);
  return blocks.inline.length > 0 || blocks.fenced.length > 0;
}

/** One shell block, with the span its output replaces (phase 2, D49gd). */
export interface ShellCommand {
  /** The command text, trimmed; empty blocks are omitted. */
  command: string;
  /** Start offset of the whole block in the body. */
  start: number;
  /** Offset just past the block. */
  end: number;
  form: 'inline' | 'fenced';
}

/**
 * Every shell block in TEXTUAL order (D49gd): the scan runs on the ORIGINAL
 * body, so an argument substituted later cannot create a command. A block nested
 * inside a fenced shell block is part of that command, not a second one.
 */
export function collectShellCommands(body: string): ShellCommand[] {
  const fenced: ShellCommand[] = [];
  const fenceRe = /```!\s*\n?([\s\S]*?)\n?```/g;
  for (const m of body.matchAll(fenceRe)) {
    const command = (m[1] ?? '').trim();
    if (command.length === 0) continue;
    const start = m.index ?? 0;
    fenced.push({ command, start, end: start + m[0].length, form: 'fenced' });
  }
  const inline: ShellCommand[] = [];
  const inlineRe = /(?<=^|\s)!`([^`]+)`/gm;
  for (const m of blankCodeSpans(body).matchAll(inlineRe)) {
    const command = (m[1] ?? '').trim();
    if (command.length === 0) continue;
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (fenced.some((f) => start >= f.start && end <= f.end)) continue;
    inline.push({ command, start, end, form: 'inline' });
  }
  return [...fenced, ...inline].sort((a, b) => a.start - b.start);
}

/**
 * The one line an import card carries for a skill with shell blocks (phase 2,
 * corrected copy): true in every mode, unlike "Plato asks before it runs each
 * one" — auto runs without a card. Null when there are no commands.
 */
export function shellCountLine(count: number): string | null {
  if (count <= 0) return null;
  return `This skill runs ${count} shell command${count === 1 ? '' : 's'}; each one follows the current mode and its approval card.`;
}

/**
 * The one line a skill's card carries for an `allowed-tools` grant (Box 2),
 * beside `shellCountLine`. Informational only: it is NOT the consent line. The
 * caller passes the count of honoured entries for the current platform; null
 * when none is honoured.
 */
export function allowedCountLine(count: number): string | null {
  if (count <= 0) return null;
  return `This skill wants to use ${count} tool${count === 1 ? '' : 's'} without asking.`;
}
