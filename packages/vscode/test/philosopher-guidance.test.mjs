/**
 * D49hh (2026-12-17): a philosopher's own previous guidance reaches its next
 * check, so a stateless check can see it already asked and not repeat the
 * same point (five to seven repeats in the SWE-bench pilot).
 */
import assert from 'node:assert/strict';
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

const GUIDANCE = 'Verify the change before finishing.';

try {
  writeFileSync(join(ROOT, 'g-note1.txt'), 'one\n', 'utf8');
  writeFileSync(join(ROOT, 'g-note2.txt'), 'two\n', 'utf8');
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
        text: 'I will read the first note.',
        calls: [{ tool: 'read_file', args: { path: 'g-note1.txt' } }],
      },
      {
        text: 'I will read the second note.',
        calls: [{ tool: 'read_file', args: { path: 'g-note2.txt' } }],
      },
      { text: 'Done.' },
    ],
    [{ action: 'guidance', message: GUIDANCE }, { action: 'noop' }, { action: 'noop' }],
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read the two notes.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the guidance run to finish',
    mark,
    30_000,
  );
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const calls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(calls.length >= 2, 'the philosopher is checked more than once');
  assert.match(calls[0], /TASK: Read the two notes\./, 'the first check has the normal digest');
  assert.ok(
    !calls[0].includes('YOUR PREVIOUS GUIDANCE'),
    'the first check has no previous guidance',
  );
  assert.ok(
    calls[1].includes(`YOUR PREVIOUS GUIDANCE: ${GUIDANCE}`),
    'the next check sees the guidance this philosopher already sent',
  );
  assert.ok(
    calls[1].includes('I will read the second note.'),
    'the next check sees the reply from the current turn',
  );
  assert.ok(
    !calls[1].includes('I will read the first note.'),
    'the next check does not accumulate an earlier turn reply',
  );
  assert.ok(
    posts.some((m) => m.type === 'notice' && String(m.text).includes(`guidance: ${GUIDANCE}`)),
    'the guidance reached the chat',
  );

  console.log('philosopher guidance: the previous nudge is carried into the next digest');
} finally {
  stub.kill();
}
