/**
 * D49hg/D49hh (2026-12-17): a philosopher sees bounded evidence from the run
 * — edits since the last check, a failed command's output, the output of a
 * later successful command, and the real working-tree diff with shell edits —
 * and the run record keeps only safe counts.
 *
 * This runs a real Duo chat against the scripted model: the worker writes a
 * file, runs a failing test command, changes a tracked file through the shell,
 * reruns the same test command (which now passes), then answers. The stub's
 * observer requests must carry the relevant evidence at each check; the run
 * record must omit all raw texts and keep the evidence stats.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  RUNS_DIR,
  readRuns,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

const SECRET_EDIT = 'SECRET_EDIT_BODY_49hg';
const FAILURE_OUTPUT = 'FAILURE_OUTPUT_49hg';
const SUCCESS_OUTPUT = 'SUCCESS_OUTPUT_49hh';
const hasGit = spawnSync('git', ['--version']).status === 0;
const TEST_COMMAND =
  `node -e "const fs=require('fs');const t=fs.readFileSync('tracked.py','utf8');` +
  `if(t.includes('new = 2')){console.log('SUCCESS_OUTPUT_'+'49hh')}` +
  `else{console.error('FAILURE_OUTPUT_'+'49hg');process.exit(1)}"`;
const WRITE_COMMAND = `node -e "require('fs').writeFileSync('tracked.py','new = 2\\n')"`;

try {
  // D49hh: a tracked file the worker changes through the shell, so the
  // working-tree diff — not the edit-tool arguments — must carry the change.
  writeFileSync(join(ROOT, 'tracked.py'), 'old = 1\n');
  if (hasGit) {
    execFileSync('git', ['init', '-q'], { cwd: ROOT });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ROOT });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ROOT });
    execFileSync('git', ['add', 'tracked.py'], { cwd: ROOT });
    execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: ROOT });
  }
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
      {
        calls: [
          { tool: 'write_file', args: { path: 'ev-a.txt', content: `${SECRET_EDIT}\n` } },
        ],
      },
      { calls: [{ tool: 'shell', args: { command: TEST_COMMAND } }] },
      { calls: [{ tool: 'shell', args: { command: WRITE_COMMAND } }] },
      { calls: [{ tool: 'shell', args: { command: TEST_COMMAND } }] },
      { text: 'Done.' },
    ],
    [],
  );
  const logFrom = (await readStubLog()).log.length;
  host.receive({
    type: 'ask',
    text: 'Write the file, run the failing test, change the tracked file, rerun the test.',
  });

  let mark = 0;
  let done;
  for (;;) {
    const next = await waitPost(
      (m) => m.type === 'approval' || m.type === 'done' || m.type === 'error',
      'the evidence run to finish or ask for approval',
      mark,
      30_000,
    );
    if (next.type === 'done' || next.type === 'error') {
      done = next;
      break;
    }
    host.receive({ type: 'approve', value: 'yes' });
    mark = posts.indexOf(next) + 1;
  }
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const observerCalls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.equal(observerCalls.length, 5, 'four live checks and the completion gate ran');

  // Check 1: the edit made before turn 2. In a git run the new file is
  // untracked, so the digest lists its name as an untracked file and carries
  // the edit-tool content separately.
  if (hasGit) {
    assert.match(
      observerCalls[0],
      /WORKING TREE DIFF — changes made during THIS run only \(actual files, earlier uncommitted changes are not shown; truncated\):/,
      'working-tree evidence header is sent',
    );
    assert.ok(
      observerCalls[0].includes('UNTRACKED FILES (not in this diff): ev-a.txt'),
      'a shell-created or new untracked file is named',
    );
    assert.match(
      observerCalls[0],
      /EDIT TOOL CHANGES FROM THIS RUN NOT SHOWN IN THE WORKING TREE DIFF ABOVE \(truncated\):/,
      'edit evidence is sent on the first check',
    );
  } else {
    assert.match(
      observerCalls[0],
      /FILE CHANGES SINCE YOUR LAST CHECK \(truncated\):/,
      'edit evidence is sent on the first check',
    );
  }
  assert.ok(observerCalls[0].includes(SECRET_EDIT), 'the edit excerpt reaches the philosopher');

  // Check 2: the failing test command; the first edit is not repeated.
  assert.match(
    observerCalls[1],
    /LAST FAILED TOOL OUTPUT \(truncated\):/,
    'failure evidence is sent',
  );
  assert.ok(observerCalls[1].includes(FAILURE_OUTPUT), 'the failure tail reaches the philosopher');
  assert.match(
    observerCalls[1],
    /RECENT SHELL COMMANDS \(most recent last, truncated\):/,
    'recent shell command history is sent',
  );
  assert.ok(
    observerCalls[1].includes(TEST_COMMAND),
    'the command history shows the full command, not a 120-char head',
  );
  assert.ok(
    !observerCalls[1].includes(SECRET_EDIT),
    'an edit already checked is not sent again',
  );

  // Check 3: a different command changed the tracked file through the shell;
  // the earlier test failure is still visible because that test has not rerun.
  const mid = observerCalls[2];
  if (hasGit) {
    assert.match(
      mid,
      /WORKING TREE DIFF — changes made during THIS run only \(actual files, earlier uncommitted changes are not shown; truncated\):/,
      'real diff is sent',
    );
    assert.ok(mid.includes('tracked.py'), 'the shell-edited file is in the diff');
    assert.ok(mid.includes('-old = 1'), 'the old tracked line is removed in the diff');
    assert.ok(mid.includes('+new = 2'), 'the new tracked line is added in the diff');
  }
  assert.ok(mid.includes(FAILURE_OUTPUT), 'an unresolved failure stays visible');
  assert.ok(
    mid.includes(WRITE_COMMAND),
    'a newer command is in the recent command history',
  );

  // Check 4: the SAME test command now succeeds, which clears the failure and
  // sends the successful output; the old edit is never repeated.
  const last = observerCalls[3];
  assert.match(
    last,
    /LAST COMMAND OUTPUT \(truncated\):/,
    'successful command output is sent',
  );
  assert.ok(last.includes(SUCCESS_OUTPUT), 'the command output reaches the philosopher');
  assert.ok(!last.includes(FAILURE_OUTPUT), 'a resolved failure is cleared');
  assert.ok(!last.includes('LAST FAILED TOOL OUTPUT'), 'the resolved failure section is gone');
  assert.ok(!last.includes(SECRET_EDIT), 'the old edit is not repeated');

  // Check 5 is the completion gate reviewing the final answer against the same
  // final evidence; the old edit is still not repeated.
  const gate = observerCalls[4];
  assert.match(gate, /FINAL ANSWER REVIEW/, 'the completion gate sends the final answer');
  assert.ok(gate.includes('Done.'), 'the final answer text reaches the philosopher');
  assert.match(gate, /LAST COMMAND OUTPUT \(truncated\):/, 'the latest output reaches the gate');
  assert.ok(gate.includes(SUCCESS_OUTPUT), 'the command output reaches the gate');
  assert.ok(!gate.includes(SECRET_EDIT), 'the old edit is not repeated at the gate');

  const records = readRuns();
  assert.equal(records.length, 1, 'one run record written');
  const raw = readFileSync(join(RUNS_DIR, records[0].file), 'utf8');
  assert.ok(!raw.includes(SECRET_EDIT), 'raw edit text is not written to the run record');
  assert.ok(!raw.includes(FAILURE_OUTPUT), 'raw failure output is not written to the run record');
  assert.ok(!raw.includes(SUCCESS_OUTPUT), 'raw command output is not written to the run record');
  assert.ok(!raw.includes('+new = 2'), 'raw diff text is not written to the run record');
  const checks = records[0].events.filter((e) => e.type === 'observer-check');
  assert.equal(checks.length, 5, 'one record per check, including the completion gate');
  for (const check of checks) {
    assert.equal(typeof check.digest, 'string');
    assert.match(check.digest, /\[tool\] write_file ev-a\.txt done/, 'digest keeps the tool event');
    assert.ok(!check.digest.includes('WORKING TREE DIFF'), 'record digest omits the live diff');
    assert.ok(
      !check.digest.includes('RECENT SHELL COMMANDS'),
      'record digest omits the live command history',
    );
  }
  // Digest provenance D′ (2026-12-26): the evidence manifest adds changed
  // files (path and status only), the files shown in the diff excerpt and the
  // heading labels used; the old count fields are unchanged.
  const manifest1 = {
    changedFiles: [{ path: 'ev-a.txt', status: 'added' }],
    changedFilesOmitted: 0,
    diffFilesShown: ['ev-a.txt'],
    diffFilesOmitted: 0,
  };
  const manifest3 = {
    changedFiles: [
      { path: 'ev-a.txt', status: 'added' },
      { path: 'tracked.py', status: 'modified' },
    ],
    changedFilesOmitted: 0,
    diffFilesShown: ['tracked.py', 'ev-a.txt'],
    diffFilesOmitted: 0,
  };
  assert.deepEqual(checks[0].evidence, {
    changes: 1,
    failure: false,
    diff: hasGit,
    output: false,
    chars: checks[0].evidence.chars,
    ...(hasGit ? manifest1 : {}),
  });
  assert.deepEqual(checks[1].evidence, {
    changes: 0,
    failure: true,
    diff: hasGit,
    output: false,
    commands: 1,
    chars: checks[1].evidence.chars,
    ...(hasGit ? { ...manifest1, failureLabel: 'plain' } : {}),
  });
  assert.deepEqual(checks[2].evidence, {
    changes: 0,
    failure: true,
    diff: hasGit,
    output: false,
    commands: 2,
    chars: checks[2].evidence.chars,
    ...(hasGit ? { ...manifest3, failureLabel: 'plain' } : {}),
  });
  assert.deepEqual(checks[3].evidence, {
    changes: 0,
    failure: false,
    diff: hasGit,
    output: true,
    commands: 3,
    chars: checks[3].evidence.chars,
    ...(hasGit ? { ...manifest3, outputLabel: 'plain' } : {}),
  });
  assert.equal(checks[4].final, true, 'the last check is marked as the completion gate');
  assert.deepEqual(checks[4].evidence, {
    changes: 0,
    failure: false,
    diff: hasGit,
    output: true,
    commands: 3,
    chars: checks[4].evidence.chars,
    ...(hasGit ? { ...manifest3, outputLabel: 'plain' } : {}),
  });
  assert.ok(
    checks[4].digest.includes('FINAL ANSWER REVIEW'),
    'the gate record keeps the final answer review digest',
  );
  assert.ok(checks[0].evidence.chars > 0, 'record carries the evidence size');
  assert.ok(
    !checks[0].digest.includes('FILE CHANGES SINCE YOUR LAST CHECK'),
    'record digest omits the live evidence',
  );
  assert.ok(
    !checks[1].digest.includes('LAST FAILED TOOL OUTPUT'),
    'record digest omits the live failure',
  );
  assert.ok(
    !checks[3].digest.includes('LAST COMMAND OUTPUT'),
    'record digest omits the live output',
  );

  console.log('philosopher evidence: per-check edits, failure, command output and real diff reach checks, not the record');
} finally {
  stub.kill();
}
