/**
 * D49if + D49is: links in a reply — both kinds.
 *
 * Web links: a bare http(s) URL is a link (core markdown). D49is made them
 * behave like Word links: the cursor is not a hand by default, it turns into
 * one while Ctrl (Windows/Linux) or Cmd (macOS) is held; the hover title is
 * the URL plus the platform's hint ("Ctrl+click to open" / "Cmd+click to
 * open"); and only that modifier click opens the browser — a plain click does
 * nothing. In VS Code's own webview the modifier click is left to the editor's
 * link flow, which opens the browser without the trusted-domain prompt in a
 * trusted workspace (and still asks when the editor's link protection says
 * so). Other shells get the host's `open-external` message, which accepts only
 * http and https.
 *
 * File links: the host's path-info answer carries the absolute path it
 * resolved, and the page puts that on the path's hover title (and on a
 * thumbnail's). The reply text itself may be workspace-relative. Direct click
 * is unchanged.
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
// The Visual Studio shell renders the same page with host 'vs'.
const vsHtml = chatHtml({ tabs: true, relay: true, noun: 'window', host: 'vs' });

/* ------------------------------------------------------------ the page */

// D49is: no hand cursor until the modifier is held; a class on the body
// toggled by the keyboard listeners switches it on and off.
assert.match(
  html,
  /#log a\[href\] \{ cursor:auto; \}/,
  'a web link has no hand cursor by default',
);
assert.match(
  html,
  /body\.linkmod #log a\[href\] \{ cursor:pointer; \}/,
  'holding Ctrl/Cmd turns the link cursor into a hand',
);
assert.match(
  script,
  /const LINK_HINT = IS_MAC \? 'Cmd\+click to open' : 'Ctrl\+click to open';/,
  'the hint names Cmd on macOS and Ctrl elsewhere',
);
assert.match(
  script,
  /document\.body\.classList\.toggle\('linkmod', linkModHeld\(e\)\);/,
  'the modifier state toggles the link cursor class',
);
for (const ev of ['keydown', 'keyup']) {
  assert.match(
    script,
    new RegExp(`window\\.addEventListener\\('${ev}', syncLinkMod\\);`),
    `${ev} keeps the cursor class in step with the held key`,
  );
}
assert.match(
  script,
  /log\.addEventListener\('mouseover', \(ev\) => \{/,
  'hovering a link sets its title',
);
// D49ja: the newline uses String.fromCharCode(10) — an escaped "\\n" in the
// page template was double-escaped by the bundle's HTML minifier and showed a
// literal backslash-n in the shipped VSIX.
assert.match(
  script,
  /link\.title = href \+ String\.fromCharCode\(10\) \+ LINK_HINT;/,
  'the hover title is the URL plus the platform hint on a second line',
);

// D49is: plain click does nothing; the modifier click opens. VS Code's own
// webview gets the native link flow (return without preventing the event);
// other shells get the host message.
assert.match(
  script,
  /const held = linkModHeld\(ev\);/,
  'the click handler reads the platform modifier',
);
assert.match(
  script,
  /if \(held && CAPS\.nativeLinks\) \{ return; \}/,
  'in VS Code the modifier click is left to the editor link flow',
);
assert.match(
  script,
  /ev\.preventDefault\(\);\s+ev\.stopPropagation\(\);\s+if \(held\) \{ vsapi\.postMessage\(\{ type: 'open-external', url: href \}\); \}/,
  'a plain click is swallowed; other shells open through the host on the modifier click',
);
assert.equal(
  script.includes("ev.preventDefault();\n        vsapi.postMessage({ type: 'open-external', url: href });"),
  false,
  'the old plain-click open is gone',
);
assert.match(
  html,
  /data-plato-native-links="true"/,
  'the VS Code page is marked as having native link handling',
);
assert.match(
  vsHtml,
  /data-plato-native-links="false"/,
  'the Visual Studio page is not — its clicks go through the host message',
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
