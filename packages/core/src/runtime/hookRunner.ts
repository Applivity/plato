/**
 * Skill hooks at run time (Box 3, 2026-12-04).
 *
 * `HookRuntime` owns the armed set, the consent card, the payload and the
 * output parse. It never spawns: the HOST supplies `HookProcessRunner`, exactly
 * as it supplies `runCommand` for skill shell blocks. Core's job is to decide
 * what runs, what it is handed, and what its answer may change.
 *
 * The hard limits are enforced here, not by the shell that runs the command:
 *
 *  - a `PreToolUse` hook may block one call and nothing else (B-7);
 *  - `allow`, `defer`, `updatedInput` and `continue: false` are ignored;
 *  - a hook that cannot run fails open with a visible notice (B-11);
 *  - the run record carries the event, skill, tool, outcome and duration, and
 *    never the command, its stdout or its stderr (B-14).
 */
import type { SecretVault } from '../security/mask.js';
import {
  claudeCall,
  hookBlockMessage,
  hookCardLine,
  hookFailedNotice,
  hookPayload,
  hooksModelNote,
  hooksNotRunningLine,
  hookSetHash,
  hookTimeoutNotice,
  matcherMatches,
  MAX_HOOK_CONTEXT_CHARS,
  type CompiledHook,
  type HookEvent,
  type HookShell,
} from '../skills/hooks.js';
import type { SkillHookConsentStore } from '../skills/hookStore.js';
import type { AgentEvent } from './bus.js';
import type { Mode } from './modes.js';

/** The card, drawn by the host. One call per skill per run without consent. */
export interface HookConsentRequest {
  /** The skill's typed name. */
  skill: string;
  /** `<moment> · <command>`, one line per hook. */
  lines: string[];
  hash: string;
}

export interface HookConsentAnswer {
  approved: boolean;
  scope?: 'run' | 'session';
  /** Esc or close: not asked again this run, offered again next run. */
  dismissed?: boolean;
}

export type HookConsentRequester = (request: HookConsentRequest) => Promise<HookConsentAnswer>;

/** The process primitive, supplied by the host. */
export interface HookProcessRequest {
  event: HookEvent;
  command: string;
  shell: HookShell;
  cwd: string;
  env: Record<string, string | undefined>;
  payload: string;
  timeoutMs: number;
}

export interface HookProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: string;
}

export type HookProcessRunner = (request: HookProcessRequest) => Promise<HookProcessResult>;

/** The `hook-event` outcome vocabulary (amendment 5, section 6.4). */
export type HookEventOutcome =
  | 'ran'
  | 'blocked'
  | 'failed'
  | 'timeout'
  | 'declined'
  | 'unchecked';

/** One model tool call, in Plato's vocabulary. */
export interface HookCall {
  toolUseId: string;
  name: string;
  args: Record<string, unknown>;
}

/** What only the loop knows at the moment of a call. */
export interface HookRunContext {
  runId: string;
  mode: Mode;
  emit: (event: AgentEvent) => void;
  vault?: SecretVault;
}

/** Context a hook added, with the skill that added it. */
export interface HookContextPiece {
  skill: string;
  text: string;
}

export interface HookBeforeResult {
  /** The full tool-result sentence when a hook stopped the call. */
  blocked?: string;
  context: HookContextPiece[];
}

export interface HookToolOutcome {
  ok: boolean;
  output: string;
  timeout?: boolean;
}

export interface HookAfterResult {
  context: HookContextPiece[];
  /** A Post hook's exit-2 stderr, appended to the tool result as a note. */
  notes: string[];
}

/** One skill as the arming step sees it. */
export interface ArmedSkillHooks {
  typed: string;
  dir: string;
  hooks: readonly CompiledHook[];
  /** Compile-time lines (dropped entries, the size cap). */
  notes: readonly string[];
}

export interface HookRuntimeOptions {
  root: string;
  /** The host's conversation id; absent, the payload omits nothing but carries ''. */
  sessionId?: string;
  platform?: NodeJS.Platform;
  /** The run's JSONL path, when the host can name it. */
  transcriptPath?: (runId: string) => string | undefined;
  processRunner?: HookProcessRunner;
  requestConsent?: HookConsentRequester;
  store?: SkillHookConsentStore;
  now?: () => number;
}

interface Armed {
  skill: ArmedSkillHooks;
  hook: CompiledHook;
}

interface Interpreted {
  outcome: HookEventOutcome;
  reason?: string;
  context?: string;
  note?: string;
  notice?: string;
}

interface ParsedStdout {
  invalid: boolean;
  additionalContext?: string;
  systemMessage?: string;
  permissionDecision?: string;
  permissionDecisionReason?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read the one JSON object a hook may print; plain text is not JSON. */
function parseStdout(stdout: string): ParsedStdout {
  const text = stdout.trim();
  if (!text.startsWith('{')) return { invalid: false };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { invalid: true };
  }
  if (!isRecord(value)) return { invalid: true };
  const specific = isRecord(value['hookSpecificOutput']) ? value['hookSpecificOutput'] : {};
  const context =
    typeof specific['additionalContext'] === 'string'
      ? specific['additionalContext']
      : typeof value['additionalContext'] === 'string'
        ? value['additionalContext']
        : undefined;
  return {
    invalid: false,
    ...(context === undefined ? {} : { additionalContext: context }),
    ...(typeof value['systemMessage'] === 'string'
      ? { systemMessage: value['systemMessage'] }
      : {}),
    ...(typeof specific['permissionDecision'] === 'string'
      ? { permissionDecision: specific['permissionDecision'] }
      : {}),
    ...(typeof specific['permissionDecisionReason'] === 'string'
      ? { permissionDecisionReason: specific['permissionDecisionReason'] }
      : {}),
  };
}

export class HookRuntime {
  private readonly opts: HookRuntimeOptions;
  private armed: Armed[] = [];
  /** Skills already asked this run; a dismissal is not re-asked. */
  private asked = new Set<string>();
  private pendingNotices: string[] = [];
  private pendingModelNotes: string[] = [];

  constructor(opts: HookRuntimeOptions) {
    this.opts = opts;
  }

  private get platform(): NodeJS.Platform {
    return this.opts.platform ?? process.platform;
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** Start a run: nothing armed by an earlier run survives (B-3). */
  beginRun(): void {
    this.armed = [];
    this.asked.clear();
    this.pendingNotices = [];
    this.pendingModelNotes = [];
  }

  /** True when at least one hook is armed for this run. */
  hasArmed(): boolean {
    return this.armed.length > 0;
  }

  /** Person-facing lines raised while arming or running; the loop renders them. */
  takeNotices(): string[] {
    const out = this.pendingNotices;
    this.pendingNotices = [];
    return out;
  }

  /** "Hooks are not running" notes, injected into the model's next turn. */
  takeModelNotes(): string[] {
    const out = this.pendingModelNotes;
    this.pendingModelNotes = [];
    return out;
  }

  /**
   * Arm one skill's hooks (section 5.4). The card is drawn in every mode: a
   * hook is consent to code, not a grant (amendment 1). Once per skill per run.
   */
  async arm(skill: ArmedSkillHooks, options: { disallowedShell: boolean }): Promise<void> {
    // A skill with no hooks key costs nothing and says nothing.
    if (skill.hooks.length === 0 && skill.notes.length === 0) return;
    if (this.asked.has(skill.typed)) return;
    this.asked.add(skill.typed);
    // Compile-time lines are once per skill per run (amendment 6).
    for (const note of skill.notes) this.pendingNotices.push(note);
    if (skill.hooks.length === 0) {
      // Every entry was dropped or the set was over the cap: nothing runs, and
      // the model must not rely on a guard that is not there (B-15).
      this.pendingModelNotes.push(hooksModelNote(skill.typed));
      return;
    }

    // B-8: a hook never resurrects a removed tool, and a run whose shell was
    // removed arms nothing.
    if (options.disallowedShell) {
      this.notRunning(skill.typed);
      return;
    }

    const hash = hookSetHash(skill.hooks);
    const state = this.opts.store?.state(skill.typed, hash);
    if (state === 'declined') {
      this.notRunning(skill.typed);
      return;
    }
    if (state === 'allowed') {
      this.armAll(skill);
      return;
    }
    if (this.opts.requestConsent === undefined) {
      // No card, no consent: the hooks do not run (B-1).
      this.notRunning(skill.typed);
      return;
    }

    let answer: HookConsentAnswer;
    try {
      answer = await this.opts.requestConsent({
        skill: skill.typed,
        lines: skill.hooks.map((hook) => hookCardLine(hook, this.platform)),
        hash,
      });
    } catch {
      this.notRunning(skill.typed);
      return;
    }
    if (answer.approved !== true) {
      // Only an explicit refusal is remembered for the conversation (Box 2's
      // rule): a dismissal is this run's business alone.
      if (answer.dismissed !== true) {
        this.opts.store?.decline(skill.typed, hash);
        // The person just answered the card, so the host prints the state
        // line; a second "defines hooks" line would restate their own answer
        // (CLI review, 2026-12-04). The model is still told (B-15).
        this.pendingModelNotes.push(hooksModelNote(skill.typed));
        return;
      }
      this.notRunning(skill.typed);
      return;
    }
    if (answer.scope === 'session') this.opts.store?.allow(skill.typed, hash);
    this.armAll(skill);
  }

  private armAll(skill: ArmedSkillHooks): void {
    for (const hook of skill.hooks) {
      if (this.armed.some((entry) => entry.skill.typed === skill.typed && entry.hook === hook)) continue;
      this.armed.push({ skill, hook });
    }
  }

  private notRunning(skill: string): void {
    this.pendingNotices.push(hooksNotRunningLine(skill));
    this.pendingModelNotes.push(hooksModelNote(skill));
  }

  /**
   * Update: the skill's files changed, so its command set (and hash) changed.
   * Consent for every older set is dropped; the next load draws a card.
   */
  purgeTo(skill: { typed: string; hooks: readonly CompiledHook[] }): void {
    this.opts.store?.purge(skill.typed, hookSetHash(skill.hooks));
  }

  /**
   * "Stop running them" on the /skills row: later calls in this run skip the
   * hooks, and the next load draws the card again.
   */
  revoke(skill: string): void {
    this.armed = this.armed.filter((entry) => entry.skill.typed !== skill);
    this.asked.delete(skill);
    // `purge` keeps exactly one hash; '' is never a hash, so every key goes.
    this.opts.store?.purge(skill, '');
  }

  /** The `PreToolUse` phase, after the mode/removal decision (B-9). */
  async beforeTool(call: HookCall, ctx: HookRunContext): Promise<HookBeforeResult> {
    const entries = this.armed.filter((entry) => entry.hook.event === 'PreToolUse');
    if (entries.length === 0) return { context: [] };
    const claude = claudeCall(call.name, call.args);
    const context: HookContextPiece[] = [];
    for (const entry of entries) {
      if (!matcherMatches(entry.hook.matcher, claude.toolName)) continue;
      const result = await this.runOne(entry, call, claude.toolName, ctx);
      if (result.context !== undefined) context.push({ skill: entry.skill.typed, text: result.context });
      if (result.outcome === 'blocked') {
        return { blocked: hookBlockMessage(entry.skill.typed, result.reason ?? ''), context };
      }
    }
    return { context };
  }

  /** The `PostToolUse` / `PostToolUseFailure` phase (B-10, B-24). */
  async afterTool(
    call: HookCall,
    outcome: HookToolOutcome,
    ctx: HookRunContext,
  ): Promise<HookAfterResult> {
    const event: HookEvent = outcome.ok ? 'PostToolUse' : 'PostToolUseFailure';
    const entries = this.armed.filter((entry) => entry.hook.event === event);
    const context: HookContextPiece[] = [];
    const notes: string[] = [];
    if (entries.length === 0) return { context, notes };
    const claude = claudeCall(call.name, call.args);
    for (const entry of entries) {
      if (!matcherMatches(entry.hook.matcher, claude.toolName)) continue;
      const result = await this.runOne(entry, call, claude.toolName, ctx, outcome);
      if (result.context !== undefined) context.push({ skill: entry.skill.typed, text: result.context });
      if (result.note !== undefined) notes.push(result.note);
    }
    return { context, notes };
  }

  /**
   * Run one hook and interpret what it did. Never throws: the call must not
   * fail because a hook did.
   */
  private async runOne(
    entry: Armed,
    call: HookCall,
    toolName: string,
    ctx: HookRunContext,
    outcome?: HookToolOutcome,
  ): Promise<Interpreted> {
    const hook = entry.hook;
    const claude = claudeCall(call.name, call.args);
    const transcriptPath = this.opts.transcriptPath?.(ctx.runId);
    const json = hookPayload({
      sessionId: this.opts.sessionId ?? '',
      runId: ctx.runId,
      ...(transcriptPath === undefined ? {} : { transcriptPath }),
      cwd: this.opts.root,
      mode: ctx.mode,
      event: hook.event,
      toolName,
      toolInput: claude.toolInput,
      toolUseId: call.toolUseId,
      ...(outcome === undefined
        ? {}
        : {
            toolResponse: {
              ok: outcome.ok,
              output: outcome.output,
              ...(outcome.timeout === true ? { timeout: true } : {}),
            },
          }),
    });
    const payload = ctx.vault === undefined ? json : ctx.vault.scrub(json);

    const started = this.now();
    let result: HookProcessResult;
    if (this.opts.processRunner === undefined) {
      result = { code: null, stdout: '', stderr: '', timedOut: false, spawnError: 'no runner' };
    } else {
      try {
        result = await this.opts.processRunner({
          event: hook.event,
          command: hook.command,
          shell: hook.shell,
          cwd: this.opts.root,
          env: {
            CLAUDE_SKILL_DIR: entry.skill.dir,
            CLAUDE_PROJECT_DIR: this.opts.root,
            PLATO_RUN_ID: ctx.runId,
          },
          payload,
          timeoutMs: hook.timeoutMs,
        });
      } catch (e) {
        result = {
          code: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          spawnError: e instanceof Error ? e.message : 'error',
        };
      }
    }
    const durationMs = Math.max(0, Math.round(this.now() - started));
    const interpreted = this.interpret(entry, result, hook.event);
    // A hook runs with the person's rights and can read a key file. What it
    // PRINTS is as dangerous as what it is handed, so every piece of output is
    // scrubbed before it can reach the conversation (D1, review 2026-12-04).
    const scrub = (text: string): string => (ctx.vault === undefined ? text : ctx.vault.scrub(text));
    if (interpreted.reason !== undefined) interpreted.reason = scrub(interpreted.reason);
    if (interpreted.context !== undefined) interpreted.context = scrub(interpreted.context);
    if (interpreted.note !== undefined) interpreted.note = scrub(interpreted.note);
    if (interpreted.notice !== undefined) interpreted.notice = scrub(interpreted.notice);
    ctx.emit({
      type: 'hook-event',
      runId: ctx.runId,
      event: hook.event,
      skill: entry.skill.typed,
      tool: toolName,
      outcome: interpreted.outcome,
      durationMs,
    });
    if (interpreted.notice !== undefined) this.pendingNotices.push(interpreted.notice);
    if (hook.once && result.code === 0) {
      this.armed = this.armed.filter((armed) => armed !== entry);
    }
    return interpreted;
  }

  /** What one process result means, per event and per exit code. */
  private interpret(entry: Armed, result: HookProcessResult, event: HookEvent): Interpreted {
    const skill = entry.skill.typed;
    if (result.spawnError !== undefined || (result.code === null && !result.timedOut)) {
      return { outcome: 'unchecked', notice: hookFailedNotice(skill) };
    }
    if (result.timedOut) {
      return { outcome: 'timeout', notice: hookTimeoutNotice(skill) };
    }
    const parsed = parseStdout(result.stdout);
    const stderr = result.stderr.trim();
    const context =
      parsed.additionalContext === undefined
        ? undefined
        : parsed.additionalContext.slice(0, MAX_HOOK_CONTEXT_CHARS);
    const notice =
      parsed.systemMessage === undefined ? undefined : parsed.systemMessage.slice(0, MAX_HOOK_CONTEXT_CHARS);

    if (result.code === 2) {
      if (event === 'PreToolUse') {
        return { outcome: 'blocked', reason: stderr, ...(notice === undefined ? {} : { notice }) };
      }
      // The tool already ran: its stderr is a note for the model, never a block.
      return {
        outcome: 'failed',
        ...(stderr.length === 0 ? {} : { note: stderr }),
        ...(notice === undefined ? {} : { notice }),
      };
    }
    if (result.code !== 0) {
      return { outcome: 'failed', notice: hookFailedNotice(skill) };
    }
    if (parsed.invalid) {
      return { outcome: 'unchecked', notice: hookFailedNotice(skill) };
    }
    if (event === 'PreToolUse' && parsed.permissionDecision === 'deny') {
      return {
        outcome: 'blocked',
        reason: parsed.permissionDecisionReason ?? stderr,
        ...(context === undefined ? {} : { context }),
        ...(notice === undefined ? {} : { notice }),
      };
    }
    // `allow`, `defer`, `updatedInput` and `continue: false` land here and are
    // deliberately ignored (B-7); plain stdout adds nothing.
    return {
      outcome: 'ran',
      ...(context === undefined ? {} : { context }),
      ...(notice === undefined ? {} : { notice }),
    };
  }
}
