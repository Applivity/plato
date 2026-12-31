import {
  COMPACTED_DIGEST_NOTE,
  COMPLETION_GATE_TIMEOUT_MS,
  DEFAULT_MAX_INTERVENTIONS,
  DuoConfigError,
  EVIDENCE_MAX_CHANGES,
  EVIDENCE_MAX_COMMANDS,
  ObserverAgent,
  StashTracker,
  TeamConfigError,
  addGuidanceHistory,
  changeEvidence,
  colorHex,
  commandOutputEvidence,
  createProvider,
  defaultAcademyMembers,
  defaultDuoPhilosopher,
  duoObserverSpec,
  evidenceStats,
  failureEvidence,
  fmtTokens,
  guidanceDigestNote,
  loadDuoConfig,
  loadTeamConfig,
  noopEditLabel,
  splitModelRef,
  toolDigestLine,
  type AgentBus,
  type ChatProvider,
  type DigestEntry,
  type CompletionFlag,
  type ModelPrice,
  type ObserverEvidence,
  type ObserverGuidanceEntry,
  type RunController,
  type WorkspaceDiff,
} from '@applivity/plato-core';
import type { PlatoConfig, Team } from './config.js';
import { HostError } from './errors.js';
import { connectionNeedsKey, resolveKey } from './keys.js';
import type { Env } from './paths.js';

/**
 * Solo, Duo, and Academy (D49bw). The team files are the extension's own —
 * `~/.plato/DUO.yaml` and `~/.plato/ACADEMY.yaml` — so a team configured in
 * either host runs in both. The parsers, the observer agent, the personas, and
 * the colours all come from core; this module only resolves keys and wiring.
 */
export interface ObserverSpec {
  name: string;
  ref: string;
  role: string;
  guidance: boolean;
  pause: boolean;
  cancel: boolean;
  maxInterventions: number;
  /** Identity colour, as the hex the terminal can paint. */
  hex: string;
}

export function observerSpecs(team: Team, workerRef: string, home: string): ObserverSpec[] {
  if (team === 'solo') {
    return [];
  }

  if (team === 'duo') {
    let config = null;
    try {
      config = loadDuoConfig(home);
    } catch (error) {
      const message = error instanceof DuoConfigError ? error.message : String(error);
      throw new HostError(`DUO.yaml could not be read: ${message}`);
    }
    const spec = duoObserverSpec(
      config !== null ? config.philosopher : defaultDuoPhilosopher(),
      workerRef,
    );
    return [
      {
        name: spec.name,
        ref: spec.ref,
        role: spec.role,
        guidance: spec.guidance,
        pause: spec.pause,
        cancel: spec.cancel,
        maxInterventions: spec.maxInterventions,
        hex: colorHex(spec.color),
      },
    ];
  }

  let teamConfig = null;
  try {
    teamConfig = loadTeamConfig(home);
  } catch (error) {
    const message = error instanceof TeamConfigError ? error.message : String(error);
    throw new HostError(`ACADEMY.yaml could not be read: ${message}`);
  }
  const members = teamConfig !== null ? teamConfig.members : defaultAcademyMembers(workerRef);
  return members
    .filter((member) => member.kind === 'philosopher')
    .map((member) => ({
      name: member.name,
      ref: member.model,
      role: member.role ?? '',
      guidance: member.guidance ?? true,
      pause: member.pause ?? false,
      cancel: member.cancel ?? false,
      maxInterventions: member.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS,
      hex: colorHex(member.color),
    }));
}

export interface ObserverHandle {
  name: string;
  ref: string;
  hex: string;
  agent: ObserverAgent;
  /** Observer hardening D: the run's guidance, from every philosopher, shared by reference. */
  guidanceHistory: ObserverGuidanceEntry[];
}

export interface ObserverSkip {
  name: string;
  ref: string;
  reason: string;
}

export interface ObserverBuildOptions {
  config: PlatoConfig;
  env: Env;
  fetchImpl?: typeof fetch;
  /** Injected by the scripted runs. Returning null builds the real provider. */
  provider?: (spec: ObserverSpec) => ChatProvider | null;
  /** D49hd: the newest fold summary when the run continues a compacted chat. */
  recap?: string;
  /** D49hf: the provider-published price for a philosopher's ref, when known. */
  priceFor?: (ref: string) => ModelPrice | undefined;
}

export async function createObservers(
  specs: readonly ObserverSpec[],
  options: ObserverBuildOptions,
): Promise<{ handles: ObserverHandle[]; skipped: ObserverSkip[] }> {
  const handles: ObserverHandle[] = [];
  const skipped: ObserverSkip[] = [];
  // Observer hardening D: one list per run. Every philosopher's agent reads the
  // same array, so each digest shows the guidance sent by all philosophers.
  const guidanceHistory: ObserverGuidanceEntry[] = [];

  for (const spec of specs) {
    const parts = splitModelRef(spec.ref);
    if (parts === null) {
      skipped.push({
        name: spec.name,
        ref: spec.ref,
        reason: `'${spec.ref}' is not connection:model`,
      });
      continue;
    }
    const connection = options.config.connections.find((c) => c.id === parts.connectionId);
    if (connection === undefined) {
      skipped.push({
        name: spec.name,
        ref: spec.ref,
        reason: `the connection '${parts.connectionId}' is not configured`,
      });
      continue;
    }

    let provider = options.provider?.(spec) ?? null;
    if (provider === null) {
      const key = await resolveKey(connection, { env: options.env });
      if (key === null && connectionNeedsKey(connection)) {
        skipped.push({
          name: spec.name,
          ref: spec.ref,
          reason: `no key for ${connection.id}; run 'plato auth login ${connection.id}'`,
        });
        continue;
      }
      provider = createProvider(connection.kind, {
        apiKey: key?.key ?? '',
        baseUrl: connection.baseUrl,
        fetchImpl: options.fetchImpl,
      });
    }

    const price = options.priceFor?.(spec.ref);
    handles.push({
      name: spec.name,
      ref: spec.ref,
      hex: spec.hex,
      guidanceHistory,
      agent: new ObserverAgent(provider, {
        model: spec.ref,
        role: spec.role,
        ...(options.recap === undefined ? {} : { recap: options.recap }),
        guidanceHistory,
        ...(price === undefined ? {} : { price }),
        guidance: spec.guidance,
        pause: spec.pause,
        cancel: spec.cancel,
        maxInterventions: spec.maxInterventions,
      }),
    });
  }

  return { handles, skipped };
}

export type ObserverState = 'watching' | 'thinking' | 'exhausted';

export type ObserverEvent =
  | { type: 'watching'; name: string; ref: string; hex: string }
  | { type: 'state'; name: string; hex: string; state: ObserverState; last?: string }
  | { type: 'unavailable'; name: string; ref: string; reason: string }
  | {
      type: 'done';
      text: string;
      checks: number;
      interventions: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
    };

export interface ObserverHooks {
  event(event: ObserverEvent): void;
  notice(text: string): void;
  /**
   * The philosopher asked for a pause, and this is the line to show. It is not
   * a notice: the answer only asks, and the loop may work for a while before it
   * reaches a safe point. The host holds the line and shows it when the run
   * really parks — a request is not a park.
   */
  paused(text: string): void;
}

export interface WatchObserverOptions {
  bus: AgentBus;
  controller: RunController;
  task: string;
  /**
   * Whether this host has a control that can resume a parked run. A host with
   * no such control (`plato -p`, `--plain`) cannot hold a run: an observer's
   * pause would park it with nothing able to release it, and the process would
   * end on an unsettled await. There, a pause stops the run at once and says
   * so. The interactive terminal and both extensions leave this true.
   */
  resumable?: boolean;
  /**
   * D49hh: reads the actual tracked working-tree diff at check time. Hosts
   * with a workspace pass this; without it the check falls back to the
   * edit-tool arguments.
   */
  workspaceDiff?: () => Promise<WorkspaceDiff | undefined>;
}

/**
 * Subscribes every observer to the run's bus. A decision is taken at the start
 * of a turn after the first, one observer at a time. Each philosopher is
 * limited only by its own `maxInterventions`, per run (2026-12-01): one
 * reaching its limit stops that philosopher, and the others keep watching. A
 * philosopher never approves a tool call; it can only guide, pause, or cancel.
 */
export function watchObservers(
  handles: readonly ObserverHandle[],
  options: WatchObserverOptions,
  hooks: ObserverHooks,
): {
  settle(maxMs?: number): Promise<void>;
  /**
   * D49hj: live review at a turn boundary. Called by the loop after a tool
   * turn and awaited before the next model call, so every decision sees the
   * current digest and guidance arrives before the worker acts again.
   */
  reviewTurn(): Promise<void>;
  /**
   * D49hi: the completion gate. Runs each philosopher's final check with the
   * coder's final answer, bounded so a slow observer never hangs the run.
   */
  reviewFinal(answer: string, completionFlags?: CompletionFlag[]): Promise<void>;
} {
  // One stop notice for the run, however many observers ask to pause.
  let pauseStopNotified = false;
  // Checks still in flight; the host settles these before closing the record.
  const pending = new Set<Promise<void>>();
  const liveReviewers: Array<() => Promise<void>> = [];
  const finalReviewers: Array<
    (answer: string, completionFlags?: CompletionFlag[]) => Promise<void>
  > = [];
  // D49he: the run id for observer-check records, known once the loop starts.
  let currentRunId = '';
  options.bus.on((event) => {
    if (event.type === 'run-started') currentRunId = event.runId;
  });

  const bounded = async (p: Promise<void>, ms: number): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        p,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, ms);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  for (const handle of handles) {
    const digest: DigestEntry[] = [];
    // Observer hardening C3: the tree state for each foreground shell command.
    const stash = new StashTracker();
    const evidence: {
      changes: string[];
      commands: Array<{ command: string; stashActive?: boolean }>;
      failure?: string;
      failureCommand?: string;
      failureSeq?: number;
      failureStashActive?: boolean;
      output?: string;
      outputSeq?: number;
      outputStashActive?: boolean;
    } = {
      changes: [],
      commands: [],
    };
    // Observer hardening C2: the order of the last edit and of the shown
    // output, to label each as current or stale. Unknown until an edit is
    // seen, so no label is guessed. A counter, not a clock, so two events in
    // the same millisecond keep their real order.
    let eventSeq = 0;
    let lastEditSeq: number | undefined;
    // Digest provenance fix: edit-tool calls that changed nothing, kept for
    // the run so every later check is told an edit was a no-op (last 4).
    const noopEdits: string[] = [];
    let errorNotified = false;
    let parseErrorNotified = false;
    let cutShortNotified = false;
    hooks.event({ type: 'watching', name: handle.name, ref: handle.ref, hex: handle.hex });

    const launchCheck = (
      finalAnswer?: string,
      completionFlags: CompletionFlag[] = [],
    ): Promise<void> => {
      hooks.event({
        type: 'state',
        name: handle.name,
        hex: handle.hex,
        state: 'thinking',
      });
      // D49hh: snapshot turn-boundary state before the async working-tree read,
      // and send only edits made since the previous check.
      const entriesSnapshot = digest.slice();
      const narrationSnapshot = handle.agent.narrationSnapshot();
      const snapshot: {
        changes: string[];
        recentCommands: Array<{ command: string; stashActive?: boolean }>;
        failure?: string;
        output?: string;
        failureState?: 'current' | 'stale';
        outputState?: 'current' | 'stale';
        failureStashActive?: boolean;
        outputStashActive?: boolean;
      } = {
        changes: [...evidence.changes],
        recentCommands: evidence.commands.map((c) => ({ ...c })),
        ...(evidence.failure === undefined ? {} : { failure: evidence.failure }),
        ...(evidence.output === undefined ? {} : { output: evidence.output }),
        ...(evidence.failureStashActive === undefined
          ? {}
          : { failureStashActive: evidence.failureStashActive }),
        ...(evidence.outputStashActive === undefined
          ? {}
          : { outputStashActive: evidence.outputStashActive }),
      };
      if (
        evidence.failure !== undefined &&
        evidence.failureSeq !== undefined &&
        lastEditSeq !== undefined
      ) {
        snapshot.failureState = evidence.failureSeq >= lastEditSeq ? 'current' : 'stale';
      }
      if (
        evidence.output !== undefined &&
        evidence.outputSeq !== undefined &&
        lastEditSeq !== undefined
      ) {
        snapshot.outputState = evidence.outputSeq >= lastEditSeq ? 'current' : 'stale';
      }
      evidence.changes = [];
      const observeWith = (
        diff: WorkspaceDiff | undefined,
        completionFlags: CompletionFlag[],
      ): Promise<void> => {
        const assembled: ObserverEvidence = {
          ...snapshot,
          ...(diff === undefined
            ? {}
            : {
                diff: diff.text,
                ...(diff.truncated ? { diffTruncated: true } : {}),
                // Digest provenance fix A': the changed-file facts from the
                // run-start baseline, on every check, live and final.
                ...(diff.files === undefined ? {} : { changedFiles: diff.files }),
              }),
          ...(noopEdits.length === 0 ? {} : { noopEdits: [...noopEdits] }),
          ...(completionFlags.length === 0 ? {} : { completionFlags }),
        };
        const stats = evidenceStats(assembled);
        // A clean working tree has no counts; still pass it so the check is
        // told the tracked tree is clean instead of silently seeing nothing.
        // The final check also passes the completion-check flags on their own.
        const sentEvidence =
          assembled.diff === undefined &&
          assembled.changedFiles === undefined &&
          assembled.noopEdits === undefined &&
          stats === undefined &&
          completionFlags.length === 0
            ? undefined
            : assembled;
        const recordDigest = handle.agent.digest(
          options.task,
          entriesSnapshot,
          undefined,
          narrationSnapshot,
          finalAnswer,
        );
        const checkIn = handle.agent.inputTokens;
        const checkOut = handle.agent.outputTokens;
        const gate = new AbortController();
        const timer = setTimeout(() => gate.abort(), COMPLETION_GATE_TIMEOUT_MS);
        return handle.agent
          .observe(
            options.task,
            entriesSnapshot,
            sentEvidence,
            narrationSnapshot,
            finalAnswer,
            gate.signal,
          )
          .then((action) => {
            // A timed-out check never reports or acts on a late reply.
            if (gate.signal.aborted) return;
            options.bus.emit({
              type: 'observer-check',
              runId: currentRunId,
              name: handle.name,
              model: handle.ref,
              action: action.action,
              ...('message' in action && action.message !== undefined
                ? { message: action.message }
                : {}),
              inputTokens: handle.agent.inputTokens - checkIn,
              outputTokens: handle.agent.outputTokens - checkOut,
              digest: recordDigest,
              ...(finalAnswer === undefined ? {} : { final: true as const }),
              ...(stats === undefined ? {} : { evidence: stats }),
            });
            if (handle.agent.lastError !== null && !errorNotified) {
              errorNotified = true;
              hooks.notice(`[${handle.name}] unavailable — ${handle.agent.lastError}`);
            }
            if (handle.agent.cutShort > 0 && !cutShortNotified) {
              cutShortNotified = true;
              hooks.notice(
                `[${handle.name}] could not finish this check. The run continues.`,
              );
            }
            if (handle.agent.parseErrors > 0 && !parseErrorNotified) {
              parseErrorNotified = true;
              hooks.notice(
                `[${handle.name}] gave an answer Plato could not read. The run continues.`,
              );
            }

            if (action.action === 'guidance') {
              options.controller.sendGuidance(action.message);
              // Observer hardening D: every philosopher's next digest shows this
              // guidance, with its author, not only the one who sent it.
              addGuidanceHistory(handle.guidanceHistory, handle.name, action.message);
              // D49hh: the next check sees what this one already asked, so a
              // resolved point is not repeated turn after turn.
              digest.push(guidanceDigestNote(action.message));
              hooks.notice(`[${handle.name}] guidance: ${action.message}`);
              hooks.event({
                type: 'state',
                name: handle.name,
                hex: handle.hex,
                state: 'watching',
                last: `guidance: ${action.message}`,
              });
            } else if (action.action === 'pause') {
              // The philosopher's one sentence is the only account the user gets
              // of WHY the run stopped, so it rides on the notice. A model that
              // wrote none gets the plain line rather than a dangling dash.
              const why =
                action.message === undefined
                  ? ''
                  : ` — ${action.message.replace(/[.!?]+$/, '')}`;
              const head = `[${handle.name}] paused the run${why}.`;
              if (options.resumable === false) {
                // Nothing in this host can release a park, so holding the run
                // would strand it. Stop at the next safe point instead, and name
                // what happened and what the user can do next — once.
                if (!pauseStopNotified) {
                  pauseStopNotified = true;
                  options.controller.cancel();
                  hooks.notice(
                    `${head} This run cannot be resumed, so Plato stopped here. To ` +
                      'continue, start an interactive session and send the task again.',
                  );
                }
                hooks.event({
                  type: 'state',
                  name: handle.name,
                  hex: handle.hex,
                  state: 'watching',
                  last: 'paused the run',
                });
              } else {
                options.controller.pause();
                hooks.paused(head);
                hooks.event({
                  type: 'state',
                  name: handle.name,
                  hex: handle.hex,
                  state: 'watching',
                  last: 'paused the run',
                });
              }
            } else if (action.action === 'cancel') {
              options.controller.cancel();
              const why =
                action.message === undefined
                  ? ''
                  : ` — ${action.message.replace(/[.!?]+$/, '')}`;
              hooks.notice(`[${handle.name}] cancelled the run${why}.`);
              hooks.event({
                type: 'state',
                name: handle.name,
                hex: handle.hex,
                state: 'watching',
                last: 'cancelled the run',
              });
            } else {
              hooks.event({
                type: 'state',
                name: handle.name,
                hex: handle.hex,
                state: handle.agent.exhausted ? 'exhausted' : 'watching',
              });
            }
          })
          .finally(() => {
            clearTimeout(timer);
          });
      };
      return options.workspaceDiff === undefined
        ? observeWith(undefined, completionFlags)
        : options.workspaceDiff()
            .catch(() => undefined)
            .then((diff) => observeWith(diff, completionFlags));
    };

    const runTracked = async (
      finalAnswer?: string,
      completionFlags: CompletionFlag[] = [],
    ): Promise<void> => {
      let tracked: Promise<void>;
      tracked = launchCheck(finalAnswer, completionFlags)
        .catch(() => undefined)
        .finally(() => {
          pending.delete(tracked);
          if (handle.agent.exhausted) {
            hooks.event({
              type: 'state',
              name: handle.name,
              hex: handle.hex,
              state: 'exhausted',
            });
          }
        });
      pending.add(tracked);
      await bounded(tracked, COMPLETION_GATE_TIMEOUT_MS);
    };

    options.bus.on((event) => {
      if (event.type === 'tool-event') {
        const args =
          typeof event.args === 'object' && event.args !== null
            ? (event.args as Record<string, unknown>)
            : undefined;
        // Observer hardening C1: the full command or path, cut only at Core's
        // 600-char bound with a visible marker, never silently at 120 chars.
        digest.push({
          kind: 'tool',
          text: toolDigestLine(event.tool, event.args, event.phase, event.ok),
        });
        if (event.phase === 'done') {
          eventSeq += 1;
          const seq = eventSeq;
          const foregroundShell =
            event.tool === 'shell' && args?.['run_in_background'] !== true;
          // Observer hardening C3: the stash state the command ran under, read
          // before its own stash command is noted.
          const stashActive = stash.active;
          // D49hj: keep the last few foreground shell commands in full bounded
          // form for the live check; they are context, never recorded raw.
          if (foregroundShell) {
            const command =
              typeof args?.['command'] === 'string' ? args['command'].trim() : '';
            if (command.length > 0) {
              stash.note(command);
              if (evidence.commands.at(-1)?.command !== command) {
                evidence.commands.push(
                  stashActive ? { command, stashActive: true } : { command },
                );
                if (evidence.commands.length > EVIDENCE_MAX_COMMANDS) {
                  evidence.commands.shift();
                }
              }
            }
          }
          // Digest provenance fix: an edit call that reported no change is
          // named as such from now on; it is not evidence that a file changed.
          if (event.tool === 'apply_diff' || event.tool === 'apply_patch') {
            const label = noopEditLabel(event.tool, event.args, event.excerpt ?? event.output);
            if (label !== null) {
              noopEdits.push(label);
              if (noopEdits.length > 4) {
                noopEdits.shift();
              }
            }
          }
          if (event.ok !== false) {
            const change = changeEvidence(event.tool, event.args);
            if (change !== null) {
              evidence.changes.push(change);
              lastEditSeq = seq;
              if (evidence.changes.length > EVIDENCE_MAX_CHANGES) {
                evidence.changes.shift();
              }
            }
            // D49hh: keep the latest shell output. When the SAME command fails
            // and later succeeds, the failure is resolved; a different command
            // succeeding leaves the earlier failure visible. A background
            // launch is not a result: its output arrives through bash_output.
            if (foregroundShell) {
              const command = typeof args?.['command'] === 'string' ? args['command'] : undefined;
              if (command !== undefined && command === evidence.failureCommand) {
                evidence.failure = undefined;
                evidence.failureCommand = undefined;
                evidence.failureSeq = undefined;
                evidence.failureStashActive = undefined;
              }
              const out = commandOutputEvidence(event.tool, event.args, event.output);
              evidence.output = out ?? undefined;
              evidence.outputSeq = out === null ? undefined : seq;
              evidence.outputStashActive = out === null ? undefined : stashActive;
            } else if (event.tool === 'bash_output') {
              const out = commandOutputEvidence(event.tool, event.args, event.output);
              if (out !== null) {
                evidence.output = out;
                evidence.outputSeq = seq;
                evidence.outputStashActive = stash.active;
              }
            }
          } else {
            const failure = failureEvidence(event.tool, event.args, event.output);
            if (failure !== null) {
              evidence.failure = failure;
              evidence.failureCommand =
                typeof args?.['command'] === 'string' ? args['command'] : undefined;
              evidence.failureSeq = seq;
              evidence.failureStashActive = stashActive;
              // A newer shell failure supersedes an older success output.
              if (event.tool === 'shell') {
                evidence.output = undefined;
                evidence.outputSeq = undefined;
                evidence.outputStashActive = undefined;
              }
            }
          }
        }
        return;
      }
      if (event.type === 'turn-started') {
        handle.agent.beginTurn();
        return;
      }
      if (event.type === 'text') {
        handle.agent.noteText(event.text);
        return;
      }
      if (event.type === 'context-compacted') {
        digest.push({ kind: 'note', text: COMPACTED_DIGEST_NOTE });
      }
    });

    liveReviewers.push(async () => {
      if (handle.agent.exhausted) return;
      await runTracked();
    });
    // A spent budget never skips the final-answer review: core allows the one
    // review and at most one guidance beyond the cap (observer hardening A).
    finalReviewers.push(async (answer: string, completionFlags?: CompletionFlag[]) => {
      await runTracked(answer, completionFlags ?? []);
    });
  }

  // D49hf: wait until any abandoned check settles (bounded), so the record and
  // closing line do not race it.
  return {
    settle(maxMs = 5000): Promise<void> {
      if (pending.size === 0) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(done, maxMs);
        function done(): void {
          clearTimeout(timer);
          resolve();
        }
        Promise.all([...pending]).then(done, done);
      });
    },
    async reviewTurn(): Promise<void> {
      await Promise.all(
        liveReviewers.map((review) => review().catch(() => undefined)),
      );
    },
    async reviewFinal(answer: string, completionFlags?: CompletionFlag[]): Promise<void> {
      await Promise.all(
        finalReviewers.map((review) => review(answer, completionFlags).catch(() => undefined)),
      );
    },
  };
}

export interface ObserverTotals {
  checks: number;
  interventions: number;
  /** Checks that produced no usable answer (parse error or cut short). */
  unanswered: number;
  tierBlocked: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** D49hf: exact philosopher usage across all watchers, for lines and JSON. */
export function observerTotals(handles: readonly ObserverHandle[]): ObserverTotals | undefined {
  if (handles.length === 0) {
    return undefined;
  }
  return {
    checks: handles.reduce((sum, handle) => sum + handle.agent.checks, 0),
    interventions: handles.reduce((sum, handle) => sum + handle.agent.interventions, 0),
    // D49eo: a check that produced no usable answer, for either reason.
    unanswered: handles.reduce(
      (sum, handle) => sum + handle.agent.parseErrors + handle.agent.cutShort,
      0,
    ),
    tierBlocked: handles.reduce((sum, handle) => sum + handle.agent.degraded, 0),
    inputTokens: handles.reduce((sum, handle) => sum + handle.agent.inputTokens, 0),
    outputTokens: handles.reduce((sum, handle) => sum + handle.agent.outputTokens, 0),
    costUsd: handles.reduce((sum, handle) => sum + handle.agent.costUsd, 0),
  };
}

/** The closing line: checks, interventions, tokens, and the health extras. Cost stays in the totals and the run record, never on the line. */
export function observerSummary(handles: readonly ObserverHandle[]): string | undefined {
  const totals = observerTotals(handles);
  if (totals === undefined) {
    return undefined;
  }
  const parts = [
    `${handles.length === 1 ? 'observer' : 'observers'} ${totals.checks} ${
      totals.checks === 1 ? 'check' : 'checks'
    } · ${totals.interventions} ${
      totals.interventions === 1 ? 'intervention' : 'interventions'
    }`,
  ];
  if (totals.unanswered > 0) {
    parts.push(`${totals.unanswered} unanswered`);
  }
  if (totals.tierBlocked > 0) {
    parts.push(`${totals.tierBlocked} tier-blocked`);
  }
  const tokens = totals.inputTokens + totals.outputTokens;
  if (tokens > 0) {
    // D49ku: the shared token formatter, so 18,948 reads "18.9k tok" and
    // 1,234,567 reads "1.2M tok".
    parts.push(fmtTokens(tokens));
  }
  return parts.join(' · ');
}
