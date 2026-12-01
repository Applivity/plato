/**
 * Image store through the Visual Studio sidecar (2026-12-01, image round).
 *
 * The VS surface bundles the shared host unchanged, so normalise + store +
 * replay must arrive here too. This test is the one that fails on the host
 * before the round: a screenshot over the old 3 MB cap was refused outright,
 * and a later turn read the SOURCE file again.
 *
 * What it proves:
 *   1. an image over the old cap (about 4.4 MB) is accepted, normalised
 *      (long edge 2,000), and written to the attachment store; the accepted
 *      row names the stored copy, and its digest is over those bytes;
 *   2. the stored file is on disk, under this project's folder;
 *   3. the source can be DELETED and the next turn still sends the image,
 *      replaying the stored copy — no "no longer available" note.
 *
 * The PNG is generated here (noise + node:zlib), so it decodes: a header
 * copied over zeroes would fail the decoders and prove nothing. The stub
 * model is the field harness's, as every other VS host test uses.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-store-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-store-root-'));
const STATE = join(HOME, 'state');
const PLATO_HOME = join(HOME, '.plato');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

const require = createRequire(import.meta.url);

/* --------------------------------------------------------- generating PNGs */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

function ihdr(width, height) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(width, 0);
  b.writeUInt32BE(height, 4);
  b[8] = 8; // bit depth
  b[9] = 6; // colour type: RGBA
  return b;
}

/** A real 8-bit RGBA PNG whose noise keeps the file near the size its pixels imply. */
function pngOf(width, height, seed = 0x9e3779b9) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  let s = seed >>> 0;
  for (let y = 0; y < height; y += 1) {
    const at = y * stride;
    raw[at] = 0; // filter: none
    for (let x = 0; x < width * 4; x += 1) {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      raw[at + 1 + x] = s & 0xff;
    }
  }
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr(width, height)),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const digestOf = (buf) => createHash('sha256').update(buf).digest('hex');

/* ------------------------------------------------------------- the harness */

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const port = await freePort();
const stub = spawn(process.execPath, [join(REPO, 'scripts/field/stub-model.mjs')], {
  env: { ...process.env, PLATO_STUB_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stubStderr = '';
stub.stderr.on('data', (chunk) => {
  stubStderr += String(chunk);
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error(`stub did not start. stderr: ${stubStderr}`)),
    15_000,
  );
  stub.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening')) {
      clearTimeout(timer);
      resolve();
    }
  });
  stub.once('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`stub exited ${code}. stderr: ${stubStderr}`));
  });
});

const posts = [];
const waiters = [];
const dialogAnswers = [];

const transport = {
  html: '',
  setHtml(html) {
    transport.html = html;
  },
  post(message) {
    posts.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.predicate(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  },
  reveal() {},
  disposed() {},
  async request(method) {
    if (method === 'ui.openDialog') return dialogAnswers.shift();
    return undefined;
  },
};

const { start } = require('../dist/plato-host.cjs');

function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const recent = posts.slice(from).slice(-12).map((p) => p?.type ?? '?').join(', ');
      reject(new Error(`timeout waiting for ${label}. recent posts: ${recent}`));
    }, timeoutMs);
    waiters.push({
      predicate,
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
  });
}

async function setScript(steps) {
  const response = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps }),
  });
  assert.equal(response.status, 200, 'the stub accepted the script');
}

async function agentTurn() {
  const log = await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
  const turns = log.log.filter((entry) => entry.toolsOffered > 0);
  assert.ok(turns.length > 0, 'the stub recorded an agent turn');
  return turns[turns.length - 1];
}

const settings = {
  'plato.connections': [
    {
      id: 'stub',
      kind: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      models: ['stub-model'],
    },
  ],
  'plato.model': 'stub:stub-model',
  'plato.reasoning': 'off',
  'plato.orchestration': 'solo',
};

let failure = null;
try {
  mkdirSync(STATE, { recursive: true });
  mkdirSync(PLATO_HOME, { recursive: true });

  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });

  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore');

  const projectKey = createHash('sha1').update(ROOT).digest('hex').slice(0, 8);
  const STORE_DIR = join(PLATO_HOME, 'attachments', projectKey);

  /* ---- 1. An image over the old cap is accepted and stored ------------ */
  // 2200 x 500 of noise: about 4.4 MB, over the 3 MB cap that refused it
  // before this round, and a long edge over 2,000 so normalisation shows.
  const source = join(ROOT, 'big-shot.png');
  writeFileSync(source, pngOf(2200, 500));
  const sourceBytes = readFileSync(source);
  assert.ok(sourceBytes.length > 3 * 1024 * 1024, 'the fixture is over the old cap');
  assert.ok(sourceBytes.length < 20 * 1024 * 1024, 'and under the new cap');

  let mark = posts.length;
  dialogAnswers.push({ paths: [source] });
  host.receive({ type: 'attach' });
  const attached = await waitPost((m) => m.type === 'attach-result', 'the attach result', mark);
  assert.deepEqual(attached.rejected, [], JSON.stringify(attached.rejected));
  assert.equal(attached.accepted.length, 1, 'an image over the old cap is accepted');
  const img = attached.accepted[0];
  assert.equal(img.image, true, 'it is an image');
  assert.ok(img.size < sourceBytes.length, 'the accepted size is the NORMALISED size');

  // The store is keyed by the project and named by the digest of the bytes.
  const storedNames = existsSync(STORE_DIR) ? readdirSync(STORE_DIR) : [];
  assert.equal(storedNames.length, 1, 'one image was written to the attachment store');
  assert.match(storedNames[0], /^[0-9a-f]{64}\.png$/, 'the store name is the digest');
  const stored = join(STORE_DIR, storedNames[0]);
  assert.equal(statSync(stored).size, img.size, 'the stored file is the accepted size');
  assert.equal(digestOf(readFileSync(stored)), storedNames[0].slice(0, 64), 'the digest is over it');
  assert.notEqual(digestOf(sourceBytes), storedNames[0].slice(0, 64), 'and it is not the source bytes');

  await setScript([{ text: 'I can see the big screenshot.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Look at the big screenshot.' });
  await waitPost((m) => m.type === 'done' || m.type === 'error', 'the first run', mark);
  let turn = await agentTurn();
  assert.equal(turn.imageParts, 1, 'the big image reached the model');

  /* ---- 2. The source may go: replay reads the store ------------------- */
  rmSync(source);
  await setScript([{ text: 'Still the same picture.' }]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'And now that the file is gone?' });
  await waitPost((m) => m.type === 'done' || m.type === 'error', 'the replay run', mark);
  turn = await agentTurn();
  assert.equal(turn.imageParts, 1, 'a deleted source still replays from the store');
  assert.equal(
    turn.userTexts.some((t) => /no longer available/.test(t)),
    false,
    'and the turn carries no "gone" note',
  );

  host.panel()?.dispose();
  console.log('PASS image store: over the old cap, stored, replays without its source');
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) {
  console.error('FAIL image store: over the old cap, stored, replays without its source');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exitCode = 1;
}
