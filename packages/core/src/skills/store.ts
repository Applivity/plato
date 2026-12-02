/**
 * The skill copy store (S-I), 2026-12-02.
 *
 * Import COPIES a skill folder; it never links to or live-reads the source
 * (S-G6). The copy is byte-identical apart from the added `origin.json`
 * (S-0.1/S-0.2), and a refused skill leaves no folder at all (S-0.3).
 *
 * A copy is built in a temporary directory inside the skills root, verified
 * against the source, then renamed into place (S-I4). Nothing here writes
 * outside that root.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { skippedEntry } from './discover.js';
import type { SkillCandidate, SkillScope, SkillSourceId } from './discover.js';
import type { SkillSourceDef } from './discover.js';

/** `origin.json` is the only file an import adds (S-I3). */
export const ORIGIN_FILE = 'origin.json';

export interface SkillFileEntry {
  /** `/`-separated path inside the skill folder. */
  path: string;
  bytes: number;
  /** Lower-case hex, without a prefix. */
  sha256: string;
}

export interface OriginRecord {
  schema: 1;
  command: string;
  /** The source's own name, from frontmatter or the folder (S-A13). */
  name: string;
  source: SkillSourceId;
  scope: SkillScope;
  /** Project: repo-relative. Home: absolute (S-I3). */
  sourcePath: string;
  /** Path inside the source root. */
  sourceRelative: string;
  importedAt: string;
  /** `sha256:…` over the sorted file list. */
  skillHash: string;
  files: SkillFileEntry[];
  /** Ignored fields present in the file, preserved there (S-I3). */
  ignored: string[];
}

/** `<plato home>/skills/` or `<root>/.plato/skills/` (S-I1). */
export function skillsRootFor(
  scope: SkillScope,
  opts: { root: string; platoHome: string },
): string {
  return scope === 'home' ? join(opts.platoHome, 'skills') : join(opts.root, '.plato', 'skills');
}

async function sha256Of(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

/**
 * The folder's files and hashes, sorted by path — the list `skillHash` and
 * `origin.json` both use. `.git` and OS junk are skipped, as the copy does.
 */
export async function fileEntries(dir: string, rel = ''): Promise<SkillFileEntry[]> {
  const out: SkillFileEntry[] = [];
  const entries = await readdir(join(dir, rel), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (skippedEntry(entry.name)) continue;
    const relPath = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
    const abs = join(dir, relPath);
    const info = await stat(abs);
    if (info.isDirectory()) {
      out.push(...(await fileEntries(dir, relPath)));
      continue;
    }
    if (!info.isFile()) continue;
    out.push({ path: relPath, bytes: info.size, sha256: await sha256Of(abs) });
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

/** `sha256:` over `path\0sha256` lines, sorted by path (S-I3). */
export function skillHashOf(files: readonly SkillFileEntry[]): string {
  const text = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => `${f.path}\0${f.sha256}`)
    .join('\n');
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/** The copy folder name (S-I1). The colon in a qualified command is a hyphen. */
export function copyFolderName(
  command: string,
  scope: SkillScope,
  source: SkillSourceId,
  ownsBare: boolean,
): string {
  return ownsBare ? command : `${scope}-${source}-${command}`;
}

/**
 * Read a copy's `origin.json`. A missing or unreadable record means the folder
 * is not a Plato copy and the store leaves it alone.
 */
export async function readOrigin(copyDir: string): Promise<OriginRecord | null> {
  try {
    const text = await readFile(join(copyDir, ORIGIN_FILE), 'utf8');
    const parsed = JSON.parse(text) as Partial<OriginRecord>;
    if (
      parsed.schema !== 1 ||
      typeof parsed.command !== 'string' ||
      typeof parsed.source !== 'string' ||
      typeof parsed.scope !== 'string' ||
      typeof parsed.sourcePath !== 'string' ||
      typeof parsed.sourceRelative !== 'string' ||
      typeof parsed.skillHash !== 'string' ||
      !Array.isArray(parsed.files)
    ) {
      return null;
    }
    return parsed as OriginRecord;
  } catch {
    return null;
  }
}

/**
 * Every folder under a skills root that carries an `origin.json`, sorted by
 * folder name. A stray folder is not a copy and is not returned (S-I4.7).
 */
export async function listCopies(skillsRoot: string): Promise<Array<{ folder: string; dir: string; origin: OriginRecord }>> {
  let names: string[];
  try {
    names = await readdir(skillsRoot);
  } catch {
    return [];
  }
  names.sort();
  const out: Array<{ folder: string; dir: string; origin: OriginRecord }> = [];
  for (const folder of names) {
    if (folder.startsWith('.')) continue;
    const dir = join(skillsRoot, folder);
    const info = await lstat(dir).catch(() => null);
    if (info === null || !info.isDirectory()) continue;
    const origin = await readOrigin(dir);
    if (origin !== null) out.push({ folder, dir, origin });
  }
  return out;
}

async function copyTree(src: string, dest: string, rel = ''): Promise<void> {
  const entries = await readdir(join(src, rel), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (skippedEntry(entry.name)) continue;
    const relPath = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
    const from = join(src, relPath);
    const to = join(dest, relPath);
    const info = await stat(from); // follows an inside link (S-D5)
    if (info.isDirectory()) {
      await mkdir(to, { recursive: true, mode: info.mode });
      await copyTree(src, dest, relPath);
      continue;
    }
    if (!info.isFile()) continue;
    await copyFile(from, to);
    await chmod(to, info.mode);
  }
}

function tempName(skillsRoot: string): string {
  return join(skillsRoot, `.tmp-${randomBytes(6).toString('hex')}`);
}

async function folderTaken(dir: string): Promise<boolean> {
  try {
    await lstat(dir);
    return true;
  } catch {
    return false;
  }
}

/** Pick the copy's folder inside the root; suffix `-2`, `-3` on a clash (S-I2). */
async function chooseFolder(
  skillsRoot: string,
  base: string,
  origin: { scope: SkillScope; source: SkillSourceId; relative: string },
): Promise<{ folder: string; dir: string; replace: boolean }> {
  for (let n = 1; ; n++) {
    const folder = n === 1 ? base : `${base}-${n}`;
    const dir = join(skillsRoot, folder);
    if (!(await folderTaken(dir))) return { folder, dir, replace: false };
    const existing = await readOrigin(dir);
    if (
      existing !== null &&
      existing.scope === origin.scope &&
      existing.source === origin.source &&
      existing.sourceRelative === origin.relative
    ) {
      // The same skill from the same source: this is a replacement (S-E8).
      return { folder, dir, replace: true };
    }
  }
}

export interface CopyResult {
  folder: string;
  dir: string;
  origin: OriginRecord;
  /** True when an existing copy was replaced (update). */
  replaced: boolean;
}

/**
 * Copy one candidate into the skills root, verify it, and put it in place.
 * The copied bytes are the source's bytes: no re-encoding, no rewrite (S-0.1).
 */
export async function copySkill(args: {
  candidate: SkillCandidate;
  sourceDef: SkillSourceDef;
  skillsRoot: string;
  ownsBare: boolean;
}): Promise<CopyResult> {
  const { candidate, sourceDef, skillsRoot, ownsBare } = args;
  await mkdir(skillsRoot, { recursive: true });
  const base = copyFolderName(candidate.command, candidate.scope, candidate.source, ownsBare);
  const target = await chooseFolder(skillsRoot, base, candidate);
  const temp = tempName(skillsRoot);

  try {
    await mkdir(temp, { recursive: true, mode: 0o755 });
    await copyTree(candidate.dir, temp);

    // Verify BEFORE the rename: a short or altered copy never becomes the skill.
    const sourceFiles = await fileEntries(candidate.dir);
    const copiedFiles = await fileEntries(temp);
    const same =
      sourceFiles.length === copiedFiles.length &&
      sourceFiles.every(
        (f, i) =>
          f.path === copiedFiles[i]!.path &&
          f.bytes === copiedFiles[i]!.bytes &&
          f.sha256 === copiedFiles[i]!.sha256,
      );
    if (!same) throw new Error('the copy does not match the source');

    const sourcePath =
      candidate.scope === 'project'
        ? `${sourceDef.display}/${candidate.relative}`
        : candidate.dir;
    const origin: OriginRecord = {
      schema: 1,
      command: candidate.command,
      name: candidate.sourceName,
      source: candidate.source,
      scope: candidate.scope,
      sourcePath,
      sourceRelative: candidate.relative,
      importedAt: new Date().toISOString(),
      skillHash: skillHashOf(sourceFiles),
      files: sourceFiles,
      ignored: candidate.frontmatter.ignored,
    };
    await writeFile(join(temp, ORIGIN_FILE), `${JSON.stringify(origin, null, 2)}\n`, 'utf8');

    if (target.replace) {
      const aside = tempName(skillsRoot);
      await rename(target.dir, aside);
      try {
        await rename(temp, target.dir);
      } catch (e) {
        await rename(aside, target.dir).catch(() => undefined);
        throw e;
      }
      await rm(aside, { recursive: true, force: true });
    } else {
      await rename(temp, target.dir);
    }
    return { folder: target.folder, dir: target.dir, origin, replaced: target.replace };
  } catch (e) {
    // S-0.3: a refused or failed skill leaves no partial folder.
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
}

/** True when `child` is inside `parent` and not equal to it. */
function strictlyInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Remove one copy (S-E10). The path must be strictly inside the skills root and
 * must carry `origin.json`; anything else is refused and left alone.
 */
export async function removeCopy(skillsRoot: string, folder: string): Promise<boolean> {
  if (folder.length === 0 || folder.includes('/') || folder.includes('\\') || folder.startsWith('.')) {
    return false;
  }
  const dir = join(skillsRoot, folder);
  if (!strictlyInside(skillsRoot, dir)) return false;
  const origin = await readOrigin(dir);
  if (origin === null) return false;
  await rm(dir, { recursive: true, force: true });
  return true;
}
