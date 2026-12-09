/**
 * The page's half of the no-provider staging (2026-12-09).
 *
 * A quote is staged in the page, and with no provider the composer is hidden,
 * so the page cannot show the line itself. It posts one message and the host
 * answers on its own channel: a toast in VS Code, a line on the connect card in
 * Visual Studio (whose information message is modal). This pins the page's
 * quote report, the card-line renderer, and the clear when a provider arrives.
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

const at = script.indexOf("vsapi.postMessage({ type: 'no-provider-quote' });");
assert.ok(at >= 0, 'the quote path reports the staging');

const around = script.slice(at - 400, at + 80);
assert.match(
  around,
  /if \(!hasConnections\) \{/,
  'only when no provider is configured',
);
assert.match(
  script.slice(at - 900, at),
  /addQuoteChip\(/,
  'and it fires when the quote chip is added',
);

/* ------------------------------ the Visual Studio card line */

assert.match(
  script,
  /case 'staged-waiting': stagedNoteWanted = true; showStagedNote\(\); break;/,
  'the page handles the host’s staged-waiting message and keeps the line wanted',
);
const noteAt = script.indexOf('function showStagedNote');
assert.ok(noteAt >= 0, 'the card-line renderer exists');
const note = script.slice(noteAt, noteAt + 1_400);
assert.match(note, /querySelector\('#emptyState \.empty-card'\)/, 'it draws on the connect card');
assert.match(note, /' selection' : ' selections'/, 'it counts selections from the chips');
assert.match(note, /' quote' : ' quotes'/, 'and quotes');
assert.match(note, /waiting to be sent\./, 'in the words the request named');
assert.match(
  note,
  /if \(parts\.length === 0\) \{\s*if \(note\) \{ note\.remove\(\); \}\s*return;/,
  'and disappears when no chip is left',
);
assert.match(
  html,
  /\.empty-card \.staged-note \{[^}]*color:var\(--pl-muted\)/,
  'the line is quiet, not a second headline',
);
assert.match(
  script,
  /if \(has\) \{\s*const note = document\.getElementById\('stagedNote'\);\s*if \(note\) \{ note\.remove\(\); \}\s*\} else if \(stagedNoteWanted\) \{/,
  'and it is cleared when a provider is connected',
);

// The line follows the chips: a chip held while the page loaded is flushed
// after the host's first request, so the note is recomputed on every add and
// remove as well as when the empty card is shown.
const recomputes = script.match(
  /if \(!hasConnections && stagedNoteWanted\) \{ showStagedNote\(\); \}/g,
) ?? [];
assert.equal(
  recomputes.length,
  4,
  'both chip adders and both removers recompute the line',
);

console.log('no-provider quote report and card line: 12 checks passed');
