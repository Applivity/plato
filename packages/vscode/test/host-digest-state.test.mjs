/**
 * Observer hardening C, host side (2026-12-26): the digest entries the VS Code
 * host builds no longer cut a command at 120 characters with no marker (C1);
 * an output or failure is labelled as current or stale relative to the last
 * source edit (C2); and a command that ran while a git stash was active is
 * labelled "tree without your change" (C3).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;
const LONG_FAIL =
  `node -e "console.error('PAD_FAIL_49hs');process.exit(1)" # ` +
  `${'x'.repeat(140)} LONG_TAIL_49hs`;
const UNDER_STASH = `node -e "console.log('OUT_UNDER_STASH_49hs')"`;
const CURRENT_FAIL = `node -e "console.error('CUR_FAIL_49hs');process.exit(1)"`;

async function runToDone(host, from, label) {
  let cursor = from;
  for (;;) {
    const m = await waitPost(
      (p) => p.type === 'approval' || p.type === 'done' || p.type === 'error',
      label,
      cursor,
      60_000,
    );
    if (m.type === 'approval') {
      cursor = posts.lastIndexOf(m) + 1;
      host.receive({ type: 'approve', value: 'yes' });
      continue;
    }
    return m;
  }
}

try {
  assert.ok(hasGit, 'git is needed for the digest state test');
  writeFileSync(join(ROOT, 'app.py'), 'value = 1\n');
  execFileSync('git', ['init', '-q'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ROOT });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ROOT });
  execFileSync('git', ['add', 'app.py'], { cwd: ROOT });
  execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: ROOT });

  settings['plato.orchestration'] = 'duo';
  writeFileSync(
    join(PLATO_HOME, 'DUO.yaml'),
    [
      'philosopher:',
      '  persona: aristotle',
      '  name: Aristotle',
      '  model: stub:stub-model',
      '  color: violet',
      '  pause: false',
      '  cancel: false',
      '  maxInterventions: 5',
      '',
    ].join('\n'),
    'utf8',
  );
  const host = await startHost();
  await setScript(
    [
      { calls: [{ tool: 'shell', args: { command: LONG_FAIL } }] },
      { calls: [{ tool: 'write_file', args: { path: 'app.py', content: 'value = 2\n', overwrite: true } }] },
      { calls: [{ tool: 'shell', args: { command: 'git stash push -q -m wip' } }] },
      { calls: [{ tool: 'shell', args: { command: UNDER_STASH } }] },
      { calls: [{ tool: 'shell', args: { command: 'git stash pop -q' } }] },
      { calls: [{ tool: 'shell', args: { command: CURRENT_FAIL } }] },
      { text: 'Done.' },
    ],
    Array.from({ length: 12 }, () => ({ action: 'noop' })),
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Fix app.py and verify it.' });
  const done = await runToDone(host, mark, 'the digest-state run to finish');
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const calls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(calls.length >= 4, 'the philosopher checked the run');

  // C1: the full long command reaches the digest — its tail is past the old
  // 120-character cut and still present on the `[tool]` line itself.
  const toolLine = `[tool] shell ${LONG_FAIL.replace(/\s+/g, ' ').trim()} done (error)`;
  assert.ok(
    calls.some((text) => text.includes(toolLine)),
    'the full long command shows on the tool line, not cut at 120 characters',
  );

  // C2 stale: after the source edit, the earlier failure is labelled stale.
  const staleCall = calls.find((text) => text.includes('STALE: from before your last edit'));
  assert.ok(staleCall !== undefined, 'the earlier failure is labelled stale after the edit');
  assert.ok(
    staleCall.includes('LAST FAILED TOOL OUTPUT') && staleCall.includes('PAD_FAIL_49hs'),
    'the stale label sits on the earlier failure output',
  );

  // C3: the command and output that ran under the stash are labelled.
  const stashCall = calls.find(
    (text) => text.includes('OUT_UNDER_STASH_49hs') && text.includes('TREE WITHOUT YOUR CHANGE'),
  );
  assert.ok(stashCall !== undefined, 'the output from under the stash is labelled tree without your change');
  assert.ok(
    stashCall.includes(`${UNDER_STASH} [TREE WITHOUT YOUR CHANGE]`) ||
      stashCall.includes('[TREE WITHOUT YOUR CHANGE]'),
    'the command that ran under the stash carries the label',
  );

  // C2 current: the failure after the edit is labelled current.
  const currentCall = calls.find(
    (text) =>
      text.includes('CUR_FAIL_49hs') &&
      text.includes('LAST FAILED TOOL OUTPUT — after your last edit (current tree)'),
  );
  assert.ok(currentCall !== undefined, 'a failure after the last edit reads as current');
  assert.ok(
    calls.indexOf(staleCall) < calls.indexOf(currentCall),
    'the stale label came before the current one, in run order',
  );

  console.log('host digest state: full command, stale/current labels and the stash label reach the digest');
} finally {
  stub.kill();
}
