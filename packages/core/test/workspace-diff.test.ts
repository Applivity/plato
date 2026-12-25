import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EVIDENCE_DIFF_MAX_CHARS } from '../src/runtime/observer.js';
import {
  createWorkspaceDiffReader,
  readWorkspaceDiff,
} from '../src/runtime/workspace-diff.js';

const dirs: string[] = [];
const hasGit = spawnSync('git', ['--version']).status === 0;

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

function initRepo(dir: string): void {
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('readWorkspaceDiff (D49hh)', () => {
  it.skipIf(!hasGit)('returns the tracked working-tree diff and an empty text when clean', async () => {
    const dir = tempDir('plato-wd-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.py'), 'value = 1\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'init');

    expect(await readWorkspaceDiff(dir)).toEqual({ text: '', truncated: false, files: [] });

    // An edit made through the shell (not an edit tool) still shows up.
    writeFileSync(join(dir, 'a.py'), 'value = 2\n');
    const diff = await readWorkspaceDiff(dir);
    expect(diff?.truncated).toBe(false);
    expect(diff?.text).toContain('diff --git a/a.py b/a.py');
    expect(diff?.text).toContain('-value = 1');
    expect(diff?.text).toContain('+value = 2');

    // Untracked files are not part of the tracked diff, but their names are
    // listed so a shell-created new file is not invisible.
    writeFileSync(join(dir, 'new.py'), 'NEW = 1\n');
    const after = await readWorkspaceDiff(dir);
    expect(after?.text).toContain('UNTRACKED FILES (not in this diff): new.py');
    expect(after?.text).not.toContain('NEW = 1');
  });

  it.skipIf(!hasGit)('drops protected-file sections and scrubs known secret values', async () => {
    const dir = tempDir('plato-wd-secret-');
    initRepo(dir);
    writeFileSync(join(dir, 'secrets.py'), 'API = "TOPSECRETVALUE"\n');
    writeFileSync(join(dir, 'a.py'), 'value = 1\n');
    git(dir, 'add', 'secrets.py', 'a.py');
    git(dir, 'commit', '-qm', 'init');
    writeFileSync(join(dir, 'secrets.py'), 'API = "TOPSECRETVALUE_NEW"\n');
    writeFileSync(join(dir, 'a.py'), 'value = "TOPSECRETVALUE"\n');

    const diff = await readWorkspaceDiff(dir, {
      scrub: (text) => text.replaceAll('TOPSECRETVALUE', '«masked:API»'),
    });
    expect(diff?.text).toContain('diff --git a/a.py b/a.py');
    expect(diff?.text).toContain('«masked:API»');
    expect(diff?.text).not.toContain('TOPSECRETVALUE');
    expect(diff?.text).not.toContain('secrets.py');
  });

  it.skipIf(!hasGit)('shows only changes made since the run-start baseline', async () => {
    const dir = tempDir('plato-wd-base-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.py'), 'base\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'init');
    // The user's own uncommitted work before the run: a tracked edit and an
    // untracked file. Neither belongs to the run.
    writeFileSync(join(dir, 'a.py'), 'user-wip\n');
    writeFileSync(join(dir, 'user-untracked.txt'), 'mine\n');

    const reader = await createWorkspaceDiffReader(dir);
    expect(reader).toBeDefined();
    // Nothing changed by the run yet: no tracked diff and no new untracked.
    expect(await reader!()).toEqual({ text: '', truncated: false, files: [] });

    // The worker changes the same file through the shell and creates a new file.
    writeFileSync(join(dir, 'a.py'), 'worker\n');
    writeFileSync(join(dir, 'worker-created.txt'), 'new\n');
    const diff = await reader!();
    expect(diff?.text).toContain('-user-wip');
    expect(diff?.text).toContain('+worker');
    expect(diff?.text).not.toContain('-base');
    expect(diff?.text).not.toContain('+user-wip');
    expect(diff?.text).toContain('UNTRACKED FILES (not in this diff): worker-created.txt');
    expect(diff?.text).not.toContain('user-untracked.txt');
  });

  it.skipIf(!hasGit)('keeps the run-start baseline even when the worker commits', async () => {
    const dir = tempDir('plato-wd-commit-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.py'), 'base\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'init');
    const reader = await createWorkspaceDiffReader(dir);
    writeFileSync(join(dir, 'a.py'), 'committed-by-worker\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'worker commit');
    const diff = await reader!();
    expect(diff?.text).toContain('-base');
    expect(diff?.text).toContain('+committed-by-worker');
  });

  it('returns undefined outside a git work tree and bounds a large diff', async () => {
    const plain = tempDir('plato-wd-plain-');
    expect(await readWorkspaceDiff(plain)).toBeUndefined();
    expect(await createWorkspaceDiffReader(plain)).toBeUndefined();

    if (!hasGit) return;
    const dir = tempDir('plato-wd-big-');
    initRepo(dir);
    writeFileSync(join(dir, 'big.py'), 'old\n');
    git(dir, 'add', 'big.py');
    git(dir, 'commit', '-qm', 'init');
    writeFileSync(join(dir, 'big.py'), 'x'.repeat(EVIDENCE_DIFF_MAX_CHARS * 3));
    const diff = await readWorkspaceDiff(dir);
    expect(diff).toBeDefined();
    expect(diff?.truncated).toBe(true);
    expect(diff?.text.length).toBeLessThanOrEqual(EVIDENCE_DIFF_MAX_CHARS);
    expect(diff?.text.endsWith('…')).toBe(true);
  });
});
