/**
 * The registry, menu and model listing (S-C8..S-C10, S-F), 2026-12-02.
 *
 * The copy is what runs (S-G6), so everything here reads imported copies, not
 * the foreign source folders. The bare name goes to the first source in S-D3
 * order; a built-in command always wins it (S-D4). Every other skill keeps a
 * deterministic `<scope>-<source>:<command>` name, which is unique by
 * construction (S-F2).
 */
import type { SkillScope, SkillSourceId } from './discover.js';
import { sourceRank } from './discover.js';
import type { CompiledHook } from './hooks.js';

/** A skill, as it sits in Plato's store. */
export interface SkillRecord {
  /** Derived command name (S-A11). */
  command: string;
  /** The source's own name field or its folder (S-A13). */
  sourceName: string;
  source: SkillSourceId;
  scope: SkillScope;
  /** The copy's folder under the skills root. */
  folder: string;
  /** Absolute path of the imported copy. */
  dir: string;
  /** Provenance from `origin.json` (S-I3). */
  sourcePath: string;
  sourceRelative: string;
  description: string;
  whenToUse?: string;
  argumentHint?: string;
  argumentsList: string[];
  disableModelInvocation: boolean;
  userInvocable: boolean;
  /** The body after frontmatter (S-A1). */
  body: string;
  /** Shell blocks in the body (phase 2, D49gd); 0 means none. */
  shellCount: number;
  /** `allowed-tools`, as written (Box 2, 2026-12-03). */
  allowedTools: string[];
  /** `disallowed-tools`, mapped to Plato's names (phase 2, D49gd). */
  disallowedTools: string[];
  /** `hooks`, compiled for this platform (Box 3, 2026-12-04). */
  hooks: CompiledHook[];
  /** Compile-time lines: entries (or the whole set) not offered. */
  hookNotes: string[];
  ignored: string[];
  /** False when the person disabled it (S-E11). */
  enabled: boolean;
}

export interface NamedSkill extends SkillRecord {
  /** True when this skill owns the bare `/name` (S-F1). */
  ownsBare: boolean;
  /** The token a person types and the model passes: bare, or qualified. */
  typed: string;
}

/** The per-skill cut in the model listing (S-F5). */
export const LISTING_PER_SKILL_MAX = 1_536;
/** The whole-listing cut in characters (S-F5). */
export const LISTING_MAX_CHARS = 12_000;

/**
 * Give every skill its display name. `builtins` are the host's own command
 * names; a built-in always wins the bare name (S-D4). Among skills, the first
 * in S-D3 order wins (S-F2).
 */
export function assignNames(
  skills: readonly SkillRecord[],
  builtins: readonly string[] = [],
): NamedSkill[] {
  const builtin = new Set(builtins);
  const owner = new Map<string, number>();
  const order = [...skills].sort((a, b) => {
    const rank = sourceRank(a.scope, a.source) - sourceRank(b.scope, b.source);
    if (rank !== 0) return rank;
    return a.command < b.command ? -1 : a.command > b.command ? 1 : 0;
  });
  for (const skill of order) {
    if (builtin.has(skill.command)) continue;
    if (!owner.has(skill.command)) owner.set(skill.command, sourceRank(skill.scope, skill.source));
  }
  return skills.map((skill) => {
    const ownsBare = !builtin.has(skill.command) && owner.get(skill.command) === sourceRank(skill.scope, skill.source);
    return {
      ...skill,
      ownsBare,
      typed: ownsBare ? skill.command : `${skill.scope}-${skill.source}:${skill.command}`,
    };
  });
}

/** The source tag a row shows (S-F4). */
export function sourceTag(skill: Pick<SkillRecord, 'scope' | 'source'>): string {
  return `${skill.source} · ${skill.scope === 'home' ? 'home' : 'this project'}`;
}

export interface SkillMenuRow {
  /** The typed token, without its leading slash. */
  name: string;
  /** The bare command, for lookup inside the source. */
  command: string;
  tag: string;
  /** The one-line description (uncut; the menu is not the model's listing). */
  summary: string;
  scope: SkillScope;
  source: SkillSourceId;
  argumentHint?: string;
}

/**
 * The skill rows for the menu (S-F3/S-F4): bare owners alphabetically, then
 * qualified names alphabetically. The host puts its built-ins above them.
 * `user-invocable: false` is hidden from the menu (S-C5).
 */
export function menuRows(named: readonly NamedSkill[]): SkillMenuRow[] {
  // S-E11: a disabled skill is absent from the menu and the listing. S-C5:
  // `user-invocable: false` is hidden from the menu but remains loadable.
  const visible = named.filter((s) => s.enabled && s.userInvocable);
  const bare = visible.filter((s) => s.ownsBare).sort((a, b) => (a.typed < b.typed ? -1 : a.typed > b.typed ? 1 : 0));
  const qualified = visible.filter((s) => !s.ownsBare).sort((a, b) => (a.typed < b.typed ? -1 : a.typed > b.typed ? 1 : 0));
  return [...bare, ...qualified].map((s) => ({
    name: s.typed,
    command: s.command,
    tag: sourceTag(s),
    summary: s.description,
    scope: s.scope,
    source: s.source,
    ...(s.argumentHint === undefined ? {} : { argumentHint: s.argumentHint }),
  }));
}

/** Enabled AND model-invocable — what the tool may load and the listing may show. */
export function modelInvocable(named: readonly NamedSkill[]): NamedSkill[] {
  return named.filter((s) => s.enabled && !s.disableModelInvocation);
}

/** True when at least one enabled skill may be loaded by the model (S-C2). */
export function hasModelInvocable(named: readonly NamedSkill[]): boolean {
  return modelInvocable(named).length > 0;
}

/** The description plus `when_to_use`, cut at the per-skill cap (S-F5). */
export function listingDescription(skill: Pick<SkillRecord, 'description' | 'whenToUse'>): string {
  const parts = [skill.description.trim()];
  if (skill.whenToUse !== undefined && skill.whenToUse.trim().length > 0) {
    parts.push(skill.whenToUse.trim());
  }
  return parts.filter((p) => p.length > 0).join(' ').slice(0, LISTING_PER_SKILL_MAX);
}

export interface SkillListing {
  /** The prompt section, or '' when no skill may be listed. */
  section: string;
  /** Skills that did not fit the whole-listing cap (S-F5). */
  overflow: number;
}

const LISTING_HEADER = '## Skills\n\nCall the skill tool with the name to load a skill.';

/**
 * Build the prompt section (S-C8..S-C10). Project scope first, then home,
 * each alphabetical by command; skills beyond the whole cap are counted, not
 * listed. The cap counts the section itself, so a row is never half-written.
 */
export function buildListing(named: readonly NamedSkill[]): SkillListing {
  const rows = modelInvocable(named).sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === 'project' ? -1 : 1;
    if (a.command !== b.command) return a.command < b.command ? -1 : 1;
    return a.typed < b.typed ? -1 : a.typed > b.typed ? 1 : 0;
  });
  if (rows.length === 0) return { section: '', overflow: 0 };

  let section = LISTING_HEADER;
  let listed = 0;
  for (const skill of rows) {
    const row = `\n- ${skill.typed} — ${listingDescription(skill)} (${skill.source}, ${skill.scope})`;
    if (section.length + row.length > LISTING_MAX_CHARS) break;
    section += row;
    listed++;
  }
  return { section, overflow: rows.length - listed };
}

/** The sentence the Skills page shows when the listing cap cuts skills (S-F5). */
export function listingOverflowSentence(count: number): string {
  return `${count} skills are not offered to the model because the list is full.`;
}

/** The one line above the Skills page list (S-G5). */
export const SKILLS_PAGE_NOTICE =
  "A skill's text is instructions to the model. Its changes and commands follow your mode and approvals.";

/**
 * What a person is told when they type the name of a `user-invocable: false`
 * skill (S-C5). It names the product, not the mechanism: the skill is for the
 * model, and the way to get it is to ask in the message.
 */
export function userInvocableMessage(name: string): string {
  return `"${name}" is for the model to use, not a command you can type. Ask for it in your message.`;
}

/** Levenshtein distance, capped at `max` for a cheap "within 2" test. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0]!;
    previous[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      previous[j] = Math.min(previous[j]! + 1, previous[j - 1]! + 1, diagonal + cost);
      diagonal = above;
      rowMin = Math.min(rowMin, previous[j]!);
    }
    if (rowMin > max) return max + 1;
  }
  return previous[b.length]!;
}
