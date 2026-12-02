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
 * Apply the S-B10 algorithm. The function is pure: the same input always gives
 * the same bytes, which is what lets a test pin the append exactly.
 */
export function expandSkillBody(input: ExpandInput): ExpandResult {
  const args = input.args ?? '';

  // S-B4.3: with no arguments at all, the body is unchanged and no
  // `ARGUMENTS:` line is appended. The path variables still apply (S-B7).
  if (args.length === 0) {
    const plain = protectEscapes(input.body).split(PROTECTED).join('$');
    return { text: applyVariables(input, plain), substituted: false };
  }

  const tokens = splitArguments(args);
  let text = protectEscapes(input.body);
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
    text = text.replace(re, () => {
      if (value !== undefined) substituted = true;
      return literal(value ?? '');
    });
  }

  // 3. $ARGUMENTS[N]. An index that received no token stays in the text.
  text = text.replace(/\$ARGUMENTS\[(\d+)\]/g, (whole, digits: string) => {
    const value = tokens[Number(digits)];
    if (value === undefined) return whole;
    substituted = true;
    return literal(value);
  });

  // 4. $N, the same index (0 is the first argument).
  text = text.replace(/\$(\d+)(?!\d)/g, (whole, digits: string) => {
    const value = tokens[Number(digits)];
    if (value === undefined) return whole;
    substituted = true;
    return literal(value);
  });

  // 5. $ARGUMENTS, the full string as typed, including quotes (S-B3).
  text = text.replace(/\$ARGUMENTS(?!\[)/g, () => {
    substituted = true;
    return literal(args);
  });

  // 6. No placeholder received a value: the exact append is a newline, a
  //    newline, then `ARGUMENTS:` at column 0 (S-B4.4).
  if (!substituted) {
    text = text + `\n\nARGUMENTS: ${args}`;
  }

  // 7. Restore the protected $ characters.
  text = text.split(PROTECTED).join('$');

  // 8. ${CLAUDE_*}; the two with no Plato equivalent stay literal.
  return { text: applyVariables(input, text), substituted };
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
