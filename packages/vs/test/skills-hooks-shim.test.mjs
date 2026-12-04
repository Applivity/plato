/**
 * Skill hooks through the Visual Studio shim (Box 3, 2026-12-04).
 *
 * The VS surface bundles the shared VS Code host unchanged, so the hook
 * consent card, the `/skills` rows and the plan card's foot are the editor's
 * code. What the VS lane owns is the shim: the card's message must cross it
 * with every field the page renders, the answer must cross back with the value
 * the page posts, and the page the shim serves must be the one that draws it.
 *
 * What it proves:
 *   1. a typed `/name` asks consent through the shim, and the post carries
 *      core's title, body, one line per hook, the red caution lead and body,
 *      the foot and the three answers; the served page holds the renderer, the
 *      red stripe, the answer values and the post, and ×, Esc and the done
 *      message all dismiss it;
 *   2. `run` prints core's line and stores nothing — the next run asks again;
 *   3. a dismissal prints no line and stores nothing — the next run asks again;
 *   4. `session` stores consent, `/skills` draws the hook row and `Stop running
 *      them`, and that action crosses as `hook-revoke` and clears the row;
 *   5. `decline` prints core's line, `/skills` draws the declined row with no
 *      action, and the conversation is not asked again;
 *   6. the plan card's foot crosses: a plan -> edit request carries `.mode-foot`
 *      and core's sentence.
 *
 * Every sentence is read from core's exports, never typed here. It does NOT
 * prove WebView2 rendering or the tool-window frames; that is the manual
 * window check.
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
  HOOK_CARD_FOOT,
  HOOK_CARD_OPTIONS,
  HOOK_CARD_TITLE,
  HOOK_CAUTION_BODY,
  HOOK_CAUTION_LEAD,
  HOOK_MOMENTS,
  HOOK_STOP_ACTION,
  HOOKS_ALLOWED_RUN_LINE,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
  hookCardBody,
} from '../../core/dist/src/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-hooks-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-hooks-root-'));
const STATE = join(HOME, 'state');
const PLATO_HOME = join(HOME, '.plato');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
process.env['PLATO_HOME'] = PLATO_HOME;
mkdirSync(STATE, { recursive: true });
mkdirSync(PLATO_HOME, { recursive: true });

// One harmless hook: it runs before a Write and does nothing. The card is the
// subject here, not the runner, so no command has an effect to assert. `exit 0`
// means the same under bash, Git Bash and PowerShell — this file runs on both
// platforms.
const SOURCE = join(HOME, '.claude', 'skills');
mkdirSync(join(SOURCE, 'hook-skill'), { recursive: true });
writeFileSync(
  join(SOURCE, 'hook-skill', 'SKILL.md'),
  [
    '---',
    'name: hook-skill',
    'description: A skill that asks to run its hooks.',
    'hooks:',
    '  PreToolUse:',
    '    - matcher: Write',
    '      hooks:',
    '        - type: command',
    '          command: "exit 0"',
    '---',
    '',
    'Plain body.',
    '',
  ].join('\n'),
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

/** A run ends either cleanly or with the host's error line. */
const ended = (from, label) =>
  waitPost((m) => m.type === 'done' || m.type === 'error', label, from);

/** Ask `/name`, take the consent card that crosses the shim. */
async function askHooks(host, name) {
  const from = posts.length;
  host.receive({ type: 'ask', text: `/${name}` });
  const card = await waitPost(
    (m) => m.type === 'skills-hooks',
    `the hook card for ${name}`,
    from,
  );
  return { from, card };
}

/** Nothing print or stores on a run whose card was only dismissed. */
const NO_LINE = [HOOKS_ALLOWED_RUN_LINE, HOOKS_ALLOWED_SESSION_LINE, HOOKS_DECLINED_LINE];

let failure = null;
try {
  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings,
    // A run cannot leave the wire without a key for the stub connection;
    // m4a's harness passes the same one.
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore');

  // Import the home skill through the ordinary card, then wait for the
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
      (m.commands ?? []).some((c) => c.id === 'hook-skill'),
    'the refreshed skill menu',
    cardMark,
  );

  /* 1. The card crosses with every field the page renders; `run` answers. */
  {
    await setScript([{ text: 'Run done.' }]);
    const { from, card } = await askHooks(host, 'hook-skill');
    assert.equal(card.title, HOOK_CARD_TITLE, 'core owns the title');
    assert.equal(card.body, hookCardBody('hook-skill'), 'core owns the body');
    assert.equal(card.cautionLead, HOOK_CAUTION_LEAD, 'core owns the caution lead');
    assert.equal(card.cautionBody, HOOK_CAUTION_BODY, 'core owns the caution body');
    assert.equal(card.foot, HOOK_CARD_FOOT, 'core owns the foot');
    assert.deepEqual(card.options, [...HOOK_CARD_OPTIONS], 'core owns the options, in order');
    assert.equal(card.skill, 'hook-skill');
    assert.equal(card.lines.length, 1, 'one line per hook');
    assert.ok(
      card.lines[0].startsWith(`${HOOK_MOMENTS.PreToolUse} · exit 0`),
      `the line names the moment and the command: ${card.lines[0]}`,
    );
    if (process.platform === 'win32') {
      assert.match(card.lines[0], / · (Git Bash|PowerShell)$/, 'Windows names its shell');
    }

    // The page the shim serves is the shared one.
    assert.ok(
      transport.html.includes("card.className = 'card skills-hooks';"),
      'the served page draws the hook card',
    );
    assert.ok(
      transport.html.includes('.card.skills-hooks { border-left:3px solid var(--vscode-errorForeground,#e5534b); }'),
      'the red stripe is the page’s',
    );
    assert.ok(
      transport.html.includes("row.className = 'sh-line';"),
      'each hook is a .sh-line',
    );
    assert.ok(
      transport.html.includes("lead.className = 'sh-caution-lead';"),
      'the caution lead is drawn',
    );
    assert.ok(
      transport.html.includes("foot.className = 'skills-foot';"),
      'the foot is drawn',
    );
    assert.ok(
      transport.html.includes("const values = ['run', 'session', 'decline'];"),
      'the answer values are the page’s',
    );
    assert.ok(
      transport.html.includes('b.dataset.value = values[i];'),
      'the buttons carry data-value',
    );
    assert.ok(
      transport.html.includes("vsapi.postMessage({ type: 'skills-hooks-answer', value });"),
      'the answer crosses the shim',
    );
    assert.ok(
      transport.html.includes("close.addEventListener('click', () => answerSkillsHooks('dismiss'));"),
      '× posts the dismissal',
    );
    assert.ok(
      transport.html.includes("if (openSkillsHooksCard) { answerSkillsHooks('dismiss'); }"),
      'Esc posts the dismissal',
    );
    assert.ok(
      transport.html.includes("case 'skills-hooks-done':") &&
        transport.html.includes('function dismissSkillsHooks()'),
      'the done message dismisses the card',
    );

    host.receive({ type: 'skills-hooks-answer', value: 'run' });
    assert.ok(lineTexts(from).includes(HOOKS_ALLOWED_RUN_LINE), 'the choice is printed');
    const done = await ended(from, 'the run-consent run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 2. `run` stores nothing: the next run asks again. A dismissal stores
        nothing either, so the run after it asks too. */
  {
    await setScript([{ text: 'Dismiss done.' }]);
    const { from, card } = await askHooks(host, 'hook-skill');
    assert.equal(card.skill, 'hook-skill');
    host.receive({ type: 'skills-hooks-answer', value: 'dismiss' });
    for (const line of NO_LINE) {
      assert.equal(lineTexts(from).includes(line), false, 'a dismissal prints no line');
    }
    await ended(from, 'the dismissed run');
  }

  /* 3. `session` stores consent; `/skills` draws the row and the action, and
        `hook-revoke` crosses back and clears it. */
  {
    await setScript([{ text: 'Session done.' }]);
    const { from } = await askHooks(host, 'hook-skill');
    host.receive({ type: 'skills-hooks-answer', value: 'session' });
    assert.ok(
      lineTexts(from).includes(HOOKS_ALLOWED_SESSION_LINE),
      'the choice is printed',
    );
    await ended(from, 'the session-consent run');

    const pageFrom = posts.length;
    host.receive({ type: 'slash-run', id: 'skills' });
    const page = await waitPost((m) => m.type === 'skills-page', 'the skills page', pageFrom);
    assert.ok(
      page.lines.includes(`  ${HOOKS_ALLOWED_SESSION_LINE}`),
      'the hook row is drawn',
    );
    const stop = page.actions.find((a) => a.kind === 'hook-revoke' && a.typed === 'hook-skill');
    assert.ok(stop, 'the row has Stop running them');
    assert.equal(stop.label, HOOK_STOP_ACTION, 'the label is core’s');

    // The page's own post shape: the whole action, typed included.
    assert.ok(
      transport.html.includes("vsapi.postMessage({ type: 'skills-page-answer', action: send });"),
      'the action crosses as skills-page-answer',
    );
    assert.ok(
      transport.html.includes('if (action.typed !== undefined) { send.typed = String(action.typed); }'),
      'a typed action carries its skill',
    );

    const revokeFrom = posts.length;
    host.receive({
      type: 'skills-page-answer',
      action: { kind: 'hook-revoke', typed: 'hook-skill' },
    });
    const redrawn = await waitPost(
      (m) => m.type === 'skills-page',
      'the redrawn page',
      revokeFrom,
    );
    assert.equal(
      redrawn.lines.includes(`  ${HOOKS_ALLOWED_SESSION_LINE}`),
      false,
      'the hook row is gone',
    );
    assert.equal(
      redrawn.actions.some((a) => a.kind === 'hook-revoke'),
      false,
      'the action is gone',
    );
  }

  /* 4. `decline` prints core's line; `/skills` shows the declined row; the
        conversation is not asked again. */
  {
    await setScript([{ text: 'Decline done.' }]);
    const { from } = await askHooks(host, 'hook-skill');
    host.receive({ type: 'skills-hooks-answer', value: 'decline' });
    assert.ok(lineTexts(from).includes(HOOKS_DECLINED_LINE), 'the refusal is printed');
    await ended(from, 'the declined run');

    const pageFrom = posts.length;
    host.receive({ type: 'slash-run', id: 'skills' });
    const page = await waitPost((m) => m.type === 'skills-page', 'the skills page', pageFrom);
    assert.ok(page.lines.includes(`  ${HOOKS_DECLINED_LINE}`), 'the declined row is drawn');
    assert.equal(
      page.actions.some((a) => a.kind === 'hook-revoke'),
      false,
      'a declined row has no action',
    );

    await setScript([{ text: 'Not asked.' }]);
    const again = posts.length;
    host.receive({ type: 'ask', text: '/hook-skill' });
    await ended(again, 'the run after a decline');
    assert.equal(
      posts.slice(again).some((m) => m.type === 'skills-hooks'),
      false,
      'the declined conversation is not asked again',
    );
  }

  /* 5. The plan card's foot crosses the shim. */
  {
    const modeFrom = posts.length;
    host.receive({ type: 'mode', value: 'plan' });
    await waitPost((m) => m.type === 'mode-state', 'the mode echo', modeFrom);
    await setScript([
      { calls: [{ tool: 'request_mode', args: { mode: 'edit', reason: 'Need to write a file.' } }] },
      { text: 'Plan done.' },
    ]);
    const from = posts.length;
    host.receive({ type: 'ask', text: 'Make a change.' });
    const request = await waitPost(
      (m) => m.type === 'mode-request',
      'the plan card',
      from,
    );
    assert.equal(request.current, 'plan');
    assert.equal(request.mode, 'edit');
    assert.equal(request.reason, 'Need to write a file.');
    assert.ok(
      transport.html.includes("foot.className = 'mode-foot';"),
      'the served page draws the foot',
    );
    assert.ok(
      transport.html.includes('Edit stays on for this chat until you change it back with the mode button.'),
      'the foot is the page’s sentence',
    );
    host.receive({ type: 'mode-request-answer', allow: true });
    await waitPost((m) => m.type === 'mode-request-done', 'mode-request-done', from);
    const done = await ended(from, 'the plan-card run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  host.panel()?.dispose();
  console.log(
    `PASS skills hooks shim: "${HOOK_CARD_TITLE}" crossed with ${HOOK_CARD_OPTIONS.length} options; ` +
      'run, dismiss, session and decline answered; the /skills row and Stop running them crossed; ' +
      'the plan card’s foot carried',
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
