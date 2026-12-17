/**
 * D49he (2026-12-16): a follow-up in a conversation that has NOT folded yet
 * carries the earlier messages to the philosopher.
 *
 * Before this, the worker received the whole chat history from the second
 * message onward while a fresh philosopher saw only the newest message. This
 * runs two asks in one Duo conversation against the scripted model and reads
 * the digests the stub was actually sent.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PLATO_HOME,
  ROOT,
  posts,
  readRuns,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

async function waitFor(predicate, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

try {
  writeFileSync(join(ROOT, 'recap-note.txt'), 'x\n', 'utf8');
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
      { calls: [{ tool: 'read_file', args: { path: 'recap-note.txt' } }] },
      { text: 'Done first.' },
      { calls: [{ tool: 'read_file', args: { path: 'recap-note.txt' } }] },
      { text: 'Done second.' },
    ],
    [],
  );
  const logFrom = (await readStubLog()).log.length;

  const mark1 = posts.length;
  host.receive({ type: 'ask', text: 'Add one.txt.' });
  await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the first run to finish',
    mark1,
    30_000,
  );
  await waitFor(async () => {
    const log = (await readStubLog()).log.slice(logFrom);
    return log.filter((e) => e.consumedStep === 'observer').length >= 1;
  }, 'the first philosopher check');

  const mark2 = posts.length;
  host.receive({ type: 'ask', text: 'Now change it.' });
  await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the second run to finish',
    mark2,
    30_000,
  );
  await waitFor(async () => {
    const log = (await readStubLog()).log.slice(logFrom);
    return log.filter((e) => e.consumedStep === 'observer').length >= 2;
  }, 'the second philosopher check');

  const observerCalls = (await readStubLog()).log
    .slice(logFrom)
    .filter((e) => e.consumedStep === 'observer')
    .map((e) => e.userTexts.join('\n'));
  assert.equal(observerCalls.length, 4, 'one live check and one completion-gate check per run');
  assert.ok(
    !observerCalls[0].includes('EARLIER CONVERSATION') &&
      !observerCalls[1].includes('EARLIER CONVERSATION'),
    'no check in the first run has an earlier conversation',
  );
  const followUp = observerCalls[2];
  assert.ok(
    followUp.includes('EARLIER CONVERSATION:'),
    'the follow-up carries an earlier-conversation recap',
  );
  assert.ok(
    observerCalls[3].includes('EARLIER CONVERSATION:'),
    'the follow-up completion gate also carries the recap',
  );
  assert.ok(
    followUp.includes('User: Add one.txt.') &&
      followUp.includes('Plato: Done first.'),
    'the recap names the earlier request and reply',
  );
  const recapBlock = followUp.slice(
    followUp.indexOf('EARLIER CONVERSATION:'),
    followUp.indexOf('[tool]') >= 0
      ? followUp.indexOf('[tool]')
      : undefined,
  );
  assert.ok(
    !recapBlock.includes('Now change it.'),
    'the recap carries only what came before the current message',
  );

  const records = readRuns();
  assert.equal(records.length, 2, 'two run records written');
  const firstChecks = records[0].events.filter((e) => e.type === 'observer-check');
  const secondChecks = records[1].events.filter((e) => e.type === 'observer-check');
  assert.ok(
    firstChecks.every((c) => !c.digest.includes('EARLIER CONVERSATION')),
    'the first record has no recap',
  );
  assert.ok(
    secondChecks.some((c) => c.digest === observerCalls[2]),
    'the second record keeps the exact recap-bearing digest',
  );
  assert.equal(
    secondChecks.filter((c) => c.final === true).length,
    1,
    'the second record marks its completion-gate check',
  );

  console.log('philosopher recap: an unfurled follow-up carries the conversation');
} finally {
  stub.kill();
}
