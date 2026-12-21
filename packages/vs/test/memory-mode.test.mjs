/**
 * Plato Memory host test (2026-12-20).
 *
 * What it proves through the sidecar, without Visual Studio:
 *   - the settings payload carries memory.defaultMode and follows the
 *     plato.memory.mode setting;
 *   - changing the setting writes settings.json and survives a sidecar reload;
 *   - the setting default applies to a new chat, while an existing chat keeps
 *     its own per-chat mode (legacy chats stay Short notes);
 *   - set-memory-mode changes one chat only, Full to Short deletes saved raw
 *     results from local workspaceState, and raw results never enter the
 *     shared History file or settings.json;
 *   - workspaceState deletes a key on update(key, undefined), keeps large raw
 *     values across reload, and leaves no temp file behind.
 *
 * It does NOT prove the C# shell, the WebView2 page or live model runs.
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
  'plato.secrets.allow': [],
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
  /* ==================================================================== */
  /* 1. Setting default, new chat, reload persistence                     */
  /* ==================================================================== */
  {
    const dir = join(STATE, 'main');
    mkdirSync(dir, { recursive: true });
    const settingsPath = join(dir, 'settings.json');
    const workspacePath = join(dir, 'window.json');
    const sharedPath = join(dir, 'chats.json');
    writeFileSync(settingsPath, JSON.stringify(BASE_SETTINGS), 'utf8');
    writeFileSync(
      workspacePath,
      JSON.stringify(
        seedTabState({
          'plato.chat.tab-main.log': [
            { k: 'msg', cls: 'you', who: 'You', text: 'Existing question' },
            { k: 'msg', cls: 'bot', who: 'Plato', text: 'Existing answer' },
          ],
          'plato.chat.tab-main.title': 'Existing chat',
        }),
        null,
        2,
      ),
      'utf8',
    );

    const sidecar = new Sidecar('main', settingsPath, workspacePath, sharedPath);
    const { restore, memory } = await sidecar.openAndReady();
    assert.equal(restore.tabId, 'tab-main', 'the existing tab is restored');
    assertMemoryShape(
      memory,
      { mode: 'short', defaultMode: 'short', hasRaw: false, pending: null },
      'existing legacy chat starts short',
    );

    const settings = await sidecar.openSettingsPayload();
    assert.equal(
      settings.memory?.defaultMode,
      'short',
      'the settings payload carries memory.defaultMode',
    );

    // Change the default from the Settings page. It writes the real setting
    // file and must not move the open chat.
    await sidecar.request('webview.message', {
      message: { type: 'set-memory-default', value: 'full' },
    });
    await waitFor(
      () => readJson(settingsPath)['plato.memory.mode'] === 'full',
      'plato.memory.mode in settings.json',
    );
    const settingsAfter = await sidecar.openSettingsPayload();
    assert.equal(
      settingsAfter.memory?.defaultMode,
      'full',
      'the settings payload follows the new default',
    );
    await waitFor(
      () => readJson(workspacePath)['plato.chat.tab-main.memoryMode'] === 'short',
      'the existing chat keeps its own short mode',
    );

    // A new chat takes the current default and archives the old chat with
    // its own mode.
    let from = sidecar.posts.length;
    await sidecar.request('webview.message', {
      message: { type: 'newChat', fromHeader: true },
    });
    const empty = await sidecar.waitPost(
      (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length === 0,
      'the empty new chat',
      from,
    );
    assert.equal(empty.title, '', 'the new chat has no title');
    const newMemory = await sidecar.waitPost(
      (m) => m.type === 'memory',
      'the new chat memory post',
      from,
    );
    assertMemoryShape(
      newMemory,
      { mode: 'full', defaultMode: 'full', hasRaw: false, pending: null },
      'new chat takes the setting default',
    );
    await waitFor(
      () => readJson(workspacePath)['plato.chat.tab-main.memoryMode'] === 'full',
      'the new chat mode in workspaceState',
    );
    const archived = (readJson(sharedPath)['plato.chatSessions'] || [])[0];
    assert.ok(archived, 'the old chat was archived');
    assert.equal(archived.memoryMode, 'short', 'the archived chat keeps its mode');
    assert.equal(
      JSON.stringify(archived).includes('raw'),
      false,
      'the shared History row carries no raw results',
    );
    await sidecar.stop();

    // Reload the sidecar from disk: the setting and this chat's mode survive.
    const reloaded = new Sidecar(
      'main-reload',
      settingsPath,
      workspacePath,
      sharedPath,
    );
    const afterReload = await reloaded.openAndReady();
    assertMemoryShape(
      afterReload.memory,
      { mode: 'full', defaultMode: 'full', hasRaw: false, pending: null },
      'the chat mode survives reload',
    );
    const reloadSettings = await reloaded.openSettingsPayload();
    assert.equal(
      reloadSettings.memory?.defaultMode,
      'full',
      'the setting default survives reload',
    );
    await reloaded.stop();
  }

  /* ==================================================================== */
  /* 2. Existing chat keeps its mode under a different setting default    */
  /* ==================================================================== */
  {
    const dir = join(STATE, 'existing-short');
    mkdirSync(dir, { recursive: true });
    const settingsPath = join(dir, 'settings.json');
    writeFileSync(
      settingsPath,
      JSON.stringify({ ...BASE_SETTINGS, 'plato.memory.mode': 'full' }),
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
          'plato.chat.tab-main.title': 'Explicit short chat',
          'plato.chat.tab-main.memoryMode': 'short',
        }),
        null,
        2,
      ),
      'utf8',
    );
    const sidecar = new Sidecar(
      'existing-short',
      settingsPath,
      workspacePath,
      join(dir, 'chats.json'),
    );
    const { memory } = await sidecar.openAndReady();
    assertMemoryShape(
      memory,
      { mode: 'short', defaultMode: 'full', hasRaw: false, pending: null },
      'an existing chat keeps short while the default is full',
    );
    await sleep(150);
    assert.equal(
      readJson(workspacePath)['plato.chat.tab-main.memoryMode'],
      'short',
      'the stored per-chat mode is unchanged',
    );
    await sidecar.stop();
  }

  /* ==================================================================== */
  /* 3. Per-chat switch and Full to Short raw deletion                    */
  /* ==================================================================== */
  {
    const dir = join(STATE, 'raw');
    mkdirSync(dir, { recursive: true });
    const settingsPath = join(dir, 'settings.json');
    const workspacePath = join(dir, 'window.json');
    const sharedPath = join(dir, 'chats.json');
    writeFileSync(
      settingsPath,
      JSON.stringify({ ...BASE_SETTINGS, 'plato.memory.mode': 'short' }),
      'utf8',
    );
    const rawKey = 'plato.chatMemory.chat-full';
    writeFileSync(
      workspacePath,
      JSON.stringify(
        seedTabState({
          'plato.chat.tab-main.log': [
            { k: 'msg', cls: 'you', who: 'You', text: 'Question' },
            { k: 'msg', cls: 'bot', who: 'Plato', text: 'Answer' },
          ],
          'plato.chat.tab-main.title': 'Full chat',
          'plato.chat.tab-main.chatId': 'chat-full',
          'plato.chat.tab-main.memoryMode': 'full',
          [rawKey]: [
            { role: 'user', content: [{ type: 'text', text: 'raw stored result' }] },
            { role: 'assistant', content: [{ type: 'text', text: 'raw answer' }] },
          ],
        }),
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(
      sharedPath,
      JSON.stringify(
        {
          'plato.chatSessions': [
            {
              id: 'chat-full',
              title: 'Full chat',
              ts: '2026-12-20T00:00:00.000Z',
              memoryMode: 'full',
              log: [
                { k: 'msg', cls: 'you', who: 'You', text: 'Question' },
                { k: 'msg', cls: 'bot', who: 'Plato', text: 'Answer' },
              ],
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    const sidecar = new Sidecar('raw', settingsPath, workspacePath, sharedPath);
    const { memory } = await sidecar.openAndReady();
    assertMemoryShape(
      memory,
      { mode: 'full', defaultMode: 'short', hasRaw: true, pending: null },
      'a full chat with raw results reports hasRaw',
    );
    const stored = readJson(workspacePath);
    assert.deepEqual(stored[rawKey], [
      { role: 'user', content: [{ type: 'text', text: 'raw stored result' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'raw answer' }] },
    ]);
    assert.equal(
      readFileSync(sharedPath, 'utf8').includes('raw stored result'),
      false,
      'raw results are absent from the shared History file',
    );
    assert.equal(
      readFileSync(settingsPath, 'utf8').includes('raw stored result'),
      false,
      'raw results are absent from settings.json',
    );

    // Full -> Short removes the raw results from local storage and updates the
    // linked History row's mode, without moving the setting default.
    let from = sidecar.posts.length;
    await sidecar.request('webview.message', {
      message: { type: 'set-memory-mode', value: 'short' },
    });
    const toShort = await sidecar.waitPost(
      (m) => m.type === 'memory' && m.mode === 'short',
      'the short memory post',
      from,
    );
    assertMemoryShape(
      toShort,
      { mode: 'short', defaultMode: 'short', hasRaw: false, pending: null },
      'Full to Short clears hasRaw',
    );
    await waitFor(
      () => readJson(workspacePath)[rawKey] === undefined,
      'raw results removed from workspaceState',
    );
    assert.equal(
      readJson(workspacePath)['plato.chat.tab-main.memoryMode'],
      'short',
      'the chat mode key is short',
    );
    const sharedAfter = readJson(sharedPath);
    assert.equal(sharedAfter['plato.chatSessions'][0].memoryMode, 'short');
    assert.equal(
      JSON.stringify(sharedAfter).includes('raw stored result'),
      false,
      'the shared History row never receives raw results',
    );
    assert.equal(
      readJson(settingsPath)['plato.memory.mode'],
      'short',
      'a per-chat change does not write the setting default',
    );

    // Short -> Full on this existing chat changes only this chat.
    from = sidecar.posts.length;
    await sidecar.request('webview.message', {
      message: { type: 'set-memory-mode', value: 'full' },
    });
    const toFull = await sidecar.waitPost(
      (m) => m.type === 'memory' && m.mode === 'full',
      'the full memory post',
      from,
    );
    assertMemoryShape(
      toFull,
      { mode: 'full', defaultMode: 'short', hasRaw: false, pending: null },
      'Short to Full keeps the chat mode full while the default is short',
    );
    await waitFor(
      () =>
        readJson(workspacePath)['plato.chat.tab-main.memoryMode'] === 'full',
      'the per-chat mode key updated to full',
    );
    assert.equal(
      readJson(sharedPath)['plato.chatSessions'][0].memoryMode,
      'full',
      'the linked History row follows the chat mode',
    );
    assert.equal(
      readJson(settingsPath)['plato.memory.mode'],
      'short',
      'the setting default is still short',
    );
    await sidecar.stop();
  }

  /* ==================================================================== */
  /* 4. Shim workspaceState: delete, large write, atomic temp cleanup     */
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

  console.log('PASS Plato Memory host');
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
