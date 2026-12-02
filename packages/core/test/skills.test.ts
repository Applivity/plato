import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deriveCommandName,
  ignoredFieldsNote,
  parseSkillFile,
  shellBlocks,
} from '../src/skills/format.js';
import {
  scanSource,
  skillSources,
  type SkillSourceDef,
} from '../src/skills/discover.js';
import { copySkill, listCopies, readOrigin, removeCopy } from '../src/skills/store.js';
import {
  decisionOf,
  emptyLedger,
  isSkillEnabled,
  readLedger,
  recordDecline,
  recordImport,
  recordOffer,
  shouldOffer,
  setSkillEnabled,
  writeLedger,
} from '../src/skills/state.js';
import {
  importSource,
  loadSkills,
  removeSkillSource,
  type SkillLoaderInput,
} from '../src/skills/load.js';
import {
  assignNames,
  buildListing,
  listingOverflowSentence,
  menuRows,
  userInvocableMessage,
  type SkillRecord,
} from '../src/skills/registry.js';
import {
  SKILL_BODY_MAX_CHARS,
  SkillRuntime,
  skillToolDeclaration,
} from '../src/skills/tool.js';
import { decide, decideWithArgs } from '../src/runtime/modes.js';

/**
 * The skills module (S-A..S-I), 2026-12-02. Every refusal sentence is asserted
 * verbatim; the store test hashes the copied files and compares the bytes.
 */

let base = '';

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'plato-skills-'));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

function skillText(front: string, body: string): string {
  return `---\n${front}\n---\n${body}`;
}

async function writeSkill(root: string, rel: string, text: string | Buffer): Promise<void> {
  await mkdir(join(root, rel), { recursive: true });
  await writeFile(join(root, rel, 'SKILL.md'), text);
}

function projectDef(root: string): SkillSourceDef {
  return skillSources(root, join(base, 'home')).find(
    (d) => d.scope === 'project' && d.source === 'claude',
  )!;
}

function homeDef(root: string): SkillSourceDef {
  return skillSources(root, join(base, 'home')).find(
    (d) => d.scope === 'home' && d.source === 'claude',
  )!;
}

function record(overrides: Partial<SkillRecord>): SkillRecord {
  return {
    command: 'demo',
    sourceName: 'demo',
    source: 'claude',
    scope: 'home',
    folder: 'demo',
    dir: '/tmp/demo',
    sourcePath: '/tmp/src/demo',
    sourceRelative: 'demo',
    description: 'A demo skill.',
    argumentsList: [],
    disableModelInvocation: false,
    userInvocable: true,
    body: 'Do the thing.',
    ignored: [],
    enabled: true,
    ...overrides,
  };
}

function loaderInput(root: string): SkillLoaderInput {
  return {
    root,
    hostId: 'cli',
    hostVersion: '0.5.16',
    homeDir: join(base, 'home'),
    platoHome: join(base, 'plato'),
  };
}

describe('the skill file format (S-A)', () => {
  it('reads plain frontmatter and keeps the body', () => {
    const parsed = parseSkillFile(
      skillText('name: grill-me\ndescription: A relentless interview.', 'Body line\n'),
      'folder',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.frontmatter.name).toBe('grill-me');
    expect(parsed.skill.frontmatter.description).toBe('A relentless interview.');
    expect(parsed.skill.body).toBe('Body line\n');
  });

  it('reads single- and double-quoted scalars', () => {
    const single = parseSkillFile(skillText("description: 'It''s fine'", 'body'), 'f');
    expect(single.ok && single.skill.frontmatter.description).toBe("It's fine");
    const double = parseSkillFile(skillText('description: "say \\"hi\\""', 'body'), 'f');
    expect(double.ok && double.skill.frontmatter.description).toBe('say "hi"');
  });

  it('folds > and keeps the literal and chomp forms of | (S-A7)', () => {
    const folded = parseSkillFile(skillText('description: >\n  one\n  two', 'body'), 'f');
    expect(folded.ok && folded.skill.frontmatter.description).toBe('one two\n');
    const literal = parseSkillFile(skillText('description: |\n  line1\n  line2', 'body'), 'f');
    expect(literal.ok && literal.skill.frontmatter.description).toBe('line1\nline2\n');
    const stripped = parseSkillFile(skillText('description: |-\n  line1\n  line2', 'body'), 'f');
    expect(stripped.ok && stripped.skill.frontmatter.description).toBe('line1\nline2');
  });

  it('preserves nested maps and lists without interpreting them (S-A7)', () => {
    // Four real awesome-copilot skills needed these forms; each is valid YAML.
    const nestedList = parseSkillFile(
      skillText('name: n1\nmetadata:\n  version: "1.3"\n  enhancements:\n    - one\n    - two', 'body'),
      'f',
    );
    expect(nestedList.ok && nestedList.skill.frontmatter.name).toBe('n1');
    expect(nestedList.ok && nestedList.skill.frontmatter.metadata).toBeDefined();

    const listOfMaps = parseSkillFile(
      skillText('name: n2\nauthors:\n  - name: A\n    github: B\n  - name: C', 'body'),
      'f',
    );
    expect(listOfMaps.ok && listOfMaps.skill.frontmatter.name).toBe('n2');

    const deep = parseSkillFile(
      skillText('name: n3\nmetadata:\n  requires:\n    bins:\n      - uv\n    env:\n      - KEY', 'body'),
      'f',
    );
    expect(deep.ok && deep.skill.frontmatter.name).toBe('n3');

    const comments = parseSkillFile(
      skillText('name: n4\nmetadata:\n  version: 1.5.6\n  # NOTE: bump all\n  author: A', 'body'),
      'f',
    );
    expect(comments.ok && comments.skill.frontmatter.name).toBe('n4');

    const emoji = parseSkillFile(skillText('name: n5\nmetadata:\n  emoji: 🍌', 'body'), 'f');
    expect(emoji.ok && emoji.skill.frontmatter.name).toBe('n5');
  });

  it('still refuses a collection where a scalar field belongs (S-A8)', () => {
    expect(parseSkillFile(skillText('name:\n  first: x', 'body'), 'f')).toEqual({
      ok: false,
      reason: 'header',
    });
    expect(parseSkillFile(skillText('arguments:\n  issue: x', 'body'), 'f')).toEqual({
      ok: false,
      reason: 'header',
    });
  });

  it('reads a flow list and a block list for arguments (S-A7/S-B8)', () => {
    const flow = parseSkillFile(skillText('arguments: [issue, branch]', 'body'), 'f');
    expect(flow.ok && flow.skill.frontmatter.argumentsList).toEqual(['issue', 'branch']);
    const block = parseSkillFile(skillText('arguments:\n  - issue\n  - branch', 'body'), 'f');
    expect(block.ok && block.skill.frontmatter.argumentsList).toEqual(['issue', 'branch']);
  });

  it('tolerates a BOM and leading blank lines (S-A5)', () => {
    const parsed = parseSkillFile('﻿\n  \n---\nname: bom\n---\nbody\n', 'folder');
    expect(parsed.ok && parsed.skill.frontmatter.name).toBe('bom');
  });

  it('treats a file with no frontmatter as the body (S-A6)', () => {
    const parsed = parseSkillFile('First line\nSecond line\n', 'my-folder');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.hasFrontmatter).toBe(false);
    expect(parsed.skill.body).toBe('First line\nSecond line\n');
    expect(deriveCommandName(parsed.skill.frontmatter.name ?? 'my-folder')).toBe('my-folder');
  });

  it('refuses a header it cannot read (S-A8)', () => {
    expect(parseSkillFile(skillText('name: "unclosed', 'body'), 'f')).toEqual({
      ok: false,
      reason: 'header',
    });
    expect(parseSkillFile(skillText('this is not yaml', 'body'), 'f')).toEqual({
      ok: false,
      reason: 'header',
    });
  });

  it('refuses an empty file and an unusable name (S-A9)', () => {
    expect(parseSkillFile('  \n\n', 'f')).toEqual({ ok: false, reason: 'empty' });
    expect(parseSkillFile(skillText('name: 日本語', 'body'), 'f')).toEqual({
      ok: false,
      reason: 'name',
    });
  });

  it('reads the booleans the documented way and preserves metadata (S-A2)', () => {
    const parsed = parseSkillFile(
      skillText('disable-model-invocation: yes\nuser-invocable: off\nmetadata:\n  owner: team', 'body'),
      'f',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.frontmatter.disableModelInvocation).toBe(true);
    expect(parsed.skill.frontmatter.userInvocable).toBe(false);
    // S-A7: metadata is PRESERVED, not interpreted; its content stays opaque.
    expect(JSON.stringify(parsed.skill.frontmatter.metadata)).toContain('owner: team');
  });

  it('names the ignored fields present, in one line (S-G5)', () => {
    const parsed = parseSkillFile(
      skillText('allowed-tools: Bash\nhooks: x\nmodel: sonnet', 'body'),
      'f',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.frontmatter.ignored).toEqual(['allowed-tools', 'hooks', 'model']);
    expect(ignoredFieldsNote(parsed.skill.frontmatter.ignored)).toBe(
      'Plato does not use allowed-tools, hooks or model in this skill yet.',
    );
    expect(ignoredFieldsNote(['allowed-tools'])).toBe(
      'Plato does not use allowed-tools in this skill yet.',
    );
    expect(ignoredFieldsNote(['allowed-tools', 'hooks'])).toBe(
      'Plato does not use allowed-tools or hooks in this skill yet.',
    );
    expect(ignoredFieldsNote([])).toBeNull();
  });

  it('finds only Claude-defined shell blocks, not code-span examples (S-G4)', () => {
    // An example inside an ordinary code span is not a command.
    expect(shellBlocks('Run `!ls` to see files.').inline).toEqual([]);
    // The real inline form is.
    expect(shellBlocks('Then !`ls` here.').inline).toEqual(['ls']);
    expect(shellBlocks('Then !` ` here.').inline).toEqual([]);
    // A fenced block that opens with ```! is a command.
    expect(shellBlocks('```!\nls -la\n```').fenced).toEqual(['ls -la']);
    // A triple-backtick fence is a code BLOCK, not a span. Claude finds the
    // inline command inside it (the command-development skill is one), so the
    // fence must not blank its contents.
    expect(shellBlocks('```\n!`ls`\n```').inline).toEqual(['ls']);
    expect(shellBlocks('```markdown\nFiles changed: !`git diff`\n```').inline).toEqual([
      'git diff',
    ]);
    // A span is matched within one line, so a stray backtick (PowerShell `n)
    // cannot swallow a real command on a later line.
    expect(shellBlocks('$x = "a`n b"\nThen !`ls` here.').inline).toEqual(['ls']);
    // `!` inside its own span is prose, not a command.
    expect(shellBlocks('Use `!` to force exact dimensions or `^` for minimum').inline).toEqual([]);
  });
});

describe('command names (S-A11..S-A13)', () => {
  it('lowercases, replaces runs and trims hyphens', () => {
    expect(deriveCommandName('Grill Me!')).toBe('grill-me');
    expect(deriveCommandName('  --A  B--  ')).toBe('a-b');
    expect(deriveCommandName('ÜBER')).toBe('ber');
    expect(deriveCommandName('!!!')).toBe('');
  });

  it('cuts to 64 characters and trims a hyphen at the cut', () => {
    expect(deriveCommandName('a'.repeat(70))).toHaveLength(64);
    expect(deriveCommandName(`${'a'.repeat(63)}-b`)).toBe('a'.repeat(63));
  });

  it('refuses the second duplicate in one source, sorted by relative path (S-A12)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(root, '.claude/skills'), 'a-first', skillText('name: same', 'body'));
    await writeSkill(join(root, '.claude/skills'), 'b-second', skillText('name: same', 'body'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates.map((c) => c.relative)).toEqual(['a-first']);
    expect(scan.skipped.map((s) => s.sentence)).toEqual([
      'Skipped: another skill in this folder uses the name same.',
    ]);
  });

  it('follows the frontmatter name, not the folder (S-A13)', async () => {
    const root = join(base, 'repo');
    await writeSkill(
      join(root, '.claude/skills'),
      'writing-rules',
      skillText('name: writing-hookify-rules', 'body'),
    );
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates[0]!.command).toBe('writing-hookify-rules');
  });
});

describe('discovery (S-D)', () => {
  it('scans all six sources', async () => {
    const root = join(base, 'repo');
    const home = join(base, 'home');
    await writeSkill(join(home, '.claude/skills'), 'home-claude', skillText('name: home-claude', 'b'));
    await writeSkill(join(home, '.agents/skills'), 'home-agents', skillText('name: home-agents', 'b'));
    await writeSkill(join(root, '.claude/skills'), 'proj-claude', skillText('name: proj-claude', 'b'));
    await writeSkill(join(root, '.agents/skills'), 'proj-agents', skillText('name: proj-agents', 'b'));
    await writeSkill(join(root, '.github/skills'), 'proj-github', skillText('name: proj-github', 'b'));
    await writeSkill(join(root, '.gemini/skills'), 'proj-gemini', skillText('name: proj-gemini', 'b'));
    const found: string[] = [];
    for (const def of skillSources(root, home)) {
      const scan = await scanSource(def);
      expect(scan.present).toBe(true);
      found.push(...scan.candidates.map((c) => c.command));
    }
    expect(found.sort()).toEqual([
      'home-agents',
      'home-claude',
      'proj-agents',
      'proj-claude',
      'proj-gemini',
      'proj-github',
    ]);
  });

  it('walks to depth 3 and no further (S-D2)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(root, '.claude/skills'), 'a/b/c', skillText('name: deep', 'b'));
    await writeSkill(join(root, '.claude/skills'), 'a/b/c/d/e', skillText('name: deeper', 'b'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates.map((c) => c.command)).toEqual(['deep']);
  });

  it('treats a folder with SKILL.md as a leaf (S-A2)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(root, '.claude/skills'), 'group', skillText('name: parent', 'b'));
    await writeSkill(join(root, '.claude/skills'), 'group/child', skillText('name: child', 'b'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates.map((c) => c.command)).toEqual(['parent']);
  });

  it('skips hidden entries', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(root, '.claude/skills'), '.hidden', skillText('name: hidden', 'b'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates).toEqual([]);
  });

  it('follows a symlink inside the root and imports it once (S-D5.3)', async () => {
    const root = join(base, 'repo');
    const skills = join(root, '.claude/skills');
    await writeSkill(skills, 'real', skillText('name: real', 'b'));
    await symlink(join(skills, 'real'), join(skills, 'linked'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates.map((c) => c.command)).toEqual(['real']);
  });

  it('refuses a symlink that leaves the root (S-D5.2)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(base, 'outside'), 'evil', skillText('name: evil', 'b'));
    const skills = join(root, '.claude/skills');
    await mkdir(skills, { recursive: true });
    await symlink(join(base, 'outside/evil'), join(skills, 'evil'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates).toEqual([]);
    expect(scan.refused.map((r) => r.sentence)).toContain(
      'Not imported: evil points outside .claude/skills.',
    );
  });

  it('refuses a skill folder holding a link outside its own folder (S-D5.5)', async () => {
    const root = join(base, 'repo');
    const skills = join(root, '.claude/skills');
    await writeSkill(skills, 'other', skillText('name: other', 'b'));
    await writeSkill(skills, 'linked-skill', skillText('name: linked-skill', 'b'));
    await symlink(join(skills, 'other'), join(skills, 'linked-skill/data'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates.map((c) => c.command)).toEqual(['other']);
    expect(scan.refused.map((r) => r.sentence)).toContain(
      'Not imported: linked-skill holds a link outside its folder.',
    );
  });

  it('does not loop on a cycle inside a skill folder (S-D5.4)', async () => {
    const root = join(base, 'repo');
    const skills = join(root, '.claude/skills');
    await writeSkill(skills, 'cycle', skillText('name: cycle', 'b'));
    await symlink(join(skills, 'cycle'), join(skills, 'cycle/self'));
    const scan = await scanSource(projectDef(root));
    expect(scan.candidates.map((c) => c.command)).toEqual(['cycle']);
  });

  it('refuses shell blocks, non-UTF-8 and oversized files with the pinned sentences (S-G5)', async () => {
    const root = join(base, 'repo');
    const skills = join(root, '.claude/skills');
    await writeSkill(skills, 'shell', skillText('name: shell', 'Run !`ls` now.'));
    await mkdir(join(skills, 'binary'), { recursive: true });
    await writeFile(join(skills, 'binary/SKILL.md'), Buffer.from([0xff, 0xfe, 0x00, 0x81]));
    await writeSkill(skills, 'empty', '');
    await mkdir(join(skills, 'large'), { recursive: true });
    await writeFile(join(skills, 'large/SKILL.md'), Buffer.alloc(1_048_577, 0x61));
    await mkdir(join(skills, 'huge'), { recursive: true });
    await writeFile(join(skills, 'huge/SKILL.md'), skillText('name: huge', 'b'));
    await mkdir(join(skills, 'huge/assets'), { recursive: true });
    await writeFile(join(skills, 'huge/assets/big.bin'), Buffer.alloc(16 * 1024 * 1024 + 1));
    await writeSkill(skills, 'header', '---\nname: "unclosed\n---\nbody');
    const scan = await scanSource(projectDef(root));
    const sentences = scan.refused.map((r) => r.sentence);
    expect(sentences).toContain(
      'Not imported: shell runs shell commands in its text, which Plato does not run yet.',
    );
    expect(sentences).toContain('Not imported: binary/SKILL.md is not UTF-8 text.');
    expect(sentences).toContain('Not imported: empty/SKILL.md is empty.');
    expect(sentences).toContain('Not imported: large/SKILL.md is larger than 1 MB.');
    expect(sentences).toContain('Not imported: huge holds more than 16 MB of files.');
    expect(sentences).toContain('Not imported: header has a header Plato cannot read.');
  });

  it('reports an unreadable folder without stopping the scan (S-D8)', async () => {
    const root = join(base, 'repo');
    const skills = join(root, '.claude/skills');
    await writeSkill(skills, 'good', skillText('name: good', 'b'));
    await writeSkill(skills, 'noread', skillText('name: noread', 'b'));
    const locked = join(skills, 'noread');
    await chmod(locked, 0o000);
    try {
      const scan = await scanSource(projectDef(root));
      expect(scan.candidates.map((c) => c.command)).toEqual(['good']);
      expect(scan.refused.map((r) => r.sentence)).toContain(
        'Not imported: noread cannot be read.',
      );
    } finally {
      await chmod(locked, 0o755);
    }
  });
});

describe('the copy store (S-I)', () => {
  it('copies byte-identically and records origin.json (S-0.1/S-I3)', async () => {
    const root = join(base, 'repo');
    const skills = join(root, '.claude/skills');
    const original = Buffer.from(
      '﻿---\r\nname: deploy\r\nallowed-tools: Bash\r\nhooks: pre\r\n---\r\nline 1\r\nline 2\r\n',
      'utf8',
    );
    await writeSkill(skills, 'deploy', original);
    const def = projectDef(root);
    const scan = await scanSource(def);
    const result = await copySkill({
      candidate: scan.candidates[0]!,
      sourceDef: def,
      skillsRoot: join(base, 'plato', 'skills'),
      ownsBare: true,
    });
    expect(result.folder).toBe('deploy');
    expect(await readFile(join(base, 'plato', 'skills', 'deploy', 'SKILL.md'))).toEqual(original);
    const originText = await readFile(join(base, 'plato', 'skills', 'deploy', 'origin.json'), 'utf8');
    const origin = JSON.parse(originText) as Record<string, unknown>;
    expect(origin).toMatchObject({
      schema: 1,
      command: 'deploy',
      name: 'deploy',
      source: 'claude',
      scope: 'project',
      sourcePath: '.claude/skills/deploy',
      sourceRelative: 'deploy',
    });
    expect(origin['ignored']).toEqual(['allowed-tools', 'hooks']);
    expect(String(origin['skillHash'])).toMatch(/^sha256:[0-9a-f]{64}$/);
    // A project record is committed: no absolute path, no user name.
    expect(originText).not.toContain(root);
    expect(originText).not.toContain(base);
  });

  it('keeps an absolute source path for a home copy (S-I3)', async () => {
    const home = join(base, 'home');
    const def = homeDef(join(base, 'repo'));
    await writeSkill(join(home, '.claude/skills'), 'grill-me', skillText('name: grill-me', 'b'));
    const scan = await scanSource(def);
    const result = await copySkill({
      candidate: scan.candidates[0]!,
      sourceDef: def,
      skillsRoot: join(base, 'plato', 'skills'),
      ownsBare: true,
    });
    // Home copies are machine-local, so the record keeps the real absolute path.
    expect(result.origin.sourcePath).toContain('.claude/skills/grill-me');
    expect(result.origin.sourcePath.startsWith('/')).toBe(true);
  });

  it('updates a copy in the same folder and rewrites the hash (S-E8)', async () => {
    const root = join(base, 'repo');
    const def = projectDef(root);
    const store = join(base, 'plato', 'skills');
    await writeSkill(join(root, '.claude/skills'), 'demo', skillText('name: demo', 'first'));
    const first = await copySkill({
      candidate: (await scanSource(def)).candidates[0]!,
      sourceDef: def,
      skillsRoot: store,
      ownsBare: true,
    });
    await writeSkill(join(root, '.claude/skills'), 'demo', skillText('name: demo', 'second'));
    const second = await copySkill({
      candidate: (await scanSource(def)).candidates[0]!,
      sourceDef: def,
      skillsRoot: store,
      ownsBare: true,
    });
    expect(second.folder).toBe(first.folder);
    expect(second.replaced).toBe(true);
    expect(await readFile(join(store, 'demo', 'SKILL.md'), 'utf8')).toContain('second');
    expect(second.origin.skillHash).not.toBe(first.origin.skillHash);
  });

  it('suffixes a folder that belongs to another source (S-I2)', async () => {
    const root = join(base, 'repo');
    const store = join(base, 'plato', 'skills');
    await writeSkill(join(base, 'home', '.claude/skills'), 'deploy', skillText('name: deploy', 'h'));
    await writeSkill(join(root, '.claude/skills'), 'deploy', skillText('name: deploy', 'p'));
    const homeScan = await scanSource(homeDef(root));
    await copySkill({
      candidate: homeScan.candidates[0]!,
      sourceDef: homeDef(root),
      skillsRoot: store,
      ownsBare: true,
    });
    const projectScan = await scanSource(projectDef(root));
    const second = await copySkill({
      candidate: projectScan.candidates[0]!,
      sourceDef: projectDef(root),
      skillsRoot: store,
      ownsBare: true,
    });
    expect(second.folder).toBe('deploy-2');
  });

  it('removes only a folder with origin.json inside the root (S-E10)', async () => {
    const root = join(base, 'repo');
    const store = join(base, 'plato', 'skills');
    await writeSkill(join(root, '.claude/skills'), 'demo', skillText('name: demo', 'b'));
    const def = projectDef(root);
    await copySkill({
      candidate: (await scanSource(def)).candidates[0]!,
      sourceDef: def,
      skillsRoot: store,
      ownsBare: true,
    });
    await mkdir(join(store, 'stray'), { recursive: true });
    expect(await removeCopy(store, 'stray')).toBe(false);
    expect(await removeCopy(store, 'demo')).toBe(true);
    expect((await listCopies(store)).length).toBe(0);
  });

  it('a refused skill leaves no folder at all (S-0.3)', async () => {
    const root = join(base, 'repo');
    await writeSkill(
      join(root, '.claude/skills'),
      'shell',
      skillText('name: shell', '```!\nrm -rf /\n```'),
    );
    const summary = await importSource(loaderInput(root), { scope: 'project', source: 'claude' });
    expect(summary.imported).toBe(0);
    expect(summary.refused).toBe(1);
    expect(summary.refusals).toContain(
      'Not imported: shell runs shell commands in its text, which Plato does not run yet.',
    );
    await expect(readdir(join(base, 'plato', 'skills'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('the consent ledger (S-E)', () => {
  const args = {
    scope: 'project' as const,
    source: 'claude' as const,
    projectKey: 'a1b2c3d4',
    root: '/repo',
    setHash: 'sha256:one',
    skillCount: 2,
  };

  it('starts not-asked and offers on the first launch', () => {
    expect(decisionOf(undefined)).toBe('not-asked');
    expect(
      shouldOffer({ state: undefined, hostId: 'cli', hostVersion: '0.5.16', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(true);
  });

  it('does not re-offer on the same version after a dismissal (S-H2)', () => {
    const ledger = emptyLedger();
    recordOffer(ledger, { ...args, hostId: 'cli', hostVersion: '0.5.16' });
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    expect(state.offeredAt).toBeDefined();
    expect(decisionOf(state)).toBe('not-asked');
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '0.5.16', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(false);
  });

  it('re-offers an unanswered source when that host version changes, once (S-E2)', () => {
    const ledger = emptyLedger();
    recordOffer(ledger, { ...args, hostId: 'cli', hostVersion: '0.5.16' });
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '0.5.17', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(true);
    recordOffer(ledger, { ...args, hostId: 'cli', hostVersion: '0.5.17' });
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '0.5.17', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(false);
  });

  it('a switch from cli to editor is not a version change (S-E3b)', () => {
    const ledger = emptyLedger();
    recordOffer(ledger, { ...args, hostId: 'cli', hostVersion: '0.5.16' });
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    expect(
      shouldOffer({ state, hostId: 'editor', hostVersion: '0.31.18', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(false);
  });

  it('a host with no lastVersion entry does not trigger a re-offer (S-E3b)', () => {
    const ledger = emptyLedger();
    recordOffer(ledger, { ...args, hostId: 'cli', hostVersion: '0.5.16' });
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    delete state.lastVersion;
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '9.9.9', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(false);
  });

  it('a declined source ignores a version change and returns only on a set change (S-E2)', () => {
    const ledger = emptyLedger();
    recordDecline(ledger, args);
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    expect(decisionOf(state)).toBe('declined');
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '9.9.9', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(false);
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '9.9.9', setHash: 'sha256:two', skillCount: 3 }),
    ).toBe(true);
  });

  it('an imported source is never re-offered (S-E2)', () => {
    const ledger = emptyLedger();
    recordImport(ledger, args);
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '9.9.9', setHash: 'sha256:other', skillCount: 9 }),
    ).toBe(false);
  });

  it('an ignored offer returns after /skills was opened (S-H1)', () => {
    const ledger = emptyLedger();
    recordOffer(ledger, { ...args, hostId: 'cli', hostVersion: '0.5.16', at: '2026-12-02T10:00:00.000Z' });
    const state = ledger.projects['a1b2c3d4']!.sources['claude']!;
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '0.5.16', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(false);
    state.openedAt = '2026-12-02T10:05:00.000Z';
    expect(
      shouldOffer({ state, hostId: 'cli', hostVersion: '0.5.16', setHash: 'sha256:one', skillCount: 2 }),
    ).toBe(true);
  });

  it('persists a decision, an enable flag and survives a corrupt file (S-I5)', async () => {
    const platoHome = join(base, 'plato');
    const ledger = emptyLedger();
    recordImport(ledger, args);
    setSkillEnabled(ledger, { ...args, command: 'demo', enabled: false });
    await writeLedger(platoHome, ledger);
    const read = await readLedger(platoHome);
    const state = read.projects['a1b2c3d4']!.sources['claude']!;
    expect(isSkillEnabled(state, 'demo')).toBe(false);
    expect(isSkillEnabled(state, 'other')).toBe(true);

    await writeFile(join(platoHome, 'skills-state.json'), '{not json');
    expect(await readLedger(platoHome)).toEqual(emptyLedger());
    const names = await readdir(platoHome);
    expect(names.some((n) => n.startsWith('skills-state.json.corrupt-'))).toBe(true);
  });
});

describe('the loader, menu and listing (S-C8..S-C10, S-F)', () => {
  it('treats the first source in S-D3 order as the bare name owner (S-F2)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(base, 'home', '.claude/skills'), 'deploy', skillText('name: deploy', 'h'));
    await writeSkill(join(root, '.claude/skills'), 'deploy', skillText('name: deploy', 'p'));
    const input = loaderInput(root);
    await importSource(input, { scope: 'home', source: 'claude' });
    await importSource(input, { scope: 'project', source: 'claude' });
    const catalog = await loadSkills(input);
    const names = catalog.skills.map((s) => `${s.typed}:${s.scope}`).sort();
    expect(names).toEqual(['deploy:home', 'project-claude:deploy:project']);
    expect(catalog.menu.find((r) => r.name === 'project-claude:deploy')?.tag).toBe(
      'claude · this project',
    );
  });

  it('lets a built-in command win the bare name (S-D4)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(root, '.claude/skills'), 'model', skillText('name: model', 'b'));
    const input = { ...loaderInput(root), builtins: ['model'] };
    await importSource(input, { scope: 'project', source: 'claude' });
    const catalog = await loadSkills(input);
    expect(catalog.skills[0]!.typed).toBe('project-claude:model');
  });

  it('hides user-invocable: false from the menu but keeps it loadable (S-C5)', async () => {
    const root = join(base, 'repo');
    await writeSkill(
      join(root, '.claude/skills'),
      'hidden',
      skillText('name: hidden\nuser-invocable: false', 'For the model.'),
    );
    const input = loaderInput(root);
    await importSource(input, { scope: 'project', source: 'claude' });
    const catalog = await loadSkills(input);
    expect(catalog.menu).toEqual([]);
    expect(catalog.listing.section).toContain('- hidden — For the model.');
  });

  it('offers at most one source per launch and records the offer (S-H1)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(base, 'home', '.claude/skills'), 'home-one', skillText('name: home-one', 'b'));
    await writeSkill(join(root, '.claude/skills'), 'proj-one', skillText('name: proj-one', 'b'));
    const input = loaderInput(root);
    const first = await loadSkills(input);
    // S-H1: the launch asks about ONE source, the first in S-D3 order, even
    // when more than one is eligible.
    expect(first.offer?.scope).toBe('home');
    expect(first.offer?.source).toBe('claude');

    const { markOfferShown } = await import('../src/skills/load.js');
    await markOfferShown(input, { scope: 'home', source: 'claude' });
    const second = await loadSkills(input);
    // The home question is not asked again on the same version; the project
    // source is next in the queue.
    expect(second.offer?.scope).toBe('project');
  });

  it('reports the overflow sentence when the listing cap cuts skills (S-F5)', () => {
    const skills = Array.from({ length: 200 }, (_, i) =>
      record({ command: `s${i}`, folder: `s${i}`, description: 'd'.repeat(100) }),
    );
    const listing = buildListing(assignNames(skills));
    expect(listing.overflow).toBeGreaterThan(0);
    expect(listingOverflowSentence(listing.overflow)).toBe(
      `${listing.overflow} skills are not offered to the model because the list is full.`,
    );
  });

  it('shows the page notice verbatim (S-G5)', async () => {
    const catalog = await loadSkills(loaderInput(join(base, 'repo')));
    expect(catalog.pageNotice).toBe(
      "A skill's text is instructions to the model. Plato still asks before it changes files or runs commands.",
    );
  });

  it('reports a corrupt ledger with the page sentence (S-I5)', async () => {
    const root = join(base, 'repo');
    await mkdir(join(base, 'plato'), { recursive: true });
    await writeFile(join(base, 'plato', 'skills-state.json'), '{bad json');
    const catalog = await loadSkills(loaderInput(root));
    expect(catalog.ledgerCorrupt).toBe(true);
    expect(catalog.ledgerCorruptMessage).toBe(
      'The skills list could not be read, so the import questions will be asked again.',
    );
  });

  it('gives the user-invocable: false sentence (S-C5)', () => {
    expect(userInvocableMessage('private-skill')).toBe(
      '"private-skill" is for the model to use, not a command you can type. Ask for it in your message.',
    );
  });

  it('Remove all deletes every copy and declines the source (S-E10)', async () => {
    const root = join(base, 'repo');
    await writeSkill(join(root, '.claude/skills'), 'one', skillText('name: one', 'b'));
    await writeSkill(join(root, '.claude/skills'), 'two', skillText('name: two', 'b'));
    const input = loaderInput(root);
    await importSource(input, { scope: 'project', source: 'claude' });
    expect(await removeSkillSource(input, { scope: 'project', source: 'claude' })).toBe(2);
    expect((await listCopies(join(base, 'plato', 'skills'))).length).toBe(0);
    const ledger = await readLedger(join(base, 'plato'));
    expect(decisionOf(ledger.projects[projectKey(root)]!.sources['claude'])).toBe('declined');
  });
});

function projectKey(root: string): string {
  return createHash('sha1').update(root).digest('hex').slice(0, 8);
}

describe('the skill tool (S-C)', () => {
  function runtime(overrides: Partial<SkillRecord>[] = [], opts: { remainingTokens?: () => number | undefined } = {}) {
    const skills = overrides.length > 0
      ? overrides.map((o) => record(o))
      : [record({ command: 'demo', folder: 'demo' })];
    const run = new SkillRuntime({
      skills: assignNames(skills),
      projectDir: '/work/repo',
      ...opts,
    });
    run.beginRun();
    run.beginTurn();
    return run;
  }

  it('declares the pinned contract (S-C1)', () => {
    const tool = skillToolDeclaration();
    expect(tool.name).toBe('skill');
    expect(tool.description).toBe(
      "Load a skill's instructions by name. The skills you may load are listed in the Skills section of your instructions. Pass the skill's arguments in args; Plato fills them into the skill's text the same way a person's /name line does.",
    );
    expect(tool.parameters).toEqual({
      type: 'object',
      properties: { name: { type: 'string' }, args: { type: 'string' } },
      required: ['name'],
    });
  });

  it('returns the S-C7 text and the expanded body', () => {
    const r = runtime([{ command: 'demo', folder: 'demo', body: 'Do $0.' }]);
    const out = r.load({ name: 'demo', args: 'it' });
    expect(out.ok).toBe(true);
    expect(out.output).toBe(
      'Base directory for this skill: /tmp/demo\nImported from: /tmp/src/demo\n\nDo it.',
    );
  });

  it('says Unknown skill and suggests the one close name (S-C4)', () => {
    const r = runtime([{ command: 'deploy', folder: 'deploy' }]);
    expect(r.load({ name: 'deploi' }).output).toBe('Unknown skill: deploi Did you mean deploy?');
    expect(r.load({ name: 'zzzzzz' }).output).toBe('Unknown skill: zzzzzz');
  });

  it('refuses a disable-model-invocation skill with the pinned sentence (S-C5)', () => {
    const r = runtime([{ command: 'secret', folder: 'secret', disableModelInvocation: true }]);
    expect(r.load({ name: 'secret' }).output).toBe(
      'Skill secret cannot be used with the skill tool due to disable-model-invocation. ' +
        'The person can run /secret themselves. Do not replicate this skill\'s workflow by ' +
        'other means — it is reserved for explicit user invocation.',
    );
  });

  it('refuses the same skill with the same args twice in one turn (S-C6.1)', () => {
    const r = runtime();
    expect(r.load({ name: 'demo', args: 'x' }).ok).toBe(true);
    expect(r.load({ name: 'demo', args: 'x' }).output).toBe(
      'Skill "demo" is already loaded in this turn. Continue with it.',
    );
    // A different argument is a different load.
    expect(r.load({ name: 'demo', args: 'y' }).ok).toBe(true);
  });

  it('allows 3 model loads in a turn and refuses the fourth (S-C6.2)', () => {
    const r = runtime([
      { command: 'a', folder: 'a' },
      { command: 'b', folder: 'b' },
      { command: 'c', folder: 'c' },
      { command: 'd', folder: 'd' },
    ]);
    expect(r.load({ name: 'a' }).ok).toBe(true);
    expect(r.load({ name: 'b' }).ok).toBe(true);
    expect(r.load({ name: 'c' }).ok).toBe(true);
    expect(r.load({ name: 'd' }).output).toBe(
      'This turn has loaded 3 skills. Continue with what you have.',
    );
  });

  it('allows 6 loads in a run, counting the person\'s initial skill (S-C6.3)', () => {
    const commands = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const r = runtime(commands.map((command) => ({ command, folder: command })));
    r.beginRun({ name: 'a' });
    r.beginTurn();
    // The initial skill with the same args is a duplicate in the first turn.
    expect(r.load({ name: 'a' }).output).toContain('is already loaded in this turn');
    for (const command of ['b', 'c', 'd', 'e', 'f']) {
      r.beginTurn();
      expect(r.load({ name: command }).ok).toBe(true);
    }
    r.beginTurn();
    expect(r.load({ name: 'g' }).output).toBe(
      'This run has loaded 6 skills. Continue with what you have.',
    );
  });

  it('refuses a body over 128,000 characters and accepts 127,999 (S-C6.4)', () => {
    const long = runtime([{ command: 'long', folder: 'long', body: 'x'.repeat(SKILL_BODY_MAX_CHARS + 1) }]);
    expect(long.load({ name: 'long' }).output).toBe(
      `Skill "long" is too long to load (${SKILL_BODY_MAX_CHARS + 1} characters).`,
    );
    const edge = runtime([{ command: 'edge', folder: 'edge', body: 'x'.repeat(127_999) }]);
    expect(edge.load({ name: 'edge' }).ok).toBe(true);
  });

  it('refuses a skill that does not fit the remaining context (S-C6.5)', () => {
    const r = runtime([{ command: 'big', folder: 'big', body: 'x'.repeat(400) }], {
      remainingTokens: () => 50,
    });
    expect(r.load({ name: 'big' }).output).toBe(
      'Skill "big" does not fit in the context that is left.',
    );
  });

  it('is allowed in plan, edit and auto (S-C3)', () => {
    for (const mode of ['plan', 'edit', 'auto'] as const) {
      expect(decide('skill', mode)).toBe('allow');
      expect(decideWithArgs('skill', mode, { name: 'demo' })).toBe('allow');
    }
  });

  it('offers the tool only when a loadable skill exists (S-C2)', async () => {
    const { toolDeclarations } = await import('../src/tools/schemas.js');
    expect(toolDeclarations({ skills: false }).some((t) => t.name === 'skill')).toBe(false);
    expect(toolDeclarations({ skills: true }).some((t) => t.name === 'skill')).toBe(true);
  });

  it('does not list a disabled skill but still refuses it as unknown (S-C9/S-E11)', () => {
    const r = runtime([{ command: 'off', folder: 'off', enabled: false }]);
    expect(r.hasModelInvocable()).toBe(false);
    expect(r.load({ name: 'off' }).output).toBe('Unknown skill: off');
    // S-E11: absent from the menu as well.
    expect(menuRows(assignNames([record({ command: 'off', folder: 'off', enabled: false })]))).toEqual([]);
  });
});

describe('the listing cut, measured (S-F5)', () => {
  it('keeps the section at or below 12,000 characters with 471 skills', () => {
    const skills = Array.from({ length: 471 }, (_, i) =>
      record({ command: `skill-${i}`, folder: `skill-${i}`, description: 'd'.repeat(120) }),
    );
    const listing = buildListing(assignNames(skills));
    expect(listing.section.length).toBeLessThanOrEqual(12_000);
    expect(listing.overflow).toBeGreaterThan(0);
  });
});

describe('hashes (S-E7)', () => {
  it('computes the skill hash over sorted path and sha256 pairs', async () => {
    const root = join(base, 'repo');
    const def = projectDef(root);
    await writeSkill(join(root, '.claude/skills'), 'demo', skillText('name: demo', 'b'));
    const scan = await scanSource(def);
    const store = join(base, 'plato', 'skills');
    const result = await copySkill({
      candidate: scan.candidates[0]!,
      sourceDef: def,
      skillsRoot: store,
      ownsBare: true,
    });
    const expected = createHash('sha256')
      .update(
        result.origin.files
          .map((f) => `${f.path}\0${f.sha256}`)
          .join('\n'),
        'utf8',
      )
      .digest('hex');
    expect(result.origin.skillHash).toBe(`sha256:${expected}`);
    const origin = await readOrigin(join(store, 'demo'));
    expect(origin?.skillHash).toBe(result.origin.skillHash);
  });
});
