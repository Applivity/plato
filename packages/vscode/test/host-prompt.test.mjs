/**
 * D49js: the host paragraphs in the REAL system prompt.
 *
 * The mode, team and environment paragraphs are HOST facts appended after the
 * files, so no PLATO.md or AGENTS.md can remove them. This test reads the
 * system prompt the model actually received: the stub is started with
 * PLATO_STUB_LOG_SYSTEM=1 (as packages/vs/test/agentfiles.test.mjs does), and
 * every assertion is on that logged text, not on a helper's return value.
 *
 *   a. the prompt begins with CORE_FIXED_PROMPT;
 *   b. the Environment sentence carries the real shell description for this
 *      platform and the workspace root;
 *   c. the Team sentence: solo -> "No philosopher is watching this run; you are
 *      working alone."; duo with a started observer -> "Team: 1 philosopher
 *      (Aristotle) is watching this run."; duo with an observer that could not
 *      start -> "No philosopher could start for this run; you are working
 *      alone.";
 *   d. the layer rule: without a user PLATO.md the prompt carries the bundled
 *      DEFAULT_PLATO_BODY; with a project PLATO.md it carries that file's text
 *      and NOT the bundled default.
 */
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Before the harness spawns its stub: the prompt text is logged only on request.
process.env['PLATO_STUB_LOG_SYSTEM'] = '1';

const {
  PLATO_HOME,
  ROOT,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  waitPost,
  writeDuo,
} = await import('./host-harness.mjs');
const core = await import('../../core/dist/src/index.js');

let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};

settings['plato.orchestration'] = 'solo';
settings['plato.secrets.protect'] = [];

/**
 * One ask through the host; returns the system prompt of the worker request
 * the stub logged for it (the request that offers tools — title, observer and
 * compaction calls offer none).
 */
async function runAndCapture(host, text, answer) {
  await setScript([{ text: answer }], []);
  const logFrom = (await readStubLog()).log.length;
  const from = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run finish for ' + text,
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  const entries = (await readStubLog()).log.slice(logFrom);
  const worker = entries.filter((e) => e.toolsOffered > 0).at(-1);
  assert.ok(
    worker && typeof worker.systemText === 'string' && worker.systemText.length > 0,
    'the stub logged the system prompt of the worker request (PLATO_STUB_LOG_SYSTEM=1)',
  );
  return worker.systemText;
}

const SHELL = core.shellDescription(process.platform);
const ENV_SENTENCE = core.environmentParagraph({
  platform: process.platform,
  root: ROOT,
});

let failure = null;
try {
  mkdirSync(PLATO_HOME, { recursive: true });
  rmSync(join(ROOT, 'PLATO.md'), { force: true });
  rmSync(join(PLATO_HOME, 'PLATO.md'), { force: true });
  const host = await startHost();

  // ---- Solo, no user PLATO.md: core fixed first, bundled default, host facts.
  const solo = await runAndCapture(host, 'first solo question', 'Solo answer.');
  ok(solo.startsWith(core.CORE_FIXED_PROMPT),
    'the prompt begins with the fixed core prompt');
  ok(solo.includes(core.DEFAULT_PLATO_BODY),
    'with no user PLATO.md the prompt carries the bundled DEFAULT_PLATO_BODY');
  ok(
    solo.includes('The shell tool runs ' + SHELL + '.'),
    'the Environment sentence names the real shell for this platform: ' + JSON.stringify(SHELL),
  );
  ok(solo.includes('The workspace root is ' + ROOT),
    'the Environment sentence names the workspace root');
  ok(ENV_SENTENCE.includes('The shell tool runs ' + SHELL + '.')
      && ENV_SENTENCE.includes('The workspace root is ' + ROOT),
    'core\'s Environment paragraph is built from the shell description and the root');
  ok(solo.includes(ENV_SENTENCE),
    'the whole Environment paragraph is core\'s sentence for platform and root');
  ok(solo.includes('No philosopher is watching this run; you are working alone.'),
    'solo carries the solo Team sentence');
  ok(
    !solo.includes('Team: 1 philosopher'),
    'solo carries no watcher sentence',
  );

  // ---- Project PLATO.md present: its text replaces the bundled default.
  writeFileSync(
    join(ROOT, 'PLATO.md'),
    '# Project rules\nPROJECT-MARKER: always run pnpm test before a commit.\n',
    'utf8',
  );
  const withFile = await runAndCapture(host, 'second question with a PLATO.md', 'File answer.');
  ok(withFile.startsWith(core.CORE_FIXED_PROMPT),
    'a user PLATO.md does not remove the fixed core prompt');
  ok(withFile.includes('PROJECT-MARKER: always run pnpm test before a commit.'),
    'with a project PLATO.md the prompt carries its text');
  ok(!withFile.includes(core.DEFAULT_PLATO_BODY),
    'and does NOT carry the bundled DEFAULT_PLATO_BODY');
  ok(
    withFile.includes(ENV_SENTENCE)
      && withFile.includes('No philosopher is watching this run; you are working alone.'),
    'the host paragraphs survive a project PLATO.md',
  );
  rmSync(join(ROOT, 'PLATO.md'), { force: true });

  // ---- Duo with a started observer: the real Team sentence.
  writeDuo();
  settings['plato.orchestration'] = 'duo';
  const duo = await runAndCapture(host, 'duo question', 'Duo answer.');
  ok(
    duo.includes('Team: 1 philosopher (Aristotle) is watching this run.'),
    'duo with a started observer carries the watcher sentence naming it',
  );
  ok(!duo.includes('No philosopher is watching this run'),
    'a started observer replaces the solo Team sentence');

  // ---- Duo with an observer that cannot start: the honest Team sentence.
  writeFileSync(
    join(PLATO_HOME, 'DUO.yaml'),
    [
      'philosopher:',
      '  persona: aristotle',
      '  name: Aristotle',
      '  model: nomodel:stub-model',
      '  color: violet',
      '  maxInterventions: 5',
      '',
    ].join('\n'),
    'utf8',
  );
  const unavailable = await runAndCapture(host, 'duo without a key', 'Alone answer.');
  ok(
    unavailable.includes('No philosopher could start for this run; you are working alone.'),
    'duo with no usable observer says none could start',
  );
  ok(
    unavailable.includes(ENV_SENTENCE),
    'the Environment paragraph is present in every mode',
  );
  settings['plato.orchestration'] = 'solo';
} catch (error) {
  failure = error;
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log('host prompt: ' + checks + ' checks passed');
process.exit(0);
