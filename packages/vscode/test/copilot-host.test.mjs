/**
 * GitHub Copilot in a host without vscode.lm (2026-12-11, D49gy).
 *
 * The Visual Studio shim has no Language Model API. The settings payload must
 * say so, Connect must refuse with a plain sentence instead of doing nothing,
 * and a hand-written Copilot connection must fail with a sentence, not a crash.
 * The signed-in path is proved by the provider unit tests and the installed
 * window capture; this proves the host's guard rails.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  posts,
  requests,
  RUNS_DIR,
  setScript,
  settings,
  startCopilotHost,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';
import { fireSessionChange, resetFake } from './fake-lm-vscode.mjs';

try {
  /* ------------------------------------ the payload names the host limitation */
  const host = await startHost();

  const from = posts.length;
  host.receive({ type: 'openSettings' });
  const payload = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined,
    'the settings payload with copilot state',
    from,
  );
  const restore = posts.find((m) => m.type === 'restore');
  assert.equal(
    restore.copilotAvailable,
    false,
    'the VS host never offers the Copilot route in the empty state',
  );
  assert.equal(payload.copilot.experimental, true, 'the payload carries the Experimental label');
  assert.equal(payload.copilot.hostAvailable, false, 'the shim has no vscode.lm');
  assert.equal(
    payload.copilot.status,
    'signed-out',
    'the derived status is the only state the page renders',
  );
  assert.equal(payload.copilot.connected, false);
  assert.equal(payload.copilot.waiting, false, 'no poll is in flight in a quiet host');
  assert.deepEqual(
    payload.copilot.extension,
    { present: false, active: false },
    'a host without the extension APIs reports no Copilot Chat',
  );

  /* ------------------------- a stored Copilot connection runs and fails plainly */
  await setScript([{ text: 'never reached' }]);
  const configured = await startHost({
    settings: {
      ...settings,
      'plato.connections': [{ id: 'copilot', kind: 'copilot', models: ['a-model'] }],
      'plato.model': 'copilot:a-model',
    },
  });
  assert.ok(configured !== undefined);

  // Its card is Ready without a key: the payload must not say "No key".
  const cardFrom = posts.length;
  configured.receive({ type: 'openSettings' });
  const withConn = await waitPost(
    (m) =>
      m.type === 'settings' &&
      Array.isArray(m.connections) &&
      m.copilot !== undefined,
    'the settings payload with copilot state',
    cardFrom,
  );
  // 2026-12-11 (founder): the count is dynamic. A stored Copilot connection
  // that cannot be used (no session, no models here) is not counted or listed.
  assert.equal(
    withConn.connections.some((c) => c.kind === 'copilot'),
    false,
    'an unusable Copilot connection is not listed, so the count stays honest',
  );
  // 2026-12-11: a stored connection ALONE is never "connected". Models are the
  // primary truth, so this host — which can list none — reports the truth.
  assert.equal(
    withConn.copilot.connected,
    false,
    'a stored Copilot connection without models does not render connected',
  );
  assert.equal(
    withConn.copilot.status,
    'signed-out',
    'the derived status says signed out, not a contradictory pair',
  );
  assert.equal(
    withConn.copilot.githubSignedIn,
    false,
    'a host with no authentication API reports no GitHub session',
  );

  const runFrom = posts.length;
  configured.receive({ type: 'ask', text: 'Hello from a Copilot connection.' });
  const end = await waitPost(
    (m) =>
      (m.type === 'error' || m.type === 'done') &&
      String(m.text ?? m.note ?? '').match(/not available in this host/),
    'a plain sentence for the missing Language Model API',
    runFrom,
  );
  assert.ok(end !== undefined);

  /* ------------------- the key command never offers a Copilot connection a key */
  const uiFrom = requests.length;
  await configured.execute('plato.setApiKey');
  await new Promise((resolve) => setTimeout(resolve, 200));
  const ui = requests.slice(uiFrom);
  assert.equal(
    ui.some((r) => r.method === 'ui.inputBox'),
    false,
    'Copilot is never asked for an API key',
  );
  assert.ok(
    ui.some(
      (r) => r.method === 'ui.message' &&
        String(JSON.stringify(r.params)).includes('No providers connected yet'),
    ),
    'with only Copilot configured, the key command says there is nothing to key',
  );

  /* ------------------------------------- Sign in is answered in plain words */
  const signinFrom = posts.length;
  host.receive({ type: 'settings-copilot-signin' });
  const signin = await waitPost(
    (m) => m.type === 'settings' && m.flashError === true,
    'the sign-in outcome flash',
    signinFrom,
  );
  assert.match(
    String(signin.flash),
    /sign-in is not available in this host/,
    'a host with no GitHub authentication says so instead of doing nothing',
  );

  /* ----------------------------- Check again is answered in plain words too */
  const recheckFrom = posts.length;
  host.receive({ type: 'settings-copilot-recheck' });
  const recheck = await waitPost(
    (m) => m.type === 'settings' && m.flashError === true,
    'the re-check outcome flash',
    recheckFrom,
  );
  assert.match(
    String(recheck.flash),
    /available only in VS Code/,
    'Check again names a host without the Language Model API',
  );

  /* -------------------- a Copilot run never displays a price (D49gy) */
  mkdirSync(RUNS_DIR, { recursive: true });
  const copilotFile = '2026-12-11T00-00-00-000Z-copilotrun.jsonl';
  writeFileSync(
    join(RUNS_DIR, copilotFile),
    [
      JSON.stringify({ kind: 'header', schemaVersion: 1, runId: 'copilotrun', startedAt: '2026-12-11T00:00:00.000Z', task: 'Token task', root: '/tmp', mode: 'edit' }),
      JSON.stringify({ type: 'run-started', runId: 'copilotrun', task: 'Token task', model: 'copilot:gpt-4o-mini', mode: 'edit' }),
      JSON.stringify({ type: 'usage', runId: 'copilotrun', turn: 1, inputTokens: 10, outputTokens: 2, costUsd: 0.0008 }),
      JSON.stringify({ type: 'run-completed', runId: 'copilotrun', reason: 'done', turns: 1, inputTokens: 10, outputTokens: 2, costUsd: 0.0008 }),
    ].join('\n') + '\n',
  );
  const keyedFile = '2026-12-11T00-00-00-001Z-keyedrun.jsonl';
  writeFileSync(
    join(RUNS_DIR, keyedFile),
    [
      JSON.stringify({ kind: 'header', schemaVersion: 1, runId: 'keyedrun', startedAt: '2026-12-11T00:00:01.000Z', task: 'Keyed task', root: '/tmp', mode: 'edit' }),
      JSON.stringify({ type: 'run-started', runId: 'keyedrun', task: 'Keyed task', model: 'stub:stub-model', mode: 'edit' }),
      JSON.stringify({ type: 'run-completed', runId: 'keyedrun', reason: 'done', turns: 1, inputTokens: 10, outputTokens: 2, costUsd: 0.002 }),
    ].join('\n') + '\n',
  );

  const histFrom = posts.length;
  host.receive({ type: 'openHistory' });
  const history = await waitPost(
    (m) => m.type === 'history' && Array.isArray(m.runs),
    'the history payload',
    histFrom,
  );
  const copilotRun = history.runs.find((r) => r.file === copilotFile);
  const keyedRun = history.runs.find((r) => r.file === keyedFile);
  assert.equal(copilotRun.costUsd, 0, 'a Copilot run shows no price in History');
  assert.equal(keyedRun.costUsd, 0.002, 'a keyed run keeps its price');

  const detailFrom = posts.length;
  host.receive({ type: 'openRun', file: copilotFile });
  const detail = await waitPost(
    (m) => m.type === 'run' && m.file === copilotFile,
    'the run detail',
    detailFrom,
  );
  assert.equal(
    detail.events.some((e) => 'costUsd' in e),
    false,
    'a Copilot run detail carries no price field at all',
  );
  assert.ok(
    detail.events.some((e) => e.type === 'run-started' && e.model === 'copilot:gpt-4o-mini'),
    'the run detail still says which model served it',
  );

  /* ------- the offer list is the validated set, in the card AND the composer */

  // 2026-12-11 (second round): the founder still saw `auto` in the composer.
  // The stored connection carried it and only the choice was rewritten. This
  // host runs the real extension against a fake Copilot with the exact stored
  // state; every unknown model is validated once, then the connection (and so
  // the composer) is rebuilt from the offered set.
  resetFake({
    models: [
      {
        id: 'auto',
        script: [{ kind: 'plainError', message: 'Auto mode needs a prompt or a command to route a request.' }],
      },
      { id: 'gpt-4o-mini', script: [{ kind: 'text', text: 'OK' }] },
    ],
  });
  const cop = await startCopilotHost({
    settings: {
      ...settings,
      'plato.connections': [
        {
          id: 'copilot',
          kind: 'copilot',
          models: ['auto', 'gpt-4o-mini'],
          allModels: ['auto', 'gpt-4o-mini'],
        },
      ],
      'plato.model': 'copilot:auto',
    },
  });

  const listFrom = posts.length;
  cop.receive({ type: 'openSettings' });
  const card = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined && m.copilot.status === 'ready',
    'the Copilot settings payload after validation',
    listFrom,
  );
  assert.deepEqual(
    globalThis.__lmFake.requests.map((r) => r.model),
    ['auto', 'gpt-4o-mini'],
    'the pass tried every unknown model exactly once',
  );
  assert.deepEqual(
    card.copilot.models.map((m) => m.id),
    ['gpt-4o-mini'],
    'the card offers only the validated model',
  );
  assert.ok(
    card.copilot.excluded.some(
      (x) => x.id === 'auto' && /Auto mode needs a prompt or a command/.test(String(x.reason)),
    ),
    "the excluded list names auto with the platform's own sentence",
  );
  const values = card.modelItems.map((it) => it.value);
  assert.equal(values.includes('copilot:auto'), false, 'the composer never offers auto after sync');
  assert.ok(values.includes('copilot:gpt-4o-mini'), 'the composer offers the validated model');
  assert.deepEqual(
    values.filter((v) => String(v).startsWith('copilot:')).map((v) => String(v).slice('copilot:'.length)),
    card.copilot.models.map((m) => m.id),
    'the composer lists exactly the offered models, in the same order',
  );
  assert.equal(card.defaultModel, 'copilot:gpt-4o-mini', 'the stale selection moved');
  const conn = card.connections.find((c) => c.kind === 'copilot');
  assert.deepEqual(conn.models, ['gpt-4o-mini'], 'the stored connection was rewritten from the offered set');

  // A model Copilot ADDS is validated by the same pass and offered.
  globalThis.__lmFake.models.push({ id: 'luna', script: [{ kind: 'text', text: 'OK' }] });
  const addFrom = posts.length;
  for (const listener of globalThis.__lmFake.modelListeners ?? []) listener();
  const added = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      Array.isArray(m.copilot.models) && m.copilot.models.some((x) => x.id === 'luna'),
    'the added model validated and offered',
    addFrom,
  );
  assert.ok(added.modelItems.some((it) => it.value === 'copilot:luna'), 'and the composer offers it');

  // A model Copilot REMOVES leaves the card and the composer.
  globalThis.__lmFake.models = globalThis.__lmFake.models.filter((m) => m.id !== 'luna');
  const removeFrom = posts.length;
  for (const listener of globalThis.__lmFake.modelListeners ?? []) listener();
  const removed = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      Array.isArray(m.copilot.models) && m.copilot.models.length === 1 &&
      m.copilot.models[0].id === 'gpt-4o-mini' &&
      !m.modelItems.some((it) => it.value === 'copilot:luna'),
    'the removed model dropped from both lists',
    removeFrom,
  );
  assert.ok(removed, 'the removed model left the card and the composer');

  // 2026-12-11 (founder, paid account): signing out of GitHub in VS Code must
  // reach the card. VS Code fires the session event, but Copilot keeps listing
  // its models until a reload. The session read is ABSENT — a definite answer —
  // so it is authoritative: the connection and the cached list go, and the
  // card reads Signed out over the stale list.
  const stillListed = globalThis.__lmFake.models.map((m) => m.id);
  assert.ok(stillListed.includes('gpt-4o-mini'), 'the fake still lists a stale model, as Copilot does');
  globalThis.__lmFake.authMode = 'cancel';
  const outFrom = posts.length;
  fireSessionChange();
  const out = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined && m.copilot.status === 'signed-out',
    'the signed-out payload after the session event',
    outFrom,
  );
  assert.equal(
    out.connections.some((c) => c.kind === 'copilot'),
    false,
    'the stored Copilot connection is removed',
  );
  assert.equal(out.connections.length, 0, 'the providers count decrements');
  assert.deepEqual(out.copilot.models, [], 'the cached model list is cleared from the card');
  assert.equal(out.copilot.connected, false);
  assert.equal(
    out.modelItems.some((it) => String(it.value).startsWith('copilot:')),
    false,
    'the composer drops every Copilot model',
  );

  // A later model event with the session still absent keeps it signed out.
  const againFrom = posts.length;
  for (const listener of globalThis.__lmFake.modelListeners ?? []) listener();
  const stillOut = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined && m.copilot.status === 'signed-out',
    'still signed out after a stale model event',
    againFrom,
  );
  assert.deepEqual(stillOut.copilot.models, [], 'a stale model event resurrects nothing');

  // An UNKNOWN lookup is not absent: models still win over a failed read.
  globalThis.__lmFake.authMode = 'throw';
  const unknownFrom = posts.length;
  for (const listener of globalThis.__lmFake.modelListeners ?? []) listener();
  const unknownReady = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'ready' && m.copilot.models.length === 1,
    'ready again once models exist and the lookup is only unknown',
    unknownFrom,
  );
  assert.ok(unknownReady, 'models beat unknown, so the card returns to ready');

  console.log('copilot host: 39 checks passed');
} finally {
  stub.kill();
}
