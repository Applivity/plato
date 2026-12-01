/**
 * A sent message leaves a row in the sender's own chat (founder-directed,
 * 2026-12-01).
 *
 * The Visual Studio demo: one window's agent said it had messaged the other,
 * and the other showed nothing — and nothing in the sender said otherwise, so
 * "delivered", "queued" and "never sent" looked the same. The naming fault
 * behind that case is fixed and proven elsewhere. This is the other half: the
 * host now writes one message row for every send, naming the window it
 * reached, the folder it is in when that is not this one, and the outcome —
 * or, when the send failed, the reason as a sentence.
 *
 * The speaker shows the peer's TITLE, never its id — the person reads chat
 * titles; the id is the sessions' business. It is kept on the row (and on its
 * tooltip) so a bug report can still tell two same-named windows apart.
 *
 * Four outcomes, driven through two real windows sharing one `~/.plato`:
 *
 *   1. DELIVERED — `To <name>`, the text, state `delivered`; the stored row
 *      carries the id (not drawn). The peer's own page really got the message,
 *      and the row comes back on a reload. The peer is in THIS folder, so no
 *      folder is drawn: it would say nothing.
 *   2. REPLY — a run that arrived from another session answers it: `Reply to
 *      <name> — <folder>`, because the peer is in a different folder and the
 *      person must see WHICH window received it.
 *   3. QUEUED — the peer is parked on an approval card, so it is busy: the
 *      same row, state `queued — it is busy`.
 *   4. FAILED — the peer was killed: `Not delivered`, and the text is the
 *      reason as a sentence, with no code in it.
 *
 * The sender is the harness host. The peer is `relay-peer.mjs` in its own
 * process — the shim holds one live page per process, and a parked peer can be
 * killed instead of keeping this test alive — with its own scripted model, so
 * the two windows' turns can never be confused for one another.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  BUNDLE,
  PLATO_HOME,
  REPO,
  ROOT,
  freePort,
  posts,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------- the live registry */

/** The live sessions `~/.plato/live` currently lists, entry by entry. */
function liveEntries() {
  const dir = join(PLATO_HOME, 'live');
  try {
    return readdirSync(dir)
      .filter((n) => n.endsWith('.json'))
      .map((file) => ({ file, ...JSON.parse(readFileSync(join(dir, file), 'utf8')) }));
  } catch {
    return [];
  }
}

/** The entry the peer process published, by its pid. */
function peerEntry(pid) {
  const entry = liveEntries().find((e) => e.pid === pid);
  assert.ok(entry, `the peer window (pid ${pid}) is on the live registry`);
  return entry;
}

/* --------------------------------------------------------- a scripted model */

/** A second stub, so the peer's turns never share a cursor with the sender's. */
async function startModel() {
  const port = await freePort();
  const proc = spawn(process.execPath, [join(REPO, 'scripts', 'field', 'stub-model.mjs')], {
    env: { ...process.env, PLATO_STUB_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`the peer's model did not start: ${stderr}`)),
      15_000,
    );
    proc.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the peer's model exited ${code}: ${stderr}`));
    });
  });
  return {
    port,
    async setScript(steps) {
      const response = await fetch(`http://127.0.0.1:${port}/__script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ steps, observers: [] }),
      });
      assert.equal(response.status, 200, "the peer's model accepted the script");
    },
    kill() {
      proc.kill('SIGKILL');
    },
  };
}

/* ------------------------------------------------------------- the peer window */

/** Settings for a peer: one connection, to the peer's own scripted model. */
const peerSettings = (port) => ({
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
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.secrets.allow': [],
  'plato.search.respectGitignore': false,
});

/** One peer window, with its line protocol turned into awaited events. */
class Peer {
  constructor(child) {
    this.child = child;
    this.events = [];
    this.waiters = [];
    this.buffer = '';
    child.stdout.on('data', (chunk) => this.data(String(chunk)));
    child.once('exit', () => {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`the peer exited while waiting for ${waiter.label}`));
      }
    });
  }

  data(text) {
    this.buffer += text;
    let at;
    while ((at = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, at);
      this.buffer = this.buffer.slice(at + 1);
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      this.events.push(event);
      for (const waiter of [...this.waiters]) {
        if (waiter.predicate(event)) {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          clearTimeout(waiter.timer);
          waiter.resolve(event);
        }
      }
    }
  }

  waitFor(predicate, label, from = 0, timeoutMs = 20_000) {
    for (let i = from; i < this.events.length; i += 1) {
      if (predicate(this.events[i])) return Promise.resolve(this.events[i]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const seen = this.events
          .slice(from)
          .map((e) => `${e.event}:${e.type ?? e.post?.type ?? ''}`)
          .join(', ');
        reject(new Error(`timeout waiting for ${label} in the peer. seen: ${seen}`));
      }, timeoutMs);
      this.waiters.push({ predicate, label, resolve, reject, timer });
    });
  }

  send(line) {
    this.child.stdin.write(`${line}\n`);
  }

  kill() {
    this.child.kill('SIGKILL');
  }
}

async function startPeer(modelPort, root) {
  const stateDir = mkdtempSync(join(tmpdir(), 'plato-relay-peer-state-'));
  const child = spawn(process.execPath, [join(HERE, 'relay-peer.mjs')], {
    env: {
      ...process.env,
      PLATO_HOME,
      PLATO_HOST_BUNDLE: BUNDLE,
      PLATO_PEER_ROOT: root,
      PLATO_PEER_STATE: stateDir,
      PLATO_PEER_SETTINGS: JSON.stringify(peerSettings(modelPort)),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const peer = new Peer(child);
  await peer.waitFor((e) => e.event === 'ready', 'the peer window to open');
  return peer;
}

/* -------------------------------------------------------------- the run steps */

/** One tool call, as the scripted model would make it. */
const sendStep = (to, text) => ({
  calls: [{ tool: 'send_to_session', args: { to, text } }],
});

/** How a relay row reads, live (`meta.who`) or restored (`who`). */
const speakerOf = (row) => row.meta?.who ?? row.who;

let failure = null;
// Everything this test starts is killed in `finally`, so a red run leaves no
// window or model behind to keep the suite's process alive.
let peerModel = null;
const peers = [];
try {
  // Solo, so a philosopher's notice cannot interleave with the run's posts.
  settings['plato.orchestration'] = 'solo';

  const sender = await startHost();
  peerModel = await startModel();

  /* =================================================================
     1. Delivered: same folder, so the row names the peer and nothing more.
     ================================================================= */
  const peer = await startPeer(peerModel.port, ROOT);
  peers.push(peer);
  await peerModel.setScript([{ text: 'Thanks — I got it.' }]);
  const first = peerEntry(peer.child.pid);
  const PING = 'Ping from this window.';
  await setScript([sendStep(first.id, PING), { text: 'Sent.' }]);
  let mark = posts.length;
  sender.receive({ type: 'ask', text: 'Message the other window.' });
  const delivered = await waitPost((m) => m.type === 'relay-out', 'the sent-message row', mark);
  assert.equal(
    speakerOf(delivered),
    `To ${first.name}`,
    'the row names the peer by its title — and no folder, because it is this one',
  );
  assert.equal(
    String(speakerOf(delivered)).includes(first.id),
    false,
    'the id is not on the face of the row',
  );
  assert.equal(delivered.meta?.toId, first.id, 'but it rides the row, for diagnosis');
  assert.equal(delivered.text, PING, 'and the text that was sent');
  assert.equal(delivered.meta?.state, 'delivered', 'with the outcome, in one word');
  assert.notEqual(delivered.meta?.bad, true, 'a delivered row is not a failure');

  // The peer's own page really got it — the row is not a claim about a send
  // that never happened.
  await peer.waitFor(
    (e) =>
      e.event === 'post' &&
      e.post?.type === 'relay-in' &&
      e.post?.text === PING &&
      e.post?.started === true,
    "the peer's window to receive the message",
  );
  await waitPost((m) => m.type === 'done', 'the sending run to finish', mark);

  // The log, not only the page: a reload draws the same row. The reload also
  // creates the live session this window keeps for the rest of the test.
  const beforeReload = new Set(liveEntries().map((e) => e.file));
  mark = posts.length;
  const again = await startHost();
  const restore = posts
    .slice(mark)
    .find((m) => m.type === 'restore' && Array.isArray(m.log));
  assert.ok(restore, 'the reloaded page got its conversation back');
  const stored = restore.log.filter((e) => e.k === 'msg' && e.cls === 'out');
  assert.equal(stored.length, 1, 'the sent message is one row in the stored log');
  assert.equal(speakerOf(stored[0]), `To ${first.name}`, 'the drawn name again');
  assert.equal(stored[0].toId, first.id, 'and the id is in the record');
  assert.equal(stored[0].text, PING);
  assert.equal(stored[0].state, 'delivered');
  const ownEntry = liveEntries().find(
    (e) => e.pid === process.pid && !beforeReload.has(e.file),
  );
  assert.ok(ownEntry, 'the reloaded window has its own live session');

  // The first peer is done; the next one sits in a different folder.
  peer.kill();
  const otherRoot = mkdtempSync(join(tmpdir(), 'plato-relay-other-'));
  const away = await startPeer(peerModel.port, otherRoot);
  peers.push(away);

  /* =================================================================
     2. Reply: the folder is drawn, because it is not this one.
     ================================================================= */
  const awayId = peerEntry(away.child.pid).id;
  // The sender's script is in place BEFORE the message leaves the peer, so the
  // answer's model turn cannot race this test's own setup.
  await setScript([sendStep(awayId, 'Answering your message.'), { text: 'Replied.' }]);
  await peerModel.setScript([
    sendStep(ownEntry.id, 'May I help?'),
    // A slow closing turn holds the peer busy, so the answer that arrives
    // while it finishes is queued every time.
    { text: 'Standing by.', delayMs: 3000 },
  ]);
  mark = posts.length;
  const awayMark = away.events.length;
  away.send('ask Say hello to the other window.');
  const arriving = await waitPost(
    (m) => m.type === 'relay-in' && m.text === 'May I help?',
    "the peer's message to arrive",
    mark,
  );
  const reply = await waitPost(
    (m) => m.type === 'relay-out',
    'the reply row',
    posts.indexOf(arriving),
  );
  // The peer's title follows its own run; the name on the receipt is the one
  // the send resolved, and the peer is still held busy, so reading now is it.
  const answerer = peerEntry(away.child.pid);
  assert.equal(
    speakerOf(reply),
    `Reply to ${answerer.name} — ${otherRoot}`,
    'an answer is a reply, and the folder says WHICH window received it',
  );
  assert.equal(reply.meta?.toId, answerer.id, 'the id is kept, off the face');
  assert.equal(reply.text, 'Answering your message.');
  assert.equal(reply.meta?.state, 'queued — it is busy', 'the peer was still finishing');
  await waitPost((m) => m.type === 'done', 'the answer run to finish', mark);
  // The peer's own run ends, then it answers the queued reply. Wait for both
  // before the next scenario scripts the peer's model again.
  const firstEnd = await away.waitFor(
    (e) => e.event === 'post' && e.post?.type === 'done',
    "the peer's own run to finish",
    awayMark,
  );
  await away.waitFor(
    (e) => e.event === 'post' && e.post?.type === 'done',
    'the peer to answer the queued reply',
    away.events.indexOf(firstEnd) + 1,
    30_000,
  );

  /* =================================================================
     3. Queued: the peer is busy before the send even starts.
     ================================================================= */
  await peerModel.setScript([
    { calls: [{ tool: 'write_file', args: { path: 'peer.txt', content: 'x' } }] },
  ]);
  away.send('ask Write peer.txt.');
  await away.waitFor(
    (e) => e.event === 'post' && e.post?.type === 'approval',
    'the peer to park on its approval card',
  );
  const busy = peerEntry(away.child.pid);
  const BUSY = 'Are you there?';
  await setScript([sendStep(busy.id, BUSY), { text: 'Sent.' }]);
  mark = posts.length;
  again.receive({ type: 'ask', text: 'Ask the other window again.' });
  const queued = await waitPost((m) => m.type === 'relay-out', 'the queued-message row', mark);
  assert.equal(speakerOf(queued), `To ${busy.name} — ${otherRoot}`);
  assert.equal(queued.meta?.toId, busy.id, 'the id is kept, off the face');
  assert.equal(queued.text, BUSY);
  assert.equal(
    queued.meta?.state,
    'queued — it is busy',
    'a queued send is told apart from a delivered one',
  );
  assert.notEqual(queued.meta?.bad, true, 'queued is not a failure');
  await away.waitFor(
    (e) =>
      e.event === 'post' &&
      e.post?.type === 'relay-in' &&
      e.post?.text === BUSY &&
      e.post?.queued === true,
    'the peer to queue the message',
  );
  await waitPost((m) => m.type === 'done', 'the sending run to finish', mark);

  /* =================================================================
     4. Failed: the peer is gone, and the reason is a sentence.
     ================================================================= */
  const dead = peerEntry(away.child.pid);
  away.kill();
  await sleep(200);
  await setScript([sendStep(dead.name, 'Anyone there?'), { text: 'Could not send.' }]);
  mark = posts.length;
  again.receive({ type: 'ask', text: 'Try the other window once more.' });
  const failed = await waitPost((m) => m.type === 'relay-out', 'the failed row', mark);
  assert.equal(speakerOf(failed), 'Not delivered');
  assert.equal(
    failed.text,
    `no live session matches "${dead.name}"`,
    'the reason is what happened, in words — no code',
  );
  assert.equal(failed.meta?.state, 'failed');
  assert.equal(failed.meta?.bad, true, 'a failed send is the one bad row');

  await again.panel().disposeAsync();
} catch (error) {
  failure = error;
} finally {
  for (const started of peers) started.kill();
  peerModel?.kill();
  stub.kill();
}

/* ------------------------------------------------------------- the page's side */

// The page draws the row the host posts, and a restore draws the stored one.
// These are source assertions, the same way the other page tests pin what the
// field harness reads — the host tests above cannot render the DOM.
if (failure === null) {
  const { chatHtml } = createRequire(import.meta.url)(join(HERE, '..', 'out', 'webview.js'));
  const html = chatHtml({ tabs: true, relay: true, noun: 'tab' }, { imgSrc: 'file:' });
  const script = html.slice(html.indexOf('<script'));
  assert.ok(html.includes('.msg.out'), 'a sent message has its own row style');
  assert.ok(script.includes("case 'relay-out'"), 'the page draws the row the host posts');
  const handler = script.slice(script.indexOf("case 'relay-out'"));
  const liveCase = handler.slice(0, 900);
  assert.ok(liveCase.includes('addRelayState'), 'with the outcome under it');
  assert.ok(
    liveCase.includes('toId') && /row\.title\s*=/.test(liveCase),
    'and the id on the row tooltip, never in the text',
  );
  assert.ok(
    script.includes('t.toId'),
    'a restored row puts the id back on its tooltip too',
  );
  const helper = script.slice(script.indexOf('function addRelayState'));
  assert.ok(
    helper.slice(0, 400).includes("' bad'"),
    'and the bad colour is added only for a failed send',
  );
}

if (failure !== null) throw failure;
