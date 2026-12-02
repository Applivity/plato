/**
 * Skills through the Visual Studio shim (2026-12-02, S-C..S-I).
 *
 * The VS surface bundles the shared VS Code host unchanged, so the consent
 * card, the `/skills` page and their answers are the editor's code. What the
 * VS lane owns is the shim: the messages must cross it in both directions and
 * the card must be drawn by the page the shim serves.
 *
 * What it proves:
 *   1. activation finds `~/.claude/skills/demo-skill` and the host serves a
 *      `skills-card` through the shim, naming the source, the count and the
 *      copy destination;
 *   2. the served page is the shared one — the same CSP with the shim's only
 *      asset rule (`data:`, because a VS page has no resource root), and the
 *      card renderer with `data-source` / `data-scope` and the `skills-answer`
 *      post;
 *   3. `skills-answer: import` round-trips: the card closes, the transcript
 *      line is exact, the copy is byte-identical with `origin.json`, and the
 *      skill appears on `/skills`;
 *   4. `skills-page-answer` disables the skill through the page and the page
 *      is redrawn; `skills-page-close` acknowledges.
 *
 * It does NOT prove WebView2 rendering or the Visual Studio tool-window
 * frames. That is the manual window check (K.4).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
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
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-skills-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-skills-root-'));
const STATE = join(HOME, 'state');
const PLATO_HOME = join(HOME, '.plato');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;
process.env['PLATO_HOME'] = PLATO_HOME;
mkdirSync(STATE, { recursive: true });
mkdirSync(PLATO_HOME, { recursive: true });

const require = createRequire(import.meta.url);
const { start } = require('../dist/plato-host.cjs');

const SKILL = '---\nname: demo-skill\ndescription: A demo skill for the shim test.\n---\nSay hello from the demo skill.\n';
const sourceDir = join(HOME, '.claude', 'skills', 'demo-skill');
mkdirSync(sourceDir, { recursive: true });
writeFileSync(join(sourceDir, 'SKILL.md'), SKILL, 'utf8');
const sourceHash = createHash('sha256').update(readFileSync(join(sourceDir, 'SKILL.md'))).digest('hex');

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
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), timeoutMs);
    waiters.push({
      predicate,
      resolve(message) { clearTimeout(timer); resolve(message); },
    });
  });
}

const settings = { 'plato.secrets.protect': [], 'plato.secrets.allow': [] };

let failure = null;
try {
  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings,
    secrets: {},
    transport,
  });
  await host.execute('plato.openChat');
  host.receive({ type: 'ready' });
  await waitPost((m) => m.type === 'restore', 'restore');

  // 1. The shared host's question reaches the VS shim.
  const card = await waitPost((m) => m.type === 'skills-card', 'skills-card');
  assert.equal(card.source, 'claude');
  assert.equal(card.scope, 'home');
  assert.equal(card.heading, 'Claude Code skills found');
  assert.equal(
    card.body,
    '~/.claude/skills holds 1 skill. Import a copy into ~/.plato/skills?',
  );
  assert.equal(card.importLabel, 'Import 1 skill');
  assert.equal(card.declineLabel, 'Not now');

  // 2. The page the shim serves is the shared page: the same inline renderer,
  //    and the one asset rule the VS host can honour (cspSource `data:`).
  assert.ok(transport.html.length > 0, 'the shim was served a page');
  assert.ok(
    transport.html.includes(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-",
    ),
    'the served CSP keeps the shared page and the shim asset rule',
  );
  assert.ok(transport.html.includes("card.className = 'card skills-card';"), 'the card renderer is served');
  assert.ok(transport.html.includes('card.dataset.source = String(m.source'), 'data-source is rendered');
  assert.ok(transport.html.includes('card.dataset.scope = String(m.scope'), 'data-scope is rendered');
  assert.ok(
    transport.html.includes("vsapi.postMessage({ type: 'skills-answer', value: value });"),
    'the card answers through the shim',
  );

  // 3. Import round-trips: the answer crosses the shim, the copy lands.
  const mark = posts.length;
  host.receive({ type: 'skills-answer', value: 'import' });
  const line = await waitPost(
    (m) => m.type === 'skills-line',
    'the import line',
    mark,
  );
  assert.equal(line.text, 'Imported 1 skill from ~/.claude/skills.');
  await waitPost((m) => m.type === 'skills-card-done', 'skills-card-done', mark);

  const copied = join(PLATO_HOME, 'skills', 'demo-skill', 'SKILL.md');
  assert.ok(existsSync(copied), 'the copy is in the Plato home');
  assert.equal(
    createHash('sha256').update(readFileSync(copied)).digest('hex'),
    sourceHash,
    'the copy is byte-identical to the source',
  );
  const origin = JSON.parse(readFileSync(join(PLATO_HOME, 'skills', 'demo-skill', 'origin.json'), 'utf8'));
  assert.equal(origin.schema, 1);
  assert.equal(origin.command, 'demo-skill');
  assert.equal(origin.source, 'claude');
  assert.equal(origin.scope, 'home');
  // The store records the path it scanned; its spelling can differ from the
  // temp path (macOS `/var` symlink, Windows 8.3 short form), so prove the
  // record names this source by reading through it.
  assert.equal(origin.sourceRelative, 'demo-skill');
  assert.equal(readFileSync(join(origin.sourcePath, 'SKILL.md'), 'utf8'), SKILL);
  assert.match(String(origin.skillHash), /^sha256:[0-9a-f]{64}$/);

  // 4. `/skills` opens through the shim, with the imported skill and its actions.
  const pageMark = posts.length;
  host.receive({ type: 'slash-run', id: 'skills' });
  const page = await waitPost((m) => m.type === 'skills-page', 'skills-page', pageMark);
  assert.ok(
    page.lines.some((l) => l === 'claude · home — ~/.claude/skills — 1 skill — Imported'),
    `the source line reads as imported: ${JSON.stringify(page.lines)}`,
  );
  assert.ok(
    page.lines.some((l) => l === 'demo-skill — claude · home — enabled'),
    'the skill line reads as enabled',
  );
  const disable = page.actions.find((a) => a.kind === 'disable' && a.typed === 'demo-skill');
  assert.ok(disable, 'the page offers Disable for the imported skill');

  // 5. A page answer crosses the shim, changes the copy's state, redraws.
  const answerMark = posts.length;
  host.receive({
    type: 'skills-page-answer',
    action: {
      kind: 'disable',
      typed: 'demo-skill',
      command: 'demo-skill',
      scope: 'home',
      source: 'claude',
    },
  });
  await waitPost(
    (m) => m.type === 'skills-line' && m.text === 'Disabled demo-skill.',
    'the disable line',
    answerMark,
  );
  const redrawn = await waitPost(
    (m) => m.type === 'skills-page',
    'the redrawn skills page',
    answerMark,
  );
  assert.ok(
    redrawn.lines.some((l) => l === 'demo-skill — claude · home — disabled'),
    'the page redraws with the skill disabled',
  );

  // 6. Close crosses the shim.
  const closeMark = posts.length;
  host.receive({ type: 'skills-page-close' });
  await waitPost((m) => m.type === 'skills-page-done', 'skills-page-done', closeMark);

  host.panel()?.dispose();
  console.log(
    `PASS skills shim: card "${card.heading}" served; import wrote sha256 ${sourceHash.slice(0, 12)}…; ` +
      'page disable redrew; page close acknowledged',
  );
} catch (error) {
  failure = error;
}
if (failure !== null) {
  console.error(failure);
  process.exitCode = 1;
}
