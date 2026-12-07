/**
 * The page script must parse (2026-12-07).
 *
 * The chat page is one template literal whose contents are a plain script. A
 * single-escaped newline inside a page string arrives as a real newline and
 * the whole script stops parsing — the panel is blank in every host, while
 * tsc, the unit tests and a screenshot of a stale build all stay green. This
 * extracts the script from chatHtml() exactly as the host serves it and asks
 * Node's parser, the same idea as `node --check`.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const open = html.indexOf('<script');
assert.ok(open >= 0, 'the page has a script');
const bodyAt = html.indexOf('>', open) + 1;
const close = html.indexOf('</script>', bodyAt);
assert.ok(close > bodyAt, 'the script is closed');
const script = html.slice(bodyAt, close);
assert.ok(script.length > 10_000, 'the script is the whole page, not a fragment');

let error = null;
try {
  // Parsing only: the script is not executed, so DOM globals are irrelevant.
  new Script(script, { filename: 'plato-webview.js' });
} catch (e) {
  error = e;
}
assert.equal(
  error,
  null,
  'the page script must parse — a SyntaxError here is a blank panel in every host: ' +
    String(error && error.message),
);

console.log('page script parses');
