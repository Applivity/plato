/**
 * Relay naming host test: Visual Studio windows under one PLATO_HOME.
 *
 * The founder's report: he asked one Visual Studio window's agent to message
 * the other; the agent said it had, and the other window never received it.
 * The fault was the NAME. `fallbackName()` is per process, so every window's
 * first chat published the same name, "Plato 2", and with a third live session
 * sharing it the pair was indistinguishable: one id got the message, the
 * window the person meant did not.
 *
 * What it proves, with every peer idle when each send runs (the probe is a
 * non-factor):
 *   1. the first chats publish DISTINCT names — the first keeps "Plato 2", the
 *      next publishes "Plato 2 (<4 of id>)" — and `list_sessions` shows each
 *      peer under its published name and its folder;
 *   2. a send by the full suffixed name lands at the intended window: a
 *      `relay-in` row, a started run and a stored message row there, and no
 *      `relay-in` row anywhere else;
 *   3. a send by the bare name reaches the window that kept the plain name,
 *      not a guess: the plain window is the one that receives, the suffixed
 *      ones receive nothing.
 *
 * WHY THREE WINDOWS, AND WHY THE THIRD SENDS. A chat is renamed by its own
 * title a second into its first run, and the registry follows the name — so
 * the window that holds the plain name stops holding it once it has run.
 * Every window that sends has run. The third window therefore sends both
 * messages, and the plain-name window stays idle until the bare send reaches
 * it, which is the only arrangement that keeps all three assertions exact.
 * This is also the founder's real shape: two windows and another session
 * sharing the stem.
 *
 * It does NOT prove WebView2 rendering or the Visual Studio tool-window
 * frames. It drives the same shared host the VS Code extension runs, under
 * the sidecar.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatValue } from './chat-state.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-names-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-names-root-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
mkdirSync(STATE, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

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
stub.stderr.on('data', (chunk) => { stubStderr += String(chunk); });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`stub did not start. stderr: ${stubStderr}`)), 15_000);
  stub.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening')) { clearTimeout(timer); resolve(); }
  });
  stub.once('exit', (code) => { clearTimeout(timer); reject(new Error(`stub exited ${code}. stderr: ${stubStderr}`)); });
});

async function setScript(steps) {
  const response = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps, observers: [] }),
  });
  assert.equal(response.status, 200, 'the stub accepted the script');
}

async function stubLog() {
  const response = await fetch(`http://127.0.0.1:${port}/__log`);
  return await response.json();
}

/** The tool results the model was shown for the newest turn whose task has `prompt`. */
async function resultsFor(prompt) {
  const log = await stubLog();
  const hits = log.log.filter((e) => {
    if (Number(e.toolsOffered) <= 0) return false;
    const texts = (e.userTexts || []).map(String).filter((t) => t.length > 0);
    return String(texts[texts.length - 1] || '').includes(prompt);
  });
  const turn = hits[hits.length - 1];
  return (turn?.toolResults || []).map((r) => String(r.head || '')).join('\n');
}

const settings = {
  'plato.connections': [
    { id: 'stub', kind: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, models: ['stub-model'] },
  ],
  'plato.model': 'stub:stub-model',
  'plato.reasoning': 'off',
  'plato.orchestration': 'solo',
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.secrets.allow': [],
  'plato.search.respectGitignore': false,
};
const settingsPath = join(STATE, 'settings.json');
writeFileSync(settingsPath, JSON.stringify(settings), 'utf8');

class Sidecar {
  constructor(name) {
    this.name = name;
    this.pending = new Map();
    this.posts = [];
    this.nextId = 1;
    this.child = spawn(process.execPath, [join(REPO, 'packages/vs/dist/plato-host.cjs')], {
      env: {
        ...process.env,
        HOME,
        USERPROFILE: HOME,
        PLATO_VS: '1',
        PLATO_VS_LOG: join(STATE, `${name}.log`),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.errors = '';
    this.child.stderr.on('data', (chunk) => { this.errors += String(chunk); });
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (line.trim().length === 0) return;
      const message = JSON.parse(line);
      if (typeof message.id === 'number' && 'method' in message) {
        let result = {};
        if (message.method === 'secrets.get') result = { value: 'test-key' };
        if (message.method === 'secrets.store' || message.method === 'secrets.delete') result = { ok: true };
        this.child.stdin.write(`${JSON.stringify({ id: message.id, result })}\n`);
        return;
      }
      if (typeof message.id === 'number') {
        const waiter = this.pending.get(message.id);
        if (waiter) {
          this.pending.delete(message.id);
          if (message.error) waiter.reject(new Error(message.error.message));
          else waiter.resolve(message.result);
        }
        return;
      }
      if (message.method === 'webview.post') this.posts.push(message.params?.message);
    });
  }

  request(method, params = {}, timeoutMs = 60_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name}: ${method} timed out. ${this.errors}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); },
      });
      this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  async open() {
    await this.request('init', {
      root: ROOT,
      settingsPath,
      stateDir: STATE,
      workspaceStateFile: join(STATE, `${this.name}.json`),
      sharedStateFile: join(STATE, 'shared-chats.json'),
      version: '0.0.0',
    }, 20_000);
    await this.request('command', { command: 'plato.openChat' });
    await this.request('webview.message', { message: { type: 'ready' } });
  }

  async waitPost(predicate, label, from = 0, timeoutMs = 90_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (let i = from; i < this.posts.length; i += 1) {
        if (predicate(this.posts[i])) return this.posts[i];
      }
      await sleep(50);
    }
    throw new Error(`${this.name}: timeout waiting for ${label}. ${this.errors}`);
  }

  async ask(text, timeoutMs = 120_000) {
    const mark = this.posts.length;
    await this.request('webview.message', { message: { type: 'ask', text } });
    const done = await this.waitPost(
      (m) => m && (m.type === 'done' || m.type === 'error'),
      `"${text}" to finish`,
      mark,
      timeoutMs,
    );
    assert.equal(done.type, 'done', `${this.name}: ${JSON.stringify(done)}`);
  }

  relayIns() {
    return this.posts.filter((p) => p && p.type === 'relay-in');
  }

  state() {
    try { return readJson(join(STATE, `${this.name}.json`)); } catch { return {}; }
  }
}

function liveEntries() {
  const dir = join(HOME, '.plato', 'live');
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const entries = [];
  for (const name of names) {
    try { entries.push(readJson(join(dir, name))); } catch { /* mid-write */ }
  }
  return entries;
}

const entryFor = (pid) => liveEntries().find((e) => e.pid === pid);

async function waitEntries(count, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const entries = liveEntries();
    if (entries.length >= count) return entries;
    await sleep(50);
  }
  throw new Error(`timeout waiting for ${count} live entries (${label}): ${JSON.stringify(liveEntries())}`);
}

let failure = null;
try {
  /* Registration order is the first-come order the name rule uses: A first. */
  const a = new Sidecar('window-a');
  await a.open();
  await waitEntries(1, 'the plain-name window registered');
  const b = new Sidecar('window-b');
  await b.open();
  await waitEntries(2, 'the second window registered');
  const c = new Sidecar('window-c');
  await c.open();
  const entries = await waitEntries(3, 'the third window registered');
  const aEntry = entryFor(a.child.pid);
  const bEntry = entryFor(b.child.pid);
  const cEntry = entryFor(c.child.pid);
  assert.ok(aEntry && bEntry && cEntry, `entries: ${JSON.stringify(entries)}`);

  /* 1. The first chats publish DISTINCT names. */
  assert.equal(aEntry.name, 'Plato 2', `the first window keeps the plain name: "${aEntry.name}"`);
  assert.notEqual(
    bEntry.name,
    aEntry.name,
    `two windows published the same session name "${bEntry.name}"`,
  );
  assert.match(bEntry.name, /^Plato 2 \([0-9a-f]{4}\)$/, `the second window is suffixed: "${bEntry.name}"`);
  assert.match(cEntry.name, /^Plato 2 \([0-9a-f]{4}\)$/, `the third window is suffixed: "${cEntry.name}"`);
  assert.notEqual(bEntry.name, cEntry.name, 'the two suffixed names differ');

  await setScript([
    { match: 'C: LIST AND NAME SEND', calls: [{ tool: 'list_sessions', args: {} }] },
    { match: 'C: LIST AND NAME SEND', calls: [{ tool: 'send_to_session', args: { to: bEntry.name, text: 'hello named window' } }] },
    { match: 'C: LIST AND NAME SEND', text: 'C: listed and sent by name.' },
    { match: 'hello named window', text: 'B: got it.' },
    { match: 'C: BARE SEND', calls: [{ tool: 'send_to_session', args: { to: 'Plato 2', text: 'hello plain window' } }] },
    { match: 'C: BARE SEND', text: 'C: sent the bare name.' },
    { match: 'hello plain window', text: 'A: got it.' },
  ]);

  /* The listing comes from a window that has run: it shows both peers under
     their published names, each with its folder, and the plain one is A. */
  await c.ask('C: LIST AND NAME SEND');
  const listed = await resultsFor('C: LIST AND NAME SEND');
  assert.ok(listed.includes(aEntry.name), `list_sessions does not show the plain peer:\n${listed}`);
  assert.ok(listed.includes(bEntry.name), `list_sessions does not show the suffixed peer:\n${listed}`);
  assert.ok(listed.includes(ROOT), `list_sessions does not show the peer's folder:\n${listed}`);

  /* 2. A send by the full suffixed name lands at the intended window. */
  assert.match(listed, /delivered to /, `the send by name was not delivered:\n${listed}`);
  const bIn = await b.waitPost(
    (m) => m && m.type === 'relay-in' && m.started === true,
    'B to start a run from the message',
    0,
    30_000,
  );
  assert.equal(bIn.text, 'hello named window');
  const bDone = await b.waitPost(
    (m) => m && (m.type === 'done' || m.type === 'error'),
    'B to finish the incoming run',
    0,
    60_000,
  );
  assert.equal(bDone.type, 'done');
  assert.equal(a.relayIns().length, 0, 'the plain window received the named send');
  assert.equal(c.relayIns().length, 0, 'the sender must not receive its own message');
  const bRows = chatValue(b.state(), 'log') || [];
  assert.ok(
    bRows.some((e) => e.k === 'msg' && String(e.text || '').includes('hello named window')),
    'the received message is stored in B',
  );

  /* 3. A send by the bare name reaches the window that kept the plain name. */
  const plainNow = entryFor(a.child.pid);
  assert.equal(
    plainNow?.name,
    'Plato 2',
    `the plain-name window was renamed before the bare send: "${plainNow?.name}"`,
  );
  const bRelayBefore = b.relayIns().length;
  await c.ask('C: BARE SEND');
  const bare = await resultsFor('C: BARE SEND');
  assert.match(bare, /delivered to /, `the bare-name send was not delivered:\n${bare}`);
  assert.ok(
    bare.includes(`[${aEntry.id}]`),
    `the bare-name send did not resolve to the plain-name window ${aEntry.id}:\n${bare}`,
  );
  const aIn = await a.waitPost(
    (m) => m && m.type === 'relay-in' && m.started === true,
    'the plain window to start a run from the bare send',
    0,
    30_000,
  );
  assert.equal(aIn.text, 'hello plain window');
  await a.waitPost(
    (m) => m && (m.type === 'done' || m.type === 'error'),
    'the plain window to finish the incoming run',
    0,
    60_000,
  );
  assert.equal(b.relayIns().length, bRelayBefore, 'the bare-name send also reached B');
  assert.equal(c.relayIns().length, 0, 'the sender must not receive its own message');
  const aRows = chatValue(a.state(), 'log') || [];
  assert.ok(
    aRows.some((e) => e.k === 'msg' && String(e.text || '').includes('hello plain window')),
    'the received message is stored in the plain window',
  );

  for (const sidecar of [a, b, c]) sidecar.child.stdin.end();
  await sleep(100);
  console.log('PASS relay naming: distinct names, the named send lands, the bare name reaches the plain window');
  console.log(`  names: ${aEntry.name} | ${bEntry.name} | ${cEntry.name}`);
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure) {
  console.error('FAIL relay naming');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exit(1);
}
