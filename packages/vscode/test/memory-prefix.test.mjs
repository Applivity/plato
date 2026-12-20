/**
 * 2026-12-19: Short -> Full mid-conversation uses core's short-prefix helper.
 *
 * Proves:
 *   - earlier short turns replay to the model in short form, then the new turn
 *     runs in Full results;
 *   - the stored raw history begins with that short prefix plus the raw turns
 *     from the switch onward;
 *   - a later turn replays the raw tool result exactly.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ROOT,
  STATE,
  posts,
  readStubLog,
  setScript,
  settings,
  startHost,
  waitPost,
} from './host-harness.mjs';

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));

settings['plato.orchestration'] = 'solo';
delete settings['plato.memory.mode'];

const MARKER = 'PREFIX_RAW_MARKER_4b8e';
const BIG = 'X'.repeat(3000) + MARKER + 'Y'.repeat(2000);
const { writeFileSync } = await import('node:fs');
writeFileSync(join(ROOT, 'depth.txt'), BIG, 'utf8');

async function waitFor(predicate, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what);
    await settle(25);
  }
}

async function ask(host, text, answer) {
  await setScript([{ text: answer }], []);
  const from = posts.length;
  host.receive({ type: 'ask', text });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run ' + text,
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();
  return from;
}

let failure = null;
try {
  const host = await startHost();
  await ask(host, 'First short question.', 'First short answer.');
  await ask(host, 'Second short question.', 'Second short answer.');

  const from = posts.length;
  host.receive({ type: 'set-memory-mode', value: 'full' });
  const notice = await waitPost(
    (m) => m.type === 'notice',
    'switch notice',
    from,
  );
  assert.equal(
    notice.text,
    'Full results from your next message on. Earlier messages stay short notes.',
  );

  // The first full turn sends the earlier conversation as a short prefix.
  await ask(host, 'Third full question.', 'Third full answer.');
  const req1 = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(req1, 'the first full run reached the model');
  assert.ok(req1.userTexts.includes('First short question.'), 'earlier short user turn replayed');
  assert.ok(req1.userTexts.includes('Second short question.'), 'second earlier short turn replayed');
  assert.ok(req1.userTexts.includes('Third full question.'), 'new full turn sent');
  assert.ok(req1.messages >= 6, 'assistant and user short turns are part of the prefix');

  const rawKey = Object.keys(readState()).find((k) => /^plato\.chat\..+\.raw$/.test(k));
  assert.ok(rawKey, 'the full turn saved raw history');
  const raw1 = readState()[rawKey];
  const rawText = JSON.stringify(raw1);
  assert.ok(rawText.includes('First short question.'), 'raw prefix keeps the first user turn');
  assert.ok(rawText.includes('First short answer.'), 'raw prefix keeps the first assistant turn');
  assert.ok(rawText.includes('Second short answer.'), 'raw prefix keeps the second assistant turn');
  assert.ok(rawText.includes('Third full answer.'), 'raw history includes the new full turn');

  // A tool run in full mode, then another turn replays its raw result.
  await setScript(
    [
      { calls: [{ tool: 'read_file', args: { path: 'depth.txt' } }] },
      { text: 'Read depth.' },
    ],
    [],
  );
  const runFrom = posts.length;
  host.receive({ type: 'ask', text: 'Read depth.txt.' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'tool run',
    runFrom,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();
  assert.ok(JSON.stringify(readState()[rawKey]).includes(MARKER), 'raw tool result saved');

  await ask(host, 'What did depth.txt contain?', 'The marker.');
  const req2 = (await readStubLog()).log.find((e) => e.toolsOffered > 0);
  assert.ok(
    req2.toolResults.some((r) => r.head.includes(MARKER)),
    'a later full turn replays the raw prefix tool result',
  );

  console.log('plato memory prefix: checks passed');
} catch (e) {
  failure = e;
  console.error(e);
}
if (failure) process.exit(1);
process.exit(0);
