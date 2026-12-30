/**
 * D49ij: the Visual Studio side of external links (D49if).
 *
 * What it proves through the real sidecar bundle:
 *   - a page `open-external` for an http(s) URL reaches the shell as
 *     `env.openExternal` with the whole address (host, path, query, fragment),
 *     so the Uri the shim parses is the address the reply gave;
 *   - the chat says nothing when the shell opened the link;
 *   - only http and https reach the shell: another scheme is dropped with no
 *     request and no notice;
 *   - a shell that could not open the link (ok false, or an error) puts one
 *     notice in the chat;
 *   - the C# shell carries the `env.openExternal` handler, the opener accepts
 *     only http and https, and WebView2 cancels a stray web navigation;
 *   - D49is: the VS page is not VS Code's native-link flow — a plain click is
 *     prevented, Ctrl/Cmd+click posts open-external, and the hover tip names
 *     the platform modifier.
 *
 * Visual Studio itself — the system browser that opens — is a field check,
 * not this test. The fake host answers the bridge methods the C# shell
 * answers in production (`env.openExternal`).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE = join(HERE, '..', 'dist', 'plato-host.cjs');
const SRC = join(HERE, '..', 'src', 'Plato.Vs');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-url-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-url-root-'));
const STATE = mkdtempSync(join(tmpdir(), 'plato-vs-url-state-'));

const requests = [];
const notifications = [];
const waiters = [];
let cursor = 0;
let nextHostId = 1000;
// What the fake C# shell answers for env.openExternal: opened, refused, or an
// error the shim must turn into the same "could not open" notice.
let openReply = 'ok';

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
            .map((n) => n.method)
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
        requests.push(message);
        if (message.method === 'env.openExternal') {
          if (openReply === 'error') {
            child.stdin.write(
              `${JSON.stringify({
                id: message.id,
                error: { code: -32000, message: 'no browser' },
              })}\n`,
            );
          } else {
            child.stdin.write(
              `${JSON.stringify({
                id: message.id,
                result: { ok: openReply === 'ok' },
              })}\n`,
            );
          }
          return;
        }
        child.stdin.write(`${JSON.stringify({ id: message.id, result: {} })}\n`);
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

const exited = (child) =>
  new Promise((resolve) => child.once('exit', resolve));

const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

const openRequests = () =>
  requests.filter((r) => r.method === 'env.openExternal');

function noticePosts(from) {
  return notifications
    .slice(from)
    .filter(
      (m) =>
        m.method === 'webview.post' &&
        m.params.message?.type === 'notice',
    );
}

async function waitRequest(predicate, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = requests.find(predicate);
    if (hit !== undefined) return hit;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timeout waiting for ${label}`);
}

async function shutdown(child) {
  send(child, { id: nextHostId++, method: 'shutdown' });
  const code = await Promise.race([
    exited(child),
    new Promise((resolve) => setTimeout(() => resolve('running'), 5_000)),
  ]);
  if (code === 'running') child.kill();
}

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
      settingsPath: join(STATE, 'settings.json'),
      stateDir: STATE,
      workspaceStateFile: join(STATE, 'workspace-state.json'),
      version: 'test',
    },
  });
  await waitFor((m) => m.id === 1, 'init');
  send(child, { id: 2, method: 'command', params: { command: 'plato.openChat' } });
  const htmlNote = await waitFor((m) => m.method === 'webview.html', 'chat HTML');
  // D49is: web links open on Ctrl/Cmd+click (Word-style). The Visual Studio
  // page is NOT VS Code's native-link flow: a plain click is prevented and
  // does nothing; a Ctrl/Cmd+click posts open-external to the host.
  const pageHtml = String(htmlNote.params?.html ?? '');
  assert.ok(
    pageHtml.includes('data-plato-native-links="false"'),
    'the VS page leaves web links to the host, not the webview native link flow',
  );
  assert.ok(
    pageHtml.includes('if (held && CAPS.nativeLinks) { return; }') &&
      pageHtml.includes(
        "if (held) { vsapi.postMessage({ type: 'open-external', url: href }); }",
      ),
    'Ctrl/Cmd+click posts open-external; a plain click is prevented and does nothing',
  );
  assert.ok(
    pageHtml.includes("'Ctrl+click to open'") &&
      pageHtml.includes("'Cmd+click to open'"),
    'the hover tip carries the platform modifier hint',
  );
  await waitFor((m) => m.id === 2, 'openChat');

  // ---- an https link: the whole address reaches the shell ---------------
  let mark = notifications.length;
  const queryUrl = 'https://example.com/docs/page?q=a%20b&x=1#top';
  send(child, {
    id: 3,
    method: 'webview.message',
    params: { message: { type: 'open-external', url: queryUrl } },
  });
  const first = await waitRequest(
    (r) => r.method === 'env.openExternal' && r.params?.url === queryUrl,
    'the https env.openExternal request with its host, query and fragment',
  );
  assert.equal(first.params.url, queryUrl);
  assert.equal(first.params.url.length, queryUrl.length);

  // ---- an http link with a port ------------------------------------------
  const httpUrl = 'http://localhost:3000/x';
  send(child, {
    id: 4,
    method: 'webview.message',
    params: { message: { type: 'open-external', url: httpUrl } },
  });
  await waitRequest(
    (r) => r.method === 'env.openExternal' && r.params?.url === httpUrl,
    'the http env.openExternal request',
  );
  await settle();
  assert.equal(
    noticePosts(mark).length,
    0,
    'the chat says nothing when the shell opened the link',
  );

  // ---- a scheme other than http(s) never reaches the shell ---------------
  const before = openRequests().length;
  mark = notifications.length;
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'mailto:a@b.c']) {
    send(child, {
      id: 5,
      method: 'webview.message',
      params: { message: { type: 'open-external', url: bad } },
    });
  }
  await settle();
  assert.equal(
    openRequests().length,
    before,
    'no non-http scheme reaches the shell',
  );
  assert.equal(
    noticePosts(mark).length,
    0,
    'a refused scheme puts no notice in the chat',
  );

  // ---- the scheme check is case-insensitive, and the host is normalised --
  send(child, {
    id: 6,
    method: 'webview.message',
    params: { message: { type: 'open-external', url: 'HTTPS://Example.com/Path' } },
  });
  await waitRequest(
    (r) =>
      r.method === 'env.openExternal' &&
      r.params?.url === 'https://example.com/Path',
    'the upper-case scheme opened as https',
  );

  // ---- the shell refused: one notice in the chat -------------------------
  openReply = 'refused';
  mark = notifications.length;
  send(child, {
    id: 7,
    method: 'webview.message',
    params: { message: { type: 'open-external', url: 'https://example.com/refused' } },
  });
  const refused = await waitFor(
    (m) =>
      m.method === 'webview.post' &&
      m.params.message?.type === 'notice' &&
      /Could not open the link/.test(String(m.params.message.text)),
    'the refused notice',
  );
  assert.match(
    String(refused.params.message.text),
    /no browser accepted it/,
    'the notice names the reason the host gave for a refused opener',
  );
  assert.equal(noticePosts(mark).length, 1, 'exactly one notice for a refusal');

  // ---- the shell failed: the same notice, not a silent drop --------------
  openReply = 'error';
  mark = notifications.length;
  send(child, {
    id: 8,
    method: 'webview.message',
    params: { message: { type: 'open-external', url: 'https://example.com/error' } },
  });
  await waitFor(
    (m) =>
      m.method === 'webview.post' &&
      m.params.message?.type === 'notice' &&
      /Could not open the link/.test(String(m.params.message.text)),
    'the failed-opener notice',
  );
  assert.equal(noticePosts(mark).length, 1, 'exactly one notice for a failure');

  // ---- the C# shell and bundle carry their built parts -------------------
  const sidecarHost = readFileSync(join(SRC, 'Bridge', 'SidecarHost.cs'), 'utf8');
  assert.ok(
    sidecarHost.includes('case "env.openExternal":'),
    'the C# shell handles env.openExternal',
  );
  assert.ok(
    sidecarHost.includes('private void HandleExternal('),
    'the C# shell has the handler',
  );
  const links = readFileSync(join(SRC, 'Native', 'Links.cs'), 'utf8');
  assert.ok(
    links.includes('Uri.UriSchemeHttp') && links.includes('Uri.UriSchemeHttps'),
    'the C# opener accepts only http and https',
  );
  assert.ok(
    links.includes('UseShellExecute = true'),
    'the C# opener starts the browser through the shell',
  );
  const control = readFileSync(
    join(SRC, 'PlatoWebViewControl.xaml.cs'),
    'utf8',
  );
  assert.ok(
    control.includes('Links.IsWeb(e.Uri)') && control.includes('e.Cancel = true;'),
    'WebView2 cancels a stray web navigation',
  );
  assert.ok(
    control.includes('Links.Open(url)'),
    'the cancelled navigation is handed to the browser',
  );
  const bundle = readFileSync(BUNDLE, 'utf8');
  assert.ok(
    bundle.includes('env.openExternal'),
    'the bundle carries the shim opener',
  );

  console.log(
    'PASS vs open-external: full URL to shell, scheme gate, refusal notice, C# wiring',
  );
} catch (error) {
  failure = error;
} finally {
  if (sidecar !== null) await shutdown(sidecar.child);
}

if (failure !== null) throw failure;
