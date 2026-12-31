import { join, resolve } from 'node:path';
import {
  AgentBus,
  CompletionTimeline,
  MAX_MESSAGE_ATTACH_BYTES,
  RunController,
  StashTracker,
  TranscriptWriter,
  approvalHeading,
  completionNoticeLines,
  completionNudge,
  createProvider,
  emitCompletionCheck,
  fmtTokens,
  readStashCount,
  createVault,
  modelSupportsReasoning,
  outsidePathCard,
  nextRawHistory,
  parseModelRef,
  rawHistoryForMode,
  rawOverflow,
  rawOverflowNotice,
  createWorkspaceDiffReader,
  runAgentLoop,
  seedVault,
  type AgentEvent,
  type ApprovalRequest,
  type CanonicalMessage,
  type ChatProvider,
  type CompletionCheckInput,
  type CompletionFlag,
  type LoopResult,
  type Mode,
  type OutsidePathCard,
  type ModelPoolEntry,
  type ModelPrice,
  type ReasoningConfig,
  type RunEndReason,
  type RunOrigin,
  type RunOriginPeer,
  type SessionPeer,
  type SendOutcome,
  type StuckRequest,
  type WorkerEnv,
  type SkillRuntime,
  toolWords,
} from '@applivity/plato-core';
import {
  MAX_IMAGE_BYTES,
  MESSAGE_TOTAL_NOTICE_AT,
  attachedNotice,
  messageTotalNotice,
  sweepAttachmentStoreOnce,
  taskAttachments,
  type AttachmentStoreRef,
} from './attachments.js';
import {
  chatRowsFromHistory,
  overheadFor,
  resolveContextWindow,
  toolRowFromEvent,
  withCompactionRow,
  type ChatRow,
  type PendingCompaction,
  type StoredAttachment,
} from './compaction.js';
import { type PlatoConfig } from './config.js';
import { isMemoryOverflowNotice } from './memory.js';
import {
  createObservers,
  observerSpecs,
  observerSummary,
  observerTotals,
  watchObservers,
  type ObserverEvent,
  type ObserverSpec,
} from './team.js';
import { HostError } from './errors.js';
import { saveSession, type StoredSession } from './sessions.js';
import { startMcpServers } from './mcp.js';
import { connectionNeedsKey, resolveKey } from './keys.js';
import { modelPool } from './models.js';
import { platoHome, projectKey, runsDir, type Env } from './paths.js';
export { runsDir };
export { projectKey };
import type { CliInput, Streams } from './io.js';
import type { Prompter } from './prompt.js';

export type OutputFormat = 'text' | 'json' | 'stream-json';

export interface AskQuestion {
  question: string;
  header?: string;
  context?: string;
  options: string[];
  recommended?: string;
  multiple?: boolean;
}

export interface AskRequest {
  questions: AskQuestion[];
}

export interface ToolEvent {
  tool: string;
  phase: string;
  ok?: boolean;
  reason?: string;
  /** The provider's tool-use id for this call. */
  id?: string;
  /** Bounded, post-scrub excerpt of a finished call's output. */
  excerpt?: string;
  /**
   * The call's arguments. The trace reads ONE identifying value out of them
   * (a path, a pattern, a command); nothing here is written to the transcript,
   * which has always dropped the arguments.
   */
  args?: Record<string, unknown>;
}

/**
 * What a host does with the loop's asks. The one-shot host answers them on the
 * streams; the interactive host answers them with cards. Both drive the same
 * `executeTask`, so the engine sees one host contract (D49bw).
 */
/** How an approval ask was answered, for the run record (D49aq). */
export type ApprovalVia = 'shown' | 'session-memory' | 'session-approval';

export interface RunSink {
  textDelta(textSoFar: string): void;
  /**
   * D49jb/D49jf: one text block is final. `working` is true for text from a
   * turn that also calls tools — the model's narration while it works — and
   * for a reply the loop treats as degenerate rather than an answer. The
   * final answer arrives without the flag.
   */
  textCommitted(text: string, working?: boolean): void;
  /**
   * Provider usage for one turn of the run, so a host can show a live token
   * rate. A sink without it shows the rate once the run ends.
   */
  usage?(used: { inputTokens: number; outputTokens: number; costUsd: number }): void;
  /**
   * The loop's context measurement for a turn: `overhead` is the fixed prompt
   * overhead (base system prompt plus tool definitions) that the retained
   * memory figure adds to history.
   */
  context?(event: Extract<AgentEvent, { type: 'context' }>): void;
  /**
   * A successful in-run compaction, with the summary and the log boundary.
   * A host keeps the last record of the run and persists one compact row at
   * the boundary when the run ends.
   */
  compacted?(event: Extract<AgentEvent, { type: 'context-compacted' }>): void;
  tool(event: ToolEvent): void;
  approve(request: ApprovalRequest): Promise<boolean>;
  askUser(request: AskRequest): Promise<string[]>;
  stuck(request: StuckRequest): Promise<{ action: 'continue' | 'stop'; guidance?: string }>;
  reveal(protectedPath: string): Promise<boolean>;
  notice(text: string): void;
  /**
   * What the user's turn carried, once the run has resolved it. The host saves
   * the stored account (paths, names, sizes, digests and text bodies — no
   * bytes) beside the turn; a sink without this keeps nothing.
   */
  attached?(attachments: StoredAttachment[]): void;
  /**
   * A philosopher asked for a pause, with the reason as its line. The host
   * shows it when the run really parks, not when the answer arrives: until the
   * loop reaches a safe point the footer still says what the run is doing.
   * A sink without this has no resumable run, and never receives it.
   */
  observerPause?(text: string): void;
  /**
   * The host hands the sink the way to report an approval ask, so the run
   * record can say whether a card was drawn or an earlier answer settled it.
   * A sink without this keeps the record silent on the question.
   */
  bindApprovalCards?(emit: (tool: string, via: ApprovalVia) => void): void;
  /** The observer strip and the closing observer line. */
  observer?(event: ObserverEvent): void;
  /**
   * The cold-start step the run is waiting on, or undefined once the loop
   * begins. The terminal shows it only after a step has lasted a second.
   */
  phase?(text: string | undefined): void;
  /**
   * The model asked for a mode (D49cb). Draw the card and, on a yes, apply the
   * mode through the session. `current` is the mode in force when the request
   * arrived. The note is the tool result the model reads.
   *
   * A sink without this does not offer the tool at all: a request that cannot
   * be answered must not be advertised.
   */
  requestMode?(request: {
    mode: Mode;
    reason: string;
    current: Mode;
  }): Promise<{ ok: boolean; note: string }>;
  /**
   * A path outside the workspace — a read or a write — asks here, at the moment
   * the model tries. The card carries core's three answers, each with its own
   * hint; the host shows that wording and maps the choice onto its session
   * memory.
   *
   * A sink without this keeps the old rule: an outside path is refused as
   * contained.
   */
  outsidePath?(card: OutsidePathCard): Promise<'once' | 'session' | 'deny'>;
}

/** D49iy: how the CLI turns an outside-project setting on, named in core's refusal. */
export const OUTSIDE_READ_HINT =
  'in the CLI settings: plato config set readOutsideProject true';
export const OUTSIDE_WRITE_HINT =
  'in the CLI settings: plato config set writeOutsideProject true';

export interface ExecuteOptions {
  root: string;
  task: string;
  mode: Mode;
  /**
   * D49ix: whether the run announces the protected files it read into the
   * secret map. Default true; the session passes false after the first run of
   * a conversation so the notice shows once. The vault is seeded every run.
   */
  announceProtectedFiles?: boolean;
  /** Injected by tests; the real platform otherwise. */
  platform?: NodeJS.Platform;
  /**
   * The mode the running loop reads at every tool call. Absent, the run-start
   * `mode` above is used, which cannot change mid-run.
   */
  getMode?: () => Mode;
  config: PlatoConfig;
  env: Env;
  /** Set only when the command line named one; a config model fails as config. */
  model?: string;
  history?: { role: 'user' | 'assistant'; text: string }[];
  /** Full results mode: exact canonical history to replay for this request. */
  historyMessages?: readonly CanonicalMessage[];
  /** Full results mode: request-only context (for example recent work). */
  requestOnlyMessages?: readonly CanonicalMessage[];
  /** D49hd: the newest fold summary when the run continues a compacted chat. */
  recap?: string;
  fetchImpl?: typeof fetch;
  now?: number;
  /** Injected by the scripted runs; built from the connection otherwise. */
  provider?: ChatProvider;
  /** Injected by the scripted runs; builds a real philosopher otherwise. */
  observerProvider?: (spec: ObserverSpec) => ChatProvider | null;
  /**
   * Whether this host has a control that can resume a parked run. `false` for
   * a host that cannot (`plato -p`, `--plain`): an observer's pause then stops
   * the run instead of parking it forever. Defaults to true.
   */
  resumable?: boolean;
  /**
   * D49bm (terminal): the worker's model call is in flight, and then what it
   * returned. The terminal uses the pair to time a pause: a pause pressed while
   * a response may need an approval card must not park before that card. The
   * card is the user's decision; the pause lands after it.
   */
  onModelCall?: (phase: 'start' | 'end', hasToolUse?: boolean) => void;
  /** D49cq: live sessions this run may list and message, or reply to. */
  sessions?: {
    list: () => Promise<SessionPeer[]>;
    send: (
      to: string,
      text: string,
      options?: { reply?: boolean },
    ) => Promise<SendOutcome>;
  };
  /**
   * D49cq (amended): `'session'` when another session sent this task (one reply
   * back), `'reply'` when the message was itself a reply (no sending at all).
   */
  origin?: RunOrigin;
  /** The sender a `'session'`-origin run may answer. */
  originFrom?: RunOriginPeer;
  /**
   * The run's imported skills (S-C). Present, core offers the `skill` tool,
   * adds the listing to the worker prompt and counts the loads. Absent, the
   * run has no skills at all.
   */
  skills?: SkillRuntime;
  /**
   * The text `@` mentions are read from. A skill run's task is the expanded
   * body, but only what the person typed may attach a file: a body that
   * happens to hold `@/some/path` must not read it (2026-12-02).
   */
  attachmentText?: string;
}

/** `~/.plato` state is shared with the extension (D49bw). */
export function undoDir(root: string, env: Env = process.env): string {
  return join(platoHome(env), 'undo', projectKey(root));
}

/**
 * The machine facts the worker prompt carries (D49jq): the platform and the
 * workspace root. Core builds the shell sentence from the same invocation the
 * shell tool runs, so the host no longer names the shell itself.
 */
export function workerEnvironment(
  root: string,
  platform: NodeJS.Platform = process.platform,
): WorkerEnv {
  return { platform, root };
}

/** D49n: the extension's cap, applied to attached images. */
export { MAX_IMAGE_BYTES };

export interface ImageMentions {
  images: {
    mime: import('@applivity/plato-core').ImageMime;
    data: string;
    width: number;
    height: number;
  }[];
  rejected: { path: string; reason: string }[];
}

/**
 * `@path` mentions that name an image. Kept as the narrow view of the richer
 * `taskAttachments` so an existing caller sees the same two lists; a mention
 * that is not image-shaped is left as text.
 */
export async function imageMentions(
  task: string,
  root: string,
  store: AttachmentStoreRef,
): Promise<ImageMentions> {
  const attached = await taskAttachments(task, root, store);
  return {
    images: attached.images,
    rejected: attached.rejected.map(({ path, reason }) => ({ path, reason })),
  };
}

/** The run's closing line: turns and tokens. Cost stays in the run record, never on the line. */
export function summary(result: LoopResult): string {
  // D49kv: k and M token counts through the shared formatter. The line already
  // says in/out, so the formatter's " tok" tail is left off.
  const short = (n: number) => fmtTokens(n).replace(/ tok$/, '');
  return `${result.turns} ${result.turns === 1 ? 'turn' : 'turns'} · ${short(
    result.inputTokens,
  )} in · ${short(result.outputTokens)} out`;
}

export function reasonText(reason: RunEndReason): string {
  switch (reason) {
    case 'complete':
      return 'complete';
    case 'cap':
      return 'the output token cap was reached';
    case 'cancelled':
      // The control that stops a run says "Stop", so the line that reports the
      // stop says the same word. The run record keeps `cancelled`.
      return 'stopped';
    case 'stuck':
      return 'stopped because it looked stuck';
  }
}

/**
 * D49jf: the answer text a host saves as the `bot` row, built from the text
 * blocks committed WITHOUT the working flag. Working narration — and a
 * degenerate reply the loop stopped — is kept out of the saved answer. Blocks
 * meet the way core joins turns: a new line when one does not already end in
 * one.
 */
export function joinAnswerText(parts: readonly string[]): string {
  let text = '';
  for (const part of parts) {
    if (part.length === 0) continue;
    if (text.length > 0 && !text.endsWith('\n') && !part.startsWith('\n')) {
      text += '\n';
    }
    text += part;
  }
  return text;
}

/**
 * The one value that says WHICH call this was: the file, the pattern, the
 * command. A path is what a reader needs to follow a run; `read_file` alone
 * says only that something was read.
 *
 * A tool with no such value returns null rather than falling back to its first
 * string — `write_file`'s other string is the file's content, and `todo_write`'s
 * is the plan. Tools not listed here (ask_user, MCP) are named by what they do.
 */
export function toolTarget(event: ToolEvent): string | null {
  const args = event.args;
  if (args === undefined) {
    return null;
  }
  const text = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null;
  switch (event.tool) {
    case 'read_file':
    case 'read_image':
    case 'write_file':
    case 'apply_diff':
      return text(args['path']);
    case 'list_dir':
      return text(args['path']) ?? 'the workspace';
    case 'grep': {
      const pattern = text(args['pattern']);
      const scope = text(args['glob']);
      if (pattern === null) return null;
      return scope === null ? pattern : `${pattern} in ${scope}`;
    }
    case 'glob':
      return text(args['pattern']);
    case 'shell':
      return text(args['command']);
    case 'git':
      return text(args['verb']);
    case 'bash_output':
    case 'kill_shell':
      return text(args['id']);
    case 'web_fetch':
      return text(args['url']);
    case 'apply_patch': {
      const patches = args['patches'];
      if (!Array.isArray(patches)) return null;
      const paths = patches
        .map((patch) =>
          typeof patch === 'object' && patch !== null
            ? text((patch as Record<string, unknown>)['path'])
            : null,
        )
        .filter((path): path is string => path !== null);
      if (paths.length === 0) return null;
      const shown = paths.slice(0, 3).join(', ');
      return paths.length > 3 ? `${shown} and ${paths.length - 3} more` : shown;
    }
    default:
      return null;
  }
}

/**
 * A target on one line and short enough to leave room for the prefix and the
 * terminal. A command's start says what it is; a path's END does, so a long one
 * keeps its tail.
 */
export const TARGET_LIMIT = 60;

export function shortTarget(target: string, limit = TARGET_LIMIT): string {
  const flat = target.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) {
    return flat;
  }
  const head = Math.floor((limit - 1) * 0.35);
  return `${flat.slice(0, head)}…${flat.slice(-(limit - 1 - head))}`;
}

export function toolLine(event: ToolEvent): string | null {
  const doing = toolWords(event.tool).doing;
  const target = toolTarget(event);
  const which = target === null ? '' : `: ${shortTarget(target)}`;
  if (event.phase === 'requested') {
    return null;
  }
  if (event.phase === 'allowed') {
    return `→ ${doing}${which}`;
  }
  if (event.phase === 'done') {
    // A call that worked is confirmed without repeating the target; a call that
    // failed says which one failed.
    return event.ok === false ? `✗ ${doing}${which}` : `✓ ${doing}`;
  }
  const why =
    event.phase === 'refused' && event.reason ? ` (${event.reason})` : ` (${event.phase})`;
  return `✗ ${doing}${which}${why}`;
}

export async function executeTask(
  options: ExecuteOptions,
  sink: RunSink,
  controller: RunController = new RunController(),
): Promise<LoopResult> {
  const { config, env } = options;
  const getMode = options.getMode ?? (() => options.mode);
  const ref = options.model ?? config.model;
  const ids = config.connections.map((connection) => connection.id);
  const parts = parseModelRef(ref, ids);
  if (parts === null) {
    const hint = ref.includes(':')
      ? `Run 'plato auth login ${ref.split(':')[0] ?? ''}' to add that connection, or set "model" in the config.`
      : 'A model is "connection:model", for example "anthropic:claude-sonnet-4-5".';
    throw new HostError(`the model '${ref}' is not available. ${hint}`, options.model !== undefined);
  }
  const connection = config.connections.find((c) => c.id === parts.connectionId);
  if (connection === undefined) {
    throw new HostError(`no connection named '${parts.connectionId}'.`);
  }

  const key = await resolveKey(connection, { env });
  if (key === null && connectionNeedsKey(connection)) {
    throw new HostError(
      `no key for ${connection.id}. Run 'plato auth login ${connection.id}'.`,
    );
  }

  // The cold start names the step it is on; the session decides when a step
  // has lasted long enough to be worth saying.
  sink.phase?.('checking the model…');
  // Core cannot know a connection's limits; the discovered pool is the only
  // source (D49bf). A failed fetch is not a failed run.
  let advertised: { context?: number; maxOutput?: number } | undefined;
  // D49hf: price read from the same discovered list (OpenRouter publishes it).
  let workerPrice: ModelPrice | undefined;
  let discoveredPool: ModelPoolEntry[] = [];
  try {
    const pool = await modelPool(connection, {
      env,
      fetchImpl: options.fetchImpl,
      now: options.now,
    });
    discoveredPool = pool.pool;
    const entry = pool.pool.find((model) => model.id === parts.model);
    if (entry !== undefined) {
      advertised = {
        ...(entry.maxContext === undefined ? {} : { context: entry.maxContext }),
        ...(entry.maxOutput === undefined ? {} : { maxOutput: entry.maxOutput }),
      };
      workerPrice = entry.price;
    }
  } catch {
    // The run proceeds with unknown limits, which core answers with 128k.
  }

  const reasoning: ReasoningConfig | undefined =
    config.reasoning !== 'off' && modelSupportsReasoning(parts.model)
      ? { effort: config.reasoning }
      : undefined;

  sink.phase?.('reading the vault…');
  const vault = createVault();
  try {
    await seedVault(options.root, vault);
  } catch {
    // A protected file that cannot be read is skipped, never fatal (D49bc).
  }
  sink.phase?.('starting tools…');

  const bus = new AgentBus();
  const writer = new TranscriptWriter(runsDir(options.root, env), {
    task: options.task,
    root: options.root,
  });
  writer.attach(bus);
  // The loop tells the user things too — a stopped background shell, a failed
  // compaction, a result in a `.gitignore` path. Those arrive as `notice`
  // events, and before this nothing in either CLI host was listening to them.
  // D49kf: a quiet notice (the protected-files line, D49kd) stays in the run
  // record — the writer listens on its own — but it is not shown.
  bus.on((event) => {
    if (event.type === 'notice' && event.quiet !== true) {
      sink.notice(event.text);
    }
  });
  // D49cb: the loop mints the run id, so the mode record events wait for its
  // header rather than guessing an id of their own.
  let currentRunId = '';
  bus.on((event) => {
    if (event.type === 'run-started') {
      currentRunId = event.runId;
    }
  });
  // The live rate on the status line: per-turn provider usage for THIS run.
  // Observers share the bus, so a different run id is not the worker's usage.
  bus.on((event) => {
    if (event.type === 'usage' && event.runId === currentRunId) {
      sink.usage?.(event);
    }
  });
  // The worker run's retained-memory measurement and its in-run compactions;
  // observers share the bus, so only this run's events reach the sink.
  bus.on((event) => {
    if (event.runId !== currentRunId) return;
    if (event.type === 'context') {
      sink.context?.(event);
    } else if (event.type === 'context-compacted') {
      sink.compacted?.(event);
    }
  });
  const requestMode = sink.requestMode;
  // D49aq: the host is consulted for every ask; the sink knows whether it drew
  // a card or answered from memory. The record needs both facts together.
  sink.bindApprovalCards?.((tool, via) => {
    if (currentRunId !== '') {
      bus.emit({ type: 'approval-card', runId: currentRunId, tool, via });
    }
  });

  const specs = observerSpecs(config.team, ref, platoHome(env));
  const { handles, skipped } = await createObservers(specs, {
    config,
    env,
    fetchImpl: options.fetchImpl,
    provider: options.observerProvider,
    ...(options.recap === undefined ? {} : { recap: options.recap }),
    priceFor: (ref) => {
      const r = parseModelRef(ref, ids);
      if (r === null || r.connectionId !== connection.id) return undefined;
      return discoveredPool.find((m) => m.id === r.model)?.price;
    },
  });
  for (const skip of skipped) {
    sink.notice(`[${skip.name}] observer unavailable — ${skip.reason}`);
    sink.observer?.({ type: 'unavailable', name: skip.name, ref: skip.ref, reason: skip.reason });
  }
  for (const handle of handles) {
    sink.notice(`[${handle.name}] watching — ${handle.ref}`);
  }
  // D49hh: the philosopher sees the real tracked diff since this run started,
  // so edits made through the shell are not invisible and the user's own
  // pre-existing uncommitted work is not attributed to the run. A plain
  // folder has no diff to read and keeps the instant check path. Captured
  // before the worker runs so the first turn's edits are in the diff.
  // Observer hardening B: solo runs read the same baseline for the completion
  // checks, so the reader is created in every mode.
  const workspaceDiff = await createWorkspaceDiffReader(options.root, (text) =>
    vault.scrub(text),
  );
  // Observer hardening B: the deterministic completion checks. The timeline
  // and stash facts follow every finished tool call, in every mode.
  const completionTimeline = new CompletionTimeline();
  const completionStash = new StashTracker();
  bus.on((event) => {
    if (event.type !== 'tool-event' || event.phase !== 'done') return;
    completionTimeline.noteTool(event.tool, event.args, event.ok !== false);
    if (event.tool === 'shell') {
      const args =
        typeof event.args === 'object' && event.args !== null
          ? (event.args as Record<string, unknown>)
          : undefined;
      if (
        args?.['run_in_background'] !== true &&
        typeof args?.['command'] === 'string'
      ) {
        completionStash.note(args['command']);
      }
    }
  });
  // D49kb: runs at every final-answer attempt: computes B1–B5 and records the
  // `completion-check` event. Showing the notices waits for the review
  // callback below, so a flagged first answer can be nudged before anything
  // is shown.
  const completionChecksAt = async (answer: string): Promise<CompletionFlag[]> => {
    const ws = await workspaceDiff?.();
    const listCount = ws === undefined ? undefined : await readStashCount(options.root);
    const workingTreeEmpty = ws === undefined ? undefined : ws.text.trim() === '';
    const input: CompletionCheckInput = {
      ...(ws?.files === undefined ? {} : { diff: ws.files }),
      stash: completionStash.snapshot(listCount, workingTreeEmpty),
      timeline: completionTimeline.snapshot(),
      finalAnswer: answer,
    };
    return emitCompletionCheck(bus, currentRunId, input);
  };
  // D49kb: at most one completion nudge per run. Set when the first flagged
  // final answer is sent back to the worker for an extra turn.
  let completionNudged = false;
  const watchers = watchObservers(
    handles,
    {
      bus,
      controller,
      task: options.task,
      resumable: options.resumable !== false,
      ...(workspaceDiff === undefined ? {} : { workspaceDiff }),
    },
    {
      event: (event) => sink.observer?.(event),
      notice: (text) => sink.notice(text),
      paused: (text) => sink.observerPause?.(text),
    },
  );

  const store: AttachmentStoreRef = {
    home: platoHome(options.env),
    projectKey: projectKey(options.root),
  };
  // Housekeeping starts here and finishes on its own; the run never waits.
  void sweepAttachmentStoreOnce(store.home);
  const attachSource = options.attachmentText ?? options.task;
  const attached = await taskAttachments(attachSource, options.root, store);
  // The typed line and the model's task are the same text unless a skill run
  // supplied its expanded body: then the files ride the body, and the body is
  // what the model reads. The suffix is exactly what the attachments appended.
  const modelTask =
    options.attachmentText === undefined
      ? attached.task
      : `${options.task}${
          attached.task.startsWith(attachSource)
            ? attached.task.slice(attachSource.length)
            : ''
        }`;
  for (const skip of attached.rejected) {
    // A cause with a plain-sentence form is shown exactly as written; the rest
    // keep the older line so nothing that worked before reads differently.
    sink.notice(
      skip.sentence ??
        `${skip.kind === 'image' ? 'Image' : 'File'} @${skip.path} not attached — ${skip.reason}`,
    );
  }
  for (const attachment of attached.stored) {
    sink.notice(attachedNotice(attachment));
  }
  // Near the total, one quiet line — said once per message, after the files.
  if (attached.total >= MAX_MESSAGE_ATTACH_BYTES * MESSAGE_TOTAL_NOTICE_AT) {
    sink.notice(messageTotalNotice(attached.total));
  }
  if (attached.stored.length > 0) {
    sink.attached?.(attached.stored);
  }
  const mcp = await startMcpServers(env, options.mode, (text) => sink.notice(text));

  // The loop is about to start; the run is no longer a cold start.
  sink.phase?.(undefined);

  let result: LoopResult;
  try {
    result = await runAgentLoop({
      root: options.root,
      // A text attachment outside the project rides the task, exactly as the
      // desktop chat sends it. The typed line is what the session stores.
      task: modelTask,
      // The worker is told which watchers actually started, so its account of
      // the team matches the one the user sees.
      team: { mode: config.team, watchers: handles.map((handle) => handle.name) },
      ...(attached.images.length === 0 ? {} : { images: attached.images }),
      ...(attached.documents.length === 0 ? {} : { documents: attached.documents }),
      platform: options.platform ?? process.platform,
      env: workerEnvironment(options.root, options.platform ?? process.platform),
      getMode,
      approve: (request) => sink.approve(request),
      // A path outside the project asks here, read or write. Core supplies the
      // three answers and their wording; the sink owns the session memory.
      ...(sink.outsidePath === undefined
        ? {}
        : {
            outsidePath: async ({
              paths,
              tool,
              kind,
            }: {
              paths: readonly string[];
              tool: string;
              kind: 'read' | 'write';
            }) => {
              const entries = paths.map((path) => ({
                path,
                abs: resolve(options.root, path),
              }));
              const answer = await sink.outsidePath!(
                outsidePathCard(kind, tool, entries),
              );
              return answer !== 'deny';
            },
          }),
      provider: (() => {
        const base =
          options.provider ??
          createProvider(connection.kind, {
            apiKey: key?.key ?? '',
            baseUrl: connection.baseUrl,
            fetchImpl: options.fetchImpl,
          });
        if (options.onModelCall === undefined) {
          return base;
        }
        const onModelCall = options.onModelCall;
        return {
          id: base.id,
          completeTurn: async (request: Parameters<typeof base.completeTurn>[0]) => {
            onModelCall('start');
            const response = await base.completeTurn(request);
            onModelCall(
              'end',
              response.content.some((block) => block.type === 'tool_use'),
            );
            return response;
          },
        };
      })(),
      model: ref,
      ...(advertised === undefined ? {} : { advertised }),
      ...(workerPrice === undefined ? {} : { price: workerPrice }),
      ...(reasoning === undefined ? {} : { reasoning }),
      bus,
      controller,
      // D49bm (terminal): Esc pauses even while the closing answer streams, so
      // the run parks before that answer lands and Enter can continue it.
      pauseFinalAnswer: true,
      // D49hj: live review at the turn boundary, awaited before the next
      // worker turn so guidance is current when it arrives.
      ...(handles.length === 0
        ? {}
        : { turnReview: (_completedTurn: number) => watchers.reviewTurn() }),
      // D49hi: the completion gate. Each philosopher reviews the final answer
      // against the working-tree diff and latest command output before done.
      // Observer hardening B: the deterministic checks run on every final
      // answer in every mode. D49kb (parity with VS Code D49ka): a flagged
      // first answer is provisional — the worker gets one nudge and an extra
      // turn, with no notice and no philosopher review yet. After that, or on
      // any clean answer, the notices (with their suggestions) and the review
      // run as before.
      finalAnswerReview: async (answer: string) => {
        const flags = await completionChecksAt(answer);
        if (flags.length > 0 && !completionNudged) {
          completionNudged = true;
          return completionNudge(flags);
        }
        for (const line of completionNoticeLines(flags)) sink.notice(line);
        if (handles.length > 0) await watchers.reviewFinal(answer, flags);
        return undefined;
      },
      onText: (text: string, working?: boolean) => sink.textCommitted(text, working),
      onTextDelta: (textSoFar) => sink.textDelta(textSoFar),
      onToolEvent: (event) => sink.tool(event),
      askUser: (request) => sink.askUser(request),
      onStuckAsk: (request) => sink.stuck(request),
      respectGitignore: config.respectGitignore,
      // D49iy: the host's outside-project settings. ON, core allows that kind
      // of path with no card; OFF, the ask hook or the setting-naming refusal
      // is unchanged. The hints let a host with no ask hook say where the CLI
      // turns the setting on.
      readOutsideProject: config.readOutsideProject === true,
      writeOutsideProject: config.writeOutsideProject === true,
      outsideReadHint: OUTSIDE_READ_HINT,
      outsideWriteHint: OUTSIDE_WRITE_HINT,
      // D49ix: the protected-files notice shows once per conversation; the
      // session passes false after its first run.
      ...(options.announceProtectedFiles === undefined
        ? {}
        : { announceProtectedFiles: options.announceProtectedFiles }),
      revealProtected: (rel) => sink.reveal(rel),
      secretVault: vault,
      undoStore: { dir: undoDir(options.root, env) },
      globalConfigDir: platoHome(env),
      cache: true,
      compact: { mode: 'auto', threshold: config.compactionThreshold },
      ...(mcp.servers.length === 0 ? {} : { mcpServers: mcp.servers }),
      ...(options.history === undefined ? {} : { history: options.history }),
      ...(options.historyMessages === undefined
        ? {}
        : { historyMessages: options.historyMessages }),
      ...(options.requestOnlyMessages === undefined
        ? {}
        : { requestOnlyMessages: options.requestOnlyMessages }),
      // D49cq: the registry and the delivery live in the CLI's live session;
      // a host without one keeps both tools off.
      ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
      ...(options.origin === undefined ? {} : { origin: options.origin }),
      ...(options.originFrom === undefined ? {} : { originFrom: options.originFrom }),
      ...(options.skills === undefined ? {} : { skills: options.skills }),
      // Passing this is what offers `request_mode` to the model and adds the
      // prompt paragraph; a host without it keeps the prose fallback (D49cb).
      ...(requestMode === undefined
        ? {}
        : {
            requestMode: async (request: { mode: Mode; reason: string }) => {
              const current = getMode();
              const result = await requestMode({ ...request, current });
              if (currentRunId !== '') {
                bus.emit({
                  type: 'mode-requested',
                  runId: currentRunId,
                  from: current,
                  to: request.mode,
                  approved: result.ok,
                });
                if (result.ok) {
                  bus.emit({
                    type: 'mode-changed',
                    runId: currentRunId,
                    from: current,
                    to: request.mode,
                    at: new Date().toISOString(),
                    via: 'request',
                  });
                }
              }
              return result;
            },
          }),
    });
  } finally {
    // D49hf: a check started on the last turn can still be in flight; let it
    // finish (bounded) before the record closes and the closing line is built.
    await watchers.settle();
    mcp.stop();
    writer.close();
  }

  const observerLine = observerSummary(handles);
  const totals = observerTotals(handles);
  if (observerLine !== undefined && totals !== undefined) {
    sink.observer?.({
      type: 'done',
      text: observerLine,
      checks: totals.checks,
      interventions: totals.interventions,
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      costUsd: totals.costUsd,
    });
  }
  return result;
}

export interface RunIo extends Streams {
  input: CliInput;
  /** Present only when the input is a terminal. */
  prompter?: Prompter;
}

export interface TaskOptions extends ExecuteOptions {
  outputFormat: OutputFormat;
  io: RunIo;
  /** The conversation this run belongs to, saved after it ends. */
  session?: StoredSession;
}

const NO_USER =
  'The user is not available to answer. Continue with your best judgment, or stop and explain what you need.';

export function createStreamSink(io: RunIo, format: OutputFormat): RunSink {
  const wantsText = format === 'text';
  let shown = '';
  let notedNoTerminal = false;
  let notedPromptClosed = false;

  const noteNoTerminal = (): void => {
    if (!notedNoTerminal) {
      notedNoTerminal = true;
      io.err(
        'No terminal to ask for approval; the call was refused. ' +
          'Run with --mode auto to allow tool calls unattended.\n',
      );
    }
  };

  // A prompt that cannot be read — a closed stdin, a terminal that went away —
  // is an answer nobody gave, so the caller fails closed on null.
  const ask = async (prompt: string): Promise<string | null> => {
    if (io.prompter === undefined) {
      return null;
    }
    try {
      return await io.prompter.ask(prompt);
    } catch {
      if (!notedPromptClosed) {
        notedPromptClosed = true;
        io.err('The input closed before an answer came; the run treats that as No.\n');
      }
      return null;
    }
  };

  // The "allow for this session" answer covers every outside path, read or
  // write, until this process ends. Nothing is written to the settings.
  let outsideAllowed = false;

  const sink: RunSink = {
    textDelta(soFar) {
      if (format === 'stream-json') {
        if (!soFar.startsWith(shown)) {
          shown = '';
        }
        if (soFar.length > shown.length) {
          io.out(`${JSON.stringify({ type: 'text.delta', text: soFar.slice(shown.length) })}\n`);
          shown = soFar;
        }
        return;
      }
      if (!wantsText) {
        return;
      }
      if (!soFar.startsWith(shown)) {
        if (shown.length > 0) {
          io.out('\n');
        }
        shown = '';
      }
      if (soFar.length > shown.length) {
        io.out(soFar.slice(shown.length));
        shown = soFar;
      }
    },
    textCommitted(text) {
      if (wantsText) {
        if (text.length > shown.length && text.startsWith(shown)) {
          io.out(text.slice(shown.length));
        } else if (shown.length === 0 && text.length > 0) {
          io.out(text);
        }
        io.out('\n');
        shown = '';
        return;
      }
      if (format === 'stream-json' && text.length > 0) {
        io.out(`${JSON.stringify({ type: 'text', text })}\n`);
      }
    },
    tool(event) {
      if (format === 'stream-json') {
        io.out(
          `${JSON.stringify({
            type: 'tool',
            tool: event.tool,
            phase: event.phase,
            ...(event.ok === undefined ? {} : { ok: event.ok }),
            ...(event.reason === undefined ? {} : { reason: event.reason }),
          })}\n`,
        );
        return;
      }
      const line = toolLine(event);
      if (line !== null) {
        io.err(`${line}\n`);
      }
    },
    async approve(request) {
      if (request.preview !== undefined && request.preview.length > 0) {
        io.err(`\n${request.preview}\n`);
      }
      if (io.prompter === undefined) {
        noteNoTerminal();
        return false;
      }
      // The plain line asks the situation too, so no host names the tool (D49ba).
      const answer = await ask(`${approvalHeading(request.tool, request.args)} [y/N] `);
      return answer !== null && /^(y|yes)$/i.test(answer.trim());
    },
    async askUser(request) {
      if (io.prompter === undefined) {
        return request.questions.map(() => NO_USER);
      }
      const answers: string[] = [];
      for (const question of request.questions) {
        io.err(
          `\n${question.header !== undefined ? `${question.header}: ` : ''}${question.question}\n`,
        );
        if (question.context !== undefined) {
          io.err(`${question.context}\n`);
        }
        question.options.forEach((option, index) => {
          const marker = option === question.recommended ? ' (recommended)' : '';
          io.err(`  ${index + 1}. ${option}${marker}\n`);
        });
        const prompt =
          question.multiple === true
            ? 'Choose one or more by number, comma-separated, or type an answer: '
            : question.options.length > 0
              ? 'Choose a number, or type an answer: '
              : 'Answer: ';
        const read = await ask(prompt);
        if (read === null) {
          answers.push(NO_USER);
          continue;
        }
        const raw = read.trim();
        if (question.multiple === true) {
          const picks = raw
            .split(',')
            .map((part) => Number.parseInt(part.trim(), 10))
            .filter(
              (pick) => Number.isInteger(pick) && pick >= 1 && pick <= question.options.length,
            );
          answers.push(
            picks.length > 0
              ? picks.map((pick) => question.options[pick - 1] ?? '').join('; ')
              : raw,
          );
        } else {
          const pick = Number.parseInt(raw, 10);
          answers.push(
            Number.isInteger(pick) && pick >= 1 && pick <= question.options.length
              ? (question.options[pick - 1] ?? '')
              : raw.length > 0
                ? raw
                : (question.recommended ?? ''),
          );
        }
      }
      return answers;
    },
    async stuck(request) {
      const what =
        request.kind === 'repeat'
          ? `${request.call ?? 'the same call'} repeated ${request.count} times`
          : `no progress for ${request.count} turns`;
      io.err(`\nPlato looks stuck: ${what}.\n`);
      if (io.prompter === undefined) {
        io.err('Stopping the run because there is no terminal to ask.\n');
        return { action: 'stop' };
      }
      const answer = await ask('Continue with guidance, or stop? [c/s] ');
      if (answer === null || /^s/i.test(answer.trim())) {
        return { action: 'stop' };
      }
      const guidance = (await ask('Guidance (optional): '))?.trim() ?? '';
      return guidance.length > 0 ? { action: 'continue', guidance } : { action: 'continue' };
    },
    async reveal(rel) {
      const answer = await ask(
        `Show ${rel} with its secret values replaced by placeholders? [y/N] `,
      );
      return answer !== null && /^(y|yes)$/i.test(answer.trim());
    },
    notice(text) {
      io.err(`${text}\n`);
    },
    observer(event) {
      if (event.type === 'done') {
        io.err(`${event.text}\n`);
      }
    },
  };
  // D49iy: without a terminal nobody can answer an outside-path card, so the
  // sink gives no ask hook. Core then refuses the path with the sentence that
  // names the setting, followed by the CLI's own config command.
  if (io.prompter !== undefined) {
    sink.outsidePath = async (card) => {
      // The session answer covers every later outside path, read or write;
      // the card already said so, and later calls are allowed without a repeat notice.
      if (outsideAllowed) {
        return 'session';
      }
      io.err(`\n${card.title}\n`);
      for (const line of card.lines) {
        io.err(`${line}\n`);
      }
      io.err(`${card.why}\n`);
      card.answers.forEach((answer, index) => {
        io.err(`  ${index + 1}. ${answer.label} — ${answer.hint}\n`);
      });
      const answer = await ask('Choose 1, 2 or 3 [3]: ');
      const pick = answer?.trim();
      if (pick === '1') return 'once';
      if (pick === '2') {
        outsideAllowed = true;
        return 'session';
      }
      return 'deny';
    };
  }
  return sink;
}

export async function runTask(options: TaskOptions): Promise<number> {
  const { io } = options;
  const controller = new RunController();
  let interrupts = 0;
  const onSigint = (): void => {
    interrupts += 1;
    if (interrupts === 1) {
      io.err('\nStopping at the next safe point. Press Ctrl+C again to exit.\n');
      controller.cancel();
    } else {
      process.exit(130);
    }
  };
  process.on('SIGINT', onSigint);

  if (options.outputFormat === 'stream-json') {
    io.out(
      `${JSON.stringify({
        type: 'start',
        model: options.model ?? options.config.model,
        mode: options.mode,
      })}\n`,
    );
  }

  let result: LoopResult;
  const sink = createStreamSink(io, options.outputFormat);
  // A one-shot continuation carries its receipts forward: a legacy session
  // with only flat history gets a log now, so the next request sees what this
  // run read, ran and compacted.
  const session = options.session;
  const fullMode = session !== undefined && session.memoryMode === 'full';
  const rawBefore = fullMode
    ? rawHistoryForMode('full', session.rawMessages)
    : undefined;
  if (session !== undefined && !fullMode) {
    // Short notes never carry stale raw results into this run or the save.
    delete session.rawMessages;
  }
  const loopHistoryMessages = fullMode
    ? (rawBefore ?? options.historyMessages)
    : options.historyMessages;
  let overflowNotice: string | undefined;
  if (fullMode && rawBefore !== undefined) {
    const window = await resolveContextWindow({
      config: options.config,
      model: options.model ?? options.config.model,
      env: options.env,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    const overflow = rawOverflow(
      rawBefore,
      overheadFor(session.log ?? [], session.overheadTokens, window),
      window,
    );
    if (overflow !== null) overflowNotice = rawOverflowNotice(overflow);
  }
  const baseNotice = sink.notice.bind(sink);
  let overflowNoted = false;
  sink.notice = (text) => {
    if (isMemoryOverflowNotice(text)) {
      if (overflowNoted) return;
      overflowNoted = true;
    }
    baseNotice(text);
  };
  if (overflowNotice !== undefined) sink.notice(overflowNotice);
  let log: ChatRow[] | undefined =
    session === undefined
      ? undefined
      : (session.log ?? (session.log = chatRowsFromHistory(session.history)));
  let openingRow: number | undefined;
  let userRow: ChatRow | undefined;
  if (log !== undefined) {
    userRow = { k: 'msg', cls: 'you', text: options.task };
    log.push(userRow);
    openingRow = log.length - 1;
  }
  let pendingCompaction: PendingCompaction | undefined;
  // D49jf: a one-shot run that keeps a session log writes working text as
  // `work` rows (one block per run of consecutive working commits) and the
  // saved answer from the non-working commits alone — the same shape the Ink
  // session writes, so resuming there reads the transcript the same way.
  let workingBuffer: string[] = [];
  const answerBuffer: string[] = [];
  const flushWorkingLog = (): void => {
    if (workingBuffer.length === 0) return;
    const text = workingBuffer.join('\n');
    workingBuffer = [];
    if (text.trim().length === 0) return;
    if (log !== undefined) {
      log.push({ k: 'msg', cls: 'work', text });
      if (session !== undefined) session.log = log;
    }
  };
  const baseTextCommitted = sink.textCommitted.bind(sink);
  sink.textCommitted = (text, working) => {
    if (working === true) {
      if (text.length > 0) workingBuffer.push(text);
    } else {
      flushWorkingLog();
      if (text.length > 0) answerBuffer.push(text);
    }
    baseTextCommitted(text, working);
  };
  const baseTool = sink.tool.bind(sink);
  sink.tool = (event) => {
    flushWorkingLog();
    if (
      log !== undefined &&
      (event.phase === 'done' ||
        event.phase === 'refused' ||
        event.phase === 'declined')
    ) {
      log.push(toolRowFromEvent(event));
      if (session !== undefined) session.log = log;
    }
    baseTool(event);
  };
  sink.compacted = (event) => {
    // Keep the LAST record: one summary row of the run's final compacted state.
    pendingCompaction = { summary: event.summary, keptFrom: event.keptFrom };
  };
  const applyPendingCompaction = (): void => {
    if (log === undefined || pendingCompaction === undefined) return;
    log = withCompactionRow(log, pendingCompaction, openingRow);
    if (session !== undefined) session.log = log;
    pendingCompaction = undefined;
  };
  sink.attached = (attachments) => {
    if (userRow !== undefined && attachments.length > 0) {
      userRow.attachments = attachments;
    }
  };
  // D49hf: keep the observer totals for the machine-readable result.
  let observerUsage:
    | {
        checks: number;
        interventions: number;
        inputTokens: number;
        outputTokens: number;
        costUsd: number;
      }
    | undefined;
  const baseObserver = sink.observer?.bind(sink);
  sink.observer = (event) => {
    if (event.type === 'done') {
      observerUsage = {
        checks: event.checks,
        interventions: event.interventions,
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        costUsd: event.costUsd,
      };
    }
    baseObserver?.(event);
  };
  try {
    // One task and exit: no control in this process can resume a park, so an
    // observer's pause must stop the run rather than strand it.
    const { history: shortHistory, ...rest } = options;
    result = await executeTask(
      {
        ...rest,
        ...(fullMode || shortHistory === undefined ? {} : { history: shortHistory }),
        ...(loopHistoryMessages === undefined
          ? {}
          : { historyMessages: loopHistoryMessages }),
        resumable: false,
      },
      sink,
      controller,
    );
  } catch (error) {
    // A failed run that compacted before it failed still keeps its summary.
    applyPendingCompaction();
    flushWorkingLog();
    // A failed full-mode run keeps the previously saved raw turns; nothing
    // partial is persisted.
    const message = error instanceof Error ? error.message : String(error);
    io.err(`plato: ${message}\n`);
    if (options.outputFormat !== 'text') {
      io.out(`${JSON.stringify({ type: 'error', message })}\n`);
    }
    return error instanceof HostError && error.usage ? 2 : 1;
  } finally {
    process.off('SIGINT', onSigint);
  }

  // The summary row lands before the final answer row, then the answer joins
  // the same log so the next continuation replays the receipts in order.
  applyPendingCompaction();
  flushWorkingLog();
  const answer = joinAnswerText(answerBuffer);
  if (options.session !== undefined) {
    options.session.history.push({ role: 'user', text: options.task });
    if (answer.length > 0) {
      options.session.history.push({ role: 'assistant', text: answer });
    }
    if (log !== undefined) {
      if (answer.length > 0) {
        log.push({ k: 'msg', cls: 'bot', text: answer });
      }
      options.session.log = log;
    }
    if (fullMode) {
      options.session.rawMessages = nextRawHistory(
        result.summary,
        result.conversation,
      );
    }
    options.session.memoryMode = fullMode ? 'full' : 'short';
    options.session.overheadTokens = result.overheadTokens;
    options.session.model = options.model ?? options.config.model;
    options.session.mode = options.mode;
    options.session.team = options.config.team;
    try {
      saveSession(options.root, options.env, options.session);
    } catch (error) {
      io.err(`plato: could not save the session: ${(error as Error).message}\n`);
    }
  }

  if (options.outputFormat === 'text') {
    if (result.reason !== 'complete') {
      io.err(`Run ended: ${reasonText(result.reason)}.\n`);
      if (result.stuckNote !== undefined) {
        io.err(`${result.stuckNote}\n`);
      }
    }
    io.err(`${summary(result)}\n`);
  } else {
    io.out(
      `${JSON.stringify({
        type: 'result',
        model: options.model ?? options.config.model,
        mode: options.mode,
        reason: result.reason,
        finalText: result.finalText,
        turns: result.turns,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costUsd: result.costUsd,
        cacheReadTokens: result.cacheReadTokens,
        ...(observerUsage === undefined ? {} : { observer: observerUsage }),
        ...(result.truncated === true ? { truncated: true } : {}),
        ...(result.stuckNote === undefined ? {} : { stuckNote: result.stuckNote }),
      })}\n`,
    );
  }

  return result.reason === 'complete' ? 0 : 1;
}
