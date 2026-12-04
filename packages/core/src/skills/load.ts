/**
 * The skills loader (S-D, S-E, S-I), 2026-12-02.
 *
 * One call reads the ledger, scans the six sources, reads the imported copies,
 * and returns everything a host needs: the source states, the consent offer for
 * this launch, the imported set, the menu rows and the model listing.
 *
 * The loader's input is `{ root, hostId, hostVersion }` (K.1). Core never reads
 * a package file: the host supplies its own version string, and only that
 * host's `lastVersion` entry can trigger a re-offer (S-E3b).
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { collectShellCommands, firstNonEmptyLine, parseSkillFile } from './format.js';
import { mappedDisallowedTools } from './disallowed.js';
import { compileHooks, type CompiledHookSet, type RawHook } from './hooks.js';
import {
  scanSource,
  skillProjectKey,
  skillSources,
  userHome,
  type SkillCandidate,
  type SkillRefusal,
  type SkillScope,
  type SkillSourceDef,
  type SkillSourceId,
} from './discover.js';
import {
  copySkill,
  fileEntries,
  listCopies,
  readOrigin,
  removeCopy,
  skillHashOf,
  skillsRootFor,
  type OriginRecord,
} from './store.js';
import {
  decisionOf,
  emptyLedger,
  isSkillEnabled,
  projectState,
  readLedger,
  recordDecline,
  recordImport,
  recordOffer,
  recordPageOpened,
  recordRemovedAll,
  setSkillEnabled,
  shouldOffer,
  readLedgerWithStatus,
  CORRUPT_LEDGER_MESSAGE,
  writeLedger,
  type ConsentDecision,
  type HostId,
  type Ledger,
  type SourceState,
} from './state.js';
import {
  assignNames,
  buildListing,
  listingOverflowSentence,
  menuRows,
  SKILLS_PAGE_NOTICE,
  type NamedSkill,
  type SkillListing,
  type SkillMenuRow,
  type SkillRecord,
} from './registry.js';

export interface SkillLoaderInput {
  /** The workspace root the session already uses. */
  root: string;
  /** `cli` or `editor`; VS Code and Visual Studio share `editor` (S-E3b). */
  hostId: HostId;
  /** The installed version of that host, supplied by the host. */
  hostVersion: string;
  /** `~` for the home sources. A test seam; defaults to the real home. */
  homeDir?: string;
  /** `<plato home>`. A test seam; defaults to `PLATO_HOME` or `~/.plato`. */
  platoHome?: string;
  /** The host's own command names; a built-in wins the bare name (S-D4). */
  builtins?: readonly string[];
  /** `${CLAUDE_SESSION_ID}` (S-B7). */
  sessionId?: string;
  /** The platform hooks are compiled for; defaults to this one (Box 3). */
  platform?: NodeJS.Platform;
  /** Tokens left in the model's context, when known (S-C6.5). */
  remainingTokens?: () => number | undefined;
  /** A clock seam; the ledger stores ISO timestamps. */
  now?: () => Date;
}

/** How a source's question came to be asked (S-H5). */
export type OfferKind = 'first' | 'set-change' | 'version';

export interface SourceView {
  scope: SkillScope;
  source: SkillSourceId;
  /** `~/.claude/skills`, `.claude/skills`, … */
  display: string;
  present: boolean;
  decision: ConsentDecision;
  /** Current importable skills. */
  candidates: SkillCandidate[];
  refused: SkillRefusal[];
  skipped: SkillRefusal[];
  setHash: string;
  skillCount: number;
  /** Copies from this source that are in the store now. */
  importedCount: number;
  /** Copies from this source newer than the store has (S-E2 "1 new skill"). */
  newCount: number;
  /** Should the automatic question be put on this launch? (S-H1) */
  offer: boolean;
  offerKind: OfferKind | null;
}

export interface SkillCatalog {
  root: string;
  platoHome: string;
  projectKey: string;
  hostId: HostId;
  hostVersion: string;
  ledger: Ledger;
  /** All six, in S-D3 order. */
  sources: SourceView[];
  /** The one source this launch should ask about, or null (S-H1). */
  offer: SourceView | null;
  /** Every imported skill, with its display name. */
  skills: NamedSkill[];
  listing: SkillListing;
  menu: SkillMenuRow[];
  pageNotice: string;
  /** The sentence for the Skills page when the cap cut skills, else null. */
  overflowSentence: string | null;
  /** True when the ledger was unreadable and was replaced (S-I5). */
  ledgerCorrupt: boolean;
  /** The page sentence for a corrupt ledger, else null. */
  ledgerCorruptMessage: string | null;
}

/** `<plato home>`: `PLATO_HOME` first, then `<home>/.plato`. */
export function platoHomePath(input: { homeDir?: string; platoHome?: string }): string {
  if (input.platoHome !== undefined && input.platoHome.length > 0) return resolve(input.platoHome);
  const env = process.env['PLATO_HOME'];
  const home = userHome(input.homeDir);
  return env !== undefined && env.length > 0 ? resolve(env) : join(home, '.plato');
}

function stateFor(
  ledger: Ledger,
  args: { scope: SkillScope; source: SkillSourceId; projectKey: string },
): SourceState | undefined {
  return projectState(ledger, args.projectKey, args.scope, args.source);
}

/** Compile one skill's `hooks` for this catalog's platform and folder. */
type HookCompiler = (raw: readonly RawHook[], dir: string) => CompiledHookSet;

function hookCompiler(input: SkillLoaderInput, root: string): HookCompiler {
  const platform = input.platform ?? process.platform;
  return (raw, dir) =>
    compileHooks(raw, {
      platform,
      ...(dir.length === 0 ? {} : { skillDir: dir }),
      projectDir: root,
    });
}

/** Read an imported copy as a record, or null when the copy cannot be used. */
async function recordOf(copy: {
  folder: string;
  dir: string;
  origin: OriginRecord;
}, state: SourceState | undefined, compile: HookCompiler): Promise<SkillRecord | null> {
  let text: string;
  try {
    const raw = await readFile(join(copy.dir, 'SKILL.md'));
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return null;
  }
  const parsed = parseSkillFile(text, copy.folder);
  if (!parsed.ok) return null;
  const fm = parsed.skill.frontmatter;
  const hooks = compile(fm.hooks, copy.dir);
  return {
    command: copy.origin.command,
    sourceName: copy.origin.name,
    source: copy.origin.source,
    scope: copy.origin.scope,
    folder: copy.folder,
    dir: copy.dir,
    sourcePath: copy.origin.sourcePath,
    sourceRelative: copy.origin.sourceRelative,
    description: (fm.description ?? firstNonEmptyLine(parsed.skill.body)).trim(),
    ...(fm.whenToUse === undefined ? {} : { whenToUse: fm.whenToUse }),
    ...(fm.argumentHint === undefined ? {} : { argumentHint: fm.argumentHint }),
    argumentsList: fm.argumentsList,
    allowedTools: fm.allowedTools,
    disallowedTools: mappedDisallowedTools(fm.disallowedTools),
    hooks: hooks.hooks,
    hookNotes: hooks.notes,
    disableModelInvocation: fm.disableModelInvocation,
    userInvocable: fm.userInvocable,
    body: parsed.skill.body,
    shellCount: collectShellCommands(parsed.skill.body).length,
    ignored: fm.ignored,
    enabled: isSkillEnabled(state, copy.origin.command),
  };
}

/**
 * S-E6: on a fresh clone, a project copy whose recorded hash matches the
 * current source file means the team already agreed to it. We check the
 * `SKILL.md` entry, the file whose consent content matters, and only when the
 * ledger has no decision for that project source.
 */
async function cloneAlreadyImported(
  root: string,
  origin: OriginRecord,
): Promise<boolean> {
  if (origin.scope !== 'project') return false;
  const sourceDir = resolve(root, origin.sourcePath);
  const rel = relative(resolve(root), sourceDir);
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  try {
    const entries = await fileEntries(sourceDir);
    const md = entries.find((e) => e.path === 'SKILL.md');
    if (md === undefined) return false;
    const recorded = origin.files.find((f) => f.path === 'SKILL.md');
    return recorded !== undefined && recorded.sha256 === md.sha256;
  } catch {
    return false;
  }
}

/** Read the whole catalog (S-D2, S-E1, S-F). */
export async function loadSkills(input: SkillLoaderInput): Promise<SkillCatalog> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const projectKey = skillProjectKey(root);
  const { ledger, corrupt } = await readLedgerWithStatus(platoHome);
  const defs = skillSources(root, input.homeDir);

  const scans = await Promise.all(defs.map((def) => scanSource(def)));

  // The store: copies are what the model and the person use (S-G6).
  const homeRoot = skillsRootFor('home', { root, platoHome });
  const projectRoot = skillsRootFor('project', { root, platoHome });
  const copies = [
    ...(await listCopies(homeRoot)),
    ...(await listCopies(projectRoot)),
  ];
  const compile = hookCompiler(input, root);
  const skills: SkillRecord[] = [];
  for (const copy of copies) {
    const state = stateFor(ledger, {
      scope: copy.origin.scope,
      source: copy.origin.source,
      projectKey,
    });
    const record = await recordOf(copy, state, compile);
    if (record !== null) skills.push(record);
  }
  const named = assignNames(skills, input.builtins ?? []);

  const sources: SourceView[] = [];
  for (const scan of scans) {
    const def = scan.def;
    const state = stateFor(ledger, { scope: def.scope, source: def.source, projectKey });
    let decision = decisionOf(state);
    const fromSource = copies.filter(
      (c) => c.origin.scope === def.scope && c.origin.source === def.source,
    );
    if (decision === 'not-asked' && def.scope === 'project' && fromSource.length > 0) {
      for (const copy of fromSource) {
        if (await cloneAlreadyImported(root, copy.origin)) {
          decision = 'imported';
          break;
        }
      }
    }
    const importedCommands = new Set(fromSource.map((c) => c.origin.command));
    const newCount = scan.candidates.filter((c) => !importedCommands.has(c.command)).length;
    const offer = scan.present && decision !== 'imported' && shouldOffer({
      state,
      hostId: input.hostId,
      hostVersion: input.hostVersion,
      setHash: scan.setHash,
      skillCount: scan.candidates.length,
    });
    let offerKind: OfferKind | null = null;
    if (offer) {
      if (decision === 'declined') offerKind = 'set-change';
      else if (state?.offeredAt !== undefined) offerKind = 'version';
      else offerKind = 'first';
    }
    sources.push({
      scope: def.scope,
      source: def.source,
      display: def.display,
      present: scan.present,
      decision,
      candidates: scan.candidates,
      refused: scan.refused,
      skipped: scan.skipped,
      setHash: scan.setHash,
      skillCount: scan.candidates.length,
      importedCount: fromSource.length,
      newCount,
      offer,
      offerKind,
    });
  }

  const listing = buildListing(named);
  return {
    root,
    platoHome,
    projectKey,
    hostId: input.hostId,
    hostVersion: input.hostVersion,
    ledger,
    sources,
    // S-H1: at most one question per launch, in S-D3 order.
    offer: sources.find((s) => s.offer) ?? null,
    skills: named,
    listing,
    menu: menuRows(named),
    pageNotice: SKILLS_PAGE_NOTICE,
    overflowSentence:
      listing.overflow > 0 ? listingOverflowSentence(listing.overflow) : null,
    ledgerCorrupt: corrupt,
    ledgerCorruptMessage: corrupt ? CORRUPT_LEDGER_MESSAGE : null,
  };
}

/** Index a scan's candidates by the source-relative path. */
function candidatesByRelative(scan: { candidates: SkillCandidate[] }): Map<string, SkillCandidate> {
  return new Map(scan.candidates.map((c) => [c.relative, c]));
}

export interface ImportSummary {
  scope: SkillScope;
  source: SkillSourceId;
  display: string;
  imported: number;
  refused: number;
  skipped: number;
  /** Every refusal sentence, in scan order (S-G5). */
  refusals: string[];
  /** The copy folders written or replaced. */
  folders: string[];
  copiesFailed: string[];
}

function provisionalRecord(candidate: SkillCandidate, compile: HookCompiler): SkillRecord {
  const fm = candidate.frontmatter;
  const hooks = compile(fm.hooks, candidate.dir);
  return {
    command: candidate.command,
    sourceName: candidate.sourceName,
    source: candidate.source,
    scope: candidate.scope,
    folder: '',
    dir: candidate.dir,
    sourcePath: '',
    sourceRelative: candidate.relative,
    description: (fm.description ?? firstNonEmptyLine(candidate.body)).trim(),
    ...(fm.whenToUse === undefined ? {} : { whenToUse: fm.whenToUse }),
    ...(fm.argumentHint === undefined ? {} : { argumentHint: fm.argumentHint }),
    argumentsList: fm.argumentsList,
    allowedTools: fm.allowedTools,
    disallowedTools: mappedDisallowedTools(fm.disallowedTools),
    hooks: hooks.hooks,
    hookNotes: hooks.notes,
    disableModelInvocation: fm.disableModelInvocation,
    userInvocable: fm.userInvocable,
    body: candidate.body,
    shellCount: collectShellCommands(candidate.body).length,
    ignored: fm.ignored,
    enabled: true,
  };
}

/**
 * Import a source: copy every importable skill, write `origin.json`, and
 * record the Import decision (S-E2, S-I4). A copy failure is reported and the
 * rest of the source still imports (S-D8).
 */
export async function importSource(
  input: SkillLoaderInput,
  target: { scope: SkillScope; source: SkillSourceId },
): Promise<ImportSummary> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const projectKey = skillProjectKey(root);
  const defs = skillSources(root, input.homeDir);
  const def = defs.find((d) => d.scope === target.scope && d.source === target.source);
  if (def === undefined) throw new Error(`unknown skill source: ${target.scope}/${target.source}`);

  const scan = await scanSource(def);
  const ledger = await readLedger(platoHome);
  const homeRoot = skillsRootFor('home', { root, platoHome });
  const projectRoot = skillsRootFor('project', { root, platoHome });
  const storeRoot = def.scope === 'home' ? homeRoot : projectRoot;

  // Existing copies, so the bare-name decision and folder suffix are right.
  const existingCopies = [
    ...(await listCopies(homeRoot)),
    ...(await listCopies(projectRoot)),
  ];
  const compile = hookCompiler(input, root);
  const existing: SkillRecord[] = [];
  for (const copy of existingCopies) {
    const record = await recordOf(copy, undefined, compile);
    if (record !== null) existing.push(record);
  }
  const provisional = scan.candidates.map((candidate) => provisionalRecord(candidate, compile));
  const namedProvisional = assignNames([...existing, ...provisional], input.builtins ?? []);

  const summary: ImportSummary = {
    scope: def.scope,
    source: def.source,
    display: def.display,
    imported: 0,
    refused: scan.refused.length,
    skipped: scan.skipped.length,
    refusals: scan.refused.map((r) => r.sentence),
    folders: [],
    copiesFailed: [],
  };

  for (const candidate of scan.candidates) {
    const named = namedProvisional.find(
      (s) =>
        s.scope === candidate.scope &&
        s.source === candidate.source &&
        s.sourceRelative === candidate.relative,
    );
    try {
      const result = await copySkill({
        candidate,
        sourceDef: def,
        skillsRoot: storeRoot,
        ownsBare: named?.ownsBare ?? true,
      });
      summary.imported++;
      summary.folders.push(result.folder);
    } catch {
      summary.copiesFailed.push(candidate.command);
    }
  }

  recordImport(ledger, {
    scope: def.scope,
    source: def.source,
    projectKey,
    root,
    setHash: scan.setHash,
    skillCount: scan.candidates.length,
    ...(input.now === undefined ? {} : { at: input.now().toISOString() }),
  });
  await writeLedger(platoHome, ledger);
  return summary;
}

/** The Not now answer (S-E2, S-H3). */
export async function declineSource(
  input: SkillLoaderInput,
  target: { scope: SkillScope; source: SkillSourceId },
): Promise<void> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const def = skillSources(root, input.homeDir).find(
    (d) => d.scope === target.scope && d.source === target.source,
  );
  if (def === undefined) throw new Error(`unknown skill source: ${target.scope}/${target.source}`);
  const scan = await scanSource(def);
  const ledger = await readLedger(platoHome);
  recordDecline(ledger, {
    scope: def.scope,
    source: def.source,
    projectKey: skillProjectKey(root),
    root,
    setHash: scan.setHash,
    skillCount: scan.candidates.length,
    ...(input.now === undefined ? {} : { at: input.now().toISOString() }),
  });
  await writeLedger(platoHome, ledger);
}

/**
 * Record that the question was put and not answered (S-H2). Called when the
 * card is dismissed or the launch ends with it on screen.
 */
export async function markOfferShown(
  input: SkillLoaderInput,
  target: { scope: SkillScope; source: SkillSourceId },
): Promise<void> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const ledger = await readLedger(platoHome);
  recordOffer(ledger, {
    scope: target.scope,
    source: target.source,
    projectKey: skillProjectKey(root),
    root,
    hostId: input.hostId,
    hostVersion: input.hostVersion,
    ...(input.now === undefined ? {} : { at: input.now().toISOString() }),
  });
  await writeLedger(platoHome, ledger);
}

/** `/skills` was opened; unanswered sources become offerable again (S-H1). */
export async function noteSkillsPageOpened(input: SkillLoaderInput): Promise<void> {
  const platoHome = platoHomePath(input);
  const ledger = await readLedger(platoHome);
  recordPageOpened(ledger, input.now === undefined ? {} : { at: input.now().toISOString() });
  await writeLedger(platoHome, ledger);
}

/** Enable or disable one imported skill (S-E11). */
export async function setSkillEnabledInStore(
  input: SkillLoaderInput,
  skill: Pick<SkillRecord, 'scope' | 'source' | 'command'>,
  enabled: boolean,
): Promise<void> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const ledger = await readLedger(platoHome);
  setSkillEnabled(ledger, {
    scope: skill.scope,
    source: skill.source,
    projectKey: skillProjectKey(root),
    root,
    command: skill.command,
    enabled,
  });
  await writeLedger(platoHome, ledger);
}

/**
 * Remove one imported copy (S-E10). When it was the last copy from that
 * source, the source becomes `declined` with the current set hash, so the
 * question is not asked again until the set changes.
 */
export async function removeSkillCopy(
  input: SkillLoaderInput,
  skill: Pick<SkillRecord, 'scope' | 'source' | 'folder' | 'command'>,
): Promise<void> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const storeRoot = skillsRootFor(skill.scope, { root, platoHome });
  const removed = await removeCopy(storeRoot, skill.folder);
  if (!removed) return;
  const left = (await listCopies(storeRoot)).filter(
    (c) => c.origin.source === skill.source && c.origin.scope === skill.scope,
  );
  if (left.length > 0) return;
  const ledger = await readLedger(platoHome);
  const def = skillSources(root, input.homeDir).find(
    (d) => d.scope === skill.scope && d.source === skill.source,
  );
  const scan = def === undefined ? null : await scanSource(def);
  recordRemovedAll(ledger, {
    scope: skill.scope,
    source: skill.source,
    projectKey: skillProjectKey(root),
    root,
    setHash: scan?.setHash ?? '',
    ...(input.now === undefined ? {} : { at: input.now().toISOString() }),
  });
  await writeLedger(platoHome, ledger);
}

/**
 * Remove every copy from one source (S-E10). The source becomes `declined`
 * with the current set hash, so the question does not return until the set
 * changes. Returns the number of copies removed.
 */
export async function removeSkillSource(
  input: SkillLoaderInput,
  target: { scope: SkillScope; source: SkillSourceId },
): Promise<number> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const storeRoot = skillsRootFor(target.scope, { root, platoHome });
  const copies = (await listCopies(storeRoot)).filter(
    (c) => c.origin.scope === target.scope && c.origin.source === target.source,
  );
  let removed = 0;
  for (const copy of copies) {
    if (await removeCopy(storeRoot, copy.folder)) removed++;
  }
  const def = skillSources(root, input.homeDir).find(
    (d) => d.scope === target.scope && d.source === target.source,
  );
  const scan = def === undefined ? null : await scanSource(def);
  const ledger = await readLedger(platoHome);
  recordRemovedAll(ledger, {
    scope: target.scope,
    source: target.source,
    projectKey: skillProjectKey(root),
    root,
    setHash: scan?.setHash ?? '',
    ...(input.now === undefined ? {} : { at: input.now().toISOString() }),
  });
  await writeLedger(platoHome, ledger);
  return removed;
}

/** Re-copy one skill from its source, replacing the old copy atomically (S-E8). */
export async function updateSkillCopy(
  input: SkillLoaderInput,
  skill: Pick<SkillRecord, 'scope' | 'source' | 'sourceRelative' | 'folder'>,
): Promise<boolean> {
  const root = resolve(input.root);
  const platoHome = platoHomePath(input);
  const def = skillSources(root, input.homeDir).find(
    (d) => d.scope === skill.scope && d.source === skill.source,
  );
  if (def === undefined) return false;
  const scan = await scanSource(def);
  const candidate = candidatesByRelative(scan).get(skill.sourceRelative);
  if (candidate === undefined) return false;
  // The folder name is stable: reuse the old copy's name, so a qualified
  // skill's folder never shifts under an update.
  const ownsBare = !skill.folder.startsWith(`${skill.scope}-${skill.source}-`);
  try {
    await copySkill({
      candidate,
      sourceDef: def,
      skillsRoot: skillsRootFor(skill.scope, { root, platoHome }),
      ownsBare,
    });
    return true;
  } catch {
    return false;
  }
}

export interface SkillChange {
  scope: SkillScope;
  source: SkillSourceId;
  command: string;
  folder: string;
  status: 'unchanged' | 'changed' | 'missing';
}

/**
 * Compare each imported copy with its source (S-E7). This is the Update
 * action's data and the "Source changed" / "Source missing" the page shows; it
 * is deliberately NOT part of every load, because it hashes whole folders.
 */
export async function detectSkillChanges(
  input: SkillLoaderInput,
  skills: readonly Pick<SkillRecord, 'scope' | 'source' | 'command' | 'folder' | 'sourcePath'>[],
): Promise<SkillChange[]> {
  const root = resolve(input.root);
  const out: SkillChange[] = [];
  for (const skill of skills) {
    const sourceDir = skill.scope === 'project' ? resolve(root, skill.sourcePath) : skill.sourcePath;
    const origin = await readOrigin(
      join(skillsRootFor(skill.scope, { root, platoHome: platoHomePath(input) }), skill.folder),
    );
    let status: SkillChange['status'];
    if (origin === null) {
      status = 'missing';
    } else {
      try {
        status = skillHashOf(await fileEntries(sourceDir)) === origin.skillHash ? 'unchanged' : 'changed';
      } catch {
        status = 'missing';
      }
    }
    out.push({
      scope: skill.scope,
      source: skill.source,
      command: skill.command,
      folder: skill.folder,
      status,
    });
  }
  return out;
}

/** A source's freshly scanned state, for a host that acts without a catalog. */
export async function scanOneSource(
  input: SkillLoaderInput,
  target: { scope: SkillScope; source: SkillSourceId },
): Promise<{ def: SkillSourceDef; candidates: SkillCandidate[]; refused: SkillRefusal[]; skipped: SkillRefusal[]; setHash: string }> {
  const def = skillSources(resolve(input.root), input.homeDir).find(
    (d) => d.scope === target.scope && d.source === target.source,
  );
  if (def === undefined) throw new Error(`unknown skill source: ${target.scope}/${target.source}`);
  const scan = await scanSource(def);
  return {
    def: scan.def,
    candidates: scan.candidates,
    refused: scan.refused,
    skipped: scan.skipped,
    setHash: scan.setHash,
  };
}

/** An empty catalog, for a host that wants the shape before the first load. */
export function emptyCatalog(input: SkillLoaderInput): SkillCatalog {
  const root = resolve(input.root);
  return {
    root,
    platoHome: platoHomePath(input),
    projectKey: skillProjectKey(root),
    hostId: input.hostId,
    hostVersion: input.hostVersion,
    ledger: emptyLedger(),
    sources: [],
    offer: null,
    skills: [],
    listing: { section: '', overflow: 0 },
    menu: [],
    pageNotice: SKILLS_PAGE_NOTICE,
    overflowSentence: null,
    ledgerCorrupt: false,
    ledgerCorruptMessage: null,
  };
}
