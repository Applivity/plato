/**
 * D49ik: the Visual Studio side of the attention notice (D49ih).
 *
 * What it proves through the real sidecar bundle:
 *   - with the pane on screen, an approval card raises nothing;
 *   - the shell reports a hidden pane (`panel.visible` false), and the next
 *     approval card raises one `panel.attention` notification carrying the
 *     host's sentence with the chat title;
 *   - the flag resets per card: the next card on a hidden pane raises again;
 *   - once the pane is shown again (`panel.visible` true), a card raises
 *     nothing;
 *   - a question card on a hidden pane raises the same notice;
 *   - the C# window flashes the taskbar, shows a non-modal info bar with
 *     "Show chat", reveals the frame on the click, and reports the pane's
 *     visibility; the bundle carries the shim's notifyAttention.
 *
 * Visual Studio itself — the flash, the info bar and the reveal — is a field
 * check, not this test. The sidecar is run as the C# shell runs it, with a
 * fake host on the other end of stdio.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const BUNDLE = join(HERE, '..', 'dist', 'plato-host.cjs');
const SRC = join(HERE, '..', 'src', 'Plato.Vs');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-attn-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-attn-root-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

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
    env: {
      ...process.env,
      PLATO_STUB_PORT: String(port),
      PLATO_STUB_CONTEXT: '8192',
    },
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

const settings = {
  'plato.connections': [
    {
      id: 'stub',
      kind: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      models: ['stub-model'],
      pool: [{ id: 'stub-model', maxContext: 8192 }],
    },
  ],
  'plato.model': 'stub:stub-model',
  'plato.reasoning': 'off',
  'plato.orchestration': 'solo',
  'plato.compaction.threshold': 0.95,
  'plato.secrets.protect': [],
  'plato.secrets.allow': [],
  'plato.search.respectGitignore': false,
};
const SETTINGS = join(STATE, 'settings.json');
const WORKSPACE_STATE = join(STATE, 'workspace-state.json');
mkdirSync(STATE, { recursive: true });
writeFileSync(SETTINGS, JSON.stringify(settings));

const posts = [];
const notifications = [];
const postWaiters = [];
const waiters = [];
let cursor = 0;
let nextHostId = 1000;

function dispatch(message) {
  notifications.push(message);
  for (const waiter of [...waiters]) {
    if (waiter.predicate(message)) {
      waiters.splice(waiters.indexOf(waiter), 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    }
  }
}

function waitFor(predicate, label, timeoutMs = 20_000) {
  for (let i = cursor; i < notifications.length; i += 1) {
    if (predicate(notifications[i])) {
      cursor = i + 1;
      return Promise.resolve(notifications[i]);
    }
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error(
          `timeout waiting for ${label}. recent: ${notifications
            .slice(-10)
            .map((n) => n.method ?? n.id)
            .join(', ')}`,
        ),
      );
    }, timeoutMs);
    waiters.push({
      predicate,
      timer,
      resolve(message) {
        clearTimeout(timer);
        cursor = notifications.lastIndexOf(message) + 1;
        resolve(message);
      },
    });
  });
}

function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) {
      return Promise.resolve(posts[i]);
    }
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const recent = posts
        .slice(from)
        .slice(-10)
        .map((p) => p?.type ?? '?')
        .join(', ');
      reject(new Error(`timeout waiting for ${label}. recent posts: ${recent}`));
    }, timeoutMs);
    postWaiters.push({
      predicate,
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
  });
}

function startSidecar() {
  const child = spawn(process.execPath, [BUNDLE], {
    env: { ...process.env, HOME, USERPROFILE: HOME },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
    'line',
    (line) => {
      if (line.trim().length === 0) return;
      const message = JSON.parse(line);
      if (message.method !== undefined && message.id !== undefined) {
        const params = message.params ?? {};
        let result = {};
        if (message.method === 'secrets.get') {
          result =
            params.key === 'plato.providers.stub.apiKey'
              ? { value: 'test-key' }
              : {};
        } else if (
          message.method === 'secrets.store' ||
          message.method === 'secrets.delete'
        ) {
          result = { ok: true };
        }
        child.stdin.write(`${JSON.stringify({ id: message.id, result })}\n`);
        dispatch(message);
        return;
      }
      if (message.method === 'webview.post') {
        posts.push(message.params.message);
        for (const waiter of [...postWaiters]) {
          if (waiter.predicate(message.params.message)) {
            postWaiters.splice(postWaiters.indexOf(waiter), 1);
            waiter.resolve(message.params.message);
          }
        }
        return;
      }
      dispatch(message);
    },
  );
  return { child };
}

function send(child, message) {
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

function sendPage(child, id, message) {
  send(child, { id, method: 'webview.message', params: { message } });
}

const attentionIn = (from) =>
  notifications
    .slice(from)
    .filter((m) => m.method === 'panel.attention');

const outboxDrain = () => new Promise((resolve) => setTimeout(resolve, 350));

const exited = (child) =>
  new Promise((resolve) => child.once('exit', resolve));

const write = (path) => ({
  tool: 'write_file',
  args: { path, content: 'x' },
});

async function shutdown(child) {
  send(child, { id: nextHostId++, method: 'shutdown' });
  const code = await Promise.race([
    exited(child),
    new Promise((resolve) => setTimeout(() => resolve('running'), 5_000)),
  ]);
  if (code === 'running') child.kill();
}

const EXPECTED = 'Plato needs your answer in \u201cFix the parser\u201d.';

let failure = null;
let sidecar = null;
try {
  sidecar = startSidecar();
  const { child } = sidecar;

  send(child, {
    id: 1,
    method: 'init',
    params: {
      root: ROOT,
      settingsPath: SETTINGS,
      stateDir: STATE,
      workspaceStateFile: WORKSPACE_STATE,
      version: 'test',
    },
  });
  await waitFor((m) => m.id === 1, 'init');
  send(child, { id: 2, method: 'command', params: { command: 'plato.openChat' } });
  await waitFor((m) => m.method === 'webview.html', 'chat HTML');
  await waitFor((m) => m.id === 2, 'openChat');

  sendPage(child, 3, { type: 'rename', value: 'Fix the parser' });
  await waitPost(
    (m) => m.type === 'title' && m.text === 'Fix the parser',
    'the renamed title',
  );
  sendPage(child, 4, { type: 'mode', value: 'edit' });
  await outboxDrain();

  /* 1. Pane on screen: an approval card raises nothing. */
  await setScript([{ calls: [write('a.txt')] }, { text: 'Done.' }]);
  let mark = notifications.length;
  let postMark = posts.length;
  sendPage(child, 5, { type: 'ask', text: 'Write a.txt.' });
  await waitPost((m) => m.type === 'approval', 'the visible-pane card', postMark);
  await outboxDrain();
  assert.equal(
    attentionIn(mark).length,
    0,
    'a pane on screen gets no attention notice',
  );
  postMark = posts.length;
  sendPage(child, 6, { type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the first run', postMark);
  await outboxDrain();

  /* 2. The shell reports the pane hidden. */
  send(child, { id: 7, method: 'panel.visible', params: { visible: false } });
  await waitFor((m) => m.id === 7, 'panel.visible false');
  assert.equal(
    notifications.find((m) => m.id === 7)?.result?.ok,
    true,
    'the sidecar accepted the pane report',
  );

  /* 3. Hidden pane: one notice per pending card, with the chat title. */
  await setScript([{ calls: [write('b.txt')] }, { text: 'Done 2.' }]);
  mark = notifications.length;
  postMark = posts.length;
  sendPage(child, 8, { type: 'ask', text: 'Write b.txt.' });
  await waitPost((m) => m.type === 'approval', 'the hidden-pane card', postMark);
  const notice = await waitFor(
    (m) => m.method === 'panel.attention',
    'the attention notification',
  );
  assert.equal(
    notice.params.message,
    EXPECTED,
    'the notice carries the host sentence with the chat title',
  );
  await outboxDrain();
  assert.equal(
    attentionIn(mark).length,
    1,
    'one notice per pending card, not one per message',
  );

  /* 4. Answered, hidden again: the next card notifies again. */
  postMark = posts.length;
  sendPage(child, 9, { type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the second run', postMark);
  await outboxDrain();
  await setScript([{ calls: [write('c.txt')] }, { text: 'Done 3.' }]);
  mark = notifications.length;
  postMark = posts.length;
  sendPage(child, 10, { type: 'ask', text: 'Write c.txt.' });
  await waitPost((m) => m.type === 'approval', 'the second hidden card', postMark);
  const second = await waitFor(
    (m) => m.method === 'panel.attention',
    'the second attention notification',
  );
  assert.equal(second.params.message, EXPECTED);
  await outboxDrain();
  assert.equal(attentionIn(mark).length, 1, 'the per-card flag reset on the answer');
  postMark = posts.length;
  sendPage(child, 11, { type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the third run', postMark);
  await outboxDrain();

  /* 5. Pane shown again: a card raises nothing. */
  send(child, { id: 12, method: 'panel.visible', params: { visible: true } });
  await waitFor((m) => m.id === 12, 'panel.visible true');
  await setScript([{ calls: [write('d.txt')] }, { text: 'Done 4.' }]);
  mark = notifications.length;
  postMark = posts.length;
  sendPage(child, 13, { type: 'ask', text: 'Write d.txt.' });
  await waitPost((m) => m.type === 'approval', 'the shown-again card', postMark);
  await outboxDrain();
  assert.equal(
    attentionIn(mark).length,
    0,
    'no attention notice once the pane is shown again',
  );
  postMark = posts.length;
  sendPage(child, 14, { type: 'approve', value: 'yes' });
  await waitPost((m) => m.type === 'done', 'the fourth run', postMark);
  await outboxDrain();

  /* 6. Hidden pane: a question card notifies the same way. */
  send(child, { id: 15, method: 'panel.visible', params: { visible: false } });
  await waitFor((m) => m.id === 15, 'panel.visible false again');
  await setScript([
    {
      calls: [
        {
          tool: 'ask_user',
          args: { questions: [{ question: 'Which path?', options: ['A', 'B'] }] },
        },
      ],
    },
    { text: 'Got it.' },
  ]);
  mark = notifications.length;
  postMark = posts.length;
  sendPage(child, 16, { type: 'ask', text: 'Ask me.' });
  await waitPost((m) => m.type === 'user-question', 'the question card', postMark);
  const question = await waitFor(
    (m) => m.method === 'panel.attention',
    'the question attention notification',
  );
  assert.equal(question.params.message, EXPECTED);
  await outboxDrain();
  assert.equal(attentionIn(mark).length, 1, 'a question card notifies once');

  /* ---- the C# shell and bundle carry their built parts ------------------- */
  const sidecarHost = readFileSync(join(SRC, 'Bridge', 'SidecarHost.cs'), 'utf8');
  assert.ok(
    sidecarHost.includes('case "panel.attention":') &&
      sidecarHost.includes('PanelAttention?.Invoke'),
    'the C# shell raises PanelAttention for panel.attention',
  );
  const toolWindow = readFileSync(join(SRC, 'PlatoToolWindow.cs'), 'utf8');
  assert.ok(
    toolWindow.includes('_sidecar.PanelAttention += OnPanelAttention;'),
    'the tool window listens for attention',
  );
  assert.ok(
    toolWindow.includes('"Show chat"') &&
      toolWindow.includes('(Frame as IVsWindowFrame)?.Show()'),
    'the notice offers Show chat and reveals the frame',
  );
  assert.ok(
    toolWindow.includes('FlashTaskbar()') && toolWindow.includes('GetDialogOwnerHwnd'),
    'the tool window flashes the main window taskbar button',
  );
  assert.ok(
    toolWindow.includes('Notices.ShowInfoBar') &&
      !toolWindow.includes('showInformationMessage'),
    'the notice is a non-modal info bar and never the modal information message',
  );
  const notices = readFileSync(join(SRC, 'Native', 'Notices.cs'), 'utf8');
  assert.ok(
    notices.includes('FlashWindowEx(ref info)') &&
      notices.includes('FlashTimerNoForeground'),
    'the taskbar flash stays until the window is in the foreground',
  );
  const control = readFileSync(
    join(SRC, 'PlatoWebViewControl.xaml.cs'),
    'utf8',
  );
  assert.ok(
    control.includes('"panel.visible"') && control.includes('ReportPaneVisible'),
    'the control reports the pane visibility to the sidecar',
  );
  const bundle = readFileSync(BUNDLE, 'utf8');
  assert.ok(
    bundle.includes('panel.attention') && bundle.includes('notifyAttention'),
    'the bundle carries the shim attention hook',
  );
  assert.ok(
    bundle.includes('panel.visible'),
    'the bundle handles the pane visibility report',
  );

  console.log(
    'PASS vs attention: hidden pane notifies once per card, shown pane silent, C# wiring',
  );
} catch (error) {
  failure = error;
} finally {
  stub.kill();
  if (sidecar !== null) await shutdown(sidecar.child);
}

if (failure !== null) throw failure;
