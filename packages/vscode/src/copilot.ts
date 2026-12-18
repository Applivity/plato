/**
 * GitHub Copilot as a Plato provider (2026-12-11, D49gy).
 *
 * Plato stays the agent: its own loop, prompt, tools, approvals and run record.
 * Only model inference is borrowed, through VS Code's Language Model API
 * (`vscode.lm`). The request is served by the GitHub Copilot Chat extension
 * under the person's own Copilot plan, so the plan, its limits and its consent
 * remain Copilot's; Plato never sees a key and never quotes a price.
 *
 * What the API does NOT give us (measured in a 1.142.0 host, 2026-12-11):
 * - no system role, so the system prompt is merged into the first user turn
 *   behind an explicit delimiter (`SYSTEM_BLOCK_OPEN/CLOSE`);
 * - no per-request output cap, so `TurnRequest.maxTokens` is deliberately
 *   UNHONOURED here rather than faked;
 * - no token usage and no stop reason, so usage is estimated (input with the
 *   model's own `countTokens`, output from characters) and the extension marks
 *   the displayed total with `~`, the same fallback mark the CLI uses.
 *
 * These are properties of the API at this version, not of this file. If a later
 * VS Code API adds them, the mapping below is the one place to change.
 */
import * as vscode from 'vscode';
import type {
  CanonicalContent,
  CanonicalMessage,
  CanonicalTool,
  ChatProvider,
  TurnRequest,
  TurnResponse,
} from '@applivity/plato-core';

/**
 * The core live-tool seam (plato-9e, 2026-12-14): a host may run a tool while
 * the request is still open. Core attaches `TurnRequest.invokeTool` only when
 * the provider declares `midTurnTools: true`.
 */
type LiveToolInvoker = NonNullable<TurnRequest['invokeTool']>;

/**
 * The editor's name in copy that would otherwise name one host (2026-12-14).
 * The shared bundle runs in VS Code and Visual Studio; the host states which
 * on its capabilities (`host: 'vs'`). Absent means VS Code, so every existing
 * test keeps its wording without passing anything.
 */
function editorName(host?: string): string {
  return host === 'vs' ? 'Visual Studio' : host === 'cli' ? 'Terminal' : 'VS Code';
}

/** Run-time capability fields the 1.142.0 model object carries but its typings omit. */
declare module 'vscode' {
  interface LanguageModelChat {
    readonly capabilities?: {
      readonly supportsToolCalling?: boolean | number;
      readonly supportsImageToText?: boolean;
    };
  }
}

/** The system block is marked so a long instruction set cannot be mistaken for the ask. */
export const SYSTEM_BLOCK_OPEN = '<<<PLATO SYSTEM INSTRUCTIONS>>>';
export const SYSTEM_BLOCK_CLOSE = '<<<END PLATO SYSTEM INSTRUCTIONS>>>';

/** A model as Settings and the provider need it. Never a price. */
export interface CopilotModelInfo {
  id: string;
  name: string;
  family: string;
  /** The model's opaque version; the validation store is keyed with it. */
  version: string;
  maxInputTokens: number;
  /**
   * True when tools may be offered; a number is the API's maximum tool count.
   * `null` means the model object said nothing (older host), not "no".
   */
  toolCalling: boolean | number | null;
  imageInput: boolean | null;
}

/** Whether Copilot Chat is installed, and whether it has started in this window. */
export interface CopilotExtensionState {
  present: boolean;
  active: boolean;
}

/**
 * 2026-12-11 (Windows): GitHub Copilot Chat ships built in but is not active
 * until its view has been opened once; until then its model list is empty even
 * though the GitHub session exists. This is what the card says instead of
 * calling the person signed out.
 */
export function copilotExtensionState(): CopilotExtensionState {
  const api = (vscode as { extensions?: typeof vscode.extensions }).extensions;
  if (api === undefined || typeof api.getExtension !== 'function') {
    return { present: false, active: false };
  }
  const ext = api.getExtension('GitHub.copilot-chat');
  return { present: ext !== undefined, active: ext?.isActive === true };
}

/**
 * The language-model switchboard fired: models appeared or changed. This is
 * the normal path that moves the card to Ready; the 30 s poll is only a brake.
 */
export function onCopilotModelsChanged(
  listener: () => void,
): { dispose(): void } | undefined {
  const lm = copilotLm() as
    | (typeof vscode.lm & {
        onDidChangeChatModels?: (cb: () => void) => { dispose(): void };
      })
    | undefined;
  if (lm === undefined || typeof lm.onDidChangeChatModels !== 'function') {
    return undefined;
  }
  return lm.onDidChangeChatModels(listener);
}

/**
 * 2026-12-11 (founder, decisive): one sign-in, not two. After the GitHub
 * session appears, activate the Copilot Chat extension itself — on some builds
 * the sign-in command does not exist, and a bare GitHub session leaves its
 * model switchboard empty until its view is opened. This is the supported way
 * to start an extension; the chat view is only the fallback below.
 */
export async function activateCopilotChat(): Promise<boolean> {
  const api = (vscode as { extensions?: typeof vscode.extensions }).extensions;
  if (api === undefined || typeof api.getExtension !== 'function') return false;
  const ext = api.getExtension('GitHub.copilot-chat');
  if (ext === undefined || typeof ext.activate !== 'function') return false;
  try {
    await ext.activate();
    return true;
  } catch {
    return false;
  }
}

/** Open the Copilot Chat view, whichever of the build's commands exists. */
export async function openCopilotChat(): Promise<boolean> {
  const commands = (vscode as { commands?: typeof vscode.commands }).commands;
  if (commands === undefined || typeof commands.getCommands !== 'function') {
    return false;
  }
  let available: readonly string[] = [];
  try {
    available = await commands.getCommands(true);
  } catch {
    return false;
  }
  for (const id of [
    'workbench.action.chat.open',
    'workbench.action.openChat',
    'workbench.action.chat',
  ]) {
    if (available.includes(id)) {
      try {
        await commands.executeCommand(id);
        return true;
      } catch {
        // Try the next known command.
      }
    }
  }
  return false;
}

/** The `vscode.lm` surface, when the host has one (the VS shim does not). */
export function copilotLm(): typeof vscode.lm | undefined {
  const lm = (vscode as { lm?: typeof vscode.lm }).lm;
  return lm !== undefined && typeof lm.selectChatModels === 'function'
    ? lm
    : undefined;
}

/** Copilot models that are signed in and offered in this window. */
export async function listCopilotModels(): Promise<CopilotModelInfo[]> {
  const lm = copilotLm();
  if (lm === undefined) return [];
  const models = await lm.selectChatModels({ vendor: 'copilot' });
  return models.map((model) => ({
    id: model.id,
    name: model.name,
    family: model.family,
    // The Visual Studio model has no Version or maxInputTokens (probe
    // 2026-12-14). Keep a stable key and never let an absent window break the
    // list or the context estimate.
    version:
      typeof model.version === 'string' && model.version.length > 0
        ? model.version
        : '0',
    maxInputTokens:
      typeof model.maxInputTokens === 'number' &&
      Number.isFinite(model.maxInputTokens) &&
      model.maxInputTokens > 0
        ? model.maxInputTokens
        : 0,
    toolCalling:
      model.capabilities?.supportsToolCalling === undefined
        ? null
        : model.capabilities.supportsToolCalling,
    imageInput:
      model.capabilities?.supportsImageToText === undefined
        ? null
        : model.capabilities.supportsImageToText,
  }));
}

/**
 * The GitHub session this window holds, asked with NO scope request
 * (2026-12-11). The auth log showed the session carries `read:user,user:email`
 * and never `copilot`: asking for `['copilot']` matched nothing, so a
 * signed-in window read as signed out while the stored connection said
 * connected. The real scopes are logged once for the record.
 *
 * `state` separates "no session" from "the lookup itself failed": a failed
 * lookup must never be reported as signed out (2026-12-11, second round).
 */
export type CopilotSessionLookup = {
  state: 'present' | 'absent' | 'unknown';
  scopes: readonly string[];
};

let scopesLogged = false;
export async function copilotGithubSession(): Promise<CopilotSessionLookup> {
  const auth = (vscode as { authentication?: typeof vscode.authentication })
    .authentication;
  if (auth === undefined || typeof auth.getSession !== 'function') {
    // No authentication API at all: nothing can sign in here.
    return { state: 'absent', scopes: [] };
  }
  try {
    const session = await auth.getSession('github', [], {
      createIfNone: false,
      silent: true,
    });
    if (session === undefined) return { state: 'absent', scopes: [] };
    const scopes = Array.isArray(session.scopes) ? session.scopes : [];
    if (!scopesLogged) {
      scopesLogged = true;
      console.warn(
        '[plato] GitHub session scopes: ' + (scopes.join(' ') || '(none)'),
      );
    }
    return { state: 'present', scopes };
  } catch {
    return { state: 'unknown', scopes: [] };
  }
}

/**
 * Is there a GitHub session in this window, silently? It never prompts. A
 * failed lookup is NOT "no session" — callers that need that distinction use
 * `copilotGithubSession` directly.
 */
export async function copilotSessionPresent(): Promise<boolean> {
  return (await copilotGithubSession()).state === 'present';
}

/**
 * Start Copilot's own sign-in (2026-12-11).
 *
 * ONLY Copilot's command runs. A `getSession('github', ['copilot'],
 * {createIfNone: true})` fallback was removed: the GitHub session never grants
 * that scope, so the request could only re-prompt — the "sign in again" loop
 * the founder hit. When the command is absent the card offers the Copilot Chat
 * view instead. The session is then read silently, with no scope request, to
 * tell "signed in, no models yet" from "the browser flow was cancelled".
 */
export async function copilotSignIn(
  options: { waitMs?: number } = {},
): Promise<'signed-in' | 'no-models' | 'cancelled' | 'unavailable' | 'failed'> {
  const commands = (vscode as { commands?: typeof vscode.commands }).commands;
  const copilotCommand = 'github.copilot.chat.triggerPermissiveSignIn';
  let available: readonly string[] = [];
  if (commands !== undefined && typeof commands.getCommands === 'function') {
    try {
      available = await commands.getCommands(true);
    } catch {
      available = [];
    }
  }
  if (commands === undefined || !available.includes(copilotCommand)) {
    return 'unavailable';
  }
  try {
    await commands.executeCommand(copilotCommand);
  } catch {
    return 'failed';
  }

  // The models register a moment after the account lands (and the person may
  // be in the browser). Saying "signed in" while the card still reads signed
  // out was the wrong answer; the wait ends in an honest result either way.
  // This wait never signs in again: the command above is the only prompt.
  const ready = await waitForCopilotModels({ waitMs: options.waitMs ?? 60_000 });
  if (ready === 'ready') return 'signed-in';
  if (ready === 'unavailable') return 'unavailable';
  // No session after the flow: the person dismissed the browser page. An
  // unknown lookup claims nothing either way.
  if ((await copilotGithubSession()).state === 'absent') return 'cancelled';
  return 'no-models';
}

/**
 * The ref to move a stale Copilot selection to, or null (2026-12-11). Models
 * are the primary truth: when the stored choice is a Copilot model the live
 * list no longer offers, the composer must move to the first offered model.
 */
export function copilotSelectionReset(
  preferred: string,
  offeredIds: readonly string[],
): string | null {
  const colon = preferred.indexOf(':');
  if (colon <= 0 || preferred.slice(0, colon) !== 'copilot') return null;
  if (offeredIds.includes(preferred.slice(colon + 1))) return null;
  return offeredIds.length > 0 ? 'copilot:' + offeredIds[0] : null;
}

/**
 * The card's "Check again": nudge Copilot's own flow and re-list the models.
 * Returns 'ready' when models exist, 'no-models' when the sign-in is there but
 * Copilot lists nothing, 'unavailable' when this host has no Language Model API.
 */
export async function recheckCopilot(
  options: { waitMs?: number; intervalMs?: number } = {},
): Promise<'ready' | 'no-models' | 'unavailable'> {
  if (copilotLm() === undefined) return 'unavailable';
  // Check again may open the chat view (visible action, and it can wake
  // Copilot) but must never raise a sign-in prompt: that belongs to the
  // person's Sign in click alone (2026-12-11 sign-in loop).
  await openCopilotChat();
  return await waitForCopilotModels({
    waitMs: options.waitMs ?? 10_000,
    intervalMs: options.intervalMs ?? 2_000,
  });
}

/** What one validation request proved about a model (2026-12-11). */
export type CopilotProbeOutcome =
  | { kind: 'ok' }
  | { kind: 'not-usable'; reason: string }
  | { kind: 'inconclusive'; reason: string };

/**
 * The platform's own sentences that mean "this model cannot serve a run". The
 * patterns GATE the verdict; the sentence itself is what gets recorded and
 * shown (2026-12-11, second round) — the copy is the platform's, not ours.
 */
const NOT_USABLE_PATTERNS: { match: RegExp; fallback: string }[] = [
  {
    match: /only available to VS Code core/i,
    fallback: 'only available to VS Code core',
  },
  {
    match: /Auto mode needs a prompt or a command/i,
    fallback: 'cannot continue after a tool result',
  },
];

/** The platform's refusal sentence, or null (2026-12-11). */
export function copilotRefusalReason(message: string): string | null {
  for (const pattern of NOT_USABLE_PATTERNS) {
    if (pattern.match.test(message)) {
      return message.trim() || pattern.fallback;
    }
  }
  return null;
}

/** The store is per model id AND version: Copilot changes both between builds. */
export function copilotValidationKey(id: string, version: string): string {
  return id + '@' + version;
}

export interface CopilotValidationRecord {
  ok: boolean;
  reason?: string;
}

/** One tiny request to the model Plato would actually use. No list-wide probes. */
export async function probeCopilotModel(id: string): Promise<CopilotProbeOutcome> {
  const lm = copilotLm();
  if (lm === undefined) return { kind: 'inconclusive', reason: 'no Language Model API' };
  let models: readonly vscode.LanguageModelChat[] = [];
  try {
    models = await lm.selectChatModels({ vendor: 'copilot' });
  } catch {
    return { kind: 'inconclusive', reason: 'model list unavailable' };
  }
  const model = models.find((m) => m.id === id);
  if (model === undefined) return { kind: 'inconclusive', reason: 'model not found' };
  try {
    // 2026-12-11 (founder): no `justification`. VS Code shows one only when
    // one is given ("Justification: …"); without it the dialog is the plain
    // one-time access question, which is the whole of what we want to say.
    const response = await model.sendRequest([
      vscode.LanguageModelChatMessage.User('Reply with OK.'),
    ]);
    for await (const _part of response.stream) {
      // One request is the point; the text does not matter.
    }
    return { kind: 'ok' };
  } catch (error) {
    const code =
      typeof (error as { code?: unknown }).code === 'string'
        ? String((error as { code?: unknown }).code)
        : '';
    // Quota/permission say something about the account or the moment, never
    // about the model; those must not brand it.
    if (code === 'Blocked' || code === 'NoPermissions') {
      return { kind: 'inconclusive', reason: code };
    }
    const raw = error instanceof Error ? error.message : '';
    const reason = copilotRefusalReason(raw);
    if (reason !== null) return { kind: 'not-usable', reason };
    return { kind: 'inconclusive', reason: raw || 'unknown error' };
  }
}

/** The longest short reason before the platform sentence is worth repeating. */
export const COPILOT_REASON_MAX = 120;

/**
 * The short label shown above the platform's sentence for a model that cannot
 * serve agent runs (2026-12-11, founder's Option A). A refusal we recognise
 * reads as plain words; anything else is the platform's own sentence,
 * truncated so a long one cannot flood the card.
 */
export function copilotShortReason(sentence: string, host?: string): string {
  if (/only available to VS Code core/i.test(sentence)) {
    return 'Reserved by ' + editorName(host) + ' for its own use';
  }
  const text = sentence.trim().replace(/\s+/g, ' ');
  return text.length > COPILOT_REASON_MAX
    ? text.slice(0, COPILOT_REASON_MAX).trimEnd() + '…'
    : text;
}

/** True when the short reason had to cut the platform sentence (2026-12-11). */
export function copilotReasonTruncated(sentence: string): boolean {
  return (
    sentence.trim().replace(/\s+/g, ' ').length > COPILOT_REASON_MAX &&
    !/only available to VS Code core/i.test(sentence)
  );
}

/**
 * Validate EVERY model the list offers, once per id@version (2026-12-11,
 * second round): the earlier rule probed only the persisted choice, so an
 * unprobed `auto` stayed selectable in the composer forever. Each unknown
 * model gets one tiny request; the pass is capped at the list size or 10,
 * whichever is smaller. A quota/permission answer is an account fact, not a
 * model fact, so it stops the pass and brands nothing. Known models (proven or
 * proven bad) cost no request; a new version has a new key and is revalidated
 * once.
 */
export async function validateCopilotPass(options: {
  models: CopilotModelInfo[];
  known: Record<string, CopilotValidationRecord | undefined>;
  probe: (id: string) => Promise<CopilotProbeOutcome>;
  maxProbes?: number;
}): Promise<{
  outcomes: { id: string; version: string; outcome: CopilotProbeOutcome }[];
  stopped: 'quota' | null;
}> {
  const cap = Math.min(options.maxProbes ?? 10, options.models.length);
  const outcomes: { id: string; version: string; outcome: CopilotProbeOutcome }[] = [];
  let probes = 0;
  for (const model of options.models) {
    if (probes >= cap) break;
    const key = copilotValidationKey(model.id, model.version);
    if (options.known[key] !== undefined) continue;
    probes += 1;
    const outcome = await options.probe(model.id);
    outcomes.push({ id: model.id, version: model.version, outcome });
    // Blocked / NoPermissions describe the account or the moment. Stop: the
    // remaining requests would learn nothing about their models.
    if (
      outcome.kind === 'inconclusive' &&
      (outcome.reason === 'Blocked' || outcome.reason === 'NoPermissions')
    ) {
      return { outcomes, stopped: 'quota' };
    }
  }
  return { outcomes, stopped: null };
}

/**
 * Wait for Copilot's models without ever starting a sign-in (2026-12-11).
 * Activation is attempted; the chat view opens once as a late fallback. This
 * is what session-change and model-change handlers may call — never the
 * sign-in command, which is reserved for the person's own click.
 */
export async function waitForCopilotModels(
  options: { waitMs?: number; intervalMs?: number } = {},
): Promise<'ready' | 'no-models' | 'unavailable'> {
  if (copilotLm() === undefined) return 'unavailable';
  await activateCopilotChat();
  const waitMs = options.waitMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 2_000;
  const until = Date.now() + waitMs;
  let openedChat = false;
  for (;;) {
    try {
      if ((await listCopilotModels()).length > 0) return 'ready';
    } catch {
      // Next tick.
    }
    if (Date.now() >= until) return 'no-models';
    if (!openedChat && Date.now() > until - waitMs + 10_000) {
      openedChat = true;
      await openCopilotChat();
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** The code and a plain sentence for a refused LM request. */
function copilotRefusal(error: unknown, host?: string): { code: string; message: string } {
  const lmError = languageModelError();
  const isLm = lmError !== undefined && error instanceof lmError;
  const code = isLm && error.code !== '' ? error.code : 'Unknown';
  if (!isLm && error instanceof Error && error.message.trim() !== '') {
    // A provider-thrown sentence, e.g. "Model X is only available to VS Code
    // core." or the model server's own refusal. It is plainer than anything
    // this file could guess, so it is passed through unchanged.
    return { code, message: error.message.trim() };
  }
  return { code, message: refusalSentence(code, host) };
}

function languageModelError(): typeof vscode.LanguageModelError | undefined {
  return (vscode as { LanguageModelError?: typeof vscode.LanguageModelError })
    .LanguageModelError;
}

/**
 * LanguageModelDataPart arrived after the 1.103 typings this package compiles
 * against. It exists in the 1.142 host and is how images and documents are
 * carried; where it does not exist, the message says so instead of crashing.
 */
interface DataPartClass {
  image(data: Uint8Array, mime: string): unknown;
  new (data: Uint8Array, mime: string): unknown;
}

function dataPartClass(): DataPartClass | undefined {
  return (vscode as { LanguageModelDataPart?: DataPartClass }).LanguageModelDataPart;
}

function imagePart(data: Uint8Array, mime: string, host?: string): unknown {
  const cls = dataPartClass();
  if (cls === undefined) {
    const editor = editorName(host);
    throw new Error(
      `This ${editor} version cannot send images through GitHub Copilot. Update ${editor}, or attach the image to a provider with an API key.`,
    );
  }
  return cls.image(data, mime);
}

function filePart(data: Uint8Array, mime: string, host?: string): unknown {
  const cls = dataPartClass();
  if (cls === undefined) {
    const editor = editorName(host);
    throw new Error(
      `This ${editor} version cannot send files through GitHub Copilot. Update ${editor}, or attach the file to a provider with an API key.`,
    );
  }
  return new cls(data, mime);
}

/**
 * The content arrays cross the version gap: these parts are accepted by the
 * host (LanguageModelDataPart is in 1.142) while the 1.103 typings this
 * package compiles against predate the class. The cast carries that gap; it
 * does not change the shape of what is sent.
 */
function userMessage(parts: unknown[]): vscode.LanguageModelChatMessage {
  return vscode.LanguageModelChatMessage.User(
    parts as Parameters<typeof vscode.LanguageModelChatMessage.User>[0],
  );
}

function assistantMessage(parts: unknown[]): vscode.LanguageModelChatMessage {
  return vscode.LanguageModelChatMessage.Assistant(
    parts as Parameters<typeof vscode.LanguageModelChatMessage.Assistant>[0],
  );
}

/**
 * One sentence per LanguageModelError code. They say what happened and what to
 * do next; none promises a model, a price or a reset time, and none retries —
 * a refused request is not made twice.
 */
export function refusalSentence(code: string, host?: string): string {
  switch (code) {
    case 'NoPermissions':
      return `GitHub Copilot refused the request. Allow Plato to use Copilot when ${editorName(host)} asks, or sign in to Copilot in this window, then try again.`;
    case 'Blocked':
      return "GitHub Copilot refused the request: this Copilot plan's limit for the model was reached. Wait for the limit to reset or choose another model.";
    case 'NotFound':
      return 'That Copilot model is no longer available. Choose another model in Settings → Providers.';
    default:
      return 'GitHub Copilot could not answer that request. Try again, or choose another model in Settings → Providers.';
  }
}

/** The bytes of a base64 payload without its `data:` prefix, when one slipped in. */
function base64Bytes(data: string): Uint8Array {
  const comma = data.startsWith('data:') ? data.indexOf(',') : -1;
  return new Uint8Array(Buffer.from(comma >= 0 ? data.slice(comma + 1) : data, 'base64'));
}

function toolCallingOf(model: vscode.LanguageModelChat): boolean | number | null {
  const capability = model.capabilities?.supportsToolCalling;
  return capability === undefined ? null : capability;
}

/**
 * The system prompt has no System message to ride in. It is prefixed to the
 * FIRST user turn inside a marked block, which keeps the whole instruction set
 * together and leaves the person's own words last, where the model reads them.
 */
export function mergeSystem(first: string, system: string): string {
  return (
    SYSTEM_BLOCK_OPEN +
    '\n' +
    system +
    '\n' +
    SYSTEM_BLOCK_CLOSE +
    '\n\nThe user message follows.\n\n' +
    first
  );
}

/** Canonical content -> the parts a LanguageModelChatMessage accepts. */
function messageParts(message: CanonicalMessage, host?: string): unknown[] {
  const parts: unknown[] = [];
  for (const block of message.content) {
    switch (block.type) {
      case 'text':
        parts.push(new vscode.LanguageModelTextPart(block.text));
        break;
      case 'tool_use':
        parts.push(
          new vscode.LanguageModelToolCallPart(block.id, block.name, block.input),
        );
        break;
      case 'tool_result':
        // The API keeps an error flag off the part. An error result says so in
        // the text, which is also what the model reads.
        parts.push(
          new vscode.LanguageModelToolResultPart(block.toolUseId, [
            new vscode.LanguageModelTextPart(
              block.isError ? 'Tool error: ' + block.content : block.content,
            ),
          ]),
        );
        break;
      case 'image':
        parts.push(imagePart(base64Bytes(block.data), block.mime, host));
        break;
      case 'document':
        // The API has no document part; a data part is the only route, and
        // acceptance is the model's. If it refuses, its own error is reported.
        parts.push(filePart(base64Bytes(block.data), 'application/pdf', host));
        break;
    }
  }
  return parts;
}

/** Canonical tools -> the API's tool definitions. */
function toolDefinitions(tools: readonly CanonicalTool[]): vscode.LanguageModelChatTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
  }));
}

/** Estimate of tokens in a string, used only when the model cannot count. */
function roughTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Copilot behind Plato's ChatProvider contract.
 *
 * One instance is stateless beyond the host's `vscode.lm`; the model is chosen
 * per turn from the composite ref (`copilot:<model id>`), so a model switch in
 * the composer needs no new instance.
 */
/**
 * 2026-12-18: how long a Copilot request may stay silent before Plato cancels
 * it. A stream that sends nothing for this long is a hung request; the cancel
 * lets the run end with a clear sentence instead of waiting for ever.
 */
export const STREAM_IDLE_TIMEOUT_MS = 120_000;

export class CopilotProvider implements ChatProvider {
  readonly id = 'copilot' as const;
  /**
   * Only the Visual Studio host runs tools through the live callback mid-turn
   * (2026-12-14). VS Code's Language Model API has no such callback, so its
   * provider keeps the ordinary post-turn tool_use path.
   */
  readonly midTurnTools: boolean;

  /**
   * The host's kind (`vs` names Visual Studio in refusal copy). The idle
   * timeout is a second argument so tests can exercise the cancel path
   * without waiting two minutes.
   */
  constructor(
    private readonly host?: string,
    private readonly idleTimeoutMs: number = STREAM_IDLE_TIMEOUT_MS,
  ) {
    this.midTurnTools = host === 'vs';
  }

  async completeTurn(req: TurnRequest): Promise<TurnResponse> {
    const lm = copilotLm();
    if (lm === undefined) {
      throw new Error(
        'GitHub Copilot is not available in this host. Use a provider with an API key instead.',
      );
    }
    const ref = req.model.includes(':')
      ? req.model.slice(req.model.indexOf(':') + 1)
      : req.model;
    const models = await lm.selectChatModels({ vendor: 'copilot' });
    const model =
      models.find((m) => m.id === ref) ??
      models.find((m) => m.family === ref) ??
      models.find((m) => m.name === ref) ??
      models[0];
    if (model === undefined) {
      throw new Error(
        'No GitHub Copilot models are available. Sign in to GitHub Copilot in this window, then try again.',
      );
    }

    const toolCalling = toolCallingOf(model);
    if (req.tools.length > 0 && toolCalling === false) {
      throw new Error(
        'This Copilot model cannot call tools, so Plato cannot use it for a run. Choose another model in Settings → Providers.',
      );
    }
    // 2026-12-11 capture: a model without image input answers a request that
    // carries one with "image media type not supported". Say it before the
    // request, and name the fix.
    const carriesImage = req.messages.some((message) =>
      message.content.some(
        (block) => block.type === 'image' || block.type === 'document',
      ),
    );
    if (carriesImage && model.capabilities?.supportsImageToText === false) {
      throw new Error(
        'This Copilot model cannot accept images or PDFs. Choose a model that supports them in Settings → Providers, or remove the attachment.',
      );
    }

    // The system prompt rides in the first user turn; the API has no system role.
    const messages: vscode.LanguageModelChatMessage[] = [];
    let system = req.system;
    for (const message of req.messages) {
      if (system !== '' && message.role === 'user') {
        const first = message.content[0];
        const content: CanonicalMessage['content'] =
          first !== undefined && first.type === 'text'
            ? [
                { type: 'text', text: mergeSystem(first.text, system) },
                ...message.content.slice(1),
              ]
            : [
                { type: 'text', text: mergeSystem('', system) },
                ...message.content,
              ];
        messages.push(userMessage(messageParts({ ...message, content }, this.host)));
        system = '';
        continue;
      }
      messages.push(
        message.role === 'assistant'
          ? assistantMessage(messageParts(message, this.host))
          : userMessage(messageParts(message, this.host)),
      );
    }
    if (system !== '') {
      // A conversation with no user turn is not a real run; keep the
      // instruction anyway rather than silently dropping it.
      messages.push(userMessage([new vscode.LanguageModelTextPart(mergeSystem('', system))]));
    }

    const tools = toolDefinitions(req.tools);
    // 2026-12-14 (plato-9e): core may lend the loop's tool runner to the
    // provider. The VS shim reads this non-standard option and runs each tool
    // mid-request; real VS Code ignores it. A wrapper records that the live
    // callback ran, because the calls it handled must NOT come back as
    // tool_use blocks — the loop would execute them a second time.
    const liveInvoke = (
      req as TurnRequest & { invokeTool?: LiveToolInvoker }
    ).invokeTool;
    let liveInvoked = false;
    // 2026-12-18: the mid-turn exchanges this request carried. They are part
    // of the request's tokens even though the loop's `messages` never see
    // them (the provider ran the tools itself), so the usage estimate counts
    // them below.
    const liveExchanges: Array<{ name: string; args: unknown; output: string }> = [];
    const live = liveInvoke === undefined
      ? undefined
      : async (name: string, args: unknown): Promise<{ ok: boolean; output: string }> => {
          liveInvoked = true;
          const result = await liveInvoke(name, args);
          const output =
            typeof result?.output === 'string'
              ? result.output
              : String(result?.output ?? '');
          liveExchanges.push({ name, args, output });
          return result;
        };
    const requestOptions: (vscode.LanguageModelChatRequestOptions & {
      __platoInvokeTool?: LiveToolInvoker;
    }) | undefined =
      tools.length > 0
        ? {
            tools,
            toolMode: vscode.LanguageModelChatToolMode.Auto,
            ...(live === undefined ? {} : { __platoInvokeTool: live }),
          }
        : undefined;
    const source = new vscode.CancellationTokenSource();
    const abort = () => source.cancel();
    if (req.signal !== undefined) {
      if (req.signal.aborted) source.cancel();
      else req.signal.addEventListener('abort', abort, { once: true });
    }

    const content: CanonicalContent[] = [];
    let text = '';
    let pending = '';
    const flush = () => {
      if (pending !== '') {
        content.push({ type: 'text', text: pending });
        pending = '';
      }
    };

    // 2026-12-18: a silent Copilot stream (no part at all for the idle
    // timeout) is cancelled with a clear error instead of hanging the run.
    let timedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const armIdle = (): void => {
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOut = true;
        source.cancel();
      }, this.idleTimeoutMs);
    };
    const timeoutSentence = (): string => {
      const waited = this.idleTimeoutMs >= 1000
        ? `${Math.round(this.idleTimeoutMs / 1000)} seconds`
        : `${this.idleTimeoutMs} ms`;
      return (
        `GitHub Copilot stopped answering: no response for ${waited}, so Plato cancelled the request. ` +
        'Try again, or choose another Copilot model in Settings → Providers.'
      );
    };

    try {
      armIdle();
      const response = await model.sendRequest(
        messages,
        // No `justification` (2026-12-11, founder): VS Code renders one only
        // when given, as a "Justification: …" line. The dialog's own sentence
        // is enough; the card already says what is sent and whose plan governs.
        requestOptions,
        source.token,
      );
      armIdle();
      for await (const part of response.stream) {
        armIdle();
        if (part instanceof vscode.LanguageModelTextPart) {
          pending += part.value;
          text += part.value;
          req.onDelta?.(part.value);
        } else if (part instanceof vscode.LanguageModelToolCallPart) {
          flush();
          content.push({
            type: 'tool_use',
            id: part.callId,
            name: part.name,
            input:
              typeof part.input === 'object' && part.input !== null
                ? (part.input as Record<string, unknown>)
                : {},
          });
        }
        // DataParts and future part types are not part of Plato's content
        // model (thinking, images back); ignoring them is deliberate.
      }
      flush();
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      if (timedOut) throw new Error(timeoutSentence());
      // The Visual Studio service answers a cancelled request with Success
      // and no parts (probe 2026-12-14). The caller's aborted token is the
      // truth; an empty answer is not a completed turn.
      if (req.signal?.aborted === true) {
        throw new Error('cancelled');
      }
    } catch (error) {
      if (timedOut) throw new Error(timeoutSentence());
      if (req.signal?.aborted === true) {
        const cancelled = new Error('cancelled');
        cancelled.name = 'AbortError';
        throw cancelled;
      }
      const raw = error instanceof Error ? error.message : '';
      if (/only available to VS Code core/i.test(raw)) {
        throw new Error(
          `GitHub Copilot reserves this model for ${editorName(this.host)} itself, so Plato cannot run on it. Choose a different Copilot model in Settings → Providers.`,
        );
      }
      if (/Auto mode needs a prompt or a command/i.test(raw)) {
        // 2026-12-11 (Windows): measured. "auto" routes only a prompt or a
        // command; Plato's second turn carries only the tool result.
        const where = this.host === 'vs' ? ' in Visual Studio' : '';
        throw new Error(
          `GitHub Copilot's Auto routing${where} cannot answer a follow-up that carries only a tool result. Choose a specific Copilot model in Settings → Providers.`,
        );
      }
      throw new Error(copilotRefusal(error, this.host).message);
    } finally {
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      req.signal?.removeEventListener('abort', abort);
      source.dispose();
    }

    // A host that ran the tools through the live callback already has their
    // results in this response. Drop the echoed calls so the loop does not run
    // them again. A host that ignored the callback never sets liveInvoked, so
    // VS Code's tool_use blocks are unchanged.
    const finalContent: CanonicalContent[] = liveInvoked
      ? content.filter((b) => b.type !== 'tool_use')
      : content;

    // Usage is an ESTIMATE: the API reports none. Input uses the model's own
    // tokenizer; output has only the text to go on. The extension marks the
    // displayed total with `~` for this provider.
    let inputTokens = 0;
    for (const message of messages) {
      try {
        inputTokens += await model.countTokens(message);
      } catch {
        inputTokens += roughTokens(JSON.stringify(message.content));
      }
    }
    if (tools.length > 0) inputTokens += roughTokens(JSON.stringify(tools));
    // 2026-12-18: a mid-turn exchange (the model's tool call and the tool's
    // result) was carried by this request. The loop's messages never hold it
    // because the provider ran the tool itself, so count it here: its result
    // is input the model saw, its call is output the model produced.
    const liveCalls = liveExchanges
      .map((ex) => JSON.stringify({ name: ex.name, args: ex.args }))
      .join('');
    if (liveCalls.length > 0) {
      inputTokens += roughTokens(liveCalls);
      for (const ex of liveExchanges) inputTokens += roughTokens(ex.output);
    }
    const outputTokens = roughTokens(
      text +
        JSON.stringify(finalContent.filter((b) => b.type === 'tool_use')) +
        liveCalls,
    );

    return {
      content: finalContent,
      usage: { inputTokens, outputTokens },
      stopReason: finalContent.some((b) => b.type === 'tool_use')
        ? 'tool_use'
        : 'stop',
    };
  }
}
