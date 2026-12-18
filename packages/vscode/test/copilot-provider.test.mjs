/**
 * The Copilot provider against a fake `vscode.lm` (2026-12-11).
 *
 * The spike proved the API shape in a real 1.142.0 host; these tests hold the
 * mapping still: the system prompt merge, tool-call and tool-result round
 * trips, images and documents, cancellation, and the plain sentences for
 * LanguageModelError codes. Nothing here needs a signed-in account.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import esbuild from 'esbuild';

import { resetFake } from './fake-lm-vscode.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src', 'copilot.ts');
const FAKE = join(HERE, 'fake-lm-vscode.mjs');
const OUT = join(mkdtempSync(join(tmpdir(), 'plato-copilot-test-')), 'copilot.cjs');

await esbuild.build({
  entryPoints: [SRC],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: OUT,
  logLevel: 'silent',
  plugins: [
    {
      name: 'vscode-fake',
      setup(build) {
        build.onResolve({ filter: /^vscode$/ }, () => ({ path: FAKE }));
      },
    },
  ],
});

const {
  CopilotProvider,
  activateCopilotChat,
  waitForCopilotModels,
  probeCopilotModel,
  validateCopilotPass,
  copilotValidationKey,
  copilotExtensionState,
  onCopilotModelsChanged,
  openCopilotChat,
  copilotSessionPresent,
  copilotGithubSession,
  copilotSelectionReset,
  copilotShortReason,
  copilotReasonTruncated,
  copilotSignIn,
  recheckCopilot,
  listCopilotModels,
  mergeSystem,
  refusalSentence,
  STREAM_IDLE_TIMEOUT_MS,
  SYSTEM_BLOCK_OPEN,
} = createRequire(import.meta.url)(OUT);

const baseRequest = (over = {}) => ({
  model: 'copilot:fake-model',
  system: 'You are Plato.',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello.' }] }],
  tools: [],
  maxTokens: 4096,
  ...over,
});

/* ----------------------------------------------------------- discovery */

{
  resetFake({
    models: [
      {
        id: 'model-a',
        name: 'Model A',
        family: 'gpt-a',
        maxInputTokens: 64000,
        capabilities: { supportsToolCalling: true, supportsImageToText: true },
      },
      {
        id: 'model-b',
        name: 'Model B',
        family: 'gpt-b',
        maxInputTokens: 8000,
        capabilities: { supportsToolCalling: false, supportsImageToText: false },
      },
    ],
  });
  const models = await listCopilotModels();
  assert.equal(models.length, 2, 'both Copilot models are listed');
  assert.deepEqual(
    models[0],
    {
      id: 'model-a',
      name: 'Model A',
      family: 'gpt-a',
      version: '1',
      maxInputTokens: 64000,
      toolCalling: true,
      imageInput: true,
    },
    'the facts ride along; no heuristic usability flag exists',
  );
  assert.equal(models[1].toolCalling, false);

  resetFake({ models: [] });
  assert.deepEqual(await listCopilotModels(), [], 'signed out is an empty list, not an error');
  console.log('copilot provider: discovery ok');
}

/* ------------------------------------------------ streaming and usage */

{
  const shared = resetFake({
    models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'Hel' }, { kind: 'text', text: 'lo' }] }],
  });
  const deltas = [];
  const response = await new CopilotProvider().completeTurn(
    baseRequest({ onDelta: (text) => deltas.push(text) }),
  );
  assert.deepEqual(deltas, ['Hel', 'lo'], 'deltas arrive per part, as the adapters do');
  assert.deepEqual(response.content, [{ type: 'text', text: 'Hello' }]);
  assert.equal(response.stopReason, 'stop');
  assert.ok(response.usage.inputTokens > 0, 'input tokens are counted with countTokens');
  assert.equal(response.usage.outputTokens, 2, 'output is estimated from the text');
  assert.equal(shared.requests.length, 1);
  // 2026-12-11 (founder): no `justification` is sent. VS Code renders one only
  // when the extension gives one; without it the consent dialog is the plain
  // one-time access question and nothing more.
  assert.equal(
    shared.requests[0].options,
    undefined,
    'a request without tools carries no options, so no Justification line',
  );
  assert.equal(
    shared.requests[0].options === undefined ||
      !('maxTokens' in shared.requests[0].options),
    true,
    'maxTokens is deliberately not sent: the API cannot honour it',
  );
  console.log('copilot provider: stream and usage ok');
}

/* ------------------------------------------------------- system merge */

{
  const system = 'S'.repeat(40000);
  const shared = resetFake({ models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'ok' }] }] });
  await new CopilotProvider().completeTurn(baseRequest({ system }));
  const parts = shared.requests[0].messages[0].content;
  assert.equal(parts[0].constructor.name, 'LanguageModelTextPart');
  const text = parts[0].value;
  assert.ok(text.startsWith(SYSTEM_BLOCK_OPEN), 'the block opens with its marker');
  assert.ok(text.includes(system), 'a long system prompt survives whole');
  assert.ok(text.trimEnd().endsWith('Hello.'), 'the person’s words are last');
  assert.equal(
    shared.requests[0].messages.filter((m) => m.role === 1).length,
    1,
    'the merge adds no extra message',
  );
  console.log('copilot provider: system merge ok');
}

/* ------------------------------------------------- tools and round trip */

{
  const parameters = {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
  };
  const tools = [{ name: 'read_file', description: 'Read a file.', parameters }];
  const shared = resetFake({
    models: [
      {
        id: 'fake-model',
        capabilities: { supportsToolCalling: true },
        script: [
          { kind: 'text', text: 'I will look.' },
          { kind: 'toolCall', callId: 'call-9', name: 'read_file', input: { path: 'README.md' } },
        ],
      },
    ],
  });
  const response = await new CopilotProvider().completeTurn(baseRequest({ tools }));
  assert.deepEqual(response.content, [
    { type: 'text', text: 'I will look.' },
    { type: 'tool_use', id: 'call-9', name: 'read_file', input: { path: 'README.md' } },
  ]);
  assert.equal(response.stopReason, 'tool_use');
  const sent = shared.requests[0].options;
  assert.equal(sent.tools[0].name, 'read_file');
  assert.deepEqual(sent.tools[0].inputSchema, parameters);
  assert.equal(sent.toolMode, 1, 'Auto, never Required');

  // The loop's next turn: the tool call and its result go back as parts.
  const round = resetFake({ models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'Done.' }] }] });
  await new CopilotProvider().completeTurn(
    baseRequest({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Read the readme.' }] },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'call-9', name: 'read_file', input: { path: 'README.md' } }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', toolUseId: 'call-9', content: '# Demo', isError: false }],
        },
      ],
      tools,
    }),
  );
  const messages = round.requests[0].messages;
  assert.equal(messages.length, 3);
  assert.equal(messages[1].role, 2, 'the tool call rides in an assistant message');
  assert.equal(messages[1].content[0].constructor.name, 'LanguageModelToolCallPart');
  assert.equal(messages[1].content[0].callId, 'call-9');
  assert.equal(messages[2].role, 1);
  assert.equal(messages[2].content[0].constructor.name, 'LanguageModelToolResultPart');
  assert.equal(messages[2].content[0].callId, 'call-9');
  assert.equal(messages[2].content[0].content[0].value, '# Demo');
  console.log('copilot provider: tools and round trip ok');
}

/* ------------------------------------------------- images and documents */

{
  const shared = resetFake({ models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'ok' }] }] });
  await new CopilotProvider().completeTurn(
    baseRequest({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look.' },
            { type: 'image', mime: 'image/png', data: Buffer.from('img').toString('base64') },
            {
              type: 'document',
              mime: 'application/pdf',
              data: Buffer.from('pdf').toString('base64'),
              name: 'a.pdf',
            },
          ],
        },
      ],
    }),
  );
  const parts = shared.requests[0].messages[0].content;
  // esbuild renames the fake's class in the bundle, so the shape is the test:
  // a data part carries bytes and a mime type.
  const data = parts.filter((p) => typeof p.mimeType === 'string');
  assert.equal(data.length, 2, 'the image and the document are data parts');
  assert.deepEqual(data.map((p) => p.mimeType), ['image/png', 'application/pdf']);
  assert.equal(Buffer.from(data[0].data).toString(), 'img');
  console.log('copilot provider: images and documents ok');
}

/* ---------------------------------------------------------- cancellation */

{
  const shared = resetFake({
    models: [{ id: 'fake-model', script: [{ kind: 'wait' }, { kind: 'text', text: 'late' }] }],
  });
  const controller = new AbortController();
  const pending = new CopilotProvider().completeTurn(
    baseRequest({ signal: controller.signal }),
  );
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(pending, (error) => {
    assert.equal(error.name, 'AbortError', 'a cancelled turn reports an AbortError');
    return true;
  });
  assert.equal(shared.requests[0].token.isCancellationRequested, true, 'the LM token was cancelled');
  console.log('copilot provider: cancellation ok');
}

/* --------------------------------------------------------- error mapping */

for (const [code, needle] of [
  ['Blocked', "plan's limit"],
  ['NoPermissions', 'Allow Plato'],
  ['NotFound', 'no longer available'],
]) {
  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [{ kind: 'error', code, message: 'server said no' }],
      },
    ],
  });
  const shared = globalThis.__lmFake;
  await assert.rejects(
    new CopilotProvider().completeTurn(baseRequest()),
    (error) => {
      assert.ok(
        String(error.message).includes(needle),
        `${code} maps to a plain sentence that says what to do`,
      );
      return true;
    },
  );
  assert.equal(shared.requests.length, 1, `${code} is never retried`);
}
assert.match(refusalSentence('NoPermissions'), /sign in to Copilot/i);
console.log('copilot provider: error mapping ok');

/* ------------------------------- a provider's own sentence is passed through */

{
  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [
          {
            kind: 'plainError',
            message: 'a plain provider failure from the server.',
          },
        ],
      },
    ],
  });
  await assert.rejects(
    new CopilotProvider().completeTurn(baseRequest()),
    /a plain provider failure from the server/,
    'a plain provider error keeps its own sentence',
  );
  console.log('copilot provider: plain error passthrough ok');
}

/* ------------------------------------------------ model without tools */

{
  const shared = resetFake({
    models: [{ id: 'fake-model', capabilities: { supportsToolCalling: false } }],
  });
  await assert.rejects(
    new CopilotProvider().completeTurn(
      baseRequest({ tools: [{ name: 'read_file', description: 'x', parameters: {} }] }),
    ),
    /cannot call tools.*Settings/,
  );
  assert.equal(shared.requests.length, 0, 'no request is made to a model without tool calling');
  console.log('copilot provider: no-tool model refused before a request');
}

/* ------------------------------------------- model without image input */

{
  const shared = resetFake({
    models: [{ id: 'fake-model', capabilities: { supportsImageToText: false } }],
  });
  await assert.rejects(
    new CopilotProvider().completeTurn(
      baseRequest({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Look.' },
              { type: 'image', mime: 'image/png', data: Buffer.from('img').toString('base64') },
            ],
          },
        ],
      }),
    ),
    /cannot accept images or PDFs.*Settings/,
  );
  assert.equal(shared.requests.length, 0, 'no request is made to a model without image input');
  console.log('copilot provider: image-less model refused before a request');
}

/* ------------------------------------------------------ the sign-in button */

{
  // 2026-12-11: Copilot's own command is the ONLY sign-in path. The generic
  // GitHub session request is gone — the session never carries a `copilot`
  // scope, so asking for it could only re-prompt (the founder's sign-in loop).
  resetFake({ models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'OK' }] }] });
  globalThis.__lmFake.commands = ['github.copilot.chat.triggerPermissiveSignIn'];
  const before = globalThis.__lmFake.selects ?? 0;
  assert.equal(await copilotSignIn(), 'signed-in', 'a model list after the command means signed in');
  assert.deepEqual(
    globalThis.__lmFake.commandsRun,
    ['github.copilot.chat.triggerPermissiveSignIn'],
    'the Copilot sign-in command runs once, and it is the only sign-in action',
  );
  assert.equal(
    globalThis.__lmFake.authCalls,
    undefined,
    'a successful sign-in never asks for a session, so no scope can re-prompt',
  );
  assert.ok(
    (globalThis.__lmFake.selects ?? 0) > before,
    'it re-lists the models after the sign-in',
  );

  // No Copilot command: say so; never fall back to an auth prompt.
  resetFake({ models: [{ id: 'fake-model' }] });
  assert.equal(
    await copilotSignIn({ waitMs: 0 }),
    'unavailable',
    'without the Copilot command, sign-in reports unavailable',
  );
  assert.equal(
    globalThis.__lmFake.authCalls,
    undefined,
    'and raises no prompt of its own',
  );

  // Activation is part of signing in: one click must be enough.
  resetFake({ models: [{ id: 'fake-model' }] });
  globalThis.__lmFake.commands = ['github.copilot.chat.triggerPermissiveSignIn'];
  globalThis.__lmFake.extension = { present: true, active: false };
  globalThis.__lmFake.appearAfter = 2;
  assert.equal(await copilotSignIn({ waitMs: 5_000 }), 'signed-in');
  assert.equal(
    globalThis.__lmFake.activateCalls,
    1,
    'sign-in activates Copilot Chat before waiting on its models',
  );

  // A session with no models is not "ready": say so.
  resetFake({ models: [] });
  globalThis.__lmFake.commands = ['github.copilot.chat.triggerPermissiveSignIn'];
  assert.equal(
    await copilotSignIn({ waitMs: 0 }),
    'no-models',
    'signed in but no models is reported distinctly',
  );

  // The browser flow dismissed: the command returned, and no session exists.
  resetFake({ models: [] });
  globalThis.__lmFake.commands = ['github.copilot.chat.triggerPermissiveSignIn'];
  globalThis.__lmFake.authMode = 'cancel';
  assert.equal(await copilotSignIn({ waitMs: 0 }), 'cancelled', 'a dismissed sign-in is reported as cancelled');
  assert.deepEqual(
    globalThis.__lmFake.authCalls[0],
    { provider: 'github', scopes: [], options: { createIfNone: false, silent: true } },
    'the session is read silently and with no scope, never requested',
  );

  resetFake({ models: [] });
  globalThis.__lmFake.commands = ['github.copilot.chat.triggerPermissiveSignIn'];
  globalThis.__lmFake.commandFails = ['github.copilot.chat.triggerPermissiveSignIn'];
  assert.equal(await copilotSignIn(), 'failed', 'a failed sign-in is reported, not thrown');

  console.log('copilot provider: sign-in route ok');
}

/* ------------------- validation by the platform's own answer */

{
  const base = [{ id: 'gpt-4o-mini', version: 'v1', toolCalling: true }];
  const noProbe = async () => { throw new Error('must not probe'); };

  // A known-good model costs no request.
  assert.deepEqual(
    await validateCopilotPass({
      models: base,
      known: { [copilotValidationKey('gpt-4o-mini', 'v1')]: { ok: true } },
      probe: noProbe,
    }),
    { outcomes: [], stopped: null },
    'a model already proven usable costs no request',
  );

  // Every unknown model is tried once, in list order (2026-12-11, second
  // round): the old pass stopped at the first success, so `auto` was never
  // probed and stayed selectable in the composer forever.
  const models = [
    { id: 'auto', version: 'a', toolCalling: true },
    { id: 'luna', version: 'v9', toolCalling: true },
    { id: 'gpt-4o-mini', version: 'v1', toolCalling: true },
  ];
  const probed = [];
  const result = await validateCopilotPass({
    models,
    known: {},
    probe: async (id) => {
      probed.push(id);
      if (id === 'gpt-4o-mini') return { kind: 'ok' };
      return { kind: 'not-usable', reason: 'only available to VS Code core' };
    },
  });
  assert.deepEqual(
    probed,
    ['auto', 'luna', 'gpt-4o-mini'],
    'every unknown model is tried exactly once, in list order',
  );
  assert.equal(result.outcomes.length, 3);
  assert.equal(result.outcomes[0].outcome.reason, 'only available to VS Code core');
  assert.equal(result.stopped, null, 'a full pass with no quota answer runs to the end');

  // A version change makes that model unknown again; one request, once.
  const revisited = [];
  await validateCopilotPass({
    models: [{ id: 'a', version: 'v2', toolCalling: true }],
    known: {
      [copilotValidationKey('a', 'v1')]: { ok: true },
      [copilotValidationKey('b', 'v1')]: { ok: false, reason: 'x' },
    },
    probe: async (id) => { revisited.push(id); return { kind: 'ok' }; },
  });
  assert.deepEqual(revisited, ['a'], 'a new version is revalidated once');

  // The pass is capped at the list size or 10, whichever is smaller.
  const many = Array.from({ length: 12 }, (_, i) => ({ id: 'm' + i, version: 'v', toolCalling: true }));
  let probes = 0;
  await validateCopilotPass({
    models: many,
    known: {},
    probe: async () => { probes += 1; return { kind: 'not-usable', reason: 'only available to VS Code core' }; },
  });
  assert.equal(probes, 10, 'a 12-model list costs ten requests, not twelve');
  const short = Array.from({ length: 4 }, (_, i) => ({ id: 's' + i, version: 'v', toolCalling: true }));
  let shortProbes = 0;
  await validateCopilotPass({
    models: short,
    known: {},
    probe: async () => { shortProbes += 1; return { kind: 'ok' }; },
  });
  assert.equal(shortProbes, 4, 'a 4-model list costs four');

  // A quota/permission answer stops the pass and brands nothing.
  let afterQuota = 0;
  const quota = await validateCopilotPass({
    models: many,
    known: {},
    probe: async () => { afterQuota += 1; return { kind: 'inconclusive', reason: 'Blocked' }; },
  });
  assert.equal(afterQuota, 1, 'the pass stops on the account fact');
  assert.equal(quota.stopped, 'quota');
  assert.equal(quota.outcomes.length, 1);
  assert.equal(quota.outcomes[0].outcome.kind, 'inconclusive', 'and records no verdict');
  console.log('copilot provider: full evidence-based validation pass');

  // The probe maps the platform's answers exactly, and keeps ITS sentence.
  resetFake({ models: [{ id: 'luna', version: 'v9', script: [{ kind: 'error', code: 'Unknown', message: 'Model luna is only available to VS Code core.' }] }] });
  assert.deepEqual(await probeCopilotModel('luna'), {
    kind: 'not-usable',
    reason: 'Model luna is only available to VS Code core.',
  });
  resetFake({ models: [{ id: 'auto', version: 'a', script: [{ kind: 'plainError', message: 'Auto mode needs a prompt or a command to route a request.' }] }] });
  assert.deepEqual(await probeCopilotModel('auto'), {
    kind: 'not-usable',
    reason: 'Auto mode needs a prompt or a command to route a request.',
  });
  resetFake({ models: [{ id: 'x', version: 'v', script: [{ kind: 'error', code: 'Blocked', message: 'quota' }] }] });
  const quotaOutcome = await probeCopilotModel('x');
  assert.equal(quotaOutcome.kind, 'inconclusive', 'quota does not brand a model');
  console.log('copilot provider: probe outcomes');
}

/* ------------------------------- extension detection, event and chat open */

{
  resetFake({ models: [] });
  assert.deepEqual(
    copilotExtensionState(),
    { present: false, active: false },
    'an absent Copilot Chat extension is reported as absent',
  );
  globalThis.__lmFake.extension = { present: true, active: false };
  assert.deepEqual(
    copilotExtensionState(),
    { present: true, active: false },
    'installed but not started is its own state',
  );
  globalThis.__lmFake.extension = { present: true, active: true };
  assert.deepEqual(copilotExtensionState(), { present: true, active: true });

  // The model switchboard event is subscribed, and firing it calls back.
  resetFake({ models: [] });
  let fired = 0;
  const subscription = onCopilotModelsChanged(() => { fired += 1; });
  assert.ok(subscription !== undefined, 'the model event is available');
  for (const listener of globalThis.__lmFake.modelListeners ?? []) listener();
  assert.equal(fired, 1, 'the listener fires when models change');

  // Opening Copilot Chat probes the commands this build actually has.
  resetFake({ models: [] });
  globalThis.__lmFake.commands = ['workbench.action.openChat', 'workbench.action.chat'];
  assert.equal(await openCopilotChat(), true);
  assert.deepEqual(
    globalThis.__lmFake.commandsRun,
    ['workbench.action.openChat'],
    'the first available chat-open command is used',
  );
  resetFake({ models: [] });
  globalThis.__lmFake.commands = [];
  assert.equal(await openCopilotChat(), false, 'no known command means no open');
  console.log('copilot provider: extension detection, event and chat open ok');
}

/* ------------------------------------- session presence and Check again */

{
  resetFake({ models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'OK' }] }] });
  globalThis.__lmFake.sessionScopes = ['read:user', 'user:email'];
  assert.deepEqual(
    await copilotGithubSession(),
    { state: 'present', scopes: ['read:user', 'user:email'] },
    'the session is found with no scope request, and its real scopes are read',
  );
  assert.deepEqual(
    globalThis.__lmFake.authCalls[0],
    { provider: 'github', scopes: [], options: { createIfNone: false, silent: true } },
    'no copilot scope is ever requested — the session does not carry one',
  );
  assert.equal(await copilotSessionPresent(), true, 'a session is seen');
  globalThis.__lmFake.authMode = 'cancel';
  assert.equal(await copilotSessionPresent(), false, 'no session is reported as absent');
  assert.equal(
    (await copilotGithubSession()).state,
    'absent',
    'a missing session is ABSENT, which the card may call signed out',
  );
  // 2026-12-11 (second round): a failed lookup is UNKNOWN. It must never make
  // the card say "signed out" over a Copilot that serves models.
  resetFake({ models: [{ id: 'fake-model' }] });
  globalThis.__lmFake.authMode = 'throw';
  assert.equal(
    (await copilotGithubSession()).state,
    'unknown',
    'a failed lookup is unknown, not absent',
  );
  assert.equal(await copilotSessionPresent(), false, 'and is not "present" either');

  resetFake({ models: [{ id: 'fake-model', script: [{ kind: 'text', text: 'OK' }] }] });
  globalThis.__lmFake.commands = [
    'workbench.action.chat.open',
    'github.copilot.chat.triggerPermissiveSignIn',
  ];
  assert.equal(
    await recheckCopilot({ waitMs: 0 }),
    'ready',
    'Check again reports ready when models exist',
  );
  assert.deepEqual(
    globalThis.__lmFake.commandsRun,
    ['workbench.action.chat.open'],
    'Check again opens the Chat view but never raises a sign-in prompt',
  );

  resetFake({ models: [] });
  globalThis.__lmFake.commands = ['workbench.action.chat.open'];
  assert.equal(
    await recheckCopilot({ waitMs: 0 }),
    'no-models',
    'and reports the distinct no-models answer when they do not',
  );
  assert.deepEqual(
    globalThis.__lmFake.commandsRun,
    ['workbench.action.chat.open'],
    'the Chat view is opened even when the answer is no models',
  );

  // The session-change auto-wait: models appear after a few polls.
  resetFake({ models: [{ id: 'fake-model' }] });
  globalThis.__lmFake.appearAfter = 2;
  assert.equal(
    await recheckCopilot({ waitMs: 2_000, intervalMs: 5 }),
    'ready',
    'a delayed model list is found by the poll',
  );
  assert.ok(
    (globalThis.__lmFake.selects ?? 0) >= 3,
    'after at least three queries',
  );

  // The timeout path: it ends honestly instead of polling forever.
  resetFake({ models: [{ id: 'fake-model' }] });
  globalThis.__lmFake.appearAfter = 10_000;
  assert.equal(
    await recheckCopilot({ waitMs: 30, intervalMs: 5 }),
    'no-models',
    'the poll times out with the no-models answer',
  );
  // The shared wait never signs in; it activates and polls.
  resetFake({ models: [{ id: 'm' }] });
  globalThis.__lmFake.appearAfter = 2;
  globalThis.__lmFake.extension = { present: true, active: false };
  assert.equal(await waitForCopilotModels({ waitMs: 2_000, intervalMs: 5 }), 'ready');
  assert.equal(globalThis.__lmFake.activateCalls, 1, 'the wait activates Copilot');
  assert.equal(globalThis.__lmFake.commandsRun, undefined, 'and runs no command or sign-in');

  resetFake({ models: [{ id: 'm' }] });
  globalThis.__lmFake.appearAfter = 10_000;
  assert.equal(await waitForCopilotModels({ waitMs: 30, intervalMs: 5 }), 'no-models');
  console.log('copilot provider: session presence and recheck ok');
}

/* --------------------------------------- a stale Copilot selection moves */

{
  assert.equal(
    copilotSelectionReset('copilot:auto', ['gpt-4o-mini', 'luna']),
    'copilot:gpt-4o-mini',
    'a Copilot model the live list no longer offers moves to the first offered one',
  );
  assert.equal(
    copilotSelectionReset('copilot:gpt-4o-mini', ['gpt-4o-mini', 'luna']),
    null,
    'an offered Copilot model stays selected',
  );
  assert.equal(
    copilotSelectionReset('anthropic:claude-sonnet-4-5', ['gpt-4o-mini']),
    null,
    'another provider’s selection is never moved by the Copilot list',
  );
  assert.equal(
    copilotSelectionReset('copilot:auto', []),
    null,
    'no offered model means nothing to move to',
  );
  console.log('copilot provider: stale selection reset ok');
}

/* ------------------------------ the short reason above the platform sentence */

{
  assert.equal(
    copilotShortReason('Model copilot-dictation-cleanup-nano is only available to VS Code core.'),
    'Reserved by VS Code for its own use',
    'the known core refusal gets the plain label',
  );
  assert.equal(
    copilotShortReason('Auto mode needs a prompt or a command to route a request.'),
    'Auto mode needs a prompt or a command to route a request.',
    'an unrecognised refusal falls back to the platform sentence, verbatim',
  );
  const long = 'Model x cannot do this. ' + 'y'.repeat(200);
  const short = copilotShortReason(long);
  assert.equal(short.length, 121, 'a long sentence is truncated to 120 chars plus an ellipsis');
  assert.ok(short.endsWith('…'), 'and it ends in an ellipsis');
  assert.equal(copilotReasonTruncated(long), true, 'the truncation is reported');
  assert.equal(
    copilotReasonTruncated('Auto mode needs a prompt or a command to route a request.'),
    false,
    'a short sentence is not truncated',
  );
  assert.equal(
    copilotReasonTruncated('Model x is only available to VS Code core. ' + 'y'.repeat(200)),
    false,
    'a mapped refusal is never truncated (the label replaces it)',
  );
  console.log('copilot provider: short reasons ok');
}

/* ------------------------------ live tool callback (VS shim, 2026-12-14) */

{
  const parameters = {
    type: 'object',
    properties: { n: { type: 'number' } },
    required: ['n'],
  };
  const tools = [{ name: 'calc', description: 'Double a number.', parameters }];
  const shared = resetFake({
    models: [
      {
        id: 'fake-model',
        capabilities: { supportsToolCalling: true },
        script: [
          { kind: 'toolCall', callId: 'call-live', name: 'calc', input: { n: 7 } },
          { kind: 'liveInvoke', name: 'calc', input: { n: 7 } },
          { kind: 'text', text: 'pong:7' },
        ],
      },
    ],
  });
  assert.equal(
    new CopilotProvider('vs').midTurnTools,
    true,
    'the Visual Studio host opts into mid-turn tools',
  );
  assert.equal(
    new CopilotProvider().midTurnTools,
    false,
    'VS Code keeps the ordinary post-turn tool path',
  );
  const invoked = [];
  const response = await new CopilotProvider('vs').completeTurn(
    baseRequest({
      tools,
      invokeTool: async (name, args) => {
        invoked.push({ name, args });
        return { ok: true, output: 'pong:' + args.n };
      },
    }),
  );
  assert.equal(
    typeof shared.requests[0].options.__platoInvokeTool,
    'function',
    'the live callback rides in the sendRequest options',
  );
  assert.deepEqual(
    invoked,
    [{ name: 'calc', args: { n: 7 } }],
    'the host called the callback with the tool name and args',
  );
  assert.deepEqual(
    shared.liveResults,
    [{ ok: true, output: 'pong:7' }],
    'and received {ok, output} unchanged',
  );
  assert.deepEqual(
    response.content,
    [{ type: 'text', text: 'pong:7' }],
    'a call the live callback handled is not returned as a tool_use block',
  );
  assert.equal(
    response.stopReason,
    'stop',
    'so the loop does not execute the tool a second time',
  );

  // 2026-12-18: the mid-turn exchange is part of this request's tokens. The
  // loop's messages never carry it (the provider ran the tool itself), so the
  // estimate must add the call and the tool's output on top of the plain
  // request's count.
  const plain = resetFake({
    models: [
      {
        id: 'fake-model',
        capabilities: { supportsToolCalling: true },
        script: [{ kind: 'text', text: 'pong:7' }],
      },
    ],
  });
  const plainResponse = await new CopilotProvider('vs').completeTurn(
    baseRequest({
      tools,
      invokeTool: async () => ({ ok: true, output: 'pong:7' }),
    }),
  );
  assert.ok(
    response.usage.inputTokens >= plainResponse.usage.inputTokens + 5,
    'the live tool call and its result are counted as input',
  );
  assert.ok(
    response.usage.outputTokens > plainResponse.usage.outputTokens,
    'the model-authored tool call is counted as output',
  );
  assert.equal(plain.requests.length, 1);

  // A host that ignores the non-standard option (real VS Code) never invokes
  // the callback, so its tool_use block is returned exactly as before.
  const ignored = resetFake({
    models: [
      {
        id: 'fake-model',
        capabilities: { supportsToolCalling: true },
        script: [
          { kind: 'toolCall', callId: 'call-1', name: 'calc', input: { n: 7 } },
        ],
      },
    ],
  });
  const unchanged = await new CopilotProvider().completeTurn(
    baseRequest({
      tools,
      invokeTool: async () => ({ ok: true, output: 'pong:7' }),
    }),
  );
  assert.equal(
    typeof ignored.requests[0].options.__platoInvokeTool,
    'function',
    'the option is still offered to a host that ignores it',
  );
  assert.deepEqual(
    unchanged.content,
    [{ type: 'tool_use', id: 'call-1', name: 'calc', input: { n: 7 } }],
    'an ignored callback leaves the VS Code tool_use path unchanged',
  );
  assert.equal(unchanged.stopReason, 'tool_use');
  console.log('copilot provider: live tool callback ok');
}

/* --------------------- absent metadata and silent cancel (VS, 2026-12-14) */

{
  resetFake({
    models: [
      {
        id: 'no-meta',
        omitVersion: true,
        omitMaxInputTokens: true,
        omitCountTokens: true,
        script: [{ kind: 'text', text: 'OK' }],
      },
    ],
  });
  const list = await listCopilotModels();
  assert.equal(list[0].version, '0', 'an absent model version gets a stable key');
  assert.equal(list[0].maxInputTokens, 0, 'an absent context window is zero, not undefined');
  const response = await new CopilotProvider('vs').completeTurn(
    baseRequest({ model: 'copilot:no-meta' }),
  );
  assert.ok(
    response.usage.inputTokens > 0,
    'without countTokens the input estimate falls back to characters/4',
  );

  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [{ kind: 'emptyOnCancel' }],
      },
    ],
  });
  const controller = new AbortController();
  const pending = new CopilotProvider('vs').completeTurn(
    baseRequest({ signal: controller.signal }),
  );
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(pending, (error) => {
    assert.equal(
      error.name,
      'AbortError',
      'Success with no parts on an aborted token is a cancel, not an empty answer',
    );
    return true;
  });
  console.log('copilot provider: absent metadata and silent cancel ok');
}

/* --------------------------------------- Visual Studio host wording */

{
  assert.equal(
    copilotShortReason(
      'Model x is only available to VS Code core.',
      'vs',
    ),
    'Reserved by Visual Studio for its own use',
    'the mapped label names Visual Studio in the VS host',
  );
  assert.match(
    refusalSentence('NoPermissions', 'vs'),
    /when Visual Studio asks/,
    'the permission sentence names Visual Studio',
  );
  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [{ kind: 'plainError', message: 'Model x is only available to VS Code core.' }],
      },
    ],
  });
  await assert.rejects(
    new CopilotProvider('vs').completeTurn(baseRequest()),
    /reserves this model for Visual Studio itself/,
    'the core-only refusal names Visual Studio',
  );
  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [
          {
            kind: 'plainError',
            message: 'Auto mode needs a prompt or a command to route a request.',
          },
        ],
      },
    ],
  });
  await assert.rejects(
    new CopilotProvider('vs').completeTurn(baseRequest()),
    /Auto routing in Visual Studio cannot answer/,
    'the Auto-mode refusal names Visual Studio in the VS host',
  );
  console.log('copilot provider: Visual Studio wording ok');
}

/* ----------------------------------------- silent stream idle timeout (2026-12-18) */

{
  assert.equal(
    STREAM_IDLE_TIMEOUT_MS,
    120_000,
    'the production idle timeout is two minutes',
  );

  // Nothing at all arrives: the wait step blocks until the token is cancelled.
  const silent = resetFake({
    models: [{ id: 'fake-model', script: [{ kind: 'wait' }, { kind: 'text', text: 'late' }] }],
  });
  await assert.rejects(
    new CopilotProvider(undefined, 30).completeTurn(baseRequest()),
    (error) => {
      assert.match(error.message, /GitHub Copilot stopped answering: no response for 30 ms/);
      assert.match(error.message, /Try again, or choose another Copilot model/);
      return true;
    },
    'a silent stream is cancelled with a clear error instead of hanging',
  );
  assert.equal(
    silent.requests[0].token.isCancellationRequested,
    true,
    'the LM token was cancelled on timeout',
  );

  // The stream answers once, then goes silent.
  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [{ kind: 'text', text: 'Hel' }, { kind: 'delay', ms: 200 }, { kind: 'text', text: 'lo' }],
      },
    ],
  });
  const started = Date.now();
  await assert.rejects(
    new CopilotProvider(undefined, 30).completeTurn(baseRequest()),
    /stopped answering: no response for 30 ms/,
    'a stream that stalls after its first part also times out',
  );
  assert.ok(
    Date.now() - started < 400,
    'the timeout used the configured idle window, not the default two minutes',
  );

  // A normal answer inside the window is unaffected.
  resetFake({
    models: [
      {
        id: 'fake-model',
        script: [{ kind: 'delay', ms: 15 }, { kind: 'text', text: 'ok' }],
      },
    ],
  });
  const fine = await new CopilotProvider(undefined, 200).completeTurn(baseRequest());
  assert.deepEqual(fine.content, [{ type: 'text', text: 'ok' }]);
  console.log('copilot provider: stream idle timeout ok');
}

/* ------------------------------------------------------ signed out and probe */

{
  resetFake({ models: [] });
  await assert.rejects(
    new CopilotProvider().completeTurn(baseRequest()),
    /Sign in to GitHub Copilot/,
  );
  console.log('copilot provider: signed out ok');
}

console.log('copilot provider: all checks passed');
