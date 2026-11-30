import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatProvider, TurnRequest, TurnResponse } from '@applivity/plato-core';
import { MAX_MESSAGE_ATTACH_FILES, textCutNote } from '@applivity/plato-core';
import {
  attachedNotice,
  messageTotalNotice,
  taskAttachments,
  tooManyFilesSentence,
} from '../src/attachments.js';
import type { PlatoConfig } from '../src/config.js';
import { Session } from '../src/session.js';

const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A real 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function pngFiles(dir: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const path = join(dir, `shot-${index + 1}.png`);
    writeFileSync(path, PNG);
    return path;
  });
}

/** A file whose bytes start with the PDF header and fill the rest. */
function pdfFile(dir: string, name: string, bytes: number): string {
  const path = join(dir, name);
  const header = Buffer.from('%PDF-1.4\n');
  writeFileSync(path, Buffer.concat([header, Buffer.alloc(Math.max(0, bytes - header.length))]));
  return path;
}

describe('the attachment limits', () => {
  it('refuses the twenty-first file with the count sentence', async () => {
    const root = tempDir('plato-limits-root-');
    const files = pngFiles(root, MAX_MESSAGE_ATTACH_FILES + 1);
    const attached = await taskAttachments(
      files.map((path) => `@${path}`).join(' '),
      root,
    );
    expect(attached.stored).toHaveLength(MAX_MESSAGE_ATTACH_FILES);
    expect(attached.rejected).toHaveLength(1);
    expect(attached.rejected[0]?.sentence).toBe(
      'That is 21 files. One message can hold 20 — remove a file, or send it in a second message.',
    );
    expect(attached.rejected[0]?.sentence).toBe(tooManyFilesSentence(21));
  });

  it('accepts exactly twenty files', async () => {
    const root = tempDir('plato-limits-root-');
    const files = pngFiles(root, MAX_MESSAGE_ATTACH_FILES);
    const attached = await taskAttachments(
      files.map((path) => `@${path}`).join(' '),
      root,
    );
    expect(attached.stored).toHaveLength(MAX_MESSAGE_ATTACH_FILES);
    expect(attached.rejected).toEqual([]);
  });

  it('names the file and its size when an image is over the cap', async () => {
    const root = tempDir('plato-limits-root-');
    const path = join(root, 'shot.png');
    // The loader checks the size before the bytes, so the content need not be
    // a PNG for this cause.
    writeFileSync(path, Buffer.alloc(4 * 1024 * 1024));
    const attached = await taskAttachments(`@${path}`, root);
    expect(attached.stored).toEqual([]);
    expect(attached.rejected[0]?.sentence).toBe(
      'shot.png is 4 MB. One image can be at most 3 MB.',
    );
  });

  it('refuses a file that takes the message over the total', async () => {
    const root = tempDir('plato-limits-root-');
    const first = pdfFile(root, 'first.pdf', 6 * 1024 * 1024);
    const second = pdfFile(root, 'second.pdf', 6 * 1024 * 1024);
    const attached = await taskAttachments(`@${first} @${second}`, root);
    expect(attached.stored).toHaveLength(1);
    expect(attached.documents).toHaveLength(1);
    expect(attached.rejected[0]?.sentence).toBe(
      'These files add up to 12 MB. One message can hold 10 MB — remove a file, or send it in a second message.',
    );
  });

  it('accepts a message at the total exactly', async () => {
    const root = tempDir('plato-limits-root-');
    const first = pdfFile(root, 'first.pdf', 5 * 1024 * 1024);
    const second = pdfFile(root, 'second.pdf', 5 * 1024 * 1024);
    const attached = await taskAttachments(`@${first} @${second}`, root);
    expect(attached.rejected).toEqual([]);
    expect(attached.stored).toHaveLength(2);
    expect(attached.documents).toHaveLength(2);
  });

  it('accepts a PDF by its bytes and stores a pointer, not the bytes', async () => {
    const root = tempDir('plato-limits-root-');
    const path = pdfFile(root, 'spec.pdf', 1024);
    const attached = await taskAttachments(`@${path} read this`, root);
    expect(attached.rejected).toEqual([]);
    expect(attached.documents).toEqual([
      { mime: 'application/pdf', data: readFileSync(path).toString('base64'), name: 'spec.pdf' },
    ]);
    expect(attached.stored).toEqual([
      {
        kind: 'pdf',
        path,
        name: 'spec.pdf',
        size: 1024,
        digest: createHash('sha256').update(readFileSync(path)).digest('hex'),
      },
    ]);
  });

  it('tells a PDF from text by the bytes, not the name', async () => {
    const root = tempDir('plato-limits-root-');
    const pdfNamedTxt = join(root, 'report.txt');
    writeFileSync(pdfNamedTxt, '%PDF-1.4\nbody');
    const textNamedPdf = join(root, 'notes.pdf');
    writeFileSync(textNamedPdf, 'plain words');
    const attached = await taskAttachments(`@${pdfNamedTxt} @${textNamedPdf}`, root);
    expect(attached.stored[0]?.kind).toBe('pdf');
    expect(attached.stored[1]?.kind).toBe('text');
  });

  it('names the file and its size when a PDF is over the cap', async () => {
    const root = tempDir('plato-limits-root-');
    const path = pdfFile(root, 'spec.pdf', 9 * 1024 * 1024);
    const attached = await taskAttachments(`@${path}`, root);
    expect(attached.stored).toEqual([]);
    expect(attached.rejected[0]?.sentence).toBe(
      'spec.pdf is 9 MB. One PDF can be at most 8 MB.',
    );
  });

  it('refuses a text file over the character cap', async () => {
    const root = tempDir('plato-limits-root-');
    const path = join(root, 'huge.txt');
    writeFileSync(path, 'x'.repeat(1_500_000));
    const attached = await taskAttachments(`@${path}`, root);
    expect(attached.stored).toEqual([]);
    expect(attached.rejected[0]?.sentence).toBe(
      'huge.txt is 1.4 MB. One text file can be at most 1 MB.',
    );
  });

  it('includes text up to one message budget and appends core\'s cut note', async () => {
    const root = tempDir('plato-limits-root-');
    const first = join(root, 'first.txt');
    const second = join(root, 'second.txt');
    writeFileSync(first, 'a'.repeat(300_000));
    writeFileSync(second, 'b'.repeat(300_000));
    const attached = await taskAttachments(`@${first} @${second}`, root);
    expect(attached.rejected).toEqual([]);
    expect(attached.stored[0]).toMatchObject({ kind: 'text', size: 300_000 });
    expect(attached.stored[1]).toMatchObject({ kind: 'text', size: 300_000, path: second });
    expect((attached.stored[0] as { body: string }).body).toHaveLength(300_000);
    // Only the remaining 100,000 characters of the second file are sent.
    expect((attached.stored[1] as { body: string }).body).toHaveLength(100_000);
    expect(attached.task).toContain('b'.repeat(100_000));
    expect(attached.task).not.toContain('b'.repeat(100_001));
    expect(attached.task).toContain(textCutNote(second));
  });

  it('shows a text file\'s real size, not the included part', () => {
    expect(
      attachedNotice({
        kind: 'text',
        name: 'huge.txt',
        size: 1_500_000,
        body: 'x'.repeat(400_000),
      }),
    ).toBe('Attached huge.txt — 1.4 MB.');
  });

  it('says what was attached and how large it is', () => {
    expect(
      attachedNotice({
        kind: 'image',
        path: '/tmp/shot.png',
        name: 'shot.png',
        size: 68,
        mime: 'image/png',
        digest: 'ab',
      }),
    ).toBe('Attached shot.png — 68 bytes.');
    expect(attachedNotice({ kind: 'text', name: 'notes.txt', body: 'alpha' })).toBe(
      'Attached notes.txt — 5 bytes.',
    );
  });

  it('shows the size line in the session when a file is accepted', async () => {
    const dir = tempDir('plato-limits-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const path = join(dir, 'shot.png');
    writeFileSync(path, PNG);
    const active = openSession(dir, root);
    await active.submit(`@${path} what is this?`);
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      `Attached shot.png — ${PNG.length} bytes.`,
    );
  });

  it('says how full the message is, once, when it is near the total', async () => {
    const dir = tempDir('plato-limits-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const first = pdfFile(dir, 'first.pdf', 5 * 1024 * 1024);
    const second = pdfFile(dir, 'second.pdf', 3_200_000);
    const active = openSession(dir, root);
    await active.submit(`@${first} @${second}`);
    const lines = active
      .getSnapshot()
      .rows.map((row) => row.text)
      .filter((text) => text.startsWith('This message:'));
    expect(lines).toEqual(['This message: 8.1 of 10 MB.']);
  });

  it('counts the exact 80% mark as near the total', async () => {
    const dir = tempDir('plato-limits-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const first = pdfFile(dir, 'first.pdf', 4 * 1024 * 1024);
    const second = pdfFile(dir, 'second.pdf', 4 * 1024 * 1024);
    const active = openSession(dir, root);
    await active.submit(`@${first} @${second}`);
    expect(
      active
        .getSnapshot()
        .rows.map((row) => row.text)
        .filter((text) => text.startsWith('This message:')),
    ).toEqual(['This message: 8 of 10 MB.']);
  });

  it('says nothing about the total when the message is light', async () => {
    const dir = tempDir('plato-limits-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const path = pdfFile(dir, 'small.pdf', 4 * 1024 * 1024);
    const active = openSession(dir, root);
    await active.submit(`@${path}`);
    expect(
      active
        .getSnapshot()
        .rows.map((row) => row.text)
        .some((text) => text.startsWith('This message:')),
    ).toBe(false);
  });

  it('names the used and total figures the way the founder asked', () => {
    expect(messageTotalNotice(8_500_000)).toBe('This message: 8.1 of 10 MB.');
  });
});

/** A session with a provider that answers at once, for the notice tests. */
function openSession(dir: string, root: string): Session {
  const config: PlatoConfig = {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode: 'edit',
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
  };
  const provider: ChatProvider = {
    id: 'openai',
    async completeTurn(_request: TurnRequest): Promise<TurnResponse> {
      return {
        content: [{ type: 'text', text: 'Reply.' }],
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'stop',
      };
    },
  };
  return new Session({
    root,
    config,
    env: {
      PLATO_CONFIG_DIR: join(dir, 'config'),
      PLATO_DATA_DIR: join(dir, 'data'),
      PLATO_HOME: join(dir, 'home'),
      PLATO_DISABLE_KEYRING: '1',
    },
    provider,
    fetchImpl: (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch,
  });
}
