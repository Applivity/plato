/**
 * The `vscode` module for the Copilot HOST tests (2026-12-11).
 *
 * Everything behaves exactly as the Visual Studio shim does, except that the
 * Language Model API, authentication and extensions come from the test fake in
 * `fake-lm-vscode.mjs`. That lets `host-harness.mjs` run the packaged host with
 * a fake Copilot, so the composer and the Settings card can be checked against
 * the real extension code.
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
import * as shim from '../../vs/host/shim/vscode';
import * as fake from './fake-lm-vscode.mjs';

export * from '../../vs/host/shim/vscode';

// The three APIs the shim does not have.
export const lm = fake.lm;
export const authentication = fake.authentication;
export const extensions = fake.extensions;

// The shim's commands plus the Copilot ids the sign-in and chat-open flows
// use. Every OTHER id belongs to the host itself (`plato.openChat`, …) and
// must reach the shim's registry, or activation's own commands would vanish.
const COPILOT_COMMANDS = new Set([
  'github.copilot.chat.triggerPermissiveSignIn',
  'workbench.action.chat.open',
  'workbench.action.openChat',
  'workbench.action.chat',
]);

export const commands = {
  ...shim.commands,
  getCommands: (_filterInternal?: boolean): readonly string[] =>
    fake.commands.getCommands(),
  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    if (COPILOT_COMMANDS.has(id)) {
      return fake.commands.executeCommand(id);
    }
    return shim.commands.executeCommand(id, ...args);
  },
};

// The message and stream types must be the fake's classes: the provider tests
// `instanceof` them.
export const LanguageModelTextPart = fake.LanguageModelTextPart;
export const LanguageModelToolCallPart = fake.LanguageModelToolCallPart;
export const LanguageModelToolResultPart = fake.LanguageModelToolResultPart;
export const LanguageModelDataPart = fake.LanguageModelDataPart;
export const LanguageModelError = fake.LanguageModelError;
export const LanguageModelChatMessage = fake.LanguageModelChatMessage;
export const LanguageModelChatToolMode = fake.LanguageModelChatToolMode;
export const CancellationTokenSource = fake.CancellationTokenSource;
