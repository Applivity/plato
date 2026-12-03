/**
 * `disallowed-tools` (phase 2, D49gd): subtraction only, never a grant.
 *
 * The field names Claude's tools; Plato maps the names it knows and ignores the
 * rest silently, as it does with every foreign field. The union of every skill
 * loaded in a run applies until the run ends, and no list may remove every tool
 * the run was offered.
 */

/**
 * Claude's tool name (lower-cased) → Plato's tool names.
 *
 * ONE-TO-MANY on purpose (D49gd review): `write` also names `apply_patch` and
 * `edit` also names `apply_patch`, so a skill that removed Write and Edit cannot
 * write through the multi-file tool; `read` also names `read_image`, so it
 * cannot look at an image instead.
 */
const CLAUDE_TO_PLATO: Readonly<Record<string, readonly string[]>> = {
  read: ['read_file', 'read_image'],
  write: ['write_file', 'apply_patch'],
  edit: ['apply_diff', 'apply_patch'],
  bash: ['shell'],
  glob: ['glob'],
  grep: ['grep'],
  ls: ['list_dir'],
  webfetch: ['web_fetch'],
  todowrite: ['todo_write'],
  askuserquestion: ['ask_user'],
  skill: ['skill'],
  killshell: ['kill_shell'],
  bashoutput: ['bash_output'],
  request_mode: ['request_mode'],
  list_sessions: ['list_sessions'],
  send_to_session: ['send_to_session'],
};

/**
 * Names are matched with case and separators ignored, so BOTH spellings a
 * person may write work: Claude's `WebFetch` and Plato's `web_fetch` are the
 * same tool, and the field addendum itself names `disallowed-tools: web_fetch`.
 * Without this, the documented spelling removed nothing (found by field case
 * 55).
 */
function toolKey(name: string): string {
  return name.trim().toLowerCase().replace(/[_-]/g, '');
}

const BY_KEY: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(CLAUDE_TO_PLATO).map(([key, value]) => [toolKey(key), value]),
);

/**
 * One source for both fields: the tools a Claude entry names, or undefined
 * when this build does not know the name. `allowed.ts` shares this map rather
 * than keeping a second copy (Box 2).
 */
export function platoToolsFor(name: string): readonly string[] | undefined {
  return BY_KEY.get(toolKey(name));
}

/** Map the names this build knows; drop the rest. Order and dedup preserved. */
export function mappedDisallowedTools(raw: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of raw) {
    const mapped = BY_KEY.get(toolKey(name));
    if (mapped === undefined) continue;
    for (const tool of mapped) {
      if (seen.has(tool)) continue;
      seen.add(tool);
      out.push(tool);
    }
  }
  return out;
}

/** The sentence a model sees when it calls a tool the active skill removed. */
export function disallowedToolSentence(skill: string, tool: string): string {
  return `The skill ${skill} does not allow the ${tool} tool. Continue without it.`;
}

/** The note a skill's card carries when its list would remove every tool. */
export const DISALLOWED_LIST_IGNORED =
  "This skill's disallowed-tools list was ignored because it would remove every tool.";
