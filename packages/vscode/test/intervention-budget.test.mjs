/**
 * Each philosopher is bounded by its own budget (2026-12-01, founder-directed).
 *
 * The host used to hold a shared cap of five interventions per run ACROSS
 * members (D31d): a council of two could steer five times in total, so one
 * philosopher who had been quiet still lost its turns once the other had
 * spoken. That cap is gone. `ObserverAgent.exhausted` — this philosopher's
 * own `maxInterventions` — is the only bound, and it is counted per member.
 *
 * Two witnesses, each of which fails on the shared-cap build:
 *
 *   1. ONE philosopher with a budget of 99, guidance on every turn, seven
 *      turns → seven guidance notices, seven interventions, and one final
 *      check at the completion gate (the scripted philosopher has nothing
 *      left to say there). The run is not stopped by any count: the shared
 *      cap used to stop it at five. Live checks now run at the turn boundary
 *      before the next worker turn, so the seventh guidance is already in the
 *      final-answer request instead of racing it.
 *   2. TWO philosophers with a budget of two each, guidance on every turn →
 *      each exactly two checks and two guidance notices, four in total. On
 *      the shared cap the pair takes a third turn together (six), because
 *      four < 5 when that turn starts.
 *
 * Against this package's compiled host and the field harness's scripted model.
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

/**
 * A read-only turn, so no approval card can park the run. Each turn reads a
 * DIFFERENT file: the same call returning the same bytes is the repetition
 * guard's business, and this test is about the philosopher budget.
 */
const read = (n) => ({
  calls: [{ tool: 'read_file', args: { path: `note${n}.txt` } }],
});

/** The scripted philosopher steers on every turn it is consulted. */
const steering = (n, message) =>
  Array.from({ length: n }, () => ({ action: 'guidance', message }));

/** Guidance lines this run drew, by speaker. */
function guidanceBy(start) {
  const counts = {};
  for (const [i, m] of posts.entries()) {
    if (i < start || m.type !== 'notice') continue;
    const match = /^\[(.+)\] guidance: /.exec(String(m.text));
    if (match !== null) {
      counts[match[1]] = (counts[match[1]] ?? 0) + 1;
    }
  }
  return counts;
}

/** How many times the scripted model was asked to decide, since `from`. */
async function observerCalls(from) {
  const log = (await readStubLog()).log;
  return log.slice(from).filter((e) => e.consumedStep === 'observer').length;
}

let failure = null;
try {
  for (let n = 1; n <= 7; n += 1) {
    writeFileSync(join(ROOT, `note${n}.txt`), `note ${n}\n`, 'utf8');
  }

  /* ================================================================ */
  /* 1. One philosopher, its own budget of 99, seven turns.           */
  /* ================================================================ */
  {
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
        '  maxInterventions: 99',
        '',
      ].join('\n'),
      'utf8',
    );
    const host = await startHost();
    // Seven tool turns, then the answer the seventh guidance earns another
    // turn after, then the closing answer. Turns 2..9 consult the
    // philosopher; the last consultation finds its script spent.
    await setScript(
      [
        ...Array.from({ length: 7 }, (_, n) => read(n + 1)),
        { text: 'Done.' },
        { text: 'Done again.' },
      ],
      steering(7, 'Keep the change small.'),
    );
    const mark = posts.length;
    const logFrom = (await readStubLog()).log.length;
    host.receive({ type: 'ask', text: 'Read note.txt, then read it again.' });
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'the seven-turn run to finish',
      mark,
      90_000,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(
      done.text?.obs,
      'observer 8 checks · 7 interventions · 160 tok',
      'the philosopher is consulted on every turn and at the completion gate',
    );
    assert.deepEqual(
      guidanceBy(mark),
      { Aristotle: 7 },
      'and every one of its answers reaches the chat',
    );
    assert.equal(
      await observerCalls(logFrom),
      8,
      'the model was asked eight times, not five; the last is the completion-gate no-op',
    );
    await host.panel().disposeAsync();
  }

  /* ================================================================ */
  /* 2. Two philosophers, two each, no shared pool.                   */
  /* ================================================================ */
  {
    settings['plato.orchestration'] = 'academy';
    writeFileSync(
      join(PLATO_HOME, 'ACADEMY.yaml'),
      [
        'academy:',
        '  name: Budget Council',
        'members:',
        '  - name: Aristotle',
        '    kind: philosopher',
        '    persona: aristotle',
        '    model: stub:stub-model',
        '    color: violet',
        '    guidance: true',
        '    pause: false',
        '    cancel: false',
        '    maxInterventions: 2',
        '  - name: Pythagoras',
        '    kind: philosopher',
        '    persona: pythagoras',
        '    model: stub:stub-model',
        '    color: teal',
        '    guidance: true',
        '    pause: false',
        '    cancel: false',
        '    maxInterventions: 2',
        '',
      ].join('\n'),
      'utf8',
    );
    const host = await startHost();
    // Six tool turns and a closing reply: turns 2..7 are consultation points.
    // The shared-cap build takes its extra turn at turn 5.
    await setScript(
      [...Array.from({ length: 6 }, (_, n) => read(n + 1)), { text: 'Done.' }],
      steering(10, 'Check the target file.'),
    );
    const mark = posts.length;
    const logFrom = (await readStubLog()).log.length;
    host.receive({ type: 'ask', text: 'Read note.txt with the council watching.' });
    const done = await waitPost(
      (m) => m.type === 'done' || m.type === 'error',
      'the two-philosopher run to finish',
      mark,
      90_000,
    );
    assert.equal(done.type, 'done', JSON.stringify(done));
    // Observer hardening A (2026-12-26): live checks still stop at each
    // philosopher's own cap of two, but the final-answer review is exempt
    // and may send one guidance beyond the cap. The two final reviews send
    // their one beyond-cap guidance each (2 + 1 per philosopher), then the
    // next final reviews are checked and return no intervention.
    assert.equal(
      done.text?.obs,
      'observers 8 checks · 6 interventions · 160 tok',
      'live checks stop at each philosopher’s own two; a final review may add one',
    );
    assert.deepEqual(
      guidanceBy(mark),
      { Aristotle: 3, Pythagoras: 3 },
      'each speaks its own two live guidance plus one beyond the cap from the final review',
    );
    assert.equal(
      await observerCalls(logFrom),
      8,
      'six live decisions and four final-review decisions in all',
    );
    // The chat draws a line per answer, all six of them.
    const spoken = posts.filter(
      (m, i) =>
        i >= mark && m.type === 'notice' && /\] guidance: /.test(String(m.text)),
    );
    assert.equal(spoken.length, 6, 'six guidance rows on screen');
    // The non-final checks keep the cap: each philosopher guided exactly
    // twice from live checks.
    const checks = readRuns()
      .at(-1)
      .events.filter((e) => e.type === 'observer-check');
    for (const name of ['Aristotle', 'Pythagoras']) {
      const live = checks.filter(
        (e) => e.name === name && e.final !== true && e.action === 'guidance',
      );
      assert.equal(live.length, 2, `${name} guides twice from live checks and no more`);
    }
    await host.panel().disposeAsync();
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
