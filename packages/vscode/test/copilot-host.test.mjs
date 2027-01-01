/**
 * GitHub Copilot in a host without vscode.lm (2026-12-11, D49gy).
 *
 * 2026-12-15: the Visual Studio shim gained `vscode.lm` for the Copilot
 * prototype, so this guard-rail test runs against a test-only copy of that
 * shim with `lm` removed (`no-lm-shim.ts`). The settings payload must say the
 * API is missing, Connect must refuse with a plain sentence instead of doing
 * nothing, and a hand-written Copilot connection must fail with a sentence,
 * not a crash. The signed-in path is proved by the provider unit tests and the
 * installed window capture; this proves the host's guard rails.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  posts,
  requests,
  ROOT,
  RUNS_DIR,
  setScript,
  settings,
  startCopilotHost,
  startNoLmHost,
  stub,
  waitPost,
} from './host-harness.mjs';
import { fireModelChange, fireSessionChange, resetFake } from './fake-lm-vscode.mjs';

try {
  /* ------------------------------------ the payload names the host limitation */
  const host = await startNoLmHost();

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
  assert.equal(
    payload.copilot.host,
    'vs',
    'the payload names the host so the page omits VS Code-only controls',
  );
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
  const configured = await startNoLmHost({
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
    /not available to Plato in Visual Studio/,
    'Check again names Visual Studio in a host without the Language Model API',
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
  // D49ii: no price reaches the product UI at all — neither a Copilot run nor
  // a keyed one carries a price field in the History payload.
  assert.equal('costUsd' in copilotRun, false, 'a Copilot run carries no price in History');
  assert.equal('costUsd' in keyedRun, false, 'a keyed run carries no price in History either');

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
  // A refusal the platform words at length: it matches the Auto-mode pattern
  // (so the probe can brand it) but runs past the 120-character short reason.
  const longRefusal =
    'Auto mode needs a prompt or a command to route a request. The platform explains in further detail why that routing cannot continue after a tool result, in a sentence that runs well past one hundred and twenty characters.';
  resetFake({
    models: [
      {
        id: 'auto',
        script: [{ kind: 'plainError', message: 'Auto mode needs a prompt or a command to route a request.' }],
      },
      {
        id: 'dictation',
        script: [{ kind: 'error', code: 'Unknown', message: 'Model dictation is only available to VS Code core.' }],
      },
      { id: 'verbose', script: [{ kind: 'plainError', message: longRefusal }] },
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
  // D49kz: the open payload and the first background refresh can arrive
  // before validation finishes (the pane no longer waits for it), so the
  // wait names the validated card: one model left.
  const card = await waitPost(
    (m) =>
      m.type === 'settings' &&
      m.copilot !== undefined &&
      m.copilot.status === 'ready' &&
      Array.isArray(m.copilot.models) &&
      m.copilot.models.length === 1 &&
      m.copilot.models[0].id === 'gpt-4o-mini',
    'the Copilot settings payload after validation',
    listFrom,
  );
  assert.deepEqual(
    globalThis.__lmFake.requests.map((r) => r.model),
    ['auto', 'dictation', 'verbose', 'gpt-4o-mini'],
    'the pass tried every unknown model exactly once',
  );
  assert.deepEqual(
    card.copilot.models.map((m) => m.id),
    ['gpt-4o-mini'],
    'the card offers only the validated model',
  );
  const autoExcluded = card.copilot.excluded.find((x) => x.id === 'auto');
  assert.ok(
    autoExcluded !== undefined &&
      /Auto mode needs a prompt or a command/.test(String(autoExcluded.reason)),
    'an unmapped refusal keeps the platform sentence as its short reason',
  );
  assert.equal(
    autoExcluded === undefined ? null : autoExcluded.detail,
    '',
    'a short fallback sentence is not repeated beneath itself',
  );
  const mappedExcluded = card.copilot.excluded.find((x) => x.id === 'dictation');
  assert.equal(
    mappedExcluded === undefined ? null : mappedExcluded.reason,
    'Reserved by Visual Studio for its own use',
    'a mapped refusal gets the plain Visual Studio label',
  );
  assert.equal(
    mappedExcluded === undefined ? null : mappedExcluded.detail,
    '',
    'and no second line that would repeat it',
  );
  const longExcluded = card.copilot.excluded.find((x) => x.id === 'verbose');
  assert.equal(
    longExcluded === undefined ? null : String(longExcluded.reason).length,
    121,
    'a long refusal is cut to 120 characters plus an ellipsis',
  );
  assert.ok(
    longExcluded !== undefined && String(longExcluded.reason).endsWith('\u2026'),
    'and the cut is visible',
  );
  assert.equal(
    longExcluded === undefined ? null : longExcluded.detail,
    longRefusal,
    'the full sentence is kept ONLY when the reason had to cut it',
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

  // ---- EVENT ORDER (2026-12-11). This section REPLACES the earlier
  // "an absent session beats models" rule: each case is a sequence of events,
  // and the newest fact wins. Two lookups that lag in opposite directions must
  // never be compared directly.

  // (1) models → removal: signed out, even though Copilot still lists models.
  const stillListed = globalThis.__lmFake.models.map((m) => m.id);
  assert.ok(stillListed.includes('gpt-4o-mini'), 'the fake still lists a stale model, as Copilot does');
  globalThis.__lmFake.authMode = 'cancel';
  const outFrom = posts.length;
  fireSessionChange();
  const out = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined && m.copilot.status === 'signed-out',
    'the signed-out payload after the removal event',
    outFrom,
  );
  assert.equal(
    out.connections.some((c) => c.kind === 'copilot'),
    false,
    'the stored Copilot connection is removed',
  );
  assert.equal(out.connections.length, 0, 'the providers count decrements');
  assert.deepEqual(out.copilot.models, [], 'the model list is cleared from the card');
  assert.equal(out.copilot.connected, false);
  assert.equal(
    out.modelItems.some((it) => String(it.value).startsWith('copilot:')),
    false,
    'the composer drops every Copilot model',
  );
  // 2026-12-11 (0.31.54): the sign-out also releases the composer. This host
  // had Copilot as its only connection, so a copilot ref left in the stored
  // model was shown as the selection and refused as an unknown connection on
  // the next send. The posted state must name neither.
  assert.equal(
    String(out.defaultModel ?? '').startsWith('copilot:'),
    false,
    'the effective model is not a Copilot ref after sign-out',
  );
  assert.equal(
    out.defaultModel,
    'anthropic:claude-sonnet-4-5',
    'and the sign-out moves it to the project default',
  );

  // (2) removal → a model event with NO new listing (session still absent):
  // the sign-out stands, even though the stale list is still there.
  const staleFrom = posts.length;
  fireModelChange();
  const stale = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'signed-out' && m.copilot.models.length === 0,
    'still signed out after a stale model event',
    staleFrom,
  );
  assert.deepEqual(stale.copilot.models, [], 'a stale model event does not undo the sign-out');
  assert.ok(
    globalThis.__lmFake.models.some((m) => m.id === 'gpt-4o-mini'),
    'and the stale list was still there to test against',
  );

  // (3) removal → a NEWER model event with a session present: ready again.
  globalThis.__lmFake.authMode = 'ok';
  const backFrom = posts.length;
  fireModelChange();
  const back = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'ready' && m.copilot.models.length === 1,
    'ready after a newer listing',
    backFrom,
  );
  assert.equal(
    back.connections.some((c) => c.kind === 'copilot'),
    true,
    'the connection returns with a newer listing',
  );
  assert.ok(
    back.modelItems.some((it) => it.value === 'copilot:gpt-4o-mini'),
    'and the composer offers the model again',
  );

  // (3b) the real sign-in path: VS Code announces the session; the card waits
  // for the models itself, then goes ready.
  globalThis.__lmFake.authMode = 'cancel';
  fireSessionChange();
  await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined && m.copilot.status === 'signed-out',
    'signed out before the sign-in',
    posts.length - 1,
  );
  globalThis.__lmFake.authMode = 'ok';
  const inFrom = posts.length;
  fireSessionChange();
  const signedIn = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'ready' && m.copilot.models.length === 1,
    'ready after the session-added event and the model wait',
    inFrom,
  );
  assert.ok(signedIn, 'the sign-in event with models reaches ready');

  // (4) an UNKNOWN lookup never flips ready to signed-out.
  globalThis.__lmFake.authMode = 'throw';
  const unknownFrom = posts.length;
  fireModelChange();
  const unknownReady = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'ready' && m.copilot.models.length === 1,
    'ready while the lookup is only unknown',
    unknownFrom,
  );
  assert.ok(unknownReady, 'unknown does not override models');

  // (5) the SIGN-IN ATTEMPT (2026-12-11, founder): click → signing-in →
  // session event → waiting → models → ready. The click arrives with a
  // sign-out still pending; the card must show the attempt, not Signed out.
  globalThis.__lmFake.commands = ['github.copilot.chat.triggerPermissiveSignIn'];
  globalThis.__lmFake.models = [];
  globalThis.__lmFake.authMode = 'cancel';
  fireSessionChange();
  await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined && m.copilot.status === 'signed-out',
    'signed out before the click',
    posts.length - 1,
  );
  const clickFrom = posts.length;
  cop.receive({ type: 'settings-copilot-signin' });
  const signing = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'signing-in' && m.copilot.signingIn === true,
    'the signing-in payload after the click',
    clickFrom,
  );
  assert.equal(
    signing.copilot.models.length,
    0,
    'the attempt is shown even though a sign-out was pending a moment before',
  );

  // The browser returns: VS Code announces the session; the card waits.
  globalThis.__lmFake.authMode = 'ok';
  const waitFrom = posts.length;
  fireSessionChange();
  const waiting = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'not-started' && m.copilot.waiting === true,
    'the waiting payload after the session event',
    waitFrom,
  );
  assert.equal(waiting.copilot.signingIn, false, 'signing in yields to the model wait');

  // The models arrive: ready, and the connection is back.
  globalThis.__lmFake.models = [
    {
      id: 'auto',
      script: [{ kind: 'plainError', message: 'Auto mode needs a prompt or a command to route a request.' }],
    },
    { id: 'gpt-4o-mini', script: [{ kind: 'text', text: 'OK' }] },
  ];
  const modelsFrom = posts.length;
  fireModelChange();
  const ready = await waitPost(
    (m) => m.type === 'settings' && m.copilot !== undefined &&
      m.copilot.status === 'ready' && m.copilot.models.length === 1,
    'ready after the models arrive',
    modelsFrom,
  );
  assert.deepEqual(ready.copilot.models.map((m) => m.id), ['gpt-4o-mini']);
  assert.ok(
    ready.modelItems.some((it) => it.value === 'copilot:gpt-4o-mini'),
    'and the composer offers it',
  );

  // ---- LIVE TOOLS (2026-12-14): VS Copilot runs tools mid-request --------
  // Core attaches TurnRequest.invokeTool only when the provider declares
  // midTurnTools. The Copilot provider does so for host === 'vs'; the fake
  // model calls it through __platoInvokeTool, and the echoed ToolCallPart must
  // not come back as tool_use (the loop would run the tool a second time).
  writeFileSync(join(ROOT, 'live-note.txt'), 'pong:7\n', 'utf8');
  resetFake({
    models: [
      {
        id: 'gpt-4o-mini',
        capabilities: { supportsToolCalling: true, supportsImageToText: true },
        script: (options) =>
          Array.isArray(options?.tools) && options.tools.length > 0
            ? [
                {
                  kind: 'liveInvoke',
                  name: 'read_file',
                  input: { path: 'live-note.txt' },
                },
                {
                  kind: 'toolCall',
                  callId: 'call-live',
                  name: 'read_file',
                  input: { path: 'live-note.txt' },
                },
                { kind: 'text', text: 'Read it: pong:7' },
              ]
            : [{ kind: 'text', text: 'Live note title' }],
      },
    ],
  });
  const liveHost = await startCopilotHost({
    stateDir: mkdtempSync(join(tmpdir(), 'plato-copilot-live-')),
    settings: {
      ...settings,
      'plato.connections': [
        {
          id: 'copilot',
          kind: 'copilot',
          models: ['gpt-4o-mini'],
          allModels: ['gpt-4o-mini'],
        },
      ],
      'plato.model': 'copilot:gpt-4o-mini',
    },
  });
  const liveFrom = posts.length;
  const reqBefore = globalThis.__lmFake.requests.length;
  liveHost.receive({ type: 'ask', text: 'Read live-note.txt and say pong:7.' });
  const liveDone = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the live tool run to finish',
    liveFrom,
  );
  assert.equal(liveDone.type, 'done', 'the live tool run completes');
  const runReqs = globalThis.__lmFake.requests
    .slice(reqBefore)
    .filter((r) => Array.isArray(r.options?.tools) && r.options.tools.length > 0);
  assert.equal(
    runReqs.length,
    1,
    'one request with tools: the handled call is not returned for a second turn',
  );
  assert.equal(
    typeof runReqs[0].options.__platoInvokeTool,
    'function',
    'the loop attached invokeTool because the VS Copilot provider opts in',
  );
  const liveResults = globalThis.__lmFake.liveResults ?? [];
  const lastLive = liveResults[liveResults.length - 1];
  assert.ok(
    lastLive !== undefined &&
      lastLive.ok === true &&
      /pong:7/.test(String(lastLive.output)),
    'the mid-turn callback ran read_file through the loop and returned its text',
  );
  assert.equal(
    'cost' in liveDone.text,
    false,
    'the done row carries no price field (D49ii: no price in the product UI)',
  );
  assert.ok(
    String(liveDone.text.tok).startsWith('~'),
    'the Copilot token total carries the estimate mark',
  );

  // ---- SINGLE-FLIGHT (2026-12-15): repeated Settings opens while a slow
  // validation pass runs share ONE pass: two probes, not seven sets.
  resetFake({
    models: [
      { id: 'slow-a', script: [{ kind: 'delay', ms: 150 }, { kind: 'text', text: 'OK' }] },
      { id: 'slow-b', script: [{ kind: 'delay', ms: 150 }, { kind: 'text', text: 'OK' }] },
    ],
  });
  const sfHost = await startCopilotHost({
    stateDir: mkdtempSync(join(tmpdir(), 'plato-copilot-single-flight-')),
    settings: {
      ...settings,
      'plato.connections': [
        { id: 'copilot', kind: 'copilot', models: ['slow-a'], allModels: ['slow-a'] },
      ],
      'plato.model': 'copilot:slow-a',
    },
  });
  const sfReqBefore = globalThis.__lmFake.requests.length;
  const sfFrom = posts.length;
  sfHost.receive({ type: 'openSettings' });
  sfHost.receive({ type: 'openSettings' });
  sfHost.receive({ type: 'openSettings' });
  const sfCard = await waitPost(
    (m) =>
      m.type === 'settings' &&
      m.copilot !== undefined &&
      Array.isArray(m.modelItems) &&
      m.modelItems.some((it) => it.value === 'copilot:slow-b'),
    'the single-flight validation synced both models',
    sfFrom,
  );
  const sfProbes = globalThis.__lmFake.requests
    .slice(sfReqBefore)
    .map((r) => r.model)
    .sort();
  assert.deepEqual(
    sfProbes,
    ['slow-a', 'slow-b'],
    'three concurrent Settings opens ran one set of probes',
  );
  assert.deepEqual(
    sfCard.copilot.models.map((m) => m.id).sort(),
    ['slow-a', 'slow-b'],
    'both validated models are offered',
  );

  // After the pass settles, a later pass still runs as before.
  globalThis.__lmFake.models.push({
    id: 'slow-c',
    script: [{ kind: 'delay', ms: 20 }, { kind: 'text', text: 'OK' }],
  });
  const laterFrom = posts.length;
  sfHost.receive({ type: 'openSettings' });
  await waitPost(
    (m) =>
      m.type === 'settings' &&
      m.copilot !== undefined &&
      Array.isArray(m.copilot.models) &&
      m.copilot.models.some((x) => x.id === 'slow-c'),
    'a later validation pass validates the new model',
    laterFrom,
  );
  assert.ok(
    globalThis.__lmFake.requests.slice(sfReqBefore).some((r) => r.model === 'slow-c'),
    'a pass after the first completes still probes a new model',
  );

  console.log('copilot host: 60 checks passed');
} finally {
  stub.kill();
}
