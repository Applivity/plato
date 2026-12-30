/**
 * "Plato: Add to Chat", through the VS shim (2026-12-07).
 *
 * The Visual Studio shell has no VS Code editor model. It reads the real text
 * view's selection, sends it with the command request, and the shim presents
 * it as `vscode.window.activeTextEditor` for exactly that invocation. What is
 * proved here is that the SHARED command — label, caps, refusals and chip —
 * runs unchanged over that bridge:
 *   - the chip carries `file:start-end (N lines)` and the body's size;
 *   - an empty selection posts nothing;
 *   - a secret path and an Office container are refused with the existing
 *     sentences, and no chip is posted for either.
 *
 * The real Visual Studio window is the witness for the menu item itself; this
 * file proves the path it feeds.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-select-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-select-root-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

const require = createRequire(import.meta.url);

mkdirSync(STATE, { recursive: true });
mkdirSync(join(ROOT, 'src'), { recursive: true });
writeFileSync(
  join(STATE, 'workspace-state.json'),
  JSON.stringify({
    'plato.chatMode': 'edit',
    'plato.chatLog': [],
    'plato.chatTitle': '',
    'plato.chatSessions': [],
  }),
  'utf8',
);

const plain = join(ROOT, 'src', 'foo.ts');
const body = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
  .map((line) => 'const ' + line + ' = 1;')
  .join('\n');
writeFileSync(plain, body, 'utf8');

const secret = join(ROOT, '.env');
writeFileSync(secret, 'TOKEN=not-a-real-token\n', 'utf8');

const office = join(ROOT, 'notes.docx');
writeFileSync(
  office,
  Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]),
);

const posts = [];
const requests = [];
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
  async request(method, params) {
    requests.push({ method, params });
    return {};
  },
};

const { start } = require('../dist/plato-host.cjs');

function waitPost(predicate, label, from = 0, timeoutMs = 15_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for ${label}`)),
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

let failure = null;
try {
  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings: {
      'plato.connections': [
        {
          id: 'stub',
          kind: 'openai',
          baseUrl: 'http://127.0.0.1:1/v1',
          models: ['stub-model'],
        },
      ],
      'plato.model': 'stub:stub-model',
      'plato.chatMode': 'edit',
    },
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });

  // 1. A real selection stages the shared chip with the shared label. The
  // COLD OPEN is the first case: the command opens the chat itself, the page
  // is not listening yet, and the shared host must HOLD the chip until the
  // page says ready — otherwise the chip is lost. The test proves the hold:
  // nothing arrives before ready, the chip arrives after it.
  const fromPlain = posts.length;
  host.setSelection({
    path: plain,
    startLine: 4,
    endLine: 12,
    startCharacter: 0,
    endCharacter: 0,
    body,
  });
  await host.execute('plato.addSelectionToChat');
  host.setSelection(null);
  await settle();
  assert.equal(
    posts.slice(fromPlain).some((m) => m.type === 'attach-selection'),
    false,
    'the cold-open chip is held until the page is ready',
  );
  host.receive({ type: 'ready' });
  const chip = await waitPost(
    (m) => m.type === 'attach-selection',
    'the selection chip after ready',
    fromPlain,
  );
  assert.equal(chip.name, 'src/foo.ts:5-12 (8 lines)', 'the chip label is the relative range');
  assert.equal(chip.size, body.length, 'the chip carries the body size');

  // 2. No editor, no chip, and the shared sentence is the answer — the same
  // one VS Code gives when the command runs with nothing selected.
  const fromEmpty = posts.length;
  const emptyMessages = requests.length;
  await host.execute('plato.addSelectionToChat');
  await settle();
  assert.equal(
    posts.slice(fromEmpty).some((m) => m.type === 'attach-selection'),
    false,
    'no chip without a selection',
  );
  const emptyRefusal = requests
    .slice(emptyMessages)
    .find((r) => r.method === 'ui.message');
  assert.ok(emptyRefusal, 'the no-selection answer reached the shell');
  assert.equal(
    emptyRefusal.params.message,
    'Select some text in the editor first.',
    'the shared no-selection sentence',
  );

  // 3. A secret path is refused with the shared sentence, before any chip.
  const fromSecret = posts.length;
  const secretMessages = requests.length;
  host.setSelection({
    path: secret,
    startLine: 0,
    endLine: 0,
    startCharacter: 0,
    endCharacter: 5,
    body: 'TOKEN',
  });
  await host.execute('plato.addSelectionToChat');
  host.setSelection(null);
  await settle();
  assert.equal(
    posts.slice(fromSecret).some((m) => m.type === 'attach-selection'),
    false,
    'no chip for a secret path',
  );
  const secretRefusal = requests
    .slice(secretMessages)
    .find((r) => r.method === 'ui.message');
  assert.ok(secretRefusal, 'the secret refusal reached the shell as a message');
  assert.equal(
    secretRefusal.params.message,
    'Plato cannot add this file. It is a protected file.',
    'the shared protected-file sentence (copy audit item 18)',
  );

  // 4. An Office container is refused with the shared sentence, no chip.
  const fromOffice = posts.length;
  const officeMessages = requests.length;
  host.setSelection({
    path: office,
    startLine: 0,
    endLine: 0,
    startCharacter: 0,
    endCharacter: 5,
    body: 'notes',
  });
  await host.execute('plato.addSelectionToChat');
  host.setSelection(null);
  await settle();
  assert.equal(
    posts.slice(fromOffice).some((m) => m.type === 'attach-selection'),
    false,
    'no chip for an Office container',
  );
  const officeRefusal = requests
    .slice(officeMessages)
    .find((r) => r.method === 'ui.message');
  assert.ok(officeRefusal, 'the Office refusal reached the shell as a message');
  assert.match(
    String(officeRefusal.params.message),
    /Word document/,
    'the shared Office sentence',
  );

  console.log(
    'selection add shim: chip label, empty selection, secret and Office refusals',
  );
} catch (error) {
  failure = error;
} finally {
  if (failure) {
    console.error(failure);
    process.exit(1);
  }
  process.exit(0);
}
