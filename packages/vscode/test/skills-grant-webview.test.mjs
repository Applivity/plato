/**
 * The grant card and the /skills Revoke, as the page actually ships
 * (Box 2, 2026-12-03).
 *
 * The host tests prove the wiring end to end; this one proves the page half:
 * the card draws core's title, body and options — never words of its own — and
 * its three answers post the exact `value` the host maps to consent, refusal
 * or dismissal. It also pins the Revoke forwarding the page needed and did not
 * have: an action without its `pattern` reaches the host as a malformed
 * message and does nothing.
 *
 * `PLATO_WEBVIEW_OUT` points these assertions at an older build, as the
 * attachment webview test does.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));

function around(needle, chars) {
  const at = script.indexOf(needle);
  assert.ok(at >= 0, `the page no longer carries "${needle}"`);
  return script.slice(at, at + chars);
}

/* ------------------------------------------------------------- the card */

assert.match(
  script,
  /case 'skills-grant':\s*showSkillsGrant\(m\);/,
  'the host posts a skills-grant, and the page knows the kind',
);
assert.match(
  script,
  /case 'skills-grant-done':\s*dismissSkillsGrant\(\);/,
  'and the host can close it',
);

const card = around('function showSkillsGrant', 5_000);
assert.match(
  card,
  /card\.className = 'card skills-grant'/,
  'the card carries its own kind, for the field driver and the render suite',
);
assert.match(card, /card\.dataset\.skill/, 'and the skill it names');
assert.match(
  card,
  /h\.textContent = String\(m\.title \|\| ''\)/,
  'the title is the host’s — core’s words — never typed by the page',
);
assert.match(
  card,
  /body\.textContent = String\(m\.body \|\| ''\)/,
  'the body is the host’s too',
);
assert.match(
  card,
  /const values = \['message', 'conversation', 'keep'\]/,
  'the three answers are the host’s three meanings, in his order',
);
assert.match(
  card,
  /b\.dataset\.value = values\[i\]/,
  'each button names its answer for the driver',
);
assert.match(
  card,
  /b\.textContent = String\(options\[i\]\)/,
  'and the label is the option core sent, not a page constant',
);
assert.match(
  card,
  /b\.addEventListener\('click', \(\) => answerSkillsGrant\(values\[i\]\)\)/,
  'a click posts that answer',
);
assert.match(
  around('function answerSkillsGrant', 700),
  /vsapi\.postMessage\(\{ type: 'skills-grant-answer', value \}\)/,
  'with the exact value the host maps to consent, refusal or dismissal',
);
assert.match(
  card,
  /answerSkillsGrant\('dismiss'\)/,
  'the close button dismisses, which is not a refusal',
);

/* ---------------------------------------------------- the whole-shell caution */

assert.match(
  card,
  /if \(m\.warning\) \{/,
  'the caution row is drawn only when the host sends one',
);
assert.match(
  card,
  /setAttribute\('role', 'img'\)/,
  'the icon is an image to a screen reader',
);
assert.match(
  card,
  /setAttribute\('aria-label', String\(m\.warningTooltip \|\| ''\)\)/,
  'named by core’s tooltip',
);
assert.match(
  card,
  /createElementNS\('http:\/\/www\.w3\.org\/2000\/svg', 'title'\)/,
  'and the tooltip is also the native title',
);
assert.match(card, /setAttribute\('width', '14'\)/, 'the icon is 14 wide');
assert.match(card, /setAttribute\('height', '14'\)/, 'and 14 tall');
assert.match(card, /stroke', 'currentColor'/, 'it takes the row’s warning colour');
assert.match(card, /note\.textContent = String\(m\.warning\)/, 'the sentence is the host’s');
assert.match(
  html,
  /\.card \.sg-warn \{ display:flex; align-items:baseline;/,
  'the row aligns the icon to the sentence baseline',
);
assert.match(
  html,
  /--vscode-editorWarning-foreground/,
  'in the theme’s warning colour',
);

/* ---------------------------------------------------------------- Esc */

assert.match(
  around("if (e.key === 'Escape')", 1_200),
  /if \(openSkillsGrantCard\) \{ answerSkillsGrant\('dismiss'\); \}/,
  'Esc dismisses the card without declining the conversation',
);

/* ---------------------------------------------------------- the reload */

assert.match(
  around("case 'restore':", 1_400),
  /openSkillsGrantCard = null;/,
  'a restore detaches the old node, so the re-post draws a fresh card',
);

/* -------------------------------------------------------- the Revoke */

assert.match(
  around("if (action.folder !== undefined)", 500),
  /if \(action\.pattern !== undefined\) \{ send\.pattern = String\(action\.pattern\); \}/,
  'a Revoke forwards the pattern the host matches against its store',
);
