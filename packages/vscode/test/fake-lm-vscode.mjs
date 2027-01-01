// A fake `vscode` module for the Copilot provider's unit tests (2026-12-11).
//
// The provider is bundled with esbuild with `vscode` aliased to this file, so
// the parts and errors a scripted model returns are built by the SAME classes
// the provider tests with `instanceof`. The test configures behaviour through
// `globalThis.__lmFake`, which both copies share.
export class LanguageModelTextPart {
  constructor(value) {
    this.value = value;
  }
}

export class LanguageModelToolCallPart {
  constructor(callId, name, input) {
    this.callId = callId;
    this.name = name;
    this.input = input;
  }
}

export class LanguageModelToolResultPart {
  constructor(callId, content) {
    this.callId = callId;
    this.content = content;
  }
}

export class LanguageModelDataPart {
  constructor(data, mimeType) {
    this.data = data;
    this.mimeType = mimeType;
  }
  static image(data, mime) {
    return new LanguageModelDataPart(data, mime);
  }
}

export class LanguageModelError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
  static NoPermissions(message) {
    return new LanguageModelError(message, 'NoPermissions');
  }
  static Blocked(message) {
    return new LanguageModelError(message, 'Blocked');
  }
  static NotFound(message) {
    return new LanguageModelError(message, 'NotFound');
  }
}

export class LanguageModelChatMessage {
  constructor(role, content) {
    this.role = role;
    this.content = content;
  }
  static User(content) {
    return new LanguageModelChatMessage(1, content);
  }
  static Assistant(content) {
    return new LanguageModelChatMessage(2, content);
  }
}

export const LanguageModelChatToolMode = { Auto: 1, Required: 2 };

export class CancellationTokenSource {
  constructor() {
    this.listeners = [];
    this.token = {
      isCancellationRequested: false,
      onCancellationRequested: (listener) => {
        this.listeners.push(listener);
        return { dispose() {} };
      },
    };
  }
  cancel() {
    this.token.isCancellationRequested = true;
    for (const listener of this.listeners.splice(0)) listener();
  }
  dispose() {}
}

const state = () => globalThis.__lmFake ?? { models: [], requests: [] };

function partOf(step) {
  switch (step.kind) {
    case 'text':
      return new LanguageModelTextPart(step.text);
    case 'toolCall':
      return new LanguageModelToolCallPart(step.callId, step.name, step.input);
    default:
      return undefined;
  }
}

export function modelFor(spec) {
  const model = {
    id: spec.id ?? 'fake-model',
    name: spec.name ?? spec.id ?? 'Fake Model',
    vendor: 'copilot',
    family: spec.family ?? 'fake',
    version: '1',
    maxInputTokens: spec.maxInputTokens ?? 100000,
    ...(spec.capabilities === undefined ? {} : { capabilities: spec.capabilities }),
    ...(spec.omitCountTokens === true
      ? {}
      : {
          async countTokens(input) {
            const text = typeof input === 'string' ? input : JSON.stringify(input.content);
            return Math.ceil(text.length / 4);
          },
        }),
    async sendRequest(messages, options, token) {
      const shared = state();
      shared.requests.push({ model: model.id, messages, options, token });
      const script = typeof spec.script === 'function'
        ? spec.script(options)
        : (spec.script ?? [{ kind: 'text', text: 'ok' }]);
      const stream = {
        async *[Symbol.asyncIterator]() {
          for (const step of script) {
            if (step.kind === 'plainError') {
              throw new Error(step.message ?? 'plain provider failure');
            }
            if (step.kind === 'error') {
              throw new LanguageModelError(
                step.message ?? 'refused',
                step.code ?? 'Unknown',
              );
            }
            if (step.kind === 'delay') {
              // A slow first token (2026-12-15): lets a host test overlap
              // validation passes.
              await new Promise((resolve) => setTimeout(resolve, step.ms ?? 50));
              continue;
            }
            if (step.kind === 'wait') {
              await new Promise((resolve) => {
                if (token && token.isCancellationRequested) resolve();
                else if (token) token.onCancellationRequested(resolve);
                else setTimeout(resolve, 50);
              });
              throw new LanguageModelError('cancelled', 'Unknown');
            }
            if (step.kind === 'liveInvoke') {
              const fn = options && options.__platoInvokeTool;
              if (typeof fn !== 'function') {
                throw new Error('the live tool callback was not passed');
              }
              const result = await fn(step.name, step.input);
              shared.liveResults = (shared.liveResults ?? []).concat(result);
              continue;
            }
            if (step.kind === 'emptyOnCancel') {
              // The Visual Studio service answers a cancelled request with
              // Success and no parts (probe 2026-12-14).
              await new Promise((resolve) => {
                if (!token || token.isCancellationRequested) resolve();
                else token.onCancellationRequested(resolve);
              });
              return;
            }
            const part = partOf(step);
            if (part !== undefined) yield part;
          }
        },
      };
      return { stream, text: (async function* () {})() };
    },
  };
  if (spec.omitVersion === true) delete model.version;
  if (spec.omitMaxInputTokens === true) delete model.maxInputTokens;
  return model;
}

export const authentication = {
  async getSession(provider, scopes, options) {
    const shared = state();
    shared.authCalls = shared.authCalls ?? [];
    shared.authCalls.push({ provider, scopes, options });
    const mode = shared.authMode ?? 'ok';
    if (mode === 'throw') throw new Error('auth failed');
    if (mode === 'cancel') return undefined;
    // A real VS Code GitHub session carries read:user / user:email, never a
    // `copilot` scope; the tests set sessionScopes to model that.
    return { id: 'session', scopes: shared.sessionScopes ?? [] };
  },
  // 2026-12-11: the host listens for session changes. A test fires them with
  // `fireSessionChange()` below to prove the sign-out path.
  onDidChangeSessions(listener) {
    const shared = state();
    shared.sessionListeners = (shared.sessionListeners ?? []).concat(listener);
    return { dispose() {} };
  },
};

/**
 * Fire the session-change event, as VS Code does. The real consumer event
 * carries ONLY the provider (1.150 typings and runtime agree), so the host
 * reads the direction from the session at the event; a test sets `authMode`
 * first: 'cancel' models a sign-out, 'ok' a sign-in.
 */
export function fireSessionChange() {
  const shared = state();
  for (const listener of shared.sessionListeners ?? []) {
    listener({ provider: { id: 'github', label: 'GitHub' } });
  }
}

/** Fire the model-list event, as Copilot does when it re-registers models. */
export function fireModelChange() {
  const shared = state();
  for (const listener of shared.modelListeners ?? []) listener();
}

export const extensions = {
  getExtension(id) {
    const shared = state();
    const e = shared.extension;
    if (e === undefined || e.present !== true) return undefined;
    return {
      id,
      isActive: e.active === true,
      async activate() {
        shared.activateCalls = (shared.activateCalls ?? 0) + 1;
        e.active = true;
        return {};
      },
    };
  },
};

export const commands = {
  async getCommands() {
    const shared = state();
    return shared.commands ?? [];
  },
  async executeCommand(id) {
    const shared = state();
    shared.commandsRun = (shared.commandsRun ?? []).concat(id);
    if ((shared.commandFails ?? []).includes(id)) throw new Error('command failed');
    return undefined;
  },
};

export const lm = {
  async selectChatModels(selector) {
    const shared = state();
    shared.selects = (shared.selects ?? 0) + 1;
    // D49kz: a test can hold the model listing on a promise, so it can prove
    // what the host posts before Copilot answers.
    if (typeof shared.selectGate === 'function') await shared.selectGate();
    // Model discovery can lag a sign-in: appearAfter models how many queries
    // return nothing before the list exists.
    if (
      shared.appearAfter !== undefined &&
      shared.selects <= shared.appearAfter
    ) {
      return [];
    }
    const all = (shared.models ?? []).map((spec) => modelFor(spec));
    if (selector === undefined) return all;
    return all.filter(
      (model) =>
        (selector.vendor === undefined || model.vendor === selector.vendor) &&
        (selector.family === undefined || model.family === selector.family) &&
        (selector.id === undefined || model.id === selector.id),
    );
  },
  onDidChangeChatModels(listener) {
    const shared = state();
    shared.modelListeners = (shared.modelListeners ?? []).concat(listener);
    return { dispose() {} };
  },
};

export function resetFake(spec) {
  globalThis.__lmFake = {
    models: spec.models ?? [],
    requests: [],
  };
  return globalThis.__lmFake;
}
