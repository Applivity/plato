/**
 * Argument substitution (S-B), 2026-12-02.
 *
 * The order is Claude's (S-B10, verified at offset 317,060,373 of the 2.1.332
 * bundle):
 *
 *   1 protect `\$`
 *   2 named `$name`, longest first
 *   3 `$ARGUMENTS[N]`, out of range unchanged
 *   4 `$N`, out of range unchanged
 *   5 `$ARGUMENTS`
 *   6 no placeholder received a value and arguments are non-empty:
 *     append a blank line, then `ARGUMENTS: <the string as typed>`
 *   7 restore the protected `$`
 *   8 `${CLAUDE_*}`
 *
 * `$0` is the FIRST argument; `$1` is the second (S-B1). The append is exactly
 * `\n\nARGUMENTS: <value>` with no leading spaces (S-B4.4) — a test pins the
 * bytes.
 */

import { randomUUID } from 'node:crypto';
import { collectShellCommands } from './format.js';

/** The word characters a `$name` placeholder and a named argument use. */
const NAME = /^[A-Za-z0-9_]+$/;

/** Claude's own limits on the named list (S-B8). */
export const MAX_NAMED_ARGUMENTS = 64;
export const MAX_NAMED_ARGUMENT_LENGTH = 64;

/** The protected `$` sentinel. Not a character a skill body carries. */
const PROTECTED = '\u0000';

/**
 * Split an argument string into tokens with shell-style quotes (S-B2).
 *
 * Single quotes are literal; double quotes allow `\"`, `\\`, `\n` and `\t`;
 * outside quotes a backslash escapes the next character. An unbalanced quote
 * falls back to a whitespace split, which is what Claude does when its shell
 * parser fails.
 */
export function splitArguments(args: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let started = false;

  for (let i = 0; i < args.length; i++) {
    const ch = args[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      started = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < args.length) {
        const next = args[i + 1]!;
        if (next === '"' || next === '\\') {
          current += next;
          i++;
        } else if (next === 'n') {
          current += '\n';
          i++;
        } else if (next === 't') {
          current += '\t';
          i++;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      started = true;
      continue;
    }
    if (ch === '\\' && i + 1 < args.length) {
      current += args[i + 1]!;
      i++;
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      if (started) {
        tokens.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (quote !== null) {
    // The shell parse failed; Claude falls back to a whitespace split.
    return args.split(/\s+/).filter((t) => t.length > 0);
  }
  if (started) tokens.push(current);
  return tokens;
}

export interface ExpandInput {
  /** The skill body, after frontmatter. */
  body: string;
  /** The argument string exactly as the person typed it (S-B3). */
  args?: string;
  /** The `arguments` frontmatter list, already limited (S-B8). */
  names?: readonly string[];
  /** `${CLAUDE_SKILL_DIR}` — the imported copy's folder (S-B7). */
  skillDir?: string;
  /** `${CLAUDE_PROJECT_DIR}` — the workspace root. */
  projectDir?: string;
  /** `${CLAUDE_SESSION_ID}` — the conversation's id. */
  sessionId?: string;
}

export interface ExpandResult {
  text: string;
  /** True when any placeholder received a value. */
  substituted: boolean;
}

/** Limit the named list the way Claude does (S-B8). */
export function namedArguments(names: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const name of names ?? []) {
    if (out.length >= MAX_NAMED_ARGUMENTS) break;
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_NAMED_ARGUMENT_LENGTH) continue;
    if (!NAME.test(trimmed)) continue;
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Protect a `$` preceded by an ODD number of backslashes (S-B5): `\$1` becomes
 * `$1`, `\\$1` keeps both backslashes and let `$1` expand.
 */
function protectEscapes(body: string): string {
  let out = '';
  let backslashes = 0;
  for (const ch of body) {
    if (ch === '\\') {
      out += ch;
      backslashes++;
      continue;
    }
    if (ch === '$' && backslashes % 2 === 1) {
      out = out.slice(0, -1); // drop the escaping backslash
      out += PROTECTED;
      backslashes = 0;
      continue;
    }
    out += ch;
    backslashes = 0;
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Apply the S-B10 argument steps to one text. Pure; no `ARGUMENTS:` append and
 * no `${CLAUDE_*}` pass — the callers decide those, because the shell expansion
 * must append once to the body and never to a command (phase 2).
 */
export function substituteArguments(
  text: string,
  input: ExpandInput,
): { text: string; substituted: boolean } {
  const args = input.args ?? '';

  // S-B4.3: with no arguments at all, the text is unchanged.
  if (args.length === 0) return { text, substituted: false };

  const tokens = splitArguments(args);
  let out = protectEscapes(text);
  let substituted = false;

  // An inserted value is LITERAL (S-B6): its `$` cannot start a placeholder in
  // a later step. The final restore puts the `$` back before ${CLAUDE_*} runs,
  // which is re-applied after insertion (S-B7).
  const literal = (value: string): string => value.split('$').join(PROTECTED);

  // 2. Named placeholders, longest first so `$issue` wins over `$i`.
  const names = namedArguments(input.names);
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`\\$${escapeRegExp(name)}(?![A-Za-z0-9_])`, 'g');
    const index = names.indexOf(name);
    const value = tokens[index];
    out = out.replace(re, () => {
      if (value !== undefined) substituted = true;
      return literal(value ?? '');
    });
  }

  // 3. $ARGUMENTS[N]. An index that received no token stays in the text.
  out = out.replace(/\$ARGUMENTS\[(\d+)\]/g, (whole, digits: string) => {
    const value = tokens[Number(digits)];
    if (value === undefined) return whole;
    substituted = true;
    return literal(value);
  });

  // 4. $N, the same index (0 is the first argument).
  out = out.replace(/\$(\d+)(?!\d)/g, (whole, digits: string) => {
    const value = tokens[Number(digits)];
    if (value === undefined) return whole;
    substituted = true;
    return literal(value);
  });

  // 5. $ARGUMENTS, the full string as typed, including quotes (S-B3).
  out = out.replace(/\$ARGUMENTS(?!\[)/g, () => {
    substituted = true;
    return literal(args);
  });

  // Restore the protected $ characters.
  return { text: out.split(PROTECTED).join('$'), substituted };
}

/**
 * Apply the S-B10 algorithm. The function is pure: the same input always gives
 * the same bytes, which is what lets a test pin the append exactly.
 */
export function expandSkillBody(input: ExpandInput): ExpandResult {
  const args = input.args ?? '';
  const pass = substituteArguments(input.body, input);
  let text = pass.text;

  // S-B4.4: with no placeholder substituted and arguments non-empty, append a
  // blank line and `ARGUMENTS:` at column 0.
  if (!pass.substituted && args.length > 0) {
    text = text + `\n\nARGUMENTS: ${args}`;
  }

  // ${CLAUDE_*}; the two with no Plato equivalent stay literal.
  return { text: applyVariables(input, text), substituted: pass.substituted };
}

function applyVariables(input: ExpandInput, text: string): string {
  const variables: Array<[string, string | undefined]> = [
    ['${CLAUDE_SKILL_DIR}', input.skillDir],
    ['${CLAUDE_PROJECT_DIR}', input.projectDir],
    ['${CLAUDE_SESSION_ID}', input.sessionId],
  ];
  let out = text;
  for (const [token, value] of variables) {
    if (value !== undefined) out = out.split(token).join(value);
  }
  return out;
}

/** A skill body over this many characters is refused (S-C6.4; phase 2 final check). */
export const SKILL_BODY_MAX_CHARS = 128_000;

/** What the host's shell runner reports for one command (phase 2, D49gd). */
export type ShellCommandOutcome =
  | { kind: 'ok'; output: string }
  | { kind: 'declined' }
  | { kind: 'failed' }
  | { kind: 'timeout' };

/**
 * Run one already-substituted command exactly as the shell tool would run it,
 * including its approval card. Core never spawns; the host supplies this.
 */
export type RunCommand = (command: string, index: number) => Promise<ShellCommandOutcome>;

/** The pinned sentences for a stopped skill (phase 2, corrected copy). */
export const SKILL_SHELL_DECLINED =
  'Plato did not run this skill: the command was not approved.';
export const SKILL_SHELL_FAILED =
  'Plato stopped this skill: the command failed. The skill text was not sent.';
export const SKILL_SHELL_TIMEOUT =
  'Plato stopped this skill: the command took too long and was stopped. The skill text was not sent.';

/** `Skill "<name>" is too long to load (<n> characters).` */
export function tooLongSentence(name: string, length: number): string {
  return `Skill "${name}" is too long to load (${length} characters).`;
}

/** A command stopped the skill, or the final text was over the cap. */
export class SkillShellError extends Error {
  constructor(
    readonly kind: 'declined' | 'failed' | 'timeout' | 'tooLong',
    readonly sentence: string,
  ) {
    super(sentence);
    this.name = 'SkillShellError';
  }
}

/** Plan mode blocked a command before anything ran (the model calls request_mode). */
export class SkillShellBlockedError extends Error {
  constructor(readonly command: string) {
    super(`plan mode blocks the command: ${command}`);
    this.name = 'SkillShellBlockedError';
  }
}

export interface ShellExpandInput extends ExpandInput {
  /** The skill's typed name, for the too-long sentence. */
  name: string;
  /** The host's shell runner (core never spawns). */
  runCommand: RunCommand;
  /** Final-text cap; defaults to SKILL_BODY_MAX_CHARS. */
  maxChars?: number;
  /**
   * Called once with every substituted command, after substitution and before
   * anything runs. A throw here (the runtime's plan-mode gate) stops the skill
   * with no command executed.
   */
  beforeRun?: (commands: readonly string[]) => void;
}

/**
 * A marker no expander step touches, and no argument can forge: the nonce is
 * generated per expansion and is not in the text an argument could know. A
 * fixed marker was reproducibly forgeable by an argument value (D49gd review).
 */
function shellMarker(nonce: string, index: number): string {
  return `\u0001plato-shell-${nonce}-${index}\u0002`;
}

/**
 * Expand a body that holds shell blocks (phase 2, D49gd).
 *
 * Scan first, then substitute: the blocks come from the ORIGINAL body, so an
 * argument value holding `!`cmd`` cannot become a command. Arguments and
 * `${CLAUDE_*}` are applied to the body and to each command. The commands run
 * SEQUENTIALLY through the host's runner and each output replaces its block.
 * The `ARGUMENTS:` line is appended once at the end of the body, never inside a
 * command. The final text is checked against the cap after the outputs land.
 *
 * A decline, a failure, a timeout, a blocked command, or an over-cap final text
 * throws a typed error; the caller sends no body.
 */
export async function expandSkillBodyWithShell(
  input: ShellExpandInput,
): Promise<ExpandResult> {
  const blocks = collectShellCommands(input.body);
  if (blocks.length === 0) return expandSkillBody(input);

  // Mask each block before the body pass. The markers survive the escape and
  // variable passes, so the body's own substitutions cannot touch a command or
  // move a block boundary. The nonce makes a marker an argument cannot forge.
  const nonce = randomUUID();
  let masked = '';
  let cursor = 0;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    masked += input.body.slice(cursor, block.start) + shellMarker(nonce, i);
    cursor = block.end;
  }
  masked += input.body.slice(cursor);

  const bodyPass = substituteArguments(masked, input);
  let substituted = bodyPass.substituted;

  const commands: string[] = [];
  for (const block of blocks) {
    const pass = substituteArguments(block.command, input);
    substituted = substituted || pass.substituted;
    commands.push(applyVariables(input, pass.text));
  }

  input.beforeRun?.(commands);

  const outputs: string[] = [];
  for (let i = 0; i < commands.length; i++) {
    let outcome: ShellCommandOutcome;
    try {
      outcome = await input.runCommand(commands[i]!, i);
    } catch {
      // A runner that throws is a failure, not a different kind of outcome.
      outcome = { kind: 'failed' };
    }
    if (outcome.kind === 'declined') {
      throw new SkillShellError('declined', SKILL_SHELL_DECLINED);
    }
    if (outcome.kind === 'failed') {
      throw new SkillShellError('failed', SKILL_SHELL_FAILED);
    }
    if (outcome.kind === 'timeout') {
      throw new SkillShellError('timeout', SKILL_SHELL_TIMEOUT);
    }
    outputs.push(outcome.output);
  }

  let text = bodyPass.text;
  const args = input.args ?? '';
  if (!substituted && args.length > 0) text += `\n\nARGUMENTS: ${args}`;
  text = applyVariables(input, text);
  for (let i = 0; i < outputs.length; i++) {
    text = text.split(shellMarker(nonce, i)).join(outputs[i]!);
  }

  const max = input.maxChars ?? SKILL_BODY_MAX_CHARS;
  if (text.length > max) {
    throw new SkillShellError('tooLong', tooLongSentence(input.name, text.length));
  }
  return { text, substituted };
}
