/**
 * The consent ledger (S-E), 2026-12-02.
 *
 * One file, `<plato home>/skills-state.json`, holds one decision per
 * (scope, source). There is no fourth state: an unanswered question is
 * `not-asked` plus `offeredAt` and `lastVersion[hostId]`. The distinction is
 * the founder's "not a nuisance" rule — an answered question is never asked
 * again, an unanswered one returns when the INSTALLED VERSION OF THAT HOST
 * changes, and a switch between the terminal and an editor is never a version
 * change (S-E2, S-E3b, S-H2).
 *
 * The ledger is home-side and never committed (S-E5). Writes are atomic
 * (S-E4): a temporary file in the same directory, then a rename.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { rm } from 'node:fs/promises';
import type { SkillScope, SkillSourceId } from './discover.js';

export const LEDGER_FILE = 'skills-state.json';
export const LEDGER_SCHEMA = 1;

export type HostId = 'cli' | 'editor';
export type ConsentDecision = 'not-asked' | 'imported' | 'declined';

export interface SourceState {
  /** Absent means `not-asked` (S-E1). */
  decision?: 'imported' | 'declined';
  /** When the decision was made. */
  at?: string;
  /** When the question was last put, answered or not. */
  offeredAt?: string;
  /** Installed version at each host's last offer (S-E3b). */
  lastVersion?: Partial<Record<HostId, string>>;
  /** Over the sorted command names (S-E7). */
  setHash?: string;
  skillCount?: number;
  /** Commands the person disabled; the copy stays (S-E11). */
  disabled?: string[];
  /** When `/skills` was last opened; a page visit re-offers (S-H1). */
  openedAt?: string;
}

export interface ProjectLedger {
  root: string;
  sources: Record<string, SourceState>;
}

export interface Ledger {
  schema: 1;
  home: { sources: Record<string, SourceState> };
  projects: Record<string, ProjectLedger>;
}

export function emptyLedger(): Ledger {
  return { schema: LEDGER_SCHEMA, home: { sources: {} }, projects: {} };
}

/** What the Skills page says after a corrupt ledger was moved aside (S-I5). */
export const CORRUPT_LEDGER_MESSAGE =
  'The skills list could not be read, so the import questions will be asked again.';

/** The home ledger path (S-I1). */
export function ledgerPath(platoHome: string): string {
  return join(platoHome, LEDGER_FILE);
}

/**
 * Read the ledger. Missing is empty, not an error. A corrupt file is moved
 * aside and replaced with an empty one; a newer schema is read for known
 * fields (S-I5).
 */
export async function readLedger(platoHome: string): Promise<Ledger> {
  return (await readLedgerWithStatus(platoHome)).ledger;
}

/** The ledger and whether it had to be replaced because it was unreadable. */
export async function readLedgerWithStatus(
  platoHome: string,
): Promise<{ ledger: Ledger; corrupt: boolean }> {
  const path = ledgerPath(platoHome);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return { ledger: emptyLedger(), corrupt: false };
  }
  try {
    const parsed = JSON.parse(text) as Partial<Ledger>;
    if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
    return {
      corrupt: false,
      ledger: {
        schema: LEDGER_SCHEMA,
        home: { sources: isRecord(parsed.home?.sources) ? parsed.home!.sources : {} },
        projects: isRecord(parsed.projects)
          ? (parsed.projects as Record<string, ProjectLedger>)
          : {},
      },
    };
  } catch {
    await rename(path, `${path}.corrupt-${Date.now()}`).catch(() => undefined);
    return { ledger: emptyLedger(), corrupt: true };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Write the ledger atomically: temp in the same directory, then rename. */
export async function writeLedger(platoHome: string, ledger: Ledger): Promise<void> {
  const path = ledgerPath(platoHome);
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temp, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
  await rename(temp, path);
}

/** The state entry for one source, creating the containers as needed. */
export function sourceState(ledger: Ledger, scope: SkillScope, source: SkillSourceId): SourceState | undefined {
  return scope === 'home' ? ledger.home.sources[source] : undefined;
}

export function projectState(
  ledger: Ledger,
  projectKey: string,
  scope: SkillScope,
  source: SkillSourceId,
): SourceState | undefined {
  return scope === 'home'
    ? ledger.home.sources[source]
    : ledger.projects[projectKey]?.sources[source];
}

function mutableProject(ledger: Ledger, projectKey: string, root: string): ProjectLedger {
  ledger.projects[projectKey] ??= { root, sources: {} };
  return ledger.projects[projectKey]!;
}

export function ensureSourceState(
  ledger: Ledger,
  args: { scope: SkillScope; source: SkillSourceId; projectKey: string; root: string },
): SourceState {
  if (args.scope === 'home') {
    ledger.home.sources[args.source] ??= {};
    return ledger.home.sources[args.source]!;
  }
  const project = mutableProject(ledger, args.projectKey, args.root);
  project.sources[args.source] ??= {};
  return project.sources[args.source]!;
}

export function decisionOf(state: SourceState | undefined): ConsentDecision {
  return state?.decision === 'imported' || state?.decision === 'declined'
    ? state.decision
    : 'not-asked';
}

export interface OfferInput {
  state: SourceState | undefined;
  hostId: HostId;
  hostVersion: string;
  /** The source's current set hash and count. */
  setHash: string;
  skillCount: number;
  /** When `/skills` was last opened, from the state. */
  now?: string;
}

/**
 * Whether the automatic question should appear for this source (S-E2, S-H1).
 *
 * - `not-asked`: no `offeredAt`, or this host has an entry at a DIFFERENT
 *   version, or the page was opened since the last offer.
 * - `declined`: only a changed set hash.
 * - `imported`: never.
 * - A host with no `lastVersion` entry never triggers a re-offer (S-E3b).
 */
export function shouldOffer(input: OfferInput): boolean {
  if (input.skillCount <= 0) return false;
  const state = input.state;
  const decision = decisionOf(state);
  if (decision === 'imported') return false;
  if (decision === 'declined') {
    return state?.setHash !== undefined && state.setHash !== input.setHash;
  }
  if (state?.offeredAt === undefined) return true;
  const offeredFor = state.lastVersion?.[input.hostId];
  if (offeredFor !== undefined && offeredFor !== input.hostVersion) return true;
  if (
    state.openedAt !== undefined &&
    Date.parse(state.openedAt) > Date.parse(state.offeredAt)
  ) {
    return true;
  }
  return false;
}

/** Record a question that was put but not answered (S-H2). */
export function recordOffer(
  ledger: Ledger,
  args: {
    scope: SkillScope;
    source: SkillSourceId;
    projectKey: string;
    root: string;
    hostId: HostId;
    hostVersion: string;
    at?: string;
  },
): void {
  const state = ensureSourceState(ledger, args);
  const at = args.at ?? new Date().toISOString();
  state.offeredAt = at;
  state.lastVersion = { ...(state.lastVersion ?? {}), [args.hostId]: args.hostVersion };
}

/** The Import answer: a decision, so it is never asked again (S-E2). */
export function recordImport(
  ledger: Ledger,
  args: {
    scope: SkillScope;
    source: SkillSourceId;
    projectKey: string;
    root: string;
    setHash: string;
    skillCount: number;
    at?: string;
  },
): void {
  const state = ensureSourceState(ledger, args);
  state.decision = 'imported';
  state.at = args.at ?? new Date().toISOString();
  state.setHash = args.setHash;
  state.skillCount = args.skillCount;
}

/** The Not now answer: a decision, respected across versions (S-E2/S-H3). */
export function recordDecline(
  ledger: Ledger,
  args: {
    scope: SkillScope;
    source: SkillSourceId;
    projectKey: string;
    root: string;
    setHash: string;
    skillCount: number;
    at?: string;
  },
): void {
  const state = ensureSourceState(ledger, args);
  state.decision = 'declined';
  state.at = args.at ?? new Date().toISOString();
  state.setHash = args.setHash;
  state.skillCount = args.skillCount;
}

/** Removing every copy is a decline with the current set hash (S-E10). */
export function recordRemovedAll(
  ledger: Ledger,
  args: {
    scope: SkillScope;
    source: SkillSourceId;
    projectKey: string;
    root: string;
    setHash: string;
    at?: string;
  },
): void {
  const state = ensureSourceState(ledger, args);
  state.decision = 'declined';
  state.at = args.at ?? new Date().toISOString();
  state.setHash = args.setHash;
}

/** `/skills` was opened: a page visit makes an unanswered source offerable. */
export function recordPageOpened(
  ledger: Ledger,
  args: { at?: string } = {},
): void {
  const at = args.at ?? new Date().toISOString();
  const touch = (entry: SourceState): void => {
    entry.openedAt = at;
  };
  for (const state of Object.values(ledger.home.sources)) touch(state);
  for (const project of Object.values(ledger.projects)) {
    for (const state of Object.values(project.sources)) touch(state);
  }
}

/** Enable or disable one command; the copy and its record stay (S-E11). */
export function setSkillEnabled(
  ledger: Ledger,
  args: {
    scope: SkillScope;
    source: SkillSourceId;
    projectKey: string;
    root: string;
    command: string;
    enabled: boolean;
  },
): void {
  const state = ensureSourceState(ledger, args);
  const disabled = new Set(state.disabled ?? []);
  if (args.enabled) disabled.delete(args.command);
  else disabled.add(args.command);
  state.disabled = [...disabled].sort();
  if (state.disabled.length === 0) delete state.disabled;
}

export function isSkillEnabled(state: SourceState | undefined, command: string): boolean {
  return !(state?.disabled ?? []).includes(command);
}

/** Drop a ledger entry entirely (a source whose copies and record are gone). */
export function forgetSource(
  ledger: Ledger,
  args: { scope: SkillScope; source: SkillSourceId; projectKey: string },
): void {
  if (args.scope === 'home') {
    delete ledger.home.sources[args.source];
    return;
  }
  const project = ledger.projects[args.projectKey];
  if (project === undefined) return;
  delete project.sources[args.source];
  if (Object.keys(project.sources).length === 0) delete ledger.projects[args.projectKey];
}

/** Remove the ledger file itself; used only by tests and a full reset. */
export async function removeLedger(platoHome: string): Promise<void> {
  await rm(ledgerPath(platoHome), { force: true });
}
