import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeTool, resolveShellTimeoutMs } from '../src/tools/execute.js';
import { toolDeclarations } from '../src/tools/schemas.js';
import { imagePixelSize } from '../src/runtime/imageNormalise.js';
import { ShellManager } from '../src/tools/background.js';
import { LONG_RUNNING, nodeCommand } from './portable.js';

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'plato-exec-'));
}

describe('write_file (D49b)', () => {
  it('creates a file that does not exist', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'write_file', {
      path: 'new.txt',
      content: 'hello',
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('created');
    expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('hello');
  });

  // The dead end D49b removed. write_file used to refuse EVERY existing path
  // (it tested existence, not emptiness), and apply_diff cannot seed an empty
  // file because it rejects an empty SEARCH — so an existing empty file was
  // unreachable by every write tool and forced the model onto `shell`, which
  // plan and edit mode deny.
  it('writes an existing EMPTY file — the case no tool could reach', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'placeholder.ts'), '');
    const r = await executeTool(root, 'write_file', {
      path: 'placeholder.ts',
      content: 'export {};\n',
    });
    expect(r.ok).toBe(true);
    expect(readFileSync(join(root, 'placeholder.ts'), 'utf8')).toBe(
      'export {};\n',
    );
  });

  it('refuses an existing NON-empty file without overwrite, and says how', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'keep.txt'), 'original');
    const r = await executeTool(root, 'write_file', {
      path: 'keep.txt',
      content: 'replaced',
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('overwrite: true');
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('original');
  });

  it('replaces a non-empty file when overwrite is true', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'keep.txt'), 'original');
    const r = await executeTool(root, 'write_file', {
      path: 'keep.txt',
      content: 'replaced',
      overwrite: true,
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('overwrote');
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('replaced');
  });

  it('refuses a secret deny-list path and writes nothing', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'write_file', {
      path: '.env.local',
      content: 'TOKEN=1',
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('protected file');
    expect(existsSync(join(root, '.env.local'))).toBe(false);
  });
});

describe('read_file paging (D49c)', () => {
  /** Ten lines, no trailing newline. */
  const TEN = 'L1\nL2\nL3\nL4\nL5\nL6\nL7\nL8\nL9\nL10';

  it('returns a small file byte-for-byte and adds no marker', async () => {
    const root = tempRoot();
    // The trailing newline must survive: the model builds apply_diff SEARCH
    // strings out of this text, and a lost newline is a spurious "not found".
    writeFileSync(join(root, 'a.txt'), 'alpha\nbeta\n');
    const r = await executeTool(root, 'read_file', { path: 'a.txt' });
    expect(r.ok).toBe(true);
    expect(r.output).toBe('alpha\nbeta\n');
    expect(r.output).not.toContain('[truncated');
  });

  it('pages with offset and limit and states which lines it returned', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'ten.txt'), TEN);
    const r = await executeTool(root, 'read_file', {
      path: 'ten.txt',
      offset: 3,
      limit: 4,
    });
    expect(r.ok).toBe(true);
    expect(r.output.startsWith('L3\nL4\nL5\nL6')).toBe(true);
    expect(r.output).toContain('showing lines 3-6 of 10');
    expect(r.output).toContain('Pass offset=7 to continue.');
  });

  it('treats a trailing newline as a terminator, not an extra line', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'ten.txt'), TEN + '\n');
    const r = await executeTool(root, 'read_file', {
      path: 'ten.txt',
      offset: 1,
      limit: 2,
    });
    expect(r.output).toContain('showing lines 1-2 of 10');
  });

  // A line budget alone is not a size limit: one minified line can be megabytes.
  it('caps a single line that exceeds the char budget and says so', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'min.js'), 'x'.repeat(100_000));
    const r = await executeTool(root, 'read_file', { path: 'min.js' });
    expect(r.ok).toBe(true);
    expect(r.output.length).toBeLessThan(70_000);
    expect(r.output).toContain('[truncated:');
    expect(r.output).toContain('cut at 60000 chars');
  });

  it('reports an offset past the end instead of returning an empty body', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'ten.txt'), TEN);
    const r = await executeTool(root, 'read_file', {
      path: 'ten.txt',
      offset: 99,
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('past the end');
  });

  it('refuses a secret deny-list path', async () => {
    const root = tempRoot();
    writeFileSync(join(root, '.env'), 'SECRET=1');
    const r = await executeTool(root, 'read_file', { path: '.env' });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('protected file');
  });
});

describe('read_file refuses Office containers (2026-12-02)', () => {
  const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
  const WORD = 'this is a Word document, which Plato cannot read; save it as PDF and attach that';
  const WORD_ENC =
    'this Word document is encrypted or in an old format, which Plato cannot read; save it as PDF and attach that';

  it('refuses a synthetic .docx with the conversion sentence, not mojibake', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'report.docx'), ZIP);
    const r = await executeTool(root, 'read_file', { path: 'report.docx' });
    expect(r.ok).toBe(false);
    expect(r.output).toBe(WORD);
  });

  it('refuses an OLE .docx as encrypted or legacy', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'old.docx'), OLE);
    const r = await executeTool(root, 'read_file', { path: 'old.docx' });
    expect(r.ok).toBe(false);
    expect(r.output).toBe(WORD_ENC);
  });

  it('still reads a .txt beside the container', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'notes.txt'), 'hello\n');
    const r = await executeTool(root, 'read_file', { path: 'notes.txt' });
    expect(r.ok).toBe(true);
    expect(r.output).toBe('hello\n');
  });
});

/** A real 1×1 PNG. The bytes decide the type; the name is never trusted. */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('read_image (D49cd)', () => {
  it('returns the image beside the text, with no base64 in the text', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'pic.png'), PNG_1PX);
    const r = await executeTool(root, 'read_image', { path: 'pic.png' });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('Showing pic.png');
    expect(r.output).toContain('image/png');
    expect(r.image?.mime).toBe('image/png');
    // 2026-12-01: read_image normalises like an attachment, so the returned
    // bytes are the re-encoded copy, not the file's bytes.
    expect(imagePixelSize(Buffer.from(r.image?.data ?? '', 'base64'))).toEqual({
      width: 1,
      height: 1,
    });
    expect(r.output).toContain('1 x 1');
    // 2026-12-01: a clean PNG that needs no transform keeps its bytes exactly
    // (container-level stripping, no re-encode). The stripping and resize
    // behaviour is pinned in imageNormalise.test.ts.
    expect(r.image?.data).toBe(PNG_1PX.toString('base64'));
    // The bytes travel as a block, never inside the model's text.
    expect(r.output).not.toContain('iVBOR');
    expect(r.output.length).toBeLessThan(200);
  });

  it('refuses a text file by name, and sends no image', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'notes.txt'), 'just words\n');
    const r = await executeTool(root, 'read_image', { path: 'notes.txt' });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('not an image');
    expect(r.image).toBeUndefined();
  });

  it('refuses a path outside the workspace', async () => {
    const r = await executeTool(tempRoot(), 'read_image', { path: '../escape.png' });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('outside the workspace');
    expect(r.image).toBeUndefined();
  });

  it('refuses a protected path', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'read_image', { path: '.env' });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('protected file');
    expect(r.image).toBeUndefined();
  });
});

describe('apply_diff and the empty-file dead end (D49b)', () => {
  it('cannot seed an empty file — which is why write_file must handle it', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'empty.ts'), '');
    const r = await executeTool(root, 'apply_diff', {
      path: 'empty.ts',
      diffs: [{ search: '', replace: 'export {};' }],
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('empty SEARCH block');
  });
});

/**
 * A real run looped three times on an apply_diff whose SEARCH and REPLACE
 * blocks were identical: the engine counted the block as applied, wrote the
 * same bytes back, and reported success, so the model had no way to learn that
 * nothing had happened. A call that changed nothing must say so.
 */
describe('apply_diff with identical blocks', () => {
  it('says no change and writes nothing', async () => {
    const root = tempRoot();
    const original = 'const x = 1;\n';
    writeFileSync(join(root, 'same.ts'), original);
    const caps: Array<{ rel: string; before: string | null }> = [];
    const r = await executeTool(
      root,
      'apply_diff',
      {
        path: 'same.ts',
        diffs: [{ search: 'const x = 1;', replace: 'const x = 1;' }],
      },
      { recordWrites: (c) => caps.push(...c.map((x) => ({ rel: x.rel, before: x.before }))) },
    );
    expect(r.ok).toBe(true);
    expect(r.output).toContain('no change');
    expect(r.output).toContain('identical');
    expect(readFileSync(join(root, 'same.ts'), 'utf8')).toBe(original);
    expect(caps).toEqual([]);
  });

  it('still applies a genuine edit and records it for undo', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'edit.ts'), 'const x = 1;\n');
    const caps: Array<{ rel: string; before: string | null }> = [];
    const r = await executeTool(
      root,
      'apply_diff',
      {
        path: 'edit.ts',
        diffs: [{ search: 'const x = 1;', replace: 'const x = 2;' }],
      },
      { recordWrites: (c) => caps.push(...c.map((x) => ({ rel: x.rel, before: x.before }))) },
    );
    expect(r.ok).toBe(true);
    expect(r.output).toContain('applied 1 block(s)');
    expect(readFileSync(join(root, 'edit.ts'), 'utf8')).toBe('const x = 2;\n');
    expect(caps.map((c) => c.rel)).toEqual(['edit.ts']);
  });
});

/**
 * D49k. The executor is the guarantee; the loop's pre-flight check is only for
 * the user's benefit. These are the demonstrations that motivated the guard —
 * before it, the write below landed on disk outside the workspace.
 */
describe('workspace containment (D49k)', () => {
  it('refuses to read outside the workspace', async () => {
    const root = tempRoot();
    const outside = join(root, '..', 'plato-outside-probe.txt');
    writeFileSync(outside, 'not yours');
    try {
      const r = await executeTool(root, 'read_file', {
        path: '../plato-outside-probe.txt',
      });
      expect(r.ok).toBe(false);
      expect(r.output).toContain('outside the workspace');
    } finally {
      rmSync(outside, { force: true });
    }
  });

  it('refuses to CREATE outside the workspace', async () => {
    const root = tempRoot();
    const outside = join(root, '..', 'plato-escape-probe.txt');
    try {
      const r = await executeTool(root, 'write_file', {
        path: '../plato-escape-probe.txt',
        content: 'escaped',
      });
      expect(r.ok).toBe(false);
      expect(r.output).toContain('outside the workspace');
      // The point of the test: nothing was written.
      expect(existsSync(outside)).toBe(false);
    } finally {
      rmSync(outside, { force: true });
    }
  });

  it('refuses an absolute path outside the workspace', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'write_file', {
      path: '/tmp/plato-absolute-probe.txt',
      content: 'escaped',
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('outside the workspace');
  });

  it('refuses apply_diff outside the workspace', async () => {
    const root = tempRoot();
    const outside = join(root, '..', 'plato-diff-probe.txt');
    writeFileSync(outside, 'before');
    try {
      const r = await executeTool(root, 'apply_diff', {
        path: '../plato-diff-probe.txt',
        diffs: [{ search: 'before', replace: 'after' }],
      });
      expect(r.ok).toBe(false);
      expect(r.output).toContain('outside the workspace');
      expect(readFileSync(outside, 'utf8')).toBe('before');
    } finally {
      rmSync(outside, { force: true });
    }
  });

  // Containment must not break ordinary work — including a path that merely
  // LOOKS suspicious but stays inside.
  it('still allows a normal nested path and a dotted filename', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'write_file', {
      path: 'a/b/c.ts',
      content: 'ok',
    });
    expect(r.ok).toBe(false); // no parent directory yet — but refused for THAT
    expect(r.output).not.toContain('outside the workspace');
    const dot = await executeTool(root, 'write_file', {
      path: './dot.ts',
      content: 'ok',
    });
    expect(dot.ok).toBe(true);
    expect(readFileSync(join(root, 'dot.ts'), 'utf8')).toBe('ok');
  });
});

/** Seeds a small tree so the search tools have something real to walk. */
function seedTree(): string {
  const root = tempRoot();
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'const x = 1;\nfunction foo() {}\nconst y = 2;\n');
  writeFileSync(join(root, 'src', 'deep', 'b.ts'), 'const x = 1;\n');
  writeFileSync(join(root, 'notes.md'), 'const x = 1 is written as x\n');
  return root;
}

describe('grep (D49l)', () => {
  it('skips a binary file instead of searching its decoded bytes', async () => {
    // A binary decodes to replacement characters rather than throwing, so a
    // search that only catches read errors walks it as text and can return
    // lines of it. A `.jks` is skipped by name; a `.bin` is not.
    const root = tempRoot();
    writeFileSync(join(root, 'notes.txt'), 'needle in text\n');
    writeFileSync(
      join(root, 'blob.bin'),
      Buffer.from([0x00, 0xfe, 0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0xff, 0x00]),
    );
    const r = await executeTool(root, 'grep', { pattern: 'needle' });
    expect(r.output).toContain('notes.txt');
    expect(r.output).not.toContain('blob.bin');
  });

  it('matches a literal pattern by default, across files', async () => {
    const r = await executeTool(seedTree(), 'grep', { pattern: 'const x = 1' });
    expect(r.ok).toBe(true);
    expect(r.output.split('\n')).toHaveLength(3);
    expect(r.output).toContain('notes.md:1:');
  });

  // The point of "literal by default", using ONE pattern whose meaning differs
  // between the two modes: `.` is a full stop, not "any character".
  it('treats the pattern as a literal unless regex is set', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'a.txt'), 'version 1.2.3\nversion 1x2\n');
    const literal = await executeTool(root, 'grep', { pattern: '1.2' });
    expect(literal.output.split('\n')).toHaveLength(1);
    expect(literal.output).toContain('1.2.3');
    const asRegex = await executeTool(root, 'grep', { pattern: '1.2', regex: true });
    expect(asRegex.output.split('\n')).toHaveLength(2);
  });

  // A literal pattern full of regex syntax must be found as written.
  it('finds a literal pattern containing regex syntax', async () => {
    const r = await executeTool(seedTree(), 'grep', { pattern: 'foo() {}' });
    expect(r.output).toContain('a.ts:2:');
  });

  it('matches a JavaScript regex when asked', async () => {
    const r = await executeTool(seedTree(), 'grep', {
      pattern: 'const [xy] = \\d',
      regex: true,
    });
    // a.ts holds both `const x = 1` and `const y = 2`; b.ts and notes.md one each.
    expect(r.output.split('\n')).toHaveLength(4);
  });

  it('reports an unusable regex instead of searching for it', async () => {
    const r = await executeTool(seedTree(), 'grep', { pattern: 'a(', regex: true });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('invalid regex');
  });

  it('filters files with a glob', async () => {
    const r = await executeTool(seedTree(), 'grep', {
      pattern: 'const x = 1',
      glob: '*.ts',
    });
    expect(r.output.split('\n')).toHaveLength(2);
    expect(r.output).not.toContain('notes.md');
  });

  it('returns only file names in files_with_matches mode', async () => {
    const r = await executeTool(seedTree(), 'grep', {
      pattern: 'const x = 1',
      mode: 'files_with_matches',
    });
    expect(r.output.split('\n').sort()).toEqual([
      'notes.md',
      'src/a.ts',
      'src/deep/b.ts',
    ]);
  });

  it('counts per file in count mode', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'twice.ts'), 'hit\nhit\nnot\n');
    writeFileSync(join(root, 'once.ts'), 'hit\n');
    const r = await executeTool(root, 'grep', { pattern: 'hit', mode: 'count' });
    expect(r.output).toContain('twice.ts:2');
    expect(r.output).toContain('once.ts:1');
    expect(r.output).toContain('[total 3 matches in 2 files]');
  });

  it('caps the output at limit and says it did', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'many.txt'), Array.from({ length: 20 }, (_, i) => `hit ${i}`).join('\n'));
    const r = await executeTool(root, 'grep', { pattern: 'hit', limit: 5 });
    expect(r.output.split('\n')).toHaveLength(6); // 5 hits + the note
    expect(r.output).toContain('stopped at 5 hits');
  });

  it('says no matches rather than returning nothing', async () => {
    const r = await executeTool(seedTree(), 'grep', { pattern: 'zzz-not-there' });
    expect(r.output).toBe('no matches');
  });
});

/**
 * The model asked for a folder to search and got the whole workspace instead:
 * grep had no `path`, so a `path` argument was silently dropped. The folder
 * belongs beside `glob`, and results stay rooted at the workspace so a glob
 * written against the full path keeps meaning what it says.
 */
describe('grep scoped to a folder', () => {
  function seedScopes(): string {
    const root = tempRoot();
    mkdirSync(join(root, 'inside'), { recursive: true });
    writeFileSync(join(root, 'inside', 'hit.ts'), 'needle here\n');
    writeFileSync(join(root, 'outside.ts'), 'needle here\n');
    writeFileSync(join(root, 'note.md'), 'needle here\n');
    return root;
  }

  it('searches only the folder it is given', async () => {
    const r = await executeTool(seedScopes(), 'grep', {
      pattern: 'needle',
      path: 'inside',
    });
    expect(r.ok).toBe(true);
    expect(r.output.split('\n')).toEqual(['inside/hit.ts:1:needle here']);
    expect(r.output).not.toContain('outside.ts');
  });

  // Results are still workspace-relative, so a glob written against the full
  // path keeps its meaning; a folder does not silently re-base the filter.
  it('combines the folder with a glob', async () => {
    const r = await executeTool(seedScopes(), 'grep', {
      pattern: 'needle',
      path: 'inside',
      glob: 'inside/*.ts',
    });
    expect(r.output).toContain('inside/hit.ts');
    const miss = await executeTool(seedScopes(), 'grep', {
      pattern: 'needle',
      path: 'inside',
      glob: '*.md',
    });
    expect(miss.output).toBe('no matches');
  });

  it('refuses a folder outside the workspace', async () => {
    const r = await executeTool(seedScopes(), 'grep', {
      pattern: 'needle',
      path: '../',
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('outside the workspace');
  });

  it('says when the folder does not exist', async () => {
    const r = await executeTool(seedScopes(), 'grep', {
      pattern: 'needle',
      path: 'nope',
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('no such directory');
  });
});

describe('glob tool (D49l)', () => {
  it('finds files by name pattern at any depth', async () => {
    const r = await executeTool(seedTree(), 'glob', { pattern: '*.ts' });
    expect(r.output.split('\n').sort()).toEqual(['src/a.ts', 'src/deep/b.ts']);
  });

  it('finds by an explicit path pattern', async () => {
    const r = await executeTool(seedTree(), 'glob', { pattern: 'src/deep/*.ts' });
    expect(r.output).toBe('src/deep/b.ts');
  });

  it('says so when nothing matches', async () => {
    const r = await executeTool(seedTree(), 'glob', { pattern: '*.rs' });
    expect(r.output).toBe('no files match');
  });
});

describe('list_dir with a path (D49l)', () => {
  it('lists the whole workspace when no path is given', async () => {
    const root = seedTree();
    const r = await executeTool(root, 'list_dir', {});
    expect(r.output).toContain('src/a.ts');
    expect(r.output).toContain('notes.md');
  });

  it('lists only the subtree, still rooted-relative', async () => {
    const r = await executeTool(seedTree(), 'list_dir', { path: 'src' });
    expect(r.output.split('\n').sort()).toEqual(['src/a.ts', 'src/deep/b.ts']);
  });

  // "no files" and "no such directory" are different answers.
  it('distinguishes a missing directory from an empty one', async () => {
    const root = seedTree();
    const missing = await executeTool(root, 'list_dir', { path: 'nope' });
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain('no such directory');
    mkdirSync(join(root, 'empty'));
    const empty = await executeTool(root, 'list_dir', { path: 'empty' });
    expect(empty.ok).toBe(true);
    expect(empty.output).toContain('no files under empty');
  });

  it('refuses a path that is a file, and one that escapes', async () => {
    const root = seedTree();
    const file = await executeTool(root, 'list_dir', { path: 'notes.md' });
    expect(file.ok).toBe(false);
    expect(file.output).toContain('not a directory');
    const escape = await executeTool(root, 'list_dir', { path: '../..' });
    expect(escape.ok).toBe(false);
    expect(escape.output).toContain('outside the workspace');
  });
});

describe('apply_diff replace_all (D49l)', () => {
  // Renaming a symbol used many times was impossible in one call: the engine
  // errors on multiple matches, which is the right default.
  it('still refuses an ambiguous SEARCH without replace_all', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'a.ts'), 'old\nold\n');
    const r = await executeTool(root, 'apply_diff', {
      path: 'a.ts',
      diffs: [{ search: 'old', replace: 'new' }],
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('more than one location');
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('old\nold\n');
  });

  it('replaces every occurrence when replace_all is set', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'a.ts'), 'old\nkeep\nold\n');
    const r = await executeTool(root, 'apply_diff', {
      path: 'a.ts',
      diffs: [{ search: 'old', replace: 'new', replace_all: true }],
    });
    expect(r.ok).toBe(true);
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('new\nkeep\nnew\n');
  });

  /**
   * The reason the engine uses split/join rather than String.replace: in a
   * replacement string `$&`, `$1` and `$$` are substitution patterns, so
   * `.replace()` would turn the replacement below into `XY`. Code that touches
   * shell variables or regexes contains these constantly.
   */
  it('inserts a replacement containing $& literally', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'a.ts'), 'X\nX\n');
    const r = await executeTool(root, 'apply_diff', {
      path: 'a.ts',
      diffs: [{ search: 'X', replace: '$&Y', replace_all: true }],
    });
    expect(r.ok).toBe(true);
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('$&Y\n$&Y\n');
  });

  it('counts an already-applied replace_all block as a no-op', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'a.ts'), 'new\nnew\n');
    const r = await executeTool(root, 'apply_diff', {
      path: 'a.ts',
      diffs: [{ search: 'old', replace: 'new', replace_all: true }],
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('no-op 1');
  });
});

describe('apply_patch atomicity (D49l)', () => {
  function twoFiles(): string {
    const root = tempRoot();
    writeFileSync(join(root, 'a.ts'), 'alpha\n');
    writeFileSync(join(root, 'b.ts'), 'beta\n');
    return root;
  }

  it('applies edits to several files in one call', async () => {
    const root = twoFiles();
    const r = await executeTool(root, 'apply_patch', {
      patches: [
        { path: 'a.ts', diffs: [{ search: 'alpha', replace: 'ALPHA' }] },
        { path: 'b.ts', diffs: [{ search: 'beta', replace: 'BETA' }] },
      ],
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('patched 2 file(s)');
    expect(r.output).toContain('a.ts: 1 block(s)');
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('ALPHA\n');
    expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('BETA\n');
  });

  /**
   * THE point of the tool. The third file fails, so the first two must be
   * untouched — a half-applied multi-file change is the outcome apply_patch
   * exists to prevent, and it is what several apply_diff calls would produce.
   */
  it('changes NOTHING when any one patch fails', async () => {
    const root = twoFiles();
    const r = await executeTool(root, 'apply_patch', {
      patches: [
        { path: 'a.ts', diffs: [{ search: 'alpha', replace: 'ALPHA' }] },
        { path: 'b.ts', diffs: [{ search: 'not-there', replace: 'x' }] },
      ],
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('b.ts');
    expect(r.output).toContain('SEARCH not found');
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('alpha\n');
    expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('beta\n');
  });

  // With several files in flight, "SEARCH not found" alone does not say which.
  it('names the file a failure came from', async () => {
    const root = twoFiles();
    const r = await executeTool(root, 'apply_patch', {
      patches: [{ path: 'b.ts', diffs: [{ search: 'nope', replace: 'x' }] }],
    });
    expect(r.ok).toBe(false);
    expect(r.output.startsWith('b.ts:')).toBe(true);
  });

  it('refuses the same file twice, a missing path, and an empty list', async () => {
    const root = twoFiles();
    const dup = await executeTool(root, 'apply_patch', {
      patches: [
        { path: 'a.ts', diffs: [{ search: 'alpha', replace: 'A' }] },
        { path: './a.ts', diffs: [{ search: 'A', replace: 'B' }] },
      ],
    });
    expect(dup.ok).toBe(false);
    expect(dup.output).toContain('appears twice');

    const noPath = await executeTool(root, 'apply_patch', {
      patches: [{ diffs: [] }],
    });
    expect(noPath.ok).toBe(false);
    expect(noPath.output).toContain('needs a path');

    const empty = await executeTool(root, 'apply_patch', { patches: [] });
    expect(empty.ok).toBe(false);
    expect(empty.output).toContain('non-empty array');
  });

  it('refuses a patch that reaches outside the workspace', async () => {
    const root = twoFiles();
    const r = await executeTool(root, 'apply_patch', {
      patches: [{ path: '../escape.ts', diffs: [{ search: 'a', replace: 'b' }] }],
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('outside the workspace');
  });

  it('reports no changes when every block is already applied', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'a.ts'), 'ALPHA\n');
    const r = await executeTool(root, 'apply_patch', {
      patches: [{ path: 'a.ts', diffs: [{ search: 'alpha', replace: 'ALPHA' }] }],
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('no changes');
  });
});

/**
 * D49ai. **The executor is the guarantee; the loop's refusal is the courtesy**
 * (D49k's doctrine, applied to the secret invariant).
 *
 * Found by writing an unrelated test. `isSecretPath` takes the BASENAME of the
 * whole string, so `cat app/keystore.properties` was refused and `cat
 * keystore.properties` — the natural spelling, since the proving-ground repo
 * keeps the file at its root — ran and returned the file. `shell` is `allow` in
 * `auto`, so nothing asked. These tests run the command for real against a
 * workspace that HAS the file, which is the only way to prove the content did not
 * come back.
 */
describe('a shell command may not read a protected file (D49ai)', () => {
  const withSecret = (): string => {
    const root = tempRoot();
    writeFileSync(join(root, 'keystore.properties'), 'storePassword=SUPERSECRET\n');
    mkdirSync(join(root, 'app'), { recursive: true });
    writeFileSync(join(root, 'app', 'local.properties'), 'sdk.dir=/secret\n');
    return root;
  };

  it('refuses the bare name, which the whole-string check could not see', async () => {
    const r = await executeTool(withSecret(), 'shell', {
      command: 'cat keystore.properties',
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('protected file');
  });

  it('refuses it however the command is spelled', async () => {
    for (const command of [
      'cat ./keystore.properties',
      'cp keystore.properties /tmp/leak',
      'grep -R password keystore.properties',
      'cat app/local.properties',
    ]) {
      const r = await executeTool(withSecret(), 'shell', { command });
      expect(r.ok, command).toBe(false);
      expect(r.output, command).toContain('protected file');
    }
  });

  it('still runs an ordinary command', async () => {
    const r = await executeTool(withSecret(), 'shell', {
      command: 'echo ordinary output',
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('ordinary output');
  });
});

describe('background shells through the tool surface (D49m)', () => {
  it('refuses run_in_background when no manager is available', async () => {
    const r = await executeTool(tempRoot(), 'shell', {
      command: 'echo hi',
      run_in_background: true,
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('unavailable');
  });

  it('starts a background shell and tells the model what it got', async () => {
    const m = new ShellManager();
    const r = await executeTool(
      tempRoot(),
      'shell',
      { command: LONG_RUNNING, run_in_background: true },
      { shells: m },
    );
    expect(r.ok).toBe(true);
    expect(r.output).toContain('started shell 1');
    // The model must not plan on the server outliving the run.
    expect(r.output).toContain('stopped when the run ends');
    await m.killAll();
  });

  it('reads new output through bash_output, waiting when asked', async () => {
    const m = new ShellManager();
    const ctx = { shells: m };
    const root = tempRoot();
    const started = await executeTool(
      root,
      'shell',
      { command: nodeCommand("setTimeout(()=>console.log('built'),300)"), run_in_background: true },
      ctx,
    );
    expect(started.ok).toBe(true);
    const out = await executeTool(root, 'bash_output', { id: '1', wait_ms: 5000 }, ctx);
    expect(out.ok).toBe(true);
    expect(out.output).toContain('built');
    await m.killAll();
  });

  it('stops a shell with kill_shell, accepting a numeric id', async () => {
    const m = new ShellManager();
    const ctx = { shells: m };
    const root = tempRoot();
    await executeTool(root, 'shell', { command: LONG_RUNNING, run_in_background: true }, ctx);
    const k = await executeTool(root, 'kill_shell', { id: 1 }, ctx);
    expect(k.ok).toBe(true);
    expect(k.output).toContain('killed');
  });

  it('reports a missing or unknown id rather than pretending', async () => {
    const m = new ShellManager();
    const ctx = { shells: m };
    const root = tempRoot();
    expect((await executeTool(root, 'bash_output', {}, ctx)).output).toContain('missing id');
    expect((await executeTool(root, 'bash_output', { id: '7' }, ctx)).ok).toBe(false);
    expect((await executeTool(root, 'kill_shell', { id: '7' }, ctx)).ok).toBe(false);
    expect(
      (await executeTool(root, 'bash_output', { id: '1' }, {})).output,
    ).toContain('unavailable');
  });
});

describe('the .gitignore switch governs search, not access', () => {
  it('edits a file the user names, even while search skips it', async () => {
    // The switch answers "which files does a SEARCH return". A file the user
    // names is a different question, and the answer must not change: Plato
    // reads and writes it. Otherwise turning the switch on would quietly make
    // a generated file un-editable.
    const root = tempRoot();
    mkdirSync(join(root, 'vendor'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'vendor/\n');
    writeFileSync(join(root, 'vendor', 'lib.ts'), 'old\n');

    const write = await executeTool(
      root,
      'write_file',
      { path: 'vendor/lib.ts', content: 'new\n', overwrite: true },
      { respectGitignore: true },
    );
    expect(write.ok).toBe(true);
    expect(readFileSync(join(root, 'vendor', 'lib.ts'), 'utf8')).toBe('new\n');

    // And the same setting still hides it from a search.
    const search = await executeTool(root, 'grep', { pattern: 'new' }, { respectGitignore: true });
    expect(search.output).toBe('no matches');

    const open = await executeTool(
      root,
      'read_file',
      { path: 'vendor/lib.ts' },
      { respectGitignore: true },
    );
    expect(open.ok).toBe(true);
    expect(open.output).toContain('new');
  });
});

describe('ignored paths are visible by default and labelled', () => {
  function tree(): string {
    const root = tempRoot();
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'vendor'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'vendor/\n*.log\n');
    writeFileSync(join(root, 'src', 'a.ts'), 'const needle = 1;\n');
    writeFileSync(join(root, 'vendor', 'lib.ts'), 'const needle = 2;\n');
    writeFileSync(join(root, 'debug.log'), 'needle in a log\n');
    return root;
  }

  it('searches ignored files and says they are ignored', async () => {
    const r = await executeTool(tree(), 'grep', { pattern: 'needle' });
    expect(r.output).toContain('vendor/lib.ts');
    expect(r.note).toContain('paths that .gitignore excludes');
    expect(r.note).toContain('vendor/lib.ts');
  });

  it('skips them, with no note, when the switch is on', async () => {
    const r = await executeTool(tree(), 'grep', { pattern: 'needle' }, { respectGitignore: true });
    expect(r.output).not.toContain('vendor/lib.ts');
    expect(r.note).toBeUndefined();
  });

  it('labels a glob whose results are ignored', async () => {
    const r = await executeTool(tree(), 'glob', { pattern: '*.log' });
    expect(r.output).toContain('debug.log');
    expect(r.note).toContain('debug.log');
  });

  it('labels a listing that includes ignored files', async () => {
    const r = await executeTool(tree(), 'list_dir', {});
    expect(r.output).toContain('debug.log');
    expect(r.note).toContain('debug.log');
  });

  it('says so when a named file is ignored, whichever way the switch is set', async () => {
    const open = await executeTool(tree(), 'read_file', { path: 'debug.log' });
    expect(open.note).toBe('this file is excluded by .gitignore');
    const strict = await executeTool(
      tree(),
      'read_file',
      { path: 'debug.log' },
      { respectGitignore: true },
    );
    expect(strict.note).toBe('this file is excluded by .gitignore');
    const plain = await executeTool(tree(), 'read_file', { path: 'src/a.ts' });
    expect(plain.note).toBeUndefined();
  });
});

describe('the foreground shell honours the run signal', () => {
  it('stops a running command when the signal aborts', async () => {
    const root = tempRoot();
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 100);
    const t0 = Date.now();
    const r = await executeTool(
      root,
      'shell',
      { command: LONG_RUNNING },
      { signal: ctrl.signal },
    );
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(r.ok).toBe(false);
    // A user stop must not be reported as the command timing out.
    expect(r.timeout).toBeUndefined();
  });

  it('bash_output returns promptly when the signal is already aborted', async () => {
    const root = tempRoot();
    const m = new ShellManager();
    const ctx = { shells: m };
    await executeTool(
      root,
      'shell',
      { command: LONG_RUNNING, run_in_background: true },
      ctx,
    );
    const ctrl = new AbortController();
    ctrl.abort();
    const t0 = Date.now();
    const r = await executeTool(
      root,
      'bash_output',
      { id: 1, wait_ms: 20_000 },
      { shells: m, signal: ctrl.signal },
    );
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(r.ok).toBe(true);
    expect(r.output).toContain('running');
    await m.killAll();
  });
});

describe('the shell timeout flag (D49gd)', () => {
  it('marks a killed command with timeout:true and no output as a failed outcome', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'shell', { command: LONG_RUNNING }, { shellTimeoutMs: 10 });
    expect(r).toEqual({ ok: false, output: 'command failed', timeout: true });
  });

  it('a normal command stays ok and carries no timeout flag', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'shell', { command: nodeCommand("console.log('hi')") });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('hi');
    expect(r.timeout).toBeUndefined();
  });

  it('a failed command is ok:false with no timeout flag', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'shell', { command: nodeCommand('process.exit(1)') });
    expect(r).toEqual({ ok: false, output: 'command failed' });
  });
});

describe('the model-chosen shell timeout (D49hv)', () => {
  it('the shell schema declares timeout_ms and states the default and the cap', () => {
    const shell = toolDeclarations().find((d) => d.name === 'shell');
    expect(shell).toBeDefined();
    const params = shell!.parameters as {
      properties: Record<string, { type?: string; description?: string }>;
    };
    const timeout = params.properties['timeout_ms'];
    expect(timeout).toBeDefined();
    expect(timeout?.type).toBe('number');
    expect(timeout?.description ?? '').toContain('120000');
    expect(timeout?.description ?? '').toContain('600000');
    expect(shell!.description).toContain('timeout_ms');
    expect(shell!.description).toContain('600000');
    // The background option is still offered, with its guidance.
    expect(params.properties['run_in_background']).toBeDefined();
    expect(shell!.description).toContain('run_in_background');
  });

  it('resolves a requested value, clamps it to 10 minutes, and falls back otherwise', () => {
    expect(resolveShellTimeoutMs(300_000, 120_000)).toBe(300_000);
    expect(resolveShellTimeoutMs(1500.9, 120_000)).toBe(1500);
    expect(resolveShellTimeoutMs(600_000, 120_000)).toBe(600_000);
    expect(resolveShellTimeoutMs(900_000, 120_000)).toBe(600_000);
    expect(resolveShellTimeoutMs(undefined, 120_000)).toBe(120_000);
    expect(resolveShellTimeoutMs(0, 120_000)).toBe(120_000);
    expect(resolveShellTimeoutMs(-5, 120_000)).toBe(120_000);
    expect(resolveShellTimeoutMs('slow', 120_000)).toBe(120_000);
    expect(resolveShellTimeoutMs(Number.NaN, 120_000)).toBe(120_000);
    expect(resolveShellTimeoutMs(Number.POSITIVE_INFINITY, 120_000)).toBe(120_000);
    // The fallback is what the caller passed — the seam or the 120 s default.
    expect(resolveShellTimeoutMs(undefined, 40)).toBe(40);
    expect(resolveShellTimeoutMs(0, 40)).toBe(40);
  });

  it('no timeout_ms keeps the default limit (the seam stands in for 120 s)', async () => {
    const root = tempRoot();
    const t0 = Date.now();
    const r = await executeTool(root, 'shell', { command: LONG_RUNNING }, { shellTimeoutMs: 50 });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(r).toEqual({ ok: false, output: 'command failed', timeout: true });
  });

  it('an explicit timeout_ms is honoured — a smaller limit kills the command sooner', async () => {
    const root = tempRoot();
    const t0 = Date.now();
    const r = await executeTool(
      root,
      'shell',
      { command: LONG_RUNNING, timeout_ms: 150 },
      { shellTimeoutMs: 60_000 },
    );
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeGreaterThanOrEqual(100);
    expect(elapsed).toBeLessThan(5_000);
    expect(r).toEqual({ ok: false, output: 'command failed', timeout: true });
  });

  it('an explicit timeout_ms is honoured — a larger limit lets a slow command finish', async () => {
    const root = tempRoot();
    const r = await executeTool(
      root,
      'shell',
      { command: nodeCommand("setTimeout(()=>console.log('slow done'),200)"), timeout_ms: 5_000 },
      // Without the model's limit the default seam would kill it at 10 ms.
      { shellTimeoutMs: 10 },
    );
    expect(r.ok).toBe(true);
    expect(r.output).toContain('slow done');
    expect(r.timeout).toBeUndefined();
  });

  it('a non-number or non-positive timeout_ms falls back to the default, not a refusal', async () => {
    const root = tempRoot();
    for (const bad of ['soon', 0, -100, null]) {
      const r = await executeTool(
        root,
        'shell',
        { command: LONG_RUNNING, timeout_ms: bad },
        { shellTimeoutMs: 150 },
      );
      expect(r.timeout).toBe(true);
    }
    const t0 = Date.now();
    const r = await executeTool(
      root,
      'shell',
      { command: LONG_RUNNING, timeout_ms: 0 },
      { shellTimeoutMs: 150 },
    );
    // The fallback (150 ms) fired, not a zero-millisecond kill.
    expect(Date.now() - t0).toBeGreaterThanOrEqual(100);
    expect(r.timeout).toBe(true);
  });

  it('the run cancel signal still stops a long-limit command at once', async () => {
    const root = tempRoot();
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 100);
    const t0 = Date.now();
    const r = await executeTool(
      root,
      'shell',
      { command: LONG_RUNNING, timeout_ms: 600_000 },
      { signal: ctrl.signal },
    );
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(r.ok).toBe(false);
    // A user stop must not be reported as the command timing out.
    expect(r.timeout).toBeUndefined();
  });

  it('timeout_ms does not shorten a background shell', async () => {
    const m = new ShellManager();
    const ctx = { shells: m };
    const root = tempRoot();
    const started = await executeTool(
      root,
      'shell',
      { command: LONG_RUNNING, run_in_background: true, timeout_ms: 50 },
      ctx,
    );
    expect(started.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 250));
    const out = await executeTool(root, 'bash_output', { id: 1, wait_ms: 0 }, ctx);
    expect(out.ok).toBe(true);
    expect(out.output).toContain('running');
    expect(out.output).not.toContain('killed');
    await m.killAll();
  });
});

describe('line-ending aware edits through the tools (D49hw)', () => {
  const CRLF_FILE = 'a\r\nb\r\nc\r\n';

  it('apply_diff applies an LF block to a CRLF file and keeps CRLF endings', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'crlf.ts'), CRLF_FILE);
    const r = await executeTool(root, 'apply_diff', {
      path: 'crlf.ts',
      diffs: [{ search: 'b\nc', replace: 'B\nC' }],
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('applied 1 block(s)');
    const after = readFileSync(join(root, 'crlf.ts'), 'utf8');
    expect(after).toBe('a\r\nB\r\nC\r\n');
    expect(after.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('apply_patch applies an LF block to a CRLF file the same way', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'crlf.ts'), CRLF_FILE);
    const r = await executeTool(root, 'apply_patch', {
      patches: [
        {
          path: 'crlf.ts',
          diffs: [{ search: 'a\nb', replace: 'A\nB' }],
        },
      ],
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('patched 1 file(s)');
    expect(readFileSync(join(root, 'crlf.ts'), 'utf8')).toBe('A\r\nB\r\nc\r\n');
  });

  it('a genuine miss on a CRLF file reports the CRLF/LF hint to the model', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'crlf.ts'), CRLF_FILE);
    const r = await executeTool(root, 'apply_diff', {
      path: 'crlf.ts',
      diffs: [{ search: 'zz\nqq', replace: 'r\ns' }],
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain(
      'SEARCH not found (the file uses CRLF line endings; the search block uses LF)',
    );
    expect(readFileSync(join(root, 'crlf.ts'), 'utf8')).toBe(CRLF_FILE);
  });
});

describe('the shell description says how Windows runs the command (D49jd, D49jh P7)', () => {
  it('names cmd.exe, both PowerShell forms, the program lookup and the exit-0 meaning on Windows only', () => {
    const win = toolDeclarations({ platform: 'win32' }).find((d) => d.name === 'shell');
    expect(win).toBeDefined();
    expect(win!.description).toContain('On Windows the command runs through cmd.exe (ComSpec): write cmd syntax.');
    expect(win!.description).toContain(
      'To run PowerShell from it, use powershell -NoProfile -Command "..." on one line with single quotes inside, or write the script to a file and run powershell -NoProfile -File <file> instead of nesting quotes on the command line.',
    );
    expect(win!.description).toContain(
      'To find a program that is not on the PATH, try where.exe <name>, Get-Command <name>, Program Files, %LOCALAPPDATA%\\Programs, fnm, nvm, Volta, scoop, choco, and the PATH variables.',
    );
    expect(win!.description).toContain(
      'An empty output with exit code 0 means the command ran and printed nothing; a non-zero exit code is a failure — read the code before you conclude anything from the output.',
    );
    // Other hosts get the plain description: no Windows advice, no tokens spent.
    const mac = toolDeclarations({ platform: 'darwin' }).find((d) => d.name === 'shell');
    expect(mac!.description).not.toContain('cmd.exe');
    expect(mac!.description).not.toContain('where.exe');
    expect(mac!.description).toContain('Run a shell command inside the workspace root.');
  });
});

describe('an exit-0 shell command that printed nothing says so (D49jh H6 / D49ji)', () => {
  it('returns "exited 0 with no output" instead of an empty string', async () => {
    const root = tempRoot();
    const r = await executeTool(root, 'shell', { command: nodeCommand('') });
    expect(r).toEqual({ ok: true, output: 'exited 0 with no output' });
  });

  it('leaves real output alone and still reports a failing command plainly', async () => {
    const root = tempRoot();
    const withOut = await executeTool(root, 'shell', { command: nodeCommand("console.log('hi')") });
    expect(withOut.ok).toBe(true);
    expect(withOut.output).toContain('hi');
    expect(withOut.output).not.toContain('exited 0 with no output');
    const failed = await executeTool(root, 'shell', { command: nodeCommand('process.exit(1)') });
    expect(failed).toEqual({ ok: false, output: 'command failed' });
  });
});
