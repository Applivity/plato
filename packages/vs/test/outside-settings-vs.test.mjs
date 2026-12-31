/**
 * D49iz: the outside-project settings through the Visual Studio shim
 * (Core D49ix, shared host D49iw).
 *
 * What it proves, through the real sidecar host with the VS shim and a stub
 * model:
 *   - both settings start OFF: the settings payload carries
 *     `outside: { read: false, write: false }`, and the generated defaults the
 *     shim falls back to carry `plato.outside.read` and `plato.outside.write`
 *     as false;
 *   - OFF, a read outside still raises the ask card and a denial is honoured;
 *   - the page's `settings-outside-read` / `settings-outside-write` messages
 *     are stored by the shim (settings.json) and re-pushed in the payload;
 *   - the shared host passes the values to the run: read ON lets an outside
 *     read run with no card; write ON lets an outside write run with no card;
 *     write OFF (read still ON) still raises the write card and a denial
 *     writes nothing; read OFF again raises the read card;
 *   - read ON turns on the absolute @ listing (`file-list.outsideRead`,
 *     `path-list` one folder: folders then files, dot and protected names
 *     skipped); read OFF answers an empty list;
 *   - the protected-files notice "Read 1 protected file: config.vs-secret."
 *     is emitted on the first run of a conversation, not on later runs, and
 *     again after a new chat; D49ke/D49kg: it is a quiet notice — kept in the
 *     run record with quiet: true, never posted to the chat.
 *
 * The native dialog is not needed here. The page's switches are pinned by the
 * VS Code lane's render suite; this test proves the VS shim stores and applies
 * the same two settings.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-outside-settings-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-outside-settings-root-'));
const AWAY = mkdtempSync(join(tmpdir(), 'plato-vs-outside-settings-away-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

const require = createRequire(import.meta.url);

const ONE = join(AWAY, 'one.txt');
const TWO = join(AWAY, 'two.txt');
const THREE = join(AWAY, 'three.txt');
const ZERO = join(AWAY, 'zero.txt');
const WRITTEN = join(AWAY, 'written.txt');
const DENIED = join(AWAY, 'denied.txt');
const DENIED_WRITE = join(AWAY, 'denied-write.txt');
writeFileSync(ZERO, 'zero outside fact\n', 'utf8');
writeFileSync(ONE, 'first outside fact\n', 'utf8');
writeFileSync(TWO, 'second outside fact\n', 'utf8');
writeFileSync(THREE, 'third outside fact\n', 'utf8');
writeFileSync(join(ROOT, 'inside.txt'), 'inside\n', 'utf8');
writeFileSync(
  join(ROOT, 'config.vs-secret'),
  'API_KEY=sk-live-vs-0001\n',
  'utf8',
);

// One folder outside the workspace, under the test HOME (homedir()).
const DEMO = join(HOME, 'outside-demo');
mkdirSync(join(DEMO, 'b-dir'), { recursive: true });
writeFileSync(join(DEMO, 'a.txt'), 'a\n', 'utf8');
writeFileSync(join(DEMO, 'skip.vs-secret'), 'K=V\n', 'utf8');
writeFileSync(join(DEMO, '.hidden.txt'), 'h\n', 'utf8');

mkdirSync(STATE, { recursive: true });
// Auto mode, so a write needs no ordinary tool-approval card: the outside
// card (when the setting is off) is the only question this test answers.
writeFileSync(
  join(STATE, 'workspace-state.json'),
  JSON.stringify({ 'plato.chatMode': 'auto', 'plato.chatLog': [] }),
  'utf8',
);

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port =
        typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const port = await freePort();
const stub = spawn(
  process.execPath,
  [join(REPO, 'scripts/field/stub-model.mjs')],
  {
    env: { ...process.env, PLATO_STUB_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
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

async function setScript(steps) {
  const response = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps }),
  });
  assert.equal(response.status, 200, 'the stub accepted the script');
}

async function stubLog() {
  return await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
}

const posts = [];
const waiters = [];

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
  async request() {
    return {};
  },
};

const { start } = require('../dist/plato-host.cjs');

function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `timeout waiting for ${label}. recent posts: ${posts
              .slice(from)
              .slice(-12)
              .map((p) => p?.type ?? '?')
              .join(', ')}`,
          ),
        ),
      timeoutMs,
    );
    waiters.push({
      predicate,
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
  });
}

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const runStart = (text) => ({ type: 'ask', text });

async function lastToolText() {
  const log = await stubLog();
  const turns = log.log ?? [];
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const results = turns[i].toolResults ?? [];
    if (results.length > 0) return results.map((r) => r.head).join('\n');
  }
  return '';
}

function settingsFile() {
  return JSON.parse(readFileSync(join(STATE, 'settings.json'), 'utf8'));
}

const noticeTexts = (list) =>
  list.filter((m) => m.type === 'notice').map((m) => String(m.text));

// D49kg: quiet notices stay on the bus and in the run record; they are not
// posted to the chat. The runs are the sidecar's JSONL files under
// ~/.plato/runs/<project key>/.
const RUN_DIR = join(
  HOME,
  '.plato',
  'runs',
  createHash('sha1').update(ROOT).digest('hex').slice(0, 8),
);
function recordNotices() {
  const events = [];
  if (!existsSync(RUN_DIR)) return events;
  for (const file of readdirSync(RUN_DIR).filter((f) => f.endsWith('.jsonl')).sort()) {
    for (const line of readFileSync(join(RUN_DIR, file), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e.type === 'notice') events.push(e);
      } catch {
        // a partial last line of a running file
      }
    }
  }
  return events;
}
const PROTECTED = 'Read 1 protected file: config.vs-secret.';
const protectedRecord = () =>
  recordNotices().filter((e) => String(e.text ?? '') === PROTECTED);

let failure = null;
let host = null;
try {
  /* ---- generated defaults: the two keys, both false ------------------- */
  const defaults = readFileSync(join(HERE, '..', 'host', 'defaults.ts'), 'utf8');
  assert.ok(
    defaults.includes('"plato.outside.read": false') &&
      defaults.includes('"plato.outside.write": false'),
    'the generated VS defaults carry both outside settings as false',
  );

  host = start({
    root: ROOT,
    stateDir: STATE,
    settings: {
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
      'plato.compaction.threshold': 0.8,
      'plato.secrets.protect': ['*.vs-secret'],
      'plato.search.respectGitignore': false,
    },
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });

  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore');

  /* ---- 1. Payload defaults: both off --------------------------------- */
  let mark = posts.length;
  host.receive({ type: 'openSettings' });
  let payload = await waitPost(
    (m) => m.type === 'settings' && m.open === true,
    'the settings payload',
    mark,
  );
  assert.deepEqual(
    payload.outside,
    { read: false, write: false },
    'both outside settings start off',
  );

  /* ---- 2. OFF: a read outside still asks; deny is honoured ------------ */
  await setScript([
    { calls: [{ tool: 'read_file', args: { path: ZERO } }] },
    { text: 'Could not read it.' },
  ]);
  mark = posts.length;
  host.receive(runStart('read outside with the setting off'));
  const offCard = await waitPost(
    (m) => m.type === 'outside-read',
    'the outside card with the setting off',
    mark,
  );
  assert.equal(offCard.kind, 'read', 'the default-off card is a read card');
  assert.equal(offCard.abs, ZERO, 'the card names the outside path');
  host.receive({ type: 'outside-answer', value: 'deny' });
  await waitPost((m) => m.type === 'done', 'the default-off run', mark);
  assert.doesNotMatch(await lastToolText(), /zero outside fact/, 'nothing was read with the setting off');
  await settle();
  assert.ok(
    !noticeTexts(posts.slice(mark)).some((t) => /protected file/.test(t)),
    'the protected-files line is quiet: it is not posted to the chat',
  );
  const firstProtected = protectedRecord();
  assert.equal(
    firstProtected.length,
    1,
    `the run record keeps one protected-files notice (got ${firstProtected.length})`,
  );
  assert.equal(
    firstProtected[0].text,
    PROTECTED,
    'the record names the protected file',
  );
  assert.equal(firstProtected[0].quiet, true, 'the notice is marked quiet in the record');

  /* ---- 3. Read ON: stored by the shim and re-pushed -------------------- */
  await settle();
  mark = posts.length;
  const started = Date.now();
  host.receive({ type: 'settings-outside-read', value: true });
  payload = await waitPost(
    (m) => m.type === 'settings' && m.outside?.read === true,
    'settings with read on',
    mark,
  );
  const elapsed = Date.now() - started;
  assert.equal(payload.outside.write, false, 'turning read on leaves write off');
  assert.ok(
    elapsed < 950,
    `the shim's configuration-change event reached the host (${elapsed} ms; the 1 s fallback would mean the event never fired)`,
  );
  let stored = settingsFile();
  assert.equal(stored['plato.outside.read'], true, 'read on is persisted to settings.json');
  assert.equal(stored['plato.outside.write'], undefined, 'write stays unset');

  /* ---- 4. Read ON: the absolute @ listing ------------------------------ */
  mark = posts.length;
  host.receive({ type: 'file-list' });
  let fl = await waitPost((m) => m.type === 'file-list', 'the file list', mark);
  assert.equal(fl.outsideRead, true, 'the @ menu is told read is on');

  mark = posts.length;
  host.receive({ type: 'path-list', dir: '~/outside-demo/', fragment: '' });
  let pl = await waitPost(
    (m) => m.type === 'path-list' && m.dir === '~/outside-demo/',
    'the ~/ listing',
    mark,
  );
  assert.deepEqual(
    pl.entries.map((e) => `${e.kind}:${e.path}`),
    ['dir:~/outside-demo/b-dir', 'file:~/outside-demo/a.txt'],
    'one folder, folders then files, dot and protected names skipped',
  );

  // The shared host lists two typed forms: `/…` and `~/…`. A Windows drive
  // path is neither (the page never asks with one), so this check runs on
  // POSIX only where the absolute form starts with `/`.
  if (process.platform !== 'win32') {
    mark = posts.length;
    const absDir = DEMO.replace(/\\/g, '/') + '/';
    host.receive({ type: 'path-list', dir: absDir, fragment: 'a' });
    pl = await waitPost(
      (m) => m.type === 'path-list' && m.dir === absDir,
      'the /abs listing',
      mark,
    );
    assert.deepEqual(
      pl.entries.map((e) => e.path),
      [absDir + 'a.txt'],
      'an absolute directory answers with absolute paths, filtered by the fragment',
    );
  }

  /* ---- 5. Read ON, write OFF: a read runs with no card ---------------- */
  await settle();
  await setScript([
    { calls: [{ tool: 'read_file', args: { path: ONE } }] },
    { text: 'Read it.' },
  ]);
  mark = posts.length;
  host.receive(runStart('read outside with the setting on'));
  await waitPost((m) => m.type === 'done', 'the read-on run', mark);
  assert.equal(
    posts.slice(mark).filter((m) => m.type === 'outside-read').length,
    0,
    'read ON lets an outside read run with no card',
  );
  assert.match(await lastToolText(), /first outside fact/, 'the outside file was read');
  assert.ok(
    noticeTexts(posts.slice(mark)).every((t) => !/protected file/.test(t)),
    'the second run in the same chat does not repeat the protected-files notice',
  );

  /* ---- 6. Write ON: stored and re-pushed ------------------------------- */
  await settle();
  mark = posts.length;
  host.receive({ type: 'settings-outside-write', value: true });
  payload = await waitPost(
    (m) => m.type === 'settings' && m.outside?.write === true,
    'settings with write on',
    mark,
  );
  assert.equal(payload.outside.read, true, 'turning write on leaves read on');
  stored = settingsFile();
  assert.equal(stored['plato.outside.write'], true, 'write on is persisted');

  /* ---- 7. Read ON + write ON: an outside write runs with no card ------- */
  await settle();
  await setScript([
    { calls: [{ tool: 'write_file', args: { path: WRITTEN, content: 'outside write\n' } }] },
    { text: 'Wrote it.' },
  ]);
  mark = posts.length;
  host.receive(runStart('write outside with the setting on'));
  await waitPost((m) => m.type === 'done', 'the write-on run', mark);
  assert.equal(
    posts.slice(mark).filter((m) => m.type === 'outside-read').length,
    0,
    'write ON lets an outside write run with no card',
  );
  assert.equal(
    existsSync(WRITTEN) && readFileSync(WRITTEN, 'utf8') === 'outside write\n',
    true,
    'the outside write landed',
  );
  assert.ok(
    noticeTexts(posts.slice(mark)).every((t) => !/protected file/.test(t)),
    'the notice stays silent on a later run',
  );

  /* ---- 8. Write OFF (read still ON): the write card is back ----------- */
  await settle();
  mark = posts.length;
  host.receive({ type: 'settings-outside-write', value: false });
  payload = await waitPost(
    (m) => m.type === 'settings' && m.outside?.write === false && m.outside?.read === true,
    'settings with write off',
    mark,
  );
  assert.equal(payload.outside.read, true, 'read stays on');

  await settle();
  await setScript([
    { calls: [{ tool: 'write_file', args: { path: DENIED, content: 'must not land\n' } }] },
    { text: 'Not written.' },
  ]);
  mark = posts.length;
  host.receive(runStart('write outside with the write setting off'));
  const writeCard = await waitPost(
    (m) => m.type === 'outside-read',
    'the write card',
    mark,
  );
  assert.equal(writeCard.kind, 'write', 'read ON does not approve a write');
  assert.equal(writeCard.title, 'Write a file outside the project?');
  host.receive({ type: 'outside-answer', value: 'deny' });
  await waitPost((m) => m.type === 'done', 'the write-denied run', mark);
  assert.equal(existsSync(DENIED), false, 'the denied outside write wrote nothing');
  assert.match(await lastToolText(), /declined to write/, 'the model is told the write was declined');

  /* ---- 9. Read OFF again: store, file list, listing, the card --------- */
  await settle();
  mark = posts.length;
  host.receive({ type: 'settings-outside-read', value: false });
  payload = await waitPost(
    (m) => m.type === 'settings' && m.outside?.read === false,
    'settings with read off',
    mark,
  );
  assert.deepEqual(payload.outside, { read: false, write: false }, 'both settings are off again');
  stored = settingsFile();
  assert.equal(stored['plato.outside.read'], false, 'read off is persisted');

  mark = posts.length;
  host.receive({ type: 'file-list' });
  fl = await waitPost((m) => m.type === 'file-list', 'the file list with read off', mark);
  assert.equal(fl.outsideRead, false, 'the @ menu is told read is off again');

  mark = posts.length;
  host.receive({ type: 'path-list', dir: '~/outside-demo/', fragment: '' });
  pl = await waitPost(
    (m) => m.type === 'path-list' && m.dir === '~/outside-demo/',
    'the listing with read off',
    mark,
  );
  assert.equal(pl.entries.length, 0, 'read off offers no outside folder');

  await settle();
  await setScript([
    { calls: [{ tool: 'read_file', args: { path: TWO } }] },
    { text: 'Could not read it.' },
  ]);
  mark = posts.length;
  host.receive(runStart('read outside with the setting off again'));
  const readCard = await waitPost(
    (m) => m.type === 'outside-read',
    'the read card after read is off again',
    mark,
  );
  assert.equal(readCard.kind, 'read', 'read OFF asks again');
  host.receive({ type: 'outside-answer', value: 'deny' });
  await waitPost((m) => m.type === 'done', 'the read-off-again run', mark);
  assert.doesNotMatch(await lastToolText(), /second outside fact/, 'nothing was read');
  assert.ok(
    noticeTexts(posts.slice(mark)).every((t) => !/protected file/.test(t)),
    'the notice stays silent on the same chat',
  );

  /* ---- 10. New chat: the protected-files notice returns ---------------- */
  await settle();
  mark = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await settle(500);
  host.receive({ type: 'settings-outside-read', value: true });
  await waitPost(
    (m) => m.type === 'settings' && m.outside?.read === true,
    'settings with read on after the new chat',
    mark,
  );
  await settle();
  await setScript([
    { calls: [{ tool: 'read_file', args: { path: THREE } }] },
    { text: 'Read it.' },
  ]);
  mark = posts.length;
  host.receive(runStart('read outside in a new chat'));
  await waitPost((m) => m.type === 'done', 'the new-chat run', mark);
  assert.equal(
    posts.slice(mark).filter((m) => m.type === 'outside-read').length,
    0,
    'the read setting survives a new chat',
  );
  assert.match(await lastToolText(), /third outside fact/, 'the new-chat read ran');
  await settle();
  assert.ok(
    !noticeTexts(posts.slice(mark)).some((t) => /protected file/.test(t)),
    'the protected-files line stays quiet after a new chat too',
  );
  const afterNewChat = protectedRecord();
  assert.equal(
    afterNewChat.length,
    2,
    `the run record holds the notice again after a new chat (got ${afterNewChat.length})`,
  );
  assert.equal(
    afterNewChat[afterNewChat.length - 1].quiet,
    true,
    'the new-chat notice is marked quiet in the record',
  );

  host.panel()?.dispose();
  console.log(
    'PASS vs outside settings: defaults off, toggles stored, read/write policy reaches the run, path-list, protected notice once per chat',
  );
} catch (error) {
  failure = error;
  try {
    host?.panel()?.dispose();
  } catch {
    // dispose is best-effort on the failure path
  }
}

stub.kill();

if (failure !== null) {
  console.error('FAIL vs outside settings');
  console.error(failure instanceof Error ? failure.stack : failure);
  console.error(
    'last posts: ' + JSON.stringify(posts.slice(-12).map((p) => p?.type ?? '?')),
  );
  process.exitCode = 1;
}
