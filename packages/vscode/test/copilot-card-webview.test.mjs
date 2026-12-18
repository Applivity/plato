/**
 * The GitHub Copilot block in Settings (2026-12-11, D49gy).
 *
 * Founder feedback after using it signed out: it said "signed out" with no way
 * forward. The block now stands apart from the keyed providers under an OR
 * divider, states the signed-out condition plainly, and gives every state one
 * real primary action. No key field and no price, ever.
 *
 * The page source is what this test can prove here; the installed window proves
 * the pixels and the sign-in click.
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

/* ------------------------------------------ the OR divider and its sentence */

const cssAt = html.indexOf('.or-divider');
assert.ok(cssAt >= 0, 'the OR divider has a rule');
assert.match(
  script,
  /orDivider\.appendChild\(el\('span', null, 'OR'\)\)/,
  'the divider reads OR',
);
assert.match(
  script,
  /Or use your existing GitHub Copilot subscription\./,
  'one sentence says what the Copilot block is for',
);
const divAt = script.indexOf("orDivider.appendChild(el('span', null, 'OR'))");
const cardAt = script.indexOf('const cop = d.copilot;');
const listAt = script.indexOf("const list = el('div', 'conn-list');");
assert.ok(
  listAt >= 0 && listAt < cardAt && cardAt < divAt,
  'the Copilot block, and its OR divider, sit after the keyed provider list',
);

/* --------------------------------------------------------------- the states */

const card = script.slice(cardAt, script.indexOf('sec1Body.appendChild(card);', cardAt) + 40);
assert.match(card, /cop\.hostAvailable/, 'the block appears only where the host has vscode.lm');
// 2026-12-11 (second round): the host derives ONE status and the page renders
// only that. The page must never combine the session boolean with the model
// booleans itself — that combination drew a Connected chip over a "not signed
// in" sentence.
assert.match(card, /const status = cop\.status;/, 'the card renders the host-derived status');
assert.equal(
  /cop\.githubSignedIn|\bcop\.signedIn\b/.test(card),
  false,
  'no boolean re-derivation in the page: one status, one truth',
);

// SIGNING IN (2026-12-11, founder): the browser is open. This state must not
// be Signed out, and it has no buttons — the attempt is the whole message.
const signingInAt = card.indexOf("if (status === 'signing-in') {");
const signingIn = card.slice(signingInAt, card.indexOf('} else if', signingInAt));
assert.ok(signingInAt > 0, 'the card has an explicit signing-in state');
assert.match(
  signingIn,
  /Signing in with GitHub…/,
  'the attempt is named, not the state before it',
);
assert.match(signingIn, /el\('span', 'spin'\)/, 'it carries the spinner');
assert.match(
  signingIn,
  /setAttribute\('role', 'status'\)[\s\S]*setAttribute\('aria-live', 'polite'\)/,
  'and the activity is announced, not only animated',
);
assert.equal(
  /sbtn\(|settings-copilot-/.test(signingIn),
  false,
  'the signing-in state offers no buttons',
);
assert.match(
  card,
  /status === 'signing-in' \? 'Signing in' : 'Signed out'/,
  'the chip says Signing in (amber), never Signed out',
);

// NOT-OFFERED MODELS (2026-12-11, Option A): one collapsed line with a count,
// and a disclosure whose rows show the short reason above the platform's own
// sentence. Collapsed by default; a native button carries aria-expanded.
assert.match(
  card,
  /const toggle = el\('button', 'excluded-toggle'\)/,
  'the disclosure is a real button',
);
assert.match(
  card,
  /toggle\.setAttribute\('aria-expanded', 'false'\)/,
  'collapsed by default, and the state is exposed',
);
assert.match(
  card,
  /'1 model is not available for agent runs'/,
  'the singular label names one model',
);
assert.match(
  card,
  /excluded\.length \+ ' models are not available for agent runs'/,
  'the plural label carries the count',
);
assert.match(card, /listEl\.hidden = true/, 'the list starts hidden');
assert.match(
  card,
  /setAttribute\('aria-expanded', open \? 'false' : 'true'\)/,
  'the toggle flips aria-expanded',
);
assert.match(card, /listEl\.hidden = open/, 'and shows or hides the list');
assert.match(
  card,
  /row\.appendChild\(el\('div', 'excluded-reason'/,
  'each row shows the short reason',
);
assert.match(
  card,
  /row\.appendChild\(el\('div', 'excluded-detail'/,
  'and the platform sentence beneath it',
);
assert.match(
  html,
  /\.conn \.excluded-list \{ max-height:240px; overflow-y:auto;/,
  'the expanded list caps at 240 px and scrolls',
);
assert.match(
  html,
  /\.conn \.excluded-toggle \{/,
  'the header is its own element, outside the scroller',
);
// 2026-12-11 (founder, screenshots): the rows read cramped; whitespace now
// carries the rhythm, and a mapped refusal draws no repeated detail line.
assert.match(
  html,
  /\.conn \.excluded-row \{ padding:8px 0; \}/,
  'each row carries 8px',
);
assert.match(
  html,
  /\.conn \.excluded-row \+ \.excluded-row \{ margin-top:10px; \}/,
  'and rows sit 10px apart',
);
assert.match(
  html,
  /\.conn \.excluded-id \{[^}]*margin-bottom:2px;/,
  '2px under the id',
);
assert.match(
  html,
  /\.conn \.excluded-reason \{[^}]*margin-top:4px;/,
  '4px above the reason',
);
assert.match(
  card,
  /if \(x\.detail && x\.detail !== x\.reason\) \{/,
  'a row with no NEW text draws no detail line',
);

// Signed out on GitHub: the state, plainly, and one real action.
const signedOutAt = card.indexOf("if (status === 'signed-out') {");
const signedOut = card.slice(signedOutAt, card.indexOf('} else if', signedOutAt));
assert.match(
  signedOut,
  /You are not signed in to GitHub Copilot in this window\./,
  'the signed-out sentence names the state and sends nobody elsewhere',
);
assert.match(
  signedOut,
  /type: 'settings-copilot-signin'/,
  'the button starts the sign-in flow itself',
);
assert.match(signedOut, /sbtn\('Sign in with GitHub'/, 'and says what it does');
assert.equal(
  (signedOut.match(/, 'primary'\)/g) || []).length,
  1,
  'the signed-out state has exactly one primary action',
);

// Signed in to GitHub, no Copilot models YET (2026-12-11): not "signed out".
const noModelsAt = card.indexOf("} else if (status === 'not-started') {");
// The branch contains its own if/else, so the next "} else {" belongs to the
// inner wait; the ready sentence is the reliable end of the timed-out branch.
const noModels = card.slice(noModelsAt, card.indexOf("'Ready — using", noModelsAt));
assert.match(
  noModels,
  /You are signed in to GitHub, but GitHub Copilot has not provided its models/,
  'a session without models is named for what it is',
);
assert.match(noModels, /settings-copilot-recheck/, 'Check again re-lists the models');
assert.match(noModels, /settings-copilot-reload/, 'and Reload is offered beside it');
assert.match(
  noModels,
  /the browser opened a different VS Code window, sign in there with the Accounts icon/,
  'the dead end names the realistic cause',
);
// Each sub-state has one primary; the timeout branch starts at its sentence.
const timedOut = noModels.slice(
  noModels.indexOf('You are signed in to GitHub, but GitHub Copilot has not provided'),
);
assert.equal(
  (timedOut.match(/, 'primary'\)/g) || []).length,
  1,
  'the timed-out state has exactly one primary action',
);
assert.match(timedOut, /settings-copilot-recheck/, 'Check again is offered on timeout');
assert.match(timedOut, /settings-copilot-reload/, 'with Reload as the escape');

// While the host is polling, it is a normal wait: one sentence, no buttons.
const waitingAt = noModels.indexOf('if (cop.waiting) {');
const waiting = noModels.slice(waitingAt, noModels.indexOf('} else if (', waitingAt));
assert.match(
  waiting,
  /Signed in\. Waiting for GitHub Copilot to start\u2026/,
  'the waiting sentence says what is happening',
);
assert.equal(
  /sbtn\(|settings-copilot-/.test(waiting),
  false,
  'and offers no dead-end buttons while the poll runs',
);

// Copilot installed but not started (Windows, 2026-12-11): the step is named.
const inactiveAt = noModels.indexOf('cop.extension && cop.extension.present && !cop.extension.active');
const inactive = noModels.slice(inactiveAt, noModels.indexOf('} else {', inactiveAt));
assert.match(
  inactive,
  /GitHub Copilot is installed but has not started in this window\./,
  'the state names Copilot Chat as the missing step',
);
assert.match(
  inactive,
  /type: 'settings-copilot-openchat'/,
  'and offers the action that starts it',
);
assert.match(inactive, /sbtn\('Open Copilot Chat'/, 'named for what it does');
assert.match(
  inactive,
  /type: 'settings-copilot-recheck'/,
  'with Check again as the secondary way',
);
assert.equal(
  (inactive.match(/, 'primary'\)/g) || []).length,
  1,
  'one primary action in the not-started state',
);
assert.equal(
  /Sign in with GitHub/.test(inactive),
  false,
  'a session that exists never also shows the Sign in button (one truth)',
);

// The waiting state shows activity, and motion is optional.
assert.match(waiting, /el\('span', 'spin'\)/, 'the wait carries a spinner');
assert.match(
  waiting,
  /setAttribute\('aria-live', 'polite'\)/,
  'and the wait is announced to a screen reader',
);
assert.match(
  html,
  /@media \(prefers-reduced-motion: reduce\) \{ \.conn \.spin \{ animation: none; \} \}/,
  'the spinner respects reduced motion',
);

// Tones: Signed in is amber (warn); only Signed out is the miss tone.
assert.match(
  html.slice(html.indexOf('.conn .cstat.warn')),
  /cstat\.warn \{ color:var\(--vscode-editorWarning-foreground/,
  'a warn tone exists for the transitional state',
);
assert.match(
  card,
  /chipState === 'Signed in' \|\| chipState === 'Signing in'\s*\?\s*'cstat warn' : 'cstat miss'/,
  'Signed in and Signing in use warn; Signed out keeps miss',
);

// Signed in with models: ready, with no action at all (founder feedback).
const readyAt = card.indexOf("'Ready — using");
const signedIn = card.slice(card.lastIndexOf('} else {', readyAt));
assert.equal(
  /sbtn\(|settings-copilot-(connect|disconnect)/.test(signedIn),
  false,
  'the ready state has no Connect, no Stop control and no other button',
);
assert.match(
  signedIn,
  /Ready \u2014 using the GitHub Copilot plan signed in to this window\./,
  'it says plainly that the signed-in plan is in use',
);
assert.match(
  signedIn,
  /VS Code asks once for permission to use Copilot — when Plato checks the models, or on your first message\./,
  'and it says the one-time consent dialog is coming, so it is not a surprise',
);

// Visual Studio (2026-12-14): the host sends cop.host === 'vs'. The probe
// showed no consent dialog and VS has no known sign-in route, window reload,
// browser-window flow or Copilot Chat extension state; the page omits them.
assert.match(
  card,
  /const vs = cop\.host === 'vs';/,
  'the card reads the host flag from the payload',
);
assert.match(
  card,
  /if \(!vs\) \{\s*const crow = el\('div', 'crow'\);\s*crow\.appendChild\(sbtn\('Sign in with GitHub'/,
  'VS omits the Sign in button that has no known route',
);
assert.match(
  card,
  /!vs && cop\.extension && cop\.extension\.present && !cop\.extension\.active/,
  'VS omits the installed-but-not-started state',
);
assert.match(
  card,
  /if \(!vs\) \{\s*card\.appendChild\(el\('div', 'note',\s*'If the browser opened a different VS Code window/,
  'VS omits the browser-window sentence',
);
assert.match(
  card,
  /if \(!vs\) \{\s*crow\.appendChild\(sbtn\('Reload window'/,
  'VS omits Reload window',
);
assert.match(
  card,
  /if \(!vs\) \{\s*card\.appendChild\(el\('div', 'note',\s*'VS Code asks once for permission/,
  'VS omits the consent sentence',
);

// The chip follows the derived status; Connected needs a stored connection.
assert.match(
  card,
  /status === 'ready'\s*\?\s*\(cop\.connected \? 'Connected' : 'Ready'\)/,
  'Connected is claimed only in the ready state, and only with a connection',
);
assert.match(card, /'Signed out';/, 'and the last word is the truth about the sign-in');
assert.equal(
  /settings-set-key|keyinput|settings-fetch/.test(card),
  false,
  'the Copilot block has no key field and no HTTP refresh',
);

/* ------------------------------------- one card for one Copilot connection */

assert.match(
  script,
  /if \(c\.kind === 'copilot'\) \{ continue; \}/,
  'the generic connection card is skipped for Copilot, so it is drawn once',
);

/* ------------------------------- the flash is seen; the empty state names it */

assert.match(
  script,
  /sb\.scrollTop = settingsScroll !== null \? settingsScroll : sb\.scrollTop/,
  'a settings re-render always restores the reader\'s scroll position',
);
assert.equal(
  /sb\.scrollTop = d\.flash \? 0/.test(script),
  false,
  'a flash no longer scrolls the settings body to the top',
);
assert.match(
  html,
  /<div id="settingsFlash" hidden><\/div>\s*<div id="sbody">/,
  'the flash has its own non-scrolling bar above the settings body',
);
assert.match(
  html,
  /Already signed in to GitHub Copilot\? Open\s+Settings/,
  'the empty state names the Copilot route',
);
assert.match(
  html,
  /body\.copilot-available \.empty-card \.empty-copilot/,
  'and only in a host that has it',
);
assert.match(
  script,
  /copilotAvailable === true/,
  'the page reads the host capability from the restore payload',
);

console.log('copilot card: 26 checks passed');
