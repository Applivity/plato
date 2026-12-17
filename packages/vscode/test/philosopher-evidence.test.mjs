/**
 * D49hg (2026-12-17): a philosopher sees bounded edit and failure evidence,
 * and the run record keeps only safe counts.
 *
 * This runs a real Duo chat against the scripted model: the worker writes a
 * file, runs a failing shell command, then answers. The stub's observer
 * requests must carry the edit excerpt and the failure tail; the run record
 * must omit both raw texts and keep the evidence stats.
 */
import assert from 'node:assert/strict';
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

try {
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
      {
        calls: [
          {
            tool: 'shell',
            args: { command: `node -e "console.error('FAILURE_OUTPUT_'+'49hg');process.exit(1)"` },
          },
        ],
      },
      { text: 'Done.' },
    ],
    [],
  );
  const logFrom = (await readStubLog()).log.length;
  host.receive({ type: 'ask', text: 'Write the file, then run the failing command.' });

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
  assert.equal(observerCalls.length, 2, 'two checks ran');
  const last = observerCalls[observerCalls.length - 1];
  assert.match(last, /RECENT FILE CHANGES \(truncated\):/, 'edit evidence is sent');
  assert.ok(last.includes(SECRET_EDIT), 'the edit excerpt reaches the philosopher');
  assert.match(last, /LAST FAILED TOOL OUTPUT \(truncated\):/, 'failure evidence is sent');
  assert.ok(last.includes(FAILURE_OUTPUT), 'the failure tail reaches the philosopher');

  const records = readRuns();
  assert.equal(records.length, 1, 'one run record written');
  const raw = readFileSync(join(RUNS_DIR, records[0].file), 'utf8');
  assert.ok(!raw.includes(SECRET_EDIT), 'raw edit text is not written to the run record');
  assert.ok(!raw.includes(FAILURE_OUTPUT), 'raw failure output is not written to the run record');
  const checks = records[0].events.filter((e) => e.type === 'observer-check');
  assert.equal(checks.length, 2, 'one record per check');
  for (const check of checks) {
    assert.equal(typeof check.digest, 'string');
    assert.match(check.digest, /\[tool\] write_file ev-a\.txt done/, 'digest keeps the tool event');
  }
  const lastCheck = checks[checks.length - 1];
  assert.deepEqual(lastCheck.evidence, {
    changes: 1,
    failure: true,
    chars: lastCheck.evidence.chars,
  });
  assert.ok(lastCheck.evidence.chars > 0, 'record carries the evidence size');
  assert.ok(!lastCheck.digest.includes('RECENT FILE CHANGES'), 'record digest omits the live evidence');
  assert.ok(!lastCheck.digest.includes('LAST FAILED TOOL OUTPUT'), 'record digest omits the live failure');

  console.log('philosopher evidence: bounded edit and failure text reaches checks, not the record');
} finally {
  stub.kill();
}
