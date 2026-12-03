/**
 * `allowed-tools` grants through the Visual Studio shim (Box 2, 2026-12-03).
 *
 * The VS surface bundles the shared VS Code host unchanged, so the grant card,
 * the `/skills` session rows and their answers are the editor's code. What the
 * VS lane owns is the shim: the card's message must cross it with every field
 * the page renders, the answer must cross back with the value the page posts,
 * and the page the shim serves must be the one that draws the card.
 *
 * What it proves:
 *   1. a typed `/name` asks the grant through the shim, and the post carries
 *      core's title, body, options, skill and patterns, with no caution on an
 *      ordinary grant; the served page holds the grant renderer, the answer
 *      values and the caution markup;
 *   2. `message` covers the model's tool call — no ordinary approval card —
 *      and the file is written;
 *   3. `conversation` lasts past the run, and `/skills` shows the session
 *      heading, the row and `Ask again for …`; Revoke prints core's sentence
 *      and the section is gone;
 *   4. `dismiss` is not a conversation decline: no line, the ordinary card
 *      asks, and the next run offers the grant again;
 *   5. `keep` is a refusal: core's sentence, the ordinary card, and the
 *      declined pattern set is not offered again in this session;
 *   6. a whole-shell grant carries core's caution sentence and tooltip (macOS
 *      only) — and, on Windows, a shell entry is inert by core's own rule, so
 *      no card is drawn at all.
 *
 * The main grant is `Write`, not `Bash(...)`, because core makes every shell
 * entry inert on `win32` (the bash tokenizer cannot describe cmd.exe), and
 * this file runs in the Windows suite too. The wire value is `conversation`,
 * the value the page and the host share; the words the person reads say
 * "session" (core's copy). This test reads every sentence from core's
 * exports, never typing them here.
 *
 * It does NOT prove WebView2 rendering or the Visual Studio tool-window
 * frames. That is the manual window check.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// The VS package has no runtime dependency on core (see `host/entry.ts`); the
// same compiled core the bundle requires is reached by the same relative path,
// so the suite needs no workspace link of its own.
import {
  allowedForConversationLine,
  allowedForMessageLine,
  EVERY_SHELL_TOOLTIP,
  EVERY_SHELL_WARNING,
  GRANT_CARD_OPTIONS,
  GRANT_CARD_TITLE,
  GRANT_CONVERSATION_HEADING,
  GRANT_KEEP_ASKING,
  grantAskAgainAction,
  grantCardBody,
  grantRevokedLine,
  grantStoreRow,
} from '../../core/dist/src/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-grant-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-grant-root-'));
const STATE = join(HOME, 'state');
const PLATO_HOME = join(HOME, '.plato');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
process.env['PLATO_HOME'] = PLATO_HOME;
mkdirSync(STATE, { recursive: true });
mkdirSync(PLATO_HOME, { recursive: true });

const skillFile = (name, description, body, allowed) =>
  [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    'allowed-tools:',
    `  - ${allowed}`,
    '---',
    '',
    body,
  ].join('\n');

const SOURCE = join(HOME, '.claude', 'skills');
mkdirSync(join(SOURCE, 'grant-skill'), { recursive: true });
writeFileSync(
  join(SOURCE, 'grant-skill', 'SKILL.md'),
  skillFile('grant-skill', 'A skill that asks for a grant.', 'Plain body.\n', 'Write'),
);
mkdirSync(join(SOURCE, 'whole-skill'), { recursive: true });
writeFileSync(
  join(SOURCE, 'whole-skill', 'SKILL.md'),
  skillFile('whole-skill', 'A skill that asks for every command.', 'Plain body.\n', 'Bash'),
);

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

async function setScript(steps) {
  const response = await fetch(`http://127.0.0.1:${port}/__script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps }),
  });
  assert.equal(response.status, 200, 'the stub accepted the script');
}

/** A run that writes one file, then answers. The grant is what skips the card. */
const writeThenSay = (path, text) => [
  { calls: [{ tool: 'write_file', args: { path, content: 'written' } }] },
  { text },
];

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
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.secrets.allow': [],
};

const posts = [];
const waiters = [];
const transport = {
  html: '',
  setHtml(html) { transport.html = html; },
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
  async request() { return undefined; },
};

function waitPost(predicate, label, from = 0, timeoutMs = 30_000) {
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
      resolve(message) { clearTimeout(timer); resolve(message); },
    });
  });
}

const require = createRequire(import.meta.url);
const { start } = require('../dist/plato-host.cjs');

const lineTexts = (from) =>
  posts.slice(from).filter((m) => m.type === 'skills-line').map((m) => m.text);
const approvals = (from) =>
  posts.slice(from).filter((m) => m.type === 'approval');

/** A run ends either cleanly or with the host's error line. */
const ended = (from, label) =>
  waitPost((m) => m.type === 'done' || m.type === 'error', label, from);

/** Ask `/name`, take the card that crosses the shim, answer it. */
async function askGrant(host, name, value) {
  const from = posts.length;
  host.receive({ type: 'ask', text: `/${name}` });
  const card = await waitPost((m) => m.type === 'skills-grant', `the grant card for ${name}`, from);
  host.receive({ type: 'skills-grant-answer', value });
  return { from, card };
}

let failure = null;
try {
  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings,
    // The run cannot leave the wire without a key for the stub connection;
    // m4a's harness passes the same one.
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore');

  // Import both home skills through the ordinary card, then wait for the
  // refreshed menu, the moment `/name` can resolve.
  const cardMark = posts.length;
  const importCard = await waitPost(
    (m) => m.type === 'skills-card',
    'skills-card',
    cardMark,
  );
  assert.equal(importCard.source, 'claude');
  host.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  await waitPost((m) => m.type === 'skills-card-done', 'skills-card-done', cardMark);
  await waitPost(
    (m) =>
      m.type === 'slash-meta' &&
      (m.commands ?? []).some((c) => c.id === 'grant-skill') &&
      (m.commands ?? []).some((c) => c.id === 'whole-skill'),
    'the refreshed skill menu',
    cardMark,
  );

  /* 1. The card crosses the shim with every field the page renders. */
  {
    await setScript(writeThenSay('granted.txt', 'Grant done.'));
    const { from, card } = await askGrant(host, 'grant-skill', 'message');
    assert.equal(card.title, GRANT_CARD_TITLE, 'core owns the title');
    assert.equal(card.body, grantCardBody('grant-skill', ['Write']), 'core owns the body');
    assert.deepEqual(card.options, [...GRANT_CARD_OPTIONS], 'core owns the options, in order');
    assert.equal(card.skill, 'grant-skill');
    assert.deepEqual(card.patterns, ['Write'], 'only the honoured entry is offered');
    assert.equal(card.wholeShell, false, 'a file tool is not the whole shell');
    assert.equal('warning' in card, false, 'no caution on an ordinary grant');
    assert.equal('warningTooltip' in card, false, 'no tooltip either');

    // The page the shim serves is the shared one: the grant renderer, the
    // three answer values, the answer post and the caution markup.
    assert.ok(
      transport.html.includes("card.className = 'card skills-grant';"),
      'the served page draws the grant card',
    );
    assert.ok(
      transport.html.includes("const values = ['message', 'conversation', 'keep'];"),
      'the answer values are the page’s',
    );
    assert.ok(
      transport.html.includes("vsapi.postMessage({ type: 'skills-grant-answer', value });"),
      'the answer crosses the shim',
    );
    assert.ok(
      transport.html.includes("warn.className = 'sg-warn';"),
      'the served page draws the caution row',
    );
    assert.ok(
      transport.html.includes('String(m.warningTooltip ||') &&
        transport.html.includes('note.textContent = String(m.warning);'),
      'the caution sentence and its tooltip cross the shim',
    );

    /* 2. `message` covers the model's tool call, card and all. */
    assert.ok(lineTexts(from).includes(allowedForMessageLine(['Write'])), 'the choice is printed');
    const done = await ended(from, 'the granted run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(approvals(from).length, 0, 'no ordinary approval card');
    assert.equal(existsSync(join(ROOT, 'granted.txt')), true, 'the granted write ran');
  }

  /* 3. `conversation` lasts past the run, and `/skills` shows it. */
  {
    await setScript(writeThenSay('session-1.txt', 'Conversation done.'));
    const { from } = await askGrant(host, 'grant-skill', 'conversation');
    assert.ok(
      lineTexts(from).includes(allowedForConversationLine(['Write'])),
      'the choice is printed',
    );
    await ended(from, 'the granted run');

    // A second run: neither card, the write still covered.
    await setScript(writeThenSay('session-2.txt', 'Again.'));
    const again = posts.length;
    host.receive({ type: 'ask', text: '/grant-skill' });
    await ended(again, 'the second run');
    assert.equal(
      posts.slice(again).some((m) => m.type === 'skills-grant'),
      false,
      'no second card',
    );
    assert.equal(approvals(again).length, 0, 'no approval card either');
    assert.equal(existsSync(join(ROOT, 'session-2.txt')), true, 'the session grant covered it');

    // The page: the session heading, the row, and one Revoke for the pattern.
    const pageFrom = posts.length;
    host.receive({ type: 'slash-run', id: 'skills' });
    const page = await waitPost((m) => m.type === 'skills-page', 'the skills page', pageFrom);
    assert.ok(page.lines.includes(GRANT_CONVERSATION_HEADING), 'the session heading is drawn');
    assert.ok(
      page.lines.includes(`  ${grantStoreRow('Write', 'grant-skill')}`),
      'the row names the pattern and the skill',
    );
    const revoke = page.actions.find((a) => a.kind === 'revoke' && a.pattern === 'Write');
    assert.ok(revoke, 'the row has a Revoke');
    assert.equal(revoke.label, grantAskAgainAction('Write'), 'the label is core’s');

    // Revoke crosses the shim: core's sentence, and the row is gone.
    const revokeFrom = posts.length;
    host.receive({ type: 'skills-page-answer', action: { kind: 'revoke', pattern: 'Write' } });
    assert.ok(
      lineTexts(revokeFrom).includes(grantRevokedLine(['Write'])),
      'the revoke is printed',
    );
    const redrawn = await waitPost(
      (m) => m.type === 'skills-page',
      'the redrawn page',
      revokeFrom,
    );
    assert.equal(
      redrawn.lines.includes(GRANT_CONVERSATION_HEADING),
      false,
      'the session section is gone',
    );
  }

  /* 4. `dismiss` is not a decline: the next run offers the grant again. */
  {
    await setScript(writeThenSay('dismissed.txt', 'After a denial.'));
    const { from } = await askGrant(host, 'grant-skill', 'dismiss');
    const ordinary = await waitPost(
      (m) => m.type === 'approval',
      'the ordinary card after a dismiss',
      from,
    );
    assert.ok(ordinary.preview.includes('written'), 'the ordinary card shows what would be written');
    host.receive({ type: 'approve', value: 'no' });
    await ended(from, 'the dismissed run');
    assert.equal(lineTexts(from).length, 0, 'a dismissal prints no line');

    await setScript(writeThenSay('asked-again.txt', 'Asked again.'));
    const again = posts.length;
    host.receive({ type: 'ask', text: '/grant-skill' });
    const card = await waitPost((m) => m.type === 'skills-grant', 'the grant again', again);
    assert.equal(card.skill, 'grant-skill', 'the next run offers again');
    host.receive({ type: 'skills-grant-answer', value: 'dismiss' });
    await waitPost((m) => m.type === 'approval', 'the ordinary card again', again);
    host.receive({ type: 'approve', value: 'no' });
    await ended(again, 'the parked run');
  }

  /* 5. `keep` is a refusal: core's sentence, then no re-offer. */
  {
    await setScript(writeThenSay('kept.txt', 'Kept asking.'));
    const { from } = await askGrant(host, 'grant-skill', 'keep');
    const ordinary = await waitPost((m) => m.type === 'approval', 'the ordinary card', from);
    assert.ok(ordinary.preview.includes('written'), 'the ordinary card shows what would be written');
    assert.ok(lineTexts(from).includes(GRANT_KEEP_ASKING), 'the refusal is printed');
    host.receive({ type: 'approve', value: 'yes' });
    await ended(from, 'the kept run');

    // The declined pattern set is not offered again in this session.
    await setScript(writeThenSay('no-reoffer.txt', 'No re-offer.'));
    const again = posts.length;
    host.receive({ type: 'ask', text: '/grant-skill' });
    await waitPost((m) => m.type === 'approval', 'the ordinary card, no re-offer', again);
    assert.equal(
      posts.slice(again).some((m) => m.type === 'skills-grant'),
      false,
      'the declined pattern set is not offered again',
    );
    host.receive({ type: 'approve', value: 'no' });
    await ended(again, 'the last run');
  }

  /* 6. The whole-shell caution. Shell entries are inert on win32 by core's
        own rule (the tokenizer describes bash, not cmd.exe), so the caution
        can only be drawn on POSIX; Windows asserts the inert rule instead. */
  {
    await setScript([{ text: 'Whole done.' }]);
    if (process.platform === 'win32') {
      const from = posts.length;
      host.receive({ type: 'ask', text: '/whole-skill' });
      assert.equal(
        posts.slice(from).some((m) => m.type === 'skills-grant'),
        false,
        'a shell entry draws no card on Windows',
      );
      const done = await ended(from, 'the whole-shell run');
      assert.equal(done.type, 'done', JSON.stringify(done));
    } else {
      const { from, card } = await askGrant(host, 'whole-skill', 'dismiss');
      assert.equal(card.wholeShell, true, 'a bare Bash is the whole shell');
      assert.deepEqual(card.patterns, ['Bash']);
      assert.equal(card.body, grantCardBody('whole-skill', ['Bash']), 'the body has no caution');
      assert.equal(card.warning, EVERY_SHELL_WARNING, 'the caution sentence is core’s');
      assert.equal(card.warningTooltip, EVERY_SHELL_TOOLTIP, 'the tooltip is core’s');
      const done = await ended(from, 'the whole-shell run');
      assert.equal(done.type, 'done', JSON.stringify(done));
      assert.equal(approvals(from).length, 0, 'no shell block, so no ordinary card');
    }
  }

  host.panel()?.dispose();
  console.log(
    `PASS skills grant shim: "${GRANT_CARD_TITLE}" crossed with ${GRANT_CARD_OPTIONS.length} options; ` +
      'message, conversation, dismiss and keep answered; session row and Revoke drawn; ' +
      (process.platform === 'win32'
        ? 'shell entry inert on Windows'
        : 'whole-shell caution carried'),
  );
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}
if (failure !== null) {
  console.error(failure);
  process.exitCode = 1;
}
