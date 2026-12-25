/**
 * Observer hardening D (2026-12-26): in a team, every philosopher sees the
 * guidance sent so far in the run by ALL philosophers, with the author's name
 * — not only its own. The VS Code host keeps one shared array per run and
 * passes the same array to every observer agent.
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

const FROM_ARISTOTLE = 'Check the boundary case before you finish.';
const FROM_PYTHAGORAS = 'The second note is still unread.';

async function runToDone(host, from, label) {
  let cursor = from;
  for (;;) {
    const m = await waitPost(
      (p) => p.type === 'approval' || p.type === 'done' || p.type === 'error',
      label,
      cursor,
      30_000,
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
  writeFileSync(join(ROOT, 'sh-note1.txt'), 'one\n', 'utf8');
  writeFileSync(join(ROOT, 'sh-note2.txt'), 'two\n', 'utf8');
  settings['plato.orchestration'] = 'academy';
  writeFileSync(
    join(PLATO_HOME, 'ACADEMY.yaml'),
    [
      'academy:',
      '  name: Shared Council',
      'members:',
      '  - name: Aristotle',
      '    kind: philosopher',
      '    persona: aristotle',
      '    model: stub:stub-model',
      '    color: violet',
      '    guidance: true',
      '    pause: false',
      '    cancel: false',
      '    maxInterventions: 5',
      '  - name: Pythagoras',
      '    kind: philosopher',
      '    persona: pythagoras',
      '    model: stub:stub-model',
      '    color: teal',
      '    guidance: true',
      '    pause: false',
      '    cancel: false',
      '    maxInterventions: 5',
      '',
    ].join('\n'),
    'utf8',
  );
  const host = await startHost();
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'sh-note1.txt' } }] },
      { calls: [{ tool: 'read_file', args: { path: 'sh-note2.txt' } }] },
      { text: 'Done.' },
    ],
    [
      { action: 'guidance', message: FROM_ARISTOTLE }, // Aristotle, live check 1
      { action: 'noop' }, // Pythagoras, live check 1
      { action: 'noop' }, // Aristotle, live check 2
      { action: 'guidance', message: FROM_PYTHAGORAS }, // Pythagoras, live check 2
      { action: 'noop' }, // final reviews
      { action: 'noop' },
      { action: 'noop' },
      { action: 'noop' },
    ],
  );
  const logFrom = (await readStubLog()).log.length;
  const mark = posts.length;
  host.receive({ type: 'ask', text: 'Read the two notes with the council watching.' });
  const done = await runToDone(host, mark, 'the shared-guidance run to finish');
  assert.equal(done.type, 'done', `run failed: ${String(done.text || '')}`);

  const calls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.ok(calls.length >= 4, 'both philosophers checked both turns');

  // The first checks ran before any guidance existed.
  assert.ok(
    calls.slice(0, 2).every((text) => !text.includes('GUIDANCE SENT SO FAR')),
    'no shared history before any guidance was sent',
  );
  // On the second turn both philosophers see Aristotle's guidance with its
  // author — including Pythagoras, who did not send it.
  const second = calls.slice(2);
  assert.ok(
    second.every(
      (text) =>
        text.includes('GUIDANCE SENT SO FAR IN THIS RUN (all philosophers):') &&
        text.includes(`- Aristotle: ${FROM_ARISTOTLE}`),
    ),
    'every later check sees the other philosopher\'s guidance with its author, including Pythagoras',
  );
  // And the guidance Pythagoras sent later joins the same shared history.
  const finalCalls = calls.slice(-2);
  assert.ok(
    finalCalls.every(
      (text) =>
        text.includes(`- Aristotle: ${FROM_ARISTOTLE}`) &&
        text.includes(`- Pythagoras: ${FROM_PYTHAGORAS}`),
    ),
    'later checks see both philosophers\' guidance with their authors',
  );

  console.log('shared guidance: every philosopher sees the run\'s guidance with its author');
} finally {
  stub.kill();
}
