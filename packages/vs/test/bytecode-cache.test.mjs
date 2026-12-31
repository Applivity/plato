/**
 * D49ht (2026-12-26): Python bytecode caches left by a test run never reach
 * the observer's evidence. A Duo run against the real Visual Studio host
 * bundle (`dist/plato-host.cjs`) lets the scripted worker add a new test
 * file and a `__pycache__/*.pyc` file, then answer. The digest the philosopher
 * receives names the new test file in CHANGED FILES and names no cache path;
 * the run record's observer-check events carry the D′ manifest fields and no
 * cache path either.
 *
 * This is the VS-side scripted check asked for by BRIEF 18. It does NOT prove
 * the WebView2 page or a real model run.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-cache-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-cache-root-'));
const STATE = join(HOME, 'state');
const PLATO_HOME = join(HOME, '.plato');
const RUNS_DIR = join(
  PLATO_HOME,
  'runs',
  createHash('sha1').update(ROOT).digest('hex').slice(0, 8),
);
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
mkdirSync(PLATO_HOME, { recursive: true });
mkdirSync(STATE, { recursive: true });

const require = createRequire(import.meta.url);

const NEW_TEST = 'tests/test_new_feature.py';
const NEW_TEST_BODY = 'def test_new_feature():\n    assert True\n';
const CACHE_PATH = '__pycache__/noise.cpython-312.pyc';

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

async function setScript(steps, observers = []) {
  const response = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps, observers }),
  });
  assert.equal(response.status, 200, 'the stub accepted the script');
}

async function readStubLog() {
  return await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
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
  'plato.orchestration': 'duo',
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.search.respectGitignore': false,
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

function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolve, reject) => {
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
        resolve(message);
      },
    });
  });
}

function readRunEvents() {
  let files = [];
  try {
    files = readdirSync(RUNS_DIR).filter((n) => n.endsWith('.jsonl'));
  } catch {
    return [];
  }
  const events = [];
  for (const f of files) {
    for (const line of readFileSync(join(RUNS_DIR, f), 'utf8').split('\n')) {
      if (line.length > 0) events.push(JSON.parse(line));
    }
  }
  return events;
}

let failure = null;
try {
  assert.ok(
    spawnSync('git', ['--version']).status === 0,
    'git is needed for the bytecode cache test',
  );
  writeFileSync(join(ROOT, 'src_existing.py'), 'value = 1\n');
  mkdirSync(join(ROOT, 'tests'), { recursive: true });
  mkdirSync(join(ROOT, '__pycache__'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], {
    cwd: ROOT,
  });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ROOT });
  execFileSync('git', ['add', 'src_existing.py'], { cwd: ROOT });
  execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: ROOT });

  writeFileSync(
    join(PLATO_HOME, 'DUO.yaml'),
    [
      'philosopher:',
      '  persona: aristotle',
      '  name: Aristotle',
      '  model: stub:stub-model',
      '  color: violet',
      '  pause: false',
      '  cancel: false',
      '  maxInterventions: 5',
      '',
    ].join('\n'),
    'utf8',
  );

  const { start } = require('../dist/plato-host.cjs');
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

  await setScript(
    [
      {
        calls: [
          { tool: 'write_file', args: { path: NEW_TEST, content: NEW_TEST_BODY } },
        ],
      },
      {
        calls: [
          {
            tool: 'write_file',
            args: { path: CACHE_PATH, content: 'bytecode-noise\n' },
          },
        ],
      },
      {
        calls: [
          {
            tool: 'apply_diff',
            args: {
              path: 'src_existing.py',
              diffs: [{ search: 'value = 1', replace: 'value = 1' }],
            },
          },
        ],
      },
      // D49kc: a claim that tests pass with no test command in the run trips
      // completion check B4 and becomes a provisional answer (nudged, not
      // reviewed). This fixture is about the observer evidence digest.
      { text: 'Done. I added the test file and tidied src_existing.py.' },
    ],
    Array.from({ length: 12 }, () => ({ action: 'noop' })),
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({
    type: 'ask',
    text: 'Add a test for the new feature and tidy src_existing.py.',
  });
  let cursor = mark;
  let done;
  for (;;) {
    const m = await waitPost(
      (p) => p.type === 'approval' || p.type === 'done' || p.type === 'error',
      'the cache-noise run to finish',
      cursor,
      60_000,
    );
    if (m.type === 'approval') {
      cursor = posts.lastIndexOf(m) + 1;
      host.receive({ type: 'approve', value: 'yes' });
      continue;
    }
    done = m;
    break;
  }
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  /* The digest the philosopher received names the new test, not the cache. */
  const calls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(calls.length >= 3, 'live checks and the final review ran');
  const finalCall = calls.find((text) => text.includes('FINAL ANSWER REVIEW'));
  assert.ok(finalCall !== undefined, 'the final-answer review ran');
  assert.ok(
    finalCall.includes(`- ${NEW_TEST}: NEW test file added in this run`),
    'the final review digest names the new test file as added in this run',
  );
  assert.ok(
    calls.every(
      (text) =>
        !text.includes(`${CACHE_PATH}:`) &&
        !text.includes('diff --git a/__pycache__') &&
        !text.includes(`UNTRACKED FILES (not in this diff): ${CACHE_PATH}`),
    ),
    'no bytecode cache path appears in the changed-files block, diff excerpt or untracked line',
  );
  assert.ok(
    calls.some(
      (text) =>
        text.includes('EDIT-TOOL CALLS THAT CHANGED NOTHING (no change applied):') &&
        text.includes('- apply_diff src_existing.py: no change applied'),
    ),
    'the no-op edit is shown beside the ignored cache',
  );

  /* The run record's manifest fields carry no cache path either. */
  const checks = readRunEvents().filter((e) => e.type === 'observer-check');
  assert.ok(checks.length >= 3, 'observer-check events are recorded');
  assert.ok(
    checks.every(
      (e) =>
        Array.isArray(e.evidence?.changedFiles) &&
        Array.isArray(e.evidence?.diffFilesShown),
    ),
    'every recorded check carries the D′ manifest fields',
  );
  assert.ok(
    checks.every((e) =>
      (e.evidence?.changedFiles ?? []).every(
        (f) => !f.path.includes('__pycache__') && !f.path.endsWith('.pyc'),
      ) &&
      (e.evidence?.diffFilesShown ?? []).every(
        (p) => !p.includes('__pycache__') && !p.endsWith('.pyc'),
      ),
    ),
    'the manifest names no bytecode cache path',
  );
  console.log(
    'bytecode cache: the new test file is in CHANGED FILES, the .pyc path is in no digest or manifest',
  );
} catch (e) {
  failure = e;
} finally {
  stub.kill();
}
if (failure !== null) throw failure;
