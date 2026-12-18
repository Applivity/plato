/**
 * The Visual Studio Copilot shim (2026-12-14).
 *
 * The shared host calls `vscode.lm`; in Visual Studio the shim carries that
 * call to the C# shell over `copilot.*`. What this proves through the built
 * bundle, with a fake host answering the bridge:
 *   - `copilot.*` has no client-side timeout (the old 10 s cap is gone);
 *   - selectChatModels maps the model list (capabilities true / unknown);
 *   - a send carries the last user message's text and image parts, the tool
 *     descriptors, and a stable conversationId for the same first message;
 *   - a live tool callback is answered through `copilot.tool.invoke` with
 *     `ok ? output : 'Tool error: ' + output`;
 *   - Success text becomes LanguageModelTextPart stream parts; a diagnostic
 *     Failure maps to LanguageModelError NotFound / Blocked; a Cancelled
 *     status maps to AbortError; cancel sends `copilot.cancel`.
 *
 * The C# bridge itself is the Windows build and the field run, not this test.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE = join(HERE, '..', 'dist', 'plato-host.cjs');
const require = createRequire(import.meta.url);
const host = require(BUNDLE);

const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-copilot-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-copilot-root-'));
const STATE = mkdtempSync(join(tmpdir(), 'plato-vs-copilot-state-'));

const requests = [];
let responder = async () => ({});
const transport = {
  setHtml() {},
  post() {},
  reveal() {},
  disposed() {},
  async request(method, params = {}) {
    requests.push({ method, params });
    return await responder(method, params);
  },
};

host.__configure({
  root: ROOT,
  stateDir: STATE,
  settings: {},
  secrets: {},
  transport,
});

// ---- copilot.* is exempt from the 10 s timeout --------------------------
assert.equal(host.timeoutFor('copilot.send'), 0);
assert.equal(host.timeoutFor('copilot.listModels'), 0);
assert.equal(host.timeoutFor('editor.open'), 10_000);
assert.equal(host.timeoutFor('ui.message'), 10 * 60_000);

// ---- the model list ------------------------------------------------------
responder = async (method) => {
  if (method === 'copilot.listModels') {
    return [
      {
        id: 'claude-sonnet-5',
        name: 'Claude Sonnet 5',
        family: 'claude-sonnet-5',
        version: '18.11.0.0',
        maxInputTokens: 0,
        toolCalling: true,
        imageInput: true,
        endpoint: 'GitHub',
      },
      {
        id: 'gpt-4o',
        name: 'GPT-4o',
        family: 'gpt-4o',
        version: '18.11.0.0',
        maxInputTokens: 0,
        toolCalling: null,
        imageInput: null,
        endpoint: 'GitHub',
      },
    ];
  }
  return {};
};
assert.deepEqual(await host.lm.selectChatModels({ vendor: 'openai' }), []);
assert.equal(requests.filter((r) => r.method === 'copilot.listModels').length, 0, 'another vendor costs no RPC');
const models = await host.lm.selectChatModels({ vendor: 'copilot' });
assert.equal(models.length, 2);
assert.equal(models[0].id, 'claude-sonnet-5');
assert.equal(models[0].vendor, 'copilot');
assert.equal(models[0].capabilities.supportsToolCalling, true);
assert.equal(models[0].capabilities.supportsImageToText, true);
assert.equal(models[1].capabilities.supportsToolCalling, undefined);
assert.equal(models[1].maxInputTokens, 0);
assert.equal(await models[0].countTokens('abcdefgh'), 2);
assert.equal(await models[0].countTokens(host.LanguageModelChatMessage.User('abcdefgh')), 2);

// ---- a send with text, image, tools and a live tool call ----------------
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const schema = {
  type: 'object',
  properties: { path: { type: 'string', description: 'File to read.' } },
  required: ['path'],
};
const todoSchema = {
  type: 'object',
  properties: {
    todos: { type: 'array', description: 'The complete plan, in order.' },
  },
  required: ['todos'],
};
const seenConversations = [];
const seenTodoCalls = [];
let toolAnswer;
responder = async (method, params) => {
  if (method === 'copilot.send') {
    seenConversations.push(params.conversationId);
    if (params.tools.length > 0) {
      toolAnswer = await host.invokeToolCallback(
        params.requestId,
        'read_file',
        { path: 'note.txt' },
      );
      await host.invokeToolCallback(params.requestId, 'todo_write', {
        todos:
          '[{"content":"Read note.txt","status":"in_progress"},{"content":"Reply DONE","status":"pending"}]',
      });
      await host.invokeToolCallback(params.requestId, 'todo_write', {
        todos: 'not json',
      });
      const refused = await host.invokeToolCallback(
        params.requestId,
        'write_file',
        { path: 'x' },
      );
      assert.equal(refused.output, 'Tool error: missing');
    }
    return {
      status: 'Success',
      parts: [
        { type: 'reasoning', text: 'thinking' },
        { type: 'text', text: 'the file says' },
      ],
    };
  }
  if (method === 'copilot.cancel') {
    return { ok: true };
  }
  return {};
};

const first = [
  host.LanguageModelChatMessage.User([
    new host.LanguageModelTextPart('read note.txt, then look at the image'),
    new host.LanguageModelDataPart(PNG, 'image/png'),
  ]),
];
const tools = [
  { name: 'read_file', description: 'Read a file.', inputSchema: schema },
  { name: 'todo_write', description: 'Write the plan.', inputSchema: todoSchema },
];
const response = await models[0].sendRequest(
  first,
  {
    tools,
    toolMode: host.LanguageModelChatToolMode.Auto,
    __platoInvokeTool: async (name, args) => {
      if (name === 'read_file') return { ok: true, output: 'file body' };
      if (name === 'todo_write') {
        seenTodoCalls.push(args);
        return { ok: true, output: 'plan written' };
      }
      return { ok: false, output: 'missing' };
    },
  },
  new host.CancellationTokenSource().token,
);
const parts = [];
for await (const part of response.stream) parts.push(part);
assert.equal(parts.length, 1);
assert.equal(parts[0] instanceof host.LanguageModelTextPart, true);
assert.equal(parts[0].value, 'the file says');
assert.equal(response.text, 'the file says');
assert.deepEqual(toolAnswer, { output: 'file body' });

const sent = requests.find((r) => r.method === 'copilot.send');
assert.equal(sent.params.model, 'claude-sonnet-5');
assert.equal(sent.params.family, 'claude-sonnet-5');
assert.equal(sent.params.endpoint, 'GitHub');
assert.equal(sent.params.tools.length, 2);
assert.equal(sent.params.tools[0].name, 'read_file');
assert.deepEqual(sent.params.tools[0].inputSchema, schema);
assert.equal(sent.params.tools[1].name, 'todo_write');
// An array-typed parameter sent as a JSON string is decoded before the
// callback; invalid JSON is left as it was.
assert.equal(Array.isArray(seenTodoCalls[0].todos), true);
assert.equal(seenTodoCalls[0].todos.length, 2);
assert.equal(seenTodoCalls[0].todos[1].content, 'Reply DONE');
assert.equal(seenTodoCalls[1].todos, 'not json');
assert.equal(sent.params.messages.length, 1);
assert.equal(sent.params.messages[0].role, 'user');
assert.deepEqual(sent.params.messages[0].content[0], {
  type: 'text',
  value: 'read note.txt, then look at the image',
});
assert.deepEqual(sent.params.messages[0].content[1], {
  type: 'data',
  mimeType: 'image/png',
  data: PNG.toString('base64'),
});

// A follow-up turn whose history starts with the same first message shares
// the conversationId; a different conversation gets a different one.
await models[0].sendRequest(
  [
    ...first,
    host.LanguageModelChatMessage.Assistant('the file says'),
    host.LanguageModelChatMessage.User('now edit it'),
  ],
  undefined,
  new host.CancellationTokenSource().token,
);
await models[0].sendRequest(
  [host.LanguageModelChatMessage.User('something else entirely')],
  undefined,
  new host.CancellationTokenSource().token,
);
assert.equal(seenConversations[0], seenConversations[1], 'same first message, same conversation');
assert.notEqual(seenConversations[0], seenConversations[2], 'a new first message is a new conversation');
const plain = requests.filter((r) => r.method === 'copilot.send')[1];
assert.equal(plain.params.tools.length, 0);
assert.equal(plain.params.messages.at(-1).role, 'user');
assert.equal(plain.params.messages.at(-1).content[0].value, 'now edit it');

// ---- refusals map to the shared provider's error classes ----------------
const abortSource = new host.CancellationTokenSource();
responder = async (method, params) => {
  if (method === 'copilot.send') {
    return {
      status: 'Failure',
      parts: [
        {
          type: 'diagnostic',
          message:
            'No model found that matches the request: [CopilotModelRequest { Family = nope, RequireExactFamily = True }]',
        },
      ],
    };
  }
  return {};
};
await assert.rejects(
  () => models[0].sendRequest([host.LanguageModelChatMessage.User('hi')], undefined, abortSource.token),
  (error) =>
    error instanceof host.LanguageModelError &&
    error.code === 'NotFound' &&
    /No model found/.test(error.message),
);

responder = async (method) => {
  if (method === 'copilot.send') {
    return { status: 'PremiumQuotaExceeded', parts: [] };
  }
  return {};
};
await assert.rejects(
  () => models[0].sendRequest([host.LanguageModelChatMessage.User('hi')], undefined, abortSource.token),
  (error) => error instanceof host.LanguageModelError && error.code === 'Blocked',
);

// The C# bridge's idle deadline answers Failure with a plain-English error;
// the shim must surface that sentence as the turn's error.
const idleMessage =
  'GitHub Copilot in Visual Studio did not answer within 10 minutes. Plato cancelled the request; send again to retry.';
responder = async (method) => {
  if (method === 'copilot.send') {
    return { status: 'Failure', parts: [], error: idleMessage };
  }
  return {};
};
await assert.rejects(
  () => models[0].sendRequest([host.LanguageModelChatMessage.User('hi')], undefined, abortSource.token),
  (error) =>
    error instanceof Error &&
    !(error instanceof host.LanguageModelError) &&
    error.message === idleMessage,
);

// ---- cancellation sends copilot.cancel and surfaces AbortError ----------
let releaseSend;
const pendingSend = new Promise((resolve) => {
  releaseSend = resolve;
});
responder = async (method) => {
  if (method === 'copilot.send') {
    return await pendingSend;
  }
  if (method === 'copilot.cancel') {
    queueMicrotask(() => releaseSend({ status: 'Cancelled', parts: [] }));
    return { ok: true };
  }
  return {};
};
const cancelSource = new host.CancellationTokenSource();
const cancelled = models[0].sendRequest(
  [host.LanguageModelChatMessage.User('long turn')],
  undefined,
  cancelSource.token,
);
await new Promise((resolve) => setTimeout(resolve, 20));
cancelSource.cancel();
await assert.rejects(
  () => cancelled,
  (error) => error instanceof Error && error.name === 'AbortError',
);
const cancelRequest = requests.find((r) => r.method === 'copilot.cancel');
assert.equal(typeof cancelRequest.params.requestId, 'string');

console.log('copilot-shim: ok');
