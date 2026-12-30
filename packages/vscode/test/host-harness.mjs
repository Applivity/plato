/**
 * The host under test, for this package's tests.
 *
 * It runs this package's own compiled `out/extension.js` — the same source the
 * VS Code VSIX and the Visual Studio host ship — with `vscode` replaced by the
 * Visual Studio lane's shim and the model replaced by the field harness's
 * scripted stub. Both are other lanes' files: these tests read and bundle them
 * and edit neither. If one moves, the build or the start below fails and names
 * the file it wanted, because a skipped test would be a silent hole.
 *
 * Importing this module starts one stub and one temp workspace; every test file
 * that imports it gets its own process under `node --test`, so they do not
 * collide.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import esbuild from 'esbuild';

import { copyWasm } from '../scripts/wasm-files.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '..', '..', '..');
const HOST_ENTRY = join(REPO, 'packages', 'vs', 'host', 'entry.ts');
const SHIM = join(REPO, 'packages', 'vs', 'host', 'shim', 'vscode.ts');
const STUB = join(REPO, 'scripts', 'field', 'stub-model.mjs');
const COMPILED = join(REPO, 'packages', 'vscode', 'out', 'extension.js');

for (const file of [HOST_ENTRY, SHIM, STUB, COMPILED]) {
  assert.ok(
    existsSync(file),
    `${file} is missing — the host must be built (tsc -b) and the other lanes' harness files must be in place`,
  );
}

const HOME = mkdtempSync(join(tmpdir(), 'plato-host-home-'));
export const ROOT = mkdtempSync(join(tmpdir(), 'plato-host-root-'));
export const STATE = join(HOME, 'state');
export const PLATO_HOME = join(HOME, '.plato');
// The run record lands under ~/.plato/runs/<project-key>/ (D24c, D46). The
// key is the first eight hex digits of the workspace root's sha1.
export const RUNS_DIR = join(
  PLATO_HOME,
  'runs',
  createHash('sha1').update(ROOT).digest('hex').slice(0, 8),
);
const BUILD = mkdtempSync(join(tmpdir(), 'plato-host-build-'));
mkdirSync(PLATO_HOME, { recursive: true });
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

/* ------------------------------------------------------------ scripted model */

export async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port =
        typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

export const port = await freePort();
export const stub = spawn(process.execPath, [STUB], {
  env: { ...process.env, PLATO_STUB_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stubStderr = '';
stub.stderr.on('data', (chunk) => {
  stubStderr += String(chunk);
});
await new Promise((resolveStub, reject) => {
  const timer = setTimeout(
    () => reject(new Error(`the stub did not start: ${stubStderr}`)),
    15_000,
  );
  stub.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening')) {
      clearTimeout(timer);
      resolveStub();
    }
  });
  stub.once('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`the stub exited ${code}: ${stubStderr}`));
  });
});

export async function setScript(steps, observers) {
  const response = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps, observers }),
  });
  assert.equal(response.status, 200, 'the stub accepted the script');
}

/** What the model was actually asked, which is how a test proves a word left. */
export async function readStubLog() {
  return await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
}

/* ------------------------------------------------------------------- the host */

const bundle = join(BUILD, 'host.cjs');
/**
 * The same bundle the shim here runs, so a test can start a SECOND window as
 * its own process (`relay-peer.mjs`). The shim keeps one live panel per
 * process, so two windows in one process share a page and cannot be shut down
 * apart; a peer process can be killed, and a parked card in it cannot keep the
 * test alive.
 */
export const BUNDLE = bundle;
await esbuild.build({
  entryPoints: [HOST_ENTRY],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: bundle,
  logLevel: 'silent',
  define: {
    // The output is CommonJS, so `import.meta` does not exist. Core's codec
    // module calls `createRequire(import.meta.url)` at load time; without the
    // define esbuild substitutes an empty object and the bundle throws on its
    // first import. Packaged hosts set a wasm directory before any image, so
    // the fallback this replacement enables is never used.
    'import.meta.url': '"file:///"',
  },
  plugins: [
    {
      name: 'vscode-shim',
      setup(build_) {
        build_.onResolve({ filter: /^vscode$/ }, () => ({ path: SHIM }));
      },
    },
  ],
});
// Image round (2026-12-01): the codec wasm files, beside this bundle, which is
// where the host looks when its extension directory has no `dist/wasm` (the
// shim's extensionPath is the temp workspace).
await copyWasm(join(BUILD, 'wasm'));
const { start } = createRequire(import.meta.url)(bundle);

/* ------------------------------------------------- the Copilot-capable host */

/**
 * 2026-12-11: a second bundle of the SAME host, with `vscode` replaced by the
 * shim plus the fake Language Model API (`test/copilot-shim.ts`). The Copilot
 * card and the composer can only be checked against a host that has `vscode.lm`,
 * which the Visual Studio shim deliberately does not.
 */
const COPILOT_SHIM = join(HERE, 'copilot-shim.ts');
assert.ok(existsSync(COPILOT_SHIM), `${COPILOT_SHIM} is missing`);
const copilotBundle = join(BUILD, 'host-copilot.cjs');
await esbuild.build({
  entryPoints: [HOST_ENTRY],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: copilotBundle,
  logLevel: 'silent',
  define: { 'import.meta.url': '"file:///"' },
  plugins: [
    {
      name: 'vscode-copilot-shim',
      setup(build_) {
        build_.onResolve({ filter: /^vscode$/ }, () => ({ path: COPILOT_SHIM }));
      },
    },
  ],
});
const { start: startCopilot } = createRequire(import.meta.url)(copilotBundle);

/** Its own state dir: the two shim instances must not share a settings file. */
export const COPILOT_STATE = mkdtempSync(join(tmpdir(), 'plato-copilot-state-'));

/**
 * Start the host with the fake Copilot. The fake's state is
 * `globalThis.__lmFake` (see `fake-lm-vscode.mjs`), so a test seeds it with
 * `resetFake` before this call.
 */
export async function startCopilotHost(options = {}) {
  const from = posts.length;
  const host = startCopilot({
    root: options.root ?? ROOT,
    stateDir: options.stateDir ?? COPILOT_STATE,
    settings: options.settings ?? settings,
    secrets: options.secrets ?? { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/* ---------------------------------------------------- the no-lm VS host */

const NOLM_SHIM = join(HERE, 'no-lm-shim.ts');
let noLmStart;
let noLmState;

async function noLmHostStarter() {
  if (noLmStart === undefined) {
    assert.ok(existsSync(NOLM_SHIM), `${NOLM_SHIM} is missing`);
    const noLmBundle = join(BUILD, 'host-no-lm.cjs');
    await esbuild.build({
      entryPoints: [HOST_ENTRY],
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      outfile: noLmBundle,
      logLevel: 'silent',
      define: { 'import.meta.url': '"file:///"' },
      plugins: [
        {
          name: 'vscode-no-lm-shim',
          setup(build_) {
            build_.onResolve({ filter: /^vscode$/ }, () => ({ path: NOLM_SHIM }));
          },
        },
      ],
    });
    noLmStart = createRequire(import.meta.url)(noLmBundle).start;
  }
  return noLmStart;
}

/**
 * Start a host whose shim has no `vscode.lm` (2026-12-15). The real Visual
 * Studio shim supplies `lm` now; the guard-rail tests still check the plain
 * answers a host without one gives.
 */
export async function startNoLmHost(options = {}) {
  const startNoLm = await noLmHostStarter();
  if (noLmState === undefined) {
    noLmState = mkdtempSync(join(tmpdir(), 'plato-no-lm-state-'));
  }
  const from = posts.length;
  const host = startNoLm({
    root: options.root ?? ROOT,
    stateDir: options.stateDir ?? noLmState,
    settings: options.settings ?? settings,
    secrets: options.secrets ?? { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/** Everything the host posted, in order, and when each reached the chat. */
export const posts = [];
export const stamps = [];
const waiters = [];

/**
 * Every UI request the shim made (2026-12-09). `showInformationMessage` and
 * friends travel as `ui.message`; a test reads them to prove a notice was
 * shown, what it said, and which actions it offered.
 */
export const requests = [];
/** The action a test wants the next `ui.message` to resolve with. */
let messageAction;
export function answerNextMessage(action) {
  messageAction = action;
}

const transport = {
  setHtml() {},
  post(message) {
    posts.push(message);
    stamps.push(Date.now());
    for (const waiter of [...waiters]) {
      if (waiter.predicate(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  },
  reveal() {},
  disposed() {},
  async request(method, params) {
    requests.push({ method, params });
    if (method === 'ui.message' && messageAction !== undefined) {
      const action = messageAction;
      messageAction = undefined;
      return { action };
    }
    return undefined;
  },
};

export function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolvePost, reject) => {
    const timer = setTimeout(() => {
      const recent = posts
        .slice(from)
        .slice(-12)
        .map((p) => p?.type ?? '?')
        .join(', ');
      reject(new Error(`timeout waiting for ${label}. recent posts: ${recent}`));
    }, timeoutMs);
    waiters.push({
      predicate,
      resolve(message) {
        clearTimeout(timer);
        resolvePost(message);
      },
    });
  });
}

export const settings = {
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
  'plato.orchestration': 'duo',
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.secrets.allow': [],
  'plato.search.respectGitignore': false,
};

/**
 * Start the host and take it past the ready handshake.
 *
 * Safe to call more than once against the same state directory: each call is a
 * fresh activation (a reload), and the restore it waits for is the one THIS
 * host posted — an earlier host's restore must not satisfy the wait.
 *
 * `beforeReady(from)` runs after activation and BEFORE the page says it is
 * ready. It is how a test holds a background load (the skills catalog) ahead
 * of `ready`, so the ordering between the restore and a card posted from the
 * ready handler can be observed. `from` is the first post index of this
 * activation.
 */
export async function startHost(options = {}) {
  const from = posts.length;
  const host = start({
    // 2026-12-09: a test can start with an empty folder string, which is how
    // the no-workspace-folder guard is reached.
    root: options.root ?? ROOT,
    stateDir: STATE,
    // 2026-12-09: a test that proves the no-provider path starts with none.
    settings: options.settings ?? settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  if (typeof options.beforeReady === 'function') await options.beforeReady(from, host);
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/* ------------------------------------------- the dispose-options VS host */

const KEEPSTATE_SHIM = join(HERE, 'keepstate-shim.ts');
let keepStateStart;

async function keepStateHostStarter() {
  if (keepStateStart === undefined) {
    assert.ok(existsSync(KEEPSTATE_SHIM), `${KEEPSTATE_SHIM} is missing`);
    const keepStateBundle = join(BUILD, 'host-keepstate.cjs');
    await esbuild.build({
      entryPoints: [HOST_ENTRY],
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      outfile: keepStateBundle,
      logLevel: 'silent',
      define: { 'import.meta.url': '"file:///"' },
      plugins: [
        {
          name: 'vscode-keepstate-shim',
          setup(build_) {
            build_.onResolve({ filter: /^vscode$/ }, () => ({ path: KEEPSTATE_SHIM }));
          },
        },
      ],
    });
    keepStateStart = createRequire(import.meta.url)(keepStateBundle).start;
  }
  return keepStateStart;
}

/**
 * Start the host with the keep-state shim (2026-12-18): the panel it returns
 * has `disposeAsync(keepState)` and passes `{ keepState }` to the listeners,
 * the way the Visual Studio shell disposes panels when the IDE shuts down.
 * Its state is the shared `STATE` directory, so a later `startKeepStateHost()`
 * is a reload of the same window.
 */
export async function startKeepStateHost(options = {}) {
  const startKeepState = await keepStateHostStarter();
  const from = posts.length;
  const host = startKeepState({
    root: options.root ?? ROOT,
    stateDir: STATE,
    settings: options.settings ?? settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/* --------------------------------------- the VS Code-like attention shim */

const ATTENTION_SHIM = join(HERE, 'attention-shim.ts');
let attentionStart;

async function attentionHostStarter() {
  if (attentionStart === undefined) {
    assert.ok(existsSync(ATTENTION_SHIM), `${ATTENTION_SHIM} is missing`);
    const attentionBundle = join(BUILD, 'host-attention.cjs');
    await esbuild.build({
      entryPoints: [HOST_ENTRY],
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      outfile: attentionBundle,
      logLevel: 'silent',
      define: { 'import.meta.url': '"file:///"' },
      plugins: [
        {
          name: 'vscode-attention-shim',
          setup(build_) {
            build_.onResolve({ filter: /^vscode$/ }, () => ({ path: ATTENTION_SHIM }));
          },
        },
      ],
    });
    attentionStart = createRequire(import.meta.url)(attentionBundle).start;
  }
  return attentionStart;
}

/**
 * D49ih: the host under a VS Code-like shell. The test seeds
 * `globalThis.__attention` ({ active, focused, host, notices, reveals,
 * answer }); the shim reads it live. Returns the host like startHost.
 */
export async function startAttentionHost(options = {}) {
  const startAttention = await attentionHostStarter();
  const from = posts.length;
  const host = startAttention({
    root: options.root ?? ROOT,
    stateDir: options.stateDir ?? STATE,
    settings: options.settings ?? settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/* ------------------------------------------- the file-picker shim (D49iu) */

const PICKER_SHIM = join(HERE, 'picker-shim.ts');
export const PICKER_STATE = mkdtempSync(join(tmpdir(), 'plato-picker-state-'));
let pickerStart;

async function pickerHostStarter() {
  if (pickerStart === undefined) {
    assert.ok(existsSync(PICKER_SHIM), `${PICKER_SHIM} is missing`);
    const pickerBundle = join(BUILD, 'host-picker.cjs');
    await esbuild.build({
      entryPoints: [HOST_ENTRY],
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      outfile: pickerBundle,
      logLevel: 'silent',
      define: { 'import.meta.url': '"file:///"' },
      plugins: [
        {
          name: 'vscode-picker-shim',
          setup(build_) {
            build_.onResolve({ filter: /^vscode$/ }, () => ({ path: PICKER_SHIM }));
          },
        },
      ],
    });
    pickerStart = createRequire(import.meta.url)(pickerBundle).start;
  }
  return pickerStart;
}

/**
 * D49iu: the host with a file dialog a test answers. Seed
 * `globalThis.__openDialog = { answer: [path] | undefined, calls: [] }`
 * before each pick; the shim reads it live.
 */
export async function startPickerHost() {
  const startPicker = await pickerHostStarter();
  const from = posts.length;
  const host = startPicker({
    root: ROOT,
    stateDir: PICKER_STATE,
    settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/* ------------------------------------- the tab-group shim (D49iv file links) */

const TABS_SHIM = join(HERE, 'tabs-shim.ts');
export const TABS_STATE = mkdtempSync(join(tmpdir(), 'plato-tabs-state-'));
let tabsStart;

async function tabsHostStarter() {
  if (tabsStart === undefined) {
    assert.ok(existsSync(TABS_SHIM), `${TABS_SHIM} is missing`);
    const tabsBundle = join(BUILD, 'host-tabs.cjs');
    await esbuild.build({
      entryPoints: [HOST_ENTRY],
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      outfile: tabsBundle,
      logLevel: 'silent',
      define: { 'import.meta.url': '"file:///"' },
      plugins: [
        {
          name: 'vscode-tabs-shim',
          setup(build_) {
            build_.onResolve({ filter: /^vscode$/ }, () => ({ path: TABS_SHIM }));
          },
        },
      ],
    });
    tabsStart = createRequire(import.meta.url)(tabsBundle).start;
  }
  return tabsStart;
}

/**
 * D49iv: the host with tab groups a test controls. Seed
 * `globalThis.__tabs = { all: [...] }` with the visible groups and
 * `globalThis.__opens = []` to record each `vscode.open` call.
 */
export async function startTabsHost() {
  const startTabs = await tabsHostStarter();
  const from = posts.length;
  const host = startTabs({
    root: ROOT,
    stateDir: TABS_STATE,
    settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore', from);
  return host;
}

/** Every event written to this project's run record(s) so far. */
export function readRunEvents() {
  if (!existsSync(RUNS_DIR)) return [];
  const events = [];
  for (const f of readdirSync(RUNS_DIR).filter((n) => n.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(RUNS_DIR, f), 'utf8').split('\n')) {
      if (line.length > 0) events.push(JSON.parse(line));
    }
  }
  return events;
}

/** Each run record as its own list of events, so a test can name one run. */
export function readRuns() {
  if (!existsSync(RUNS_DIR)) return [];
  return readdirSync(RUNS_DIR)
    .filter((n) => n.endsWith('.jsonl'))
    .map((f) => ({
      file: f,
      events: readFileSync(join(RUNS_DIR, f), 'utf8')
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l)),
    }));
}

/** A philosopher in the mode under test, with pause and cancel in reach. */
export function writeDuo(file = 'DUO.yaml') {
  writeFileSync(
    join(PLATO_HOME, file),
    [
      'philosopher:',
      '  persona: aristotle',
      '  name: Aristotle',
      '  model: stub:stub-model',
      '  color: violet',
      '  pause: true',
      '  cancel: true',
      '  maxInterventions: 5',
      '',
    ].join('\n'),
    'utf8',
  );
}
