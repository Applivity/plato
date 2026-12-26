import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EVIDENCE_DIFF_MAX_CHARS } from '../src/runtime/observer.js';
import {
  createWorkspaceDiffReader,
  isBytecodeCachePath,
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
    const [excerpt, notice] = diff!.text.split('\nDIFF EXCERPT TRUNCATED');
    expect(excerpt!.length).toBeLessThanOrEqual(EVIDENCE_DIFF_MAX_CHARS);
    expect(excerpt!.endsWith('…')).toBe(true);
    expect(notice).toBe(' — not shown: rest of big.py');
  });

  it.skipIf(!hasGit)('puts changed test files first and names what the cut left out (B′)', async () => {
    const dir = tempDir('plato-wd-order-');
    initRepo(dir);
    mkdirSync(join(dir, 'tests'));
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'tests/test_a.py'), 'def test_old():\n    assert 1 == 1\n');
    for (const name of ['src/a.py', 'src/b.py', 'src/c.py', 'src/d.py', 'src/e.py', 'src/f.py']) {
      writeFileSync(join(dir, name), 'old\n');
    }
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'init');

    writeFileSync(
      join(dir, 'tests/test_a.py'),
      'def test_old():\n    assert 1 == 1\n\ndef test_new():\n    assert 2 == 2\n',
    );
    for (const name of ['src/a.py', 'src/b.py', 'src/c.py', 'src/d.py', 'src/e.py', 'src/f.py']) {
      writeFileSync(join(dir, name), 'line\n'.repeat(400));
    }
    const ws = await readWorkspaceDiff(dir);
    expect(ws?.truncated).toBe(true);
    // The test hunk is inside the 1800-char excerpt, before every source file.
    expect(ws?.text).toContain('diff --git a/tests/test_a.py b/tests/test_a.py');
    expect(ws?.text).toContain('+def test_new():');
    expect(ws?.text.indexOf('tests/test_a.py')).toBeLessThan(ws!.text.indexOf('src/a.py'));
    // The cut notice names the files that were not shown at all.
    expect(ws?.text).toContain(
      'DIFF EXCERPT TRUNCATED — not shown: src/b.py, src/c.py, src/d.py, src/e.py (+1 more)',
    );
    // The changed-file facts keep git order and still list every file.
    expect(ws?.files?.map((f) => f.path)).toEqual([
      'src/a.py',
      'src/b.py',
      'src/c.py',
      'src/d.py',
      'src/e.py',
      'src/f.py',
      'tests/test_a.py',
    ]);
  });

  it.skipIf(!hasGit)('keeps the UNTRACKED FILES line visible after the cut (B′)', async () => {
    const dir = tempDir('plato-wd-untracked-cut-');
    initRepo(dir);
    writeFileSync(join(dir, 'src.py'), 'old\n');
    git(dir, 'add', 'src.py');
    git(dir, 'commit', '-qm', 'init');
    const reader = await createWorkspaceDiffReader(dir);
    writeFileSync(join(dir, 'src.py'), 'line\n'.repeat(800));
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'tests/test_new.py'), 'def test_new():\n    pass\n');
    const ws = await reader!();
    expect(ws?.truncated).toBe(true);
    expect(ws?.text).toContain('DIFF EXCERPT TRUNCATED — not shown: rest of src.py');
    expect(ws?.text).toContain('UNTRACKED FILES (not in this diff): tests/test_new.py');
    expect(ws!.text.indexOf('UNTRACKED FILES')).toBeGreaterThan(
      ws!.text.indexOf('DIFF EXCERPT TRUNCATED'),
    );
    expect(ws?.files).toEqual(
      expect.arrayContaining([
        { path: 'tests/test_new.py', status: 'added', removedLines: 0, addedLines: 2 },
        expect.objectContaining({ path: 'src.py', status: 'modified' }),
      ]),
    );
  });
});

describe('Python bytecode cache exclusion (D49ht)', () => {
  it('recognises bytecode cache paths only', () => {
    for (const path of [
      '__pycache__/mod.cpython-39.pyc',
      'pkg/__pycache__/mod.cpython-310.pyc',
      './pkg/__pycache__/mod.pyc',
      'pkg\\__pycache__\\mod.pyc',
      'src/mod.pyc',
      'src/mod.PYO',
      'build/tmp.pyc',
    ]) {
      expect(isBytecodeCachePath(path), path).toBe(true);
    }
    for (const path of [
      'pyc_utils.py',
      'foo.pyc.txt',
      'a/__pycache__x/b.py',
      'x.pyc/notes.md',
      'src/app.py',
      '__pycache__.md',
      'src/pyo.py',
    ]) {
      expect(isBytecodeCachePath(path), path).toBe(false);
    }
  });

  it.skipIf(!hasGit)('drops untracked cache files before the facts, the bounds and the UNTRACKED line', async () => {
    const dir = tempDir('plato-wd-pyc-untracked-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.py'), 'x = 1\n');
    git(dir, 'add', 'a.py');
    git(dir, 'commit', '-qm', 'init');
    mkdirSync(join(dir, 'tests'));
    mkdirSync(join(dir, 'pkg/__pycache__'), { recursive: true });
    writeFileSync(join(dir, 'pkg/__pycache__/mod.cpython-39.pyc'), 'bytecode');
    writeFileSync(join(dir, 'loose.pyo'), 'bytecode');
    writeFileSync(join(dir, 'new_real.py'), 'y = 2\nz = 3\n');
    writeFileSync(join(dir, 'tests/test_new.py'), 'def test_new():\n    pass\n');

    const ws = await readWorkspaceDiff(dir);
    expect(ws).toBeDefined();
    expect(Object.keys(ws!).sort()).toEqual(['files', 'text', 'truncated']);
    expect(ws!.truncated).toBe(false);
    const paths = ws!.files!.map((f) => f.path);
    expect(paths).toEqual(['new_real.py', 'tests/test_new.py']);
    expect(ws!.files).toEqual([
      { path: 'new_real.py', status: 'added', removedLines: 0, addedLines: 2 },
      { path: 'tests/test_new.py', status: 'added', removedLines: 0, addedLines: 2 },
    ]);
    expect(ws!.text).toContain('UNTRACKED FILES (not in this diff): new_real.py, tests/test_new.py');
    expect(ws!.text).not.toContain('__pycache__');
    expect(ws!.text).not.toContain('.pyc');
    expect(ws!.text).not.toContain('loose.pyo');
  });

  it.skipIf(!hasGit)('drops tracked diff sections for bytecode cache files', async () => {
    const dir = tempDir('plato-wd-pyc-tracked-');
    initRepo(dir);
    writeFileSync(join(dir, 'a.pyc'), 'compiled-v1');
    writeFileSync(join(dir, 'src.py'), 'x = 1\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'init');
    writeFileSync(join(dir, 'a.pyc'), 'compiled-v2');
    writeFileSync(join(dir, 'src.py'), 'x = 2\n');

    const ws = await readWorkspaceDiff(dir);
    expect(ws?.text).toContain('diff --git a/src.py b/src.py');
    expect(ws?.text).not.toContain('a.pyc');
    expect(ws?.files).toEqual([
      { path: 'src.py', status: 'modified', removedLines: 1, addedLines: 1 },
    ]);
  });

  it.skipIf(!hasGit)('keeps cache names that are not bytecode caches in the facts and text', async () => {
    const dir = tempDir('plato-wd-pyc-edge-');
    initRepo(dir);
    writeFileSync(join(dir, 'base.txt'), 'x\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'init');
    mkdirSync(join(dir, 'a/__pycache__x'), { recursive: true });
    writeFileSync(join(dir, 'pyc_utils.py'), 'x = 1\n');
    writeFileSync(join(dir, 'foo.pyc.txt'), 'notes\n');
    writeFileSync(join(dir, 'a/__pycache__x/b.py'), 'b = 1\n');
    const ws = await readWorkspaceDiff(dir);
    expect(ws?.files?.map((f) => f.path)).toEqual([
      'a/__pycache__x/b.py',
      'foo.pyc.txt',
      'pyc_utils.py',
    ]);
    expect(ws?.text).toContain('pyc_utils.py');
    expect(ws?.text).toContain('foo.pyc.txt');
  });
});
