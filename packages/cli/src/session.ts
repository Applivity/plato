import {
  GRANT_CARD_OPTIONS,
  GRANT_KEEP_ASKING,
  HOOKS_ALLOWED_RUN_LINE,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOK_CARD_OPTIONS,
  HOOKS_DECLINED_LINE,
  HookRuntime,
  IdleFold,
  RunController,
  applyFold,
  SKILL_BODY_MAX_CHARS,
  SKILL_SHELL_DECLINED,
  SkillRuntime,
  SkillShellBlockedError,
  SkillShellError,
  allowedForConversationLine,
  allowedForMessageLine,
  approvalAnswered,
  approvalAnsweredSession,
  approvalCancelled,
  approvalHeading,
  buildApprovalPreview,
  createProvider,
  createSkillGrantStore,
  createSkillHookConsentStore,
  createVault,
  decideWithArgs,
  declineSource,
  detectSkillChanges,
  executeTool,
  expandSkillBodyWithShell,
  foldRawHistory,
  grantCardBody,
  grantRevokedLine,
  hookCardBody,
  hookSetHash,
  seedVault,
  importSource,
  inboundTask,
  isWriteTool,
  conversationRecap,
  loadSkills,
  markOfferShown,
  noteSkillsPageOpened,
  nextRawHistory,
  parseModelRef,
  planFold,
  rawHistoryForMode,
  rawOverflow,
  rawOverflowNotice,
  rawRetainedFromTotal,
  rawRetainedTokens,
  rawThresholdTokens,
  recentWorkBlock,
  retainedTokens,
  shortHistoryToRawMessages,
  removeSkillCopy,
  removeSkillSource,
  setSkillEnabledInStore,
  shouldAutoCompact,
  toolLine as logToolLine,
  toolWords,
  updateSkillCopy,
  userInvocableMessage,
  writePathsOf,
  type ApprovalRequest,
  type CanonicalMessage,
  type ChatProvider,
  type HookConsentAnswer,
  type HookConsentRequest,
  type HookProcessRunner,
  type Mode,
  type NamedSkill,
  type OutsidePathCard,
  type SecretVault,
  type ShellCommandOutcome,
  type SkillCatalog,
  type SkillCommandRequest,
  type SkillCommandRunner,
  type SkillLoaderInput,
  type SkillChange,
  type SkillGrantAnswer,
  type SkillGrantRequest,
  type SkillGrantStore,
  type SkillHookConsentStore,
  type SkillMenuRow,
  type StuckRequest,
} from '@applivity/plato-core';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { replayAttachments } from './attachments.js';
import {
  LEGACY_OVERHEAD_TOKENS,
  chatRowsFromHistory,
  foldConversation,
  foldNotice,
  historyFromRows,
  overheadFor,
  requestHistory,
  resolveContextWindowInfo,
  retainedContextTokens,
  toolRowFromEvent,
  withCompactionRow,
  withoutRawFoldSummaries,
  type ChatRow,
  type ContextWindowInfo,
  type FoldCause,
  type PendingCompaction,
} from './compaction.js';
import { COMMANDS, slashText } from './completion.js';
import {
  AUTOCOMPACT_INVALID,
  autocompactNotice,
  parseAutocompact,
} from './autocompact.js';
import {
  loadConfig,
  saveConfig,
  type ConnectionConfig,
  type MemoryMode,
  type PlatoConfig,
  type Team,
} from './config.js';
import {
  MEMORY_CONFIRM_BODY,
  MEMORY_CONFIRM_OPTIONS,
  MEMORY_INVALID,
  MEMORY_PENDING,
  isMemoryOverflowNotice,
  memoryLabel,
  memorySwitchNotice,
} from './memory.js';
import { HostError } from './errors.js';
import { connectionNeedsKey, resolveKey } from './keys.js';
import { applyUndo, planUndo } from '@applivity/plato-core';
import {
  createSession,
  listSessions,
  loadSession,
  saveSession as persistSession,
  titleFor,
  type StoredSession,
} from './sessions.js';
import { relativeTime } from './history.js';
import { compactTokens } from './format/terminal.js';
import { connectionModels, modelRefs } from './modelList.js';
import type {
  InboundMessage,
  LiveSession,
  ReceiveResult,
  RunOrigin,
  RunOriginPeer,
  SendOutcome,
  SessionDescription,
} from '@applivity/plato-core';
import {
  executeTask,
  joinAnswerText,
  undoDir,
  reasonText,
  summary,
  toolLine,
  toolTarget,
  type AskQuestion,
  type AskRequest,
  type ExecuteOptions,
  type RunSink,
} from './host.js';
import type { ObserverEvent, ObserverSpec } from './team.js';
import { runHookProcess } from './hooks.js';
import { platoHome, projectKey, runsDir, type Env } from './paths.js';
import {
  buildSkillsPage,
  closeSkillName,
  declinedLine,
  importedLine,
  offerLines,
  skillLoaderInput,
  type SkillsOffer,
} from './skills.js';

/**
 * The interactive session: the pure view state the terminal renders, plus the
 * card promises the run awaits. It holds no React and no terminal I/O, so the
 * whole card and command path is testable without a TTY (D49bw principle 5).
 */
export interface SessionOptions {
  root: string;
  config: PlatoConfig;
  env: Env;
  mode?: Mode;
  model?: string;
  fetchImpl?: typeof fetch;
  now?: number;
  provider?: ChatProvider;
  observerProvider?: (spec: ObserverSpec) => ChatProvider | null;
  /** A saved conversation to resume. */
  stored?: StoredSession;
  /**
   * The context window to plan a fold against. Absent, the connection's
   * advertised value is used, and 128k when it advertises nothing. Injected by
   * the fold tests so a small conversation can cross a real threshold.
   */
  maxContext?: number;
  /** Called when a queued `/exit` runs; the terminal owns leaving. */
  onExit?: () => void;
  /** Injected by the idle-fold tests; production uses an hour and 200k tokens. */
  idle?: {
    afterMs?: number;
    minTokens?: number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
  };
  /**
   * The `~` the six skill sources resolve against. A test seam; production
   * uses the real home directory, which is what `~/.claude/skills` names.
   */
  skillsHomeDir?: string;
  /**
   * A test seam for a skill's shell blocks. Production runs each command
   * through the shell tool's executor, with its mode rule and approval card.
   */
  skillRunner?: SkillCommandRunner;
  /**
   * A test seam for a skill's hooks. Production spawns the argv core builds
   * (`hookShellCommand`) through `runHookProcess`.
   */
  hookRunner?: HookProcessRunner;
}

export type RowKind =
  | 'user'
  | 'assistant'
  | 'tool'
  /** D49jf: the model's narration while it works; drawn muted and collapsed. */
  | 'working'
  | 'notice'
  | 'error'
  | 'inbound'
  | 'outbound';

/**
 * What Ctrl+O shows for a tool row. Only facts the session has: the row's own
 * words, the full target (the one-line row shortens it), when it began, how
 * long it took, and how it ended. Tool output is never stored, so it is never
 * shown.
 */
export interface ToolDetail {
  tool: string;
  /** The tool's words, e.g. "running a command". */
  doing: string;
  /** The call's target, unabbreviated, when it named one. */
  target?: string;
  requestedAt?: number;
  startedAt?: number;
  endedAt?: number;
  /** running, done, failed, refused, or declined. */
  outcome: string;
  reason?: string;
  /** Rebuilt from the saved log: its timing was never stored. */
  fromLog?: boolean;
}

/** How an approval was answered. A session grant is its own outcome, not a wider "yes". */
export type ApprovalOutcome = 'allowed' | 'denied' | 'cancelled' | 'session';

export interface Row {
  id: number;
  kind: RowKind;
  text: string;
  detail?: ToolDetail;
  /**
   * Set on the row that records an approval's answer, so the view can colour
   * the outcome word alone instead of reading colour out of the stored text.
   * Esc is a real answer and records `denied`; only a close on the person's
   * behalf (Ctrl+C, a host releasing the card) records `cancelled`.
   */
  outcome?: ApprovalOutcome;
  /** The exact word `outcome` owes; the view splits the row only on a match. */
  word?: string;
}

/** A saved conversation as the picker shows it: the name can be long, the id stays. */
export interface ResumeChoice {
  id: string;
  title: string;
  /** "3m ago · 12 turns · ~34k"; enough to tell two conversations apart. */
  meta: string;
}

export interface SessionStatus {
  model: string;
  mode: Mode;
  team: Team;
  /** Plato Memory for this chat, shown on the status line. */
  memoryMode: MemoryMode;
  /** A queued switch waits for the current reply to finish. */
  memoryAppliesAfterReply?: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  turns: number;
  /** What the run is doing now: the tool's own words. */
  activity?: string;
  /** When the run started, so the terminal can tick the elapsed seconds. */
  startedAt?: number;
  /** The history the next request carries, as estimated tokens. */
  contextTokens: number;
  /** The window the fold measures against; absent until it is resolved. */
  contextWindow?: number;
  /**
   * True when `contextWindow` is the fallback, not a number the connection or
   * the user supplied. The line shows it as `~131k`, never as a fact.
   */
  contextWindowApprox?: boolean;
  /** True when the next run would fold: the history is at the threshold. */
  contextDue?: boolean;
  /**
   * The current run's output and input tokens so far, from provider usage
   * events. The status line divides the output by the run's elapsed time for
   * a live rate, and adds both to the conversation's running totals.
   */
  runOutputTokens?: number;
  runInputTokens?: number;
  /** The last completed run's output tokens, for its kept rate. */
  lastRunOutputTokens?: number;
  /** The last completed run's wall time, for its kept duration. */
  lastRunMs?: number;
  /**
   * The cold-start step the run is waiting on — `checking the model…`,
   * `starting tools…` — and when it began. The terminal keeps a step quiet
   * until it has lasted a second.
   */
  waiting?: string;
  waitingSince?: number;
}

export interface ApprovalCard {
  kind: 'approval';
  tool: string;
  /** Core's heading: the situation, never the tool's internal name. */
  heading: string;
  preview?: string;
  options: string[];
  selected: number;
}

export interface QuestionCard {
  kind: 'question';
  header?: string;
  question: string;
  context?: string;
  /** The model's choices. The row after these is "type your own answer". */
  options: string[];
  multiple: boolean;
  recommended?: string;
  selected: number;
  toggled: boolean[];
  freeText: boolean;
  text: string;
  index: number;
  total: number;
}

export interface StuckCard {
  kind: 'stuck';
  message: string;
  options: string[];
  selected: number;
}

export interface RevealCard {
  kind: 'reveal';
  protectedPath: string;
  options: string[];
  selected: number;
}

/** D49cb: the model asked for another mode, and only the user's yes changes it. */
export interface ModeCard {
  kind: 'mode';
  current: Mode;
  mode: Mode;
  reason: string;
  options: string[];
  selected: number;
  /**
   * Box 3 (B-18): only the plan→edit switch carries the muted sentence that
   * says the switch persists and how to undo it.
   */
  foot?: string;
}

/**
 * Skills phase 2 (D49gd): a typed skill in plan mode needs a command that
 * would change files. The card names the skill and shows the actual command;
 * its only switch is to edit, never to auto, and the switch happens before
 * the command runs. It is not the model's `request_mode` card and does not
 * count against the model's three requests.
 */
export interface InvocationCard {
  kind: 'invocation';
  skill: string;
  command: string;
  options: string[];
  selected: number;
}

/**
 * Box 2 (D49gd): a skill's `allowed-tools` grant, drawn once per skill per run
 * in edit mode. Core owns the title, the body, the warning and the options;
 * this card joins them with the same arrow/Enter/Esc machine as the others.
 * Esc is not "Keep asking": it dismisses, which stops a re-ask this run and
 * never stores a decline.
 */
export interface GrantCard {
  kind: 'grant';
  skill: string;
  patterns: string[];
  body: string;
  /** True when an entry is a whole-tool shell grant: draw the caution. */
  wholeShell: boolean;
  options: string[];
  selected: number;
}

/**
 * Box 3 (D49gd): a skill's `hooks`, drawn at load in every mode — a hook is
 * consent to code, not a permission grant, so auto still asks this one card.
 * Core owns the title, the body, the caution, the foot and the options; the
 * lines are `<moment> · <command>`. Esc dismisses without storing a decline.
 */
export interface HookConsentCard {
  kind: 'hook-consent';
  skill: string;
  body: string;
  lines: string[];
  options: string[];
  selected: number;
}

/**
 * The consent card's full hook list, opened with `v` when the card windows it.
 * Esc returns to the card with the same selection; the consent promise is
 * untouched until the card itself is answered.
 */
export interface HookListCard {
  kind: 'hook-list';
  skill: string;
  lines: string[];
  /** The first line the view should show; the view clamps it. */
  offset: number;
}

/**
 * A path outside the project — read or write. Core supplies the three answers
 * and their hints; the session remembers the wider one in memory only.
 */export interface OutsideCard {
  kind: 'outside';
  title: string;
  lines: string[];
  why: string;
  options: string[];
  selected: number;
}

/** `/resume`: this workspace's saved conversations, ready to switch to. */
export interface ResumeCard {
  kind: 'resume';
  title: string;
  /** The card machinery moves by `options`; each is a choice's title. */
  options: string[];
  selected: number;
  choices: ResumeChoice[];
}

/**
 * `/skills`: the page. The dim lines state the sources and the skills; the
 * options are the actions. The actions are not in the view state, because a
 * card is state and a function is not: the session's page loop holds them and
 * takes the selected index from this card.
 */
export interface SkillsCard {
  kind: 'skills';
  title: string;
  lines: string[];
  options: string[];
  selected: number;
}

/** `/memory short` when saved full results would be deleted. */
export interface MemoryCard {
  kind: 'memory';
  body: string;
  options: string[];
  selected: number;
}

export type Card =
  | ApprovalCard
  | QuestionCard
  | StuckCard
  | RevealCard
  | ModeCard
  | InvocationCard
  | GrantCard
  | HookConsentCard
  | HookListCard
  | OutsideCard
  | ModelCard
  | ResumeCard
  | SkillsCard
  | MemoryCard;

/** The model picker: each choice is a `connection:model`, plus one way in. */
export interface ModelCard {
  kind: 'model';
  title: string;
  notes: string[];
  options: string[];
  selected: number;
}

export interface ObserverView {
  name: string;
  color: string;
  state: string;
  last?: string;
}

export interface ViewState {
  rows: Row[];
  streaming: string;
  card: Card | null;
  status: SessionStatus;
  observers: ObserverView[];
  running: boolean;
  /**
   * D49bm (terminal): `requested` is Esc heard and the pause asked for;
   * `parked` is the run actually waiting at a safe point. They are different
   * facts, and the hint line must not claim the second while only the first is
   * true — a tool already running cannot be stopped mid-write.
   */
  pause: 'none' | 'requested' | 'parked';
  /** The setup screen has the terminal until it finishes. */
  setup: boolean;
  /**
   * S-H.3: the first-launch consent notice, above the composer. Null when
   * there is nothing to ask. The keys apply only while the composer is empty.
   */
  skillsOffer: SkillsOffer | null;
  /** S-F3: the imported skills, for the `/` menu, in core's order. */
  skillRows: SkillMenuRow[];
}

/** `/help`, built from the menu's table so the two can never disagree (D49cd). */
const HELP_WIDTH = Math.max(...COMMANDS.map((command) => slashText(command).length)) + 2;
const KEY_WIDTH = 10;
/** How long the first Esc of a paused run waits for its partner. */
const ESC_STOP_MS = 1500;
/**
 * Box 3 (B-18): the plan→edit switch is remembered for the conversation, so
 * the card that makes it says how to undo it. Only that card carries it: not
 * the stay card, not the skill's plan card, not any other.
 */
const MODE_FOOT_PLAN_TO_EDIT = 'Edit stays on until you change it back with Shift+Tab.';
/**
 * The longest name a conversation can carry (`/title`). It matches the length
 * the live registry publishes in core (`MAX_PUBLISHED_NAME_CHARS`), and the
 * same trim the derived name uses: 57 characters and an ellipsis.
 */
const TITLE_MAX = 60;
/**
 * Commands that may act while a run is live. A WHITELIST, not a blacklist: a
 * command added later is refused by default. The old queue-then-run path hid
 * this class of problem by deferring everything, which made `/undo` safe by
 * accident — it must not put files back while the run is writing them, and
 * `/resume` must not switch the conversation out from under the run.
 */
const RUN_SAFE_COMMANDS = new Set([
  '/help',
  '/queue',
  '/sessions',
  '/compact',
  '/autocompact',
  '/memory',
]);
export const SESSION_HELP = [
  'Commands',
  ...COMMANDS.map(
    (command) => `  ${slashText(command).padEnd(HELP_WIDTH)}${command.summary}`,
  ),
  '',
  'Keys',
  `  ${'Esc'.padEnd(KEY_WIDTH)}pause the run; Esc Esc stops a paused run`,
  `  ${'Enter'.padEnd(KEY_WIDTH)}steer the run; /queue <text> waits for the next run`,
  `  ${'/continue'.padEnd(KEY_WIDTH)}resume a paused run; with text, send it and resume`,
  `  ${'Alt+Enter'.padEnd(KEY_WIDTH)}start a new line in the composer`,
  `  ${'Ctrl+C'.padEnd(KEY_WIDTH)}stop the run`,
  '',
  'A paused run does not survive Plato exiting.',
].join('\n');

/**
 * What a NON-write session approval is remembered against: the tool and the
 * host it reached, the tool and the path it named, or the tool alone. A write
 * is not remembered here — it is remembered per file, by `writePathsOf`.
 */
function approvalKey(request: ApprovalRequest): string {
  if (request.host !== undefined) {
    return `${request.tool}:${request.host}`;
  }
  const path = request.args['path'];
  return typeof path === 'string' ? `${request.tool}:${path}` : request.tool;
}

/** How a tool call ended, in one word, from the event or the saved phase. */
function toolOutcome(phase: string | undefined, ok: boolean | undefined): string {
  if (phase === 'done') {
    return ok === false ? 'failed' : 'done';
  }
  if (phase === 'refused' || phase === 'declined') {
    return phase;
  }
  return phase ?? 'done';
}

/**
 * The line the person reads for a message from another session. It names the
 * session by its title, the way the outbound row does; the registry id is
 * their protocol's business and never the reader's (2026-12-01).
 */
function inboundLine(message: InboundMessage): string {
  return `↳ from ${message.from.name}: ${message.text}`;
}

/**
 * Why a send did not arrive, in the words the tool itself uses — the person
 * reads the row, not the model's tool output, so the two must not disagree.
 */
function sendRefusal(
  to: string,
  reply: boolean,
  outcome: Extract<SendOutcome, { ok: false }>,
): string {
  switch (outcome.reason) {
    case 'unknown':
      return reply
        ? 'the session that sent this task is no longer running.'
        : `no live session matches "${to}".`;
    case 'ambiguous':
      return `more than one session matches "${to}".`;
    case 'self':
      return 'that is this session.';
    case 'closed':
      return 'that session is no longer running.';
    case 'empty':
      return 'the message is empty.';
    case 'too-long':
      return 'the message is too long.';
    case 'not-accepting':
      return outcome.detail === undefined
        ? 'it refused the message.'
        : `it refused the message: ${outcome.detail.replace(/[.!?]+$/, '')}.`;
    case 'error':
      return outcome.detail === undefined
        ? 'delivery failed.'
        : `delivery failed: ${outcome.detail.replace(/[.!?]+$/, '')}.`;
  }
}

/** A saved tool row's detail: what was recorded, and nothing that was not. */
function toolDetailFromLog(entry: ChatRow): ToolDetail {
  const tool = entry.tool ?? 'tool';
  return {
    tool,
    doing: toolWords(tool).doing,
    outcome: toolOutcome(entry.phase, entry.ok),
    fromLog: true,
  };
}

/** The view rows for a log, as both the constructor and `/resume` build them. */
function rowsFromLog(log: readonly ChatRow[]): Row[] {
  const rows: Row[] = [];
  for (const entry of log) {
    if (entry.k === 'msg' && entry.cls === 'you') {
      rows.push({ id: rows.length + 1, kind: 'user', text: entry.text ?? '' });
    } else if (entry.k === 'msg' && entry.cls === 'bot') {
      rows.push({ id: rows.length + 1, kind: 'assistant', text: entry.text ?? '' });
    } else if (entry.k === 'msg' && entry.cls === 'work') {
      // D49jf: working notes come back collapsed, like they were on screen.
      // Consecutive notes are one block, as they were when the run wrote them.
      const text = entry.text ?? '';
      if (text.length === 0) continue;
      const last = rows[rows.length - 1];
      if (last !== undefined && last.kind === 'working') {
        last.text = `${last.text}\n${text}`;
      } else {
        rows.push({ id: rows.length + 1, kind: 'working', text });
      }
    } else if (entry.k === 'msg' && entry.cls === 'in') {
      rows.push({ id: rows.length + 1, kind: 'inbound', text: entry.text ?? '' });
    } else if (entry.k === 'msg' && entry.cls === 'out') {
      rows.push({ id: rows.length + 1, kind: 'outbound', text: entry.text ?? '' });
    } else if (entry.k === 'tool') {
      rows.push({
        id: rows.length + 1,
        kind: 'tool',
        text: logToolLine(entry) ?? '',
        detail: toolDetailFromLog(entry),
      });
    }
  }
  return rows;
}

/** The line `/sessions` and `/resume` agree on: name, age, turns, size. */
function conversationFacts(stored: StoredSession, now = Date.now()): {
  title: string;
  meta: string;
} {
  const history =
    stored.history.length > 0 ? stored.history : historyFromRows(stored.log ?? []);
  const turns = history.filter((entry) => entry.role === 'user').length;
  const rows = stored.log ?? chatRowsFromHistory(history);
  const overhead =
    stored.overheadTokens ??
    (stored.log !== undefined && stored.log.length > 0 ? LEGACY_OVERHEAD_TOKENS : 0);
  const tokens = retainedTokens(rows, overhead);
  const parts = [
    relativeTime(stored.updatedAt, now),
    `${turns} ${turns === 1 ? 'turn' : 'turns'}`,
    `~${compactTokens(tokens)}`,
  ].filter((part) => part.length > 0);
  return {
    title: stored.title || titleFor(history) || '(untitled)',
    meta: parts.join(' · '),
  };
}

export class Session {
  private config: PlatoConfig;
  private readonly base: SessionOptions;
  private state: ViewState;
  private readonly listeners = new Set<() => void>();
  private pending: ((value: unknown) => void) | null = null;
  private readonly cardQueue: { card: Card; resolve: (value: unknown) => void }[] = [];
  private controller: RunController | null = null;
  /**
   * D49bm (terminal): the pause state the hint line reads. A pause request
   * holds the streamed text back so the screen stops advancing at once; the
   * held text lands when the run resumes or ends, never twice.
   */
  private pause: 'none' | 'requested' | 'parked' = 'none';
  private heldStreaming: string | null = null;
  /**
   * The philosopher's pause line, held until the park actually lands. The
   * answer only asks; the loop may keep working mid-turn, and saying "paused"
   * before it waits would be a claim the footer contradicts.
   */
  private pendingPauseNotice: string | undefined;
  /** The worker's model call is in flight; a pause waits for its answer type. */
  private modelCallInFlight = false;
  /** The paused response has tool calls; apply the pause after the card's gate. */
  private pauseAfterToolEvent = false;
  /** The last run ended on Stop, so `/continue` must not pretend to resume it. */
  private lastRunStopped = false;
  /** When the first Esc of a paused pair was pressed; 0 means no pair open. */
  private escStopAt = 0;
  private readonly remembered = new Set<string>();
  /**
   * The files a write tool may change without asking again, by path. Kept
   * apart from `remembered` because its members are plain paths, shared by
   * every write tool, the way the editor's `sessionWrites` is.
   */
  private readonly rememberedWrites = new Set<string>();
  private modeRequestsThisRun = 0;
  /**
   * Box 2 (D49gd): the conversation's grant store — memory only, never saved.
   * `/new` and `/resume` replace it, so a grant cannot outlive its
   * conversation.
   */
  private skillGrants: SkillGrantStore = createSkillGrantStore();
  /**
   * Box 3: the conversation's hook consents — memory only, never saved. `/new`
   * and `/resume` replace it, so consent cannot outlive its conversation.
   */
  private hookConsents: SkillHookConsentStore = createSkillHookConsentStore();
  /** The run's skill runtime, for a `request_mode` switch into edit. */
  private activeSkills: SkillRuntime | undefined;
  /** The latest run's hook runtime, for the `/skills` revoke action. */
  private activeHooks: HookRuntime | undefined;
  /** The consent card the full-list view returns to, with its selection. */
  private hookListReturn: HookConsentCard | undefined;
  private nextRow = 1;
  /** D49cq: the shared transport, attached by the interactive host. */
  private live: LiveSession | undefined;
  /** How the host asks "is the user halfway through a prompt?". */
  private editorIsEmpty: (() => boolean) | undefined;
  /** Messages that arrived while a run, a card, or an edit was in the way. */
  private readonly pendingInbound: InboundMessage[] = [];
  /** Lines the user typed during a run; they run in order when it ends. */
  private readonly queuedLines: string[] = [];
  /** The task of the current (or last) run, for the registry summary. */
  private lastTask = '';
  /** The tool call in flight, so Ctrl+O can say when it started and how long it took. */
  private openTool: { tool: string; requestedAt: number; startedAt?: number } | null = null;
  /** Fixed prompt overhead measured by the last run's context event. */
  private overheadTokens: number | undefined;
  /** The last in-run compaction of the run in flight, persisted at run end. */
  private runCompaction: PendingCompaction | undefined;
  /** True when the run that just ended compacted in-run. */
  private compactedThisRun = false;
  /** The log index of the run's opening task row, for boundary mapping. */
  private runOpeningRow: number | undefined;
  /** Full results mode: exact canonical history replayed on the next run. */
  private rawMessages: CanonicalMessage[] | undefined;
  /** Live retained-memory total from this run's context events. */
  private runContextTokens: number | undefined;
  /** One overflow warning per run, whichever layer names it first. */
  private overflowNoticedThisRun = false;
  /** A switch queued while a run is live, applied after the reply. */
  private pendingMemoryMode: MemoryMode | undefined;
  /** True once this conversation has a file in the session store. */
  private hasSaved = false;

  mode: Mode;
  model: string;
  /** Plato Memory for THIS chat: short notes or full results. */
  memoryMode: MemoryMode;
  /**
   * The conversation as ROWS: messages, tool digests, and the summary a fold
   * wrote. The model's request and the saved session are both derived from it —
   * a fold changes what is sent, never what the user can read (D49aa).
   */
  log: ChatRow[];
  sessionId: string;
  private createdAt: string;
  /**
   * A name the person gave this conversation with `/title`. While it is set,
   * `titleFor` must not replace it: the first message derives a name only for
   * a conversation nobody has named (2026-12-01).
   */
  private manualTitle: string | undefined;
  /** One fold at a time; an idle clock and a run end must not race. */
  private folding = false;
  /** Resolved once per model; a fold and a request must agree on the window. */
  private window: Promise<ContextWindowInfo> | null = null;
  /** "Allow for this session" covers every outside path, read or write. */
  private outsideAllowed = false;
  /** D49ix: the protected-files notice has been shown in this conversation. */
  private protectedAnnounced = false;
  /** "Stopping after this step." is said once per run, however often asked. */
  private stopNoticed = false;
  /** The pending approval was answered with Esc: deny, and stop the run. */
  private approvalStopped = false;
  /** The approval was closed on the user's behalf (Ctrl+C): cancelled, not denied. */
  private approvalCancelled = false;
  /**
   * D49jf: working text commits that have not yet become a working-notes row.
   * Held until the block ends (a tool call, the final answer, or the run end)
   * so consecutive working text becomes one row.
   */
  private workingBuffer: string[] = [];
  /**
   * D49jf: the run's final answer blocks (committed without the working
   * flag). The saved `bot` row is built from these alone — narration never
   * becomes the saved answer or goes back to the model as one.
   */
  private answerBuffer: string[] = [];
  /**
   * The user row of the run in flight, so the attachments the host resolves
   * can be recorded beside it in the saved conversation.
   */
  private attachingTo: ChatRow | undefined;
  /** Resolves when the setup screen finishes, so `/model add` can wait. */
  private setupResolve: ((result: { saved: boolean; model?: string }) => void) | null = null;
  /** The host's way to report how an ask was answered (D49aq). */
  private reportApprovalCard:
    | ((tool: string, via: 'shown' | 'session-memory' | 'session-approval') => void)
    | undefined;
  private readonly idleFold: IdleFold;
  /** The loaded skill catalog and its loader input (S-C, S-E). */
  private skillsState: { input: SkillLoaderInput; catalog: SkillCatalog } | undefined;
  /** Resolves when the first skill load has finished, for tests and `/skills`. */
  readonly skillsReady: Promise<void>;

  /** The flat pairs the session store and the title read. */
  get history(): { role: 'user' | 'assistant'; text: string }[] {
    return historyFromRows(this.log);
  }

  /** The conversation's own name, as the session list and registry show it. */
  get title(): string {
    return this.manualTitle ?? titleFor(this.history);
  }

  /** The workspace the composer completes files from. */
  get root(): string {
    return this.base.root;
  }

  /** The search setting; `@` completion follows the same rule (R2-3). */
  get respectGitignore(): boolean {
    return this.config.respectGitignore;
  }

  /** D49iy: the `@` menu may complete `/…` and `~/…` when this is on. */
  get readOutsideProject(): boolean {
    return this.config.readOutsideProject === true;
  }

  constructor(options: SessionOptions) {
    this.base = options;
    const stored = options.stored;
    this.mode = options.mode ?? stored?.mode ?? options.config.mode;
    this.model = options.model ?? stored?.model ?? options.config.model;
    const team = stored?.team ?? options.config.team;
    this.memoryMode =
      stored !== undefined
        ? stored.memoryMode === 'full'
          ? 'full'
          : 'short'
        : options.config.memoryMode === 'full'
          ? 'full'
          : 'short';
    this.rawMessages = this.memoryMode === 'full' ? stored?.rawMessages : undefined;
    this.hasSaved = stored !== undefined;
    this.config = {
      ...options.config,
      mode: this.mode,
      model: this.model,
      team,
    };
    this.log = stored?.log ?? chatRowsFromHistory(stored?.history ?? []);
    if (this.memoryMode !== 'full' || this.rawMessages === undefined) {
      this.log = withoutRawFoldSummaries(this.log);
    }
    this.overheadTokens = stored?.overheadTokens;
    const fresh = createSession(this.model, this.mode, team);
    this.sessionId = stored?.id ?? fresh.id;
    this.createdAt = stored?.createdAt ?? fresh.createdAt;
    this.manualTitle =
      stored?.titleManual === true && stored.title.length > 0 ? stored.title : undefined;
    const rows = rowsFromLog(this.log);
    this.nextRow = rows.length + 1;
    this.state = {
      rows,
      streaming: '',
      card: null,
      status: {
        model: this.model,
        mode: this.mode,
        memoryMode: this.memoryMode,
        team,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        turns: 0,
        contextTokens: this.retainedTokensAt(undefined),
      },
      observers: [],
      running: false,
      pause: 'none',
      setup: false,
      skillsOffer: null,
      skillRows: [],
    };
    this.idleFold = new IdleFold({
      enabled: () => this.config.compactionIdle === true,
      tokens: () => this.retainedThreshold(this.state.status.contextWindow),
      busy: () => this.state.running || this.state.card !== null || this.folding,
      fold: async () => {
        await this.foldNow('idle');
      },
      ...(options.idle?.afterMs === undefined ? {} : { afterMs: options.idle.afterMs }),
      ...(options.idle?.minTokens === undefined
        ? {}
        : { minTokens: options.idle.minTokens }),
      ...(options.idle?.setTimer === undefined ? {} : { setTimer: options.idle.setTimer }),
      ...(options.idle?.clearTimer === undefined
        ? {}
        : { clearTimer: options.idle.clearTimer }),
    });
    this.scheduleIdleFold();
    // The window is what the fold will use, so the status line reads the same
    // promise. A connection that cannot answer falls back to the fold default.
    void this.contextWindowInfo()
      .then((info) => {
        this.update({
          status: {
            ...this.state.status,
            contextWindow: info.window,
            contextWindowApprox: info.approximate,
          },
        });
        this.refreshUsage();
      })
      .catch(() => {
        // The fold has the same fallback; no number is worse than a wrong one.
      });
    // Skills load in the background: the welcome screen must not wait on a
    // scan of six folders, and a session with no skills is a normal session.
    this.skillsReady = this.initSkills();
  }

  /** Stable identities, because `useSyncExternalStore` compares them. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ViewState => this.state;

  private update(partial: Partial<ViewState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** The loader input for this workspace, with `cli` as the host (S-E3b). */
  private skillInput(): SkillLoaderInput {
    return skillLoaderInput(this.base.root, this.base.env, this.base.skillsHomeDir);
  }

  /**
   * Read the skill catalog once, in the background (S-D, S-E). A scan that
   * fails leaves the session without skills, which is a normal session; the
   * terminal must not refuse to start because a foreign folder is unreadable.
   */
  private async initSkills(): Promise<void> {
    const input = this.skillInput();
    let catalog: SkillCatalog;
    try {
      catalog = await loadSkills(input);
    } catch {
      return;
    }
    this.skillsState = { input, catalog };
    this.publishSkills(catalog);
    if (catalog.offer !== null) {
      const offer = offerLines(catalog, catalog.offer);
      // S-H2: the question is recorded as put before it is drawn, so an answer
      // and the record of the offer cannot race over the same ledger.
      try {
        await markOfferShown(input, {
          scope: catalog.offer.scope,
          source: catalog.offer.source,
        });
      } catch {
        // A ledger that cannot be written does not hide the question.
      }
      this.update({ skillsOffer: offer });
    }
  }

  private publishSkills(catalog: SkillCatalog): void {
    this.update({ skillRows: catalog.menu });
  }

  private async refreshSkills(): Promise<void> {
    const state = this.skillsState;
    if (state === undefined) return;
    try {
      state.catalog = await loadSkills(state.input);
    } catch {
      return;
    }
    this.publishSkills(state.catalog);
  }

  /**
   * The `i` / `n` answer to the notice (S-H.3, S-H.4). The notice is removed
   * first, so a slow copy cannot make the keys act twice.
   */
  async answerSkillsOffer(answer: 'import' | 'decline'): Promise<void> {
    const offer = this.state.skillsOffer;
    const state = this.skillsState;
    if (offer === null || state === undefined) return;
    this.update({ skillsOffer: null });
    try {
      if (answer === 'import') {
        const summary = await importSource(state.input, {
          scope: offer.scope,
          source: offer.source,
        });
        this.append('notice', importedLine(summary));
      } else {
        await declineSource(state.input, { scope: offer.scope, source: offer.source });
        this.append('notice', declinedLine(offer.display));
      }
    } catch (error) {
      this.append('error', `Skills: ${(error as Error).message}`);
    }
    await this.refreshSkills();
  }

  /** The skill whose typed name matches, enabled or not (S-C5). */
  private skillNamed(typed: string): NamedSkill | undefined {
    return this.skillsState?.catalog.skills.find(
      (skill) => skill.enabled && skill.typed === typed.toLowerCase(),
    );
  }

  /**
   * `/name args`: the run's task is the expanded body, so the model does not
   * need to load the skill again. The typed line is what the screen shows;
   * the saved turn keeps the expanded text the model actually read.
   */
  private async startSkill(skill: NamedSkill, argument: string): Promise<void> {
    if (!skill.userInvocable) {
      this.append('notice', userInvocableMessage(skill.typed));
      return;
    }
    if (skill.body.length > SKILL_BODY_MAX_CHARS) {
      this.append(
        'error',
        `Skill "${skill.typed}" is too long to load (${skill.body.length} characters).`,
      );
      return;
    }
    // Box 2: the run's runtime exists before the body is expanded, so the
    // grant card is drawn before the skill's own commands can meet it.
    const runtime = this.skillRuntime();
    runtime?.beginRun({ name: skill.typed, args: argument });
    await runtime?.considerGrant(skill);
    const expanded = await this.expandTypedSkill(skill, argument, runtime);
    if (expanded === null) return;
    await this.submit(expanded.text, 'user', undefined, {
      initial: { name: skill.typed, args: argument },
      display: `/${skill.typed}${argument.length === 0 ? '' : ` ${argument}`}`,
      // Already begun above; submit must not reset the run's counters or its
      // approved grants.
      ...(runtime === undefined ? {} : { runtime }),
    });
  }

  /**
   * Phase 2 (D49gd): expand a typed skill, running any shell block through the
   * shell gate. In plan mode a command that would change files needs the mode
   * card first; the switch to edit happens before the command runs, and a
   * declined command stops the skill with core's sentence and no run.
   */
  private async expandTypedSkill(
    skill: NamedSkill,
    argument: string,
    runtime?: SkillRuntime,
  ): Promise<{ text: string } | null> {
    const runCommand = (command: string, index: number): Promise<ShellCommandOutcome> =>
      this.runSkillCommand({ skill: skill.typed, command, index }, runtime);
    const expand = (): ReturnType<typeof expandSkillBodyWithShell> =>
      expandSkillBodyWithShell({
        name: skill.typed,
        body: skill.body,
        args: argument,
        names: skill.argumentsList,
        skillDir: skill.dir,
        projectDir: this.base.root,
        sessionId: this.sessionId,
        runCommand,
        beforeRun: (commands) => {
          if (this.mode !== 'plan') return;
          for (const command of commands) {
            if (decideWithArgs('shell', 'plan', { command }, process.platform) === 'deny') {
              throw new SkillShellBlockedError(command);
            }
          }
        },
      });
    try {
      try {
        return await expand();
      } catch (error) {
        if (!(error instanceof SkillShellBlockedError)) throw error;
        const choice = await this.present<number>({
          kind: 'invocation',
          skill: skill.typed,
          command: error.command,
          options: ['Stay in plan', 'Switch to edit and run'],
          // Stay is the default: an unanswered card must not widen permission.
          selected: 0,
        });
        if (choice !== 1) {
          this.append('notice', SKILL_SHELL_DECLINED);
          return null;
        }
        this.setMode('edit');
        // Box 2: the first edit moment is when a grant may be offered, before
        // the command that needed edit mode runs.
        await runtime?.askPendingGrants();
        return await expand();
      }
    } catch (error) {
      if (error instanceof SkillShellError) {
        this.append(error.kind === 'declined' ? 'notice' : 'error', error.sentence);
        return null;
      }
      throw error;
    }
  }

  /**
   * One skill command, run exactly as the shell tool would run it: the mode
   * rule first, the ordinary approval card when it asks (with one line naming
   * the skill), then the shell executor with the session's secret map.
   */
  private async runSkillCommand(
    request: SkillCommandRequest,
    runtime?: SkillRuntime,
  ): Promise<ShellCommandOutcome> {
    const injected = this.base.skillRunner;
    if (injected !== undefined) return injected(request);
    const decision = decideWithArgs(
      'shell',
      this.mode,
      { command: request.command },
      process.platform,
    );
    if (decision === 'deny') return { kind: 'declined' };
    const vault = await this.skillVault();
    // Box 2: a grant turns `ask` into `allow`, never `deny` into anything. The
    // model path already consults this in the loop; the typed path runs its
    // commands before the run, so it asks the same runtime here.
    const granted =
      decision === 'ask' && runtime?.grantFor('shell', { command: request.command }) === true;
    if (decision === 'ask' && !granted) {
      const preview = await buildApprovalPreview(
        this.base.root,
        'shell',
        { command: request.command },
        undefined,
        vault,
      );
      const allowed = await this.askApproval({
        tool: 'shell',
        args: { command: request.command },
        preview: `This command comes from the skill "${request.skill}".\n\n${preview}`,
        // No run exists yet: a typed skill's commands run before it starts.
        runId: this.sessionId,
      });
      if (!allowed) return { kind: 'declined' };
    }
    const outcome = await executeTool(
      this.base.root,
      'shell',
      { command: request.command },
      { vault },
    );
    if (outcome.timeout === true) return { kind: 'timeout' };
    return outcome.ok ? { kind: 'ok', output: outcome.output } : { kind: 'failed' };
  }

  /** The session's secret map, built once and seeded like a run's map. */
  private skillVaultPromise?: Promise<SecretVault>;

  private skillVault(): Promise<SecretVault> {
    this.skillVaultPromise ??= (async () => {
      const vault = createVault();
      try {
        await seedVault(this.base.root, vault);
      } catch {
        // The executor still refuses a command that names a protected path.
      }
      return vault;
    })();
    return this.skillVaultPromise;
  }

  /** One run's skill runtime, or none when nothing may be loaded (S-C2). */
  private skillRuntime(): SkillRuntime | undefined {
    const skills = this.skillsState?.catalog.skills;
    if (skills === undefined || skills.length === 0) return undefined;
    // Box 3: the run's hooks. The armed set lives in this runtime and is
    // cleared by `beginRun` (B-3); the consent store is the conversation's.
    const hooks = new HookRuntime({
      root: this.base.root,
      sessionId: this.sessionId,
      platform: process.platform,
      transcriptPath: (runId) => this.runTranscriptPath(runId),
      processRunner: this.base.hookRunner ?? runHookProcess,
      requestConsent: (request) => this.askHookConsent(request),
      store: this.hookConsents,
    });
    this.activeHooks = hooks;
    const runtime: SkillRuntime = new SkillRuntime({
      skills,
      projectDir: this.base.root,
      sessionId: this.sessionId,
      getMode: () => this.mode,
      platform: process.platform,
      // The runtime rides along so a grant approved for this run covers the
      // skill's own commands in the same load, exactly as it covers the
      // model's later shell calls in the loop.
      runCommand: (request) => this.runSkillCommand(request, runtime),
      // Box 2: one in-memory store per conversation, the card drawn by this
      // session. Neither is saved; a resume starts from an empty store.
      requestGrant: (request) => this.askSkillGrant(request),
      grantStore: this.skillGrants,
      hooks,
    });
    return runtime;
  }

  /** The run's JSONL file, found by the run id its name ends with. */
  private runTranscriptPath(runId: string): string | undefined {
    try {
      const dir = runsDir(this.base.root, this.base.env);
      const name = readdirSync(dir).find((file) => file.endsWith(`-${runId}.jsonl`));
      return name === undefined ? undefined : join(dir, name);
    } catch {
      return undefined;
    }
  }

  /**
   * Box 3: the consent card. Core owns every string; the session renders them
   * and turns the answer into core's shape. Esc dismisses (no decline is
   * stored, so the next run asks again); "Do not run them" is remembered for
   * the conversation. The card is drawn in every mode (B-1a).
   */
  private async askHookConsent(request: HookConsentRequest): Promise<HookConsentAnswer> {
    const choice = await this.present<number>({
      kind: 'hook-consent',
      skill: request.skill,
      body: hookCardBody(request.skill),
      lines: [...request.lines],
      options: [...HOOK_CARD_OPTIONS],
      selected: 0,
    });
    if (choice < 0) return { approved: false, dismissed: true };
    if (choice === 1) {
      this.append('notice', HOOKS_ALLOWED_SESSION_LINE);
      return { approved: true, scope: 'session' };
    }
    if (choice === 2) {
      this.append('notice', HOOKS_DECLINED_LINE);
      return { approved: false };
    }
    this.append('notice', HOOKS_ALLOWED_RUN_LINE);
    return { approved: true, scope: 'run' };
  }

  /**
   * The consent card windows a long hook list; `v` opens the whole set so a
   * person can read every command they are asked to approve. The consent
   * promise stays pending until the card itself is answered.
   */
  cardShowHookList(): void {
    const card = this.state.card;
    if (card === null || card.kind !== 'hook-consent') return;
    this.hookListReturn = card;
    this.update({
      card: { kind: 'hook-list', skill: card.skill, lines: [...card.lines], offset: 0 },
    });
  }

  /** Esc in the full-list view: back to the card, its selection unchanged. */
  cardCloseHookList(): void {
    const card = this.state.card;
    if (card === null || card.kind !== 'hook-list') return;
    const back = this.hookListReturn;
    this.hookListReturn = undefined;
    if (back !== undefined) this.update({ card: back });
  }

  /**
   * Box 2: the grant card. Core owns every string; the session renders them
   * and turns the answer into core's shape. Esc dismisses (no decline is
   * stored), Keep asking is an explicit decline for the conversation.
   */
  private async askSkillGrant(request: SkillGrantRequest): Promise<SkillGrantAnswer> {
    const choice = await this.present<number>({
      kind: 'grant',
      skill: request.skill,
      patterns: request.patterns,
      body: grantCardBody(request.skill, request.patterns),
      wholeShell: request.wholeShell,
      options: [...GRANT_CARD_OPTIONS],
      selected: 0,
    });
    if (choice < 0) return { approved: false, dismissed: true };
    if (choice === 1) {
      this.append('notice', allowedForConversationLine(request.patterns));
      return { approved: true, scope: 'conversation' };
    }
    if (choice === 2) {
      this.append('notice', GRANT_KEEP_ASKING);
      return { approved: false };
    }
    this.append('notice', allowedForMessageLine(request.patterns));
    return { approved: true, scope: 'run' };
  }

  /**
   * `/skills`: the page (S-E8, S-E10, S-E11). It stays open after an action,
   * so a person can enable several skills in one visit; Esc closes it.
   */
  private async openSkillsPage(): Promise<void> {
    await this.skillsReady;
    const state = this.skillsState;
    if (state === undefined) {
      this.append('notice', 'No skill folders were found.');
      return;
    }
    // S-H1: a page visit makes an unanswered source offerable again.
    try {
      await noteSkillsPageOpened(state.input);
    } catch {
      // A ledger that cannot be written does not close the page.
    }
    let selected = 0;
    for (;;) {
      let changes: SkillChange[];
      try {
        changes = await detectSkillChanges(state.input, state.catalog.skills);
      } catch {
        changes = [];
      }
      const page = buildSkillsPage(state.catalog, changes, {
        projectDir: this.base.root,
        platform: process.platform,
        grants: this.skillGrants.list(),
        hooks: this.hookConsents
          .list()
          .map((entry) => ({ skill: entry.skill, state: entry.state })),
      });
      if (page.actions.length === 0) {
        this.append('notice', [page.title, ...page.lines].join('\n'));
        return;
      }
      const index = await this.present<number>({
        kind: 'skills',
        title: page.title,
        lines: page.lines,
        options: page.actions.map((action) => action.label),
        selected: Math.min(selected, page.actions.length - 1),
      });
      if (index < 0) return;
      selected = index;
      const action = page.actions[index];
      if (action === undefined) return;
      await this.runSkillsAction(action);
    }
  }

  private async runSkillsAction(action: import('./skills.js').SkillsPageAction): Promise<void> {
    const state = this.skillsState;
    if (state === undefined) return;
    const input = state.input;
    try {
      switch (action.kind) {
        case 'import': {
          const summary = await importSource(input, {
            scope: action.scope,
            source: action.source,
          });
          this.append('notice', importedLine(summary));
          break;
        }
        case 'decline':
          await declineSource(input, { scope: action.scope, source: action.source });
          this.append('notice', declinedLine(action.display));
          break;
        case 'update': {
          const changes = await detectSkillChanges(input, state.catalog.skills);
          let updated = 0;
          for (const change of changes) {
            if (change.status !== 'changed') continue;
            if (change.scope !== action.scope || change.source !== action.source) continue;
            const skill = state.catalog.skills.find(
              (entry) =>
                entry.scope === change.scope &&
                entry.source === change.source &&
                entry.command === change.command,
            );
            if (skill !== undefined && (await updateSkillCopy(input, skill))) updated += 1;
          }
          this.append('notice', `Updated ${updated} ${updated === 1 ? 'skill' : 'skills'}.`);
          break;
        }
        case 'remove-all': {
          const removed = await removeSkillSource(input, {
            scope: action.scope,
            source: action.source,
          });
          this.append('notice', `Removed ${removed} ${removed === 1 ? 'copy' : 'copies'}.`);
          // Box 3: consent names a command set; a removed copy keeps none.
          for (const entry of this.hookConsents.list()) this.hookConsents.purge(entry.skill, '');
          break;
        }
        case 'enable':
        case 'disable':
          await setSkillEnabledInStore(input, action, action.kind === 'enable');
          // Box 2: a skill that can no longer run keeps no grant of its own.
          if (action.kind === 'disable') {
            this.skillGrants.revokeSkill(action.typed);
            this.hookConsents.purge(action.typed, '');
          }
          this.append(
            'notice',
            `${action.kind === 'enable' ? 'Enabled' : 'Disabled'} ${action.typed}.`,
          );
          break;
        case 'remove':
          await removeSkillCopy(input, action);
          this.skillGrants.revokeSkill(action.typed);
          this.hookConsents.purge(action.typed, '');
          this.append('notice', `Removed ${action.typed}.`);
          break;
        case 'revoke':
          this.skillGrants.revoke(action.pattern);
          this.append('notice', grantRevokedLine([action.pattern]));
          break;
        case 'revoke-hooks':
          // Box 3: the runtime stops the hooks now and drops the consent, so
          // the next load draws the card again.
          if (this.activeHooks === undefined) this.hookConsents.purge(action.typed, '');
          else this.activeHooks.revoke(action.typed);
          break;
      }
    } catch (error) {
      this.append('error', `Skills: ${(error as Error).message}`);
    }
    await this.refreshSkills();
    // Box 3: Update changed a skill's command set, so an older consent no
    // longer names what will run; drop every stale key, and the next load asks.
    if (action.kind === 'update') {
      for (const skill of this.skillsState?.catalog.skills ?? []) {
        this.hookConsents.purge(skill.typed, hookSetHash(skill.hooks));
      }
    }
  }

  /**
   * The log as the next request will read it: a pending in-run summary is
   * previewed at its mapped boundary so the share stays accurate during the
   * run, before the one compact row is written at run end.
   */
  private measurementLog(): readonly ChatRow[] {
    if (this.runCompaction === undefined) return this.log;
    return withCompactionRow(this.log, this.runCompaction, this.runOpeningRow);
  }

  /** Retained memory shown on the status line: overhead + capped request history. */
  private retainedTokensAt(window: number | undefined): number {
    const overhead = overheadFor(this.log, this.overheadTokens, window);
    const raw = rawHistoryForMode(this.memoryMode, this.rawMessages);
    if (raw !== undefined) {
      if (this.runContextTokens !== undefined) {
        return rawRetainedFromTotal(
          this.runContextTokens,
          window,
          this.config.compactionThreshold,
        );
      }
      return rawRetainedTokens(
        raw,
        overhead,
        window,
        this.config.compactionThreshold,
      );
    }
    const rows = this.measurementLog();
    return retainedContextTokens(
      rows,
      overheadFor(rows, this.overheadTokens, window),
      window,
      this.config.compactionThreshold,
    );
  }

  /** Retained memory for the fold threshold — uncapped, matching core's fold. */
  private retainedThreshold(window: number | undefined): number {
    const overhead = overheadFor(this.log, this.overheadTokens, window);
    const raw = rawHistoryForMode(this.memoryMode, this.rawMessages);
    if (raw !== undefined) {
      if (this.runContextTokens !== undefined) return this.runContextTokens;
      return rawThresholdTokens(raw, overhead);
    }
    const rows = this.measurementLog();
    return retainedTokens(rows, overheadFor(rows, this.overheadTokens, window));
  }

  /** The status fields that depend on how full the conversation is. */
  private statusFor(): SessionStatus {
    const window = this.state.status.contextWindow;
    const tokens = this.retainedTokensAt(window);
    const due =
      window !== undefined &&
      shouldAutoCompact(
        this.retainedThreshold(window),
        window,
        this.config.compactionThreshold,
      );
    return {
      ...this.state.status,
      memoryMode: this.memoryMode,
      ...(this.pendingMemoryMode === undefined
        ? { memoryAppliesAfterReply: false }
        : { memoryAppliesAfterReply: true }),
      contextTokens: tokens,
      ...(due ? { contextDue: true } : { contextDue: false }),
    };
  }

  /** Recomputes the retained share from the log; streaming text is not retained. */
  private refreshUsage(): void {
    this.update({ status: this.statusFor() });
  }

  /** Writes the run's one summary row at its mapped boundary, if it compacted. */
  private applyRunCompaction(): void {
    const pending = this.runCompaction;
    this.runCompaction = undefined;
    if (pending === undefined) return;
    this.log = withCompactionRow(this.log, pending, this.runOpeningRow);
  }

  /**
   * The row that records an approval's answer, shaped like the chat panel: the
   * mark, the sentence core built, and the outcome word the view colours. The
   * word is kept beside the text as data, so the view never parses a sentence
   * to find what to colour — and no ANSI is ever stored.
   */
  private recordDecision(sentence: string, outcome: ApprovalOutcome): void {
    const word =
      outcome === 'session'
        ? 'allowed for the rest of this session'
        : outcome;
    const mark = outcome === 'denied' ? '✕' : outcome === 'cancelled' ? '–' : '✓';
    this.update({
      rows: [
        ...this.state.rows,
        { id: this.nextRow, kind: 'notice', text: `${mark} ${sentence}`, outcome, word },
      ],
    });
    this.nextRow += 1;
  }

  /**
   * D49jf: closes the working-notes block in progress. The notes join the log
   * as one `work` row — which memory never reads — and the transcript as one
   * collapsed `working` row. Called before any other row is added, so the
   * notes stay in the order the run wrote them.
   */
  private flushWorkingNotes(): void {
    if (this.workingBuffer.length === 0) {
      return;
    }
    const text = this.workingBuffer.join('\n');
    this.workingBuffer = [];
    if (text.trim().length === 0) {
      return;
    }
    this.log.push({ k: 'msg', cls: 'work', text });
    this.append('working', text);
  }

  private append(kind: RowKind, text: string, detail?: ToolDetail): void {
    if (kind !== 'working') {
      this.flushWorkingNotes();
    }
    if (text.length === 0) {
      return;
    }
    this.update({
      rows: [
        ...this.state.rows,
        { id: this.nextRow, kind, text, ...(detail === undefined ? {} : { detail }) },
      ],
    });
    this.nextRow += 1;
  }

  addNotice(text: string): void {
    this.append('notice', text);
  }

  /**
   * The cold-start step in progress (R2-4). One phrase at a time; the TUI
   * renders it only after it has lasted a second, so a quick start says
   * nothing. Repeating the same step keeps its original clock.
   */
  private noteWait(text: string | undefined): void {
    if (!this.state.running) {
      return;
    }
    if (text === undefined) {
      if (this.state.status.waiting === undefined) {
        return;
      }
      this.update({
        status: {
          ...this.state.status,
          waiting: undefined,
          waitingSince: undefined,
        },
      });
      return;
    }
    if (this.state.status.waiting === text) {
      return;
    }
    this.update({
      status: { ...this.state.status, waiting: text, waitingSince: Date.now() },
    });
  }

  get connections(): ConnectionConfig[] {
    return this.config.connections;
  }

  /**
   * D49cq: the interactive host attaches the transport before the first run.
   * Absent (plain mode, `-p`, tests), both session tools stay off.
   */
  setLive(live: LiveSession): void {
    this.live = live;
  }

  /** D49cq: the TUI tells the session whether a prompt is half-written. */
  setEditorProbe(editorIsEmpty: () => boolean): void {
    this.editorIsEmpty = editorIsEmpty;
  }

  /** `/model add`: the App draws the setup screen until this resolves. */
  async startSetup(): Promise<void> {
    const result = await new Promise<{ saved: boolean; model?: string }>((resolve) => {
      this.setupResolve = resolve;
      this.update({ setup: true });
    });
    if (result.saved && result.model !== undefined) {
      this.append('notice', `Saved. Using ${result.model}.`);
    }
  }

  /** The setup screen is done: reload what it wrote and give the terminal back. */
  finishSetup(result: { saved: boolean; model?: string }): void {
    this.update({ setup: false });
    const resolve = this.setupResolve;
    this.setupResolve = null;
    if (result.saved) {
      this.reloadConfig();
    } else {
      this.append('notice', 'Setup cancelled; nothing changed.');
    }
    resolve?.(result);
  }

  /** After setup: the connections and the model on disk are the live ones. */
  reloadConfig(): void {
    const config = loadConfig(this.base.env);
    this.config = { ...config, mode: this.mode, team: this.config.team };
    if (config.model.length > 0 && config.model !== this.model) {
      this.model = config.model;
      this.window = null;
      this.update({
        status: { ...this.statusFor(), model: this.model },
      });
    }
  }

  /** The environment the setup screen reads and writes. */
  setupEnv(): Env {
    return this.base.env;
  }

  /** What the registry publishes about this session (D49cq). */
  describe(): SessionDescription {
    const title = this.title;
    const task = this.lastTask.replace(/\s+/g, ' ').trim();
    const state = `${this.mode}${this.state.running ? ', busy' : ''}`;
    const summary = task.length === 0 ? `No task yet (${state})` : `${task} (${state})`;
    return {
      name: title.length === 0 ? 'Plato CLI' : title,
      summary: summary.length > 160 ? `${summary.slice(0, 157)}…` : summary,
      busy: this.state.running,
      cwd: this.base.root,
    };
  }

  /**
   * D49cq: one message from another session.
   *
   * It is delivered as a RUN whose task carries the provenance header, never as
   * the user's own words. If a run, a card, or a half-written prompt is in the
   * way, it queues: none of those may be displaced or swallowed.
   */
  async receive(message: InboundMessage): Promise<ReceiveResult> {
    const line = inboundLine(message);
    const typing = this.editorIsEmpty !== undefined && !this.editorIsEmpty();
    if (this.state.running || this.state.card !== null || typing || this.pendingInbound.length > 0) {
      this.pendingInbound.push(message);
      this.append('notice', `${line} — queued`);
      return 'queued';
    }
    this.drawInbound(message);
    void this.submit(
      inboundTask(message),
      message.reply ? 'reply' : 'session',
      { id: message.from.id, name: message.from.name },
    );
    return 'started';
  }

  /**
   * Draws a peer's message and stores it, so a resumed conversation shows it
   * too. The sender's id rides in `from`, for diagnosis; the line never has it.
   */
  private drawInbound(message: InboundMessage): void {
    const line = inboundLine(message);
    this.append('inbound', line);
    this.log.push({ k: 'msg', cls: 'in', text: line, from: message.from.id });
  }

  /**
   * The row a send leaves in the conversation. The person who never sees the
   * model's tool output still needs to know that a message left, where it went,
   * and whether it arrived — and older rows must survive the scroll. The row
   * names the session by its title, the way a person does; the peer's folder
   * appears only when it is not this session's, and the id is stored beside
   * the text rather than printed. The tool's own sentence stays in the tool
   * output; this row is the plain account.
   */
  private recordSend(
    to: string,
    text: string,
    reply: boolean,
    outcome: SendOutcome,
  ): void {
    const folder =
      outcome.ok && outcome.to.cwd.length > 0 && outcome.to.cwd !== this.base.root
        ? ` (${outcome.to.cwd})`
        : '';
    const state = outcome.ok
      ? outcome.status === 'queued'
        ? ' · queued — it is busy'
        : ' · delivered'
      : '';
    const line = outcome.ok
      ? `${reply ? 'Reply to' : 'To'} ${outcome.to.name}${folder}${state}\n${text}`
      : `Not delivered — ${sendRefusal(to, reply, outcome)}`;
    this.append('outbound', line);
    // Stored beside the conversation: a resumed session shows what was sent,
    // and the model's request never carries it (`historyFromRows` reads only
    // the user's and the assistant's rows). The peer's id rides along so a
    // reading can still tell two same-named sessions apart.
    this.log.push({
      k: 'msg',
      cls: 'out',
      text: line,
      ...(outcome.ok ? { to: outcome.to.id } : {}),
    });
  }

  /**
   * A line typed while a run is in progress. It waits here, in the same order
   * it was typed, and the run end takes it through the path a typed line takes:
   * a command runs as a command, anything else becomes the next run. The
   * composer keeps whatever draft the user is writing; this queue never touches
   * it.
   */
  queueLine(text: string): void {
    const line = text.trim();
    if (line.length === 0) {
      return;
    }
    this.queuedLines.push(line);
    this.append('notice', `Queued: ${line}`);
    if (!this.state.running && this.state.card === null) {
      queueMicrotask(() => this.drainQueue());
    }
  }

  /**
   * One item at a time, and the user's own lines before peer messages. A
   * command returns at once and the next item goes; a sentence becomes a run,
   * and `submit`'s own end starts the drain again.
   */
  private drainQueue(): void {
    if (this.state.running || this.state.card !== null) {
      return;
    }
    const line = this.queuedLines.shift();
    if (line !== undefined) {
      void this.runQueued(line);
      return;
    }
    this.drainInbound();
  }

  private async runQueued(line: string): Promise<void> {
    if (line.startsWith('/') && !line.includes('\n')) {
      const outcome = await this.handleCommand(line);
      if (outcome === 'exit') {
        this.base.onExit?.();
        return;
      }
      queueMicrotask(() => this.drainQueue());
      return;
    }
    // The same path a typed line takes: the App's submit, without its editor.
    await this.submit(line);
  }

  /** Starts queued peer messages one run at a time, when nothing is in the way. */
  private drainInbound(): void {
    if (this.state.running || this.pendingInbound.length === 0) {
      return;
    }
    if (this.editorIsEmpty !== undefined && !this.editorIsEmpty()) {
      return;
    }
    const next = this.pendingInbound.shift();
    if (next === undefined) return;
    this.drawInbound(next);
    void this.submit(
      inboundTask(next),
      next.reply ? 'reply' : 'session',
      { id: next.from.id, name: next.from.name },
    );
  }

  /**
   * D49cq (amended): `origin` is where the task came from. A `'session'` run may
   * send one reply back to `originFrom`; a `'reply'` run may not send at all.
   */
  async submit(
    task: string,
    origin: RunOrigin = 'user',
    originFrom?: RunOriginPeer,
    skillRun?: {
      initial: { name: string; args: string };
      display: string;
      /** A typed run's runtime, already begun and grant-asked. */
      runtime?: SkillRuntime;
    },
  ): Promise<void> {
    if (this.state.running) {
      return;
    }
    // D49dl: a new message cancels a pending idle fold. The clock starts again
    // when this run ends.
    this.idleFold.cancel();
    this.runCompaction = undefined;
    this.compactedThisRun = false;
    this.runOpeningRow = undefined;
    this.runContextTokens = undefined;
    this.overflowNoticedThisRun = false;
    // The log BEFORE this task: the request carries what was said and done up
    // to now, and the loop adds this task as its opening user turn. A copy,
    // because the row below is pushed to `this.log` for the view and the store
    // and must not ride the request twice — with attachments, twice would mean
    // two copies of the same image bytes. Replay puts back what each earlier
    // turn carried: text bodies verbatim, the newest three images as bytes.
    const before = await replayAttachments([...this.log], this.base.root, {
      home: platoHome(this.base.env),
      projectKey: projectKey(this.base.root),
    });
    const recap = conversationRecap(before);
    // D49cq: an inbound run already has its `↳ from …` row. The provenance
    // wrapper is what the MODEL reads; printing it again as a user turn would
    // show the receiving user words they never typed.
    this.attachingTo = undefined;
    if (origin === 'user') {
      // A skill run shows the line the person typed; the log keeps the
      // expanded text, because that is the turn the model will replay.
      this.append('user', skillRun?.display ?? task);
      const userRow: ChatRow = { k: 'msg', cls: 'you', text: task };
      this.log.push(userRow);
      this.attachingTo = userRow;
      this.runOpeningRow = this.log.length - 1;
    } else {
      // An inbound run's opening task row is the `↳ from …` row drawn just
      // before submit; it is what a `task` compaction boundary names.
      const last = this.log.length - 1;
      if (last >= 0 && this.log[last]?.k === 'msg' && this.log[last]?.cls === 'in') {
        this.runOpeningRow = last;
      }
    }
    this.lastTask = task;
    this.stopNoticed = false;
    this.pause = 'none';
    this.pendingPauseNotice = undefined;
    this.heldStreaming = null;
    this.modelCallInFlight = false;
    this.pauseAfterToolEvent = false;
    this.escStopAt = 0;
    this.lastRunStopped = false;
    this.update({
      running: true,
      streaming: '',
      pause: 'none',
      observers: [],
      status: {
        ...this.statusFor(),
        activity: undefined,
        startedAt: Date.now(),
        runOutputTokens: 0,
        runInputTokens: 0,
      },
    });
    this.live?.refresh();
    this.modeRequestsThisRun = 0;
    const controller = new RunController({
      // `onPark` is the loop's own account of the run, and the only one that
      // can say "parked" honestly: a request is not a park.
      onPark: (parked) => this.handlePark(parked),
    });
    this.controller = controller;

    // The first wait is the model list, asked for before the loop is built.
    this.noteWait('checking the model…');
    const maxContext = await this.contextWindow();
    const fullMode = this.memoryMode === 'full';
    const rawBefore = rawHistoryForMode(this.memoryMode, this.rawMessages);
    let shortPlan: ReturnType<typeof requestHistory> | null = null;
    let prefixRaw: CanonicalMessage[] = [];
    if (!fullMode) {
      shortPlan = requestHistory(before, maxContext, this.config.compactionThreshold);
      if (shortPlan.omitted > 0) {
        this.append(
          'notice',
          `${shortPlan.omitted} older messages were left out of this request to fit ` +
            "the model's context. The full conversation is still in the transcript.",
        );
      }
    } else if (rawBefore === undefined) {
      // Short -> Full: earlier messages were never stored in full, so the
      // model sees them once in the short form they were kept in.
      shortPlan = requestHistory(before, maxContext, this.config.compactionThreshold);
      if (shortPlan.omitted > 0) {
        this.append(
          'notice',
          `${shortPlan.omitted} older messages were left out of this request to fit ` +
            "the model's context. The full conversation is still in the transcript.",
        );
      }
      prefixRaw = shortHistoryToRawMessages(shortPlan.turns);
    }
    // D49dn: after a summary, show the model the CURRENT state of the work the
    // summary can no longer show. Built fresh here; absent before a fold.
    const block = await recentWorkBlock(before, { root: this.base.root });
    const requestOnly: CanonicalMessage[] | undefined =
      fullMode && block !== null
        ? [{ role: 'user', content: [{ type: 'text', text: block }] }]
        : undefined;
    if (!fullMode && shortPlan !== null && block !== null) {
      shortPlan.turns.push({ role: 'user', text: block });
    }
    const historyMessages = fullMode
      ? (rawBefore ?? prefixRaw).length > 0
        ? (rawBefore ?? prefixRaw)
        : undefined
      : undefined;
    if (fullMode && rawBefore !== undefined) {
      const overflow = rawOverflow(
        rawBefore,
        overheadFor(this.log, this.overheadTokens, maxContext),
        maxContext,
      );
      if (overflow !== null) {
        this.overflowNoticedThisRun = true;
        this.append('notice', rawOverflowNotice(overflow));
      }
    }

    // A fresh runtime per run: the S-C6 counters belong to one run, and the
    // typed skill is counted before the loop's first turn resets the per-turn
    // set. A typed run brought its own runtime, already begun, so its grant
    // answer survives into this run.
    const skills = skillRun?.runtime ?? this.skillRuntime();
    if (skillRun?.runtime === undefined) skills?.beginRun(skillRun?.initial);
    this.activeSkills = skills;

    const options: ExecuteOptions = {
      root: this.base.root,
      task,
      mode: this.mode,
      // D49ix: the protected-files notice shows once per conversation; the
      // vault is still seeded on every run.
      announceProtectedFiles: !this.protectedAnnounced,
      // The loop reads this at every tool call, so a mode the user approves on
      // the card reaches the very next one in the SAME run (D49cb).
      getMode: () => this.mode,
      config: this.config,
      env: this.base.env,
      model: this.model,
      fetchImpl: this.base.fetchImpl,
      now: this.base.now,
      provider: this.base.provider,
      observerProvider: this.base.observerProvider,
      onModelCall: (phase, hasToolUse) => this.noteModelCall(phase, hasToolUse),
      ...(this.live === undefined
        ? {}
        : {
            sessions: {
              list: () => this.live!.list(),
              send: async (to: string, text: string, sendOptions?: { reply?: boolean }) => {
                const outcome = await this.live!.send(to, text, sendOptions);
                this.recordSend(to, text, sendOptions?.reply === true, outcome);
                return outcome;
              },
            },
          }),
      ...(origin === 'user' ? {} : { origin }),
      ...(originFrom === undefined ? {} : { originFrom }),
      ...(fullMode
        ? historyMessages === undefined
          ? {}
          : { historyMessages }
        : shortPlan === null || shortPlan.turns.length === 0
          ? {}
          : { history: shortPlan.turns }),
      ...(requestOnly === undefined ? {} : { requestOnlyMessages: requestOnly }),
      ...(recap === null ? {} : { recap }),
      // S-C: the run's skills ride `opts.skills`; core owns the counters, the
      // listing and the tool. A typed `/name` counts as the run's first load.
      ...(skills === undefined ? {} : { skills }),
      // A skill body is not the person's line: only the typed text may attach
      // a file, never a path that happens to sit in an imported body.
      ...(skillRun === undefined ? {} : { attachmentText: skillRun.display }),
    };

    try {
      const result = await executeTask(options, this.sink(), controller);
      this.protectedAnnounced = true;
      // D49jf: working text still held (a reply that ended the run as stuck,
      // with no tool call after it) lands before the run's closing rows and
      // before any summary row is placed.
      this.flushWorkingNotes();
      this.overheadTokens = result.overheadTokens;
      this.runContextTokens = undefined;
      if (this.memoryMode === 'full') {
        // Kept in memory for this reply; a pending Full -> Short switch clears
        // it in applyPendingMemoryState BEFORE the single run-end save.
        this.rawMessages = nextRawHistory(result.summary, result.conversation);
      }
      // One summary row at the mapped boundary, before the final answer row.
      // Applied before the switch so raw-fold removal cannot shift its index.
      this.applyRunCompaction();
      // A queued switch applies before the run-end save, so the first post-run
      // file already has the new mode and never writes raw results for Short.
      const pendingSwitch = this.applyPendingMemoryState();
      // `/continue` reads this after the run: a stopped run is over, and saying
      // so is kinder than claiming a pause that no longer exists.
      this.lastRunStopped = result.reason === 'cancelled';
      // D49jf: the saved answer is what was committed as the answer —
      // narration and a degenerate reply stay out of it, and a run with no
      // answer saves none.
      const answer = joinAnswerText(this.answerBuffer);
      this.answerBuffer = [];
      if (answer.length > 0) {
        this.log.push({ k: 'msg', cls: 'bot', text: answer });
      }
      this.update({
        status: {
          ...this.statusFor(),
          turns: this.state.status.turns + result.turns,
          inputTokens: this.state.status.inputTokens + result.inputTokens,
          outputTokens: this.state.status.outputTokens + result.outputTokens,
          costUsd: this.state.status.costUsd + result.costUsd,
        },
      });
      if (result.reason === 'cancelled' && this.state.streaming.length > 0) {
        // What had arrived stays on screen; the log keeps only the final
        // answer, so the next request cannot resend a half turn.
        this.append('assistant', this.state.streaming);
        this.append('notice', 'Stopped — the answer above is what had arrived.');
      }
      if (result.reason !== 'complete') {
        this.append('notice', `Run ended: ${reasonText(result.reason)}.`);
        if (result.stuckNote !== undefined) {
          this.append('notice', result.stuckNote);
        }
      }
      this.append('notice', summary(result));
      if (this.save()) {
        if (pendingSwitch.notice !== null) {
          this.append('notice', pendingSwitch.notice);
        }
      } else {
        // The file still has the old mode; do not claim a switch happened.
        pendingSwitch.rollback();
      }
    } catch (error) {
      this.runContextTokens = undefined;
      // A failed run that compacted before it failed still keeps its summary.
      this.applyRunCompaction();
      const message = error instanceof HostError ? error.message : (error as Error).message;
      this.append('error', message);
      const hasPendingSwitch = this.pendingMemoryMode !== undefined;
      if (this.compactedThisRun || hasPendingSwitch) {
        const pendingSwitch = this.applyPendingMemoryState();
        if (this.save()) {
          if (pendingSwitch.notice !== null) {
            this.append('notice', pendingSwitch.notice);
          }
        } else {
          pendingSwitch.rollback();
        }
      }
    } finally {
      this.controller = null;
      this.activeSkills = undefined;
      this.attachingTo = undefined;
      this.workingBuffer = [];
      this.answerBuffer = [];
      // The pause is live process state only; when the run is over there is
      // nothing left to park or resume. A line still waiting for a park that
      // never came is dropped: the run ended, so no pause happened.
      this.pause = 'none';
      this.pendingPauseNotice = undefined;
      this.heldStreaming = null;
      this.modelCallInFlight = false;
      this.pauseAfterToolEvent = false;
      this.escStopAt = 0;
      const startedAt = this.state.status.startedAt;
      const runMs = startedAt === undefined ? undefined : Math.max(0, Date.now() - startedAt);
      const runOutput = this.state.status.runOutputTokens;
      this.update({
        running: false,
        streaming: '',
        pause: 'none',
        status: {
          ...this.statusFor(),
          // The line keeps the finished run's rate and wall time when it is
          // idle: the at-a-glance copy of the run summary.
          ...(runMs === undefined ? {} : { lastRunMs: runMs }),
          ...(runOutput === undefined ? {} : { lastRunOutputTokens: runOutput }),
          runOutputTokens: 0,
          runInputTokens: 0,
          activity: undefined,
          startedAt: undefined,
          waiting: undefined,
          waitingSince: undefined,
        },
      });
      this.live?.refresh();
      // D44d amended: the size fold runs after the run, then the idle clock
      // starts. Both read the user's settings at fire time, so neither can run
      // against a conversation the user has changed.
      await this.afterRun();
      // After the run has fully settled: deliver anything that queued behind it.
      queueMicrotask(() => this.drainQueue());
    }
  }

  cancel(): void {
    // A card is a promise the loop is parked on. Esc answers it from the TUI,
    // but a cancel can arrive from anywhere, and the loop has nothing that can
    // interrupt the wait — so an unanswered card would outlive the cancel. The
    // safe answer is the default one: No for the approval, Stay for the mode.
    const hadCard = this.state.card !== null;
    // Answer every card, including any queued behind the first: a stop must
    // not leave a run parked on a question nobody will ever see.
    for (let guard = 0; this.state.card !== null && guard < 20; guard += 1) {
      let card = this.state.card;
      // The full-list view is not the question: a stop while reading it must
      // answer the consent card underneath, not the view.
      if (card.kind === 'hook-list') {
        this.cardCloseHookList();
        card = this.state.card;
        if (card === null) break;
      }
      this.settle(
        card.kind === 'question'
          ? ''
          : card.kind === 'outside'
            ? 2
            : card.kind === 'grant' || card.kind === 'hook-consent'
              ? -1
              : 0,
      );
    }
    // A stop that will wait for a long tool must say so at once, and only once.
    // A run parked at a gate has nothing left to finish, so it stops now.
    if (!hadCard && this.state.running && !this.stopNoticed && this.pause !== 'parked') {
      this.stopNoticed = true;
      this.append('notice', 'Stopping after this step.');
    }
    // Text held back by the pause has arrived; a stop must not also swallow it.
    this.flushHeld();
    this.pause = 'none';
    this.escStopAt = 0;
    this.pauseAfterToolEvent = false;
    this.update({ pause: 'none' });
    this.controller?.cancel();
  }

  /**
   * Esc with no card and no menu in the way. While the run is going, one press
   * asks for the pause. While a pause is requested or parked, one press does
   * NOTHING; a second press inside the window stops, and a press after the
   * window is a new first press. Ctrl+C always stops in one press.
   */
  escapeDuringRun(): void {
    if (!this.state.running) {
      return;
    }
    if (this.pause !== 'none') {
      const now = Date.now();
      if (this.escStopAt !== 0 && now - this.escStopAt <= ESC_STOP_MS) {
        this.escStopAt = 0;
        this.cancel();
        return;
      }
      this.escStopAt = now;
      return;
    }
    // A stop already in flight is not a run state to pause. Without this a
    // third quick Esc could claim a pause on the run that is ending.
    if (this.controller === null || this.controller.signal.aborted) {
      return;
    }
    this.escStopAt = 0;
    this.requestPause();
  }

  /** Asks the loop to park at its next safe point. Never touches a card. */
  private requestPause(): void {
    if (!this.state.running || this.state.card !== null) {
      return;
    }
    this.pause = 'requested';
    // The Esc that asked for the pause is not the first press of the paused
    // pair; the next press while paused starts that pair.
    this.escStopAt = 0;
    this.update({ pause: 'requested' });
    // A model call in flight may be about to raise an approval card. Pausing
    // now would park at the between-tools gate, BEFORE that card, and hold back
    // the one thing the run is waiting on. The response tells us whether a card
    // is coming; a pause during a tool can land at once.
    if (!this.modelCallInFlight) {
      this.controller?.pause();
    }
  }

  /**
   * The model call's edges. A response with no tools is followed by the
   * final-answer gate, so the pause lands there. A response with tools is
   * followed by the between-tools gate and then the card; the pause waits for
   * the tool event, which core emits after that gate, so the card still opens
   * and the pause lands after it is answered.
   */
  private noteModelCall(phase: 'start' | 'end', hasToolUse?: boolean): void {
    if (phase === 'start') {
      this.modelCallInFlight = true;
      return;
    }
    this.modelCallInFlight = false;
    if (this.pause !== 'requested' || this.controller === null) {
      return;
    }
    if (hasToolUse === true) {
      this.pauseAfterToolEvent = true;
      return;
    }
    this.controller.pause();
  }

  /**
   * The loop's account of the run. `true` means it is really waiting; `false`
   * means it is running again (or never parked). A request is not a park.
   */
  private handlePark(parked: boolean): void {
    if (this.controller === null) {
      return;
    }
    this.pause = parked ? 'parked' : 'none';
    this.update({ pause: this.pause });
    if (!parked) {
      // Leaving a park: its account was already said, or no park ever came.
      this.pendingPauseNotice = undefined;
      return;
    }
    if (this.pendingPauseNotice !== undefined) {
      // The park is real now, so the line is true. One line, once: a resume
      // and a second park of the same request must not say it again.
      const text = this.pendingPauseNotice;
      this.pendingPauseNotice = undefined;
      this.append('notice', text);
    }
  }

  /**
   * Resumes a parked run. Only `/continue` reaches this; Enter never does.
   */
  private resumeRun(): void {
    if (!this.state.running || this.pause === 'none') {
      return;
    }
    this.controller?.resume();
    this.pause = 'none';
    this.escStopAt = 0;
    this.pauseAfterToolEvent = false;
    this.update({ pause: 'none' });
    this.flushHeld();
  }

  /**
   * A line typed while a run is going: it steers THIS run, whether the run is
   * running or parked. The controller holds it until the loop's next safe point;
   * a parked run therefore keeps it until `/continue` resumes. It never starts a
   * run and never resumes one — `/queue <text>` defers, `/continue` resumes.
   */
  guide(text: string): void {
    const line = text.trim();
    if (!this.state.running || line.length === 0 || this.controller === null) {
      return;
    }
    this.controller.sendGuidance(line, 'user');
    this.append('user', line);
    // The saved conversation carries the user's words, not only the answer they
    // caused. The row is the same one the screen draws; a resumed conversation
    // shows it, and every later request replays it as the user's direction.
    this.log.push({ k: 'msg', cls: 'you', text: line });
  }

  /**
   * `/continue` — the terminal's resume command, and never a way to start a
   * run. Bare, it resumes; with text it sends that text as guidance FIRST, so
   * the model reads it before it takes another step. Idle, it says what is
   * true: nothing is paused, or the last run was stopped and is over.
   */
  continueRun(text = ''): void {
    const line = text.trim();
    if (!this.state.running) {
      this.append(
        'notice',
        this.lastRunStopped
          ? 'The last run was stopped; there is nothing to continue.'
          : 'Nothing is paused.',
      );
      return;
    }
    // A requested pause that has not landed is still a pause the user can take
    // back, so `/continue` cancels it rather than saying it does not exist.
    if (this.pause === 'none') {
      this.append('notice', 'Nothing is paused.');
      return;
    }
    if (line.length > 0) {
      // Send first, then resume: the loop drains the note at the gate it wakes
      // from, so the model reads it before it takes another step.
      this.guide(line);
    }
    this.resumeRun();
  }

  /**
   * Puts the text that arrived while the screen was held back on screen. The
   * loop has already received it; this is the view catching up, once.
   */
  private flushHeld(): void {
    const held = this.heldStreaming;
    this.heldStreaming = null;
    if (held === null || held.length <= this.state.streaming.length) {
      return;
    }
    this.update({
      streaming: held,
      status: this.statusFor(),
    });
  }

  cycleMode(): void {
    const order: Mode[] = ['plan', 'edit', 'auto'];
    const at = order.indexOf(this.mode);
    this.setMode(order[(at + 1) % order.length] ?? 'edit');
  }

  setMode(mode: Mode): void {
    this.mode = mode;
    this.config = { ...this.config, mode };
    this.update({ status: { ...this.state.status, mode } });
    this.live?.refresh();
    this.persist();
  }

  setModel(ref: string): boolean {
    if (parseModelRef(ref, this.config.connections.map((c) => c.id)) === null) {
      this.append('error', `'${ref}' is not connection:model for a configured connection.`);
      return false;
    }
    this.model = ref;
    this.config = { ...this.config, model: ref };
    // A different model may hold a different window, so the next fold re-reads
    // the connection's advertised value.
    this.window = null;
    this.update({ status: { ...this.state.status, model: ref } });
    this.persist();
    return true;
  }

  private persist(): void {
    try {
      saveConfig(this.config, this.base.env);
    } catch (error) {
      this.append('error', `Could not save the config: ${(error as Error).message}`);
    }
  }

  private save(): boolean {
    try {
      persistSession(this.base.root, this.base.env, {
        id: this.sessionId,
        // A manual name is passed through and flagged; `saveSession` then
        // leaves it alone instead of deriving one from the first message.
        title: this.manualTitle ?? '',
        ...(this.manualTitle === undefined ? {} : { titleManual: true }),
        createdAt: this.createdAt,
        updatedAt: new Date().toISOString(),
        model: this.model,
        mode: this.mode,
        team: this.config.team,
        memoryMode: this.memoryMode,
        history: this.history,
        log: this.log,
        ...(this.memoryMode === 'full' && this.rawMessages !== undefined
          ? { rawMessages: this.rawMessages }
          : {}),
        ...(this.overheadTokens === undefined
          ? {}
          : { overheadTokens: this.overheadTokens }),
      });
      this.hasSaved = true;
      return true;
    } catch (error) {
      this.append('error', `Could not save the session: ${(error as Error).message}`);
      return false;
    }
  }

  /** The window a fold and a request plan against; resolved once per model. */
  private contextWindow(): Promise<number> {
    return this.contextWindowInfo().then((info) => info.window);
  }

  /** The same number, with whether the endpoint actually supplied it. */
  private contextWindowInfo(): Promise<ContextWindowInfo> {
    if (this.base.maxContext !== undefined) {
      return Promise.resolve({ window: this.base.maxContext, approximate: false });
    }
    if (this.window === null) {
      this.window = this.resolveWindow();
    }
    return this.window;
  }

  private async resolveWindow(): Promise<ContextWindowInfo> {
    return await resolveContextWindowInfo({
      config: this.config,
      model: this.model,
      env: this.base.env,
      ...(this.base.fetchImpl === undefined ? {} : { fetchImpl: this.base.fetchImpl }),
      ...(this.base.now === undefined ? {} : { now: this.base.now }),
    });
  }

  /** The provider a fold calls, through the same connection the run uses. */
  private async foldProvider(): Promise<ChatProvider | null> {
    if (this.base.provider !== undefined) {
      return this.base.provider;
    }
    const parts = parseModelRef(
      this.model,
      this.config.connections.map((connection) => connection.id),
    );
    if (parts === null) return null;
    const connection = this.config.connections.find(
      (entry) => entry.id === parts.connectionId,
    );
    if (connection === undefined) return null;
    const resolved = await resolveKey(connection, { env: this.base.env });
    if (resolved === null && connectionNeedsKey(connection)) {
      this.append(
        'notice',
        `No key for ${connection.id}; the conversation cannot be compacted.`,
      );
      return null;
    }
    return createProvider(connection.kind, {
      apiKey: resolved?.key ?? '',
      ...(connection.baseUrl === undefined ? {} : { baseUrl: connection.baseUrl }),
      ...(this.base.fetchImpl === undefined ? {} : { fetchImpl: this.base.fetchImpl }),
    });
  }

  /** After every run: fold at the user's threshold, then start the idle clock. */
  private async afterRun(): Promise<void> {
    // A run that compacted in-run already wrote its summary row; folding again
    // here would summarise the same history a second time.
    if (!this.compactedThisRun) {
      try {
        await this.foldNow('auto');
      } catch {
        // A fold is never a reason for a completed run to look failed. The next
        // run end tries again.
      }
    }
    this.scheduleIdleFold();
  }

  private scheduleIdleFold(): void {
    if (!this.config.compactionIdle) {
      this.idleFold.cancel();
      return;
    }
    this.idleFold.schedule();
  }

  /**
   * One fold. `manual` is `/compact` while idle, `idle` is the setting, `auto`
   * is the size threshold. The rows stay; the notice names the cause.
   */
  private async foldNow(cause: FoldCause, focus = ''): Promise<void> {
    if (this.folding || this.state.running) return;
    const maxContext = await this.contextWindow();
    const threshold = this.config.compactionThreshold;
    const overhead = overheadFor(this.log, this.overheadTokens, maxContext);
    const raw = rawHistoryForMode(this.memoryMode, this.rawMessages);
    if (raw !== undefined) {
      if (
        cause === 'auto' &&
        !shouldAutoCompact(
          rawThresholdTokens(raw, overhead),
          maxContext,
          threshold,
        )
      ) {
        return;
      }
      const provider = await this.foldProvider();
      if (provider === null) return;
      this.folding = true;
      try {
        const outcome = await foldRawHistory({
          messages: raw,
          provider,
          model: this.model,
          maxContext,
          threshold,
          cause,
          overheadTokens: overhead,
          ...(focus.length === 0 ? {} : { focus }),
        });
        if (outcome.folded) {
          this.rawMessages = outcome.messages;
          this.log = applyFold(
            this.log,
            { insertAt: this.log.length, covered: [], tokens: 0 },
            { k: 'compact', text: outcome.summary, rawFold: true },
          );
          this.update({ status: this.statusFor() });
          this.append(
            'notice',
            foldNotice(cause, outcome.coveredMessageRows, outcome.tokens, threshold),
          );
          this.save();
          return;
        }
        if (outcome.status === 'empty-summary') {
          this.append(
            'notice',
            'Compaction produced no summary — the conversation was kept as it was.',
          );
        } else if (cause === 'manual') {
          this.append(
            'notice',
            `Conversation is at ${outcome.share}% of this model's context — ` +
              'nothing to compact yet.',
          );
        }
      } catch {
        if (cause === 'manual') {
          this.append('notice', 'Compaction failed — try again in a moment.');
        }
      } finally {
        this.folding = false;
      }
      return;
    }
    // The automatic trigger is the only one gated by size; checking it here
    // avoids building a provider for a conversation nowhere near the line.
    if (
      cause === 'auto' &&
      planFold(this.log, {
        maxContext,
        threshold,
        manual: false,
        overheadTokens: overhead,
      }) === null
    ) {
      return;
    }
    const provider = await this.foldProvider();
    if (provider === null) return;
    this.folding = true;
    try {
      const outcome = await foldConversation({
        rows: this.log,
        provider,
        model: this.model,
        maxContext,
        threshold,
        cause,
        overheadTokens: overhead,
        ...(focus.length === 0 ? {} : { focus }),
      });
      this.log = outcome.rows;
      this.update({ status: this.statusFor() });
      if (outcome.folded) {
        if (outcome.notice !== null) this.append('notice', outcome.notice);
        this.save();
        return;
      }
      if (outcome.notice !== null) {
        this.append('notice', outcome.notice);
      } else if (cause === 'manual') {
        this.append(
          'notice',
          `Conversation is at ${outcome.share}% of this model's context — ` +
            'nothing to compact yet.',
        );
      }
    } catch {
      // A failed fold leaves the log untouched. The user asked for one only
      // when they typed `/compact`, so only then is there something to say.
      if (cause === 'manual') {
        this.append('notice', 'Compaction failed — try again in a moment.');
      }
    } finally {
      this.folding = false;
    }
  }

  /** True when an outside folder was allowed in this session. */
  private async askOutsidePath(
    card: OutsidePathCard,
  ): Promise<'once' | 'session' | 'deny'> {
    // The session answer covers every later outside path, read or write; the
    // card already said so, and later calls are allowed without a repeat notice.
    if (this.outsideAllowed) {
      return 'session';
    }
    // Core owns the labels and the hints; the number is the host's own key.
    const options = card.answers.map(
      (answer, index) => `${index + 1}. ${answer.label} — ${answer.hint}`,
    );
    const choice = await this.present<number>({
      kind: 'outside',
      title: card.title,
      lines: card.lines,
      why: card.why,
      options,
      // Deny is the default: an unanswered card, Enter or Esc must not widen
      // what can be read or written.
      selected: 2,
    });
    const answer = card.answers[choice] ?? card.answers[2];
    if (answer?.choice === 'session') {
      this.outsideAllowed = true;
    }
    return answer?.choice ?? 'deny';
  }

  /**
   * `/resume`: choose this workspace's saved conversation. Esc changes
   * nothing. A switch saves the current conversation first, then loads the
   * chosen one — no model request is made.
   */
  private async pickSession(): Promise<void> {
    const saved = listSessions(this.base.root, this.base.env);
    if (saved.length === 0) {
      this.append('notice', 'No saved conversations to resume.');
      return;
    }
    const now = Date.now();
    const choices: ResumeChoice[] = saved.map((stored) => {
      const facts = conversationFacts(stored, now);
      return {
        id: stored.id,
        title: `${facts.title}${stored.id === this.sessionId ? ' (now)' : ''}`,
        meta: facts.meta,
      };
    });
    const index = await this.present<number>({
      kind: 'resume',
      title: 'Saved conversations',
      options: choices.map((choice) => choice.title),
      selected: 0,
      choices,
    });
    if (index < 0) {
      return;
    }
    const chosen = saved[index];
    if (chosen === undefined) {
      return;
    }
    if (chosen.id === this.sessionId) {
      this.append('notice', 'That is this conversation.');
      return;
    }
    // The current conversation is saved before anything is replaced. If it
    // cannot be saved, the switch does not happen.
    if (!this.save()) {
      return;
    }
    const loaded = loadSession(this.base.root, this.base.env, chosen.id);
    if (loaded === null) {
      this.append(
        'error',
        'Could not load that conversation — the file is missing or unreadable. This one is unchanged.',
      );
      return;
    }
    this.applyStored(loaded);
  }

  /** A window the config already knows, without asking the connection. */
  private configuredWindow(model: string): number | undefined {
    const parts = parseModelRef(
      model,
      this.config.connections.map((connection) => connection.id),
    );
    if (parts === null) {
      return undefined;
    }
    return this.config.connections.find(
      (connection) => connection.id === parts.connectionId,
    )?.contextWindow;
  }

  /**
   * Replace this view with a saved conversation: its rows, title, model, mode
   * and team. Its window is kept only when this session already knows that
   * model's window, or the config supplies one — a switch must not make a
   * request.
   */
  private applyStored(stored: StoredSession): void {
    const model = stored.model.length > 0 ? stored.model : this.model;
    const sameModel = model === this.model;
    const knownWindow = sameModel
      ? this.state.status.contextWindow
      : this.configuredWindow(model);
    const knownApprox = sameModel ? this.state.status.contextWindowApprox : false;

    this.log = stored.log ?? chatRowsFromHistory(stored.history);
    this.memoryMode = stored.memoryMode === 'full' ? 'full' : 'short';
    this.rawMessages = this.memoryMode === 'full' ? stored.rawMessages : undefined;
    if (this.memoryMode !== 'full' || this.rawMessages === undefined) {
      this.log = withoutRawFoldSummaries(this.log);
    }
    this.overheadTokens = stored.overheadTokens;
    this.pendingMemoryMode = undefined;
    this.hasSaved = true;
    this.runCompaction = undefined;
    this.compactedThisRun = false;
    this.runOpeningRow = undefined;
    this.runContextTokens = undefined;
    // Fresh ids, never reused: `<Static>` writes an item once and remembers
    // its key, so a loaded conversation must not borrow the ids of the rows
    // already on screen or it would never be drawn.
    const rows = rowsFromLog(this.log).map((row) => ({
      ...row,
      id: this.nextRow++,
    }));
    // Box 2: a resumed conversation starts with no grants; the store is never
    // saved, so this is a fresh one rather than the store of the session left.
    this.skillGrants = createSkillGrantStore();
    // Box 3: hook consent is the same — per conversation, never saved.
    this.hookConsents = createSkillHookConsentStore();
    this.activeHooks = undefined;
    this.sessionId = stored.id;
    this.manualTitle =
      stored.titleManual === true && stored.title.length > 0 ? stored.title : undefined;
    this.createdAt = stored.createdAt;
    this.model = model;
    this.mode = stored.mode;
    this.config = {
      ...this.config,
      model,
      mode: stored.mode,
      team: stored.team,
    };
    this.window = sameModel ? this.window : null;
    this.openTool = null;
    this.outsideAllowed = false;
    this.protectedAnnounced = false;
    this.workingBuffer = [];
    this.answerBuffer = [];
    this.modeRequestsThisRun = 0;
    const overhead = overheadFor(this.log, stored.overheadTokens, knownWindow);
    const raw = rawHistoryForMode(this.memoryMode, this.rawMessages);
    const tokens =
      raw === undefined
        ? retainedContextTokens(
            this.log,
            overhead,
            knownWindow,
            this.config.compactionThreshold,
          )
        : rawRetainedTokens(
            raw,
            overhead,
            knownWindow,
            this.config.compactionThreshold,
          );
    const thresholdTokens =
      raw === undefined ? retainedTokens(this.log, overhead) : rawThresholdTokens(raw, overhead);
    this.update({
      rows,
      streaming: '',
      card: null,
      observers: [],
      status: {
        model,
        mode: stored.mode,
        memoryMode: this.memoryMode,
        team: stored.team,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        turns: 0,
        contextTokens: tokens,
        ...(knownWindow === undefined
          ? {}
          : {
              contextWindow: knownWindow,
              contextWindowApprox: knownApprox === true,
              ...(shouldAutoCompact(
                thresholdTokens,
                knownWindow,
                this.config.compactionThreshold,
              )
                ? { contextDue: true }
                : {}),
            }),
      },
    });
    this.idleFold.cancel();
    this.scheduleIdleFold();
    this.live?.refresh();
    // The rows above belong to the conversation just left; this line marks
    // where the loaded one begins.
    const title = this.title.length > 0 ? this.title : '(untitled)';
    this.append('notice', `Resumed “${title}”.`);
  }

  async handleCommand(line: string): Promise<'exit' | 'handled' | 'refused'> {
    const trimmed = line.trim();
    const [name = '', ...rest] = trimmed.split(/\s+/);
    const argument = rest.join(' ');
    // A command typed while the run is live may only act if it is on the safe
    // list. `/continue` is the resume command and is meaningful only when a
    // pause is in effect; with no pause it would change a run that is going.
    if (this.state.running) {
      const allowed =
        RUN_SAFE_COMMANDS.has(name) || (name === '/continue' && this.pause !== 'none');
      if (!allowed) {
        this.append('notice', 'Finish or stop the run first.');
        return 'refused';
      }
    }
    switch (name) {
      case '/help':
        this.append('notice', SESSION_HELP);
        return 'handled';
      case '/exit':
      case '/quit':
        return 'exit';
      case '/continue':
        this.continueRun(argument);
        return 'handled';
      case '/queue': {
        if (argument.trim().length === 0) {
          this.append('notice', 'Nothing queued; write /queue <text>.');
          return 'handled';
        }
        this.queueLine(argument);
        return 'handled';
      }
      case '/mode': {
        if (argument !== 'plan' && argument !== 'edit' && argument !== 'auto') {
          this.append('error', 'Usage: /mode plan|edit|auto');
          return 'handled';
        }
        this.setMode(argument);
        this.append('notice', `Mode: ${argument}.`);
        return 'handled';
      }
      case '/model': {
        if (argument === 'add') {
          await this.addProviderFromSession();
          return 'handled';
        }
        if (argument.length === 0) {
          await this.pickModel();
          return 'handled';
        }
        if (this.setModel(argument)) {
          this.append('notice', `Model: ${argument}.`);
        }
        return 'handled';
      }
      case '/title': {
        // One line, trimmed: a name is a label, not a message.
        const next = argument.replace(/\s+/g, ' ').trim();
        if (next.length === 0) {
          const current = this.title.length === 0 ? '(untitled)' : this.title;
          this.append('notice', `Title: ${current}.`);
          return 'handled';
        }
        const title = next.length > TITLE_MAX ? `${next.slice(0, TITLE_MAX - 3)}…` : next;
        this.manualTitle = title;
        // Saved at once: a name must survive a reload even if no run follows.
        this.save();
        // Peers read `describe().name`, so the live entry is rewritten now.
        this.live?.refresh();
        this.append('notice', `Title: ${title}.`);
        return 'handled';
      }
      case '/memory': {
        await this.handleMemoryCommand(argument);
        return 'handled';
      }
      case '/team': {
        if (argument !== 'solo' && argument !== 'duo' && argument !== 'academy') {
          this.append('error', 'Usage: /team solo|duo|academy');
          return 'handled';
        }
        this.config = { ...this.config, team: argument };
        this.update({ status: { ...this.state.status, team: argument } });
        this.persist();
        this.append('notice', `Team: ${argument}.`);
        return 'handled';
      }
      case '/gitignore': {
        const value = argument.toLowerCase();
        if (value !== 'on' && value !== 'off' && value !== 'true' && value !== 'false') {
          this.append('error', 'Usage: /gitignore on|off');
          return 'handled';
        }
        const respectGitignore = value === 'on' || value === 'true';
        this.config = { ...this.config, respectGitignore };
        this.persist();
        this.append(
          'notice',
          respectGitignore
            ? 'Search now skips .gitignore paths.'
            : 'Search now includes .gitignore paths and marks them.',
        );
        return 'handled';
      }
      case '/compact':
        if (this.controller === null) {
          // Idle: a real cross-run fold, the same one the desktop chat makes.
          await this.foldNow('manual', argument);
        } else {
          // Mid-run: the run's own compaction at its next safe point.
          this.controller.requestCompact();
          this.append('notice', 'Compaction requested.');
        }
        return 'handled';
      case '/autocompact': {
        const threshold = parseAutocompact(argument);
        if (threshold === null) {
          this.append('error', AUTOCOMPACT_INVALID);
          return 'handled';
        }
        // The run in flight keeps the threshold it started with; the new one
        // governs the fold at run end and every run after it.
        const midRun = this.state.running || this.controller !== null;
        this.config = { ...this.config, compactionThreshold: threshold };
        this.update({ status: this.statusFor() });
        this.persist();
        this.append('notice', autocompactNotice(threshold, midRun));
        return 'handled';
      }
      case '/new':
      case '/clear': {
        this.log = [];
        this.rawMessages = undefined;
        this.runContextTokens = undefined;
        this.pendingMemoryMode = undefined;
        this.memoryMode =
          this.config.memoryMode === 'full' ? 'full' : 'short';
        this.hasSaved = false;
        this.update({ status: this.statusFor() });
        this.idleFold.cancel();
        // A new conversation asks about outside paths again.
        this.outsideAllowed = false;
        // D49ix: and announces its protected files again on the next run.
        this.protectedAnnounced = false;
        this.workingBuffer = [];
        this.answerBuffer = [];
        // Box 2: grants belong to the conversation they were given in.
        this.skillGrants = createSkillGrantStore();
        // Box 3: so does hook consent.
        this.hookConsents = createSkillHookConsentStore();
        this.activeHooks = undefined;
        const fresh = createSession(this.model, this.mode, this.config.team);
        this.sessionId = fresh.id;
        this.createdAt = fresh.createdAt;
        // A new conversation is unnamed again: its first message derives one.
        this.manualTitle = undefined;
        // No notice row: an empty conversation draws the start screen, the
        // same one a first launch shows. The previous transcript is already
        // in the terminal's scrollback and stays there; only the rows list
        // for the new conversation is replaced.
        this.update({ rows: [], streaming: '', card: null });
        // Not saved here: an empty conversation must not become a saved row.
        // Its first run saves it, under this id, like any new session.
        return 'handled';
      }
      case '/undo': {
        const dir = undoDir(this.base.root, this.base.env);
        const plan = planUndo(dir, this.base.root, 'request');
        if (plan === null) {
          this.append('notice', 'Nothing to undo.');
          return 'handled';
        }
        const result = applyUndo(dir, this.base.root, plan);
        const parts: string[] = [];
        if (result.applied.length > 0) {
          parts.push(
            `${result.applied.length} ${result.applied.length === 1 ? 'file' : 'files'} put back`,
          );
        }
        if (plan.refuse.length > 0) {
          parts.push(
            `${plan.refuse.length} ${plan.refuse.length === 1 ? 'file' : 'files'} refused`,
          );
        }
        if (result.failed.length > 0) {
          parts.push(
            `${result.failed.length} ${result.failed.length === 1 ? 'file' : 'files'} failed`,
          );
        }
        this.append('notice', parts.length > 0 ? `Undo: ${parts.join(', ')}.` : 'Nothing to undo.');
        return 'handled';
      }
      case '/resume':
        await this.pickSession();
        return 'handled';
      case '/sessions': {
        const saved = listSessions(this.base.root, this.base.env);
        if (saved.length === 0) {
          this.append('notice', 'No saved conversations.');
        } else {
          const now = Date.now();
          const lines = saved.slice(0, 10).map((stored) => {
            const facts = conversationFacts(stored, now);
            return `${stored.id}  ${facts.title} · ${facts.meta}`;
          });
          // `/resume` draws this same list; saying so keeps the two from
          // looking like different behaviours.
          this.append(
            'notice',
            ['Saved conversations — /resume opens this same list:', ...lines].join('\n'),
          );
        }
        return 'handled';
      }
      case '/skills':
        await this.openSkillsPage();
        return 'handled';
      default: {
        // A skill owns its typed name, bare or qualified (S-F1). A built-in
        // was dispatched above, so a skill can never shadow one. The first
        // scan is short; waiting here means a line typed at launch is not
        // called unknown before the catalog exists.
        await this.skillsReady;
        const skill = this.skillNamed(name.slice(1));
        if (skill !== undefined) {
          await this.startSkill(skill, argument);
          return 'handled';
        }
        // Only a command the person may actually type is worth suggesting.
        const names = (this.skillsState?.catalog.menu ?? []).map((row) => row.name);
        const guess = closeSkillName(name.slice(1).toLowerCase(), names);
        this.append(
          'error',
          guess === undefined
            ? `Unknown command ${name}. Try /help.`
            : `Unknown command ${name}. Did you mean /${guess}?`,
        );
        return 'handled';
      }
    }
  }

  private hasEarlierMessages(): boolean {
    return this.log.some((row) => row.k === 'msg') || this.history.length > 0;
  }

  private async handleMemoryCommand(argument: string): Promise<void> {
    if (argument.length === 0) {
      this.append('notice', memoryLabel(this.memoryMode));
      return;
    }
    if (argument !== 'short' && argument !== 'full') {
      this.append('error', MEMORY_INVALID);
      return;
    }
    const target = argument as MemoryMode;
    if (
      target === this.memoryMode &&
      this.pendingMemoryMode === undefined
    ) {
      this.append('notice', memoryLabel(this.memoryMode));
      return;
    }
    if (this.state.running || this.controller !== null) {
      if (target === this.memoryMode) {
        this.pendingMemoryMode = undefined;
        this.update({ status: this.statusFor() });
        this.append('notice', memoryLabel(this.memoryMode));
        return;
      }
      if (target === 'short' && this.hasSavedRaw()) {
        const confirmed = await this.confirmMemorySwitch();
        if (!confirmed) return;
        if (this.state.running || this.controller !== null) {
          this.pendingMemoryMode = 'short';
          this.update({ status: this.statusFor() });
          this.append('notice', MEMORY_PENDING);
          return;
        }
        await this.applyMemorySwitch('short', false);
        return;
      }
      this.pendingMemoryMode = target;
      this.update({ status: this.statusFor() });
      this.append('notice', MEMORY_PENDING);
      return;
    }
    await this.applyMemorySwitch(target);
  }

  private hasSavedRaw(): boolean {
    return this.rawMessages !== undefined && this.rawMessages.length > 0;
  }

  private confirmMemorySwitch(): Promise<boolean> {
    return this.present<number>({
      kind: 'memory',
      body: MEMORY_CONFIRM_BODY,
      options: [...MEMORY_CONFIRM_OPTIONS],
      selected: 0,
    }).then((choice) => choice === 1);
  }

  /**
   * Switch THIS chat's Plato Memory mode. Settings are not touched: the
   * default seeds new chats only. A switch to short notes deletes the chat's
   * saved full results, in memory and in the session file, after a yes when
   * any exist.
   */
  private async applyMemorySwitch(
    target: MemoryMode,
    confirm = true,
  ): Promise<void> {
    if (target === this.memoryMode) {
      this.pendingMemoryMode = undefined;
      this.update({ status: this.statusFor() });
      this.append('notice', memoryLabel(this.memoryMode));
      return;
    }
    const previousMode = this.memoryMode;
    const previousRaw = this.rawMessages;
    const previousLog = this.log;
    if (target === 'short') {
      const hadRaw = this.hasSavedRaw();
      if (confirm && hadRaw) {
        if (!(await this.confirmMemorySwitch())) {
          this.pendingMemoryMode = undefined;
          this.update({ status: this.statusFor() });
          return;
        }
      }
      const newChat = !this.hasEarlierMessages();
      this.memoryMode = 'short';
      this.rawMessages = undefined;
      this.log = withoutRawFoldSummaries(this.log);
      this.pendingMemoryMode = undefined;
      this.update({ status: this.statusFor() });
      if (!this.saveIfStarted()) {
        // The file still holds the saved results: roll the switch back and
        // let save()'s error stand instead of claiming deletion.
        this.memoryMode = previousMode;
        this.rawMessages = previousRaw;
        this.log = previousLog;
        this.update({ status: this.statusFor() });
        return;
      }
      this.append('notice', memorySwitchNotice('short', { deleted: hadRaw, newChat }));
      return;
    }
    const earlierMessages = this.hasEarlierMessages();
    this.memoryMode = 'full';
    this.rawMessages = undefined;
    this.pendingMemoryMode = undefined;
    this.update({ status: this.statusFor() });
    if (!this.saveIfStarted()) {
      this.memoryMode = previousMode;
      this.rawMessages = previousRaw;
      this.update({ status: this.statusFor() });
      return;
    }
    this.append('notice', memorySwitchNotice('full', { earlierMessages }));
  }

  /**
   * Apply a switch queued while a run was live, in memory and before the
   * run-end save. Returns the notice to show once that save succeeds and a
   * rollback for a failed save, so the first post-run file is already the new
   * mode (Short notes carries no raw results).
   */
  private applyPendingMemoryState(): { notice: string | null; rollback: () => void } {
    const target = this.pendingMemoryMode;
    const previousMode = this.memoryMode;
    const previousRaw = this.rawMessages;
    const previousLog = this.log;
    const restore = (): void => {
      this.memoryMode = previousMode;
      this.rawMessages = previousRaw;
      this.log = previousLog;
      this.update({ status: this.statusFor() });
    };
    if (target === undefined) {
      return { notice: null, rollback: () => {} };
    }
    this.pendingMemoryMode = undefined;
    if (target === this.memoryMode) {
      this.update({ status: this.statusFor() });
      return { notice: null, rollback: restore };
    }
    if (target === 'short') {
      const hadRaw = this.hasSavedRaw();
      const newChat = !this.hasEarlierMessages();
      this.memoryMode = 'short';
      this.rawMessages = undefined;
      this.log = withoutRawFoldSummaries(this.log);
      this.update({ status: this.statusFor() });
      return {
        notice: memorySwitchNotice('short', { deleted: hadRaw, newChat }),
        rollback: restore,
      };
    }
    const earlierMessages = this.hasEarlierMessages();
    this.memoryMode = 'full';
    this.rawMessages = undefined;
    this.update({ status: this.statusFor() });
    return {
      notice: memorySwitchNotice('full', { earlierMessages }),
      rollback: restore,
    };
  }

  /** An unstarted empty chat stays unsaved until its first run. */
  private saveIfStarted(): boolean {
    if (this.hasSaved || this.log.length > 0) {
      return this.save();
    }
    return true;
  }

  private sink(): RunSink {
    return {
      attached: (attachments) => {
        // The host resolved what the typed `@` mentions carried; it belongs
        // beside this turn in the saved conversation, never in the request.
        if (this.attachingTo !== undefined) {
          this.attachingTo.attachments = attachments;
        }
      },
      textDelta: (soFar) => {
        // A pause holds the screen where the user stopped it. The text keeps
        // arriving in the background and lands once, on resume or on stop —
        // this is a pause of the run's surface, not a claim about the socket.
        if (this.pause !== 'none') {
          this.heldStreaming = soFar;
          return;
        }
        this.update({
          streaming: soFar,
          status: this.statusFor(),
        });
      },
      textCommitted: (text, working) => {
        this.heldStreaming = null;
        if (working === true) {
          // D49jf: working text is held until its block ends, so consecutive
          // notes become one collapsed row instead of an answer.
          if (text.length > 0) {
            this.workingBuffer.push(text);
          }
        } else {
          this.flushWorkingNotes();
          if (text.length > 0) {
            this.answerBuffer.push(text);
          }
          this.append('assistant', text);
        }
        this.update({
          streaming: '',
          status: this.statusFor(),
        });
      },
      usage: (used) => {
        this.update({
          status: {
            ...this.state.status,
            runOutputTokens: (this.state.status.runOutputTokens ?? 0) + used.outputTokens,
            runInputTokens: (this.state.status.runInputTokens ?? 0) + used.inputTokens,
          },
        });
      },
      context: (event) => {
        this.overheadTokens = event.overhead;
        if (this.memoryMode === 'full') this.runContextTokens = event.total;
        this.update({ status: this.statusFor() });
      },
      compacted: (event) => {
        // Keep the LAST record of the run: one summary row written at run end.
        this.runCompaction = { summary: event.summary, keptFrom: event.keptFrom };
        this.compactedThisRun = true;
        if (this.memoryMode === 'full') this.runContextTokens = event.afterTokens;
        this.update({ status: this.statusFor() });
      },
      tool: (event) => {
        // D49jf: a tool call ends the working-notes block that came before it,
        // so the notes reach the log ahead of the call's own rows.
        this.flushWorkingNotes();
        // A pause that was held for a possible approval card lands here: the
        // loop has already passed the gate for this call, so the card (if any)
        // opens first and the pause parks at the next boundary.
        if (this.pauseAfterToolEvent) {
          this.pauseAfterToolEvent = false;
          this.controller?.pause();
        }
        const now = Date.now();
        if (event.phase === 'requested') {
          // The clock starts when the loop asks; execution may begin later,
          // after an approval card, and `allowed` resets it then.
          this.openTool = { tool: event.tool, requestedAt: now };
          return;
        }
        const open = this.openTool?.tool === event.tool ? this.openTool : null;
        // The status line names what the run is doing, in the tool's words.
        if (event.phase === 'allowed') {
          if (open !== null) {
            open.startedAt = now;
          } else {
            this.openTool = { tool: event.tool, requestedAt: now, startedAt: now };
          }
          this.update({
            status: { ...this.state.status, activity: toolWords(event.tool).doing },
          });
        } else if (this.state.status.activity !== undefined) {
          this.update({ status: { ...this.state.status, activity: undefined } });
        }
        // D49ag: the log records what the call was FOR, never its result. The
        // digest is the argument; a later fold and the re-injection block both
        // read it, and neither can see a tool row this run did not write.
        if (
          event.phase === 'done' ||
          event.phase === 'refused' ||
          event.phase === 'declined'
        ) {
          this.log.push(toolRowFromEvent(event));
        }
        const line = toolLine(event);
        if (line !== null) {
          const target = toolTarget(event);
          const terminal =
            event.phase === 'done' ||
            event.phase === 'refused' ||
            event.phase === 'declined';
          const started = open?.startedAt ?? (event.phase === 'allowed' ? now : undefined);
          const detail: ToolDetail = {
            tool: event.tool,
            doing: toolWords(event.tool).doing,
            ...(target === null ? {} : { target }),
            ...(open === null ? {} : { requestedAt: open.requestedAt }),
            ...(started === undefined ? {} : { startedAt: started }),
            ...(terminal
              ? { endedAt: now, outcome: toolOutcome(event.phase, event.ok) }
              : { outcome: 'running' }),
            ...(event.reason === undefined ? {} : { reason: event.reason }),
          };
          this.append(
            event.phase === 'done' && event.ok === false ? 'error' : 'tool',
            line,
            detail,
          );
          if (terminal) {
            this.openTool = null;
          }
        }
      },
      approve: (request) => this.askApproval(request),
      askUser: (request) => this.askQuestions(request),
      stuck: (request) => this.askStuck(request),
      reveal: (rel) => this.askReveal(rel),
      outsidePath: (card) => this.askOutsidePath(card),
      notice: (text) => {
        if (isMemoryOverflowNotice(text)) {
          if (this.overflowNoticedThisRun) return;
          this.overflowNoticedThisRun = true;
        }
        this.append('notice', text);
      },
      observerPause: (text) => {
        // The first philosopher to ask is the one whose request parks the run;
        // a later answer before the same park is not the account of it.
        if (this.pendingPauseNotice === undefined) {
          this.pendingPauseNotice = text;
        }
      },
      bindApprovalCards: (emit) => {
        this.reportApprovalCard = emit;
      },
      observer: (event) => this.observeEvent(event),
      requestMode: (request) => this.askModeChange(request),
      phase: (text) => this.noteWait(text),
    };
  }

  /**
   * D49cb: the model's one sanctioned way to ask for a different mode.
   *
   * The switch happens HERE and only after the card is answered, so the model
   * cannot change anything — it can ask. A yes names the mode now in force,
   * which is the note that ends the stale belief a run otherwise carries.
   */
  private async askModeChange(request: {
    mode: Mode;
    reason: string;
    current: Mode;
  }): Promise<{ ok: boolean; note: string }> {
    if (this.modeRequestsThisRun >= 3) {
      return {
        ok: false,
        note: 'The user has answered three mode requests this run. Do not ask again; say in one sentence what you would do if the mode allowed it.',
      };
    }
    this.modeRequestsThisRun += 1;
    const choice = await this.present<number>({
      kind: 'mode',
      current: request.current,
      mode: request.mode,
      reason: request.reason,
      options: [`Stay in ${request.current}`, `Switch to ${request.mode}`],
      // Stay is the default: an unanswered card must not widen permission.
      selected: 0,
      ...(request.current === 'plan' && request.mode === 'edit'
        ? { foot: MODE_FOOT_PLAN_TO_EDIT }
        : {}),
    });
    if (choice !== 1) {
      this.append('notice', `Plato asked to switch to ${request.mode} — the user declined.`);
      return {
        ok: false,
        note: `The user declined. Plato is still in ${request.current} mode. Do not ask again for ${request.mode} in this run; say in one sentence what you would do if it were permitted, and continue with what this mode allows.`,
      };
    }
    this.setMode(request.mode);
    // Box 2: a skill loaded in plan mode is asked for its grant at this first
    // edit moment, before the model's next tool call can need it.
    await this.activeSkills?.askPendingGrants();
    this.append('notice', `Mode: ${request.mode} — the user approved Plato's request.`);
    return {
      ok: true,
      note: `The user approved. Plato is now in ${request.mode} mode. Continue the task.`,
    };
  }

  private observeEvent(event: ObserverEvent): void {
    if (event.type === 'done') {
      this.append('notice', event.text);
      return;
    }
    if (event.type === 'unavailable') {
      this.upsertObserver({ name: event.name, color: 'gray', state: 'unavailable' });
      return;
    }
    if (event.type === 'watching') {
      this.upsertObserver({ name: event.name, color: event.hex, state: 'watching' });
      return;
    }
    this.upsertObserver({
      name: event.name,
      color: event.hex,
      state: event.state,
      ...(event.last === undefined ? {} : { last: event.last }),
    });
  }

  private upsertObserver(view: ObserverView): void {
    const existing = this.state.observers.find((observer) => observer.name === view.name);
    const merged: ObserverView = {
      ...existing,
      ...view,
      ...(view.last === undefined && existing?.last !== undefined ? { last: existing.last } : {}),
    };
    const others = this.state.observers.filter((observer) => observer.name !== view.name);
    this.update({ observers: [...others, merged] });
  }

  private present<T>(card: Card): Promise<T> {
    return new Promise<T>((resolve) => {
      const entry = { card, resolve: resolve as (value: unknown) => void };
      if (this.pending !== null || this.state.card !== null) {
        // A card already owns the screen: queue behind it instead of
        // overwriting its resolver and stranding the first question.
        this.cardQueue.push(entry);
        return;
      }
      this.pending = entry.resolve;
      this.update({ card });
    });
  }

  private settle(value: unknown): void {
    const pending = this.pending;
    this.pending = null;
    const next = this.cardQueue.shift();
    if (next !== undefined) {
      this.pending = next.resolve;
      this.update({ card: next.card });
    } else {
      this.update({ card: null });
    }
    pending?.(value);
  }

  private askApproval(request: ApprovalRequest): Promise<boolean> {
    // The editor's rule, copied: a write is approved once per FILE per
    // session. `apply_patch` carries its paths in `patches` and no top-level
    // `path`, so the old key was the bare tool name for it — one yes covered
    // every later patch in the session, on every file. The list comes from
    // core so the two hosts cannot drift.
    const write = isWriteTool(request.tool);
    const paths = write ? writePathsOf(request.tool, request.args) : [];
    // A non-write keeps its own key (host, path, or tool). A write that names
    // no path — a malformed patch — asks and remembers nothing: a tool-level
    // key would bring the fault back.
    const key = write ? undefined : approvalKey(request);
    const known =
      paths.length > 0
        ? paths.every((path) => this.rememberedWrites.has(path))
        : key !== undefined && this.remembered.has(key);
    if (known) {
      this.reportApprovalCard?.(request.tool, 'session-memory');
      return Promise.resolve(true);
    }
    // A write that names no path cannot be remembered, so it must not offer to
    // remember: the editor drops the session option in exactly this case.
    const remember = paths.length > 0 || key !== undefined;
    // The third answer states the truth of what it grants (D49ba): one file,
    // several files, one host, or — for a call that names none of those — the
    // whole tool. That last phrase comes from core's table, so the word for a
    // command cannot drift from the rest of the product.
    const grant =
      paths.length > 1
        ? 'these files for this session'
        : paths.length === 1
          ? 'this file for this session'
          : request.host !== undefined
            ? `the host ${request.host} for this session`
            : typeof request.args['path'] === 'string'
              ? 'this file for this session'
              : `${toolWords(request.tool).every} this session`;
    const options = remember ? ['No', 'Yes', `Yes, allow ${grant}`] : ['No', 'Yes'];
    // The heading is the SITUATION, built in core so the card, the plain-line
    // prompt and the answered row all name the same thing (D49ba).
    const heading = approvalHeading(request.tool, request.args);
    this.approvalStopped = false;
    this.approvalCancelled = false;
    this.reportApprovalCard?.(request.tool, 'shown');
    return this.present<number>({
      kind: 'approval',
      tool: request.tool,
      heading,
      ...(request.preview === undefined ? {} : { preview: request.preview }),
      options,
      selected: 0,
    }).then((choice) => {
      // The decision is its own row: the tool's line says what it did, and
      // this says what the user answered.
      //
      // Esc promises "denies and stops the run" in the card's footer, so the
      // person HAS answered: no. Only a close that takes the choice for them —
      // Ctrl+C, or a host releasing a waiting card — is "cancelled", because
      // "denied" would claim they answered when they did not.
      if (this.approvalStopped) {
        this.recordDecision(approvalAnswered(heading, false), 'denied');
        return false;
      }
      if (this.approvalCancelled) {
        this.recordDecision(approvalCancelled(heading), 'cancelled');
        return false;
      }
      if (choice === 2) {
        // Remember every file the call named, not just the first: this one
        // answer covers all of them.
        if (paths.length > 0) {
          for (const path of paths) {
            this.rememberedWrites.add(path);
          }
        } else if (key !== undefined) {
          this.remembered.add(key);
        }
        this.recordDecision(approvalAnsweredSession(heading), 'session');
        return true;
      }
      if (choice === 0) {
        this.recordDecision(approvalAnswered(heading, false), 'denied');
        return false;
      }
      this.recordDecision(approvalAnswered(heading, true), 'allowed');
      return true;
    });
  }

  private async askQuestions(request: AskRequest): Promise<string[]> {
    const answers: string[] = [];
    for (let index = 0; index < request.questions.length; index += 1) {
      const question = request.questions[index] as AskQuestion;
      const answer = await this.present<string>({
        kind: 'question',
        ...(question.header === undefined ? {} : { header: question.header }),
        question: question.question,
        ...(question.context === undefined ? {} : { context: question.context }),
        options: [...question.options],
        multiple: question.multiple === true,
        ...(question.recommended === undefined ? {} : { recommended: question.recommended }),
        selected: 0,
        toggled: question.options.map(() => false),
        freeText: false,
        text: '',
        index,
        total: request.questions.length,
      });
      answers.push(answer);
    }
    return answers;
  }

  private async askStuck(
    request: StuckRequest,
  ): Promise<{ action: 'continue' | 'stop'; guidance?: string }> {
    const message =
      request.kind === 'repeat'
        ? `${request.call ?? 'The same call'} repeated ${request.count} times.`
        : `No progress for ${request.count} turns.`;
    const choice = await this.present<number>({
      kind: 'stuck',
      message,
      options: ['Stop', 'Continue'],
      selected: 0,
    });
    return choice === 1 ? { action: 'continue' } : { action: 'stop' };
  }

  /**
   * The model picker: every configured model, the current one marked, and one
   * way to add a provider. A connection that cannot list its models keeps the
   * ones already known, with its own note. Esc changes nothing.
   */
  private async pickModel(): Promise<void> {
    const lists = await connectionModels(this.config, {
      env: this.base.env,
      ...(this.base.fetchImpl === undefined ? {} : { fetchImpl: this.base.fetchImpl }),
    });
    const refs = modelRefs(lists);
    if (!refs.includes(this.model)) {
      refs.unshift(this.model);
    }
    const notes = lists
      .filter((list) => list.note !== undefined)
      .map((list) => `${list.id}: ${list.note ?? ''}`);
    const choice = await this.present<number>({
      kind: 'model',
      title: 'Model',
      notes,
      options: [
        ...refs.map((ref) => `${ref}${ref === this.model ? '  (current)' : ''}`),
        'Add a provider…',
      ],
      selected: Math.max(0, refs.indexOf(this.model)),
    });
    if (choice < 0) {
      return;
    }
    if (choice >= refs.length) {
      await this.addProviderFromSession();
      return;
    }
    const ref = refs[choice];
    if (ref !== undefined && this.setModel(ref)) {
      this.append('notice', `Model: ${ref}.`);
    }
  }

  private async addProviderFromSession(): Promise<void> {
    await this.startSetup();
  }

  private askReveal(protectedPath: string): Promise<boolean> {
    return this.present<number>({
      kind: 'reveal',
      protectedPath,
      options: ['No', 'Yes, show it with values hidden'],
      selected: 0,
    }).then((choice) => choice === 1);
  }

  cardMove(delta: number): void {
    const card = this.state.card;
    if (card === null) {
      return;
    }
    if (card.kind === 'hook-list') {
      const offset = Math.max(0, Math.min(card.lines.length - 1, card.offset + delta));
      this.update({ card: { ...card, offset } });
      return;
    }
    const last = card.kind === 'question' ? card.options.length : card.options.length - 1;
    const selected = Math.max(0, Math.min(last, card.selected + delta));
    this.update({ card: { ...card, selected } });
  }

  cardToggle(): void {
    const card = this.state.card;
    if (card === null || card.kind !== 'question') {
      return;
    }
    if (card.selected >= card.options.length) {
      this.update({ card: { ...card, freeText: true } });
      return;
    }
    if (!card.multiple) {
      return;
    }
    const toggled = [...card.toggled];
    toggled[card.selected] = !toggled[card.selected];
    this.update({ card: { ...card, toggled } });
  }

  cardConfirm(): void {
    const card = this.state.card;
    if (card === null) {
      return;
    }
    // The full-list view is for reading; Enter answers nothing there.
    if (card.kind === 'hook-list') {
      return;
    }
    if (card.kind !== 'question') {
      this.settle(card.selected);
      return;
    }
    if (card.freeText) {
      const typed = card.text.trim();
      this.settle(typed.length > 0 ? typed : (card.recommended ?? ''));
      return;
    }
    if (card.selected >= card.options.length) {
      this.update({ card: { ...card, freeText: true } });
      return;
    }
    if (card.multiple) {
      const chosen = card.options.filter((_, index) => card.toggled[index] === true);
      this.settle(
        chosen.length > 0 ? chosen.join('; ') : (card.options[card.selected] ?? ''),
      );
      return;
    }
    this.settle(card.options[card.selected] ?? '');
  }

  /**
   * Esc on an approval card is the one press that denies AND stops the run.
   * The card's own No answer keeps its meaning: deny, and the run continues.
   * Ctrl+C still goes through `cardCancel`, which answers safely.
   */
  cardStop(): void {
    const card = this.state.card;
    if (card === null) {
      return;
    }
    if (card.kind !== 'approval') {
      this.cardCancel();
      return;
    }
    this.approvalStopped = true;
    // The decision row is the acknowledgement; the generic stop notice would
    // say the same thing twice.
    this.stopNoticed = true;
    this.settle(0);
    this.controller?.cancel();
  }

  cardCancel(): void {
    const card = this.state.card;
    if (card === null) {
      return;
    }
    // Esc in the full-list view goes back to the consent card, same selection.
    if (card.kind === 'hook-list') {
      this.cardCloseHookList();
      return;
    }
    if (card.kind === 'question' && card.freeText) {
      this.update({ card: { ...card, freeText: false } });
      return;
    }
    if (card.kind === 'approval') {
      // Ctrl+C takes the safe choice for the user; the person did not answer,
      // so the record below this card says cancelled rather than denied.
      this.approvalCancelled = true;
    }
    this.settle(
      card.kind === 'question'
        ? ''
        : card.kind === 'outside'
          ? 2
          : card.kind === 'model' ||
              card.kind === 'resume' ||
              card.kind === 'skills' ||
              card.kind === 'grant' ||
              card.kind === 'hook-consent'
            ? -1
            : 0,
    );
  }

  /** A picker line that says an answer was not understood, without closing. */
  cardNotice(text: string): void {
    const card = this.state.card;
    if (card === null || card.kind !== 'model') {
      return;
    }
    this.update({ card: { ...card, notes: [...card.notes, text] } });
  }

  cardType(text: string): void {
    const card = this.state.card;
    if (card === null || card.kind !== 'question' || !card.freeText) {
      return;
    }
    this.update({ card: { ...card, text: card.text + text } });
  }

  cardBackspace(): void {
    const card = this.state.card;
    if (card === null || card.kind !== 'question' || !card.freeText) {
      return;
    }
    this.update({ card: { ...card, text: card.text.slice(0, -1) } });
  }
}
