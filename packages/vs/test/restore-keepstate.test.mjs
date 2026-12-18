/**
 * Restore / keepState host test (2026-12-18).
 *
 * What it proves without Visual Studio:
 *   - panel.close with keepState=true still archives the conversation and
 *     updates the linked chat id, but keeps tabIndex and the per-tab keys;
 *   - a second sidecar started on the same workspace state restores that
 *     conversation and title;
 *   - an explicit close (keepState=false, or a bare panel.close with no flag)
 *     clears tabIndex and the per-tab keys and upserts the same History entry
 *     instead of adding a second row;
 *   - the RPC shutdown and stdin close default to keepState=true;
 *   - the shim passes { keepState } to dispose listeners, defaults disposeAsync
 *     and dispose to false (a normal close), and caches the first disposal
 *     mode.
 *
 * It does NOT prove the Visual Studio frame persistence or mapping; those are
 * witnessed by the live Windows run.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-keepstate-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-keepstate-root-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
mkdirSync(STATE, { recursive: true });

const require = createRequire(import.meta.url);

const settings = {
  'plato.connections': [
    {
      id: 'stub',
      kind: 'openai',
      baseUrl: 'http://127.0.0.1:1/v1',
      models: ['stub-model'],
      pool: [{ id: 'stub-model', maxContext: 16384 }],
    },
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

const TAB_ID = 't-keep';

function seedState(file) {
  writeFileSync(
    file,
    JSON.stringify(
      {
        'plato.chat.tabsMigrated': true,
        'plato.chat.tabIndex': [{ id: TAB_ID, createdAt: 1 }],
        [`plato.chat.${TAB_ID}.log`]: [
          { k: 'msg', cls: 'you', who: 'You', text: 'keep question' },
          { k: 'msg', cls: 'bot', who: 'Plato', text: 'keep answer' },
        ],
        [`plato.chat.${TAB_ID}.title`]: 'Keep me',
        [`plato.chat.${TAB_ID}.mode`]: 'edit',
        [`plato.chat.${TAB_ID}.chatId`]: 'keep-chat',
        [`plato.chat.${TAB_ID}.context`]: {
          maxContext: 16384,
          total: 12,
          system: 2,
          user: 4,
          assistant: 5,
          tool: 1,
        },
        [`plato.chat.${TAB_ID}.skillsPage`]: true,
      },
      null,
      2,
    ),
    'utf8',
  );
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, label, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`timeout waiting for ${label}`);
};

const liveSidecars = new Set();

class Sidecar {
  constructor(name, workspaceStateFile, sharedStateFile) {
    this.name = name;
    this.workspaceStateFile = workspaceStateFile;
    this.sharedStateFile = sharedStateFile;
    this.pending = new Map();
    this.posts = [];
    this.nextId = 1;
    this.errors = '';
    this.exited = new Promise((resolve) => {
      this.resolveExit = resolve;
    });
    this.child = spawn(
      process.execPath,
      [join(REPO, 'packages/vs/dist/plato-host.cjs')],
      {
        env: {
          ...process.env,
          HOME,
          USERPROFILE: HOME,
          PLATO_VS: '1',
          PLATO_VS_LOG: join(STATE, `${name}.log`),
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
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
        if (message.method === 'secrets.get') result = { value: 'test-key' };
        if (message.method === 'secrets.store' || message.method === 'secrets.delete') {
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
      settingsPath,
      stateDir: STATE,
      workspaceStateFile: this.workspaceStateFile,
      sharedStateFile: this.sharedStateFile,
      version: '0.5.42',
    });
  }

  async waitPost(predicate, label, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = this.posts.find((m) => predicate(m));
      if (hit) return hit;
      await sleep(25);
    }
    throw new Error(`${this.name}: timeout waiting for ${label}. ${this.errors}`);
  }

  async openAndRestore() {
    await this.init();
    await this.request('command', { command: 'plato.openChat' });
    await this.request('webview.message', { message: { type: 'ready' } });
    return await this.waitPost(
      (m) => m && m.type === 'restore',
      'the restore post',
    );
  }

  kill() {
    try {
      if (this.child.exitCode === null) this.child.kill('SIGKILL');
    } catch {
      // The child is already gone.
    }
  }

  async waitExit(timeoutMs = 20_000) {
    let timer;
    try {
      await Promise.race([
        this.exited,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`${this.name}: timeout waiting for exit. ${this.errors}`)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async stopWithShutdownRequest() {
    const response = await this.request('shutdown', {});
    assert.deepEqual(response, { ok: true });
    await this.waitExit();
  }

  async stopWithStdinClose() {
    this.child.stdin.end();
    await this.waitExit();
  }
}

function assertRestoredConversation(restore) {
  assert.equal(restore.title, 'Keep me', 'the stored title came back');
  const texts = (restore.log || []).filter((e) => e.k === 'msg').map((e) => e.text);
  assert.ok(texts.includes('keep question'), 'the user message came back');
  assert.ok(texts.includes('keep answer'), 'the answer came back');
}

let failure = null;
try {
  /* ---- keepState=true, restart restores, explicit close clears ---------- */
  const keepFile = join(STATE, 'window-keep.json');
  const sharedFile = join(STATE, 'chats-keep.json');
  seedState(keepFile);
  writeFileSync(
    sharedFile,
    JSON.stringify(
      {
        'plato.chatSessions': [
          {
            id: 'keep-chat',
            title: 'Older title',
            ts: '2026-11-03T00:00:00.000Z',
            log: [{ k: 'msg', cls: 'you', who: 'You', text: 'earlier question' }],
          },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  const first = new Sidecar('first', keepFile, sharedFile);
  assertRestoredConversation(await first.openAndRestore());
  await first.request('panel.close', { keepState: true });

  const kept = readJson(keepFile);
  assert.deepEqual(
    (kept['plato.chat.tabIndex'] || []).map((t) => t.id),
    [TAB_ID],
    'keepState keeps the tab index',
  );
  assert.equal(
    (kept[`plato.chat.${TAB_ID}.log`] || []).length,
    2,
    'keepState keeps the live log',
  );
  assert.equal(kept[`plato.chat.${TAB_ID}.title`], 'Keep me', 'and the title');
  const shared = readJson(sharedFile);
  const chats = shared['plato.chatSessions'] || [];
  assert.equal(chats.length, 1, 'the seeded History row was updated, not duplicated');
  assert.equal(chats[0].id, kept[`plato.chat.${TAB_ID}.chatId`], 'the link was written');
  assert.equal(chats[0].log.length, 2, 'the History row was replaced with the live log');
  assert.ok(
    chats[0].log.some((e) => e.k === 'msg' && e.text === 'keep answer'),
    'the archive holds the conversation',
  );
  assert.ok(
    !chats[0].log.some((e) => e.k === 'msg' && e.text === 'earlier question'),
    'the old archived row was replaced',
  );
  await first.stopWithShutdownRequest();

  const second = new Sidecar('second', keepFile, sharedFile);
  const restored = await second.openAndRestore();
  assertRestoredConversation(restored);
  await second.request('panel.close', { keepState: false });

  const cleared = readJson(keepFile);
  assert.deepEqual(
    cleared['plato.chat.tabIndex'],
    [],
    'explicit close clears the tab index',
  );
  for (const field of ['log', 'title', 'mode', 'chatId', 'context', 'skillsPage']) {
    assert.equal(
      cleared[`plato.chat.${TAB_ID}.${field}`],
      undefined,
      `explicit close clears ${field}`,
    );
  }
  const sharedAfter = readJson(sharedFile)['plato.chatSessions'] || [];
  assert.equal(sharedAfter.length, 1, 'explicit close does not duplicate History');
  assert.equal(sharedAfter[0].id, chats[0].id, 'the same History entry was updated');
  assert.equal(sharedAfter[0].log.length, 2, 'explicit close keeps the same History row');
  await second.stopWithShutdownRequest();

  /* ---- RPC shutdown and stdin close keep state --------------------------- */
  for (const mode of ['shutdown', 'stdin-close']) {
    const stateFile = join(STATE, `window-${mode}.json`);
    const sharedForMode = join(STATE, `chats-${mode}.json`);
    seedState(stateFile);
    const sidecar = new Sidecar(mode, stateFile, sharedForMode);
    assertRestoredConversation(await sidecar.openAndRestore());
    if (mode === 'shutdown') {
      await sidecar.stopWithShutdownRequest();
    } else {
      await sidecar.stopWithStdinClose();
    }
    const state = readJson(stateFile);
    assert.deepEqual(
      (state['plato.chat.tabIndex'] || []).map((t) => t.id),
      [TAB_ID],
      `${mode} keeps the tab index`,
    );
    assert.equal(
      (state[`plato.chat.${TAB_ID}.log`] || []).length,
      2,
      `${mode} keeps the live log`,
    );
    assert.equal(
      (readJson(sharedForMode)['plato.chatSessions'] || []).length,
      1,
      `${mode} archives the chat`,
    );
  }

  /* ---- bare panel.close (no flag) is an explicit close and clears ------- */
  {
    const stateFile = join(STATE, 'window-panel-close-default.json');
    const sharedForMode = join(STATE, 'chats-panel-close-default.json');
    seedState(stateFile);
    const sidecar = new Sidecar('panel-close-default', stateFile, sharedForMode);
    assertRestoredConversation(await sidecar.openAndRestore());
    await sidecar.request('panel.close', {});
    const state = readJson(stateFile);
    assert.deepEqual(
      state['plato.chat.tabIndex'],
      [],
      'bare panel.close clears the tab index',
    );
    assert.equal(
      state[`plato.chat.${TAB_ID}.log`],
      undefined,
      'bare panel.close clears the live log',
    );
    assert.equal(
      (readJson(sharedForMode)['plato.chatSessions'] || []).length,
      1,
      'bare panel.close archives the chat',
    );
    await sidecar.stopWithShutdownRequest();
    assert.deepEqual(
      readJson(stateFile)['plato.chat.tabIndex'],
      [],
      'shutdown after a bare close keeps the cleared state',
    );
  }

  /* ---- shim passes { keepState } and caches the first disposal mode ------ */
  const unitState = join(STATE, 'unit-workspace.json');
  const unitShared = join(STATE, 'unit-shared.json');
  writeFileSync(
    unitState,
    JSON.stringify({
      'plato.chat.tabsMigrated': true,
      'plato.chat.tabIndex': [],
    }),
    'utf8',
  );
  const { start } = require('../dist/plato-host.cjs');
  const transport = {
    html: '',
    setHtml(html) {
      transport.html = html;
    },
    post() {},
    reveal() {},
    disposed() {},
    async request() {
      return undefined;
    },
  };
  const openHost = async () => {
    const host = start({
      root: ROOT,
      stateDir: STATE,
      settings,
      secrets: { 'plato.providers.stub.apiKey': 'test-key' },
      transport,
      workspaceStateFile: unitState,
      sharedStateFile: unitShared,
    });
    await host.execute('plato.openChat');
    return host.panel();
  };

  const panelOne = await openHost();
  const oneSeen = [];
  panelOne.onDidDispose((options) => oneSeen.push(options));
  await Promise.all([panelOne.disposeAsync(true), panelOne.disposeAsync(false)]);
  assert.equal(oneSeen.length, 1, 'one disposal reached the listener');
  assert.deepEqual(oneSeen[0], { keepState: true }, 'first mode true is cached');
  assert.equal(
    (readJson(unitState)['plato.chat.tabIndex'] || []).length,
    1,
    'explicit keepState=true preserved the tab index',
  );

  const panelTwo = await openHost();
  const twoSeen = [];
  panelTwo.onDidDispose((options) => twoSeen.push(options));
  await Promise.all([panelTwo.disposeAsync(), panelTwo.disposeAsync(true)]);
  assert.deepEqual(twoSeen[0], { keepState: false }, 'disposeAsync defaults to false');
  assert.deepEqual(
    readJson(unitState)['plato.chat.tabIndex'],
    [],
    'the default cleared the tab index',
  );

  const panelThree = await openHost();
  const threeSeen = [];
  panelThree.onDidDispose((options) => threeSeen.push(options));
  await Promise.all([panelThree.disposeAsync(false), panelThree.disposeAsync(true)]);
  assert.deepEqual(threeSeen[0], { keepState: false }, 'first mode false is cached');
  assert.deepEqual(
    readJson(unitState)['plato.chat.tabIndex'],
    [],
    'false cleared the tab index',
  );

  const panelFour = await openHost();
  assert.equal(
    (readJson(unitState)['plato.chat.tabIndex'] || []).length,
    1,
    'a new chat has a tab before dispose()',
  );
  const fourSeen = [];
  panelFour.onDidDispose((options) => fourSeen.push(options));
  panelFour.dispose();
  assert.deepEqual(fourSeen[0], { keepState: false }, 'dispose() defaults to false');
  await waitFor(
    () => (readJson(unitState)['plato.chat.tabIndex'] || []).length === 0,
    'dispose() to clear the tab index',
  );

  console.log('PASS restore/keepState host');
} catch (error) {
  failure = error;
} finally {
  for (const sidecar of [...liveSidecars]) {
    sidecar.kill();
  }
}

if (failure) {
  console.error('FAIL restore/keepState host');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exitCode = 1;
}
