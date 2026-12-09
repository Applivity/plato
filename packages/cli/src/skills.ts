/**
 * The terminal host for skills (S-C, S-E, S-F, S-H.3, S-H.4), 2026-12-02.
 *
 * Core owns the format, the scan, the copy store, the ledger, the argument
 * expansion, the registry, the listing and the `skill` tool. This file holds
 * only what the terminal adds:
 *
 *   - the loader input, with `cli` and the real package version, so a version
 *     re-offer compares against the string this build actually is (S-E3b);
 *   - the consent copy for the notice above the composer (S-H.3);
 *   - the summary sentences after an answer (S-H.4);
 *   - the `/skills` page model: source and skill lines, and the actions the
 *     person can take (S-E8, S-E10, S-E11).
 */
import {
  GRANT_CONVERSATION_HEADING,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
  HOOK_STOP_ACTION,
  allowedCountLine,
  editDistance,
  grantAskAgainAction,
  grantCardDisplays,
  grantStoreRow,
  projectState,
  shellCountLine,
  type ImportSummary,
  type SkillChange,
  type SkillCatalog,
  type SkillLoaderInput,
  type SkillScope,
  type SkillSourceId,
  type SourceView,
} from '@applivity/plato-core';
import { COMMANDS } from './completion.js';
import { platoHome, type Env } from './paths.js';
import { VERSION } from './version.js';

/** The ledger keeps one entry per host id; the terminal is `cli` (S-E3b). */
export const SKILL_HOST_ID = 'cli' as const;

/** The host's own command names; a built-in wins the bare name (S-F2). */
export function builtinCommandNames(): string[] {
  return COMMANDS.map((command) => command.name);
}

/** Everything core needs to load, import and answer for this workspace. */
export function skillLoaderInput(
  root: string,
  env: Env,
  skillsHomeDir?: string,
): SkillLoaderInput {
  return {
    root,
    hostId: SKILL_HOST_ID,
    hostVersion: VERSION,
    platoHome: platoHome(env),
    builtins: builtinCommandNames(),
    ...(skillsHomeDir === undefined ? {} : { homeDir: skillsHomeDir }),
  };
}

/** Where copies land, as the notice names it (S-H.3). */
export function skillsDestDisplay(scope: SkillScope): string {
  return scope === 'home' ? '~/.plato/skills' : '.plato/skills';
}

/** The heading for a source, from the H.2 table. */
export function offerHeading(scope: SkillScope, source: SkillSourceId): string {
  if (scope === 'home') {
    return source === 'claude' ? 'Claude Code skills found' : 'Agent skills found';
  }
  switch (source) {
    case 'claude':
      return 'Project skills found';
    case 'agents':
      return 'Agent skills found';
    case 'github':
      return 'GitHub Copilot skills found';
    case 'gemini':
      return 'Gemini CLI skills found';
  }
}

function skillsWord(count: number): string {
  return count === 1 ? 'skill' : 'skills';
}

/** The third line of every terminal notice (S-H.3, S-H.5). */
const NOTICE_KEYS = 'i import · n not now · /skills for all folders';

export interface SkillsOffer {
  lines: string[];
  scope: SkillScope;
  source: SkillSourceId;
  /** The source folder, so the decline sentence can name it. */
  display: string;
}

/**
 * The notice's three lines (S-H.3), plus the fourth line the version re-offer
 * adds (S-H.5). A set change says what changed; a first offer says how many.
 */
export function offerLines(catalog: SkillCatalog, offer: SourceView): SkillsOffer {
  const heading = offerHeading(offer.scope, offer.source);
  const dest = skillsDestDisplay(offer.scope);
  let body: string;
  let footer: string | undefined;
  if (offer.offerKind === 'set-change') {
    const previous = projectState(
      catalog.ledger,
      catalog.projectKey,
      offer.scope,
      offer.source,
    );
    const before = previous?.skillCount ?? 0;
    const added = Math.max(0, offer.skillCount - before);
    body =
      `${offer.display} now holds ${offer.skillCount} ${skillsWord(offer.skillCount)}, ` +
      `${added} more than before. Import the new ${added === 1 ? 'one' : 'ones'}?`;
  } else {
    body = `${offer.display} holds ${offer.skillCount} ${skillsWord(
      offer.skillCount,
    )}. Import a copy into ${dest}?`;
    if (offer.offerKind === 'version') {
      footer = 'Plato was updated since this question first appeared.';
    }
  }
  return {
    lines: [heading, body, NOTICE_KEYS, ...(footer === undefined ? [] : [footer])],
    scope: offer.scope,
    source: offer.source,
    display: offer.display,
  };
}

/** What `/skills` calls a source's decision (S-H.4, S-E1). */
function decisionWord(decision: SourceView['decision']): string {
  return decision === 'imported' ? 'Imported' : 'Not imported';
}

/**
 * The H.4 sentence after Import. A refusal is named by its short clause —
 * core's sentence without the `Not imported:` lead and the explanation the
 * page carries — so the line reads as one sentence, not a second paragraph.
 */
export function importedLine(summary: ImportSummary): string {
  const notImported = summary.refused + summary.copiesFailed.length;
  const total = summary.imported + notImported;
  const done = `Imported ${
    notImported === 0 ? summary.imported : `${summary.imported} of ${total}`
  } ${skillsWord(total)} from ${summary.display}.`;
  if (notImported === 0) return done;
  if (notImported > 3) {
    return `${done} ${notImported} were not imported. /skills shows why.`;
  }
  const clauses = [
    ...summary.refusals.map(shortRefusal),
    ...summary.copiesFailed.map((name) => `${name} could not be copied`),
  ];
  const was = notImported === 1 ? 'was' : 'were';
  return `${done} ${notImported} ${was} not imported: ${clauses.join(', ')}.`;
}

/** `Not imported: x runs shell commands …, which Plato does not run yet.` */
function shortRefusal(sentence: string): string {
  return sentence
    .replace(/^Not imported: /, '')
    .replace(/\.$/, '')
    .replace(/, which Plato does not run yet$/, '');
}

/**
 * The sentence after Not now (S-H.4). It names the source folder the offer was
 * about; the destination stays in the offer above, so the line still fits one
 * terminal row at 60 columns.
 */
export function declinedLine(sourceDisplay: string): string {
  return `Not now. /skills can import from ${sourceDisplay} later.`;
}

/** The `/skills` page's model: dim lines, then selectable actions. */
export interface SkillsPage {
  title: string;
  lines: string[];
  actions: SkillsPageAction[];
}

export type SkillsPageAction =
  | { kind: 'import'; scope: SkillScope; source: SkillSourceId; label: string }
  | {
      kind: 'decline';
      scope: SkillScope;
      source: SkillSourceId;
      display: string;
      label: string;
    }
  | { kind: 'update'; scope: SkillScope; source: SkillSourceId; label: string }
  | { kind: 'remove-all'; scope: SkillScope; source: SkillSourceId; label: string }
  | {
      kind: 'enable' | 'disable';
      typed: string;
      command: string;
      scope: SkillScope;
      source: SkillSourceId;
      label: string;
    }
  | {
      kind: 'remove';
      typed: string;
      command: string;
      folder: string;
      scope: SkillScope;
      source: SkillSourceId;
      label: string;
    }
  /** Box 2: take back one conversation grant, so the card asks again. */
  | { kind: 'revoke'; pattern: string; label: string }
  /** Box 3: stop a skill's hooks and drop this conversation's consent. */
  | { kind: 'revoke-hooks'; typed: string; label: string };

/** One session-lifetime grant, as the page row shows it. */
export interface SkillsPageGrant {
  pattern: string;
  skills: string[];
}

/** One conversation hook consent, as the page row shows it. */
export interface SkillsPageHook {
  skill: string;
  state: 'allowed' | 'declined';
}

/** What the page needs to describe a skill's grants on this platform. */
export interface SkillsPageInput {
  projectDir?: string;
  platform?: NodeJS.Platform;
  /** The conversation's stored grants, from the session's grant store. */
  grants?: readonly SkillsPageGrant[];
  /** The conversation's hook consents, from the session's hook store. */
  hooks?: readonly SkillsPageHook[];
}

/**
 * The page: the notice, the cap sentence, one line per source and per skill,
 * and the actions that change them. A source keeps its Import until it is
 * imported; a declined source keeps Not now off, because it already answered.
 */
export function buildSkillsPage(
  catalog: SkillCatalog,
  changes: readonly SkillChange[],
  input: SkillsPageInput = {},
): SkillsPage {
  const status = new Map(
    changes.map((change) => [`${change.scope}:${change.source}:${change.command}`, change.status]),
  );
  const lines: string[] = [catalog.pageNotice];
  if (catalog.ledgerCorruptMessage !== null) lines.push(catalog.ledgerCorruptMessage);
  if (catalog.overflowSentence !== null) lines.push(catalog.overflowSentence);

  const actions: SkillsPageAction[] = [];
  const present = catalog.sources.filter(
    (source) => source.present || source.importedCount > 0 || source.refused.length > 0,
  );
  for (const source of present) {
    const tag = `${source.source} · ${source.scope === 'home' ? 'home' : 'this project'}`;
    const extra: string[] = [decisionWord(source.decision)];
    if (source.newCount > 0 && source.decision === 'imported') {
      extra.push(`${source.newCount} new ${skillsWord(source.newCount)}`);
    }
    if (source.refused.length > 0) {
      extra.push(`${source.refused.length} could not be imported`);
    }
    const changed = catalog.skills.filter(
      (skill) =>
        skill.scope === source.scope &&
        skill.source === source.source &&
        status.get(`${skill.scope}:${skill.source}:${skill.command}`) === 'changed',
    );
    if (changed.length > 0) {
      extra.push(`${changed.length} changed`);
    }
    lines.push(
      `${tag} — ${source.display} — ${source.skillCount} ${skillsWord(
        source.skillCount,
      )} — ${extra.join(' · ')}`,
    );
    for (const refusal of source.refused) lines.push(`  ${refusal.sentence}`);
    for (const skip of source.skipped) lines.push(`  ${skip.sentence}`);

    if (source.present && source.skillCount > 0 && source.decision !== 'imported') {
      actions.push({
        kind: 'import',
        scope: source.scope,
        source: source.source,
        label: `Import ${source.skillCount} ${skillsWord(source.skillCount)} from ${source.display}`,
      });
    }
    if (source.present && source.decision === 'not-asked' && source.skillCount > 0) {
      actions.push({
        kind: 'decline',
        scope: source.scope,
        source: source.source,
        display: source.display,
        label: `Not now — ${source.display}`,
      });
    }
    if (source.decision === 'imported' && changed.length > 0) {
      actions.push({
        kind: 'update',
        scope: source.scope,
        source: source.source,
        label: `Update changed skills from ${source.display}`,
      });
    }
    if (source.importedCount > 0) {
      actions.push({
        kind: 'remove-all',
        scope: source.scope,
        source: source.source,
        label: `Remove all copies from ${source.display}`,
      });
    }
  }

  for (const skill of catalog.skills) {
    const change = status.get(`${skill.scope}:${skill.source}:${skill.command}`);
    const state = [
      skill.enabled ? 'enabled' : 'disabled',
      ...(change === undefined || change === 'unchanged'
        ? []
        : [change === 'changed' ? 'Source changed' : 'Source missing']),
    ].join(' · ');
    lines.push(`${skill.typed} — ${skill.source} · ${skill.scope === 'home' ? 'home' : 'this project'} — ${state}`);
    const shellLine = shellCountLine(skill.shellCount);
    if (shellLine !== null) lines.push(`  ${shellLine}`);
    // Box 2: the same count line the import card carries, from the same core
    // list the card would name, so the page and the card cannot disagree.
    const allowedLine = allowedCountLine(
      grantCardDisplays(skill.allowedTools, {
        skillDir: skill.dir,
        ...(input.projectDir === undefined ? {} : { projectDir: input.projectDir }),
        ...(input.platform === undefined ? {} : { platform: input.platform }),
      }).length,
    );
    if (allowedLine !== null) lines.push(`  ${allowedLine}`);
    // Box 3: the consent state of this skill's hooks. The row appears only
    // once this conversation has answered the consent card; the store is per
    // skill and per command set, so the last matching entry is the current one.
    const consent =
      skill.hooks.length === 0
        ? undefined
        : [...(input.hooks ?? [])].reverse().find((entry) => entry.skill === skill.typed);
    if (consent !== undefined) {
      lines.push(
        `  ${consent.state === 'allowed' ? HOOKS_ALLOWED_SESSION_LINE : HOOKS_DECLINED_LINE}`,
      );
    }
    actions.push({
      kind: skill.enabled ? 'disable' : 'enable',
      typed: skill.typed,
      command: skill.command,
      scope: skill.scope,
      source: skill.source,
      label: `${skill.enabled ? 'Disable' : 'Enable'} ${skill.typed}`,
    });
    actions.push({
      kind: 'remove',
      typed: skill.typed,
      command: skill.command,
      folder: skill.folder,
      scope: skill.scope,
      source: skill.source,
      label: `Remove ${skill.typed}`,
    });
    // Box 3: one way to take a session consent back; the next load asks again.
    if (consent?.state === 'allowed') {
      actions.push({ kind: 'revoke-hooks', typed: skill.typed, label: HOOK_STOP_ACTION });
    }
  }

  // Box 2: what this conversation allowed without a card, with one way to take
  // each one back. Absent when nothing is stored: no empty heading.
  const grants = input.grants ?? [];
  if (grants.length > 0) {
    lines.push(GRANT_CONVERSATION_HEADING);
    for (const entry of grants) {
      lines.push(`  ${grantStoreRow(entry.pattern, entry.skills.join(', '))}`);
      actions.push({
        kind: 'revoke',
        pattern: entry.pattern,
        label: grantAskAgainAction(entry.pattern),
      });
    }
  }

  return { title: 'Skills', lines, actions };
}

/**
 * The close name for a typed command that is not one, or null. The model's
 * tool gets the same sentence from core (S-C4); the person gets it here so a
 * typo after a slash is a correction, not a dead end.
 */
export function closeSkillName(
  typed: string,
  names: readonly string[],
  max = 2,
): string | undefined {
  const close = names
    .map((name) => ({ name, distance: editDistance(typed, name, max) }))
    .filter((candidate) => candidate.distance <= max);
  return close.length === 1 ? close[0]!.name : undefined;
}
