/**
 * A second Plato window, as its own process, for `relay-out.test.mjs`.
 *
 * NOT a test file: `node --test "test/**\/*.test.mjs"` does not pick it up.
 *
 * Why a process and not a second `startHost()`: the shim keeps ONE live panel
 * and one page per process (`__configure` clears it), so two windows in one
 * process share a page — the test could not talk to them apart, and a run
 * parked on an approval card in the first could never be answered after the
 * second replaced it, which keeps the test's own process alive forever. A peer
 * process can be killed, and the test's window stays the only one it drives.
 *
 * It is the same bundle the harness runs — this package's compiled
 * `out/extension.js` through the Visual Studio lane's shim — under the same
 * `HOME` (so both windows share `~/.plato/live`), with its own state directory
 * and its own scripted model.
 *
 * Protocol:
 *   stdout, one JSON object per line —
 *     {"event":"ready","pid":N}         the window is open and registered
 *     {"event":"post","type":...,"post":...}  every message the page would get
 *     {"event":"exiting"}
 *   stdin, one command per line —
 *     ask <text>        start a user run, as if typed
 *     approve yes       answer the open approval card
 *     quit              exit cleanly
 */
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { start } = require(process.env['PLATO_HOST_BUNDLE']);

const say = (event, extra = {}) => {
  process.stdout.write(`${JSON.stringify({ event, ...extra })}\n`);
};

let ready = false;
const transport = {
  setHtml() {},
  post(message) {
    say('post', { type: message?.type, post: message });
    // The restore is posted once the page said it was ready: the window is
    // open and its live entry is on disk, so the test can now address it.
    if (message?.type === 'restore' && !ready) {
      ready = true;
      say('ready', { pid: process.pid });
    }
  },
  reveal() {},
  disposed() {},
  async request() {
    return undefined;
  },
};

const host = start({
  root: process.env['PLATO_PEER_ROOT'],
  stateDir: process.env['PLATO_PEER_STATE'],
  settings: JSON.parse(process.env['PLATO_PEER_SETTINGS'] ?? '{}'),
  // The same key the harness seeds for the scripted model.
  secrets: { 'plato.providers.stub.apiKey': 'test-key' },
  transport,
});

await host.execute('plato.openChat');
host.receive({ type: 'ready' });

const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const text = line.trim();
  if (text === 'quit') {
    say('exiting');
    process.exit(0);
  }
  if (text.startsWith('ask ')) {
    host.receive({ type: 'ask', text: text.slice(4) });
  }
  if (text === 'approve yes') {
    host.receive({ type: 'approve', value: 'yes' });
  }
});
// The test died or killed us: nothing left to serve.
lines.on('close', () => process.exit(0));
