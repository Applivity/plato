/**
 * D49iw: the outside-project settings and the once-per-conversation notice.
 *
 * Settings — "Read files outside the project" and "Write files outside the
 * project", both off by default, in the Others section as Plato switches:
 *   - the page renders both switches and posts settings-outside-read /
 *     settings-outside-write; the host stores plato.outside.read / .write and
 *     re-pushes the state;
 *   - with read ON the @ menu completes an absolute path ( /… or ~/… ) from
 *     one folder per request: folders first, then files, dot-names and
 *     protected names left out, capped at 50; with read OFF the host answers
 *     an empty list and the file list says so.
 *
 * Notice — Core's protected-files notice ("Read 1 protected file: .env.") is
 * emitted once per conversation: the host passes announceProtectedFiles=false
 * from the second run on, and passes true again after the chat is cleared
 * (newChat clears through discardCurrentChat, like /new and /clear).
 * D49ke (Core D49kd): the notice is QUIET — it still rides the bus and the run
 * record, but the host neither posts it to the chat nor stores it as a
 * transcript row (nothing on reload).
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  ROOT,
  STATE,
  posts,
  readRunEvents,
  setScript,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);
const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
const props = pkg.contributes.configuration.properties;

let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const has = (text, why) => ok(script.includes(text), why);

/* ------------------------------------------------------------- the page */

ok(
  props['plato.outside.read']?.type === 'boolean'
    && props['plato.outside.read']?.default === false
    && props['plato.outside.read']?.description === 'Let Plato read files outside the project without asking. Off by default.',
  'plato.outside.read is a boolean, off by default, with the plain description',
);
ok(
  props['plato.outside.write']?.type === 'boolean'
    && props['plato.outside.write']?.default === false
    && props['plato.outside.write']?.description === 'Let Plato write files outside the project without asking. Off by default.',
  'plato.outside.write is a boolean, off by default, with the plain description',
);
has("'Read files outside the project'", 'the page has the Read switch label');
has("'Write files outside the project'", 'the page has the Write switch label');
has(
  "'Let Plato read files outside the project without asking. Off by default. '\n      + 'When on, the @ menu also completes absolute paths such as /Users/… and ~/….'",
  'the Read help says what happens and what @ gains',
);
has(
  "'Let Plato write files outside the project without asking. Off by default.'",
  'the Write help says what happens and that it is off by default',
);
ok(
  (script.match(/othersSw\.appendChild\(/g) || []).length === 3,
  'all three Others switches sit in the one switch column',
);
has("nameSwitch(outsideReadInput, 'outside-read', 'Read files outside the project');",
  'the Read switch has a stable id and accessible name');
has("nameSwitch(outsideWriteInput, 'outside-write', 'Write files outside the project');",
  'the Write switch has a stable id and accessible name');
has("(v) => vsapi.postMessage({ type: 'settings-outside-read', value: v }),",
  'the Read switch posts settings-outside-read');
has("(v) => vsapi.postMessage({ type: 'settings-outside-write', value: v }),",
  'the Write switch posts settings-outside-write');
// Absolute @ completion in the page.
has("const isAbsQuery = (s) => s.indexOf('/') === 0 || s.indexOf('~/') === 0;",
  'the page recognises /… and ~/… queries');
has("function absChoicesFor(query)", 'the page has its absolute-query choices');
has("vsapi.postMessage({ type: 'path-list', dir: dir, fragment: fragment });",
  'the page asks the host for one folder as the user types');
has('outsideRead: m.outsideRead === true,', 'the page reads the read setting from the file list');
has("case 'path-list': {", 'the page accepts path-list answers');
has(
  'if (fileTokenAt() !== null) { return null; }',
  'a / inside an @ mention does not open the slash command menu',
);

/* ------------------------------------------------------------- the host */

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));

let failure = null;
try {
  // A protected file in the workspace, so the first run announces it.
  writeFileSync(join(ROOT, '.env'), 'DEMO_SECRET=value\n', 'utf8');
  // One folder outside the workspace, under the harness HOME (homedir()).
  const demo = join(homedir(), 'plato-outside-demo');
  mkdirSync(join(demo, 'zeta'), { recursive: true });
  mkdirSync(join(demo, 'alpha'), { recursive: true });
  writeFileSync(join(demo, 'beta.txt'), 'b\n', 'utf8');
  writeFileSync(join(demo, 'alpha.txt'), 'a\n', 'utf8');
  writeFileSync(join(demo, '.hidden'), 'h\n', 'utf8');
  writeFileSync(join(demo, '.env'), 'K=V\n', 'utf8');
  writeFileSync(join(demo, 'secrets.json'), '{}\n', 'utf8');
  const many = join(homedir(), 'plato-outside-many');
  mkdirSync(many, { recursive: true });
  for (let i = 0; i < 60; i += 1) {
    writeFileSync(join(many, `f${String(i).padStart(2, '0')}.txt`), 'x\n', 'utf8');
  }

  const host = await startHost();

  // 1. Defaults: both off in the settings payload.
  let from = posts.length;
  host.receive({ type: 'openSettings' });
  const s0 = await waitPost((m) => m.type === 'settings' && m.open === true, 'settings', from);
  ok(s0.outside?.read === false && s0.outside?.write === false, 'both outside settings start off');

  // 2. Read OFF: path-list answers empty; the file list says read is off.
  from = posts.length;
  host.receive({ type: 'path-list', dir: '~/plato-outside-demo/', fragment: '' });
  let pl = await waitPost((m) => m.type === 'path-list', 'path-list (read off)', from);
  ok(Array.isArray(pl.entries) && pl.entries.length === 0, 'read off offers no outside folder');
  from = posts.length;
  host.receive({ type: 'file-list' });
  let fl = await waitPost((m) => m.type === 'file-list', 'file-list (read off)', from);
  ok(fl.outsideRead === false, 'the file list says read is off');

  // 3. Read ON: stored, re-pushed, and the file list says so.
  from = posts.length;
  host.receive({ type: 'settings-outside-read', value: true });
  const s1 = await waitPost(
    (m) => m.type === 'settings' && m.outside?.read === true,
    'settings with read on',
    from,
  );
  ok(s1.outside.write === false, 'turning read on leaves write off');
  from = posts.length;
  host.receive({ type: 'file-list' });
  fl = await waitPost((m) => m.type === 'file-list', 'file-list (read on)', from);
  ok(fl.outsideRead === true, 'the file list says read is on');

  // 4. `~/` completion: one folder, folders then files, dot and protected
  //    names left out, paths in the shown `~/…` form.
  from = posts.length;
  host.receive({ type: 'path-list', dir: '~/plato-outside-demo/', fragment: '' });
  pl = await waitPost((m) => m.type === 'path-list' && m.dir === '~/plato-outside-demo/', 'path-list ~/', from);
  const shown = pl.entries.map((e) => `${e.kind}:${e.path}`);
  ok(
    JSON.stringify(shown) === JSON.stringify([
      'dir:~/plato-outside-demo/alpha',
      'dir:~/plato-outside-demo/zeta',
      'file:~/plato-outside-demo/alpha.txt',
      'file:~/plato-outside-demo/beta.txt',
    ]),
    'folders first then files, in name order, dot and protected names skipped',
  );

  // 5. The typed fragment filters the same one folder.
  from = posts.length;
  host.receive({ type: 'path-list', dir: '~/plato-outside-demo/', fragment: 'a' });
  pl = await waitPost((m) => m.type === 'path-list' && m.fragment === 'a', 'path-list fragment', from);
  ok(
    JSON.stringify(pl.entries.map((e) => e.path)) === JSON.stringify([
      '~/plato-outside-demo/alpha',
      '~/plato-outside-demo/alpha.txt',
    ]),
    'the fragment filters by prefix',
  );

  // 6. An absolute directory keeps its absolute shown form.
  const absDir = demo.replace(/\\/g, '/') + '/';
  from = posts.length;
  host.receive({ type: 'path-list', dir: absDir, fragment: 'be' });
  pl = await waitPost((m) => m.type === 'path-list' && m.dir === absDir, 'path-list /abs', from);
  ok(
    pl.entries.length === 1 && pl.entries[0].path === absDir + 'beta.txt',
    'an absolute listing answers with absolute paths',
  );

  // 7. The list is capped at 50 rows.
  from = posts.length;
  host.receive({ type: 'path-list', dir: '~/plato-outside-many/', fragment: '' });
  pl = await waitPost((m) => m.type === 'path-list' && m.dir === '~/plato-outside-many/', 'path-list many', from);
  ok(pl.entries.length === 50, 'the listing is capped at the menu limit (50)');

  // 8. A folder that is not there (or not an absolute prefix) answers empty.
  from = posts.length;
  host.receive({ type: 'path-list', dir: '~/no-such-plato-dir/', fragment: '' });
  pl = await waitPost((m) => m.type === 'path-list' && m.dir === '~/no-such-plato-dir/', 'path-list missing', from);
  ok(pl.entries.length === 0, 'a missing folder answers empty');
  from = posts.length;
  host.receive({ type: 'path-list', dir: 'relative/', fragment: '' });
  pl = await waitPost((m) => m.type === 'path-list' && m.dir === 'relative/', 'path-list relative', from);
  ok(pl.entries.length === 0, 'a relative prefix is not an absolute listing');

  // 9. Write ON is stored and re-pushed; then back off.
  from = posts.length;
  host.receive({ type: 'settings-outside-write', value: true });
  const s2 = await waitPost(
    (m) => m.type === 'settings' && m.outside?.write === true,
    'settings with write on',
    from,
  );
  ok(s2.outside.read === true, 'write on does not change read');
  from = posts.length;
  host.receive({ type: 'settings-outside-write', value: false });
  const s3 = await waitPost(
    (m) => m.type === 'settings' && m.outside?.write === false && m.outside?.read === true,
    'settings with write off',
    from,
  );
  ok(s3.outside.write === false, 'write can be turned off again');

  // 10. Read OFF again: the host stops listing.
  from = posts.length;
  host.receive({ type: 'settings-outside-read', value: false });
  await waitPost((m) => m.type === 'settings' && m.outside?.read === false, 'read off again', from);
  from = posts.length;
  host.receive({ type: 'path-list', dir: '~/plato-outside-demo/', fragment: '' });
  pl = await waitPost((m) => m.type === 'path-list' && m.dir === '~/plato-outside-demo/', 'path-list read off', from);
  ok(pl.entries.length === 0, 'read off offers no outside folder again');

  // 11. The protected-files notice: once per conversation, again after clear,
  //     and QUIET in the chat (D49ke): record only, never a chat line or row.
  const PROTECTED_LINE = 'Read 1 protected file: .env.';
  const storedSysTexts = () => {
    const raw = JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
    return Object.entries(raw)
      .filter(([k, v]) => /^plato\.chat\..+\.log$/.test(k) && Array.isArray(v))
      .flatMap(([, v]) => v)
      .filter((e) => e.k === 'msg' && e.cls === 'sys')
      .map((e) => String(e.text));
  };
  const runOnce = async (text) => {
    await setScript([{ text }]);
    const mark = posts.length;
    const evFrom = readRunEvents().length;
    host.receive({ type: 'ask', text });
    await waitPost((m) => m.type === 'done', 'run done', mark);
    await settle();
    return {
      notices: posts
        .slice(mark)
        .filter((m) => m.type === 'notice')
        .map((m) => String(m.text)),
      recordNotices: readRunEvents()
        .slice(evFrom)
        .filter((e) => e.type === 'notice')
        .map((e) => String(e.text)),
    };
  };
  let r = await runOnce('first run');
  ok(
    !r.notices.includes(PROTECTED_LINE),
    'the protected-files notice is quiet: it is not posted to the chat',
  );
  ok(
    r.recordNotices.includes(PROTECTED_LINE),
    'the run record still keeps the quiet notice, naming the protected file',
  );
  ok(
    !storedSysTexts().includes(PROTECTED_LINE),
    'the quiet notice is not stored as a transcript row (nothing to replay)',
  );
  r = await runOnce('second run');
  ok(
    r.notices.every((t) => !/protected file/.test(t))
      && r.recordNotices.every((t) => !/protected file/.test(t)),
    'the second run in the same chat emits no protected-files notice (record or chat)',
  );
  // A fresh conversation (the header new chat; /new and /clear take the same
  // path through discardCurrentChat).
  from = posts.length;
  host.receive({ type: 'newChat', fromHeader: true });
  await settle(200);
  r = await runOnce('third run');
  ok(
    r.recordNotices.includes(PROTECTED_LINE),
    'a new chat announces the protected file on the record again',
  );
  ok(
    !r.notices.includes(PROTECTED_LINE),
    'and it is quiet in the chat again',
  );
  ok(
    !storedSysTexts().includes(PROTECTED_LINE),
    'the quiet notice never becomes a transcript row, in any chat',
  );

  await new Promise((r) => setTimeout(r, 400));
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
console.log(`outside settings: ${checks} checks passed`);
