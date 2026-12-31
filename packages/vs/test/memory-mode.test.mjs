/**
 * D49kq (after Core D49kn / VS Code D49ko): Full results is the only memory
 * mode; the Plato Memory UI and the plato.memory.mode setting are gone.
 *
 * What it proves through the real sidecar bundle (VS shim, stdio):
 *   - the generated VS defaults no longer carry plato.memory.mode (nor
 *     plato.secrets.allow), and the bundle carries no set-memory-mode /
 *     set-memory-default handler or memory controls;
 *   - a fresh chat runs Full results: the memory payload says full, the
 *     settings payload's memory.defaultMode says full; the removed UI messages
 *     are ignored (no mode change, no setting written, no per-chat mode key);
 *   - a chat stored with memoryMode 'short' loads as full (the payload says
 *     full, its log is restored and the stored key is left untouched);
 *   - workspaceState deletes a key on update(key, undefined), keeps large raw
 *     values across reload, and leaves no temp file behind.
 *
 * It does NOT prove the C# shell, the WebView2 page or live model runs (the
 * shared host tests prove the raw replay and the removed UI).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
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
const BUNDLE = join(REPO, 'packages/vs/dist/plato-host.cjs');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-memory-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-memory-root-'));
const STATE = join(HOME, 'state');
mkdirSync(join(HOME, '.plato'), { recursive: true });
mkdirSync(STATE, { recursive: true });

const require = createRequire(import.meta.url);

const BASE_SETTINGS = {
  'plato.connections': [],
  'plato.model': 'anthropic:claude-sonnet-4-5',
  'plato.reasoning': 'off',
  'plato.orchestration': 'solo',
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.search.respectGitignore': false,
};

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, label, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (predicate()) return;
    } catch {
      // The shim writes atomically; a read can still land mid-move.
    }
    await sleep(25);
  }
  throw new Error(`timeout waiting for ${label}`);
};

const liveSidecars = new Set();

class Sidecar {
  constructor(name, settingsPath, workspaceStateFile, sharedStateFile) {
    this.name = name;
    this.settingsPath = settingsPath;
    this.workspaceStateFile = workspaceStateFile;
    this.sharedStateFile = sharedStateFile;
    this.pending = new Map();
    this.posts = [];
    this.nextId = 1;
    this.errors = '';
    this.exited = new Promise((resolve) => {
      this.resolveExit = resolve;
    });
    this.child = spawn(process.execPath, [BUNDLE], {
      env: {
        ...process.env,
        HOME,
        USERPROFILE: HOME,
        PLATO_VS: '1',
        PLATO_VS_LOG: join(STATE, `${name}.log`),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    liveSidecars.add(this);
    this.child.stderr.on('data', (chunk) => {
      this.errors += String(chunk);
    });
    this.child.once('exit', (code) => {
      liveSidecars.delete(this);
      this.resolveExit(code);
    });
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (line.trim().length === 0) return;
      const message = JSON.parse(line);
      if (typeof message.id === 'number' && 'method' in message) {
        let result = {};
        if (message.method === 'secrets.get') result = {};
        if (
          message.method === 'secrets.store' ||
          message.method === 'secrets.delete'
        ) {
          result = { ok: true };
        }
        this.child.stdin.write(`${JSON.stringify({ id: message.id, result })}\n`);
        return;
      }
      if (typeof message.id === 'number' && !('method' in message)) {
        const waiter = this.pending.get(message.id);
        if (waiter) {
          this.pending.delete(message.id);
          if (message.error) waiter.reject(new Error(message.error.message));
          else waiter.resolve(message.result);
        }
        return;
      }
      if (message.method === 'webview.post') {
        this.posts.push(message.params?.message);
      }
    });
  }

  request(method, params = {}, timeoutMs = 30_000) {
    const id = this.nextId++;
    const line = `${JSON.stringify({ id, method, params })}\n`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name}: ${method} timed out. ${this.errors}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve(value) {
          clearTimeout(timer);
          resolve(value);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.child.stdin.write(line);
    });
  }

  async init() {
    return await this.request('init', {
      root: ROOT,
      settingsPath: this.settingsPath,
      stateDir: dirname(this.settingsPath),
      workspaceStateFile: this.workspaceStateFile,
      sharedStateFile: this.sharedStateFile,
      version: '0.5.49',
    });
  }

  async waitPost(predicate, label, from = 0, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (let i = from; i < this.posts.length; i += 1) {
        if (this.posts[i] && predicate(this.posts[i])) return this.posts[i];
      }
      await sleep(25);
    }
    throw new Error(
      `${this.name}: timeout waiting for ${label}. ` +
        `last posts: ${this.posts.slice(-8).map((p) => p?.type).join(', ')} ${this.errors}`,
    );
  }

  async openAndReady() {
    await this.init();
    await this.request('command', { command: 'plato.openChat' });
    await this.request('webview.message', { message: { type: 'ready' } });
    const restore = await this.waitPost(
      (m) => m.type === 'restore',
      'the restore post',
    );
    const memory = await this.waitPost(
      (m) => m.type === 'memory',
      'the memory post',
    );
    return { restore, memory };
  }

  async openSettingsPayload() {
    const from = this.posts.length;
    await this.request('webview.message', { message: { type: 'openSettings' } });
    return await this.waitPost(
      (m) => m.type === 'settings' && m.open === true,
      'the settings payload',
      from,
    );
  }

  kill() {
    try {
      if (this.child.exitCode === null) this.child.kill('SIGKILL');
    } catch {
      // The child is already gone.
    }
  }

  async stop() {
    const response = await this.request('shutdown', {});
    assert.deepEqual(response, { ok: true });
    await Promise.race([this.exited, sleep(5_000)]);
    if (this.child.exitCode === null) this.kill();
  }
}

function assertMemoryShape(memory, expected, label) {
  assert.equal(memory.type, 'memory', `${label}: memory message type`);
  for (const key of ['mode', 'pending', 'working', 'hasRaw', 'overflow', 'defaultMode']) {
    assert.ok(key in memory, `${label}: memory payload carries ${key}`);
  }
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(memory[key], value, `${label}: memory.${key}`);
  }
}

const seedTabState = (overrides = {}) => ({
  'plato.chat.tabsMigrated': true,
  'plato.chat.tabIndex': [{ id: 'tab-main', createdAt: 1 }],
  ...overrides,
});

let failure = null;
try {
  /* ---- generated defaults and the bundle carry no memory setting/UI ---- */
  const defaultsPath = join(HERE, '..', 'host', 'defaults.ts');
  const defaults = readFileSync(defaultsPath, 'utf8');
  assert.ok(
    !defaults.includes('plato.memory.mode') && !defaults.includes('plato.secrets.allow'),
    'the generated VS defaults carry neither plato.memory.mode nor plato.secrets.allow',
  );
  const bundleText = readFileSync(BUNDLE, 'utf8');
  assert.ok(
    !bundleText.includes('set-memory-mode') &&
      !bundleText.includes('set-memory-default') &&
      !bundleText.includes('ctxb-memory-controls'),
    'the bundle has no memory mode handler or memory controls',
  );

  /* ==================================================================== */
  /* 1. Fresh chat runs Full results; the removed messages are ignored    */
  /* ==================================================================== */
  {
    const dir = join(STATE, 'fresh');
    mkdirSync(dir, { recursive: true });
    const settingsPath = join(dir, 'settings.json');
    const workspacePath = join(dir, 'window.json');
    const sharedPath = join(dir, 'chats.json');
    writeFileSync(settingsPath, JSON.stringify(BASE_SETTINGS), 'utf8');

    const sidecar = new Sidecar('fresh', settingsPath, workspacePath, sharedPath);
    const { memory } = await sidecar.openAndReady();
    assertMemoryShape(
      memory,
      { mode: 'full', defaultMode: 'full', hasRaw: false, pending: null },
      'a fresh chat runs Full results',
    );
    const settings = await sidecar.openSettingsPayload();
    assert.equal(
      settings.memory?.defaultMode,
      'full',
      "the settings payload's memory.defaultMode says full",
    );

    // The old UI messages (removed) are ignored: no mode switch, no notice,
    // no setting written, no per-chat mode key.
    const from = sidecar.posts.length;
    await sidecar.request('webview.message', {
      message: { type: 'set-memory-mode', value: 'short' },
    });
    await sidecar.request('webview.message', {
      message: { type: 'set-memory-default', value: 'short' },
    });
    await sleep(400);
    assert.equal(
      sidecar.posts.slice(from).some((m) => m?.type === 'memory' && m.mode === 'short'),
      false,
      'set-memory-mode is ignored: no short memory post',
    );
    const latestMemory = sidecar.posts.filter((m) => m?.type === 'memory').at(-1);
    assertMemoryShape(
      latestMemory,
      { mode: 'full', defaultMode: 'full' },
      'the chat stays full after the removed messages',
    );
    assert.equal(
      'plato.memory.mode' in readJson(settingsPath),
      false,
      'set-memory-default is ignored: no plato.memory.mode written',
    );
    const raw = readJson(workspacePath);
    assert.ok(
      !Object.keys(raw).some((k) => k.endsWith('.memoryMode')),
      'no per-chat mode key is written',
    );
    await sidecar.stop();
  }

  /* ==================================================================== */
  /* 2. A chat stored with memoryMode short loads as full                 */
  /* ==================================================================== */
  {
    const dir = join(STATE, 'stored-short');
    mkdirSync(dir, { recursive: true });
    const settingsPath = join(dir, 'settings.json');
    writeFileSync(
      settingsPath,
      JSON.stringify({ ...BASE_SETTINGS, 'plato.memory.mode': 'short' }),
      'utf8',
    );
    const workspacePath = join(dir, 'window.json');
    writeFileSync(
      workspacePath,
      JSON.stringify(
        seedTabState({
          'plato.chat.tab-main.log': [
            { k: 'msg', cls: 'you', who: 'You', text: 'Older question' },
            { k: 'msg', cls: 'bot', who: 'Plato', text: 'Older answer' },
          ],
          'plato.chat.tab-main.title': 'Old short chat',
          'plato.chat.tab-main.memoryMode': 'short',
        }),
        null,
        2,
      ),
      'utf8',
    );
    const sidecar = new Sidecar(
      'stored-short',
      settingsPath,
      workspacePath,
      join(dir, 'chats.json'),
    );
    const { restore, memory } = await sidecar.openAndReady();
    assert.equal(restore.tabId, 'tab-main', 'the stored chat is restored');
    assert.ok(
      restore.log.some((e) => e.text === 'Older answer'),
      'its history is kept',
    );
    assertMemoryShape(
      memory,
      { mode: 'full', defaultMode: 'full', hasRaw: false, pending: null },
      'a chat stored as short loads as full (the setting is ignored)',
    );
    await sleep(200);
    assert.equal(
      readJson(workspacePath)['plato.chat.tab-main.memoryMode'],
      'short',
      'the stored per-chat key is neither read nor written (left as it was)',
    );
    await sidecar.stop();
  }

  /* ==================================================================== */
  /* 3. Shim workspaceState: delete, large write, atomic temp cleanup     */
  /* ==================================================================== */
  {
    const { WorkspaceMemento } = require(BUNDLE);
    const file = join(STATE, 'memento-direct.json');
    const first = new WorkspaceMemento(file);
    const raw = Array.from({ length: 2_000 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `chunk ${i} ${'x'.repeat(800)}`,
    }));
    await first.update('plato.chatMemory.big', raw);
    const reloaded = new WorkspaceMemento(file);
    assert.deepEqual(reloaded.get('plato.chatMemory.big'), raw, 'large raw history round-trips');
    assert.equal(
      readdirSync(STATE).some((name) => name.endsWith('.tmp')),
      false,
      'no temp file is left after the write',
    );

    await first.update('plato.chatMemory.big', undefined);
    assert.equal(
      first.get('plato.chatMemory.big', 'fallback'),
      'fallback',
      'update(undefined) deletes the key in memory, not only on disk',
    );
    assert.equal(
      first.keys().includes('plato.chatMemory.big'),
      false,
      'the deleted key is gone from keys()',
    );
    assert.equal(
      'plato.chatMemory.big' in readJson(file),
      false,
      'the deleted key is gone from the file',
    );
  }

  console.log('PASS Plato Memory host: Full results default, short-notes UI and setting gone');
} catch (error) {
  failure = error;
} finally {
  for (const sidecar of [...liveSidecars]) {
    sidecar.kill();
  }
}

if (failure !== null) {
  console.error('FAIL Plato Memory host');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exitCode = 1;
}
