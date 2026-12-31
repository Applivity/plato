/**
 * D49ke (Core D49kd): quiet notices never reach the chat.
 *
 * The editor's diagnostics look after a write has three honest outcomes:
 *   - "N new errors in …"  — actionable, stays VISIBLE in the chat and a row;
 *   - "none new in …"      — quiet: in the run record, not in the chat;
 *   - "not checked in …"   — quiet: in the run record, not in the chat.
 * D49ke marks the two quiet lines with `quiet: true`, and the host's notice
 * handler persists/posts nothing for a quiet notice — while the record writer
 * still takes every event from the bus. The test runs the real host under the
 * diag-shim, which lets a file publish an error, publish clean, or never
 * publish, so all three outcomes come from a real run.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DIAG_STATE,
  posts,
  readRunEvents,
  readStubLog,
  setScript,
  settings,
  startDiagHost,
  stub,
  waitPost,
} from './host-harness.mjs';

let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};

settings['plato.orchestration'] = 'solo';
settings['plato.secrets.protect'] = [];

let failure = null;
try {
  // The shim's rules: probe.bad.ts publishes one error when shown,
  // probe.clean.js publishes an empty list, probe.unknown.txt never publishes.
  globalThis.__diag = { clean: ['.clean.js'], errors: ['.bad.ts'] };
  const host = await startDiagHost();
  host.receive({ type: 'mode', value: 'auto' });
  await waitPost((m) => m.type === 'mode-state' && m.text === 'auto', 'auto mode');

  await setScript(
    [
      {
        calls: [
          { tool: 'write_file', args: { path: 'probe.bad.ts', content: 'const x = ;\n' } },
          { tool: 'write_file', args: { path: 'probe.clean.js', content: 'const y = 1;\n' } },
          { tool: 'write_file', args: { path: 'probe.unknown.txt', content: 'hello\n' } },
        ],
      },
      { text: 'Wrote the three files.' },
    ],
    [],
  );
  const logFrom = (await readStubLog()).log.length;
  const evFrom = readRunEvents().length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Write three probe files.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the diagnostics run to finish',
    mark,
    60_000,
  );
  ok(done.type === 'done', `run failed: ${JSON.stringify(done)}`);
  await new Promise((r) => setTimeout(r, 300));

  const chatNotices = posts
    .slice(mark)
    .filter((m) => m.type === 'notice')
    .map((m) => String(m.text));
  const recordEvents = readRunEvents()
    .slice(evFrom)
    .filter((e) => e.type === 'notice');
  const recordTexts = recordEvents.map((e) => String(e.text));
  const raw = JSON.parse(readFileSync(join(DIAG_STATE, 'workspace-state.json'), 'utf8'));
  const storedSys = Object.entries(raw)
    .filter(([k, v]) => /^plato\.chat\..+\.log$/.test(k) && Array.isArray(v))
    .flatMap(([, v]) => v)
    .filter((e) => e.k === 'msg' && e.cls === 'sys')
    .map((e) => String(e.text));

  const FOUND = /^diagnostics: 1 new error in probe\.bad\.ts/;
  const CLEAN = /^diagnostics: none new in probe\.clean\.js/;
  const NOT_CHECKED = /^diagnostics: not checked in probe\.unknown\.txt/;

  ok(recordTexts.some((t) => FOUND.test(t)),
    'the run record keeps the "1 new error" line: ' + JSON.stringify(recordTexts));
  ok(recordTexts.some((t) => CLEAN.test(t)),
    'the run record keeps the quiet "none new" line');
  ok(recordTexts.some((t) => NOT_CHECKED.test(t)),
    'the run record keeps the quiet "not checked" line');

  ok(chatNotices.some((t) => FOUND.test(t)),
    'the actionable "1 new error" line IS shown in the chat');
  ok(chatNotices.filter((t) => /^diagnostics:/.test(t)).length === 1
    && chatNotices.filter((t) => /^diagnostics:/.test(t)).every((t) => FOUND.test(t)),
    'no other diagnostics line reached the chat: ' + JSON.stringify(chatNotices));
  ok(storedSys.some((t) => FOUND.test(t)),
    'the visible "1 new error" line is stored as a transcript row');

  ok(!chatNotices.some((t) => CLEAN.test(t)),
    'the quiet "none new" line is NOT posted to the chat');
  ok(!chatNotices.some((t) => NOT_CHECKED.test(t)),
    'the quiet "not checked" line is NOT posted to the chat');
  ok(!storedSys.some((t) => CLEAN.test(t) || NOT_CHECKED.test(t)),
    'neither quiet line is stored as a transcript row (nothing on reload)');

  const quietFlag = (re) => recordEvents.find((e) => re.test(String(e.text)));
  ok(quietFlag(CLEAN)?.quiet === true, 'the "none new" event is marked quiet in the record');
  ok(quietFlag(NOT_CHECKED)?.quiet === true, 'the "not checked" event is marked quiet in the record');
  ok(quietFlag(FOUND)?.quiet !== true, 'the "1 new error" event is not quiet');

  const log = (await readStubLog()).log.slice(logFrom);
  ok(
    log.some((r) => (r.toolResults ?? []).some((t) => String(t.head ?? '').includes('deliberate diag error'))),
    'the visible error was still handed to the model in the tool result',
  );
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log(`diagnostics notices: ${checks} checks passed`);
process.exit(0);
