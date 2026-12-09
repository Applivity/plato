/**
 * The Quote affordance's words (2026-12-09).
 *
 * A floating button is discovered by hovering, and the founder found it had
 * only an aria-label. The hover line has to say what clicking does; the
 * sentence is the one the screen reader already gets, so sighted and
 * non-sighted users are told the same thing. A native tooltip cannot be
 * captured reliably in a screenshot, so this test pins the attributes.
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

const at = script.indexOf('function ensureQuoteButton');
assert.ok(at >= 0, 'the Quote affordance is built in its own function');
const button = script.slice(at, at + 700);

const SENTENCE = 'Quote this text in the next message';
assert.match(
  button,
  new RegExp("quoteBtn\\.title = '" + SENTENCE + "';"),
  'the button carries a hover line',
);
assert.match(
  button,
  new RegExp("quoteBtn\\.setAttribute\\('aria-label', '" + SENTENCE + "'\\);"),
  'and the aria-label is unchanged',
);
assert.equal(
  /quoteBtn\.textContent = 'Quote';/.test(button),
  true,
  'the visible label is still the one word',
);

console.log('quote affordance words: 4 checks passed');
