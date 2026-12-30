/**
 * D49iz: Protected files "Add file" through the Visual Studio shim (D49iu).
 *
 * What it proves, through the real sidecar host with the VS shim:
 *   - the page's `secrets-pick-allow` opens the OS file dialog through
 *     `vscode.window.showOpenDialog`: one file, not a folder, starting at the
 *     workspace root, asking for "Add";
 *   - a file picked inside the workspace is stored in `plato.secrets.allow` as
 *     a workspace-relative path with forward slashes, persisted to
 *     settings.json, and the Settings page is redrawn with it listed;
 *   - a nested file keeps its relative path; a repeat pick is listed once;
 *   - a file outside the workspace is refused with the plain sentence and
 *     nothing is stored;
 *   - a cancelled dialog (the shell answers with no paths, as the C# shell
 *     does) changes nothing.
 *
 * The shell side is pinned by source checks: the shim's `showOpenDialog`
 * sends `ui.openDialog`; the C# bridge routes it to `FileDialogService.Show`,
 * which opens a Microsoft.Win32.OpenFileDialog on the UI thread and answers
 * with the absolute paths. The real dialog itself is proven in the Visual
 * Studio window, not here.
 */
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src', 'Plato.Vs');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-picker-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-picker-root-'));
const OUTSIDE_DIR = mkdtempSync(join(tmpdir(), 'plato-vs-picker-outside-'));
const STATE = join(HOME, 'state');
mkdirSync(STATE, { recursive: true });
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

const require = createRequire(import.meta.url);
const { start } = require('../dist/plato-host.cjs');

writeFileSync(join(ROOT, 'local.properties'), 'sdk.dir=/x\n', 'utf8');
mkdirSync(join(ROOT, 'app'), { recursive: true });
writeFileSync(join(ROOT, 'app', '.env.example'), 'KEY=\n', 'utf8');
const OUTSIDE = join(OUTSIDE_DIR, 'secret.env');
writeFileSync(OUTSIDE, 'X=1\n', 'utf8');

const posts = [];
const waiters = [];
const requests = [];
/** What the fake C# shell answers for each `ui.openDialog`, in order. */
const dialogAnswers = [];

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
  async request(method, params) {
    requests.push({ method, params });
    if (method === 'ui.openDialog') {
      // The shell answers `{ paths }` for a pick and `{}` for Cancel.
      return dialogAnswers.shift() ?? {};
    }
    return {};
  },
};

function waitPost(predicate, label, from = 0, timeoutMs = 20_000) {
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
              .slice(-10)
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

const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

let failure = null;
try {
  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings: {
      'plato.connections': [],
      'plato.model': 'anthropic:claude-sonnet-4-5',
      'plato.reasoning': 'off',
      'plato.orchestration': 'solo',
      'plato.compaction.threshold': 0.8,
      'plato.secrets.protect': [],
      'plato.secrets.allow': [],
      'plato.search.respectGitignore': false,
    },
    secrets: {},
    transport,
  });

  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore');

  /* ---- 1. A file at the root: one file, from the root, stored relative -- */
  dialogAnswers.push({ paths: [join(ROOT, 'local.properties')] });
  let mark = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  let payload = await waitPost(
    (m) =>
      m.type === 'settings' &&
      Array.isArray(m.secrets?.allow) &&
      m.secrets.allow.includes('local.properties'),
    'the picked file in the allow list',
    mark,
  );
  assert.ok(
    payload.secrets.allow.includes('local.properties'),
    'the picked file is listed by its workspace-relative path',
  );
  const dialog = requests.filter((r) => r.method === 'ui.openDialog').pop();
  assert.deepEqual(
    dialog?.params,
    {
      canSelectMany: false,
      canSelectFiles: true,
      canSelectFolders: false,
      openLabel: 'Add',
      defaultPath: ROOT,
    },
    'the dialog picks one file at the workspace root with the Add label',
  );
  const stored = JSON.parse(readFileSync(join(STATE, 'settings.json'), 'utf8'));
  assert.ok(
    Array.isArray(stored['plato.secrets.allow']) &&
      stored['plato.secrets.allow'].includes('local.properties'),
    'the setting is persisted',
  );

  /* ---- 2. A nested file keeps its relative path with forward slashes --- */
  dialogAnswers.push({ paths: [join(ROOT, 'app', '.env.example')] });
  mark = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  payload = await waitPost(
    (m) =>
      m.type === 'settings' &&
      Array.isArray(m.secrets?.allow) &&
      m.secrets.allow.includes('app/.env.example'),
    'the nested picked file',
    mark,
  );
  assert.ok(
    payload.secrets.allow.includes('app/.env.example'),
    'a nested file is stored relative to the workspace root',
  );

  /* ---- 3. A repeat pick is listed once --------------------------------- */
  dialogAnswers.push({ paths: [join(ROOT, 'local.properties')] });
  mark = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  payload = await waitPost(
    (m) => m.type === 'settings' && Array.isArray(m.secrets?.allow),
    'the redrawn settings after the repeat pick',
    mark,
  );
  assert.equal(
    payload.secrets.allow.filter((v) => v === 'local.properties').length,
    1,
    'a repeat pick is listed once',
  );

  /* ---- 4. Outside the workspace: plain refusal, nothing stored --------- */
  dialogAnswers.push({ paths: [OUTSIDE] });
  mark = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  payload = await waitPost(
    (m) => m.type === 'settings' && typeof m.flash === 'string',
    'the outside-workspace flash',
    mark,
  );
  assert.equal(
    payload.flash,
    'That file is outside the workspace. Files here are listed by their path from the workspace root.',
    'the refusal says plainly that the file is outside the workspace',
  );
  assert.equal(payload.flashError, true, 'the refusal carries the error tone');
  assert.ok(
    !(payload.secrets?.allow ?? []).includes(OUTSIDE) &&
      !(payload.secrets?.allow ?? []).some((v) => v.includes('secret.env')),
    'the outside file is not stored',
  );

  /* ---- 5. Cancel changes nothing --------------------------------------- */
  dialogAnswers.push({});
  mark = posts.length;
  host.receive({ type: 'secrets-pick-allow' });
  await settle(400);
  assert.ok(
    posts.slice(mark).every((m) => m.type !== 'settings'),
    'cancelling the dialog changes nothing',
  );
  assert.notEqual(
    requests.filter((r) => r.method === 'ui.openDialog').length,
    0,
    'the cancel went through a real dialog request',
  );

  /* ---- C# and shim wiring ---------------------------------------------- */
  const sidecarHost = readFileSync(join(SRC, 'Bridge', 'SidecarHost.cs'), 'utf8');
  assert.ok(
    sidecarHost.includes('case "ui.openDialog":') &&
      sidecarHost.includes('FileDialogService.Show('),
    'the C# bridge routes ui.openDialog to the native file dialog',
  );
  const fileDialog = readFileSync(
    join(SRC, 'Native', 'FileDialogService.cs'),
    'utf8',
  );
  assert.ok(
    fileDialog.includes('Microsoft.Win32.OpenFileDialog') &&
      fileDialog.includes('Multiselect = canSelectMany') &&
      fileDialog.includes('InitialDirectory = defaultPath') &&
      fileDialog.includes('dialog.FileNames'),
    'the dialog is a native OpenFileDialog that starts at defaultPath and answers with absolute paths',
  );
  const shim = readFileSync(join(HERE, '..', 'host', 'shim', 'vscode.ts'), 'utf8');
  assert.ok(
    shim.includes("uiRequest('ui.openDialog'") &&
      shim.includes('return result.paths.filter('),
    'the shim sends ui.openDialog and maps the shell paths to file URIs',
  );
  const bundle = readFileSync(join(HERE, '..', 'dist', 'plato-host.cjs'), 'utf8');
  assert.ok(
    bundle.includes('secrets-pick-allow') && bundle.includes('ui.openDialog'),
    'the bundle carries the picker handler and the dialog request',
  );

  await host.dispose?.();
  console.log(
    'PASS vs picker: native dialog through the shim, relative path stored, outside refused, cancel silent, C# wiring',
  );
} catch (error) {
  failure = error;
}

if (failure !== null) {
  console.error('FAIL vs picker');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exitCode = 1;
}
