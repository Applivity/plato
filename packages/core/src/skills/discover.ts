/**
 * Discovery of the six skill sources (S-D), 2026-12-02.
 *
 * Phase 1 scans exactly these folders and no others. The scan walks to depth 3
 * (Matt Pocock files by category: `skills/engineering/tdd`), treats a folder
 * with `SKILL.md` as a leaf, and never descends into a skill's resources
 * (S-A2). Symlinks are followed only inside the source root; a link that leaves
 * a skill's own folder refuses that skill, because import copies bytes (S-D5).
 *
 * Every unreadable or refused candidate is recorded with its pinned sentence
 * (S-G5). Silence is not allowed: a skill the person can see must be accounted
 * for (S-D6).
 */
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { realpath, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  collectShellCommands,
  deriveCommandName,
  parseSkillFile,
  SKILL_FILE,
  SKILL_FOLDER_MAX_BYTES,
  SKILL_MD_MAX_BYTES,
  type SkillFrontmatter,
} from './format.js';

export type SkillScope = 'home' | 'project';
export type SkillSourceId = 'claude' | 'agents' | 'github' | 'gemini';

export interface SkillSourceDef {
  scope: SkillScope;
  source: SkillSourceId;
  /** Absolute folder to scan. */
  dir: string;
  /** What a person sees in a sentence: `~/.claude/skills`, `.claude/skills`, … */
  display: string;
}

export interface SkillCandidate {
  scope: SkillScope;
  source: SkillSourceId;
  /** Real path of the skill folder. */
  dir: string;
  /** Path inside the source root, `/`-separated. */
  relative: string;
  /** Derived command name (S-A11). */
  command: string;
  /** The source's own name field, or the folder name (S-A13). */
  sourceName: string;
  frontmatter: SkillFrontmatter;
  body: string;
  /** Shell blocks in the body, for the import card's line (phase 2). */
  shellCount: number;
  /** Sum of copied file sizes in bytes. */
  bytes: number;
}

export interface SkillRefusal {
  /** The folder or command the sentence names. */
  name: string;
  sentence: string;
}

export interface SourceScan {
  def: SkillSourceDef;
  present: boolean;
  candidates: SkillCandidate[];
  refused: SkillRefusal[];
  skipped: SkillRefusal[];
  /** sha256:… over the sorted command names (S-E7). */
  setHash: string;
}

/** The first-8-hex SHA-1 of a root, the key runs already use (S-E3). */
export function skillProjectKey(root: string): string {
  return createHash('sha1').update(root).digest('hex').slice(0, 8);
}

/** The `~` the six sources name. `homeDir` is a test seam. */
export function userHome(homeDir?: string): string {
  return homeDir !== undefined && homeDir.length > 0 ? homeDir : homedir();
}

/**
 * The six sources (S-D1), in precedence order (S-D3). A home source is
 * `~/.claude/skills`; the project sources sit under the workspace root.
 */
export function skillSources(root: string, homeDir?: string): SkillSourceDef[] {
  const home = userHome(homeDir);
  return [
    { scope: 'home', source: 'claude', dir: join(home, '.claude', 'skills'), display: '~/.claude/skills' },
    { scope: 'home', source: 'agents', dir: join(home, '.agents', 'skills'), display: '~/.agents/skills' },
    { scope: 'project', source: 'claude', dir: join(root, '.claude', 'skills'), display: '.claude/skills' },
    { scope: 'project', source: 'agents', dir: join(root, '.agents', 'skills'), display: '.agents/skills' },
    { scope: 'project', source: 'github', dir: join(root, '.github', 'skills'), display: '.github/skills' },
    { scope: 'project', source: 'gemini', dir: join(root, '.gemini', 'skills'), display: '.gemini/skills' },
  ];
}

/** The source-order rank used for bare-name precedence (S-D3). */
export function sourceRank(scope: SkillScope, source: SkillSourceId): number {
  const index = skillSources('/', '/').findIndex((s) => s.scope === scope && s.source === source);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

/** `sha256:` over the sorted command names — the set hash of S-E7. */
export function setHashOf(commands: readonly string[]): string {
  const sorted = [...commands].sort();
  const digest = createHash('sha256').update(sorted.join('\n'), 'utf8').digest('hex');
  return `sha256:${digest}`;
}

/** `true` when `child` resolves inside `parent` (or equals it). */
function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function slash(path: string): string {
  return path.split(sep).join('/');
}

/** File entries that the copy skips (S-I4.6), and therefore the size does too. */
export function skippedEntry(name: string): boolean {
  return name === '.git' || name === '.DS_Store' || name === 'Thumbs.db';
}

/**
 * The folder's file list and total bytes, and whether it holds a symlink that
 * leaves the folder (S-D5.5). `.git` and OS junk are skipped, as the copy does.
 */
async function folderFacts(
  dir: string,
): Promise<{ bytes: number; files: string[]; escapes: boolean }> {
  let bytes = 0;
  const files: string[] = [];
  let escapes = false;
  const rootReal = await realpath(dir);
  const seen = new Set<string>([rootReal]);

  async function walk(current: string, rel: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (skippedEntry(entry.name)) continue;
      const abs = join(current, entry.name);
      const relPath = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        let target: string;
        try {
          target = await realpath(abs);
        } catch {
          escapes = true;
          continue;
        }
        if (!inside(rootReal, target)) {
          escapes = true;
          continue;
        }
        const info = await stat(abs);
        if (info.isDirectory()) {
          if (seen.has(target)) continue;
          seen.add(target);
          await walk(abs, relPath);
        } else {
          bytes += info.size;
          files.push(relPath);
        }
        continue;
      }
      if (entry.isDirectory()) {
        const realDir = await realpath(abs);
        if (seen.has(realDir)) continue;
        seen.add(realDir);
        await walk(abs, relPath);
        continue;
      }
      if (entry.isFile()) {
        const info = await stat(abs);
        bytes += info.size;
        files.push(relPath);
      }
    }
  }

  await walk(dir, '');
  return { bytes, files, escapes };
}

/**
 * Scan one source (S-D2). A missing root is skipped silently; an unreadable
 * entry is reported, never thrown (S-D8).
 */
export async function scanSource(def: SkillSourceDef): Promise<SourceScan> {
  const empty: SourceScan = {
    def,
    present: false,
    candidates: [],
    refused: [],
    skipped: [],
    setHash: setHashOf([]),
  };
  let root: string;
  try {
    root = await realpath(def.dir);
    const info = await stat(root);
    if (!info.isDirectory()) return empty;
  } catch {
    return empty;
  }

  const candidates: SkillCandidate[] = [];
  const refused: SkillRefusal[] = [];
  const skipped: SkillRefusal[] = [];
  const visited = new Set<string>();

  async function descend(dir: string, rel: string, depth: number): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      refused.push({
        name: rel.length === 0 ? slash(dir) : rel,
        sentence: `Not imported: ${rel.length === 0 ? slash(dir) : rel} cannot be read.`,
      });
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const abs = join(dir, entry.name);
      const relPath = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
      let isDir = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try {
          const target = await realpath(abs);
          if (!inside(root, target)) {
            refused.push({
              name: relPath,
              sentence: `Not imported: ${relPath} points outside ${def.display}.`,
            });
            continue;
          }
          isDir = (await stat(abs)).isDirectory();
        } catch {
          refused.push({
            name: relPath,
            sentence: `Not imported: ${relPath} points outside ${def.display}.`,
          });
          continue;
        }
      }
      if (!isDir) continue;

      let real: string;
      try {
        real = await realpath(abs);
      } catch {
        continue;
      }
      const hasSkill = await fileExists(join(abs, SKILL_FILE));
      if (hasSkill) {
        // S-D5.3/S-D5.4: a real path imports once, however many links reach it.
        if (visited.has(real)) continue;
        visited.add(real);
        await inspectSkill(abs, real, relPath);
        continue;
      }
      if (depth < 3) await descend(abs, relPath, depth + 1);
    }
  }

  async function inspectSkill(dir: string, real: string, relPath: string): Promise<void> {
    const folder = relPath.slice(relPath.lastIndexOf('/') + 1);
    const mdPath = join(dir, SKILL_FILE);
    try {
      const info = await stat(mdPath);
      if (info.size > SKILL_MD_MAX_BYTES) {
        refused.push({
          name: folder,
          sentence: `Not imported: ${folder}/SKILL.md is larger than 1 MB.`,
        });
        return;
      }
      const facts = await folderFacts(dir);
      if (facts.escapes) {
        refused.push({
          name: folder,
          sentence: `Not imported: ${folder} holds a link outside its folder.`,
        });
        return;
      }
      if (facts.bytes > SKILL_FOLDER_MAX_BYTES) {
        refused.push({
          name: folder,
          sentence: `Not imported: ${folder} holds more than 16 MB of files.`,
        });
        return;
      }
      const raw = await readFile(mdPath);
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
      } catch {
        refused.push({
          name: folder,
          sentence: `Not imported: ${folder}/SKILL.md is not UTF-8 text.`,
        });
        return;
      }
      const parsed = parseSkillFile(text, folder);
      if (!parsed.ok) {
        const sentence =
          parsed.reason === 'empty'
            ? `Not imported: ${folder}/SKILL.md is empty.`
            : parsed.reason === 'name'
              ? `Not imported: ${folder} has no name Plato can use.`
              : `Not imported: ${folder} has a header Plato cannot read.`;
        refused.push({ name: folder, sentence });
        return;
      }
      const command = commandOf(parsed.skill.frontmatter, folder);
      // Phase 2 (D49gd): shell blocks no longer refuse the skill. The body is
      // copied byte for byte; the count feeds the card's one-line note.
      candidates.push({
        scope: def.scope,
        source: def.source,
        dir: real,
        relative: relPath,
        command,
        sourceName: parsed.skill.frontmatter.name ?? folder,
        frontmatter: parsed.skill.frontmatter,
        body: parsed.skill.body,
        shellCount: collectShellCommands(parsed.skill.body).length,
        bytes: facts.bytes,
      });
    } catch {
      refused.push({
        name: folder,
        sentence: `Not imported: ${folder} cannot be read.`,
      });
    }
  }

  await descend(root, '', 1);

  // S-D2.5: sort by relative path; that order decides duplicates (S-A12).
  candidates.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0));
  const kept: SkillCandidate[] = [];
  const used = new Set<string>();
  for (const candidate of candidates) {
    if (used.has(candidate.command)) {
      skipped.push({
        name: candidate.command,
        sentence: `Skipped: another skill in this folder uses the name ${candidate.command}.`,
      });
      continue;
    }
    used.add(candidate.command);
    kept.push(candidate);
  }

  return {
    def,
    present: true,
    candidates: kept,
    refused,
    skipped,
    setHash: setHashOf(kept.map((c) => c.command)),
  };
}

function commandOf(frontmatter: SkillFrontmatter, folder: string): string {
  // parseSkillFile already proved this is non-empty.
  return deriveCommandName(frontmatter.name ?? folder);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}
