/**
 * D49jw: the workspace root follows a Visual Studio solution change.
 *
 * The founder asked: with a Plato tool window open and a conversation in it,
 * when the user opens a different solution, does the next run name the NEW
 * workspace root in its Environment paragraph and read the new project's
 * PLATO.md? The shell sends solution.changed { root } to the sidecar; the
 * sidecar's handler (main.ts applySolutionChanged) calls the shim's
 * __setRoot, and the shared host reads the root fresh at run start. This test
 * drives that handler on the built bundle and reads the system prompt the
 * model actually received (PLATO_STUB_LOG_SYSTEM=1):
 *   - run 1 in root A (project PLATO.md): the prompt names root A, carries
 *     A's PLATO.md and NOT the bundled default;
 *   - solution.changed to root B (its own project PLATO.md): run 2 names
 *     root B, carries B's PLATO.md, and A's text is gone;
 *   - solution.changed to root C (no PLATO.md): run 3 names root C and the
 *     bundled DEFAULT_PLATO_BODY is back.
 * The Environment paragraph is core's environmentParagraph for the new root.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  CORE_FIXED_PROMPT,
  DEFAULT_PLATO_BODY,
  environmentParagraph,
} from '../../core/dist/src/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-wsch-home-'));
const ROOT_A = mkdtempSync(join(tmpdir(), 'plato-vs-wsch-a-'));
const ROOT_B = mkdtempSync(join(tmpdir(), 'plato-vs-wsch-b-'));
const ROOT_C = mkdtempSync(join(tmpdir(), 'plato-vs-wsch-c-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
process.env['PLATO_HOME'] = join(HOME, '.plato');

const require = createRequire(import.meta.url);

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
  env: { ...process.env, PLATO_STUB_PORT: String(port), PLATO_STUB_LOG_SYSTEM: '1' },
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
  'plato.secrets.protect': [],
};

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
    return undefined;
  },
};

const bundle = require('../dist/plato-host.cjs');
const { start, applySolutionChanged } = bundle;

function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), timeoutMs);
    waiters.push({
      predicate,
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
  });
}

async function setScript(answer) {
  const res = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps: [{ text: answer }], observers: [], titleMode: 'fixed' }),
  });
  assert.equal(res.status, 200, 'the stub accepted the script');
}

async function readStubLog() {
  return await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
}

async function runAndCapture(host, text, answer) {
  await setScript(answer);
  const logFrom = (await readStubLog()).log.length;
  const from = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    `the run "${text}" to end`,
    from,
  );
  assert.equal(done.type, 'done', `the run ended: ${JSON.stringify(done)}`);
  const entries = (await readStubLog()).log.slice(logFrom);
  const worker = entries.filter((e) => Number(e.toolsOffered) > 0).at(-1);
  assert.ok(
    worker && typeof worker.systemText === 'string' && worker.systemText.length > 0,
    'the stub logged the system prompt of the worker request',
  );
  return worker.systemText;
}

const ENV = (root) => environmentParagraph({ platform: process.platform, root });
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

let failure = null;
try {
  mkdirSync(join(HOME, '.plato'), { recursive: true });
  mkdirSync(STATE, { recursive: true });
  writeFileSync(join(ROOT_A, 'PLATO.md'), 'A-PLATO-MARKER: rules for project A.\n');
  writeFileSync(join(ROOT_B, 'PLATO.md'), 'B-PLATO-MARKER: rules for project B.\n');

  const host = start({
    root: ROOT_A,
    stateDir: STATE,
    settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');

  // ---- 1. Root A: its own PLATO.md replaces the bundled default.
  const first = await runAndCapture(host, 'first task in solution A', 'ok.');
  assert.ok(first.startsWith(CORE_FIXED_PROMPT), 'the prompt begins with the fixed core prompt');
  assert.ok(first.includes(ENV(ROOT_A)), 'the Environment paragraph names workspace root A');
  assert.ok(first.includes('A-PLATO-MARKER'), 'project A PLATO.md reached the model');
  assert.ok(!first.includes(DEFAULT_PLATO_BODY), 'the bundled default is not sent alongside A PLATO.md');

  // ---- 2. solution.changed to root B: the next run follows the new root.
  applySolutionChanged(ROOT_B);
  await settle();
  const second = await runAndCapture(host, 'second task in solution B', 'ok.');
  assert.ok(second.startsWith(CORE_FIXED_PROMPT), 'the fixed core prompt is still first');
  assert.ok(
    second.includes(ENV(ROOT_B)),
    `the Environment paragraph names the NEW workspace root B: ${second.slice(second.indexOf('Environment:'))}`,
  );
  assert.ok(
    second.includes('The workspace root is ' + ROOT_B),
    'the Environment sentence carries the new root',
  );
  assert.ok(!second.includes(ROOT_A), 'the old root A is gone from the prompt');
  assert.ok(second.includes('B-PLATO-MARKER'), 'the new project PLATO.md reached the model');
  assert.ok(!second.includes('A-PLATO-MARKER'), 'the old project PLATO.md is no longer sent');
  assert.ok(
    !second.includes(DEFAULT_PLATO_BODY),
    'with B PLATO.md the bundled default is still not sent',
  );

  // ---- 3. solution.changed to root C (no PLATO.md): defaults follow the root.
  applySolutionChanged(ROOT_C);
  await settle();
  const third = await runAndCapture(host, 'third task in solution C', 'ok.');
  assert.ok(
    third.includes(ENV(ROOT_C)),
    `the Environment paragraph names root C: ${third.slice(third.indexOf('Environment:'))}`,
  );
  assert.ok(!third.includes(ROOT_B), 'the old root B is gone from the prompt');
  assert.ok(
    third.includes(DEFAULT_PLATO_BODY),
    'with no PLATO.md in root C the bundled DEFAULT_PLATO_BODY is sent again',
  );
  assert.ok(!third.includes('B-PLATO-MARKER'), 'the old project PLATO.md is no longer sent');
  assert.ok(!third.includes('A-PLATO-MARKER'), 'project A PLATO.md stays gone');

  console.log(
    'PASS workspace change: solution.changed makes the next run name the new root and read the new PLATO.md',
  );
} catch (err) {
  failure = err;
} finally {
  stub.kill();
  if (failure) {
    console.error('FAIL workspace change:', failure);
    process.exit(1);
  }
}
