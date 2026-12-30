/**
 * D49if: links in a reply — both kinds.
 *
 * Web links: a bare http(s) URL is a link (core markdown), it carries the URL
 * as its hover title, and a click in the page opens it through the host's
 * `open-external` message rather than navigating the chat away. Only http and
 * https are accepted by the host.
 *
 * File links: the host's path-info answer now carries the absolute path it
 * resolved, and the page puts that on the path's hover title (and on a
 * thumbnail's). The reply text itself may be workspace-relative.
 *
 * The page assertions read the page both hosts render (`chatHtml()`); the host
 * assertions drive this package's compiled host through the shared harness.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { ROOT, posts, startHost, stub, waitPost } from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);

const html = chatHtml();
const script = html.slice(html.indexOf('<script'));

/* ------------------------------------------------------------ the page */

assert.match(
  script,
  /ev\.target\.closest \? ev\.target\.closest\('a\[href\]'\) : null/,
  'the log click handler looks for a link',
);
assert.match(
  script,
  /vsapi\.postMessage\(\{ type: 'open-external', url: href \}\);/,
  'a web link opens through the host message, never by navigation',
);
assert.ok(
  script.indexOf("type: 'open-external'") > script.indexOf("closest('a[href]')"),
  'the open-external post sits inside the link branch',
);
assert.match(
  script,
  /if \(e\.abs\) \{ n\.title = String\(e\.abs\); \}/,
  'the path-info answer puts the absolute path on the hover title',
);
assert.match(
  script,
  /if \(known\.abs\) \{ n\.title = String\(known\.abs\); \}/,
  'a re-rendered path reuses the cached answer for its title',
);
assert.match(
  script,
  /img\.title = full \|\| \(name \? 'Open ' \+ name : 'Open the image'\);/,
  'a thumbnail hovers the absolute path when the host sent one',
);

/* ------------------------------------------------------------ the host */

let failure = null;
try {
  writeFileSync(join(ROOT, 'note.txt'), 'a note\n', 'utf8');
  const host = await startHost();

  const pFrom = posts.length;
  host.receive({ type: 'check-paths', paths: ['note.txt'] });
  const info = await waitPost((m) => m.type === 'path-info', 'the path-info answer', pFrom);
  const entry = (info.entries ?? []).find((e) => e.path === 'note.txt');
  assert.ok(entry, 'the path is answered');
  assert.equal(
    entry.abs,
    join(ROOT, 'note.txt'),
    'the answer carries the absolute path the host resolved',
  );

  // A scheme other than http(s) is refused before anything is opened.
  const badFrom = posts.length;
  host.receive({ type: 'open-external', url: 'javascript:alert(1)' });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(
    posts.slice(badFrom).filter((m) => m.type === 'notice').length,
    0,
    'a javascript: URL is dropped without a notice',
  );

  // Under the Visual Studio shim there is no env.openExternal yet: the host says
  // so in the chat instead of failing silently. (VS Code's real env.openExternal
  // is the call the compiled bundle names below.)
  const from = posts.length;
  host.receive({ type: 'open-external', url: 'https://example.com/x' });
  const notice = await waitPost((m) => m.type === 'notice', 'the opener notice', from);
  assert.match(
    String(notice.text),
    /Could not open the link/,
    'a host with no opener says so in the chat',
  );

  const bundle = readFileSync(join(HERE, '..', 'out', 'extension.js'), 'utf8');
  assert.match(bundle, /env\.openExternal/, 'the host opens links through vscode.env.openExternal');
  assert.match(bundle, /open-external/, 'the host routes the page message');
  // Let activation's background model fetch settle before the stub is stopped.
  await new Promise((r) => setTimeout(r, 400));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log('links: bare URLs, hover titles and host-opened external links checked');
