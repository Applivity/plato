/**
 * A message that carried attachments says so — and can be previewed.
 *
 * The founder's defect: after a reload, a conversation that had an image and a
 * text file in it looked like a conversation of typed words only ("user
 * amnesia"). The rule now is one quiet marker under the message, live and
 * restored, and a hover preview the host fills.
 *
 * The field harness drives this DOM and needs the names to be stable, so the
 * assertions below pin exactly what it reads: `.msg.has-attach`, a child
 * `.msg-attach` with `data-count`, and an `.attach-preview` of `.ap-item`s
 * carrying `.ap-name`, `.ap-size`, `img.ap-img`, `.ap-text` and `.ap-missing`.
 * The CSP rule is pinned too: the served source plus `data:`, and no `file:`.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// The same override park-hint uses, so these assertions can be pointed at an
// older build and shown failing there.
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml({ tabs: true, relay: true, noun: 'tab' }, {
  imgSrc: 'vscode-webview-resource:',
});
const script = html.slice(html.indexOf('<script'));

/** The source of the nearest section after `needle`. */
function around(needle, chars) {
  const at = script.indexOf(needle);
  assert.ok(at >= 0, `the page no longer carries "${needle}"`);
  return script.slice(at, at + chars);
}

/* --------------------------------------------------------------- the CSP */

assert.match(
  html,
  /img-src vscode-webview-resource: data:;/,
  'the page allows the host’s served source and inlined data URIs',
);
assert.equal(
  /img-src[^;]*file:/.test(html),
  false,
  'and does not open the filesystem with a blanket file: rule',
);

/* ------------------------------------------------------------ the marker */

const marker = around('function addAttachMarker', 1_800);
assert.match(marker, /row\.classList\.add\('has-attach'\)/, 'the bubble says it carried something');
assert.match(marker, /el\('div', 'msg-attach'\)/, 'with one marker element');
assert.match(marker, /marker\.dataset\.count = String\(att\.length\)/, 'that carries its count');
assert.match(
  around('function countLabel', 400),
  /' image'[\s\S]*?' images'[\s\S]*?' file'[\s\S]*?' files'/,
  'the count is the short form the field case reads',
);
assert.match(marker, /marker\.__att = att;/, 'the marker keeps the list for its hover');

/* ----------------------------------------------------------- the preview */

const preview = around('function apBuild', 2_600);
for (const cls of ['ap-item', 'ap-name', 'ap-size', 'ap-text', 'ap-missing']) {
  assert.ok(preview.includes("'" + cls + "'"), `the preview builds .${cls}`);
}
assert.match(preview, /img\.className = 'ap-img'/, 'an image preview is an image element');
assert.match(preview, /img\.src = info\.thumb;/, 'with the source the host served');
assert.match(
  preview,
  /vsapi\.postMessage\(\{ type: 'open-path', path: a\.path \}\)/,
  'a click opens the file through the host',
);

const show = around('function apShow', 1_200);
assert.match(
  show,
  /vsapi\.postMessage\(\{ type: 'attach-info', paths: ask \}\)/,
  'the hover asks the host for what the preview needs',
);

// The page is the one that answers: a bubbling mouseover opens the preview.
assert.match(
  script,
  /document\.addEventListener\('mouseover', \(ev\) => \{[\s\S]{0,400}?closest\('\.msg-attach'\)[\s\S]{0,200}?apShow\(marker\)/,
  'a mouseover on the marker opens the preview',
);
assert.match(
  script,
  /case 'attach-info': fillAttachInfo\(m\.entries\); break;/,
  'the host’s answer fills the open preview',
);

/* ------------------------------------------------ live, restored, queued */

assert.match(
  script,
  /addAttachMarker\(div, att\);/,
  'every drawn message consults its attachment list',
);
assert.match(
  around('case \'msg\'', 900),
  /addMsg\(t\.cls \|\| 'bot', t\.who, String\(t\.text\), false, t\.t, t\.att, t\.quotes,\s+t\.cls === 'answer' \? t\.q : undefined,\s+t\.cls === 'answer' \? t\.by : undefined\)/,
  'a restored message passes its stored list to the marker',
);
assert.match(
  around('function ask', 2_600),
  /addMsg\('you', 'You', text, false, Date\.now\(\), carried, quotes\)/,
  'a live send draws the marker from the chips it had',
);
assert.match(
  around('case \'queue-run\'', 900),
  /Array\.isArray\(m\.meta\.att\)/,
  'a queued run draws the marker from the host’s list',
);
assert.match(
  script,
  /case 'attach-clear': clearChips\(\); clearQuoteChips\(\); break;/,
  'the host can clear chips it consumed for a queued message',
);
