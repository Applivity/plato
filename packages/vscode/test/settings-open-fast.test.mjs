/**
 * D49kz: the gear draws the Settings pane at once.
 *
 * The open handler used to wait for Copilot validation (model listing plus a
 * probe request per unknown model) before ANY settings payload reached the
 * page. Now the payload is posted synchronously from the state the host
 * already holds, and the slow work repaints the open pane in the background.
 *
 * A gate holds every Copilot model listing on a promise, so this test can
 * observe the open payload while validation is still blocked, then let it
 * finish and see the refreshed payloads arrive with open:false.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  posts,
  settings,
  startCopilotHost,
  stub,
  waitPost,
} from './host-harness.mjs';
import { resetFake } from './fake-lm-vscode.mjs';

try {
  resetFake({
    models: [{ id: 'm-smart', script: [{ kind: 'text', text: 'OK' }] }],
  });
  const host = await startCopilotHost({
    stateDir: mkdtempSync(join(tmpdir(), 'plato-settings-fast-')),
    settings: {
      ...settings,
      'plato.connections': [
        { id: 'copilot', kind: 'copilot', models: ['m-smart'], allModels: ['m-smart'] },
      ],
      'plato.model': 'copilot:m-smart',
    },
  });

  /* ---- cold open: the payload is posted while the listing is held ---- */
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  globalThis.__lmFake.selectGate = () => gate;

  const from = posts.length;
  const probesBefore = globalThis.__lmFake.requests.length;
  host.receive({ type: 'openSettings' });

  // No await: the payload is already in the page's queue when the message
  // handler returns, so the pane paints in the same frame as the click.
  const first = posts[from];
  assert.equal(first?.type, 'settings', 'a settings payload is posted at once');
  assert.equal(first.open, true, 'the immediate payload asks the page to show settings');
  assert.equal(
    first.copilot?.hostAvailable,
    false,
    'the cold payload claims no Copilot state it has not read yet',
  );
  assert.equal(
    posts.slice(from).filter((m) => m.type === 'settings').length,
    1,
    'no second payload has arrived while the listing is held',
  );
  assert.equal(
    globalThis.__lmFake.requests.length,
    probesBefore,
    'no Copilot probe ran before the pane was drawn',
  );
  assert.equal(first.orchestration?.mode, 'duo', 'the synchronous state travels on the open payload');
  assert.ok(Array.isArray(first.secretDenylist ?? first.secrets?.builtin), 'protected names travel too');

  // Let the listing finish: the full read repaints the open pane, then the
  // validation pass runs and its result is posted afterwards.
  release();
  globalThis.__lmFake.selectGate = undefined;
  const refresh = await waitPost(
    (m) => m.type === 'settings' && m.open === false && m.copilot?.status === 'ready',
    'the background settings refresh',
    from,
  );
  const refreshAt = posts.indexOf(refresh);
  assert.ok(refreshAt > from, 'the refresh arrives after the immediate open payload');
  assert.ok(
    refresh.connections.some((c) => c.kind === 'copilot'),
    'the refreshed payload carries the Copilot connection',
  );
  const final = await waitPost(
    (m) => m.type === 'settings' && m.open === false,
    'the post-validation settings refresh',
    refreshAt + 1,
  );
  assert.ok(final !== undefined, 'a second refresh lands after Copilot validation');
  assert.ok(
    globalThis.__lmFake.requests.some((r) => r.model === 'm-smart'),
    'the validation pass probed the model in the background',
  );
  assert.ok(
    final.modelItems.some((it) => it.value === 'copilot:m-smart'),
    'the final payload offers the validated model',
  );

  /* ---- warm open during a run: still synchronous, from the cache ---- */
  globalThis.__lmFake.models[0].script = [
    { kind: 'delay', ms: 600 },
    { kind: 'text', text: 'All done.' },
  ];
  const runReqs = globalThis.__lmFake.requests.length;
  host.receive({ type: 'ask', text: 'Do the work.' });
  const waitStart = Date.now();
  while (globalThis.__lmFake.requests.length <= runReqs) {
    assert.ok(Date.now() - waitStart < 10_000, 'the run started its request');
    await new Promise((r) => setTimeout(r, 20));
  }
  const during = posts.length;
  host.receive({ type: 'openSettings' });
  const warm = posts[during];
  assert.equal(warm?.type, 'settings', 'a settings payload is posted at once during a run');
  assert.equal(warm.open, true, 'and it opens the pane');
  assert.equal(
    warm.copilot?.status,
    'ready',
    'the warm payload paints the last Copilot state the host read',
  );
  assert.ok(
    warm.connections.some((c) => c.kind === 'copilot' && c.keyStatus === 'set'),
    'the warm payload carries the cached connection state',
  );
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'the run to finish',
    during,
  );
  assert.equal(done.type, 'done', `the run completes: ${String(done.text || '')}`);

  console.log('settings open fast: checks passed');
} finally {
  stub.kill();
  process.exit(0);
}
