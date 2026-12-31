import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatProvider, TurnRequest, TurnResponse } from '@applivity/plato-core';
import { DocumentsUnsupportedError, textCutNote } from '@applivity/plato-core';
import { REPLAY_IMAGE_LIMIT, replayAttachments } from '../src/attachments.js';
import type { ChatRow, StoredAttachment } from '../src/compaction.js';
import type { PlatoConfig } from '../src/config.js';
import { Session } from '../src/session.js';
import { latestSession } from '../src/sessions.js';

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

// A real 1x1 PNG, and a second one so a digest can differ.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const PDF = Buffer.from('%PDF-1.4\nbody');

function digestOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Where these tests keep their normalised copies. */
function storeFor(home: string): { home: string; projectKey: string } {
  return { home, projectKey: 'test-project' };
}

/** Put these bytes in the attachment store and return a row that points at them. */
function storedImage(home: string, name: string, bytes: Buffer = PNG): StoredAttachment {
  const dir = join(home, 'attachments', 'test-project');
  mkdirSync(dir, { recursive: true });
  const storedName = `${digestOf(bytes)}.png`;
  writeFileSync(join(dir, storedName), bytes);
  return {
    kind: 'image',
    storedName,
    sourcePath: join(home, 'source', name),
    sourceSha256: digestOf(bytes),
    name,
    mime: 'image/png',
    width: 1,
    height: 1,
    bytes: bytes.length,
  };
}

/** A row saved before the attachment store (2026-12-01): replayed from its source. */
function legacyImage(path: string, bytes: Buffer = PNG): StoredAttachment {
  return {
    kind: 'image',
    sourcePath: path,
    sourceSha256: digestOf(bytes),
    name: path.slice(path.lastIndexOf('/') + 1),
    mime: 'image/png',
    bytes: bytes.length,
  };
}

function pdfAttachment(path: string, bytes = PDF): StoredAttachment {
  return {
    kind: 'pdf',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    size: bytes.length,
    digest: digestOf(bytes),
  };
}

function userRow(text: string, attachments?: StoredAttachment[]): ChatRow {
  return { k: 'msg', cls: 'you', text, ...(attachments === undefined ? {} : { attachments }) };
}

describe('replaying what earlier turns carried', () => {
  it('replays a text attachment word for word', async () => {
    const root = tempDir('plato-replay-root-');
    const rows = [
      userRow('look at this', [{ kind: 'text', name: 'notes.txt', body: 'alpha\nbeta' }]),
    ];
    const out = await replayAttachments(rows, root, storeFor(root));
    expect(out[0]?.text).toBe(
      'look at this\n\n[attachment: notes.txt]\n```\nalpha\nbeta\n```',
    );
    expect(out[0]?.images).toBeUndefined();
  });

  it('carries the newest images and leaves a placeholder on the older ones', async () => {
    const root = tempDir('plato-replay-root-');
    const rows: ChatRow[] = [];
    const count = REPLAY_IMAGE_LIMIT + 1;
    for (let index = 1; index <= count; index += 1) {
      rows.push(userRow(`image ${index}`, [storedImage(root, `image-${index}.png`)]));
    }
    const out = await replayAttachments(rows, root, storeFor(root));
    expect(REPLAY_IMAGE_LIMIT).toBe(5);
    // The oldest is a note now; it keeps its text and carries no bytes.
    expect(out[0]?.images).toBeUndefined();
    expect(out[0]?.text).toBe('image 1\n\n[image: image-1.png — not included]');
    for (const row of out.slice(1)) {
      expect(row.images).toEqual([
        { mime: 'image/png', data: PNG.toString('base64'), width: 1, height: 1 },
      ]);
      // The newer rows keep their text and take no placeholder.
      expect(row.text).not.toContain('[image:');
    }
  });

  it('replays the stored copy after the source file is gone', async () => {
    const root = tempDir('plato-replay-root-');
    const row = userRow('see this', [storedImage(root, 'shot.png')]);
    const out = await replayAttachments([row], root, storeFor(root));
    expect(out[0]?.images).toEqual([
      { mime: 'image/png', data: PNG.toString('base64'), width: 1, height: 1 },
    ]);
  });

  it('says a stored image is gone when the store no longer has it', async () => {
    const root = tempDir('plato-replay-root-');
    const missing: StoredAttachment = {
      kind: 'image',
      storedName: `${'a'.repeat(64)}.png`,
      sourcePath: join(root, 'shot.png'),
      sourceSha256: digestOf(PNG),
      name: 'shot.png',
      mime: 'image/png',
      width: 1,
      height: 1,
      bytes: PNG.length,
    };
    const out = await replayAttachments([userRow('see this', [missing])], root, storeFor(root));
    expect(out[0]?.images).toBeUndefined();
    expect(out[0]?.text).toContain('[image: shot.png — no longer available]');
  });

  it('says a pre-store image is gone instead of replaying it silently', async () => {
    const root = tempDir('plato-replay-root-');
    const gone = join(root, 'swept.png');
    const rows = [userRow('see this', [legacyImage(gone)])];
    const out = await replayAttachments(rows, root, storeFor(root));
    expect(out[0]?.images).toBeUndefined();
    expect(out[0]?.text).toContain('[image: swept.png — no longer available]');
  });

  it('says a pre-store image changed instead of passing stale bytes off as the image', async () => {
    const root = tempDir('plato-replay-root-');
    const path = join(root, 'shot.png');
    writeFileSync(path, PNG);
    const stored = legacyImage(path, Buffer.from(PNG).reverse());
    const out = await replayAttachments([userRow('see this', [stored])], root, storeFor(root));
    expect(out[0]?.images).toBeUndefined();
    expect(out[0]?.text).toContain('[image: shot.png — changed since it was sent]');
  });

  it('replays the newest PDF only, and leaves the older one a placeholder', async () => {
    const root = tempDir('plato-replay-root-');
    const older = join(root, 'old.pdf');
    const newer = join(root, 'new.pdf');
    writeFileSync(older, PDF);
    writeFileSync(newer, PDF);
    const rows = [userRow('first', [pdfAttachment(older)]), userRow('second', [pdfAttachment(newer)])];
    const out = await replayAttachments(rows, root, storeFor(root));
    expect(out[0]?.documents).toBeUndefined();
    expect(out[0]?.text).toBe('first\n\n[PDF: old.pdf — not included]');
    expect(out[1]?.documents).toEqual([
      { mime: 'application/pdf', data: PDF.toString('base64'), name: 'new.pdf' },
    ]);
  });

  it('says a PDF is gone instead of replaying it silently', async () => {
    const root = tempDir('plato-replay-root-');
    const rows = [userRow('see this', [pdfAttachment(join(root, 'swept.pdf'))])];
    const out = await replayAttachments(rows, root, storeFor(root));
    expect(out[0]?.documents).toBeUndefined();
    expect(out[0]?.text).toContain('[PDF: swept.pdf — no longer available]');
  });

  it('says a PDF changed instead of passing stale bytes off as the file', async () => {
    const root = tempDir('plato-replay-root-');
    const path = join(root, 'spec.pdf');
    writeFileSync(path, Buffer.from('%PDF-1.4\nsomething else'));
    const out = await replayAttachments([userRow('see this', [pdfAttachment(path)])], root, storeFor(root));
    expect(out[0]?.documents).toBeUndefined();
    expect(out[0]?.text).toContain('[PDF: spec.pdf — changed since it was sent]');
  });

  it('replays a cut text attachment with the same note', async () => {
    const root = tempDir('plato-replay-root-');
    const path = join(root, 'big.txt');
    const rows = [
      userRow('see this', [
        {
          kind: 'text',
          path,
          name: 'big.txt',
          size: 1_000_000,
          body: 'x'.repeat(400_000),
        },
      ]),
    ];
    const out = await replayAttachments(rows, root, storeFor(root));
    expect(out[0]?.text).toContain(textCutNote(path));
    expect(out[0]?.text).toContain('x'.repeat(400_000));
  });

  it('leaves a row with no attachments exactly as it was', async () => {
    const root = tempDir('plato-replay-root-');
    const row = userRow('plain');
    const out = await replayAttachments([row], root, storeFor(root));
    expect(out[0]).toBe(row);
  });
});

/**
 * The wiring, through the real session: a message sent once stays usable in the
 * next turn, and the turn that is being sent rides the request once.
 */
describe('attachments across turns in a session', () => {
  const config: PlatoConfig = {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode: 'edit',
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
  };

  function capturing(): ChatProvider & { requests: TurnRequest[] } {
    const requests: TurnRequest[] = [];
    const provider: ChatProvider & { requests: TurnRequest[] } = {
      id: 'openai',
      requests,
      async completeTurn(request: TurnRequest): Promise<TurnResponse> {
        requests.push(request);
        return {
          content: [{ type: 'text', text: 'Reply.' }],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'stop',
        };
      },
    };
    return provider;
  }

  function environment(dir: string): Record<string, string> {
    return {
      PLATO_CONFIG_DIR: join(dir, 'config'),
      PLATO_DATA_DIR: join(dir, 'data'),
      PLATO_HOME: join(dir, 'home'),
      PLATO_DISABLE_KEYRING: '1',
    };
  }

  it('sends the new task once, not also as the last history turn', async () => {
    const dir = tempDir('plato-replay-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const provider = capturing();
    const active = new Session({
      root,
      config,
      env: environment(dir),
      provider,
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    await active.submit('first');
    await active.submit('second');
    const second = provider.requests[1]!;
    const texts = second.messages.flatMap((message) =>
      message.content.filter((block) => block.type === 'text').map((block) => block.text),
    );
    expect(texts.join('\n\n').split('second')).toHaveLength(2);
    expect(texts.join('\n\n').split('first')).toHaveLength(2);
  });

  it('sends the image once on its own turn and again on the next, and never the task twice', async () => {
    const dir = tempDir('plato-replay-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const env = environment(dir);
    const path = join(dir, 'shot.png');
    writeFileSync(path, PNG);
    const provider = capturing();
    const active = new Session({
      root,
      config,
      env,
      provider,
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });

    await active.submit(`@${path} what is this?`);
    await active.submit('and what else?');

    // The saved turn keeps the stored copy's name and the source's digest,
    // never the bytes.
    const saved = latestSession(root, env);
    const turn = saved?.log?.find((row) => row.k === 'msg' && row.cls === 'you');
    expect(turn?.attachments).toMatchObject([
      {
        kind: 'image',
        sourcePath: path,
        sourceSha256: digestOf(PNG),
        name: 'shot.png',
        mime: 'image/png',
        width: 1,
        height: 1,
      },
    ]);
    const storedRow = turn?.attachments?.[0];
    expect(storedRow?.kind === 'image' ? storedRow.storedName : undefined).toMatch(
      /^[0-9a-f]{64}\.png$/,
    );
    // The row log keeps the stored copy's name and the source's digest, never
    // the bytes; Full results keeps the exact canonical messages, image
    // included, in the session's raw history (D49kp).
    expect(JSON.stringify(saved?.log)).not.toContain(PNG.toString('base64').slice(0, 24));
    const rawImages = (saved?.rawMessages ?? []).flatMap((message) =>
      message.content.filter((block) => block.type === 'image'),
    );
    expect(rawImages).toHaveLength(1);

    const imagesIn = (request: TurnRequest): number =>
      request.messages.reduce(
        (n, message) => n + message.content.filter((block) => block.type === 'image').length,
        0,
      );
    const textsIn = (request: TurnRequest, needle: string): number =>
      request.messages.reduce(
        (n, message) =>
          n +
          message.content.filter((block) => block.type === 'text' && block.text.includes(needle))
            .length,
        0,
      );

    // The turn that was just sent rides the request once, with its image.
    expect(imagesIn(provider.requests[0]!)).toBe(1);
    expect(textsIn(provider.requests[0]!, 'what is this?')).toBe(1);

    // The next request replays the earlier image, and the new task only once.
    expect(imagesIn(provider.requests[1]!)).toBe(1);
    expect(textsIn(provider.requests[1]!, 'what is this?')).toBe(1);
    expect(textsIn(provider.requests[1]!, 'and what else?')).toBe(1);
  });

  it('replays an image from the store after the source file is deleted', async () => {
    const dir = tempDir('plato-replay-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const env = environment(dir);
    const path = join(dir, 'shot.png');
    writeFileSync(path, PNG);
    const provider = capturing();
    const active = new Session({
      root,
      config,
      env,
      provider,
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });

    await active.submit(`@${path} what is this?`);
    rmSync(path);
    await active.submit('and now?');

    const imagesIn = (request: TurnRequest): number =>
      request.messages.reduce(
        (n, message) => n + message.content.filter((block) => block.type === 'image').length,
        0,
      );
    expect(imagesIn(provider.requests[1]!)).toBe(1);
  });

  it('sends the PDF once on its own turn and again on the next', async () => {
    const dir = tempDir('plato-replay-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const env = environment(dir);
    const path = join(dir, 'spec.pdf');
    writeFileSync(path, PDF);
    const provider = capturing();
    const active = new Session({
      root,
      config,
      env,
      provider,
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });

    await active.submit(`@${path} read this`);
    await active.submit('and what does it say?');

    const documentsIn = (request: TurnRequest) =>
      request.messages.flatMap((message) =>
        message.content.filter((block) => block.type === 'document'),
      );
    expect(documentsIn(provider.requests[0]!).map((block) => block.name)).toEqual(['spec.pdf']);
    // The next request replays the earlier PDF, exactly once.
    expect(documentsIn(provider.requests[1]!).map((block) => block.name)).toEqual(['spec.pdf']);

    const saved = latestSession(root, env);
    const turn = saved?.log?.find((row) => row.k === 'msg' && row.cls === 'you');
    expect(turn?.attachments).toEqual([pdfAttachment(path)]);
    // The row log never carries the bytes; Full results keeps the exact
    // canonical messages, document included, in the session's raw history
    // (D49kp).
    expect(JSON.stringify(saved?.log)).not.toContain(PDF.toString('base64').slice(0, 16));
    const rawDocuments = (saved?.rawMessages ?? []).flatMap((message) =>
      message.content.filter((block) => block.type === 'document'),
    );
    expect(rawDocuments.map((block) => block.name)).toEqual(['spec.pdf']);
  });

  it('shows core\'s plain sentence when the model cannot read PDFs', async () => {
    const dir = tempDir('plato-replay-session-');
    const root = join(dir, 'root');
    mkdirSync(root);
    const path = join(dir, 'spec.pdf');
    writeFileSync(path, PDF);
    const provider: ChatProvider = {
      id: 'openai',
      async completeTurn(): Promise<TurnResponse> {
        throw new DocumentsUnsupportedError(400, 'documents are not supported', 'stub');
      },
    };
    const active = new Session({
      root,
      config,
      env: environment(dir),
      provider,
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    await active.submit(`@${path} read this`);
    const texts = active.getSnapshot().rows.map((row) => row.text);
    expect(texts).toContain('This model cannot read PDFs. Remove the PDF or switch models.');
  });
});
