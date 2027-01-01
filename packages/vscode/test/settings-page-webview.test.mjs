/**
 * The Settings page over an empty chat (2026-12-10).
 *
 * The founder added a provider from Settings while the chat held no messages.
 * With a provider connected the chat draws its welcome block, and the Settings
 * page never hid it: the two pages painted over each other ("the UI goes
 * tangled, the welcome message overlapped"). The no-provider state was already
 * hidden by the page switch; the welcome was not.
 *
 * The same run also showed a failed key fetch in the neutral note style — grey
 * on grey — so a refused key read like a saved setting. A failure now carries
 * the error tone, named by the host, not guessed by the page from the words.
 *
 * Pixels are proved by the installed-build run; this proves the page source.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));

/* --------------------------------------------------- the page switch */

for (const page of ['show-settings', 'show-history']) {
  const rule = html.slice(html.indexOf(`body.${page} header:not(.shead)`));
  const declarations = rule.slice(0, rule.indexOf('{'));
  assert.ok(
    declarations.includes('#welcome'),
    `${page} must hide #welcome — it painted over the page (2026-12-10)`,
  );
  assert.ok(
    declarations.includes('#emptyState'),
    `${page} must still hide the no-provider state`,
  );
}

/* ------------------------------------------------------- the error tone */

const flash = script.slice(script.indexOf('if (d.flash) {'));
const flashBlock = flash.slice(0, flash.indexOf('flashBox.appendChild(f)'));
assert.match(
  flashBlock,
  /d\.flashError === true[\s\S]{0,160}'note flash-err' : 'note'/,
  'the host names the tone; the page never reads the message words',
);
assert.match(
  flashBlock,
  /flash-err[\s\S]*errorBorder[\s\S]*errorForeground/,
  'an error flash carries the host error border and text colour',
);
// 2026-12-18: the flash sits in its own bar above #sbody, so it stays visible
// without the re-render resetting the settings scroll position.
assert.match(
  html,
  /<div id="settingsFlash" hidden><\/div>\s*<div id="sbody">/,
  'the flash has its own non-scrolling bar between the header and #sbody',
);

/* ------------------------------------------------ the host names failures */

const EXT = join(HERE, '..', 'out', 'extension.js');
const ext = readFileSync(EXT, 'utf8');
assert.match(
  ext,
  /async sendSettings\(flash\??, open = false, error = false\)/,
  'sendSettings takes the error flag',
);
assert.match(
  ext,
  /flashError: true/,
  'and stamps it on the payload',
);
const add = ext.slice(ext.indexOf("m.type === 'settings-add'"));
assert.match(
  add.slice(0, 2_600),
  /'Add failed \\u2014 '[\s\S]{0,160}false,\s*true/,
  'a failed add is an error flash',
);
const fetchFn = ext.slice(ext.indexOf('async fetchAndStoreModels'));
// 2026-12-11: the Copilot guard sits at the top of this function, so the
// failure flash it proves now starts a little further down. The assertion is
// unchanged.
assert.match(
  fetchFn.slice(0, 3_200),
  /'Fetch failed \\u2014 '[\s\S]{0,200}false,\s*true/,
  'a failed model fetch is an error flash',
);

console.log('settings page: 9 checks passed');

/* --------------------------------- project files: the plain copy (2026-12-11) */

// D49kr: the heading is "Project rules", the "?" carries plain words, and the
// default state reads "Default rules — no PLATO.md in this project yet.".
assert.match(
  script,
  /'Project rules'/,
  'the block heading is Project rules',
);
assert.equal(
  script.includes('Plato — project files'),
  false,
  'the old Plato — project files heading is gone',
);
assert.match(
  script,
  /'Rules for Plato in this project\. PLATO\.md is yours to edit; '\s*\+\s*'AGENTS\.md and CLAUDE\.md are read too when present\.'/,
  'the tooltip is the short plain sentence',
);
const tipAt = script.indexOf('Rules for Plato in this project.');
const tip = script.slice(tipAt, tipAt + 200);
for (const jargon of [
  'built-in',
  'bundled',
  'still join',
]) {
  assert.equal(
    tip.includes(jargon),
    false,
    `the tooltip no longer says "${jargon}"`,
  );
}
assert.match(
  script,
  /'Default rules — no PLATO\.md in this project yet\.'/,
  'the PLATO.md state names the default rules and its cause',
);
assert.equal(
  script.includes('Using the bundled default — no PLATO.md in this project.'),
  false,
  'the old bundled-default state line is gone',
);
assert.match(
  html,
  /\.workers-head \{[^}]*display:flex;[^}]*gap:6px;/,
  'the heading lays out its help icon with a small gap',
);
assert.match(
  script,
  /'Create custom PLATO\.md'/,
  'the Settings row button says what it creates',
);
assert.match(
  html,
  /Create custom PLATO\.md<\/button>/,
  'the empty-state button uses the same words',
);
assert.match(
  script,
  /'No AGENTS\.md in this project yet\. Plato reads it when one exists\.'/,
  'the AGENTS.md state is a sentence, not a fragment',
);
assert.equal(
  script.includes("'Using the bundled default'"),
  false,
  'the old bare bundled-default line is gone',
);
assert.equal(
  script.includes('Not present — Plato reads it when it exists.'),
  false,
  'the old AGENTS.md line is gone',
);
assert.equal(
  script.includes('>Create PLATO.md</button>'),
  false,
  'the old button label is gone',
);
assert.match(
  html,
  /\.workers \.pline \{[^}]*padding:8px 0;/,
  'project-file rows carry the same 8px rhythm',
);
assert.match(
  html,
  /\.workers \.pline \+ \.pline \{ margin-top:10px; \}/,
  'and 10px between them',
);

console.log('settings page: project files copy ok');

/* ---------------- D49kw: the Academy, never "council"; Academy just works */

// No user-visible string literal in the page script says "council".
const councilLiterals = script.match(/['"`][^'"`\n]*council[^'"`\n]*['"`]/gi) || [];
assert.deepEqual(councilLiterals, [], 'no page string literal says council');
assert.equal(script.includes('Create and switch'), false, 'the Academy confirm button is gone');
assert.equal(script.includes('Academy needs a council file'), false, 'the Academy confirm question is gone');
assert.equal(html.includes('.acconfirm'), false, 'the confirm CSS is gone');
assert.match(script, /'Plato \+ several philosophers steering the run\.'/,
  'the Academy card describes several philosophers');
assert.match(script, /'Academy name'/, 'the name field is labelled Academy name');
assert.match(
  script,
  /'Default Academy: Plato with Aristotle \+ Pythagoras\. '\s*\+\s*'Switching to Academy, opening ACADEMY\.yaml, or any change here '\s*\+\s*'saves it to ~\/\.plato\/ACADEMY\.yaml\.'/,
  'the default Academy box copy',
);
assert.match(script, /'Remove this philosopher from the Academy\.'/, 'the remove tooltip names the Academy');
assert.match(script, /'Academy keeps at least two philosophers\.'/, 'the floor tooltip names the Academy');
assert.match(
  script,
  /'Plato is the doer; each philosopher needs its own model\. Academy '\s*\+\s*'keeps 2 to 5 philosophers, and every philosopher can always speak\.'/,
  'the footer note names the Academy',
);
assert.match(
  script,
  /'No ~\/\.plato\/ACADEMY\.yaml yet — switching to Academy, '\s*\+\s*'opening ACADEMY\.yaml, or any change here saves the default '\s*\+\s*'Academy to it\.'/,
  'the missing-file help names the default Academy',
);
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
const orchDesc = pkg.contributes.configuration.properties['plato.orchestration'].description;
assert.equal(/\bcouncil\b/i.test(orchDesc), false,
  'the orchestration setting description never says council');
const extSrc = readFileSync(join(HERE, '..', 'src', 'extension.ts'), 'utf8');
assert.equal(extSrc.includes('Academy mode needs a council file'), false,
  'the run-time refusal is gone');
assert.equal(extSrc.includes('Academy council created'), false,
  'the created-council flash is gone');

console.log('settings page: Academy nomenclature ok');

/* ------------- D49kz: doer help icon, Compact word, fast settings open */

// Item 2: "Plato's model" is label + "?" help + model name; the inline words
// are gone in Duo and Academy (both draw the shared doerRow).
assert.equal(
  script.includes("'changed in the chat window'"),
  false,
  'the inline hint fragment is gone from the page',
);
assert.equal(html.includes('doer-hint'), false, 'the hint CSS rule is gone');
assert.match(
  script,
  /el\('span', 'doer-label', "Plato\u2019s model"\)[\s\S]{0,220}iHelp\('Plato\u2019s model can be changed in the chat window\.'\)/,
  'the doer label carries the "?" icon with the plain sentence',
);
assert.equal(
  (script.match(/doerRow = \(\) =>/g) || []).length,
  1,
  'Duo and Academy share the one doer row',
);

// Item 3: the Compact button carries the visible word and the native title;
// the custom bubble and its wiring are gone.
assert.match(
  html,
  /<button type="button" id="ctxb-cnow"[\s\S]{0,900}<span>Compact<\/span>\s*<\/button>/,
  'the Compact button shows the word beside the icon',
);
assert.match(html, /id="ctxb-cnow"[^>]*title="Compact now"/, 'the native title is kept');
assert.match(html, /id="ctxb-cnow"[^>]*aria-label="Compact now"/, 'the aria-label is kept');
assert.equal(html.includes('ctxb-tt'), false, 'the custom tooltip element and CSS are gone');
assert.equal(script.includes('ctxbTT'), false, 'the custom tooltip wiring is gone');
assert.match(script, /ctxCnow\.addEventListener\('click', \(\) => requestCompact\(\)\);/,
  'the click still asks the host to compact');

// Item 1: openSettings posts the payload before the Copilot validation.
const openAt = extSrc.indexOf("m.type === 'openSettings'");
const openBlock = extSrc.slice(openAt, openAt + 1400);
const postFast = openBlock.indexOf('settingsPayload(');
const validateAt = openBlock.indexOf('validateCopilotModels(');
assert.ok(openAt >= 0 && postFast >= 0 && validateAt > postFast,
  'the open handler posts from cached state before awaiting Copilot validation');
assert.match(openBlock.slice(0, validateAt), /open: true/, 'the immediate payload opens the pane');
assert.match(openBlock.slice(validateAt), /this\.sendSettings\(\)/,
  'a background refresh follows the validation');

console.log('settings page: D49kz copy and fast-open pins ok');

/* ------------- D49lc: the default Academy is Lyceum; one word, "Team" */

assert.equal(script.includes("'unnamed'"), false, 'the page script never says unnamed');
assert.match(
  script,
  /h\.textContent = 'Team';/,
  'the team card heading is simply Team — no name appended',
);
assert.equal(script.includes("'Team ' +"), false, 'the page never appends a name to Team');
assert.match(
  script,
  /let cname = String\(st\.name \|\| ''\) \|\| 'Lyceum';/,
  'the Academy name field falls back to Lyceum as its value',
);
assert.equal(
  extSrc.includes("|| 'unnamed'"),
  false,
  'the host never falls back to the word unnamed',
);
assert.match(
  extSrc,
  /private starterAcademyBody\(\): string \{\s*const body = emitTeamConfig\(\{\s*\/\/[^\n]*\n\s*name: 'Lyceum',/,
  'the default Academy file is written with the name Lyceum',
);
assert.match(
  extSrc,
  /this\.send\('notice', `Academy "\$\{teamName\}" active`\);/,
  'the run-start notice stays, named from teamName',
);
assert.match(
  extSrc,
  /const teamName = team\.name\.trim\(\) \|\| 'Lyceum';/,
  'an unnamed file is shown as Lyceum in the notice and team payload',
);
assert.ok(
  (extSrc.match(/team\.name\.trim\(\) \|\| 'Lyceum'/g) || []).length >= 2,
  'the team payload and the Settings payload both show Lyceum for an unnamed file',
);

console.log('settings page: D49lc default Academy name and Team word ok');
