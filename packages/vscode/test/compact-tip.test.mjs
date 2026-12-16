/**
 * D49hb (2026-12-16): the compact-model tip in the Settings payload.
 *
 * The tip is computed by the host from the worker's OWN connection's offered
 * models, never from another connection, and never for a Copilot connection.
 * The webview's rendering is proved in scripts/render/teams.mjs (real DOM).
 */
import assert from 'node:assert/strict';
import { posts, settings, startHost, stub, waitPost } from './host-harness.mjs';

const LOCKED =
  '\u{1F4A1} Tip: Choose Claude Haiku from your model list to cut review tokens by ~75% while keeping Sonnet focused on the code.';

async function settingsPayload(overrides) {
  const host = await startHost({ settings: { ...settings, ...overrides } });
  const from = posts.length;
  host.receive({ type: 'openSettings' });
  return await waitPost(
    (m) => m.type === 'settings' && m.orchestration !== undefined,
    'the settings payload with orchestration',
    from,
  );
}

try {
  // The worker model is Claude Sonnet and its Anthropic connection offers
  // Haiku: the payload carries the locked sentence and the compact ref.
  {
    const payload = await settingsPayload({
      'plato.connections': [
        {
          id: 'anthropic',
          kind: 'anthropic',
          models: ['claude-sonnet-4-5', 'claude-3-5-haiku-latest'],
        },
      ],
      'plato.model': 'anthropic:claude-sonnet-4-5',
      'plato.orchestration': 'duo',
    });
    assert.deepEqual(payload.orchestration.compactTip, {
      model: 'anthropic:claude-3-5-haiku-latest',
      percent: 75,
      text: LOCKED,
    });
    assert.equal(
      payload.defaultModel,
      'anthropic:claude-sonnet-4-5',
      'the tip is computed for the worker model the payload names',
    );
  }

  // The compact model is offered on ANOTHER connection only: no tip. The host
  // must pass the worker connection's list, not every model item.
  {
    const payload = await settingsPayload({
      'plato.connections': [
        {
          id: 'anthropic',
          kind: 'anthropic',
          models: ['claude-sonnet-4-5'],
        },
        {
          id: 'other',
          kind: 'openai',
          models: ['claude-3-5-haiku-latest', 'gpt-4o-mini'],
        },
      ],
      'plato.model': 'anthropic:claude-sonnet-4-5',
      'plato.orchestration': 'duo',
    });
    assert.equal(
      payload.orchestration.compactTip,
      null,
      'a compact model on another connection is never suggested',
    );
  }

  // A single-model connection has nothing to suggest.
  {
    const payload = await settingsPayload({
      'plato.connections': [
        { id: 'anthropic', kind: 'anthropic', models: ['claude-sonnet-4-5'] },
      ],
      'plato.model': 'anthropic:claude-sonnet-4-5',
      'plato.orchestration': 'duo',
    });
    assert.equal(payload.orchestration.compactTip, null);
  }

  console.log('compact tip: host payload checks passed');
} finally {
  stub.kill();
}
