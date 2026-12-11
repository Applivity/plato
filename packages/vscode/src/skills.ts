/**
 * The editor host for skills (S-C, S-E, S-F, S-H.2, S-H.4, S-H.5), 2026-12-02.
 *
 * Core owns the format, the scan, the copy store, the ledger, the argument
 * expansion, the registry, the listing and the `skill` tool. This file holds
 * only what the shared VS Code / Visual Studio extension adds:
 *
 *   - the loader input, with `editor` and the extension's own version, so a
 *     version re-offer compares against the string this build actually is
 *     (S-E3b: VS Code and Visual Studio share this version, and one question);
 *   - the consent card's copy for the transcript (S-H.2), including the
 *     set-change body and the version re-offer foot (S-H.5);
 *   - the summary sentences after an answer (S-H.4);
 *   - the `/skills` page model: source and skill lines, and the actions the
 *     person can take (S-E8, S-E10, S-E11).
 *
 * The terminal host (`packages/cli/src/skills.ts`) carries the same copy in its
 * own file, because the two hosts own different presentations. The sentences
 * are the specification's, so the two files must say the same words.
 */
import {
  allowedCountLine,
  grantAskAgainAction,
  grantCardDisplays,
  grantStoreRow,
  GRANT_CONVERSATION_HEADING,
  hookSetHash,
  HOOK_STOP_ACTION,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
  projectState,
  shellCountLine,
  slashMenu,
} from '@applivity/plato-core';
import type {
  ImportSummary,
  SkillCatalog,
  SkillChange,
  SkillGrantStore,
  SkillHookConsentStore,
  SkillLoaderInput,
  SkillScope,
  SkillSourceId,
  SourceView,
} from '@applivity/plato-core';
import { resolvePlatoHome } from './home.js';

/** The ledger keeps one entry per host id; VS Code and Visual Studio are `editor` (S-E3b). */
export const SKILL_HOST_ID = 'editor' as const;

/**
 * The installed version of this shared extension. It is passed to core as
 * `hostVersion`; a test asserts it equals `package.json`, so a release cannot
 * silently compare against a stale string (S-E3b).
 */
export const EDITOR_VERSION = '0.31.46';

/** The host's own command names; a built-in wins the bare name (S-D4, S-F2). */
export function builtinCommandNames(): string[] {
  return [...slashMenu().map((command) => command.id), 'skills'];
}

/** Everything core needs to load, import and answer for this workspace. */
export function skillLoaderInput(root: string): SkillLoaderInput {
  return {
    root,
    hostId: SKILL_HOST_ID,
    hostVersion: EDITOR_VERSION,
    platoHome: resolvePlatoHome(),
    builtins: builtinCommandNames(),
  };
}

/** Where copies land, as the card body names it (S-H.2). */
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

/** The footer that states the copy boundary (S-H.2). */
/**
 * 2026-12-09: the footer of the consent card. It names the destination and the
 * source outright — "that folder" made a person look back up the card to know
 * which folder the sentence meant.
 */
export function copyFooter(offer: SourceView): string {
  return (
    'Plato runs only the copy in ' +
    skillsDestDisplay(offer.scope) +
    '; the skills in ' +
    offer.display +
    ' are never run.'
  );
}

/** The added line for a version-triggered re-offer (S-H.5). */
export const UPDATED_FOOTER = 'Plato was updated since this question first appeared.';

/** The one card the transcript draws for a source question (S-H.2, S-H.5). */
export interface SkillsCardModel {
  scope: SkillScope;
  source: SkillSourceId;
  heading: string;
  body: string;
  importLabel: string;
  declineLabel: string;
  footer: string;
  /** `N more folders are waiting. /skills shows them.` when other sources wait. */
  more?: string;
  /** The version re-offer line, when the question returns after an update. */
  updated?: string;
}

/**
 * How many other sources still wait for an answer, in S-D3 order: present, with
 * at least one skill, and not imported. A declined source still waits, because
 * `/skills` can import it.
 */
export function waitingSources(catalog: SkillCatalog, offer: SourceView): number {
  return catalog.sources.filter(
    (source) =>
      source !== offer &&
      source.present &&
      source.candidates.length > 0 &&
      source.decision !== 'imported',
  ).length;
}

/**
 * The card, ready to draw (S-H.2). A set change says what changed and offers
 * the new skills (S-H.5); a first offer and a version re-offer say how many
 * there are, and only the version re-offer adds the foot.
 */
export function skillsCardModel(catalog: SkillCatalog, offer: SourceView): SkillsCardModel {
  const heading = offerHeading(offer.scope, offer.source);
  const dest = skillsDestDisplay(offer.scope);
  let body: string;
  let importLabel: string;
  let updated: string | undefined;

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
    importLabel = `Import ${added} ${skillsWord(added)}`;
  } else {
    body = `${offer.display} holds ${offer.skillCount} ${skillsWord(
      offer.skillCount,
    )}. Import a copy into ${dest}?`;
    importLabel = `Import ${offer.skillCount} ${skillsWord(offer.skillCount)}`;
    if (offer.offerKind === 'version') updated = UPDATED_FOOTER;
  }

  const waiting = waitingSources(catalog, offer);
  return {
    scope: offer.scope,
    source: offer.source,
    heading,
    body,
    importLabel,
    declineLabel: 'Not now',
    footer: copyFooter(offer),
    ...(waiting === 0
      ? {}
      : {
          more: `${waiting} more folder${waiting === 1 ? ' is' : 's are'} waiting. /skills shows them.`,
        }),
    ...(updated === undefined ? {} : { updated }),
  };
}

/**
 * The H.4 sentence after Import. A refusal is named by its short clause — the
 * specification's sentence without the `Not imported:` lead and the run
 * explanation the page carries — so the line reads as one sentence.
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
 * The sentence after Not now (S-H.4). 2026-12-09: it names the source rather
 * than saying "this folder" — the card the person just dismissed named it, and
 * a transcript line has to stand on its own.
 */
export function declinedLine(display: string): string {
  return 'Not now. /skills lists ' + display + ' again.';
}

/** The `/skills` page's model: the notice and lines, then the actions. */
export interface SkillsPage {
  title: string;
  lines: string[];
  actions: SkillsPageAction[];
}

export type SkillsPageAction =
  | { kind: 'import'; scope: SkillScope; source: SkillSourceId; label: string }
  | { kind: 'decline'; scope: SkillScope; source: SkillSourceId; label: string }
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
  /** Box 2: take back one conversation-lifetime grant. */
  | { kind: 'revoke'; pattern: string; label: string }
  /** Box 3: stop running one skill's hooks and forget its consent. */
  | { kind: 'hook-revoke'; typed: string; label: string };

/**
 * The page's own view of the conversation's grants (Box 2). The store is the
 * host's, in memory; the compile input is what the per-skill count needs, and
 * the skill's own folder is added per row.
 */
export interface SkillsPageGrants {
  store: SkillGrantStore;
  /** Box 3: the conversation's hook consents, read at draw time. */
  hooks?: SkillHookConsentStore;
  platform?: NodeJS.Platform;
  projectDir?: string;
}

/**
 * The page: the notice, the cap sentence, one line per source and per skill,
 * the conversation's grants, and the actions that change them. A source keeps
 * its Import until it is imported; a declined source keeps Not now off,
 * because it already answered.
 */
export function buildSkillsPage(
  catalog: SkillCatalog,
  changes: readonly SkillChange[],
  grants?: SkillsPageGrants,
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
    lines.push(
      `${skill.typed} — ${skill.source} · ${skill.scope === 'home' ? 'home' : 'this project'} — ${state}`,
    );
    // Phase 2 (D49gd): a skill that runs commands says so where its state is
    // read. The sentence is core's, so both hosts say the same words.
    const shell = shellCountLine(skill.shellCount);
    if (shell !== null) lines.push(`  ${shell}`);
    // Box 2 (2026-12-03): the same place says when a skill asks for tools
    // without a card. Core's count is the honoured entries that change a
    // verdict in edit, so the line cannot promise what approval will not buy.
    if (grants !== undefined) {
      const count = grantCardDisplays(skill.allowedTools, {
        platform: grants.platform ?? process.platform,
        ...(skill.dir.length === 0 ? {} : { skillDir: skill.dir }),
        ...(grants.projectDir === undefined ? {} : { projectDir: grants.projectDir }),
      }).length;
      const allowed = allowedCountLine(count);
      if (allowed !== null) lines.push(`  ${allowed}`);
    }
    // Box 3 (2026-12-04): the conversation's consent for this skill's exact
    // command set. A changed set has a new hash, so an older consent draws no
    // row and the next load asks again. No row when the skill has no hooks.
    if (grants?.hooks !== undefined && skill.hooks.length > 0) {
      const consent = grants.hooks.state(skill.typed, hookSetHash(skill.hooks));
      if (consent === 'allowed') {
        lines.push(`  ${HOOKS_ALLOWED_SESSION_LINE}`);
        actions.push({ kind: 'hook-revoke', typed: skill.typed, label: HOOK_STOP_ACTION });
      } else if (consent === 'declined') {
        lines.push(`  ${HOOKS_DECLINED_LINE}`);
      }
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
  }

  // Box 2: the conversation's grants, one row per pattern and skill, and one
  // Revoke per pattern — the store revokes a pattern, so a second button with
  // the same label would do the same thing twice.
  if (grants !== undefined) {
    const rows = grants.store.list();
    if (rows.length > 0) {
      lines.push(GRANT_CONVERSATION_HEADING);
      for (const row of rows) {
        for (const skill of row.skills) {
          lines.push(`  ${grantStoreRow(row.pattern, skill)}`);
        }
        actions.push({
          kind: 'revoke',
          pattern: row.pattern,
          label: grantAskAgainAction(row.pattern),
        });
      }
    }
  }

  return { title: 'Skills', lines, actions };
}

/** What `/skills` calls a source's decision (S-H.4, S-E1). */
function decisionWord(decision: SourceView['decision']): string {
  return decision === 'imported' ? 'Imported' : 'Not imported';
}

/**
 * The typed command line: `/name` and the arguments the person typed, which is
 * what the transcript bubble shows. The task the model reads is the expanded
 * body, kept separately in the same row (see `Entry.display`).
 */
export function typedSkillLine(typed: string, args: string): string {
  return `/${typed}${args.length === 0 ? '' : ` ${args}`}`;
}
