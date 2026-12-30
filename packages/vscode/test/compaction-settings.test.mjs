/**
 * D49it: the Context (compaction) section of Settings.
 *
 * The founder found the compaction text cryptic and the two checkboxes wrong.
 * The section now uses Plato's own switch (beh(), the same control as the
 * Others switch) inside a .duo box, with plain copy and the explanation behind
 * the '?' button. The page assertions read the page both hosts render
 * (`chatHtml()`); the rendered-DOM checks are in scripts/render/compaction.mjs.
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
let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const has = (text, why) => ok(script.includes(text), why);
const gone = (text, why) => ok(!script.includes(text), why);

has(
  "Plato summarises older messages automatically when the conversation reaches this share of the model's context window. You can also summarise at any time with /compact.",
  'the Context intro explains automatic summarising and /compact in plain words',
);
gone(
  'Plato compacts automatically once the conversation outgrows the threshold.',
  'the old Context intro is gone',
);
has("thrRow.appendChild(el('label', null, 'Summarise at'));", 'the slider label is plain');
gone("'Auto threshold'", 'the old slider label is gone');
has(
  "const ctxBlock = el('div', 'duo');",
  'the Context controls sit in a .duo box so the switches take Plato styling',
);
ok(
  (script.match(/ctxSw\.appendChild\(beh\(/g) || []).length === 2,
  'both compaction preferences use the beh() toggle switch',
);
has(
  "'After an hour with no activity, once the chat holds at least 200,000 tokens, Plato summarises the earlier messages. Off by default.'",
  'the idle help says default off in plain words',
);
gone('Off unless you choose it.', 'the old idle wording is gone');
has("'Hide earlier messages'", 'the hide label is short');
gone("'Hide messages above the latest summary'", 'the wrapping label is gone');
has(
  "'Once Plato has summarised a chat, the messages before the summary are hidden and the summary line stays in their place. Nothing is deleted. Click Show earlier messages on that line to read them in this chat; after a reload they are hidden again.'",
  'the hide help says what the user sees, that nothing is deleted, and the reload behaviour',
);
gone('The transcript keeps every message.', 'the vague old hide help is gone');
has(
  "ctxSw.appendChild(beh(\n      ctxInfo.idle === true,\n      'Compact while idle',",
  'the idle switch is checked from the stored value',
);
has(
  "ctxSw.appendChild(beh(\n      ctxInfo.hideBeforeSummary !== false,\n      'Hide earlier messages',",
  'the hide switch is checked from the stored value',
);
has(
  "(v) => vsapi.postMessage({ type: 'set-compaction-idle', value: v }),",
  'the idle switch posts set-compaction-idle',
);
has(
  "(v) => vsapi.postMessage({ type: 'set-hide-before-summary', value: v }),",
  'the hide switch posts set-hide-before-summary',
);
ok(
  html.includes('.duo .behs { display:flex; flex-direction:column; gap:10px; margin-top:12px; }'),
  'the switch column has its own rule',
);

console.log(`compaction settings: ${checks} checks passed`);
