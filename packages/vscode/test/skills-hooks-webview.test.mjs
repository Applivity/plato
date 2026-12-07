/**
 * The hook consent card and the plan -> edit foot, as the page actually ships
 * (Box 3, 2026-12-04).
 *
 * The host tests prove the wiring end to end; this one proves the page half:
 * the card draws core's title, body, hook lines, caution, foot and options —
 * never words of its own — and its three answers post the exact `value` the
 * host maps to consent, session consent or refusal. It also pins the two
 * details the copy block names: the red stripe and icon belong to THIS card
 * alone, and only the hook list scrolls. The plan foot is pinned to the
 * plan -> edit card and no other.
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
  /case 'skills-hooks':\s*showSkillsHooks\(m\);/,
  'the host posts a skills-hooks, and the page knows the kind',
);
assert.match(
  script,
  /case 'skills-hooks-done':\s*dismissSkillsHooks\(\);/,
  'and the host can close it',
);

const card = around('function showSkillsHooks', 6_000);
assert.match(
  card,
  /card\.className = 'card skills-hooks'/,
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
  /const lines = Array\.isArray\(m\.lines\) \? m\.lines : \[\]/,
  'one line comes from the host for each hook',
);
assert.match(card, /row\.className = 'sh-line'/, 'and each is drawn as its own line');
assert.match(
  card,
  /row\.textContent = String\(line\)/,
  'with core’s words, never rewritten',
);
assert.match(
  card,
  /lead\.textContent = String\(m\.cautionLead \|\| ''\)/,
  'the caution lead is core’s',
);
assert.match(
  card,
  /' ' \+ String\(m\.cautionBody \|\| ''\)/,
  'and so is the caution sentence after it',
);
assert.match(card, /foot\.textContent = String\(m\.foot \|\| ''\)/, 'the foot is core’s');
assert.match(
  card,
  /const values = \['run', 'session', 'decline'\]/,
  'the three answers are the host’s three meanings, in core’s order',
);
assert.match(card, /b\.dataset\.value = values\[i\]/, 'each button names its answer');
assert.match(
  card,
  /b\.textContent = String\(options\[i\]\)/,
  'and the label is the option core sent, not a page constant',
);
assert.match(
  card,
  /b\.addEventListener\('click', \(\) => answerSkillsHooks\(values\[i\]\)\)/,
  'a click posts that answer',
);
assert.match(
  around('function answerSkillsHooks', 700),
  /vsapi\.postMessage\(\{ type: 'skills-hooks-answer', value \}\)/,
  'with the exact value the host maps to consent, session consent or refusal',
);
assert.match(card, /answerSkillsHooks\('dismiss'\)/, 'the close button dismisses');

/* ------------------------------------------------------ the red card */

assert.match(
  html,
  /\.card\.skills-hooks \{ border-left:3px solid var\(--vscode-errorForeground,#e5534b\)/,
  'the 3px red stripe belongs to this card',
);
assert.match(
  html,
  /\.card\.skills-hooks \.sh-caution \{ display:flex; align-items:baseline;/,
  'the 14px icon sits on the sentence’s baseline',
);
assert.match(
  html,
  /\.card\.skills-hooks \.sh-list \{ margin:6px 10px 0; padding:6px 8px;\s*max-height:30vh; overflow-y:auto;/,
  'only the hook list scrolls, so the caution and the answers stay visible',
);
assert.match(
  card,
  /icon\.setAttribute\('width', '14'\)/,
  'the caution icon is 14 wide',
);
assert.match(card, /icon\.setAttribute\('height', '14'\)/, 'and 14 tall');
assert.match(card, /stroke', 'currentColor'/, 'it takes the row’s error colour');
assert.match(
  card,
  /icon\.setAttribute\('role', 'img'\)/,
  'the icon is an image to a screen reader',
);
assert.match(
  card,
  /icon\.setAttribute\('aria-label', String\(m\.cautionLead \|\| ''\)\)/,
  'named by core’s caution lead',
);

/* ---------------------------------------------------------------- Esc */

assert.match(
  around("if (e.key === 'Escape')", 1_200),
  /if \(openSkillsHooksCard\) \{ answerSkillsHooks\('dismiss'\); \}/,
  'Esc dismisses the card and stores nothing',
);

/* ---------------------------------------------------------- the reload */

assert.match(
  around("case 'restore':", 1_500),
  /openSkillsHooksCard = null;/,
  'a restore detaches the old node, so the re-post draws a fresh card',
);

/* ------------------------------------------------------- the plan foot */

const modeCard = around('function showModeRequest', 1_900);
assert.match(
  modeCard,
  /if \(current === 'plan' && target === 'edit'\) \{/,
  'the foot is drawn only on the plan -> edit card',
);
assert.match(
  modeCard,
  /foot\.className = 'mode-foot'/,
  'and it is its own muted line',
);
assert.match(
  modeCard,
  /Edit stays on for this chat until you change it back with the mode button\./,
  'with the founder’s sentence exactly',
);
assert.match(
  html,
  /\.card \.mode-foot \{ padding:4px 10px 0; font-size:11px; line-height:1\.45;\s*color:var\(--pl-muted\); \}/,
  'muted grey, not the warning or error colour',
);
