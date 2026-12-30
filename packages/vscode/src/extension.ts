/**
 * Plato VS Code shell — thin by contract (ARCHITECTURE.md): commands,
 * SecretStorage, webview host. Logic lives in @applivity/plato-core.
 */
import * as vscode from 'vscode';
import {
  CopilotProvider,
  listCopilotModels,
  copilotLm,
  copilotSignIn,
  copilotGithubSession,
  copilotSelectionReset,
  recheckCopilot,
  waitForCopilotModels,
  copilotExtensionState,
  onCopilotModelsChanged,
  openCopilotChat,
  probeCopilotModel,
  validateCopilotPass,
  copilotValidationKey,
  copilotShortReason,
  copilotReasonTruncated,
  copilotRefusalReason,
  type CopilotValidationRecord,
} from './copilot';
import {
  runAgentLoop,
  AgentBus,
  TranscriptWriter,
  RunController,
  type RunEndReason,
  type ChatProvider,
  // What the registry's send reported, for the row this host writes (2026-12-01).
  type SendOutcome,
  createProvider,
  splitModelRef,
  modelSupportsReasoning,
  PROVIDER_PRESETS,
  fetchModelPool,
  resolveMaxContext,
  resolveOfferedModels,
  pickEffectiveModel,
  compactModelTip,
  renderMarkdown,
  listWorkspace,
  McpServer,
  loadMcpConfig,
  parseMcpConfig,
  withServerDisabled,
  EMPTY_MCP_CONFIG,
  applyFold,
  isMessageRow,
  lastSummaryIndex,
  conversationRecap,
  COMPACTED_DIGEST_NOTE,
  COMPLETION_GATE_TIMEOUT_MS,
  EVIDENCE_MAX_CHANGES,
  EVIDENCE_MAX_COMMANDS,
  changeEvidence,
  commandOutputEvidence,
  evidenceStats,
  failureEvidence,
  guidanceDigestNote,
  // Observer hardening D (2026-12-26): one shared guidance history per run,
  // and C1: the shared tool digest line with a visible cut marker.
  addGuidanceHistory,
  type ObserverGuidanceEntry,
  toolDigestLine,
  // Digest provenance fix A′ (2026-12-26): edit-tool calls that changed nothing.
  noopEditLabel,
  // Observer hardening B/C (2026-12-26): deterministic completion checks and
  // the stash/timeline facts they take.
  CompletionTimeline,
  StashTracker,
  readStashCount,
  emitCompletionCheck,
  completionNoticeLines,
  type CompletionFlag,
  createWorkspaceDiffReader,
  type WorkspaceDiff,
  planFold,
  planTrim,
  foldRawHistory,
  parseRawHistory,
  rawHistoryForMode,
  rawOverflow,
  rawOverflowForTotal,
  rawOverflowNotice,
  rawRetainedFromTotal,
  rawThresholdTokens,
  rawFoldPromptBudget,
  nextRawHistory,
  shortHistoryToRawMessages,
  type MemoryMode,
  planRequest,
  fmtTokens,
  compactedTranscriptLine,
  digestToolCall,
  buildFoldPrompt,
  DEFAULT_CONTEXT_WINDOW,
  parseTodos,
  unfinishedPlanNote,
  type RefusalReason,
  type TodoItem,
  ObserverAgent,
  loadTeamConfig,
  parseTeamConfig,
  TeamConfigError,
  loadDuoConfig,
  DuoConfigError,
  parseDuoConfig,
  defaultDuoPhilosopher,
  duoObserverSpec,
  defaultAcademyMembers,
  emitTeamConfig,
  emitDuoConfig,
  isSecretPath,
  isWriteTool,
  createVault,
  configureSecrets,
  type SecretVault,
  // D49bc: the protected-file list is the owner's, and the panel is where they
  // own it (D45c). The built-in names are shown, and the entries are validated
  // in core — an entry that would silently match nothing is refused there.
  SECRET_DENYLIST,
  protectNameError,
  allowPathError,
  revealCard,
  outsidePathCard,
  type RevealCard,
  type OutsidePathCard,
  formatDiagnostics,
  stuckCard,
  type StuckCard,
  type StuckRequest,
  writePathsOf,
  loadProjectFile,
  loadImageFile,
  probeImageFile,
  sniffImageMime,
  humanBytes,
  readErrorReason,
  // 2026-12-01 (image round): every attached image is normalised before it is
  // kept, the normalised bytes go to Plato's attachment store, and both the
  // send and every replay read THAT copy — never the source path again.
  normaliseImage,
  storeNormalisedImage,
  readStoredImage,
  setImageWasmDir,
  attachmentStoreDir,
  type StoredImage,
  // 2026-12-01 (image round): the pasted-only sweep became the attachment
  // store sweep. Core no longer exports the old name; the same call collects
  // the pasted copies, and the store is swept whole by `sweepAttachmentRoot`.
  sweepAttachmentStore,
  sweepAttachmentRoot,
  IdleFold,
  recentWorkBlock,
  DEFAULT_MAX_IMAGE_BYTES,
  // Limits (2026-11-30): the caps live in core so host, CLI and page cannot
  // disagree. Nothing here re-declares a number.
  MAX_PDF_BYTES,
  MAX_MESSAGE_ATTACH_BYTES,
  // 2026-12-01: a text file's own cap (characters) and the per-message text
  // budget, both in core so host, CLI and page agree.
  MAX_TEXT_ATTACH_BYTES,
  MAX_TEXT_INCLUDE_CHARS,
  MAX_MESSAGE_ATTACH_FILES,
  textCutNote,
  looksLikeImage,
  // 2026-12-02 (office guard): a Word, Excel, PowerPoint or OpenDocument file
  // is a container, not text. Core decides from the first bytes and gives the
  // sentence; the host refuses before the text path can decode mojibake.
  officeRefusalReason,
  // D49jj: the Worker prompt view and former-default detection. The bundled
  // default body is no longer written into PLATO.md; the starter is.
  DEFAULT_READ_BYTES,
  PLATO_MD_STARTER,
  buildWorkerRole,
  environmentParagraph,
  formerDefaultNotice,
  isFormerDefaultBody,
  modeParagraph,
  teamParagraph,
  type FormerDefaultFile,
  slashCommand,
  slashMenu,
  // D49bo: the queue rule lives in core so it can be tested without a host.
  nextQueued,
  COMPACT_SYSTEM_PROMPT,
  compactMaxTokensFor,
  PERSONAS,
  PHILOSOPHER_COLORS,
  ROLE_MAX_CHARS,
  colorHex,
  describeError,
  // D49ay: transcripts are compressed when old and deleted only on request.
  isRunFileName,
  runFilesIn,
  readRunText,
  sweepRuns,
  // D49ba: what an approval card says — the situation, not the tool's name.
  approvalAllowAll,
  approvalAllowedEarlier,
  approvalAnswered,
  approvalAnsweredSession,
  approvalCancelled,
  approvalHeading,
  // D49ba: what a tool is called where the user reads about it.
  toolWordsForView,
  // D49ax: undo is Plato's own copies of what it replaced.
  applyUndo,
  planUndo,
  sweepDeadProjects,
  sweepProject,
  undoCard,
  undoNothingText,
  undoResultText,
  // D49cq: one live session per chat, so a window's tabs are all addressable.
  createLiveSession,
  inboundTask,
  // Each philosopher's own intervention budget (founder-directed, 2026-12-01).
  DEFAULT_MAX_INTERVENTIONS,
  // 2026-12-02 (skills, S-C..S-I): core owns the catalog, the ledger, the
  // argument expansion and the `skill` tool. This host adds the menu, the
  // transcript card and the /skills page; the sentences live in ./skills.ts.
  loadSkills,
  importSource,
  declineSource,
  markOfferShown,
  noteSkillsPageOpened,
  detectSkillChanges,
  setSkillEnabledInStore,
  removeSkillCopy,
  removeSkillSource,
  updateSkillCopy,
  expandSkillBodyWithShell,
  SKILL_BODY_MAX_CHARS,
  userInvocableMessage,
  SkillRuntime,
  // Phase 2 (D49gd): a skill body may hold shell blocks. The host runs each
  // command through the same decision, card and executor the model's shell
  // tool uses; core owns the block scan and the pinned sentences.
  executeTool,
  buildApprovalPreview,
  decideWithArgs,
  SkillShellError,
  SkillShellBlockedError,
  SKILL_SHELL_DECLINED,
  // Box 2 (2026-12-03): `allowed-tools` is a card-gated grant. Core owns the
  // store, the grammar and the copy; this host draws the card and the /skills
  // rows, and clears the store with the conversation.
  createSkillGrantStore,
  GRANT_CARD_TITLE,
  GRANT_CARD_OPTIONS,
  GRANT_KEEP_ASKING,
  grantCardBody,
  allowedForMessageLine,
  allowedForConversationLine,
  grantRevokedLine,
  EVERY_SHELL_WARNING,
  EVERY_SHELL_TOOLTIP,
  // Box 3 (2026-12-04): a skill's hooks run only after a consent card at load.
  // Core owns the store, the runner, the shells and every word; this host
  // draws the card and supplies the process primitive. Core never spawns.
  createSkillHookConsentStore,
  HookRuntime,
  hookShellCommand,
  HOOK_CARD_TITLE,
  HOOK_CARD_OPTIONS,
  hookCardBody,
  HOOK_CAUTION_LEAD,
  HOOK_CAUTION_BODY,
  HOOK_CARD_FOOT,
  HOOKS_ALLOWED_RUN_LINE,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
} from '@applivity/plato-core';
import type {
  NamedSkill,
  ShellCommandOutcome,
  SkillCatalog,
  SkillChange,
  SkillGrantAnswer,
  SkillGrantRequest,
  SkillGrantStore,
  SkillHookConsentStore,
  HookConsentAnswer,
  HookConsentRequest,
  HookProcessRequest,
  HookProcessResult,
  SkillLoaderInput,
  SourceView,
} from '@applivity/plato-core';
import type { UndoCard, UndoPlan, UndoResult, UndoScope } from '@applivity/plato-core';
import type {
  InboundMessage,
  LiveSession,
  ReceiveResult,
  SessionDescription,
} from '@applivity/plato-core';
import type { DigestEntry, ObserverEvidence } from '@applivity/plato-core';
import type { TeamMember } from '@applivity/plato-core';
import type { DuoPhilosopher } from '@applivity/plato-core';
import type { ApprovalRequest, CanonicalMessage, CompactionBoundary, Mode, ImageMime, RequestTurn } from '@applivity/plato-core';
import { AGENT_CANDIDATES, buildPromptView } from './promptView';
import type { DocumentAttachment } from '@applivity/plato-core';
import {
  EditorDiagnostics,
  describeDiagLook,
  describeDiagMisses,
  type DiagSnapshot,
} from './diagnostics.js';
import { chatHtml, type ChatCaps } from './webview.js';
import {
  rawRetainedBreakdown,
  resolveCompactionBoundary,
  retainedBreakdown,
  withPendingCompaction,
  type RetainedBreakdown,
} from './contextMemory.js';
import { resolvePlatoHome } from './home.js';
import {
  buildSkillsPage,
  declinedLine,
  importedLine,
  skillLoaderInput,
  skillsCardModel,
  typedSkillLine,
  type SkillsPage,
  type SkillsPageAction,
} from './skills.js';
import { attachmentTarget, isAbsoluteAttachmentPath } from './attachments.js';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { mkdir, open, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import {
  PendingQuote,
  PendingSelection,
  clearHeldChips,
  dropHeldChip,
  holdChipPost,
  normaliseQuotes,
  quoteBlockForModel,
  selectedLineRange,
  selectionAllowedAtSend,
  selectionLabel,
} from './selections';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chooseSurface } from './targeting';
import { noFolderNotice } from './no-folder';

const LEGACY_KEY = 'plato.anthropicApiKey'; // pre-0.3.0 anthropic slot

// D44a attachment hard caps. Every number now lives in core (2026-12-01) —
// the per-file text cap, the image, PDF and message caps and the file count —
// so host, CLI and page cannot disagree.
/**
 * D49o: images get their own cap, measured on the SOURCE bytes. The text cap
 * is in chars and meaningless here — and measuring base64 instead would refuse
 * files comfortably inside the limit, since encoding inflates by ~33%.
 *
 * Image round (2026-12-01): this is a source cap only. Every image is
 * normalised before it is sent, and the message's 10 MB total is measured on
 * the NORMALISED bytes, which is what the provider actually receives.
 */
const MAX_IMAGE_BYTES = DEFAULT_MAX_IMAGE_BYTES;

/**
 * D49ie: how many workspace files the @ menu's list may carry. The walker
 * already stops at its own cap (2,000); this is the ceiling on what is sent.
 */
const FILE_LIST_MAX = 5000;

/**
 * Limits (2026-11-30): a PDF is what its bytes say it is. The header is the
 * whole test — a `.pdf` name proves nothing, and a PDF saved as `.txt` is
 * still a document the user meant to send.
 */
const PDF_MAGIC = '%PDF-';

// D44d amended (2026-11-12): the memory fold has no cadence of its own any
// more. It is triggered by the measured size of the history — the summary plus
// the tail — against the same threshold and window the run uses, and keeps a
// token budget of the newest conversation (see core's `planFold` and
// `FOLD_KEEP_FRACTION`). A count of 26 and 12 used to live here; a
// 1,000,000-token window folded at 20% of itself because of them.

/** D49t: how long a connection's discovered model metadata stays trusted. */
const POOL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface ConnectionPoolEntry {
  id: string;
  /** Provider-advertised context window, if the /models payload had it. */
  maxContext?: number;
  maxOutput?: number;
  /** D49hf: price published by the provider's /models list, USD per Mtok. */
  price?: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
}

interface ConnectionConfig {
  id: string;
  /**
   * 2026-12-11 (D49gy): 'copilot' borrows model inference from the person's
   * GitHub Copilot plan through vscode.lm. No key, no base URL, no price.
   */
  kind: 'anthropic' | 'openai' | 'copilot';
  baseUrl?: string;
  /** Selected models (the chat dropdown). */
  models?: string[];
  /** Full fetched pool (picker source; selection never shrinks it). */
  allModels?: string[];
  /** D37: per-model metadata (maxContext etc.) from the fetched pool. */
  pool?: ConnectionPoolEntry[];
  /** D49t: when `pool` was fetched (ms epoch), so a stale one can refresh. */
  pooledAt?: number;
}

/**
 * D49gy (2026-12-11): a Copilot run's price is Copilot's, not Plato's. The
 * model ref is the record's own evidence of which connection served it.
 */
function isCopilotRunModel(ref: unknown): boolean {
  return typeof ref === 'string' && ref.startsWith('copilot:');
}

/** Parses ONLY user-defined entries from plato.connections (no seeds). */
function rawUserConnections(): ConnectionConfig[] {
  const raw = vscode.workspace.getConfiguration('plato').get<unknown>(
    'connections',
    [],
  );
  const list: ConnectionConfig[] = [];
  if (Array.isArray(raw)) {
    for (const row of raw as Record<string, unknown>[]) {
      const id = typeof row['id'] === 'string' ? row['id'] : '';
      const kind =
        row['kind'] === 'anthropic'
          ? ('anthropic' as const)
          : row['kind'] === 'openai'
            ? ('openai' as const)
            : row['kind'] === 'copilot'
              ? ('copilot' as const)
              : null;
      if (!id || !kind) {
        continue;
      }
      const baseUrl = typeof row['baseUrl'] === 'string' ? row['baseUrl'] : undefined;
      const models = Array.isArray(row['models'])
        ? (row['models'] as unknown[]).filter(
            (x): x is string => typeof x === 'string',
          )
        : undefined;
      const allModels = Array.isArray(row['allModels'])
        ? (row['allModels'] as unknown[]).filter(
            (x): x is string => typeof x === 'string',
          )
        : undefined;
      const rawPool = row['pool'];
      const pool: ConnectionPoolEntry[] | undefined = Array.isArray(rawPool)
        ? (rawPool as unknown[])
            .map((r): ConnectionPoolEntry | null => {
              if (typeof r !== 'object' || r === null) {
                return null;
              }
              const rec = r as Record<string, unknown>;
              if (typeof rec['id'] !== 'string') {
                return null;
              }
              const out: ConnectionPoolEntry = { id: rec['id'] };
              if (typeof rec['maxContext'] === 'number') {
                out.maxContext = rec['maxContext'];
              }
              if (typeof rec['maxOutput'] === 'number') {
                out.maxOutput = rec['maxOutput'];
              }
              const p = rec['price'];
              if (typeof p === 'object' && p !== null) {
                const pr = p as Record<string, unknown>;
                if (
                  typeof pr['input'] === 'number' &&
                  typeof pr['output'] === 'number' &&
                  Number.isFinite(pr['input']) &&
                  Number.isFinite(pr['output']) &&
                  pr['input'] >= 0 &&
                  pr['output'] >= 0
                ) {
                  out.price = {
                    input: pr['input'],
                    output: pr['output'],
                    ...(typeof pr['cacheRead'] === 'number' && pr['cacheRead'] >= 0
                      ? { cacheRead: pr['cacheRead'] }
                      : {}),
                    ...(typeof pr['cacheWrite'] === 'number' && pr['cacheWrite'] >= 0
                      ? { cacheWrite: pr['cacheWrite'] }
                      : {}),
                  };
                }
              }
              return out;
            })
            .filter((e): e is ConnectionPoolEntry => e !== null)
        : undefined;
      const pooledAt =
        typeof row['pooledAt'] === 'number' ? row['pooledAt'] : undefined;
      list.push({ id, kind, baseUrl, models, allModels, pool, pooledAt });
    }
  }
  return list;
}

/** Reads plato.connections (D26a; no built-in seeds since D43). */
function readConnections(): ConnectionConfig[] {
  return rawUserConnections();
}

/** Exact token facts beat estimated dollars (D26c). */

/**
 * D46: Plato's own home folder, the same on every platform because `homedir()`
 * and `join` are. On Windows that is `C:\Users\<name>\.plato` — no `~` is ever
 * expanded by hand, and no path is built from a string with a separator in it.
 *
 * D49cd: `PLATO_HOME` overrides it, for tests and containers — the variable the
 * CLI already honours. Unset means exactly what it always meant.
 */
function homePlatoDir(): string {
  return resolvePlatoHome();
}

/**
 * D49ax: reclaim the undo stores of projects that no longer exist.
 *
 * Once per activation, off any path the user waits on. Nothing else would ever
 * collect these: no window will open a deleted folder again to sweep its own
 * store. Failing here costs a disk read and nothing else, so it never throws.
 */
function reclaimDeadProjects(): void {
  try {
    sweepDeadProjects(join(homePlatoDir(), 'undo'));
  } catch {
    // A missing or unreadable store folder is not an error.
  }
}

/**
 * D49bb: hand the owner's protected-file settings to core.
 *
 * `isSecretPath` is a predicate called from eight places, including the walker
 * that builds the first prompt, so the policy is module state set here rather
 * than an argument threaded through every caller. Only the setting keys are read
 * here; the matching rules live in core, where they are tested.
 */
function applySecretPolicy(): void {
  const cfg = vscode.workspace.getConfiguration('plato');
  configureSecrets({
    extra: readStringList(cfg, 'secrets.protect'),
    allow: readStringList(cfg, 'secrets.allow'),
  });
}

/** A settings value that must be a list of strings; anything else reads as none. */
function readStringList(cfg: vscode.WorkspaceConfiguration, key: string): string[] {
  const v = cfg.get<unknown>(key);
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

/**
 * One chat's surface, whichever kind of view hosts it.
 *
 * The conversation does not care whether it lives in an editor tab or in the
 * activity-bar view: it posts to `webview`, follows a title, and needs to know
 * when it was shown and when it was disposed. The two adapters below are the
 * whole of the difference, and `ChatHost` sees only this interface.
 */
interface ChatSurface {
  readonly webview: vscode.Webview;
  title: string;
  readonly active: boolean;
  reveal(preserveFocus?: boolean): void;
  /**
   * D49ih: the shell's own signal that a hidden tab needs the person (a
   * Visual Studio shell hook). Optional: VS Code answers with a window
   * notification instead, and a shell without the hook ignores the call.
   */
  attention?(message: string): void;
  /**
   * The listener's return value is passed back: the Visual Studio shim awaits
   * it. The Visual Studio shim passes `{ keepState: true }` when the IDE shuts
   * the window down and `{ keepState: false }` on a pane close; VS Code's
   * `onDidDispose` event passes no argument.
   */
  onDispose(
    fn: (options?: { keepState?: boolean }) => void | Promise<void>,
  ): void;
  /** Called when this surface becomes the one on screen. */
  onActive(fn: () => void): void;
}

function tabSurface(panel: vscode.WebviewPanel): ChatSurface {
  return {
    webview: panel.webview,
    get title(): string {
      return panel.title;
    },
    set title(value: string) {
      panel.title = value;
    },
    get active(): boolean {
      return panel.active;
    },
    reveal(preserveFocus?: boolean): void {
      panel.reveal(undefined, preserveFocus);
    },
    // D49ih: the Visual Studio shim's panel may carry `notifyAttention`; the
    // shell then flashes its own surface. A VS Code panel has no such method,
    // and a shim that has not added one yet is a no-op.
    attention(message: string): void {
      const notify = (
        panel as unknown as { notifyAttention?: (m: string) => void }
      ).notifyAttention;
      if (typeof notify === 'function') notify.call(panel, message);
    },
    onDispose(
      fn: (options?: { keepState?: boolean }) => void | Promise<void>,
    ): void {
      // Return the promise: the Visual Studio shim holds its sidecar open until
      // the archive is written. VS Code ignores the return value. The vscode
      // `Event<void>` type has no argument, but the Visual Studio shim passes
      // `{ keepState }`; the cast keeps that value at runtime.
      panel.onDidDispose(
        ((options?: { keepState?: boolean }) => fn(options)) as unknown as () => void,
      );
    },
    onActive(fn: () => void): void {
      // A host shim may not implement view-state events (the Visual Studio one
      // does not). That only costs the focus memory; it must not break opening.
      if (typeof panel.onDidChangeViewState !== 'function') return;
      panel.onDidChangeViewState((e) => {
        if (e.webviewPanel.active) fn();
      });
    },
  };
}

function sideSurface(view: vscode.WebviewView): ChatSurface {
  return {
    webview: view.webview,
    get title(): string {
      return view.title ?? '';
    },
    set title(_value: string) {
      // The view's name is its contribution ("Chat"), and renaming the
      // container after the first message would make the activity bar follow a
      // conversation. The conversation's own title is drawn inside the page.
    },
    get active(): boolean {
      return view.visible;
    },
    reveal(preserveFocus?: boolean): void {
      view.show(preserveFocus);
    },
    onDispose(fn: () => void | Promise<void>): void {
      view.onDidDispose(() => fn());
    },
    onActive(fn: () => void): void {
      view.onDidChangeVisibility(() => {
        if (view.visible) fn();
      });
    },
  };
}

export function activate(ctx: vscode.ExtensionContext): void {
  // 2026-12-01 (image round): the codec wasm files travel beside the bundle
  // (`dist/wasm`), because a VSIX has no `node_modules` for the codecs to be
  // resolved from. This must be set before the first image is normalised. A
  // host with a different layout (the Visual Studio sidecar) may set its own
  // directory after activate; this call is the default it overrides.
  const packedWasm = join(ctx.extensionPath, 'dist', 'wasm');
  setImageWasmDir(
    existsSync(join(packedWasm, 'mozjpeg_dec.wasm')) ? packedWasm : join(__dirname, 'wasm'),
  );
  const caps = hostCapabilities(ctx);
  // The open conversations of this window. Each entry owns its own panel and
  // its own ChatHost; nothing in this map is shared between chats except the
  // process they run in.
  interface OpenTab {
    id: string;
    panel: ChatSurface;
    host: ChatHost;
    lastFocusedAt: number;
    /**
     * 2026-12-09: when the page last posted a message for this surface. That
     * is proof the person did something here, so it outranks focus when the
     * window decides which surface a command targets.
     */
    usedAt: number;
  }
  const tabs = new Map<string, OpenTab>();
  /**
   * 2026-12-09: the activity-bar chat, when its view has resolved. It is not
   * in `tabs` (it is not a tab and not in the stored index), but it IS a
   * target: "the last surface the person worked in" includes it.
   */
  let sideEntry: OpenTab | undefined;
  // A closed tab stays in the stored index until its archive lands. This set
  // keeps `openTab` from adopting it back during that window.
  const closing = new Set<string>();
  let lastActiveTabId: string | null = null;
  // The legacy conversation is moved into the activity-bar chat before any
  // surface is built.
  const tabsReady = migrateChatKeys(ctx, caps.tabs);

  const mostRecent = (): OpenTab | undefined => {
    let newest: OpenTab | undefined;
    for (const t of tabs.values()) {
      if (newest === undefined || t.lastFocusedAt > newest.lastFocusedAt) {
        newest = t;
      }
    }
    return newest;
  };

  /**
   * The command target: the surface the person last worked in — a page
   * message is that proof — with focus as the tie-break. The activity-bar
   * chat is in the set, so a command never opens a new tab while one surface
   * is already open. When nothing is open, the caller opens a tab.
   */
  const activeTab = (): OpenTab | undefined =>
    chooseSurface(
      sideEntry === undefined
        ? [...tabs.values()]
        : [...tabs.values(), sideEntry],
    );

  const newTabId = (): string =>
    `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  /**
   * The smallest unused "Plato N". The bare name "Plato" belongs to the
   * activity-bar chat — the one conversation that is always there — so a tab
   * never takes it: two sessions under one name would make the send picker
   * ambiguous at the moment it matters.
   */
  const fallbackName = (): string => {
    const used = new Set([
      SIDE_NAME,
      ...[...tabs.values()].map((t) => t.host.displayName),
    ]);
    let n = 2;
    while (used.has(`Plato ${n}`)) n += 1;
    return `Plato ${n}`;
  };

  /**
   * Build a chat on a surface. `indexed` is what makes it a TAB: an entry in
   * the stored index and in `tabs`, which is what `activeTab()`, the command
   * and the serializer target. The activity-bar chat is not indexed — it is the
   * one conversation that is always there — so its stored log, title and mode
   * survive the view's disposal and come back with it.
   */
  async function attach(
    surface: ChatSurface,
    tabId: string,
    opts: { indexed: boolean; caps: ChatCaps },
  ): Promise<OpenTab> {
    await tabsReady;
    if (opts.indexed) {
      const index = ctx.workspaceState.get<TabRecord[]>(TAB_INDEX_KEY, []);
      if (!index.some((t) => t.id === tabId)) {
        index.push({ id: tabId, createdAt: Date.now() });
        await ctx.workspaceState.update(TAB_INDEX_KEY, index);
      }
    }
    // D49dj: the chat may show a thumbnail for an image inside the workspace,
    // served by the webview's own resource mechanism. The CSP is told which
    // source that is; the VS shim reports none, and `file:` is what it can
    // serve.
    const imgSrc =
      typeof surface.webview.cspSource === 'string' &&
      surface.webview.cspSource.length > 0
        ? surface.webview.cspSource
        : 'file:';
    surface.webview.html = chatHtml(opts.caps, { imgSrc });
    const host = new ChatHost(surface, ctx, tabId, {
      displayName: opts.indexed ? fallbackName() : SIDE_NAME,
      newTab: () => {
        void openTab(undefined, { fresh: true });
      },
      capabilities: opts.caps,
    });
    // D49cq: one endpoint per CHAT, not per window. The delivery callback is
    // this host's own `receive`, so a message for this conversation starts a
    // run here — never in whichever panel the process created last (the shim's
    // module-level `livePanel` is exactly that fault). A failure costs peer
    // messaging in this chat and nothing else.
    try {
      const live = await createLiveSession({
        host: caps.host ?? 'vscode',
        home: homePlatoDir(),
        version: extensionVersion(ctx),
        describe: () => host.describeSession(),
        receive: (message) => host.receive(message),
      });
      host.setLive(live);
      // A backstop for a window that closes without disposing its panels.
      // Closing twice is defined as a no-op, so a closed chat may stay here.
      liveSessions.add(live);
    } catch {
      // No registry this time: the two session tools say so, and the window
      // keeps working.
    }
    const entry: OpenTab = {
      id: tabId,
      panel: surface,
      host,
      lastFocusedAt: Date.now(),
      usedAt: 0,
    };
    if (opts.indexed) {
      tabs.set(tabId, entry);
      lastActiveTabId = tabId;
    } else {
      sideEntry = entry;
    }
    // Focus is the tie-break for targeting, so every surface records it.
    surface.onActive(() => {
      entry.lastFocusedAt = Date.now();
      if (opts.indexed) lastActiveTabId = tabId;
    });
    // 2026-12-09: a page message is proof the person worked in this surface.
    // The load handshake (`ready`) is excluded: it fires from the page being
    // built, not from anyone using it.
    host.onPageMessage = () => {
      entry.usedAt = Date.now();
    };
    // The fix that makes closing safe for every chat: this listener belongs to
    // THIS surface, so its host always cancels, awaits and archives its own
    // conversation (D41 + D49bn).
    surface.onDispose(async (options) => {
      if (!opts.indexed) {
        if (sideEntry === entry) sideEntry = undefined;
        // The activity-bar chat's own store — log, title and mode — stays put,
        // so the view that replaces this one continues the conversation.
        return host.dispose();
      }
      tabs.delete(tabId);
      closing.add(tabId);
      if (lastActiveTabId === tabId) {
        lastActiveTabId = mostRecent()?.id ?? null;
      }
      // Returning the promise lets the Visual Studio shim hold its sidecar open
      // until the archive is written; VS Code ignores the return value. Every
      // surface returns it, so the guarantee covers any window, not one tracked
      // panel.
      return (async () => {
        await host.dispose();
        if (options?.keepState === true) {
          // The IDE is shutting down this window, not closing the tab: the
          // archive above is written, and the stored tab stays so the restored
          // window adopts the same conversation. Only the in-memory `closing`
          // marker is released, or a new panel could not adopt the tab.
          closing.delete(tabId);
          return;
        }
        // The tab is gone; the archived copy in History is the record now.
        const now = ctx.workspaceState.get<TabRecord[]>(TAB_INDEX_KEY, []);
        await ctx.workspaceState.update(
          TAB_INDEX_KEY,
          now.filter((t) => t.id !== tabId),
        );
        await ctx.workspaceState.update(tabLogKey(tabId), undefined);
        await ctx.workspaceState.update(tabTitleKey(tabId), undefined);
        await ctx.workspaceState.update(tabModeKey(tabId), undefined);
        await ctx.workspaceState.update(tabChatIdKey(tabId), undefined);
        await ctx.workspaceState.update(tabContextKey(tabId), undefined);
        await ctx.workspaceState.update(tabSkillsPageKey(tabId), undefined);
        closing.delete(tabId);
      })();
    });
    host.sweepTranscripts();
    return entry;
  }

  /**
   * Open a panel. With no id, an indexed tab that is not on screen is adopted
   * first (the conversation a reload has not restored yet); `fresh` is for
   * "New Chat", which always gets a new id.
   */
  async function openTab(
    tabId?: string,
    opts: { fresh?: boolean } = {},
  ): Promise<OpenTab> {
    await tabsReady;
    if (tabId !== undefined) {
      const existing = tabs.get(tabId);
      if (existing !== undefined) {
        // 2026-12-09: opening a chat is the person's own act, so it counts as
        // use. Restoration never comes through here (the serializer attaches
        // directly), which is what keeps a window-start restore unused.
        existing.usedAt = Date.now();
        existing.panel.reveal();
        return existing;
      }
    }
    if (tabId === undefined && opts.fresh !== true) {
      const index = ctx.workspaceState.get<TabRecord[]>(TAB_INDEX_KEY, []);
      const unrestored = index.filter(
        (r) => !tabs.has(r.id) && !closing.has(r.id),
      );
      const last = unrestored[unrestored.length - 1];
      if (last !== undefined) tabId = last.id;
    }
    const panel = vscode.window.createWebviewPanel(
      'platoChat',
      fallbackName(),
      // The first chat opens beside the editor, as it always has. A second
      // chat opens as a TAB in the group that is active now, not as another
      // column — "tabs" that split the window are not tabs.
      tabs.size === 0 ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
      {
        enableScripts: true,
        // The DOM must survive the tab being hidden. A run that writes a file
        // shows that file to wake a language server and reveals the chat again
        // (D49av); without this the chat is torn down and rebuilt underneath
        // that trip, which loses the live view — and the field harness cannot
        // re-enter a webview whose document was replaced. The memory cost is
        // per tab and is the price of the conversation staying live.
        retainContextWhenHidden: true,
        // D49dj: a reply may name an image in the workspace, and the chat draws
        // a thumbnail of it from a webview URI. Without this the URI is not
        // loadable and the thumbnail would fail silently.
        //
        // Attachments (2026-11-30): Plato's own pasted store joins the roots for
        // the same reason — a pasted screenshot's preview is served from there
        // by `asWebviewUri`, with no `file:` opening anywhere.
        localResourceRoots: [
          ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri),
          vscode.Uri.file(join(homePlatoDir(), 'pasted')),
          // Image round (2026-12-01): the normalised store, where a preview
          // of a sent image is read from.
          vscode.Uri.file(join(homePlatoDir(), 'attachments')),
        ],
      },
    );
    const opened = await attach(tabSurface(panel), tabId ?? newTabId(), {
      indexed: true,
      caps,
    });
    // 2026-12-09: "New Chat" and "Open Chat" that has to make the chat are
    // the person opening a conversation; a chat they just opened must be the
    // command target before anything is typed in it.
    opened.usedAt = Date.now();
    return opened;
  }

  setTimeout(reclaimDeadProjects, 0);
  // D49dj: pasted images are kept in Plato's own storage for a week. Nothing
  // else would ever collect them; a week is long enough for the conversation
  // that received one to still need it.
  setTimeout(() => {
    void sweepAttachmentStore(
      join(homePlatoDir(), 'pasted'),
      7 * 24 * 60 * 60 * 1000,
    );
  }, 0);
  // Image round (2026-12-01): every project's store is swept, not only this
  // window's first workspace folder — a project used only from the terminal
  // has no editor window to sweep it. Ninety days, core's own default.
  setTimeout(() => {
    void sweepAttachmentRoot(homePlatoDir());
  }, 0);

  // D49bb: the protected list is the owner's. Read once at activation and again
  // whenever the settings change, because a user who has just taken
  // `local.properties` off the list should not have to reload the window to be
  // believed.
  applySecretPolicy();
  ctx.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('plato.secrets')) applySecretPolicy();
    }),
  );

  ctx.subscriptions.push(
    vscode.commands.registerCommand(
      'plato.setApiKey',
      async (connectionArg?: string) => {
        // 2026-12-11: a Copilot connection borrows the signed-in account and
        // has no key of Plato's, so it is not offered here.
        const ids = readConnections()
          .filter((c) => c.kind !== 'copilot')
          .map((c) => c.id);
        // D43: nothing to attach a key to before the first connection.
        if (ids.length === 0) {
          void vscode.window.showInformationMessage(
            'No providers connected yet — add one in the Plato chat panel (⚙ Settings → Providers) first.',
          );
          return;
        }
        const pick =
          connectionArg && ids.includes(connectionArg)
            ? connectionArg
            : await vscode.window.showQuickPick(ids, {
                placeHolder: 'Which connection is this key for?',
              });
        if (!pick) {
          return;
        }
        const input = await vscode.window.showInputBox({
          prompt: `${pick} API key (stored in the system credential store, never in settings or files)`,
          password: true,
          ignoreFocusOut: true,
        });
        if (input && input.trim().length > 0) {
          await ctx.secrets.store(`plato.providers.${pick}.apiKey`, input.trim());
          if (pick === 'anthropic') {
            // Keep the legacy slot in sync for pre-0.3.0 fallbacks.
            await ctx.secrets.store(LEGACY_KEY, input.trim());
          }
          void vscode.window.showInformationMessage(
            `Plato: ${pick} API key stored.`,
          );
        }
      },
    ),
  );

  ctx.subscriptions.push(
    vscode.commands.registerCommand('plato.manageKeys', async () => {
      // D49gy: Copilot has no key; the list is the keyed connections only.
      const conns = readConnections().filter((c) => c.kind !== 'copilot');
      // D43: nothing to manage before the first connection.
      if (conns.length === 0) {
        const open = await vscode.window.showInformationMessage(
          'No providers connected yet — add one first.',
          'Open Settings',
        );
        if (open) {
          await vscode.commands.executeCommand('plato.openChat');
        }
        return;
      }
      const pick = await vscode.window.showQuickPick(
        conns.map((c) => ({
          label: c.id,
          description: `${c.kind}${c.baseUrl ? ' · ' + c.baseUrl : ''}`,
          connId: c.id,
        })),
        { placeHolder: 'Manage API key for which connection?' },
      );
      if (!pick) {
        return;
      }
      const slot = `plato.providers.${pick.connId}.apiKey`;
      const has = (await ctx.secrets.get(slot)) !== undefined;
      const action = await vscode.window.showQuickPick(['Set key'], {
        placeHolder: `Key status for ${pick.connId}: ${
          has ? '\u25CF set' : '\u25CB missing'
        }`,
      });
      if (action === 'Set key') {
        await vscode.commands.executeCommand('plato.setApiKey', pick.connId);
      }
    }),
  );

  ctx.subscriptions.push(
    vscode.commands.registerCommand('plato.addSelectionToChat', async () => {
      const editor = vscode.window.activeTextEditor;
      const selection = editor?.selection;
      if (editor === undefined || selection === undefined || selection.isEmpty) {
        void vscode.window.showInformationMessage(
          'Select some text in the editor first.',
        );
        return;
      }
      const doc = editor.document;
      if (doc.uri.scheme !== 'file') {
        void vscode.window.showWarningMessage(
          'Only files on disk can be added to Plato.',
        );
        return;
      }
      const abs = doc.uri.fsPath;
      if (isSecretPath(abs)) {
        void vscode.window.showWarningMessage(
          'Plato cannot add this file. It is a protected file.',
        );
        return;
      }
      const office = await officeRefusalAt(abs, basename(abs));
      if (office !== null) {
        void vscode.window.showWarningMessage(office);
        return;
      }
      const body = doc.getText(selection);
      if (body.length === 0) return;
      if (body.length > MAX_TEXT_ATTACH_BYTES) {
        void vscode.window.showWarningMessage(
          'A text file can be at most ' +
            humanBytes(MAX_TEXT_ATTACH_BYTES) +
            ' of text.',
        );
        return;
      }
      const lines = selectedLineRange(
        selection.start.line + 1,
        selection.end.line + 1,
        selection.end.character,
      );
      const ws = vscode.workspace;
      const folder =
        typeof ws.getWorkspaceFolder === 'function'
          ? ws.getWorkspaceFolder(doc.uri)
          : undefined;
      const fileLabel =
        folder === undefined || folder === null
          ? basename(abs)
          : vscode.workspace.asRelativePath(doc.uri, false);
      const tab = activeTab() ?? (await openTab());
      tab.panel.reveal();
      tab.host.addSelection({
        id:
          Date.now().toString(36) +
          '-' +
          Math.random().toString(36).slice(2, 8),
        path: abs,
        label: selectionLabel(fileLabel, lines.startLine, lines.endLine),
        startLine: lines.startLine,
        endLine: lines.endLine,
        body,
      });
    }),
    vscode.commands.registerCommand('plato.openChat', async () => {
      // Command targeting: the surface the person last worked in; with
      // nothing open, an indexed conversation is adopted before a blank one is
      // made. Asking for the chat counts as use, so the next Add to Chat lands
      // in the chat this command just brought forward.
      const t = activeTab();
      if (t !== undefined) {
        t.usedAt = Date.now();
        t.panel.reveal();
        return;
      }
      // Awaited, not fired: opening the first chat is asynchronous now (the
      // tab index is read first), and a host that awaits the command -- the
      // Visual Studio shim does -- must not be told the chat exists before its
      // HTML is set.
      await openTab();
    }),
  );

  ctx.subscriptions.push(
    vscode.commands.registerCommand('plato.newChat', async () => {
      if (!caps.tabs) {
        // A host without tabs (Visual Studio) keeps "New Chat" clearing in
        // place: its tool window is the only surface there is.
        const t = activeTab();
        if (t !== undefined) {
          await t.host.newChat();
          return;
        }
        // No panel: a fresh conversation, not the last stored one that
        // `openChat` would adopt.
        await openTab(undefined, { fresh: true });
        return;
      }
      await openTab(undefined, { fresh: true });
    }),
  );

  // The activity-bar container is a CHAT again, not a list of sessions.
  // It is its own conversation — independent of every editor tab, and
  // addressable by the messaging feature like one — and it is the only surface
  // that carries the bare name "Plato". Saved chats stay one click away in the
  // History page inside it.
  //
  // Registered only where tabs exist and the API is present, so the Visual
  // Studio shim (one tool window, its own host) is untouched.
  if (
    caps.tabs &&
    typeof vscode.window.registerWebviewViewProvider === 'function'
  ) {
    ctx.subscriptions.push(
      vscode.window.registerWebviewViewProvider(
        'plato.chats',
        {
          resolveWebviewView: (view) => {
            view.webview.options = {
              enableScripts: true,
              // D49dj: the same resource roots as a chat tab, so a thumbnail
              // from this surface can load too.
              //
              // Attachments (2026-11-30): and the pasted store, for the same
              // reason a chat tab declares it.
              localResourceRoots: [
                ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri),
                vscode.Uri.file(join(homePlatoDir(), 'pasted')),
                // Image round (2026-12-01): see the chat tab's roots.
                vscode.Uri.file(join(homePlatoDir(), 'attachments')),
              ],
            };
            void attach(sideSurface(view), SIDE_ID, {
              indexed: false,
              // This surface has no tab strip of its own, so its header mark
              // CLEARS: the conversation is archived to History and the view is
              // ready for a new one. A chat tab's mark opens another tab
              // instead; that is the whole difference `newChatTab` carries.
              caps: { ...caps, tabs: false, newChatTab: false },
            });
          },
        },
        // The DOM must survive the view being hidden, exactly as it does for a
        // tab: the conversation is live, and it is the one that is always
        // there. Without this, switching to Explorer and back would rebuild the
        // page and lose the view of a run in flight.
        { webviewOptions: { retainContextWhenHidden: true } },
      ),
    );
  }

  // Reload restore: VS Code keeps the panel count and position, and asks us to
  // rebuild each one. The webview saved its tab id through setState, so the
  // conversation — not just a blank panel — comes back.
  if (typeof vscode.window.registerWebviewPanelSerializer === 'function') {
    ctx.subscriptions.push(
      vscode.window.registerWebviewPanelSerializer('platoChat', {
      async deserializeWebviewPanel(
        panel: vscode.WebviewPanel,
        state: unknown,
      ): Promise<void> {
        const saved = state as { tabId?: unknown } | undefined;
        const tabId =
          saved !== undefined && typeof saved.tabId === 'string'
            ? saved.tabId
            : newTabId();
        const existing = tabs.get(tabId);
        if (existing !== undefined) {
          // The user opened this conversation before VS Code got round to
          // restoring it. Keep the one on screen; drop the duplicate.
          panel.dispose();
          existing.panel.reveal();
          return;
        }
        await attach(tabSurface(panel), tabId, { indexed: true, caps });
      },
      }),
    );
  }
}

type PendingResolve = (v: boolean) => void;

const LOG_KEY = 'plato.chatLog';
const LOG_MAX = 400;
/**
 * D49j: how often the in-progress reply is re-rendered. `renderMarkdown`
 * re-parses the WHOLE buffer, so posting per fragment is quadratic; a trailing
 * throttle caps it at ~20 posts/second, which still reads as live typing.
 */
const STREAM_THROTTLE_MS = 50;
/**
 * D49aq: what a cancelled question resolves to, one per question asked.
 *
 * The run is being cancelled, so the answer's content does not matter — but the
 * loop maps the array across the questions it asked, and a short array would put
 * `undefined` in the model's history. The text says plainly what happened, since
 * the model reads it as a tool result before the run unwinds.
 */
const CANCELLED_ANSWER = '(the run was cancelled before this was answered)';
const TITLE_KEY = 'plato.chatTitle';
const SESSIONS_KEY = 'plato.chatSessions';

/** D49cd: one row of History's search. */
interface HistorySearchHit {
  kind: 'chat' | 'run';
  /** Chat id, or run file name — exactly what the row's click sends. */
  id?: string;
  file?: string;
  /** The live conversation: clicking it returns to the chat. */
  current?: boolean;
  title: string;
  ts: string;
  snippet: string;
  /** Match position inside `snippet`, for the page's highlight. */
  start: number;
  end: number;
}

/**
 * About 80 characters of context around a match. Newlines and carriage
 * returns become spaces one-for-one, so the match indexes stay valid.
 */
function searchSnippet(
  text: string,
  at: number,
  len: number,
): { snippet: string; start: number; end: number } {
  const width = 80;
  let from = Math.max(0, at - 30);
  let to = Math.min(text.length, from + width);
  if (to < at + len) {
    to = Math.min(text.length, at + len);
    from = Math.max(0, to - width);
  }
  const snippet = text.slice(from, to).replace(/[\r\n]/g, ' ');
  return { snippet, start: at - from, end: at - from + len };
}
const SESSIONS_MAX = 30;
/** D49bj: the mode outlives the panel, like the title and the log. */
const MODE_KEY = 'plato.chatMode';
const MODES: readonly Mode[] = ['plan', 'edit', 'auto'];
/**
 * Tabs: one stored index of open conversations, and three keys per tab. The
 * three keys above are the pre-tab layout. They are read once by the migration
 * below and never written again; a tab read with no index entry falls back to
 * them so a window upgraded mid-conversation keeps its chat.
 */
const TAB_INDEX_KEY = 'plato.chat.tabIndex';
const TABS_MIGRATED_KEY = 'plato.chat.tabsMigrated';
/**
 * The activity-bar chat. A conversation with stored state like any tab,
 * but not IN the tab index — it is the one surface that is always there. The
 * bare name "Plato" belongs to it; a tab starts at "Plato 2".
 */
const SIDE_ID = 'side';
const SIDE_NAME = 'Plato';
const tabLogKey = (id: string): string => `plato.chat.${id}.log`;
const tabTitleKey = (id: string): string => `plato.chat.${id}.title`;
const tabModeKey = (id: string): string => `plato.chat.${id}.mode`;
/**
 * The stored chat this conversation was resumed from, if any. It is what makes
 * History hold ONE item per conversation for its whole life: a close updates
 * that item instead of adding a second one, and the link survives a reload so
 * a restored conversation cannot archive itself again.
 */
const tabChatIdKey = (id: string): string => `plato.chat.${id}.chatId`;
/** 2026-12-18: the last context snapshot of this tab, for reload and History. */
const tabContextKey = (id: string): string => `plato.chat.${id}.context`;
/**
 * 2026-12-02: whether `/skills` was open when the panel last drew it. The page
 * is a view of the catalog, not part of the transcript, so a reload rebuilds
 * it from the catalog rather than storing a stale copy.
 */
const tabSkillsPageKey = (id: string): string => `plato.chat.${id}.skillsPage`;
/** 2026-12-19: Plato Memory mode for this chat (absent = legacy Short notes). */
const tabMemoryModeKey = (id: string): string => `plato.chat.${id}.memoryMode`;
/** Raw full history for an unlinked active chat (saved chats use memoryKey). */
const tabRawKey = (id: string): string => `plato.chat.${id}.raw`;
/**
 * 2026-12-19: raw full results for one saved chat, in local workspaceState
 * only (never in the shared History list, relay, or run JSONL).
 */
const chatRawKey = (id: string): string => `plato.chatMemory.${id}`;

interface TabRecord {
  id: string;
  createdAt: number;
}

/**
 * The host-side capabilities the shared shell reads. The Visual Studio shim
 * states them on the extension context it builds (`capabilities`, an invented
 * field no real VS Code context has) and can also set `globalThis.__platoCaps`
 * before the extension loads; the context wins because it is the one place the
 * shim already owns. A real VS Code window has neither and gets the full shell.
 * The default is deliberately the capable one: absence means "this host did not
 * restrict anything".
 */
function hostCapabilities(ctx?: unknown): ChatCaps {
  const fromContext = (ctx as { capabilities?: Partial<ChatCaps> } | undefined)
    ?.capabilities;
  const raw =
    fromContext ??
    (globalThis as { __platoCaps?: Partial<ChatCaps> }).__platoCaps;
  if (raw === undefined) {
    // VS Code draws the Plato mark in the chat header beside history and
    // settings, and in every editor's title bar. Both do the same thing: open
    // a new chat tab.
    return {
      tabs: true,
      relay: true,
      noun: 'tab',
      newChat: true,
      newChatTab: true,
      host: 'vscode',
    };
  }
  return {
    tabs: raw.tabs === true,
    relay: raw.relay === true,
    noun: raw.noun === 'window' ? 'window' : 'tab',
    // The Visual Studio shim sets no such field, and its tool window has no
    // title bar of its own to put the mark in — so it keeps the header
    // control, which there clears the one conversation it has.
    newChat: raw.newChat === false ? false : true,
    newChatTab: raw.newChatTab === true,
    // D49cq: which host this process is, for the live-session registry. Not a
    // rendering switch — the shell never reads it.
    host: raw.host === 'vs' ? 'vs' : raw.host === 'cli' ? 'cli' : 'vscode',
  };
}

/**
 * D49cq: how a host is named where a PERSON reads it. The registry's values
 * (`vscode`, `vs`, `cli`) are wire values; the sender line and the picker say
 * what they are.
 */
function hostWordOf(host: string): string {
  return host === 'vs' ? 'Visual Studio' : host === 'cli' ? 'Terminal' : 'VS Code';
}

/**
 * D49cq: every live session this process opened, so `deactivate()` can close
 * the ones whose panel never disposed. Closing is idempotent, so an entry that
 * is already gone costs nothing.
 */
const liveSessions = new Set<LiveSession>();

/** The version the registry records, for debugging a stale entry. */
function extensionVersion(ctx: vscode.ExtensionContext): string {
  const pkg = (ctx as { extension?: { packageJSON?: { version?: unknown } } })
    .extension?.packageJSON;
  return typeof pkg?.version === 'string' ? pkg.version : '0.0.0';
}

/**
 * Serialise the read-modify-write on the archived-chat list. Two tabs can close
 * at almost the same moment, and the second writer must see the first one's
 * snapshot rather than a stale array copied before it landed.
 */
let sessionsWriteQueue: Promise<void> = Promise.resolve();
function queueSessionsWrite(task: () => Promise<void>): Promise<void> {
  const run = sessionsWriteQueue.then(task, task);
  sessionsWriteQueue = run.catch(() => undefined);
  return run;
}

/**
 * Move the pre-tab conversation off the legacy keys, once. The legacy keys
 * stay where they are as a recovery copy; nothing reads them after the marker
 * exists.
 *
 * Where it moves to depends on the host. A window with the activity-bar chat
 * puts it there, and deliberately NOT in the tab index: the index is the list
 * of editor tabs, and that chat is not one. A host without that view (Visual
 * Studio's single tool window) keeps the 0.27 behaviour — a "legacy" tab the
 * next `openChat` adopts — because the only surface it has is that window. A
 * window that already ran 0.27.0 keeps the legacy tab it made either way: the
 * marker stops this path, and moving it now would leave the serializer
 * restoring a duplicate.
 */
async function migrateChatKeys(
  ctx: vscode.ExtensionContext,
  tabsAvailable: boolean,
): Promise<void> {
  if (ctx.workspaceState.get<boolean>(TABS_MIGRATED_KEY, false)) {
    return;
  }
  const index = ctx.workspaceState.get<TabRecord[]>(TAB_INDEX_KEY, []);
  if (index.length === 0) {
    const legacyLog = ctx.workspaceState.get<Entry[]>(LOG_KEY, []);
    const legacyTitle = ctx.workspaceState.get<string>(TITLE_KEY, '');
    const legacyMode = ctx.workspaceState.get<string>(MODE_KEY, 'edit');
    const hasMode = ctx.workspaceState.get<string>(MODE_KEY) !== undefined;
    if (legacyLog.length > 0 || legacyTitle.length > 0 || hasMode) {
      const id = tabsAvailable ? SIDE_ID : 'legacy';
      await ctx.workspaceState.update(tabLogKey(id), legacyLog);
      await ctx.workspaceState.update(tabTitleKey(id), legacyTitle);
      await ctx.workspaceState.update(tabModeKey(id), legacyMode);
      if (!tabsAvailable) {
        await ctx.workspaceState.update(TAB_INDEX_KEY, [
          { id, createdAt: Date.now() },
        ]);
      }
    }
  }
  await ctx.workspaceState.update(TABS_MIGRATED_KEY, true);
}

interface StoredChat {
  id: string;
  title: string;
  ts: string;
  log: Entry[];
  /**
   * 2026-12-18: the conversation's last measured context, so reopening it from
   * History restores the context ring and its popover instead of "unknown".
   */
  context?: ContextSnapshot;
  /** 2026-12-19: this chat's Plato Memory mode; absent means Short notes. */
  memoryMode?: MemoryMode;
}

/**
 * 2026-12-19: what the context ring remembers across reloads. The ring total
 * is NOT stored: it is recomputed from the log and these measured inputs, so a
 * stale stored total is ignored. `overhead` is the last measured fixed prompt
 * overhead (base system prompt + offered tool definitions); `lastInputTokens`
 * is the provider-reported count of the last request; `lastRunPeak` is the
 * highest live working context the last run reached (never part of the ring).
 */
interface ContextSnapshot {
  overhead?: number;
  basePrompt?: number;
  toolDefs?: number;
  maxContext: number | null;
  lastInputTokens?: number;
  lastRunPeak?: number;
}

interface ContextFields {
  total: number;
  overhead: number;
  basePrompt: number;
  toolDefs: number;
  receipts: number;
  user: number;
  assistant: number;
  summary: number;
  maxContext: number | null;
  threshold: number;
  lastInputTokens: number | null;
  peak: number | null;
  running: boolean;
}

function finiteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
}

/**
 * Read a stored snapshot, keeping only the fields that measurement still
 * supplies and ignoring any stale stored total/breakdown from the old shape.
 */
function normalizeSnapshot(raw: unknown): ContextSnapshot | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const overhead = finiteNum(r['overhead']);
  const basePrompt = finiteNum(r['basePrompt']);
  const toolDefs = finiteNum(r['toolDefs']);
  const lastInputTokens = finiteNum(r['lastInputTokens']);
  const lastRunPeak = finiteNum(r['lastRunPeak']);
  let maxContext: number | null = null;
  if (typeof r['maxContext'] === 'number' && Number.isFinite(r['maxContext']) && r['maxContext'] > 0) {
    maxContext = r['maxContext'];
  }
  return {
    ...(overhead !== undefined ? { overhead } : {}),
    ...(basePrompt !== undefined ? { basePrompt } : {}),
    ...(toolDefs !== undefined ? { toolDefs } : {}),
    maxContext,
    ...(lastInputTokens !== undefined ? { lastInputTokens } : {}),
    ...(lastRunPeak !== undefined ? { lastRunPeak } : {}),
  };
}

/**
 * A cheap fingerprint of the last log row. The archive's "nothing new" guard
 * uses it beside the length, because a log held at its cap can gain a row and
 * lose one in the same push, leaving the length unchanged while the content is
 * not. Both sides are plain JSON values, so this compares equal after a reload.
 */
function tailOf(log: Entry[]): string {
  const e = log[log.length - 1];
  if (e === undefined) return '';
  const text = 'text' in e && typeof e.text === 'string' ? e.text : '';
  const cls = 'cls' in e && typeof e.cls === 'string' ? e.cls : '';
  const t = 't' in e && typeof e.t === 'number' ? e.t : '';
  return [e.k, cls, t, text].join('\u0000');
}

/**
 * Attachments (2026-11-30): how many of the NEWEST images a later turn replays
 * as bytes. One constant, one home. Older images stay in their turn as a text
 * placeholder, so the model knows they existed and the turn's words are
 * unchanged. Five keeps the provider's prompt-cache prefix stable across a
 * normal conversation at the price of one screenshot's tokens apiece.
 */
const IMAGE_REPLAY_MAX = 5;

/** Limits (2026-11-30): the newest ONE PDF replays; an older one is a note. */
const PDF_REPLAY_MAX = 1;

/** The page's view of an attachment list — no bodies, no digests. */
function shownAttOf(
  attach: readonly string[],
  images: readonly string[],
  pdfs: readonly string[] = [],
): ShownAtt[] {
  const one = (path: string, kind: 'image' | 'pdf' | 'text'): ShownAtt => {
    const t = attachmentTarget(path);
    // `attachmentTarget` refuses a `..` escape; a stored path never is one, but
    // if it were, the path itself is the honest label.
    return { kind, path, name: 'error' in t ? path : t.name };
  };
  return [
    ...images.map((p) => one(p, 'image')),
    ...pdfs.map((p) => one(p, 'pdf')),
    ...attach.map((p) => one(p, 'text')),
  ];
}

/** The display form of a stored attachment. */
function shownAtt(a: CarriedAtt): ShownAtt {
  return { kind: a.kind, path: a.path, name: a.name };
}

/**
 * Attachments (2026-11-30): the most a preview will inline as a data URI when
 * the webview cannot serve the file from a resource root. The same 512 KB the
 * Visual Studio shim already uses for a thumbnail; above it the preview shows
 * the name and size and no picture.
 */
const PREVIEW_INLINE_MAX = 512 * 1024;

/** The first few lines of a stored text body, bounded for a small popover. */
function firstLines(body: string, maxLines = 6, maxChars = 600): string {
  const lines = body.split(/\r?\n/);
  let head = lines.slice(0, maxLines).join('\n');
  if (head.length > maxChars) head = head.slice(0, maxChars).trimEnd() + '…';
  else if (lines.length > maxLines) head += '\n…';
  return head;
}

/**
 * D49bg: one question from `ask_user`, as the shell needs it — to draw the card
 * now, and to draw it AGAIN after a reload.
 *
 * `multiple` is here because a restored card that lost it would show circles
 * where the live card showed boxes, which silently changes what the user thinks
 * they may pick. The flag was already arriving at runtime; the type was just
 * narrower than the value, so the shell was the one place that could not see it.
 */
interface AskQuestion {
  question: string;
  header?: string;
  context?: string;
  options: string[];
  recommended?: string;
  multiple?: boolean;
}

/**
 * One attachment a user message carried, as the STORED conversation keeps it.
 *
 * An image is named by its path and a digest of its bytes — never the bytes
 * themselves, so no base64 reaches workspaceState, the transcript, a run record
 * or History (D49n). A text file keeps the exact body that was sent: a later
 * read could have drifted, and the user attached content, not a live pointer.
 *
 * `path` is workspace-relative or absolute, exactly as the attachment was
 * stored; `name` is what the bubble and the preview show.
 */
type CarriedAtt =
  | {
      kind: 'image';
      /**
       * The SOURCE path, as the person attached it — display and identity.
       * The same fact the terminal's row calls `sourcePath`; the stored copy
       * is `storedName`, below.
       */
      path: string;
      name: string;
      /**
       * The NORMALISED byte count — what the provider is sent — NOT the
       * file's size on disk. The same fact the terminal's row calls `bytes`;
       * the source file's own digest is `sourceSha256`, never its length.
       */
      size: number;
      mime: ImageMime;
      /** SHA-256 of the bytes sent — the stored copy's digest. */
      digest: string;
      /**
       * Image round (2026-12-01): the store copy a replay reads
       * (`<sha256>.<ext>` under `<home>/attachments/<project-key>`). Absent on
       * rows written before the store existed; those replay from the source.
       */
      storedName?: string;
      /** The source file's own digest, kept for diagnosis — never replayed. */
      sourceSha256?: string;
      /** The normalised pixel size, after orientation and resize. */
      width?: number;
      height?: number;
    }
  | { kind: 'pdf'; path: string; name: string; size: number; digest: string }
  | { kind: 'text'; path: string; name: string; body: string;
      /** 2026-12-01: the message's text budget cut this file. */
      cut?: 'partial' | 'omitted' };

/** What the PAGE sees: no body, no digest — only what a marker and a click need. */
type ShownAtt = { kind: 'image' | 'pdf' | 'text'; path: string; name: string };

/**
 * Persisted chat entries. The log lives in workspaceState (survives
 * window reloads and restarts); the webview renders whatever it is given.
 */
type Entry =
  /**
   * `from` is the relay tag: the name of the chat tab a message was sent from.
   * It is provenance for the reader, not text for the model — the model sees
   * the message as an ordinary turn from the person at this keyboard.
   */
  | { k: 'msg'; cls: string; who: string; text: string;
      /**
       * D49je: `cls: 'work'` is working notes — the model's narration from a
       * turn that also calls tools. It is TRANSCRIPT-ONLY: core's
       * `isMessageRow` accepts only `you`, `bot` and `in`, so the row stays in
       * the chat, the archive and History, and never reaches the model. The
       * view draws consecutive work rows as one collapsed block.
       */
      /**
       * 2026-12-08: on an `answer` row, the question the person answered.
       * `text` is the answer alone, and the view draws the question muted
       * above it. A row written before this field keeps the whole exchange in
       * `text`; the view falls back to that when `q` is absent. Never reaches
       * the model: every request path reads message rows only.
       */
      q?: string;
      /**
       * 2026-12-08: on an `answer` row, who asked. The group heading above a
       * run of answer rows reads "Your answers to <by>" — "Plato" today,
       * because the card says "Plato has a few questions" and the ask path
       * carries no other name yet. A row without this field defaults to Plato.
       */
      by?: string;
      /** 2026-12-07: quoted excerpts the message carried, kept apart from text. */
      quotes?: PendingQuote[];
      /**
       * 2026-12-02 (skills): a typed `/name args` row keeps the expanded body
       * in `text`, because that is what the model read and what later turns
       * replay; `display` is the line the person typed, and the transcript
       * shows that instead.
       */
      display?: string;
      from?: string; reply?: boolean;
      /**
       * Founder-directed (2026-12-01): a sent message's outcome, on `out` rows
       * only — `delivered`, `queued — it is busy`, or `failed`. Drawn under
       * the row, live and after a reload, so a send never looks like it never
       * happened.
       */
      state?: string;
      /** `out` rows only: a failed send is the one row that reads as bad. */
      bad?: boolean;
      /**
       * `out` rows only: the peer's session id. It is NOT drawn — the person
       * reads chat titles — but a bug report or a later reading can still tell
       * two same-named windows apart, and the page keeps it on the tooltip.
       */
      toId?: string;
      /** D49fj: when it was said, epoch ms. Absent on rows written before it. */
      t?: number;
      /**
       * Attachments (2026-11-30): what this message carried. Stored rows keep
       * paths, names, sizes, digests and text bodies only — never image bytes.
       * `historyFor` replays them into the request.
       */
      att?: CarriedAtt[] }
  /**
   * D49ag: `digest` is what the call WAS FOR (see `digestToolCall`), `ok`
   * whether it worked. Without them this row recorded only that something ran,
   * so a fold summarising the row could not say what the run had done — and
   * neither could the next run's model, whose memory is derived from this log.
   */
  | {
      k: 'tool';
      tool: string;
      phase: string;
      digest?: string;
      ok?: boolean;
      /** D49as: set only on phase 'refused' — which guard stopped the call. */
      reason?: RefusalReason;
      /**
       * 2026-12-18: why no approval card appeared — a session approval already
       * covered this call. Shown behind the row's "?" and carried through a
       * reload instead of repeating a notice line under every call.
       */
      approvalNote?: string;
      /** 2026-12-19: the provider's tool-use id; names a compaction boundary. */
      callId?: string;
      /** 2026-12-19: bounded post-scrub result excerpt carried in requests. */
      excerpt?: string;
    }
  /**
   * D49ba: `heading` and `allowAll` are the card's own words, built in core.
   * They travel with the row so a reloaded card reads the same as the live
   * one — and so nothing downstream has to compose copy from a tool name.
   */
  | { k: 'card-open'; tool: string; preview: string; heading?: string; allowAll?: string }
  /**
   * D49aw: a stuck run asked the user. Recorded so a reload rebuilds the card —
   * without this the question would vanish from the screen while the run was
   * still waiting for the answer, which is the "left hanging" case exactly. A
   * click on an old card is harmless: the host ignores an answer when nothing is
   * pending.
   */
  | ({ k: 'stuck-open' } & StuckCard)
  /**
   * D49ax: /undo found something it could put back and is asking. Recorded for
   * the same reason as the stuck card above — a reload must rebuild the question
   * rather than lose it. The plan itself is NOT stored: it must be recomputed
   * against the files as they are now, because the whole safety rule is that a
   * file changed since Plato wrote it is refused.
   */
  | ({ k: 'undo-open' } & UndoCard)
  /** D49ax: the undo ran and was reported. Closes the card on a reload too. */
  | { k: 'undo-done' }
  /**
   * D49jj: the former-default PLATO.md notice card. Recorded so a reload keeps
   * the notice and its offered Reset until it was answered.
   */
  | { k: 'prompt-copy-open'; which: 'project' | 'global'; text: string; editLabel?: string }
  | { k: 'prompt-copy-done' }
  /**
   * D49bc: a protected file Plato cannot mask is being offered in full. Recorded
   * for the same reason as the other two — the host is parked on the answer, so
   * a reload that lost the card would leave a run waiting for a click that can
   * no longer be made.
   */
  | ({ k: 'reveal-open' } & RevealCard)
  | { k: 'reveal-done' }
  /**
   * D49dk: the card that asks whether a path outside the project may be read
   * or written. Written to the log BEFORE the host waits, so a reload rebuilds
   * it exactly as the reveal card does.
   */
  | ({ k: 'outside-open' } & OutsidePathCard)
  | { k: 'outside-done' }
  /**
   * D49bg: the question card, recorded for exactly the reason the four cards
   * above are — the host is parked on the answer with nothing else able to
   * interrupt it, so a reload that lost the card would leave a run waiting for a
   * click that can no longer be made. It was the last parked card still missing
   * from this union.
   */
  | { k: 'question-open'; questions: AskQuestion[] }
  /** D49bg: the questions were answered or the run was cancelled — closes it. */
  | { k: 'question-done' }
  /**
   * D49cb: the model's mode request, recorded for the same reason as the five
   * cards above — the host is parked on the answer. The reason is stored here
   * because the card is rebuilt from this row; it is model prose, which the chat
   * log already holds for every reply, and it stays out of the transcript.
   */
  | { k: 'mode-open'; current: Mode; mode: Mode; reason: string }
  /** D49cb: answered, or the run was cancelled — closes the card on a reload. */
  | { k: 'mode-done' }
  | {
      k: 'card-done';
      title: string;
      preview: string;
      // D49fr: how the card was answered, and when. The view colours the mark
      // from this and draws the time; neither is parsed back out of the title.
      outcome?: 'allowed' | 'denied' | 'session' | 'cancelled';
      t?: number;
    }
  /** D44d: the model's memory boundary — a fold replaced older turns with this. */
  | {
      k: 'compact';
      text: string;
      /**
       * 2026-12-19: written by a Full results raw-history fold. It is a
       * boundary for raw replay only, never for the short row log, so a
       * Full -> Short switch removes it before the next short request.
       */
      rawFold?: boolean;
    }
  /**
   * D49ah: the agent's plan, as it stood at that moment in the run. A row rather
   * than a floating panel because the transcript is already the record of what
   * happened in order — a run that replans three times should show three plans,
   * and a reload should rebuild the last one from the log rather than from
   * memory the shell does not keep.
   */
  | { k: 'todo'; todos: TodoItem[] }
  /**
   * D49aa: the display cap dropped rows. The transcript may be bounded; it may
   * not lose a row without saying so. `lostSummary` is true when the cap took
   * the summary itself, which is the model's memory and not just the display.
   *
   * D49aa amended: `tools` and `messages` say WHICH KIND went, so the note can
   * tell "12 tool calls" from "3 earlier messages" instead of calling both
   * "entries". They are absent on a note written before this change, which
   * keeps the generic wording honest for old transcripts.
   */
  | {
      k: 'trim';
      dropped: number;
      lostSummary: boolean;
      tools?: number;
      messages?: number;
      /** 2026-12-19: rows the next request still carried were removed too. */
      lostRetained?: boolean;
    };

/** D44a: per-run context attachments add to a run. */
interface RunCtx {
  /** Root-relative pending attachment paths; content is read at run start. */
  attach?: string[];
  /** 2026-12-07: editor selections, already captured, sent as text blocks. */
  selections?: PendingSelection[];
  /** D49o: root-relative image paths, read as BYTES at run start. */
  images?: string[];
  /** Limits (2026-11-30): attached PDFs, read as bytes at run start. */
  pdfs?: string[];
  /**
   * Attachments (2026-11-30): the log row this message wrote. The run records
   * on it exactly what it read — the text bodies it sent and the image digests
   * — so the stored conversation can replay them on a later turn.
   */
  row?: Entry;
  /**
   * D49cq (amended): `'session'` when another session sent this task, `'reply'`
   * when the task was itself an answer. A session run may answer its sender
   * once; a reply run may not send at all. Core enforces both; this says which
   * run it is, and `originFrom` says who sent it.
   */
  origin?: 'user' | 'session' | 'reply';
  /** D49cq: the session that sent this task — the only one a reply may address. */
  originFrom?: { id: string; name: string };
  /**
   * D49cq: what the registry's summary says about this task. A session-origin
   * task carries the provenance header, and a peer should not read that back.
   */
  summary?: string;
  /**
   * 2026-12-02 (skills): the skill the person typed, `/name args`. It counts
   * toward the run cap (S-C6.3) and blocks a duplicate load in the first turn
   * (S-C6.1); `task` is already the expanded body.
   */
  skill?: { name: string; args: string };
  /**
   * Box 2 (2026-12-03): the typed path's runtime, created before the body
   * expanded so an approved grant covers the skill's own commands. The run
   * reuses it instead of starting a second set of counters.
   */
  skillRuntime?: SkillRuntime;
}

/**
 * What a failed send says to the person, in words.
 *
 * The model already got its own wording from the loop's tool result. This is
 * the reader's sentence: no code, no tool name — what happened, and the detail
 * the refusal carried when there is one.
 */
function relayFailure(res: Extract<SendOutcome, { ok: false }>, asked: string): string {
  const to = asked.trim();
  switch (res.reason) {
    case 'unknown':
      return `no live session matches "${to}"`;
    case 'ambiguous':
      return res.detail === undefined
        ? `more than one session matches "${to}"`
        : `more than one session matches "${to}": ${res.detail}`;
    case 'self':
      return 'that is this session';
    case 'closed':
      return 'that session is no longer running';
    case 'empty':
      return 'the message is empty';
    case 'too-long':
      return 'the message is too long';
    case 'not-accepting':
      return res.detail === undefined
        ? 'it refused the message'
        : `it refused the message: ${res.detail}`;
    case 'error':
      return res.detail === undefined
        ? 'the message could not be sent'
        : `the message could not be sent: ${res.detail}`;
  }
}

/** What a host needs from the window that owns it. */
interface ChatHostOptions {
  /** The name this tab shows until a conversation title exists. */
  displayName?: string;
  /** "New Chat" from inside the shell: open another tab. */
  newTab?: () => void;
  /** D49cq: what this window can do. */
  capabilities: ChatCaps;
}

/**
 * Office guard (2026-12-02): core's sentence for a Word, Excel, PowerPoint or
 * OpenDocument container, or null when the bytes are not one. Only the
 * signature bytes are read — the file is never decoded as text. Shared by the
 * attach path and the editor-selection command.
 */
async function officeRefusalAt(
  abs: string,
  name: string,
): Promise<string | null> {
  let fh: Awaited<ReturnType<typeof open>> | null = null;
  try {
    fh = await open(abs, 'r');
    const head = Buffer.alloc(8);
    const { bytesRead } = await fh.read(head, 0, head.length, 0);
    return officeRefusalReason(head.subarray(0, bytesRead), name);
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

class ChatHost {
  // D49ak: `edit` is the default — it replaced `act`, and it is the middle of
  // the three modes (plan looks, edit asks, auto does not).
  //
  // D49bj: a default only until the constructor reads the stored one back. The
  // mode is the user's own setting, and losing it on a reload is what the model
  // picker's own decision (D49x) already refused to accept for the model.
  private mode: Mode = 'edit';
  private readonly sessionWrites = new Set<string>();
  /** 2026-12-11: a session-change poll for Copilot's models is in flight. */
  private copilotWaiting = false;
  /**
   * 2026-12-11 (order beats priority): one monotonic counter stamps the events
   * that settle the Copilot card. A sign-out is only the truth until something
   * NEWER says otherwise — a model listing or a signed-in session. The session
   * lookup alone never decides, because it lags in both directions.
   */
  private copilotSeq = 0;
  private copilotModelsAt = 0;
  private copilotRemovalAt = 0;
  private copilotSignedInAt = 0;
  /**
   * 2026-12-11 (founder): a sign-in attempt is in flight. While true the card
   * never renders Signed out — the browser is open, and the state before the
   * click is not the state now.
   */
  private copilotSigningIn = false;
  /**
   * 2026-12-15: the validation pass in flight, if any. Opening Settings again
   * while a slow pass runs awaits the same pass instead of starting a second
   * set of probes.
   */
  private copilotValidation: Promise<void> | undefined;
  private readonly sessionApprovals = new Set<string>();
  /**
   * 2026-12-18: the approval explanation for the call in flight when a
   * session approval answered it without a card. Cleared when a new call is
   * requested or a real card is answered; attached to the ended tool event so
   * the row can say why there was no card.
   */
  private pendingApprovalNote: string | null = null;
  /**
   * 2026-12-18: start the page-heartbeat diagnostic for a run. The page beats
   * every 2 s while busy; if none arrives for more than 6 s the extension log
   * receives one warning for that gap (repeated gaps warn again). Cheap: one
   * timer that lives only while a run is active.
   */
  private startHeartbeatWatch(): void {
    this.lastPageHeartbeat = Date.now();
    this.heartbeatWarned = false;
    if (this.heartbeatWatch !== undefined) return;
    this.heartbeatWatch = setInterval(() => {
      if (!this.running) return;
      const age = Date.now() - this.lastPageHeartbeat;
      if (age > 6000 && !this.heartbeatWarned) {
        this.heartbeatWarned = true;
        console.warn(
          `[plato] the chat page sent no heartbeat for ${Math.round(age / 1000)}s while a run was active`,
        );
      }
    }, 2000);
  }

  private stopHeartbeatWatch(): void {
    if (this.heartbeatWatch !== undefined) {
      clearInterval(this.heartbeatWatch);
      this.heartbeatWatch = undefined;
    }
    this.heartbeatWarned = false;
  }
  /**
   * 2026-12-19: the conversation's measured inputs, restored on reload and
   * saved with History; the retained ring itself is recomputed from the log.
   */
  private contextSnapshot: ContextSnapshot | null = null;
  /** Highest live working context of the current run; reset at run start. */
  private runPeak = 0;
  /** True before this run's first context event has measured its overhead. */
  private runFirstContext = true;
  /** Last in-run compaction, applied to the log at run end (or previewed). */
  private pendingCompaction: {
    summary: string;
    boundary: CompactionBoundary;
  } | null = null;
  /** The opening task row and history rows the run's log indexes refer to. */
  private runTaskRow: Entry | undefined;
  private runHistoryRows: Entry[] | undefined;
  /** A run compacted in-flight; post-run auto-fold is skipped for it. */
  private runCompacted = false;
  /**
   * 2026-12-19: Plato Memory per chat. `rawHistory` holds exact canonical
   * messages for Full results, persisted separately from the row log; the mode
   * change made during a run waits in `pendingMemoryMode` until it ends.
   */
  private memoryMode: MemoryMode = 'short';
  private rawHistory: CanonicalMessage[] | undefined;
  private pendingMemoryMode: MemoryMode | null = null;
  /** The mode the active run started with (a queued switch waits for it). */
  private runMemoryMode: MemoryMode = 'short';
  /** Capped full-mode retained total measured from live run context events. */
  private runFullRetained: number | null = null;
  /** Full-mode overflow notice measured during the live run, or null. */
  private liveOverflow: string | null = null;
  /** A mode-switch notice held until after the run's done line is posted. */
  private heldMemoryNotice: string | null = null;
  /**
   * 2026-12-18: the page's last heartbeat while a run is busy, and the watch
   * that logs a missing beat as a diagnostic.
   */
  private lastPageHeartbeat = 0;
  private heartbeatWarned = false;
  private heartbeatWatch: ReturnType<typeof setInterval> | undefined;
  /**
   * D49bc: protected files the user chose to show IN FULL this session.
   *
   * Session state, like the two sets above, and for the same reason: the answer
   * `Show it this session` is a session-long decision, and asking again on the
   * next read would be the nuisance this whole decision exists to remove. It
   * dies with the panel, so the next session asks once more.
   */
  private readonly revealedPaths = new Set<string>();
  private controller = new RunController();
  private pendingApproval: PendingResolve | null = null;
  /**
   * D49ih: a notification was shown for the card now pending. One per
   * pending card; cleared when the card is answered or released.
   */
  private attentionShown = false;
  /**
   * D49iw (founder 2026-12-30): the protected-files notice has been shown in
   * this conversation. Runs after the first pass announce=false to core — the
   * vault is still seeded every run, only the announcement stops. Cleared when
   * a fresh conversation begins (discardCurrentChat).
   */
  private protectedNoticeShown = false;
  /** D49jj: the read-only Worker prompt view is open in this page. */
  private promptViewOpen = false;
  /**
   * D49cg: the open card's own words, kept so its CLOSE can be written into the
   * log. A `card-open` row with no record of how the card ended is what made a
   * spent card look live when the log was replayed after a fold.
   */
  private pendingApprovalCard: { heading: string; preview: string } | null =
    null;
  /** D49bc: the run is parked on a reveal card until this is answered. */
  private pendingReveal: PendingResolve | null = null;
  /**
   * D49dk: is Plato waiting on the outside-path card? A fix for the live run.
   */
  private pendingOutsideRead:
    | ((v: 'once' | 'session' | 'deny') => void)
    | null = null;
  /**
   * D49dk: the user allowed every outside path for THIS chat. Nothing is
   * written to a setting, and a new chat starts with it false.
   */
  private outsideSession = false;
  /**
   * 2026-12-02 (skills): the imported catalog, read once at activation and
   * refreshed after every answer. `skillsReady` resolves when the first load
   * has finished, so the menu and the card never race it.
   */
  private skillsState: { input: SkillLoaderInput; catalog: SkillCatalog } | undefined;
  private readonly skillsReady: Promise<void>;
  /** The source question this launch is showing, until it is answered. */
  private skillsOffer: SourceView | null = null;
  /**
   * 2026-12-02: the offer is recorded in the ledger only once the card has
   * actually been posted. A panel that closes before drawing leaves the source
   * unanswered with no `offeredAt`, so the next launch asks again (S-H2).
   */
  private skillsOfferRecorded = false;
  /** The in-flight ledger write, so an answer cannot race it. */
  private skillsOfferRecord: Promise<void> | null = null;
  /** True once the page has asked for the log; the card waits for it. */
  private pageReady = false;
  /**
   * 2026-12-07: host-initiated page messages that arrived before the page said
   * ready — the editor-selection chip, today. Posting earlier races page load
   * and the message is dropped (see the ready handler); the restore re-renders
   * the transcript, so the flush must also come after it.
   */
  private heldChipPosts: Record<string, unknown>[] = [];
  /** The `/skills` page as the webview holds it, so an answer can be matched. */
  private skillsPageOpen: SkillsPage | null = null;
  /** Whether the page was open when the panel last drew it; a reload reopens it. */
  private skillsPageWanted = false;
  /**
   * Box 2 (2026-12-03): the conversation's `allowed-tools` grants. In memory,
   * per conversation, never saved — a reload keeps them because the host
   * outlives the page, and New Chat, an opened conversation and a closed panel
   * drop them.
   */
  private grantStore: SkillGrantStore = createSkillGrantStore();
  /** The grant card the run is parked on, so a reload can post it again. */
  private pendingGrant: {
    resolve: (answer: SkillGrantAnswer) => void;
    card: { skill: string; patterns: string[]; wholeShell: boolean };
  } | null = null;
  /**
   * Box 3 (2026-12-04): the conversation's hook consents. In memory, per
   * conversation, never saved; `/new`, `/resume` and a closed panel drop them,
   * and a changed command set no longer matches its stored hash.
   */
  private hookStore: SkillHookConsentStore = createSkillHookConsentStore();
  /** The consent card the skill load is parked on, so a reload re-posts it. */
  private pendingHooks: {
    resolve: (answer: HookConsentAnswer) => void;
    card: { skill: string; lines: string[] };
  } | null = null;
  /** The active run's hook runtime, for the /skills Stop action. */
  private currentHookRuntime: HookRuntime | null = null;
  /** The active run's skill runtime; entering edit asks its pending grants. */
  private currentSkillRuntime: SkillRuntime | null = null;
  /**
   * D49dl: the idle clock. One per chat; every condition is re-read when it
   * fires, so turning the setting off (or a newer message) means the pending
   * fold does nothing.
   */
  private readonly idleFold = new IdleFold({
    enabled: () => this.compactionState().idle,
    tokens: () => this.retainedNow().total,
    busy: () =>
      this.running ||
      this.folding ||
      this.pendingApproval !== null ||
      this.pendingQuestion !== null ||
      this.pendingStuck !== null,
    fold: async () => {
      const targets = await this.resolveTurnTargets();
      if (targets === null) return;
      this.folding = true;
      try {
        await this.foldTail(
          targets.conn,
          targets.apiKey,
          targets.ref,
          'idle',
        );
      } finally {
        this.folding = false;
      }
    },
  });
  private pendingQuestion: ((answers: string[]) => void) | null = null;
  /**
   * D49aq: how many questions the open card is asking, so cancelling it can
   * resolve with one answer per question rather than a short array the loop
   * would pad with `undefined`.
   */
  private pendingQuestionCount = 0;
  /**
   * D49bg: the questions the open card is asking, kept so the answer can be
   * written into the log as the exchange it was. The count above is not enough —
   * a row saying the user answered cannot say WHAT they answered.
   */
  private openQuestions: AskQuestion[] = [];
  /**
   * D49aw: the stuck card's answer. Cancel must resolve this too — a run waiting
   * on the card is waiting with nothing else able to interrupt it, which is the
   * same trap `pendingQuestion` fell into (D49aq).
   */
  private pendingStuck:
    | ((a: { action: 'continue' | 'stop'; guidance?: string }) => void)
    | null = null;
  /**
   * D49aq: the current run's bus, so an approval path can say on the record
   * what it did with an ask — a card drawn or a session memory answering. Only
   * the HOST knows which, and the loop's `approval-requested` says neither.
   * Null outside a run, which is also when there is no ask to report.
   */
  private runBus: AgentBus | null = null;
  /**
   * D49bj: the live run's id, so a mode switch made mid-run can be filed against
   * it. The loop mints the id, so this only exists between `run-started` and the
   * end of the run — empty string outside one, which is exactly when there is no
   * record to write to.
   */
  private currentRunId = '';
  /**
   * D49ca: mode switches made while no run was live, waiting for the next run
   * to name. A transcript is per run and is opened by `run-started`, so there
   * is no file to write to at the moment of the click — but the next record
   * must still say the mode changed, and when.
   */
  private pendingModeChanges: { from: Mode; to: Mode; at: string; via: 'picker' | 'request' }[] = [];
  /**
   * D49cb: the mode card's answer. The loop awaits it through `requestMode`;
   * null means no card is open. Cancel resolves it FALSE — the safe answer, the
   * same rule every parked card follows.
   */
  private pendingModeRequest: ((allow: boolean) => void) | null = null;
  /**
   * D49cb: how many times the model has asked this run. A deny is an answer,
   * and asking again with a new sentence is how a model gets around the
   * repetition bound — a small cap ends it without counting anything the user
   * did. The card is still the gate; this only stops a nag.
   */
  private modeRequestsThisRun = 0;
  private replyBuffer = '';
  /**
   * D49j: the current turn's text as it arrives, and the pending throttle
   * timer. This is a PREVIEW, never a source of truth — a committed block
   * supersedes it. It exists only so the reply can be shown while it is
   * written instead of after the whole turn lands.
   */
  private streamPreview = '';
  private streamTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  /** D49bn: the panel was closed. Nothing may start after this. */
  private disposed = false;
  /** D49bn: the live run, so `dispose()` can wait for it to unwind. */
  private runPromise: Promise<void> | null = null;
  /**
   * D49bm: the difference between "the user asked to pause" and "the run is
   * parked". `pause()` only records the request — the loop may never reach a
   * gate, because a turn that returns no tool calls ends the run — so the two
   * are genuinely different states and the button must not conflate them.
   */
  private pauseRequested = false;
  /** D49bm: whether the run parked at least once, for the closing line. */
  private pauseEverParked = false;
  /**
   * D49bm: a control asked for before the run was under way.
   *
   * The run controls are in the VIEW's gift — they appear the instant `ask` is
   * posted — but the host spends real time getting to `running = true`: it reads
   * the key, fills the model pool and starts MCP servers, the last of which can
   * take twenty seconds. A click in that window used to be dropped in silence,
   * which is the same class of defect as the button that lied — the user asked,
   * and nothing anywhere said the ask was never heard. Held here and applied the
   * moment the run exists.
   *
   * Cancel matters most: losing it means Plato starts the run the user just
   * asked it to stop.
   */
  private pendingPause = false;
  private pendingCancel = false;
  /**
   * The quiet page refresh could not ask (offline, refused, no answer), so the
   * host never learned what these connections' models can hold. That is NOT the
   * same fact as a provider that answered with no window: the Settings list
   * says "could not check" for these and "context unknown" only for the latter.
   * A successful check removes the connection again.
   */
  private poolCheckErrors = new Set<string>();
  /**
   * D49bo: messages to send as the next task, in order. Deliberately in memory
   * only: a reload kills the run too, and a restored non-empty queue would
   * either sit there forever or start a run nobody asked for the moment the
   * panel opened.
   *
   * Attachments (2026-11-30): a queued message carries the attachments that
   * were pending when it was queued, in the same two forms a send uses.
   */
  private queue: {
    text: string;
    attach: string[];
    selections: PendingSelection[];
    images: string[];
    pdfs: string[];
  }[] = [];
  /**
   * D49bo: set when a run ended for a reason that must not hand the queue on —
   * a cancel, a stuck run, or a failure. It stays set until the user asks for
   * the queue to continue, so one cancel cannot be quietly undone.
   */
  private queueHeld = false;
  /**
   * D49bo: true from the moment a run is STARTED until it has fully unwound.
   *
   * **`running` is not this flag, and using it as one was a real defect.**
   * `running` is set only once the host has finished preparing — reading the key,
   * filling the model pool, starting MCP servers, the last of which allows twenty
   * seconds — and anything that may start a run has to refuse for that whole
   * span. It did not: a `/queue` arriving in that window found `running` false,
   * drained the queue, and started a **second run alongside the one still being
   * prepared**. The two then shared one controller, one webview and one runs
   * directory, and the queued task raced the real one to the wire. Caught by
   * real-model case 30 as **1 failure in 10** — the queued run's transcript
   * carried the EARLIER timestamp and the run took two minutes instead of forty
   * seconds — and diagnosed from that evidence rather than by guessing, which is
   * the whole reason the diagnostic below exists.
   */
  private runInFlight = false;
  /**
   * D49bo: how the last run ended, or null when it failed or never reached its
   * result. Read by the queue's advance, which runs after the run has unwound and
   * so cannot see the local that held it.
   */
  private lastRunEnd: RunEndReason | null = null;
  private modelOverride: string | null = null;
  // D49aa: not readonly — a fold REPLACES the array with one that keeps every
  // row plus the summary, which is clearer than splicing a new list into the old.
  private log: Entry[];
  /** D40: model-generated (or user-renamed) conversation title. */
  private chatTitle: string;
  /** D40: once the user renames, the generator never overwrites. */
  private titleManuallySet = false;
  /** D41: a title call is in flight — don't double-fire. */
  private titleInFlight = false;
  /** The stored chat this tab was resumed from; '' when it never was. */
  private linkedChatId = '';
  /** D44a: root-relative paths awaiting send; host-authoritative. */
  private pendingAttachments: string[] = [];
  /**
   * 2026-12-09: called on every page message except the load handshake. The
   * window uses it to tell which surface the person last worked in; a page
   * message is proof of use, where focus alone is not.
   */
  onPageMessage: (() => void) | null = null;
  /**
   * 2026-12-07: editor selections awaiting send, with their captured text.
   * Kept apart from whole-file paths because a selection has a range and a
   * snapshot, and because two selections may name the same file.
   */
  private pendingSelections: PendingSelection[] = [];
  /** D49o: attached images, kept apart from text so they never enter the task. */
  private pendingImages: string[] = [];
  /**
   * Image round (2026-12-01): what each pending image became in the attachment
   * store, keyed by the source path the chip and the row use. The send and the
   * replay read the store copy; the source path is display only.
   */
  private pendingImageStore = new Map<
    string,
    { stored: StoredImage; sourceSha256: string }
  >();
  /** Limits (2026-11-30): attached PDFs, sent natively as documents. */
  private pendingPdfs: string[] = [];
  /** D44c: /history-imported conversation awaiting the next run. */
  private pendingHistory: { title: string; text: string } | null = null;
  /** D44d: a cross-message fold (summary call + log rewrite) is in flight. */
  private folding = false;
  /** D47: watchers on the ~/.plato config files (armed once Settings opens). */
  private homeWatchers: vscode.FileSystemWatcher[] = [];
  /** D47: ms of the last home-file write — swallows our own watcher echoes. */
  private lastHomeWrite = 0;
  /**
   * D49bt: what each MCP server did on the LAST run, so Settings can report it
   * without spawning anything. MCP servers live only for the length of a run —
   * built at the top of `run()` and stopped in its `finally` — so between runs
   * there is no live state to read, and this map is the whole of what the panel
   * is entitled to claim. A server absent from it has not run yet.
   */
  private mcpLastRun = new Map<string, { tools: number; error: string }>();
  /**
   * D49av: the editor's own view of the files Plato writes. One per chat panel,
   * because it remembers which files a language server has ever reported on —
   * "nobody has looked" is not "nothing is wrong", and only a subscription that
   * outlives a single run can tell them apart.
   */
  private readonly editorDiag = new EditorDiagnostics(() => {
    // D49av: after a file has been shown to wake a language server, the
    // conversation goes back in front. Naming it is what makes that reliable —
    // closing the tab we opened was not, and a backgrounded chat is a chat the
    // user (and the field harness) can no longer reach.
    this.panel.reveal(true);
  });
  /** D49av: what was known before the write in flight — see `onToolEvent`. */
  private pendingDiag: DiagSnapshot | null = null;
  /**
   * D49fg: when the call in flight started, in epoch milliseconds, or 0 when
   * no call is running. One slot is enough for the same reason `pendingDiag`
   * has one: the loop runs tools strictly one at a time, `allowed` then
   * `done` per call, in order.
   */
  private toolStart = 0;
  /**
   * D49cq: this chat's own live-session endpoint. One per ChatHost, so a
   * message for this conversation reaches THIS panel's run, never whichever
   * panel happened to be created last. Absent when the registry could not be
   * created; the two session tools then refuse and say so.
   */
  private live: LiveSession | undefined;
  /** D49cq: the task the registry's summary describes — never the header. */
  private lastTask = '';
  /** D49cq: messages from other sessions waiting behind a run. */
  private readonly pendingInbound: { message: InboundMessage; row: Entry }[] = [];

  constructor(
    private readonly panel: ChatSurface,
    private readonly ctx: vscode.ExtensionContext,
    private readonly tabId: string,
    private readonly opts: ChatHostOptions,
  ) {
    this.log = ctx.workspaceState.get<Entry[]>(tabLogKey(tabId), []);
    // D40: the conversation title survives reloads with the log.
    this.chatTitle = ctx.workspaceState.get<string>(tabTitleKey(tabId), '');
    // The link survives a reload too, which is what stops a restored
    // conversation from archiving itself as a second History entry on close.
    this.linkedChatId = ctx.workspaceState.get<string>(tabChatIdKey(tabId), '');
    // A keepState close can leave the tab's own title empty when the archived
    // History row holds only the fallback title (the first user message).
    // Adopt the linked row's title so the restored header agrees with History.
    if (this.chatTitle === '' && this.linkedChatId !== '') {
      const linked = this.sessions().find((s) => s.id === this.linkedChatId);
      if (linked !== undefined && linked.title !== '') {
        this.chatTitle = linked.title;
      }
    }
    this.contextSnapshot = normalizeSnapshot(
      ctx.workspaceState.get<unknown>(tabContextKey(tabId), null),
    );
    // 2026-12-19: this chat's Plato Memory mode. Legacy chats (a stored log,
    // title or link) without the key stay Short notes; a brand-new tab takes
    // the Setting default. The key is persisted so a later Setting change
    // cannot move this chat.
    const storedMemory = ctx.workspaceState.get<unknown>(
      tabMemoryModeKey(tabId),
      undefined,
    );
    const hasConversation =
      this.log.length > 0 || this.chatTitle !== '' || this.linkedChatId !== '';
    if (storedMemory === 'short' || storedMemory === 'full') {
      this.memoryMode = storedMemory;
    } else {
      this.memoryMode = hasConversation ? 'short' : this.defaultMemoryMode();
      void ctx.workspaceState.update(tabMemoryModeKey(tabId), this.memoryMode);
    }
    const rawKey = this.rawStoreKey();
    const storedRaw = ctx.workspaceState.get<unknown>(rawKey, undefined);
    const parsedRaw = rawHistoryForMode(
      this.memoryMode,
      parseRawHistory(storedRaw),
    );
    if (parsedRaw !== undefined) {
      this.rawHistory = [...parsedRaw];
    } else {
      // Short notes ignores and strips stale raw history from any place.
      if (storedRaw !== undefined) {
        void ctx.workspaceState.update(rawKey, undefined);
      }
      if (this.memoryMode === 'short' && this.linkedChatId !== '') {
        void ctx.workspaceState.update(chatRawKey(this.linkedChatId), undefined);
      }
    }
    // 2026-12-19: a Short chat must never keep a Full-only raw-fold summary
    // boundary in its loaded log (for example after a crash mid-switch). Strip
    // it and persist the clean log before any short request can use it.
    if (this.memoryMode === 'short') void this.removeRawFoldRows();
    // The `/skills` page survives a reload as an intent: the page itself is
    // rebuilt from a fresh catalog, so the rows cannot be stale.
    this.skillsPageWanted = ctx.workspaceState.get<boolean>(tabSkillsPageKey(tabId), false) === true;
    // D49bj: and the mode survives them too. Validated on the way in because
    // this value comes off disk — the picker is the only writer and offers only
    // the three, but a stored file is a boundary, and an unrecognised value
    // would otherwise reach the permission table and deny every tool.
    const storedMode = ctx.workspaceState.get<string>(tabModeKey(tabId), 'edit');
    this.mode = MODES.find((m) => m === storedMode) ?? 'edit';
    // The model is snapshotted per tab. The picker still writes the global
    // setting, so the NEXT tab inherits the choice, but a pick in one tab can
    // no longer move a conversation that is already open.
    this.modelOverride = vscode.workspace
      .getConfiguration('plato')
      .get<string>('model', 'anthropic:claude-sonnet-4-5');
    this.applyPanelTitle();
    // 2026-12-11: a GitHub sign-in that lands while Settings is open must move
    // the Copilot card. This event is the trigger the browser flow cannot give
    // the page; without it the card stayed "signed out" over a real session.
    const authApi = (vscode as { authentication?: typeof vscode.authentication })
      .authentication;
    if (
      authApi !== undefined &&
      typeof authApi.onDidChangeSessions === 'function'
    ) {
      ctx.subscriptions.push(
        authApi.onDidChangeSessions((e) => {
          if (e.provider.id !== 'github') return;
          // ORDER, not priority (2026-12-11). This REPLACES the earlier "an
          // absent session beats models" rule: both reads lag, so neither may
          // be trusted against the other's clock; only event order decides.
          //
          // The public event carries ONLY the provider — the 1.150 typings and
          // the runtime both agree (ExtHostAuthentication fires `{provider}`),
          // so the direction is read from the session AT the event: absent is
          // the removal marker; present is the sign-in marker.
          void (async () => {
            const session = await copilotGithubSession();
            if (session.state === 'absent') {
              this.copilotRemovalAt = ++this.copilotSeq;
            } else if (session.state === 'present') {
              this.copilotSignedInAt = ++this.copilotSeq;
              // The browser flow has landed: the wait below becomes the card,
              // so the signing-in state ends here (2026-12-11).
              this.copilotSigningIn = false;
            }
            await this.onGithubSessionChange();
          })();
        }),
      );
    }
    // 2026-12-11 (Windows): the model switchboard event is the NORMAL path —
    // the moment Copilot registers its models the card moves, with no poll and
    // no click. The 30 s poll stays as a brake only.
    const modelsChanged = onCopilotModelsChanged(() => {
      this.copilotWaiting = false;
      void (async () => {
        // A model event is a LISTING only when a session is there to serve it;
        // a stale re-announcement after a sign-out must not undo the sign-out.
        if ((await copilotGithubSession()).state !== 'absent') {
          this.noteCopilotModels();
        }
        // Step 5 (2026-12-11): a model that becomes internal after an update
        // is caught here, once and cheaply, for the choice Plato would use.
        await this.validateCopilotModels();
        void this.sendSettings();
      })();
    });
    if (modelsChanged !== undefined) ctx.subscriptions.push(modelsChanged);
    this.panel.webview.onDidReceiveMessage(
      async (m: { type?: string; [k: string]: unknown }) => {
        // 2026-12-09: the window's targeting signal. Anything the page posts
        // after its load handshake means the person did something here.
        if (m.type !== 'ready' && m.type !== 'hb') this.onPageMessage?.();
        // 2026-12-18: the page's liveness beat while a run is busy. Recorded
        // here; the watchdog in run() warns if beats stop during a run.
        if (m.type === 'hb') {
          this.lastPageHeartbeat = Date.now();
          this.heartbeatWarned = false;
          return;
        }
        if (m.type === 'mode' && typeof m.value === 'string') {
          // D49bj validated the STORED value because it comes off disk. This
          // message is the other boundary that reaches the permission table, and
          // an unrecognised value falls through `decide` as `auto` — a
          // permission it never earned. Accept only the three the picker offers.
          const next = MODES.find((x) => x === m.value);
          if (next === undefined) return;
          await this.applyMode(next, 'picker');
          return;
        }
        // D49cb: the answer to the model's mode request. Only `true` approves,
        // so a malformed message can never switch the permission table.
        if (m.type === 'mode-request-answer') {
          const resolve = this.pendingModeRequest;
          this.pendingModeRequest = null;
          // Closes the card on a replay, whether the answer was yes or no.
          if (resolve !== null) this.push({ k: 'mode-done' });
          resolve?.(m.allow === true);
          // The view has already marked its card answered; this clears the
          // status line and keeps the dismissal in one place, as every card does.
          this.send('mode-request-done');
          return;
        }
        // The shell's "＋ new" when tabs are available: another conversation,
        // not a wipe of this one.
        if (m.type === 'new-tab') {
          this.opts.newTab?.();
          return;
        }
        // D40: user renamed the conversation title from the header chip.
        if (m.type === 'rename' && typeof m.value === 'string') {
          const v = m.value.trim().slice(0, 80);
          this.chatTitle = v;
          this.titleManuallySet = true;
          await this.ctx.workspaceState.update(tabTitleKey(this.tabId), v);
          this.applyPanelTitle();
          this.stateChanged();
          this.send('title', v);
          return;
        }
        if (m.type === 'model' && typeof m.value === 'string') {
          // D49x: an ENABLED model, not merely a known connection. The composer
          // and the Duo/Academy doer selects are the only model controls in the
          // product, and both offer this exact list, so a value outside it did
          // not come from a click.
          if (this.isSelectable(m.value)) {
            this.modelOverride = m.value;
            // D49x: the picker is the only in-product way to choose a model, so
            // its choice is a preference and must outlive the panel. It used to
            // live in memory alone, and every reload reverted to `plato.model` —
            // a setting with no UI — which is how a deselected model reappeared.
            await vscode.workspace
              .getConfiguration('plato')
              .update('model', m.value, vscode.ConfigurationTarget.Global);
            void this.panel.webview.postMessage({
              type: 'notice',
              text: `Model set to ${m.value}`,
            });
            // Capability may have changed with the model (D28 phase 2).
            this.postModelState();
          } else {
            this.send('error', `Model "${m.value}" is not enabled for any connection`);
          }
          return;
        }
        if (m.type === 'approve') {
          // D49cg: an answer with nothing pending is a LATE CLICK on a rebuilt
          // card. It used to write "[allowed]"/"[denied]" into the conversation
          // for an answer that reached nobody. The card's own record is closed
          // when it is answered, so nothing is owed here.
          if (this.pendingApproval === null) return;
          const card = this.pendingApprovalCard;
          const resolve = this.pendingApproval;
          this.pendingApproval = null;
          this.pendingApprovalCard = null;
          this.pendingApprovalNote = null;
          this.attentionShown = false;
          const ok = m.value === 'yes';
          resolve(ok);
          if (card !== null) {
            // D49fr: the decision lives on the CARD — its mark and its time.
            // A "You" message used to be pushed underneath it reading
            // "[allowed]", which claimed the person typed it and repeated what
            // the heading already says.
            this.push({
              k: 'card-done',
              title: approvalAnswered(card.heading, ok),
              preview: card.preview,
              outcome: ok ? 'allowed' : 'denied',
              t: Date.now(),
            });
          }
          return;
        }
        if (m.type === 'approve-all' && typeof m.tool === 'string') {
          // D49cg: a late click must not widen a permission either. The old
          // path added the session approval before checking that a card was
          // waiting, so a stale card could silence every future ask.
          if (this.pendingApproval === null) return;
          const card = this.pendingApprovalCard;
          // D49p: the webview echoes back the key the card was opened with, so a
          // host-scoped approval is remembered against that host and not the
          // tool as a whole.
          const key =
            typeof m.sessionKey === 'string' && m.sessionKey.length > 0
              ? m.sessionKey
              : m.tool;
          this.sessionApprovals.add(key);
          // The waiting card must resolve too — the loop is blocked on it.
          const resolve = this.pendingApproval;
          this.pendingApproval = null;
          this.pendingApprovalCard = null;
          this.pendingApprovalNote = null;
          this.attentionShown = false;
          resolve(true);
          if (card !== null) {
            this.push({
              k: 'card-done',
              title: approvalAnsweredSession(card.heading),
              preview: card.preview,
              outcome: 'session',
              t: Date.now(),
            });
          }
          // D49io: no acknowledgement notice follows the click — the card
          // already says "allowed for the rest of this session", and the call
          // it was about is named on the row right below it.
          return;
        }
        if (m.type === 'newChat') {
          // D49cd: a click on the header mark clears at once; the command and
          // menu paths reach `newChat` without the flag and keep the dialog.
          void this.newChat({ fromHeader: m.fromHeader === true });
          return;
        }
        // Observer controls (D25f): effective at the loop's safe points.
        if (m.type === 'guidance' && typeof m.text === 'string') {
          if (this.running && m.text.trim().length > 0) {
            this.controller.sendGuidance(m.text, 'user');
            this.push({
              k: 'msg',
              cls: 'you',
              who: 'You',
              text: `[guide] ${m.text}`,
            });
          }
          return;
        }
        if (m.type === 'pause') {
          // D49bm: record the REQUEST. The button is not told the run is paused
          // here — only the loop's own park signal says that, because the loop
          // may never reach a safe point.
          this.pauseRequested = true;
          if (this.running) this.controller.pause();
          else this.pendingPause = true;
          return;
        }
        if (m.type === 'resume') {
          this.pauseRequested = false;
          // A click before the run started takes the request back with it.
          this.pendingPause = false;
          // The park's instruction is "tell Plato what to do differently, then
          // press Resume", so the composer's words travel with the click. Send
          // them first: the loop drains the note at the gate it wakes from, as
          // the CLI's /continue <text> does.
          const note = typeof m.note === 'string' ? m.note.trim() : '';
          if (this.running && note.length > 0) {
            this.controller.sendGuidance(note, 'user');
            this.push({
              k: 'msg',
              cls: 'you',
              who: 'You',
              text: `[guide] ${note}`,
            });
          }
          if (this.running) this.controller.resume();
          return;
        }
        // D49aw: the answer to a stuck card. "Keep going" carries whatever the
        // user typed, and their words go back into the conversation — the same
        // treatment the composer's own guidance gets.
        if (m.type === 'stuck-answer') {
          const resolve = this.pendingStuck;
          this.pendingStuck = null;
          const guidance = typeof m.guidance === 'string' ? m.guidance.trim() : '';
          const action = m.value === 'stop' ? 'stop' : 'continue';
          if (action === 'continue' && guidance.length > 0) {
            this.push({ k: 'msg', cls: 'you', who: 'You', text: `[guide] ${guidance}` });
          }
          resolve?.({
            action,
            ...(action === 'continue' && guidance.length > 0 ? { guidance } : {}),
          });
          return;
        }
        if (m.type === 'cancel') {
          if (this.running) {
            // D49bi: release the cards first, so cancel takes effect now. This is
            // the SAME code an observer's cancel runs — see `releaseParkedCards`.
            this.releaseParkedCards();
            this.controller.cancel();
          } else {
            // D49bm: the same window the pause can fall into, and worse if it is
            // lost — the user asked Plato to stop and it would start regardless.
            this.pendingCancel = true;
          }
          return;
        }
        if (m.type === 'openSettings') {
          this.ensureHomeWatch();
          void (async () => {
            // 2026-12-11: learn what the platform says about the model Plato
            // would use before the card is drawn, then sync. This is what
            // replaces a stale `auto` with an offered model on a fresh reload.
            await this.validateCopilotModels();
            void this.sendSettings(undefined, true);
          })();
          return;
        }
        // 2026-12-09: a quote is staged in the page, so the page says when one
        // was added with no provider configured; the line itself is the host's.
        if (m.type === 'no-provider-quote') {
          this.noticeStagedWithoutProvider('quote');
          return;
        }
        if (m.type === 'openHistory') {
          this.sendHistory();
          return;
        }
        if (m.type === 'historySearch' && typeof m.query === 'string') {
          this.searchHistory(m.query);
          return;
        }
        if (m.type === 'deleteChat' && typeof m.id === 'string') {
          this.deleteChat(m.id);
          return;
        }
        if (m.type === 'deleteAllChats') {
          this.deleteAllChats();
          return;
        }
        if (m.type === 'openRun' && typeof m.file === 'string') {
          this.openRun(m.file);
          return;
        }
        // D49ay: the only two ways a transcript is ever removed, and both are
        // the user asking. The sweep compresses and never deletes.
        if (m.type === 'deleteRun' && typeof m.file === 'string') {
          this.deleteRun(m.file);
          return;
        }
        if (m.type === 'deleteAllRuns') {
          this.deleteAllRuns();
          return;
        }
        if (m.type === 'resumeChat' && typeof m.id === 'string') {
          await this.resumeSession(m.id);
          return;
        }
        if (m.type === 'settings-add' && typeof m.connId === 'string') {
          try {
            // Auto-unique the derived id instead of erroring (D29 UX).
            let id = m.connId;
            const taken = new Set(rawUserConnections().map((u) => u.id.toLowerCase()));
            let n = 2;
            while (taken.has(id.toLowerCase())) {
              id = `${m.connId}-${n}`;
              n += 1;
            }
            const ok = await this.addConnection({
              id,
              kind: m.kind === 'anthropic' ? 'anthropic' : 'openai',
              baseUrl:
                typeof m.baseUrl === 'string' && m.baseUrl.length > 0
                  ? m.baseUrl
                  : undefined,
            });
            if (ok) {
              // Inline key from the form (D29c): transient pass-through.
              if (
                typeof m.apiKey === 'string' &&
                m.apiKey.trim().length > 0
              ) {
                await this.ctx.secrets.store(
                  `plato.providers.${id}.apiKey`,
                  m.apiKey.trim(),
                );
                if (id === 'anthropic') {
                  await this.ctx.secrets.store(LEGACY_KEY, m.apiKey.trim());
                }
                await this.fetchAndStoreModels(id);
              } else {
                void this.sendSettings(
                  'Connection added \u2014 use Set key to enable it.',
                );
              }
            }
          } catch (e) {
            void this.sendSettings(
              'Add failed \u2014 ' +
                (e instanceof Error ? e.message : String(e)),
              false,
              true,
            );
          }
          return;
        }
        if (m.type === 'settings-copilot-openchat') {
          await this.openCopilotChatCard();
          return;
        }
        if (m.type === 'settings-copilot-recheck') {
          await this.recheckCopilotCard();
          return;
        }
        if (m.type === 'settings-copilot-reload') {
          await vscode.commands.executeCommand('workbench.action.reloadWindow');
          return;
        }
        if (m.type === 'settings-copilot-signin') {
          await this.signInCopilot();
          return;
        }
        if (m.type === 'settings-key' && typeof m.connId === 'string') {
          await this.promptForKey(m.connId);
          void this.sendSettings();
          return;
        }
        // D47l: the in-panel key path (the Set key button). Stores the key and
        // refreshes, mirroring the inline field in "Add a provider". The value
        // arrives once and is never echoed back to the webview.
        if (
          m.type === 'settings-set-key' &&
          typeof m.connId === 'string' &&
          typeof m.apiKey === 'string'
        ) {
          const key = m.apiKey.trim();
          if (key.length === 0) {
            void this.sendSettings(
              'Key not saved \u2014 it was empty.',
              false,
              true,
            );
            return;
          }
          await this.ctx.secrets.store(
            `plato.providers.${m.connId}.apiKey`,
            key,
          );
          if (m.connId === 'anthropic') {
            await this.ctx.secrets.store(LEGACY_KEY, key);
          }
          // The key may unblock the model list, so refresh it like Add does.
          void this.fetchAndStoreModels(m.connId);
          return;
        }
        // D49bz: the gear's switch. It writes the CONTRIBUTED setting, not a
        // second copy, and then re-pushes the payload so the switch shows what
        // was stored rather than what was clicked.
        if (m.type === 'settings-respect-gitignore') {
          await this.setRespectGitignore(m.value === true);
          return;
        }
        // D49iw: the two outside-project switches in Others.
        if (m.type === 'settings-outside-read') {
          await this.setOutsideSetting('read', m.value === true);
          return;
        }
        if (m.type === 'settings-outside-write') {
          await this.setOutsideSetting('write', m.value === true);
          return;
        }
        if (m.type === 'settings-fetch' && typeof m.connId === 'string') {
          void this.fetchAndStoreModels(m.connId);
          return;
        }
        if (m.type === 'settings-clear' && typeof m.connId === 'string') {
          await this.ctx.secrets.delete(
            `plato.providers.${m.connId}.apiKey`,
          );
          void this.sendSettings();
          return;
        }
        if (m.type === 'settings-delete' && typeof m.connId === 'string') {
          await vscode.workspace.getConfiguration('plato').update(
            'connections',
            rawUserConnections().filter((u) => u.id !== m.connId),
            vscode.ConfigurationTarget.Global,
          );
          void this.sendSettings();
          return;
        }
        if (
          m.type === 'set-default-model' &&
          typeof m.value === 'string'
        ) {
          await vscode.workspace.getConfiguration('plato').update(
            'model',
            m.value,
            vscode.ConfigurationTarget.Global,
          );
          this.modelOverride = null;
          void this.sendSettings();
          return;
        }
        if (m.type === 'set-reasoning' && typeof m.value === 'string') {
          await vscode.workspace.getConfiguration('plato').update(
            'reasoning',
            m.value,
            vscode.ConfigurationTarget.Global,
          );
          return;
        }
        // D49bc: the Protected files section. Add and remove only — the entries
        // themselves are validated in core, where the matcher is, so an entry
        // that could never match is refused with a reason instead of being saved
        // as a silent no-op.
        if (
          (m.type === 'secrets-add-name' || m.type === 'secrets-add-allow') &&
          typeof m.value === 'string'
        ) {
          const protect = m.type === 'secrets-add-name';
          const key = protect ? 'secrets.protect' : 'secrets.allow';
          const bad = protect ? protectNameError(m.value) : allowPathError(m.value);
          if (bad !== null) {
            void this.sendSettings(bad);
            return;
          }
          const value = m.value.trim();
          const next = this.secretSetting(key);
          if (!next.includes(value)) next.push(value);
          await this.setSecretSetting(key, next);
          return;
        }
        // D49iu: "Add file" in Protected files opens the OS file picker at the
        // workspace root. Only a file inside the workspace has a path relative
        // to its root, so a pick outside it is refused with a plain flash.
        if (m.type === 'secrets-pick-allow') {
          const root = this.workspaceRoot();
          if (root === null) {
            void this.sendSettings(
              noFolderNotice(
                this.opts.capabilities.host ?? 'vscode',
                'add a protected file',
              ),
              false,
              true,
            );
            return;
          }
          const picker = vscode.window as unknown as {
            showOpenDialog?: (o: unknown) => Thenable<vscode.Uri[] | undefined>;
          };
          if (typeof picker.showOpenDialog !== 'function') {
            void this.sendSettings(
              'This editor cannot open a file picker. Type the path in the plato.secrets.allow setting instead.',
              false,
              true,
            );
            return;
          }
          let picks: vscode.Uri[] | undefined;
          try {
            picks = await picker.showOpenDialog({
              canSelectMany: false,
              canSelectFiles: true,
              canSelectFolders: false,
              openLabel: 'Add',
              defaultUri: vscode.Uri.file(root),
            });
          } catch {
            picks = undefined;
          }
          const picked = picks?.[0]?.fsPath;
          if (picked === undefined) return; // cancelled
          // Resolve symlinks on both sides (macOS /var vs /private/var) before
          // asking whether the pick is under the workspace root.
          let realRoot = root;
          let realPicked = picked;
          try {
            realRoot = await realpath(root);
            realPicked = await realpath(picked);
          } catch {
            // keep the literal paths
          }
          const rel = relative(realRoot, realPicked);
          if (
            rel.length === 0 ||
            rel === '..' ||
            rel.startsWith('..' + sep) ||
            isAbsolute(rel)
          ) {
            void this.sendSettings(
              'That file is outside the workspace. Files here are listed by their path from the workspace root.',
              false,
              true,
            );
            return;
          }
          const value = rel.split(sep).join('/');
          const bad = allowPathError(value);
          if (bad !== null) {
            void this.sendSettings(bad, false, true);
            return;
          }
          const next = this.secretSetting('secrets.allow');
          if (!next.includes(value)) next.push(value);
          await this.setSecretSetting('secrets.allow', next);
          return;
        }
        if (
          (m.type === 'secrets-remove-name' || m.type === 'secrets-remove-allow') &&
          typeof m.value === 'string'
        ) {
          const key = m.type === 'secrets-remove-name' ? 'secrets.protect' : 'secrets.allow';
          await this.setSecretSetting(
            key,
            this.secretSetting(key).filter((s) => s !== m.value),
          );
          return;
        }
        if (m.type === 'set-orchestration' && typeof m.mode === 'string') {
          const mode =
            m.mode === 'duo' || m.mode === 'academy' ? m.mode : 'solo';
          // D47: let the mode switch even when Academy has no ACADEMY.yaml —
          // the Academy block's council editor creates it on the first edit.
          // The run-time guard (run()) still blocks actually running Academy
          // without a council.
          await vscode.workspace
            .getConfiguration('plato')
            .update(
              'orchestration',
              mode,
              vscode.ConfigurationTarget.Global,
            );
          void this.sendSettings(
            `Orchestration: ${mode} — applies from the next run.`,
          );
          return;
        }
        // D47: the Settings editors persist the WHOLE model to yaml. Validate
        // by emitting + re-parsing so the error text matches the parsers'; an
        // invalid model never overwrites a good file. Missing file? The first
        // edit materializes it (edits create it).
        if (m.type === 'save-duo' && typeof m.philosopher === 'object' && m.philosopher !== null) {
          try {
            const raw = m.philosopher as Record<string, unknown>;
            const phil: DuoPhilosopher = {
              persona: typeof raw['persona'] === 'string' ? raw['persona'] : '',
            };
            if (typeof raw['name'] === 'string' && raw['name'].trim().length > 0) {
              phil.name = raw['name'].trim();
            }
            if (typeof raw['role'] === 'string' && raw['role'].trim().length > 0) {
              phil.role = raw['role'].trim();
            }
            if (typeof raw['model'] === 'string' && raw['model'].trim().length > 0) {
              phil.model = raw['model'].trim();
            }
            if (typeof raw['color'] === 'string' && raw['color'].trim().length > 0) {
              phil.color = raw['color'].trim();
            }
            if (typeof raw['pause'] === 'boolean') {
              phil.pause = raw['pause'];
            }
            if (typeof raw['cancel'] === 'boolean') {
              phil.cancel = raw['cancel'];
            }
            if (typeof raw['maxInterventions'] === 'number') {
              phil.maxInterventions = Math.max(0, Math.round(raw['maxInterventions']));
            }
            const body = emitDuoConfig({ philosopher: phil });
            parseDuoConfig(body); // loud: unknown persona / bad fields never write
            await this.writeHomeFile('DUO.yaml', body);
            this.ensureHomeWatch();
            void this.sendSettings('Duo philosopher saved — applies from the next run.');
          } catch (e) {
            void this.sendSettings(
              `DUO.yaml not saved — ${e instanceof Error ? e.message : 'error'}`,
            );
          }
          return;
        }
        if (m.type === 'save-academy' && Array.isArray(m.members)) {
          try {
            const members: TeamMember[] = (
              m.members as Record<string, unknown>[]
            ).map((raw) => {
              if (
                typeof raw['name'] !== 'string' ||
                typeof raw['model'] !== 'string'
              ) {
                throw new TeamConfigError('each member needs name and model');
              }
              const mem: TeamMember = {
                name: raw['name'].trim(),
                model: raw['model'].trim(),
                kind: 'philosopher',
              };
              if (typeof raw['role'] === 'string' && raw['role'].trim().length > 0) {
                mem.role = raw['role'].trim();
              }
              if (typeof raw['persona'] === 'string' && raw['persona'].trim().length > 0) {
                mem.persona = raw['persona'].trim();
              }
              if (typeof raw['color'] === 'string' && raw['color'].trim().length > 0) {
                mem.color = raw['color'].trim();
              }
              if (typeof raw['guidance'] === 'boolean') {
                mem.guidance = raw['guidance'];
              }
              if (typeof raw['pause'] === 'boolean') {
                mem.pause = raw['pause'];
              }
              if (typeof raw['cancel'] === 'boolean') {
                mem.cancel = raw['cancel'];
              }
              if (typeof raw['maxInterventions'] === 'number') {
                mem.maxInterventions = Math.max(0, Math.round(raw['maxInterventions']));
              }
              return mem;
            });
            const body = emitTeamConfig({
              name: typeof m.name === 'string' ? m.name.trim() : '',
              members,
            });
            parseTeamConfig(body); // exactly-one-worker / at-most-5 / model shape
            await this.writeHomeFile('ACADEMY.yaml', body);
            this.ensureHomeWatch();
            void this.sendSettings('Academy saved — applies from the next run.');
          } catch (e) {
            void this.sendSettings(
              `ACADEMY.yaml not saved — ${e instanceof Error ? e.message : 'error'}`,
            );
          }
          return;
        }
        if (m.type === 'open-duo') {
          const file = vscode.Uri.file(join(this.homePlatoDir(), 'DUO.yaml'));
          try {
            await vscode.workspace.fs.stat(file);
            void vscode.window.showTextDocument(file);
          } catch {
            // No file yet: Open materializes the built-in default so the
            // button always lands on a real, editable DUO.yaml (with the
            // persona's role text written out, not a bare persona stub).
            const dflt = defaultDuoPhilosopher();
            const persona = PERSONAS.find((p) => p.id === dflt.persona);
            try {
              const body = emitDuoConfig({
                philosopher: {
                  persona: dflt.persona,
                  name: persona ? persona.name : undefined,
                  role: persona ? persona.role : undefined,
                  pause: false,
                  cancel: false,
                  maxInterventions: DEFAULT_MAX_INTERVENTIONS,
                },
              });
              await this.writeHomeFile('DUO.yaml', body);
              this.ensureHomeWatch();
              void this.sendSettings();
              void vscode.window.showTextDocument(file);
            } catch (e) {
              void this.sendSettings(
                `DUO.yaml could not be created — ${
                  e instanceof Error ? e.message : 'error'
                }`,
              );
            }
          }
          return;
        }
        if (m.type === 'open-academy') {
          const file = vscode.Uri.file(join(this.homePlatoDir(), 'ACADEMY.yaml'));
          try {
            await vscode.workspace.fs.stat(file);
            void vscode.window.showTextDocument(file);
          } catch {
            // No file yet: Open materializes the starter council (Plato +
            // Aristotle + Pythagoras) so the button always lands on a real,
            // editable ACADEMY.yaml — parity with open-duo. D47d: at least
            // two philosophers by default.
            try {
              const body = emitTeamConfig({
                name: '',
                members: defaultAcademyMembers(this.effectiveModel()),
              });
              parseTeamConfig(body); // must satisfy exactly-one-worker etc.
              await this.writeHomeFile('ACADEMY.yaml', body);
              this.ensureHomeWatch();
              void this.sendSettings();
              void vscode.window.showTextDocument(file);
            } catch (e) {
              void this.sendSettings(
                `ACADEMY.yaml could not be created — ${
                  e instanceof Error ? e.message : 'error'
                }`,
              );
            }
          }
          return;
        }
        if (m.type === 'open-mcp') {
          const file = vscode.Uri.file(join(this.homePlatoDir(), 'mcp.json'));
          try {
            await vscode.workspace.fs.stat(file);
            void vscode.window.showTextDocument(file);
          } catch {
            // No file yet: Open materializes an empty mcpServers map so the
            // button always lands on a real, editable file. Unlike the council
            // there is no honest starter server to invent — the schema supplies
            // the field help instead of a commented example, which JSON cannot
            // carry.
            try {
              parseMcpConfig(EMPTY_MCP_CONFIG); // must re-read as a valid config
              await this.writeHomeFile('mcp.json', EMPTY_MCP_CONFIG);
              this.ensureHomeWatch();
              void this.sendSettings();
              void vscode.window.showTextDocument(file);
            } catch (e) {
              void this.sendSettings(
                `mcp.json could not be created — ${
                  e instanceof Error ? e.message : 'error'
                }`,
              );
            }
          }
          return;
        }
        if (
          m.type === 'set-mcp-disabled' &&
          typeof m.name === 'string' &&
          typeof m.disabled === 'boolean'
        ) {
          try {
            const file = vscode.Uri.file(join(this.homePlatoDir(), 'mcp.json'));
            const text = Buffer.from(
              await vscode.workspace.fs.readFile(file),
            ).toString('utf8');
            const body = withServerDisabled(text, m.name, m.disabled);
            parseMcpConfig(body); // never write what will not read back
            await this.writeHomeFile('mcp.json', body);
            this.ensureHomeWatch();
            // D49bt: same wording as the council — a toggle mid-run must not
            // imply it changed the run already going.
            void this.sendSettings(
              `${m.name} ${m.disabled ? 'disabled' : 'enabled'} — applies from the next run.`,
            );
          } catch (e) {
            void this.sendSettings(
              `mcp.json not saved — ${
                e instanceof Error ? e.message : 'error'
              }`,
            );
          }
          return;
        }
        // D45a-3: open-or-create PLATO.md (Settings row and the empty-composer
        // card both land here). Project files always join when present — the
        // includeProjectRules opt-out was removed (file presence is the switch).
        // The from:'settings' sender stays on the Settings page and wants a
        // flash there; the empty card / /system-prompt get a chat notice.
        if (m.type === 'plato-open') {
          await this.openPlato(m.from === 'settings' ? 'settings' : 'chat');
          return;
        }
        // D49jj: the Worker prompt view's actions and the former-default card.
        if (m.type === 'plato-edit') {
          await this.editPlato(m.from === 'settings' ? 'settings' : 'chat');
          return;
        }
        if (m.type === 'prompt-closed') {
          this.promptViewOpen = false;
          return;
        }
        if (m.type === 'plato-copy-reset') {
          await this.resetPromptCopy(m.which === 'global' ? 'global' : 'project');
          return;
        }
        if (m.type === 'plato-copy-dismiss') {
          this.dismissPromptCopy();
          return;
        }
        // D45a-2: the webview asks once when its empty state appears whether
        // any project rule file exists (drives the secondary empty card).
        if (m.type === 'proj-files') {
          await this.postProjFiles();
          return;
        }
        // 2026-12-19: Plato Memory. The Settings card writes only the default
        // for new chats; this chat's control changes this chat alone.
        if (
          m.type === 'set-memory-default' &&
          (m.value === 'short' || m.value === 'full')
        ) {
          await vscode.workspace.getConfiguration('plato').update(
            'memory.mode',
            m.value,
            vscode.ConfigurationTarget.Global,
          );
          void this.sendSettings();
          return;
        }
        if (
          m.type === 'set-memory-mode' &&
          (m.value === 'short' || m.value === 'full')
        ) {
          await this.setChatMemoryMode(m.value);
          return;
        }
        // D44d: compaction is always auto at the threshold — Manual is gone.
        // The threshold slider posts set-compaction-threshold; the Compact
        // button posts request-compact (force the live run). Both share the
        // run-side state.
        if (
          m.type === 'set-compaction-threshold' &&
          typeof m.value === 'number'
        ) {
          // Clamp to the same range the loop uses; the settings page
          // also enforces this via the slider.
          const t = Math.max(0.5, Math.min(0.95, m.value));
          await vscode.workspace.getConfiguration('plato').update(
            'compaction.threshold',
            t,
            vscode.ConfigurationTarget.Global,
          );
          this.postModelState();
          return;
        }
        if (
          m.type === 'set-compaction-idle' &&
          typeof m.value === 'boolean'
        ) {
          await vscode.workspace.getConfiguration('plato').update(
            'compaction.idle',
            m.value,
            vscode.ConfigurationTarget.Global,
          );
          this.postModelState();
          this.scheduleIdleFold();
          void this.sendSettings();
          return;
        }
        if (
          m.type === 'set-hide-before-summary' &&
          typeof m.value === 'boolean'
        ) {
          await vscode.workspace.getConfiguration('plato').update(
            'chat.hideBeforeSummary',
            m.value,
            vscode.ConfigurationTarget.Global,
          );
          this.postModelState();
          // The page re-applies the view at once; no reload is needed.
          void this.panel.webview.postMessage({
            type: 'chat-prefs',
            hideBeforeSummary: m.value,
          });
          void this.sendSettings();
          return;
        }
        if (m.type === 'request-compact') {
          // Mid-run: force the live run to compact. Idle: fold the older
          // turns into a summary (same as /compact).
          if (this.running) {
            this.requestCompactNow();
          } else {
            await this.foldNow();
          }
          return;
        }
        if (m.type === 'user-answer' && Array.isArray(m.answers)) {
          const resolve = this.pendingQuestion;
          // A reloaded transcript can leave an old card clickable, and this used
          // to be harmless: the answer went nowhere. It is not harmless any more,
          // because the echo below would write an exchange into the log that
          // never happened — so an answer with nothing pending is dropped.
          if (resolve === null) return;
          this.pendingQuestion = null;
          this.pendingQuestionCount = 0;
          this.attentionShown = false;
          const answers = m.answers.map(String);
          // D49bg: the question and the answer are part of the conversation, so
          // they go into the log rather than living only in the view. A reload
          // used to drop both, and a fold summarised a run in which the user
          // appeared to have said nothing at all — the same fault D49ag fixed for
          // tool rows. The wording matches the view's own echo exactly, so a
          // reloaded transcript reads like the live one.
          for (let i = 0; i < this.openQuestions.length; i += 1) {
            const q = this.openQuestions[i]!;
            // 2026-12-07: the question was recorded as a You turn, so a
            // reload showed the user asking and answering their own question.
            // It is an Answer row now, shaped exactly like the view's echo.
            // 2026-12-08: the answer is `text` and the question is `q`, so the
            // view can draw the question muted above the answer.
            this.push({
              k: 'msg',
              cls: 'answer',
              who: '',
              text: answers[i] ?? '',
              q: q.question,
              by: 'Plato',
            });
          }
          this.openQuestions = [];
          this.push({ k: 'question-done' });
          resolve?.(answers);
          return;
        }
        // ---- D44a/D44c: paperclip attachment + real slash commands --------
        if (m.type === 'attach') {
          await this.openAttachmentPicker();
          return;
        }
        if (m.type === 'attach-remove' && typeof m.path === 'string') {
          this.pendingAttachments = this.pendingAttachments.filter(
            (p) => p !== m.path,
          );
          this.pendingImages = this.pendingImages.filter((p) => p !== m.path);
          this.pendingImageStore.delete(m.path);
          this.pendingPdfs = this.pendingPdfs.filter((p) => p !== m.path);
          return;
        }
        if (m.type === 'selection-remove' && typeof m.id === 'string') {
          this.pendingSelections = this.pendingSelections.filter(
            (x) => x.id !== m.id,
          );
          // A removal can arrive for a chip still held for a page that has not
          // said ready; it must leave the queue too, not resurrect on flush.
          this.heldChipPosts = dropHeldChip(this.heldChipPosts, m.id);
          return;
        }
        if (m.type === 'attach-clear') {
          this.pendingAttachments = [];
          this.pendingSelections = [];
          clearHeldChips(this.heldChipPosts);
          this.pendingImages = [];
          this.pendingImageStore.clear();
          this.pendingPdfs = [];
          return;
        }
        // D49dj: the ways a file arrives without the native picker — a paste,
        // a drop, or a path the platform handed the page. All of them go
        // through attachFiles, so the caps, the secret deny-list and the
        // refusals are exactly the paperclip's.
        if (m.type === 'attach-paths' && Array.isArray(m.paths)) {
          await this.attachPaths(m.paths.map(String));
          return;
        }
        if (m.type === 'attach-bytes' && typeof m.data === 'string') {
          await this.attachBytes(
            typeof m.name === 'string' ? m.name : '',
            m.data,
          );
          return;
        }
        // D49dj: a path in a reply, clicked. The host resolves it; the page
        // never navigates to it.
        if (m.type === 'open-path' && typeof m.path === 'string') {
          await this.openLocalPath(m.path);
          return;
        }
        // D49if: an http(s) link in a reply, clicked. Both shells open it
        // through the host, so the page never navigates away from the chat.
        if (m.type === 'open-external' && typeof m.url === 'string') {
          await this.openExternalUrl(m.url);
          return;
        }
        if (m.type === 'check-paths' && Array.isArray(m.paths)) {
          await this.sendPathInfo(m.paths.map(String));
          return;
        }
        // Attachments (2026-11-30): the hover preview for one message's
        // attachments. The host owns the thumbnail URI and the honesty checks.
        if (m.type === 'attach-info' && Array.isArray(m.paths)) {
          await this.sendAttachInfo(m.paths.map(String));
          return;
        }
        // D44c: real commands execute in the host — no text expansion.
        // D49bo: `text` carries what followed the command, which only /queue
        // reads today. The four older commands ignore it, exactly as before.
        if (m.type === 'slash-run' && typeof m.id === 'string') {
          await this.runCommand(m.id, typeof m.text === 'string' ? m.text : '');
          return;
        }
        // D49ie: the composer's @ menu asks for the file list when it opens.
        if (m.type === 'file-list') {
          this.sendFileList();
          return;
        }
        // D49iw: an absolute @ path ( /… or ~/… ) while "Read files outside the
        // project" is ON — one folder is listed, never a walk of the disk.
        if (
          m.type === 'path-list' &&
          typeof m.dir === 'string' &&
          typeof m.fragment === 'string'
        ) {
          this.sendPathList(m.dir, m.fragment);
          return;
        }
        if (m.type === 'queue-remove' && typeof m.index === 'number') {
          this.queue.splice(m.index, 1);
          this.postQueue();
          return;
        }
        // The user asking the held queue to continue. Only this clears the hold:
        // a cancel, a stuck run or a failure must not be quietly undone by the
        // next run that happens to end cleanly.
        if (m.type === 'queue-start') {
          this.queueHeld = false;
          this.postQueue();
          this.advanceQueue();
          // D49cq: a held queue also held inbound messages; the user has now
          // said to continue, so this is the second place that lets them run.
          this.drainInbound();
          return;
        }
        // D49ax: the undo card's two answers. No pending resolver is kept, so an
        // answer to a card the host is no longer showing is inert rather than
        // dangerous — the same rule the stuck card follows.
        if (m.type === 'undo-apply') {
          // D49ax's two levels: the whole request, or the single last write.
          this.applyUndoNow(m.scope === 'last' ? 'last' : 'request');
          return;
        }
        if (m.type === 'undo-dismiss') {
          void this.panel.webview.postMessage({ type: 'undo-done' });
          return;
        }
        // D49bc: the answer to the reveal card. Only `true` shows the file, so a
        // malformed message can never be read as consent.
        if (m.type === 'reveal-answer') {
          const resolve = this.pendingReveal;
          this.pendingReveal = null;
          resolve?.(m.allow === true);
          return;
        }
        // D49dk: the three answers to the outside-path card. Only these exact
        // words are consent; anything else reads as a denial.
        if (m.type === 'outside-answer') {
          const resolve = this.pendingOutsideRead;
          this.pendingOutsideRead = null;
          const value =
            m.value === 'once' || m.value === 'session' ? m.value : 'deny';
          resolve?.(value);
          this.push({ k: 'outside-done' });
          this.send('outside-read-done');
          return;
        }
        // Skills (2026-12-02, S-H.2): the consent card's three answers. Only
        // `import` and `decline` are consent; every other value — including a
        // malformed one — is a dismissal, the same rule the outside card uses.
        if (m.type === 'skills-answer') {
          await this.answerSkillsOffer(m.value);
          return;
        }
        // S-E8/S-E10/S-E11: the `/skills` page. The action is matched against
        // the page the host built, not trusted as a description.
        if (m.type === 'skills-page-answer') {
          await this.answerSkillsPage(m.action);
          return;
        }
        if (m.type === 'skills-page-close') {
          this.closeSkillsPage();
          return;
        }
        // Box 2 (2026-12-03): the `allowed-tools` grant card. Only the words
        // the card offers are consent; anything else is a dismissal.
        if (m.type === 'skills-grant-answer') {
          this.answerSkillGrant(m.value);
          return;
        }
        // Box 3 (2026-12-04): the hook consent card. Only the three values the
        // card offers are answers; anything else is a dismissal.
        if (m.type === 'skills-hooks-answer') {
          this.answerSkillHooks(m.value);
          return;
        }
        if (m.type === 'ask' && typeof m.text === 'string') {
          // 2026-12-02 (skills): `/name args` starts a run from the expanded
          // body. The row keeps the expanded text as what the model read, and
          // the typed line as what the transcript shows (S-C5, S-F).
          const invocation = await this.typedSkillInvocation(m.text);
          if (invocation.kind === 'refused') {
            // 2026-12-09: the notice or error above says why; the refusal
            // unlocks the composer and hands the draft back. Before this a
            // notice-only refusal left the composer dead.
            this.send('refused');
            return;
          }
          // 2026-12-07: the rows keep the person's words and the quotes apart,
          // so the transcript can draw one bubble with an inset quote. The
          // model still reads the plain "> " block.
          const quotes = normaliseQuotes(m.quotes);
          const lead = quotes.length > 0 ? quoteBlockForModel(quotes) : '';
          // consume now
          const attach = this.pendingAttachments.splice(0);
          const selections = this.pendingSelections.splice(0);
          const images = this.pendingImages.splice(0);
          const pdfs = this.pendingPdfs.splice(0);
          if (invocation.kind === 'run') {
            const row = this.push({
              k: 'msg',
              cls: 'you',
              who: 'You',
              text: invocation.task,
              display: invocation.display,
              ...(quotes.length > 0 ? { quotes } : {}),
            });
            this.startRun(lead + invocation.task, {
              attach,
              selections,
              images,
              pdfs,
              row,
              skill: invocation.skill,
              ...(invocation.skillRuntime === undefined
                ? {}
                : { skillRuntime: invocation.skillRuntime }),
            });
            return;
          }
          const row = this.push({
            k: 'msg',
            cls: 'you',
            who: 'You',
            text: m.text,
            ...(quotes.length > 0 ? { quotes } : {}),
          });
          this.startRun(lead + m.text, { attach, selections, images, pdfs, row });
          return;
        }
        // The webview asks for the log once its script is live; posting
        // earlier races page load and the message is dropped.
        if (m.type === 'ready') {
          // Decorate bot entries with host-rendered markdown for the
          // restore path (D25a); raw text stays the stored truth.
          const decorated = this.pageLog();
          this.postModelState();
          void this.postSlashMeta();
          // The skills question waits for the panel (S-H.2). `pageReady` lets
          // a load that finished after this point post it; a load that
          // finished BEFORE it posts from here, and only after the restore —
          // the restore re-renders the log, so a card drawn before it would be
          // erased.
          this.pageReady = true;
          // Limits (2026-11-30): the numbers the composer's hint states. Sent
          // from here so the page only formats them — no second copy of a
          // limit, in the page or anywhere else.
          void panel.webview.postMessage({
            type: 'attach-limits',
            limits: {
              image: MAX_IMAGE_BYTES,
              text: MAX_TEXT_ATTACH_BYTES,
              pdf: MAX_PDF_BYTES,
              message: MAX_MESSAGE_ATTACH_BYTES,
              files: MAX_MESSAGE_ATTACH_FILES,
            },
          });
          // D49dm: the view preference travels with the page, so a reload
          // applies the setting the same way the first load did.
          void panel.webview.postMessage({
            type: 'chat-prefs',
            hideBeforeSummary: this.compactionState().hideBeforeSummary,
          });
          void panel.webview.postMessage({
            type: 'restore',
            // 2026-12-11: the empty state names the Copilot route only where
            // the host has one.
            copilotAvailable: copilotLm() !== undefined,
            log: decorated,
            // The shell saves this so a reload restores THIS conversation, not
            // merely a panel of the same type.
            tabId: this.tabId,
            hasConnections: readConnections().length > 0,
            model: this.effectiveModel(),
            title: this.chatTitle,
            // D49bj: the view cannot guess this one. It starts at its own
            // default (`edit`) and so would disagree with a stored mode on every
            // reload, which is how a choice made before the reload disappeared.
            mode: this.mode,
            // D49bo: the queue is host-authoritative, and this host can outlive
            // a webview reload — so the view is told what is waiting rather than
            // keeping its own copy that would drift.
            queue: this.queue.map((q) => q.text),
            queueHeld: this.queueHeld,
            // 2026-12-18: restore the ring's snapshot with the conversation.
            context: this.restoreContextPayload(),
          });
          this.postMemoryState();
          // After the restore, never before it: the restore clears and rebuilds
          // the transcript, so this is the first moment a card survives.
          void this.postSkillsCard();
          // The same ordering for the `/skills` page: it was closed by the
          // restore, and is reopened once the catalog this build loaded is
          // ready. It is rebuilt, not replayed, so its rows are current.
          void this.restoreSkillsPage();
          // Box 2: the grant card also went with the restore. The run is still
          // parked on it, so it is posted again — not replayed from the log,
          // because the run's question is the host's live state.
          this.postSkillGrant();
          // Box 3: the hook consent card went with the restore too, and the
          // skill load is still parked on that answer.
          this.postSkillHooks();
          // 2026-12-07: chips held while the page was loading go out now —
          // after the restore and the ready-time cards, so nothing erases them.
          const flushed = this.heldChipPosts.splice(0);
          for (const held of flushed) {
            void panel.webview.postMessage(held);
          }
          // 2026-12-09: the chunk above is the first moment a held chip is in
          // the page's DOM. The Visual Studio line follows the chips, so the
          // request is repeated now that they are visible.
          if (flushed.length > 0) this.requestStagedNote();
          // Opening the chat is the other moment a stored list can be missing
          // its windows. Refresh after the restore so the page is on screen
          // first; a success posts the model state again with the numbers.
          this.refreshStaleModelWindows();
          // D49jj: a former-default PLATO.md is announced once per workspace,
          // after the restore, so the notice card survives it.
          void this.checkFormerDefaultPlato();
        }
      },
    );
    // Skills (2026-12-02): the scan and the ledger read run in the background,
    // so a foreign folder that is slow or unreadable never delays the panel.
    this.skillsReady = this.initSkills();
  }

  /** What the tree, History and the peer list call this conversation. */
  get displayName(): string {
    return this.chatTitle.trim() || this.opts.displayName || 'Plato';
  }

  /**
   * Whether a run is active — the peer list's "running" state. `runInFlight`
   * covers the whole preparation window too, because that is the span in which
   * an inbound message would be queued rather than started.
   */
  get busy(): boolean {
    return this.running || this.runInFlight;
  }

  // ---- D49cq: live sessions (one endpoint per chat) ----------------------

  /** Attach this chat's registry endpoint, made by the window that owns it. */
  setLive(live: LiveSession): void {
    this.live = live;
  }

  /**
   * What other sessions see for this chat. The NAME is the conversation title:
   * that is what `list_sessions` shows and what a person addresses. The summary
   * names the task (never the provenance header) and the state; the folder is
   * the workspace root, which is also the Visual Studio shim's solution root —
   * never the process's working directory, which in a sidecar is the extension.
   */
  describeSession(): SessionDescription {
    const task = this.lastTask.replace(/\s+/g, ' ').trim();
    const state = `${this.mode}${this.busy ? ', busy' : ''}`;
    const summary =
      task.length === 0
        ? `No task yet (${state})`
        : `${task.slice(0, 120)} (${state})`;
    return {
      name: this.displayName,
      summary,
      busy: this.busy,
      cwd: this.workspaceRoot() ?? '',
    };
  }

  /**
   * D49cq: one message from another session.
   *
   * It is a RUN whose task carries the provenance header, never the user's own
   * words: the row names the sender, and the header is what the model reads. If
   * a run is in the way it queues behind it and displaces nothing — not the
   * run, not the user's queue, not an open card.
   */
  async receive(message: InboundMessage): Promise<ReceiveResult> {
    if (this.disposed) return 'refused';
    const text = typeof message.text === 'string' ? message.text : '';
    if (text.trim().length === 0) return 'refused';
    const from = message.from;
    const row = this.push({
      k: 'msg',
      cls: 'in',
      who: message.reply ? `Reply from ${from.name}` : `From ${from.name}`,
      text,
      from: hostWordOf(from.host),
      // D49cq (amended): kept on the row so a later run replays the answer with
      // the reply header — the exchange is over, and the model must know that
      // then too, not only in the run that received it.
      ...(message.reply ? { reply: true } : {}),
    });
    if (this.busy) {
      this.pendingInbound.push({ message, row });
      void this.panel.webview.postMessage({
        type: 'relay-in',
        text,
        name: from.name,
        host: from.host,
        reply: message.reply,
        started: false,
        queued: true,
      });
      return 'queued';
    }
    void this.panel.webview.postMessage({
      type: 'relay-in',
      text,
      name: from.name,
      host: from.host,
      reply: message.reply,
      started: true,
      queued: false,
    });
    this.startRun(inboundTask(message), {
      origin: message.reply ? 'reply' : 'session',
      originFrom: { id: from.id, name: from.name },
      summary: `↳ from ${from.name}: ${text}`,
      row,
    });
    return 'started';
  }

  /**
   * D49cq: start the head of the inbound queue, if a run is not in the way.
   * The user's own queue goes first; a held queue that still has items waits
   * for the user's "Start", but a hold with an empty queue blocks nothing.
   */
  private drainInbound(): void {
    if (this.disposed || this.busy) return;
    // The user's own messages go first, held or not: their order is theirs.
    if (this.queue.length > 0) return;
    const next = this.pendingInbound.shift();
    if (next === undefined) return;
    const message = next.message;
    void this.panel.webview.postMessage({
      type: 'relay-in',
      text: message.text,
      name: message.from.name,
      host: message.from.host,
      reply: message.reply,
      started: true,
      queued: false,
      row: false,
    });
    this.startRun(inboundTask(message), {
      origin: message.reply ? 'reply' : 'session',
      originFrom: { id: message.from.id, name: message.from.name },
      summary: `↳ from ${message.from.name}: ${message.text}`,
      row: next.row,
    });
  }

  /**
   * Founder-directed (2026-12-01): a sent message leaves a row HERE.
   *
   * The tool result belongs to the model. A person watching the window that
   * sent could not tell delivered from queued from refused — that is exactly
   * what the Visual Studio demo could not answer. The row is an ordinary
   * message, so a reload draws it and History counts it. The folder is drawn
   * only when the peer is in a different one: that is the fact that tells two
   * same-named windows apart.
   */
  private noteRelayOut(to: string, text: string, res: SendOutcome, reply: boolean): void {
    if (res.ok) {
      const own = this.workspaceRoot();
      const folder =
        res.to.cwd.length > 0 && res.to.cwd !== own ? ` — ${res.to.cwd}` : '';
      // The id stays OFF the face of the row: the person sees the chat title,
      // the id is the sessions' business — kept on the row and its tooltip for
      // diagnosis, and in this post so the page can carry it.
      const who = `${reply ? 'Reply to' : 'To'} ${res.to.name}${folder}`;
      const state = res.status === 'queued' ? 'queued — it is busy' : 'delivered';
      this.push({ k: 'msg', cls: 'out', who, text, state, toId: res.to.id });
      this.send('relay-out', text, { who, state, toId: res.to.id });
      return;
    }
    const reason = relayFailure(res, to);
    this.push({
      k: 'msg',
      cls: 'out',
      who: 'Not delivered',
      text: reason,
      state: 'failed',
      bad: true,
    });
    this.send('relay-out', reason, { who: 'Not delivered', state: 'failed', bad: true });
  }

  /** D49cq: publish the title, task, mode and busy state to the registry. */
  private stateChanged(): void {
    this.live?.refresh();
  }

  /** Message rows, for the History page's per-tab count. */
  get messageCount(): number {
    // D49je: working notes are transcript-only and are not counted.
    return this.log.filter((e) => e.k === 'msg' && e.cls !== 'work').length;
  }

  /** The editor tab label follows the conversation title. */
  private applyPanelTitle(): void {
    this.panel.title = this.displayName;
  }

  /**
   * D49cb: the model's one sanctioned way to ask for a different mode.
   *
   * The change happens HERE and only after the card is answered, so the model
   * cannot switch anything — it can ask. The note is the tool result it reads:
   * a yes names the mode now in force, which is what ends the stale belief a
   * run otherwise carries until its next refused call.
   */
  private async requestMode(req: {
    mode: Mode;
    reason: string;
  }): Promise<{ ok: boolean; note: string }> {
    const from = this.mode;
    if (req.mode === from) {
      return { ok: false, note: `request_mode: Plato is already in ${from} mode.` };
    }
    if (this.pendingModeRequest !== null) {
      return { ok: false, note: 'request_mode: a mode request is already open. Wait for the user.' };
    }
    if (this.modeRequestsThisRun >= 3) {
      return {
        ok: false,
        note: 'request_mode: the user has answered three mode requests this run. Do not ask again; say in one sentence what you would do if the mode allowed it.',
      };
    }
    this.modeRequestsThisRun += 1;
    const allow = await this.askModeRequest({ mode: req.mode, reason: req.reason });
    this.runBus?.emit({
      type: 'mode-requested',
      runId: this.currentRunId,
      from,
      to: req.mode,
      approved: allow,
    });
    if (!allow) {
      // The card is gone; the conversation keeps the decision. Without this a
      // reload loses the fact that Plato asked at all.
      const declined = `Plato asked to switch to ${req.mode} — the user declined.`;
      this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: declined });
      // D49bz's rule: a notice that is persisted but never posted appears only
      // after a reload. The user must see the answer now.
      this.send('notice', declined);
      return {
        ok: false,
        note: `The user declined. Plato is still in ${from} mode. Do not ask again for ${req.mode} in this run; say in one sentence what you would do if it were permitted, and continue with what this mode allows.`,
      };
    }
    await this.applyMode(req.mode, 'request');
    return {
      ok: true,
      note: `The user approved. Plato is now in ${this.mode} mode. Continue the task.`,
    };
  }

  /** Draws the mode card and resolves with the user's answer. */
  private askModeRequest(req: { mode: Mode; reason: string }): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.pendingModeRequest = resolve;
      // Recorded BEFORE the promise, as the question card's row is, so a reload
      // rebuilds the card the host is still waiting on.
      this.push({ k: 'mode-open', current: this.mode, mode: req.mode, reason: req.reason });
      void this.panel.webview.postMessage({
        type: 'mode-request',
        current: this.mode,
        mode: req.mode,
        reason: req.reason,
      });
    });
  }

  /**
   * D49cb: the one place the mode changes, whether the user picked it or
   * approved the model's request. Returns whether it actually changed.
   *
   * A click on the row already in force is NOT a switch, so it writes no line
   * and records no event — a record that invented a change would be worse than
   * a silent no-op.
   */
  private async applyMode(next: Mode, via: 'picker' | 'request'): Promise<boolean> {
    const from = this.mode;
    if (next === from) return false;
    this.mode = next;
    this.sessionWrites.clear();
    this.sessionApprovals.clear();
    // D49bj: the choice outlives the panel, as the model choice does. It
    // belongs to this tab, not to the window.
    void this.ctx.workspaceState.update(tabModeKey(this.tabId), next);
    // D49cb: a switch the MODEL asked for changes host state without a click in
    // this view, so the picker has to be told. Without this message the chip
    // still read `plan` while the permission table was `edit` — the same silent
    // disagreement D49bj removed for reloads, through a different door. A picker
    // click sends it too; setMode is idempotent, so the echo costs nothing.
    this.send('mode-state', next);
    // D49ca: the line says when the change takes effect. The mode is read at
    // every tool decision, so a live run picks it up at its next call — but a
    // card already on screen keeps its verdict, and an idle click starts
    // nothing. D49cb adds the third case: a request the user approved is a
    // different story from the user's own click, and the line says so.
    const live = this.runBus !== null && this.currentRunId !== '';
    const line = via === 'request'
      ? `Mode: ${next} — the user approved Plato's request.`
      : live
        ? `Mode: ${next} — applies from the next tool call.`
        : `Mode: ${next} — applies from your next message.`;
    // D49bj: the switch is part of the conversation's story, so it is WRITTEN
    // DOWN and not only shown. The same push-then-send pair the stuck nudge
    // uses: one line live, one on replay.
    this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: line });
    // D49ca: the run's own record is a structured event, not a notice. Between
    // runs the transcript does not exist yet, so the change waits for the next
    // one and is emitted after its header.
    const at = new Date().toISOString();
    if (live) {
      this.runBus?.emit({
        type: 'mode-changed',
        runId: this.currentRunId,
        from,
        to: next,
        at,
        via,
      });
    } else {
      this.pendingModeChanges.push({ from, to: next, at, via });
    }
    this.send('notice', line);
    // D49cq: the mode is part of what the peer list reports.
    this.stateChanged();
    // Box 2 (2026-12-03): edit is the first mode a grant may be offered in, so
    // a skill loaded in plan or auto is asked at the first edit moment — before
    // the tool call that the switch was for.
    if (next === 'edit') await this.currentSkillRuntime?.askPendingGrants();
    return true;
  }

  /**
   * 2026-12-07: stage an editor selection for the next message. The host owns
   * the item; the page only draws the chip, exactly as it does for files.
   */
  addSelection(sel: PendingSelection): void {
    // R&D (2026-12-07): the same file and range is one item, not two; and a
    // selection counts toward the same per-message cap as a file, which is
    // why the count includes every kind.
    if (
      this.pendingSelections.some(
        (p) =>
          p.path === sel.path &&
          p.startLine === sel.startLine &&
          p.endLine === sel.endLine,
      )
    ) {
      return;
    }
    const held =
      this.pendingAttachments.length +
      this.pendingSelections.length +
      this.pendingImages.length +
      this.pendingPdfs.length;
    if (held >= MAX_MESSAGE_ATTACH_FILES) {
      void vscode.window.showWarningMessage(
        'One message holds at most ' +
          MAX_MESSAGE_ATTACH_FILES +
          ' attachments.',
      );
      return;
    }
    this.pendingSelections.push(sel);
    const chip = {
      type: 'attach-selection',
      id: sel.id,
      name: sel.label,
      size: sel.body.length,
    };
    // The command can open the chat from closed: the page is not listening
    // yet, and the restore would erase a chip drawn before it. Hold the chip
    // and flush it on ready.
    if (!holdChipPost(this.heldChipPosts, this.pageReady, chip)) {
      void this.panel.webview.postMessage(chip);
    }
    this.noticeStagedWithoutProvider('selection');
  }

  /**
   * 2026-12-09: with no provider configured the page hides the composer, so a
   * staged selection or quote would otherwise look like nothing happened.
   *
   * The two hosts take different channels, because their information message
   * is not the same thing: in VS Code it is a non-modal toast; in Visual
   * Studio the shell renders it as a MODAL dialog, which is the kind of
   * interruption the founder rejected for informational moments. That host
   * gets a line on the connect card instead — the page draws it from the
   * shared source, next to the button that opens Providers.
   */
  private noticeStagedWithoutProvider(kind: 'selection' | 'quote'): void {
    if (readConnections().length > 0) return;
    if (this.opts.capabilities.host === 'vs') {
      this.requestStagedNote();
      return;
    }
    const what = kind === 'quote' ? 'Quote' : 'Selection';
    void vscode.window
      .showInformationMessage(
        what + ' added to your next message. Connect a provider to send it.',
        'Open Providers',
      )
      .then((pick) => {
        if (pick !== 'Open Providers') return;
        this.panel.reveal();
        this.ensureHomeWatch();
        void this.sendSettings(undefined, true);
      });
  }

  /**
   * 2026-12-09: ask the page to draw the staged-items line, but only when the
   * line would be true. A chip held while the page loaded is not in its DOM
   * yet, so the request is repeated after the held-chip flush — otherwise the
   * cold-open case (the chat is created by this very command) shows nothing.
   */
  private requestStagedNote(): void {
    if (this.opts.capabilities.host !== 'vs') return;
    if (readConnections().length > 0) return;
    const waiting =
      this.pendingSelections.length +
      this.pendingAttachments.length +
      this.pendingImages.length +
      this.pendingPdfs.length;
    if (waiting === 0) return;
    void this.panel.webview.postMessage({ type: 'staged-waiting' });
  }

  private send(type: string, text?: unknown, meta?: Record<string, unknown>): void {
    try {
      void this.panel.webview.postMessage({
        type,
        text,
        // D47f: optional extras (e.g. a philosopher notice's colour) ride beside
        // `text` so existing handlers that read only `text` are unaffected.
        ...(meta ? { meta } : {}),
      });
    } catch {
      // D49bn: the panel can be GONE while the host still has things to say —
      // closing the tab is exactly when that happens, because the teardown sends
      // as it releases cards. Posting to a disposed webview throws, and letting
      // that escape abandons the teardown halfway: `dispose()` never reached its
      // `cancel()`, so the run it was stopping kept going. Found by field case
      // 28, which reported the run as `complete` while the panel-close notice sat
      // right there in the same transcript.
    }
  }

  // ---- D44a/D44c: paperclip attachment + real slash commands ------------

  private async postSlashMeta(): Promise<void> {
    // D49ba: the tool-word table travels with the menu, for the same reason — the
    // view is a plain script with no imports, and one table beats two.
    void this.panel.webview.postMessage({
      type: 'tool-words',
      words: toolWordsForView(),
    });
    // Skills (2026-12-02, S-F3/S-F4): built-ins first, then bare skills, then
    // qualified ones — core's `menu` already orders the last two. A skill row
    // carries its source tag in `meta` and its description in `sub`, and is
    // marked `kind: 'skill'` so the view inserts it rather than running it:
    // an imported skill usually wants arguments.
    await this.skillsReady;
    const skillRows = (this.skillsState?.catalog.menu ?? []).map((row) => ({
      kind: 'skill' as const,
      id: row.name,
      label: `/${row.name}`,
      meta: row.tag,
      sub: row.summary,
      ...(row.argumentHint === undefined ? {} : { hint: row.argumentHint }),
    }));
    void this.panel.webview.postMessage({
      type: 'slash-meta',
      commands: [
        ...slashMenu(),
        // The editor's own page command. It is not in core's table because
        // core's slash commands are actions every host can run; this one
        // renders the shared editor's skills page.
        {
          id: 'skills',
          label: 'Skills',
          usage: '/skills',
          blurb: 'See the imported skills and choose which ones Plato may use',
        },
        // D49ig: the header's New chat button, reachable from the composer.
        // `/clear` is an alias; the row reads as the action it is.
        {
          id: 'new',
          label: 'New chat',
          usage: '/new or /clear',
          alias: 'clear',
          blurb: 'Start a new conversation; this one stays in History',
        },
        ...skillRows,
      ],
    });
  }

  private workspaceRoot(): string | null {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
  }

  /** D46: Plato's own home folder (`~/.plato`) — personal state + config, never committed. */
  private homePlatoDir(): string {
    return homePlatoDir();
  }

  /** D46: stable per-project key for invisible home state (transcripts). */
  private projectKey(root: string): string {
    return createHash('sha1').update(root).digest('hex').slice(0, 8);
  }

  /** Stat-only existence probe — never reads a body (a giant PLATO.md must not be slurped). */
  private async existsAt(root: string, rel: string): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(vscode.Uri.joinPath(vscode.Uri.file(root), rel));
      return true;
    } catch {
      return false;
    }
  }

  /** D47: atomic writer for Plato's home config files (creates ~/.plato). */
  private async writeHomeFile(name: string, body: string): Promise<void> {
    const dir = this.homePlatoDir();
    await vscode.workspace.fs.createDirectory(vscode.Uri.file(dir));
    await vscode.workspace.fs.writeFile(
      vscode.Uri.file(join(dir, name)),
      Buffer.from(body, 'utf8'),
    );
    this.lastHomeWrite = Date.now();
  }

  /**
   * D47: live yaml→UI sync — the raw-yaml surface is "Open file, edit there",
   * so a watcher on the two config files re-reads + re-pushes the Settings
   * state whenever the file changes externally. Armed lazily (idempotent),
   * only once ~/.plato exists (a save creates it, then arms); disposed with
   * the panel. Events within 500ms of our own write are the save echo.
   */
  private ensureHomeWatch(): void {
    if (this.homeWatchers.length > 0) {
      return;
    }
    const dir = this.homePlatoDir();
    const arm = () => {
      if (this.homeWatchers.length > 0) {
        return;
      }
      const refresh = () => {
        if (Date.now() - this.lastHomeWrite < 500) {
          return;
        }
        void this.sendSettings();
      };
      for (const name of ['DUO.yaml', 'ACADEMY.yaml', 'mcp.json']) {
        const w = vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(vscode.Uri.file(dir), name),
        );
        w.onDidChange(refresh);
        w.onDidCreate(refresh);
        w.onDidDelete(refresh);
        this.homeWatchers.push(w);
      }
    };
    void vscode.workspace.fs.stat(vscode.Uri.file(dir)).then(
      arm,
      () => { /* no ~/.plato yet — the first save creates it, then arms */ },
    );
  }

  /**
   * D46: read-only project-file state for the Settings → Orchestration worker
   * block. Stat-only. `plato` reports which PLATO.md layer is in effect:
   * project file, the global ~/.plato default, or the bundled default.
   */
  private async workersState(): Promise<{
    noRoot: boolean;
    project: 'ok' | 'copy' | 'missing';
    global: 'ok' | 'copy' | 'missing';
    agentsFile: 'AGENTS.md' | 'CLAUDE.md' | null;
  }> {
    const root = this.workspaceRoot();
    if (root === null) {
      return { noRoot: true, project: 'missing', global: 'missing', agentsFile: null };
    }
    // D49jj: both user files load now, broadest first. A file byte-identical
    // to a bundled default is skipped by core and reported as 'copy' here.
    const stateOf = async (dir: string): Promise<'ok' | 'copy' | 'missing'> => {
      const r = await loadProjectFile('PLATO.md', dir, DEFAULT_READ_BYTES);
      if (!r.found) return 'missing';
      return isFormerDefaultBody(r.body) ? 'copy' : 'ok';
    };
    const project = await stateOf(root);
    const global = await stateOf(this.homePlatoDir());
    const agentsFile = (await this.existsAt(root, 'AGENTS.md'))
      ? 'AGENTS.md'
      : (await this.existsAt(root, 'CLAUDE.md'))
        ? 'CLAUDE.md'
        : null;
    return { noRoot: false, project, global, agentsFile };
  }

  /**
   * D49jj: /system-prompt, the Settings → Workers row and the empty-composer
   * card all open the read-only Worker prompt view: every part of the prompt
   * a run sends, in send order, and its size. It used to write the bundled
   * default into PLATO.md, which is how copies of the old built-in prompt
   * ended up on disk; under the additive hierarchy (D49jh) such a copy would
   * be sent on top of the bundled guidance. Nothing is written here.
   */
  private async openPlato(feedback: 'settings' | 'chat'): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) {
      if (feedback === 'settings') {
        void this.sendSettings('Open a workspace folder before viewing the worker prompt.');
      } else {
        this.send('notice', 'Open a workspace folder before using /system-prompt.');
      }
      return;
    }
    await this.sendSystemPromptView();
  }

  /** The machine facts a run tells the worker (D49dk), shared by the run and the view. */
  private workerEnv(root: string): { platform: string; shell: string; root: string } {
    return {
      platform: process.platform,
      shell:
        process.platform === 'win32'
          ? 'cmd.exe via %COMSPEC%'
          : '/bin/bash -c',
      root,
    };
  }

  /**
   * D49jj: the watchers the configured mode would start, named for the view's
   * Team paragraph. A broken Duo/Academy file names nobody here — the run
   * itself reports that error when it starts.
   */
  private previewWatchers(ref: string): { mode: 'solo' | 'duo' | 'academy'; watchers: string[] } {
    const mode = vscode.workspace
      .getConfiguration('plato')
      .get<'solo' | 'duo' | 'academy'>('orchestration', 'solo');
    if (mode === 'duo') {
      try {
        const duoCfg = loadDuoConfig(this.homePlatoDir());
        const raw = duoCfg !== null ? duoCfg.philosopher : defaultDuoPhilosopher();
        return { mode, watchers: [duoObserverSpec(raw, ref).name] };
      } catch {
        return { mode, watchers: [] };
      }
    }
    if (mode === 'academy') {
      try {
        const team = loadTeamConfig(this.homePlatoDir());
        if (team !== null) {
          return {
            mode,
            watchers: team.members.filter((m) => m.kind === 'philosopher').map((m) => m.name),
          };
        }
      } catch {
        /* a broken Academy file has no watchers to name */
      }
    }
    return { mode, watchers: [] };
  }

  /** Build and post the Worker prompt view from the files as they are now. */
  private async sendSystemPromptView(): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) return;
    const home = this.homePlatoDir();
    const env = this.workerEnv(root);
    const team = this.previewWatchers(this.effectiveModel());
    const role = await buildWorkerRole({
      root,
      globalConfigDir: home,
      modeRequest: true,
      team,
      env,
    });
    const read = async (dir: string, name: string): Promise<string | null> => {
      const r = await loadProjectFile(name, dir, DEFAULT_READ_BYTES);
      return r.found ? r.body : null;
    };
    const agentTexts: Record<string, string | null> = {};
    for (const rel of AGENT_CANDIDATES) {
      agentTexts[rel] = await read(root, rel);
    }
    const view = buildPromptView({
      role,
      globalText: await read(home, 'PLATO.md'),
      projectText: await read(root, 'PLATO.md'),
      agentTexts,
      modeText: modeParagraph(true),
      teamText: teamParagraph(team),
      envText: environmentParagraph(env),
    });
    this.promptViewOpen = true;
    void this.panel.webview.postMessage({ type: 'system-prompt', view });
  }

  /**
   * D49jj: "Edit my PLATO.md" — opens this project's PLATO.md in the editor;
   * when it does not exist yet, creates it from core's short starter
   * (PLATO_MD_STARTER), never from the bundled guidance. AGENTS.md and
   * CLAUDE.md are never written.
   */
  private async editPlato(feedback: 'settings' | 'chat'): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) {
      this.send('notice', 'Open a workspace folder before editing PLATO.md.');
      return;
    }
    const file = vscode.Uri.joinPath(vscode.Uri.file(root), 'PLATO.md');
    let created = false;
    try {
      await vscode.workspace.fs.stat(file);
    } catch {
      try {
        await vscode.workspace.fs.writeFile(file, Buffer.from(PLATO_MD_STARTER, 'utf8'));
        created = true;
      } catch (e) {
        const why = e instanceof Error ? e.message : 'error';
        if (feedback === 'settings') {
          void this.sendSettings(`Could not create PLATO.md — ${why}`);
        } else {
          this.send('error', `Could not create PLATO.md — ${why}`);
        }
        return;
      }
    }
    if (created) {
      const line = 'PLATO.md created from the short starter — add the rules for this project to it.';
      if (feedback === 'settings') void this.sendSettings(line);
      else this.send('notice', line);
      // The file now exists: the empty-composer card and the open view (if
      // any) must see it without a reload.
      await this.postProjFiles();
      if (this.promptViewOpen) void this.sendSystemPromptView();
    }
    void vscode.window.showTextDocument(file);
  }

  /**
   * D49jj: the former-default notice. A file announced once (by its sha256,
   * remembered for this workspace) is never announced again; the copy is only
   * reported, never changed, until the user clicks Reset to built-in.
   */
  private promptCopiesNotified(): string[] {
    return this.ctx.workspaceState.get<string[]>('plato.promptCopiesNotified', []);
  }

  private async announceFormerDefaultIfPresent(which: 'project' | 'global'): Promise<void> {
    const root = this.workspaceRoot();
    const dir = which === 'global' ? this.homePlatoDir() : root;
    if (dir === null) return;
    const r = await loadProjectFile('PLATO.md', dir, DEFAULT_READ_BYTES);
    if (!r.found || !isFormerDefaultBody(r.body)) return;
    const file: FormerDefaultFile = {
      source: which === 'global' ? 'global' : 'disk',
      path: which === 'global' ? '~/.plato/PLATO.md' : 'PLATO.md',
      sha256: createHash('sha256').update(r.body, 'utf8').digest('hex'),
    };
    // Keyed by file AND content: the project file and ~/.plato/PLATO.md can
    // both hold the same old default, and each one has its own Reset.
    const key = which + ':' + file.sha256;
    const notified = this.promptCopiesNotified();
    if (notified.includes(key)) return;
    // Recorded BEFORE the card is shown, so a reload mid-notice cannot repeat it.
    await this.ctx.workspaceState.update('plato.promptCopiesNotified', [
      ...notified,
      key,
    ]);
    const text = formerDefaultNotice(file);
    const editLabel = which === 'global' ? 'Edit ~/.plato/PLATO.md' : 'Edit PLATO.md';
    this.push({ k: 'prompt-copy-open', which, text, editLabel });
    void this.panel.webview.postMessage({ type: 'prompt-copy', which, text, editLabel });
  }

  /** Check both user PLATO.md files when the chat opens. */
  private async checkFormerDefaultPlato(): Promise<void> {
    if (this.workspaceRoot() === null) return;
    await this.announceFormerDefaultIfPresent('global');
    await this.announceFormerDefaultIfPresent('project');
  }

  /** True for core's bus notice about a skipped former-default PLATO.md. */
  private isFormerDefaultNotice(text: string): boolean {
    return (
      text === formerDefaultNotice({ source: 'disk', path: 'PLATO.md', sha256: '' }) ||
      text === formerDefaultNotice({ source: 'global', path: '~/.plato/PLATO.md', sha256: '' })
    );
  }

  /**
   * D49jj: Reset to built-in, clicked by the user. Saves PLATO.md.bak beside
   * the file, then writes core's short starter in its place. The check is made
   * again on the file as it is NOW: a file that changed since the notice is
   * the user's own rules and is left alone.
   */
  private async resetPromptCopy(which: 'project' | 'global'): Promise<void> {
    const root = this.workspaceRoot();
    const abs =
      which === 'global'
        ? join(this.homePlatoDir(), 'PLATO.md')
        : root === null
          ? null
          : join(root, 'PLATO.md');
    const label = which === 'global' ? '~/.plato/PLATO.md' : 'PLATO.md';
    if (abs === null) {
      this.finishPromptCopy('Open a workspace folder first; nothing was changed.');
      return;
    }
    let current: string | null = null;
    try {
      current = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(abs))).toString('utf8');
    } catch {
      current = null;
    }
    if (current === null) {
      this.finishPromptCopy(`${label} was not found, so nothing was changed.`);
      return;
    }
    if (!isFormerDefaultBody(current)) {
      this.finishPromptCopy(
        `${label} has changed since the notice, so nothing was reset. It is your own file now.`,
      );
      return;
    }
    try {
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(abs + '.bak'),
        Buffer.from(current, 'utf8'),
      );
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(abs),
        Buffer.from(PLATO_MD_STARTER, 'utf8'),
      );
    } catch (e) {
      const why = e instanceof Error ? e.message : 'error';
      this.finishPromptCopy(`Could not reset ${label} — ${why}`);
      return;
    }
    this.finishPromptCopy(
      `${label} is now the short starter. The old copy is saved as ${label}.bak.`,
    );
    await this.postProjFiles();
    void this.sendSettings();
    if (this.promptViewOpen) void this.sendSystemPromptView();
  }

  /** The Reset (or its refusal) is reported like every other answered card. */
  private finishPromptCopy(text: string): void {
    this.push({ k: 'msg', cls: 'sys', who: 'Plato', text });
    this.push({ k: 'prompt-copy-done' });
    this.send('notice', text);
    void this.panel.webview.postMessage({ type: 'prompt-copy-done' });
  }

  /** "Not now": the notice is closed and the file is left as it is. */
  private dismissPromptCopy(): void {
    this.push({ k: 'prompt-copy-done' });
    void this.panel.webview.postMessage({ type: 'prompt-copy-done' });
  }

  /** Tell the page whether a project rule file exists (empty-composer card). */
  private async postProjFiles(): Promise<void> {
    const root = this.workspaceRoot();
    const present =
      root !== null &&
      ((await this.existsAt(root, 'PLATO.md')) ||
        (await this.existsAt(root, 'AGENTS.md')) ||
        (await this.existsAt(root, 'CLAUDE.md')));
    void this.panel.webview.postMessage({
      type: 'proj-files',
      noRoot: root === null,
      present,
    });
  }

  /**
   * Validate + collect attached files. The deny-list and caps are checked at
   * attach time so refusals surface immediately; content is re-read at send.
   *
   * Limits (2026-11-30): every accepted file reports its size, whatever its
   * kind, so the composer can show a per-file size and a message total. A file
   * over a cap is refused in a sentence that names the file, its size, the
   * limit and the way forward.
   */
  private async attachFiles(
    root: string,
    paths: string[],
  ): Promise<{
    accepted: { path: string; name: string; image?: boolean; pdf?: boolean; size?: number }[];
    rejected: { path: string; error: string; sentence?: string }[];
  }> {
    const accepted: { path: string; name: string; image?: boolean; pdf?: boolean; size?: number }[] = [];
    const rejected: { path: string; error: string; sentence?: string }[] = [];
    for (const raw of paths) {
      // D49cd: a file the user PICKED may live anywhere on disk. The workspace
      // rule is for tool calls the model makes, not for a screenshot on the
      // Desktop; telling the user to move it into the project is not an answer.
      // A relative path that escapes with `..` is still refused: that form is
      // ambiguous, and an absolute path is the honest way to name an outside
      // file. Every other guard below applies to both forms.
      const target = attachmentTarget(raw);
      if ('error' in target) {
        rejected.push({ path: raw, error: target.error });
        continue;
      }
      const { stored, name } = target;
      const absolute = isAbsoluteAttachmentPath(stored);
      if (isSecretPath(stored)) {
        rejected.push({ path: stored, error: 'on the secret deny-list' });
        continue;
      }
      if (this.pendingAttachments.includes(stored)) continue; // already attached
      if (this.pendingImages.includes(stored)) continue;
      if (this.pendingPdfs.includes(stored)) continue;

      const abs = absolute ? stored : join(root, stored);
      const rawSize = await this.sizeOf(abs);
      // Limits (2026-11-30): one message holds at most MAX_MESSAGE_ATTACH_FILES files,
      // of every kind together.
      if (
        this.pendingAttachments.length +
          this.pendingSelections.length +
          this.pendingImages.length +
          this.pendingPdfs.length >=
        MAX_MESSAGE_ATTACH_FILES
      ) {
        rejected.push({
          path: stored,
          error: `over the ${MAX_MESSAGE_ATTACH_FILES}-file cap`,
        });
        continue;
      }
      // ...and at most MAX_MESSAGE_ATTACH_BYTES of raw bytes, all kinds
      // together, checked on the files as they are now. The refusal names the
      // total this message would hold and the way forward.
      const tooMuch = async (size: number): Promise<boolean> => {
        const total = (await this.pendingBytes(root)) + size;
        if (total <= MAX_MESSAGE_ATTACH_BYTES) return false;
        rejected.push({
          path: stored,
          error:
            'over the ' + humanBytes(MAX_MESSAGE_ATTACH_BYTES) + ' message limit',
          sentence:
            'These files add up to ' +
            humanBytes(total) +
            '. One message can hold ' +
            humanBytes(MAX_MESSAGE_ATTACH_BYTES) +
            ' — remove a file, or send it in a second message.',
        });
        return true;
      };

      // D49o: validated HERE, not at send time, so a bad image is refused while
      // the user is still looking at the picker.
      //
      // Image round (2026-12-01): the image is NORMALISED here and the result
      // is kept in the attachment store. What the message sends, and what every
      // later replay reads, is that stored copy — the source path is display
      // only from this point on. A refusal is core's own sentence, shown in
      // the slot the attach result already uses; there is no second dialog.
      if (looksLikeImage(stored)) {
        const normal = await this.normaliseAttachedImage(abs);
        if ('reason' in normal) {
          // Offered as an image, so it must BE one. No silent fall back to the
          // text path — that would attach a corrupt PNG as mojibake.
          rejected.push({ path: stored, error: normal.reason, sentence: normal.reason });
          continue;
        }
        if (await tooMuch(normal.stored.bytes)) continue;
        this.pendingImages.push(stored);
        this.pendingImageStore.set(stored, {
          stored: normal.stored,
          sourceSha256: normal.sourceSha256,
        });
        accepted.push({ path: stored, name, image: true, size: normal.stored.bytes });
        continue;
      }

      // Limits (2026-11-30): a PDF is the bytes' claim, not the name's. A file
      // saved as `.txt` that starts with %PDF- is a document the user meant.
      if (await this.sniffPdf(abs)) {
        if (rawSize !== null && rawSize > MAX_PDF_BYTES) {
          rejected.push({
            path: stored,
            error:
              humanBytes(rawSize) + ' is over the ' + humanBytes(MAX_PDF_BYTES) + ' limit',
            sentence:
              name + ' is ' + humanBytes(rawSize) + '. One PDF can be at most '
              + humanBytes(MAX_PDF_BYTES) + '.',
          });
          continue;
        }
        const doc = await this.loadPdfFile(abs);
        if (!doc.ok) {
          rejected.push({ path: stored, error: doc.reason });
          continue;
        }
        if (await tooMuch(doc.bytes)) continue;
        this.pendingPdfs.push(stored);
        accepted.push({ path: stored, name, pdf: true, size: doc.bytes });
        continue;
      }

      // Office guard (2026-12-02): a Word, Excel, PowerPoint or OpenDocument
      // file is a ZIP or OLE container. Read as text it reached the model as
      // replacement characters; core names the conversion and the file is
      // refused here, before the text path, without being decoded.
      const office = await this.officeRefusal(abs, name);
      if (office !== null) {
        rejected.push({ path: stored, error: office, sentence: office });
        continue;
      }

      let body: string | null = null;
      let why = 'unreadable';
      if (absolute) {
        const r = await this.readOutsideText(stored);
        if (r.ok) body = r.body;
        else why = r.reason;
      } else {
        const r = await loadProjectFile(stored, root, MAX_TEXT_ATTACH_BYTES);
        if (r.found) body = r.body;
        else {
          why =
            r.source === 'too-big' || r.source === 'io'
              ? r.error
              : r.source === 'missing'
                ? 'file not found (ENOENT)'
                : 'unreadable';
        }
      }
      if (body === null) {
        rejected.push({ path: stored, error: why });
        continue;
      }
      // Limits (2026-11-30): the chip shows it, and the composer's total adds
      // it. The bytes that travel are the UTF-8 bytes of the body that was read.
      const bodyBytes = Buffer.byteLength(body, 'utf8');
      if (await tooMuch(bodyBytes)) continue;
      this.pendingAttachments.push(stored);
      accepted.push({ path: stored, name, size: bodyBytes });
    }
    return { accepted, rejected };
  }

  /**
   * Normalise one picked image and keep the result in the attachment store
   * (2026-12-01, the image round).
   *
   * The source cap is checked on its stat first, so a file over 20 MB is
   * refused without being read; the normaliser then decides the rest from the
   * bytes (type, pixel cap, decode) and says why in a sentence a person can
   * read. A store failure is a sentence too — the picker's one slot is the
   * only place an attach answers.
   */
  private async normaliseAttachedImage(abs: string): Promise<
    { stored: StoredImage; sourceSha256: string } | { reason: string }
  > {
    const root = this.workspaceRoot();
    if (root === null) return { reason: 'open a folder before attaching an image' };
    let size: number;
    try {
      const st = await stat(abs);
      if (!st.isFile()) return { reason: 'that is not a file' };
      size = st.size;
    } catch (e) {
      return { reason: readErrorReason(e) };
    }
    if (size > MAX_IMAGE_BYTES) {
      // The same words `normaliseImage` uses for a source over the cap. It is
      // repeated here because the file is not read at all — the cap is a
      // guard, not a verdict after loading a file that could be a gigabyte.
      return {
        reason:
          'this image is ' + humanBytes(size) + '; the limit for one image is ' +
          humanBytes(MAX_IMAGE_BYTES),
      };
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(abs);
    } catch (e) {
      return { reason: readErrorReason(e) };
    }
    const normal = await normaliseImage(bytes);
    if (!normal.ok) return { reason: normal.reason };
    try {
      const stored = await storeNormalisedImage({
        home: this.homePlatoDir(),
        projectKey: this.projectKey(root),
        image: normal.image,
      });
      return {
        stored,
        sourceSha256: createHash('sha256').update(bytes).digest('hex'),
      };
    } catch (e) {
      return { reason: 'could not keep a copy of this image — ' + readErrorReason(e) };
    }
  }

  /**
   * A text attachment outside the workspace, read fresh at attach/send time.
   * The deny-list is applied by the caller (and again at send); the cap is the
   * same 200 KB the in-project path uses.
   */
  private async readOutsideText(
    abs: string,
  ): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
    let text: string;
    try {
      text = await readFile(abs, 'utf8');
    } catch (e) {
      // D49dj: name the cause, with the platform's own code.
      return { ok: false, reason: readErrorReason(e) };
    }
    if (text.length > MAX_TEXT_ATTACH_BYTES) {
      return {
        ok: false,
        reason:
          'A text file can be at most ' +
          humanBytes(MAX_TEXT_ATTACH_BYTES) +
          ' of text.',
      };
    }
    return { ok: true, body: text };
  }

  /**
   * D49o: read the pending images fresh, as bytes. A file that has become
   * unreadable or unsupported since it was attached is skipped rather than
   * failing the run — the user asked for a reply, not for an error about a
   * screenshot.
   */
  /**
   * D49o: read the pending images fresh, as bytes. A file that has become
   * unreadable or unsupported since it was attached is skipped rather than
   * failing the run — the user asked for a reply, not for an error about a
   * screenshot.
   *
   * Attachments (2026-11-30): each image also yields the STORED record — path,
   * name, size, mime and a digest of the bytes that were actually sent. The
   * digest is what a later replay checks before it re-sends a file, so a
   * changed file becomes a note instead of stale bytes passed off as current.
   */
  private async loadRunImages(
    paths: string[],
    root: string,
  ): Promise<
    { mime: ImageMime; data: string; att: Extract<CarriedAtt, { kind: 'image' }> }[]
  > {
    const out: {
      mime: ImageMime;
      data: string;
      att: Extract<CarriedAtt, { kind: 'image' }>;
    }[] = [];
    for (const rel of paths) {
      // D49cd: an absolute entry is a file the user picked by hand, anywhere on
      // disk; a relative one is still the workspace-scoped form.
      const outside = isAbsoluteAttachmentPath(rel);
      let pending = this.pendingImageStore.get(rel);
      if (pending === undefined) {
        // No attach record for this path — a message queued before the store
        // existed. Normalise and keep it now, exactly as the picker would
        // have; it still rides the turn.
        const abs = outside ? rel : join(root, rel);
        const normal = await this.normaliseAttachedImage(abs);
        if ('reason' in normal) continue;
        pending = { stored: normal.stored, sourceSha256: normal.sourceSha256 };
        this.pendingImageStore.set(rel, pending);
      }
      const { stored } = pending;
      let bytes: Buffer;
      try {
        // Image round (2026-12-01): the stored copy is what travels. The
        // source may have moved, changed or been deleted since the attach;
        // none of that can alter what was sent.
        bytes = await readStoredImage({
          home: this.homePlatoDir(),
          projectKey: this.projectKey(root),
          name: stored.name,
        });
      } catch {
        continue;
      }
      if (createHash('sha256').update(bytes).digest('hex') !== stored.sha256) {
        continue;
      }
      this.pendingImageStore.delete(rel);
      out.push({
        mime: stored.mime,
        data: bytes.toString('base64'),
        att: {
          kind: 'image',
          path: rel,
          name: outside ? basename(rel) : rel,
          size: stored.bytes,
          mime: stored.mime,
          digest: stored.sha256,
          storedName: stored.name,
          sourceSha256: pending.sourceSha256,
          width: stored.width,
          height: stored.height,
        },
      });
    }
    return out;
  }

  /**
   * Limits (2026-11-30): read the pending PDFs fresh, as documents. A file that
   * has become unreadable, changed its header or outgrown its cap since it was
   * attached is skipped — the refusal happened at attach, and a reply is still
   * what the user asked for.
   */
  private async loadRunPdfs(
    paths: string[],
    root: string,
  ): Promise<
    { doc: DocumentAttachment; att: Extract<CarriedAtt, { kind: 'pdf' }> }[]
  > {
    const out: {
      doc: DocumentAttachment;
      att: Extract<CarriedAtt, { kind: 'pdf' }>;
    }[] = [];
    for (const rel of paths) {
      const outside = isAbsoluteAttachmentPath(rel);
      const abs = outside ? rel : join(root, rel);
      const r = await this.loadPdfFile(abs);
      if (!r.ok) continue;
      const bytes = Buffer.from(r.data, 'base64');
      const name = outside ? basename(rel) : rel;
      out.push({
        // The wire wants the BASE name; a workspace-relative path keeps it as
        // its last segment, never the whole path.
        doc: { mime: 'application/pdf', data: r.data, name: this.baseNameOf(name) },
        att: {
          kind: 'pdf',
          path: rel,
          name,
          size: r.bytes,
          digest: createHash('sha256').update(bytes).digest('hex'),
        },
      });
    }
    return out;
  }

  private async openAttachmentPicker(): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) {
      this.send(
        'notice',
        noFolderNotice(this.opts.capabilities.host ?? 'vscode', 'attach the file again'),
      );
      return;
    }
    const picks = await vscode.window.showOpenDialog({
      canSelectMany: true,
      canSelectFiles: true,
      canSelectFolders: false,
      openLabel: 'Attach',
      defaultUri: vscode.Uri.file(root),
    });
    if (picks === undefined || picks.length === 0) return;
    const { accepted, rejected } = await this.attachFiles(
      root,
      picks.map((p) => p.fsPath),
    );
    void this.panel.webview.postMessage({ type: 'attach-result', accepted, rejected });
  }

  // ---- D49dj: local paths, pasted bytes and thumbnails -------------------

  /** The workspace roots a relative path may resolve against. */
  private workspaceRoots(): string[] {
    return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  }

  /** A path from a reply, resolved the way the renderer wrote it. */
  private resolveLocalPath(raw: string): string | null {
    const t = raw.trim();
    if (t.length === 0) return null;
    if (isAbsoluteAttachmentPath(t)) return t;
    const root = this.workspaceRoot();
    return root === null ? null : join(root, t);
  }

  /** True when the file is under a workspace folder — the thumbnail rule. */
  private insideWorkspace(abs: string): boolean {
    return this.underDir(abs, this.workspaceRoots());
  }

  /** Attachments: Plato's own pasted store is a resource root too (see `attach`). */
  private insidePastedStore(abs: string): boolean {
    return this.underDir(abs, [this.pastedDir()]);
  }

  /** Image round: `<home>/attachments` is a resource root too (see `attach`). */
  private insideAttachmentStore(abs: string): boolean {
    return this.underDir(abs, [join(this.homePlatoDir(), 'attachments')]);
  }

  /**
   * The absolute path of a stored image, or null when the row's name is not
   * one the store could have written. The same shape `readStoredImage`
   * enforces — a tampered row must not turn into a path anywhere else.
   */
  private storedImagePath(name: string): string | null {
    if (!/^[0-9a-f]{64}\.(?:jpg|png|webp|gif)$/.test(name)) return null;
    const root = this.workspaceRoot();
    if (root === null) return null;
    return join(
      attachmentStoreDir(this.homePlatoDir(), this.projectKey(root)),
      name,
    );
  }

  private underDir(abs: string, roots: readonly string[]): boolean {
    const norm = (p: string): string =>
      p.replace(/\\/g, '/').replace(/\/+$/, '');
    const target = norm(abs);
    return roots.some((root) => {
      const r = norm(root);
      return r.length > 0 && (target === r || target.startsWith(r + '/'));
    });
  }

  /** The base name of a path in EITHER separator form. */
  private baseNameOf(abs: string): string {
    const cut = Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\'));
    return cut >= 0 ? abs.slice(cut + 1) : abs;
  }

  /** Limits (2026-11-30): a file's raw size, or null when it cannot be read. */
  private async sizeOf(abs: string): Promise<number | null> {
    try {
      return (await stat(abs)).size;
    } catch {
      return null;
    }
  }

  /**
   * Limits (2026-11-30): a PDF is recognised by its header, never its name.
   * Only the first five bytes are read, so a large file costs nothing to sniff.
   */
  private async sniffPdf(abs: string): Promise<boolean> {
    let fh: Awaited<ReturnType<typeof open>> | null = null;
    try {
      fh = await open(abs, 'r');
      const head = Buffer.alloc(PDF_MAGIC.length);
      const { bytesRead } = await fh.read(head, 0, head.length, 0);
      return bytesRead === head.length && head.toString('latin1') === PDF_MAGIC;
    } catch {
      return false;
    } finally {
      await fh?.close();
    }
  }

  /**
   * Office guard (2026-12-02): core's sentence for a Word, Excel, PowerPoint
   * or OpenDocument container, or null when the bytes are not one. Only the
   * signature bytes are read — the file is never decoded as text.
   */
  private async officeRefusal(abs: string, name: string): Promise<string | null> {
    return officeRefusalAt(abs, name);
  }

  /**
   * Load one PDF as the document attachment core sends. Every guard a send
   * applies is here: the deny-list, the raw-byte cap and the header — a file
   * named `.pdf` that is not one is refused rather than sent as garbage.
   */
  private async loadPdfFile(
    abs: string,
  ): Promise<
    { ok: true; data: string; bytes: number } | { ok: false; reason: string }
  > {
    if (isSecretPath(abs)) return { ok: false, reason: 'on the secret deny-list' };
    let buf: Buffer;
    try {
      buf = await readFile(abs);
    } catch (e) {
      return { ok: false, reason: readErrorReason(e) };
    }
    if (buf.length > MAX_PDF_BYTES) {
      return { ok: false, reason: 'One PDF can be at most ' + humanBytes(MAX_PDF_BYTES) + '.' };
    }
    if (buf.subarray(0, PDF_MAGIC.length).toString('latin1') !== PDF_MAGIC) {
      return { ok: false, reason: 'not a PDF — the bytes do not start with %PDF-' };
    }
    return { ok: true, data: buf.toString('base64'), bytes: buf.length };
  }

  /**
   * Limits (2026-11-30): the raw bytes already attached to this message. The
   * aggregate cap is measured on the files as they are NOW, so a file replaced
   * by a larger one is measured as the larger one.
   */
  private async pendingBytes(root: string): Promise<number> {
    let total = 0;
    // Image round (2026-12-01): an image costs its NORMALISED size — that is
    // what the provider is sent, and what the person's limit is about. The
    // store record is the truth; a path with no record (a host that queued an
    // image before this round) is measured as the file is now.
    for (const p of this.pendingImages) {
      const recorded = this.pendingImageStore.get(p);
      if (recorded !== undefined) {
        total += recorded.stored.bytes;
        continue;
      }
      const abs = isAbsoluteAttachmentPath(p) ? p : join(root, p);
      const size = await this.sizeOf(abs);
      if (size !== null) total += size;
    }
    for (const p of [...this.pendingPdfs, ...this.pendingAttachments]) {
      const abs = isAbsoluteAttachmentPath(p) ? p : join(root, p);
      const size = await this.sizeOf(abs);
      if (size !== null) total += size;
    }
    return total;
  }

  /**
   * D49dj: attach paths the page was handed — a paste or a drop with real
   * paths, and the paperclip's testable door. The rules are `attachFiles`, so
   * the caps, the deny-list and the refusals are the same as the picker's.
   */
  private async attachPaths(paths: string[]): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) {
      this.send(
        'notice',
        noFolderNotice(this.opts.capabilities.host ?? 'vscode', 'attach the file again'),
      );
      return;
    }
    const { accepted, rejected } = await this.attachFiles(root, paths);
    void this.panel.webview.postMessage({
      type: 'attach-result',
      accepted,
      rejected,
    });
  }

  /** Where a pasted image is kept: Plato's own storage, swept after a week. */
  private pastedDir(): string {
    return join(this.homePlatoDir(), 'pasted');
  }

  /**
   * D49dj: a pasted image that arrived as BYTES (a screenshot, or a sandboxed
   * webview that gives no path). It is written to Plato's storage once, then
   * attached by path — so the conversation carries a normal attachment, and a
   * later run re-reads the file exactly as it does any other.
   */
  private async attachBytes(name: string, data: string): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) {
      this.send(
        'notice',
        noFolderNotice(this.opts.capabilities.host ?? 'vscode', 'attach the file again'),
      );
      return;
    }
    const buf = Buffer.from(data, 'base64');
    const refuse = (error: string, sentence?: string): void => {
      void this.panel.webview.postMessage({
        type: 'attach-result',
        accepted: [],
        rejected: [{ path: name || 'pasted file', error, ...(sentence ? { sentence } : {}) }],
      });
    };
    // Limits (2026-11-30): pasted bytes may be a PDF. The header decides, and
    // the stored copy keeps a `.pdf` name so the picker path sees the same file.
    const isPdf = buf.subarray(0, PDF_MAGIC.length).toString('latin1') === PDF_MAGIC;
    const mime = isPdf ? null : sniffImageMime(buf);
    if (mime === null && !isPdf) {
      refuse('not a PNG, JPEG, WebP, GIF or PDF — the bytes are not one of those');
      return;
    }
    const shownName = this.baseNameOf(name) || (isPdf ? 'pasted.pdf' : 'pasted-image');
    if (isPdf && buf.length > MAX_PDF_BYTES) {
      refuse(
        humanBytes(buf.length) + ' is over the ' + humanBytes(MAX_PDF_BYTES) + ' limit',
        shownName + ' is ' + humanBytes(buf.length) + '. One PDF can be at most '
          + humanBytes(MAX_PDF_BYTES) + '.',
      );
      return;
    }
    // Image round (2026-12-01): pasted bytes take the same road as a picked
    // file — written once, then normalised and stored by `attachFiles`, which
    // refuses with core's sentence if the image cannot be sent.
    const base = this.baseNameOf(name) || (isPdf ? 'pasted.pdf' : 'pasted-image');
    let safe = base.replace(/[^A-Za-z0-9._ -]+/g, '_').slice(0, 80);
    if (isPdf) {
      if (!/\.pdf$/i.test(safe)) safe += '.pdf';
    } else if (!looksLikeImage(safe)) {
      safe +=
        mime === 'image/png'
          ? '.png'
          : mime === 'image/jpeg'
            ? '.jpg'
            : mime === 'image/webp'
              ? '.webp'
              : '.gif';
    }
    const dir = this.pastedDir();
    await mkdir(dir, { recursive: true });
    const abs = join(
      dir,
      'pasted-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '-' + safe,
    );
    await writeFile(abs, buf);
    const { accepted, rejected } = await this.attachFiles(root, [abs]);
    if (rejected.length > 0) {
      // Do not leave a copy of a file the user was told was refused.
      try {
        await unlink(abs);
      } catch {
        // The sweep will collect it.
      }
    }
    void this.panel.webview.postMessage({
      type: 'attach-result',
      accepted,
      rejected,
    });
  }

  /**
   * D49dj: open a path a reply named. `vscode.open` is what shows an IMAGE in
   * the image viewer and text in an editor; a missing file is said in the chat
   * rather than opening an empty editor.
   */
  private async openLocalPath(raw: string): Promise<void> {
    const abs = this.resolveLocalPath(raw);
    const why = (reason: string): void => {
      this.send('notice', 'Could not open "' + raw + '" — ' + reason + '.');
    };
    if (abs === null) {
      why('open a folder first, so Plato can resolve a relative path');
      return;
    }
    try {
      const st = await stat(abs);
      if (!st.isFile()) {
        why('that is a folder, not a file');
        return;
      }
    } catch (e) {
      why(readErrorReason(e));
      return;
    }
    const uri = vscode.Uri.file(abs);
    // D49iv: a file link must reveal a copy that is already open (any visible
    // group) and must never open a second copy or a split beside the chat.
    // The plain vscode.open call picked the chat's own group (or split beside
    // it) and ignored an existing tab elsewhere. Hosts without the tab-group
    // API (the Visual Studio shim) keep the plain call.
    const groups = (
      vscode.window as unknown as {
        tabGroups?: {
          all?: Array<{
            viewColumn: number;
            isActive?: boolean;
            tabs?: Array<{ input?: { uri?: vscode.Uri; viewType?: string } }>;
          }>;
        };
      }
    ).tabGroups?.all;
    if (Array.isArray(groups) && groups.length > 0) {
      const norm = (s: string): string => s.replace(/\\/g, '/').replace(/\/+$/, '');
      const want = norm(abs);
      const samePath = (p: string): boolean => {
        const got = norm(p);
        return process.platform === 'linux'
          ? got === want
          : got.toLowerCase() === want.toLowerCase();
      };
      let openIn: number | null = null;
      let normalActive: number | null = null;
      let normalFirst: number | null = null;
      let activeAny: number | null = null;
      let firstAny: number | null = null;
      for (const g of groups) {
        const tabs = Array.isArray(g.tabs) ? g.tabs : [];
        const isChat = tabs.some(
          (t) => t.input !== undefined && t.input.viewType === 'platoChat',
        );
        if (firstAny === null) firstAny = g.viewColumn;
        if (g.isActive === true) activeAny = g.viewColumn;
        if (!isChat) {
          if (normalFirst === null) normalFirst = g.viewColumn;
          if (g.isActive === true && normalActive === null) {
            normalActive = g.viewColumn;
          }
        }
        for (const t of tabs) {
          const u = t.input?.uri;
          if (
            openIn === null &&
            u !== undefined &&
            typeof u.fsPath === 'string' &&
            samePath(u.fsPath)
          ) {
            openIn = g.viewColumn;
          }
        }
      }
      const column =
        openIn ??
        normalActive ??
        normalFirst ??
        activeAny ??
        firstAny;
      if (column !== null) {
        try {
          await vscode.commands.executeCommand('vscode.open', uri, {
            viewColumn: column,
            preserveFocus: false,
          });
          return;
        } catch {
          // fall through to the plain call
        }
      }
    }
    await vscode.commands.executeCommand('vscode.open', uri);
  }

  /**
   * D49ie: the @ menu's data — open editor tabs first, then the workspace
   * files, both as the paths they are inserted as. The file list comes from
   * the same ignore-aware walker the CLI's @ completion and the tools use, so
   * a protected file is never offered and the gitignore setting means the
   * same thing here. A tab inside the workspace is workspace-relative; a tab
   * outside it is its absolute path.
   */
  private sendFileList(): void {
    const root = this.workspaceRoot();
    const respectGitignore = vscode.workspace
      .getConfiguration('plato')
      .get<boolean>('search.respectGitignore', false);
    const files =
      root === null
        ? []
        : listWorkspace(root, '', { respectGitignore }).files.slice(0, FILE_LIST_MAX);
    const tabs: string[] = [];
    const seen = new Set<string>();
    const groups = (
      vscode.window as unknown as {
        tabGroups?: {
          all?: Array<{ tabs?: Array<{ input?: { uri?: vscode.Uri } }> }>;
        };
      }
    ).tabGroups?.all;
    if (Array.isArray(groups)) {
      for (const g of groups) {
        for (const t of g.tabs ?? []) {
          const uri = t.input?.uri;
          if (uri === undefined || uri.scheme !== 'file' || typeof uri.fsPath !== 'string') {
            continue;
          }
          if (!existsSync(uri.fsPath)) continue;
          let shown = uri.fsPath;
          if (root !== null) {
            const rel = relative(root, uri.fsPath);
            if (rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)) {
              shown = rel.split(sep).join('/');
            }
          }
          if (shown.length === 0 || seen.has(shown)) continue;
          seen.add(shown);
          tabs.push(shown);
        }
      }
    }
    void this.panel.webview.postMessage({
      type: 'file-list',
      tabs,
      files: files.filter((f) => !seen.has(f)),
      // D49iw: with "Read files outside the project" ON, the @ menu may also
      // complete an absolute path (`@/…`, `@~/…`) one folder at a time.
      outsideRead: this.outsideSetting('read'),
    });
  }

  /**
   * D49iw: one folder of an absolute @ path, while "Read files outside the
   * project" is ON. The page sends the shown directory prefix (`/…` or `~/…`,
   * ending in `/`) and the typed fragment after it; the host reads that ONE
   * folder (never a walk of the disk), skips dot-names and protected names,
   * and answers folders first, then files, each in name order, capped at the
   * menu limit (50). Off or not an absolute prefix: an empty answer.
   */
  private sendPathList(shownDir: string, fragment: string): void {
    const reply = (
      entries: Array<{ path: string; kind: 'dir' | 'file' }>,
    ): void => {
      void this.panel.webview.postMessage({
        type: 'path-list',
        dir: shownDir,
        fragment,
        entries,
      });
    };
    const readOn = this.outsideSetting('read');
    const shownOk =
      shownDir.length > 0 &&
      shownDir.endsWith('/') &&
      (shownDir.startsWith('/') || shownDir.startsWith('~/'));
    if (!readOn || !shownOk || /[\0\r\n]/.test(shownDir + fragment)) {
      reply([]);
      return;
    }
    const absDir = shownDir.startsWith('~/')
      ? join(homedir(), shownDir.slice(2))
      : shownDir;
    const want = fragment.toLowerCase();
    const dirs: string[] = [];
    const files: string[] = [];
    try {
      for (const ent of readdirSync(absDir, { withFileTypes: true })) {
        const name = String(ent.name);
        if (name.startsWith('.') || isSecretPath(name)) continue;
        if (!name.toLowerCase().startsWith(want)) continue;
        if (ent.isDirectory()) dirs.push(name);
        else if (ent.isFile()) files.push(name);
      }
    } catch {
      // a missing or unreadable folder offers nothing
    }
    dirs.sort();
    files.sort();
    const entries: Array<{ path: string; kind: 'dir' | 'file' }> = [];
    for (const name of dirs) {
      if (entries.length >= 50) break;
      entries.push({ path: shownDir + name, kind: 'dir' });
    }
    for (const name of files) {
      if (entries.length >= 50) break;
      entries.push({ path: shownDir + name, kind: 'file' });
    }
    reply(entries);
  }

  /**
   * D49dj: answer the page's question about paths it rendered. A thumbnail is
   * offered only for an image INSIDE the workspace — that is what a webview
   * resource root can serve, and it is what the image probe guards. Everywhere
   * else the path stays a link, and clicking it still opens the file.
   */
  private async sendPathInfo(paths: string[]): Promise<void> {
    const entries: { path: string; abs?: string; name?: string; thumb?: string }[] = [];
    for (const raw of paths.slice(0, 50)) {
      const abs = this.resolveLocalPath(raw);
      // D49if: the answer carries the whole path the host resolved, so the
      // page's hover tip can show it even when the reply wrote it relative.
      const withAbs = abs === null ? { path: raw } : { path: raw, abs };
      if (abs === null) {
        entries.push(withAbs);
        continue;
      }
      const name = this.baseNameOf(abs);
      if (!looksLikeImage(name) || !this.insideWorkspace(abs)) {
        entries.push(withAbs);
        continue;
      }
      const probe = await probeImageFile(abs, MAX_IMAGE_BYTES);
      if (!probe.ok) {
        entries.push(withAbs);
        continue;
      }
      entries.push({
        ...withAbs,
        name,
        thumb: this.panel.webview.asWebviewUri(vscode.Uri.file(abs)).toString(),
      });
    }
    void this.panel.webview.postMessage({ type: 'path-info', entries });
  }

  /**
   * D49if: open a web link from a reply in the system browser. Only http and
   * https are accepted — the renderer makes no other scheme a link, and this
   * is the second check. The shell's own opener is used: VS Code's
   * `env.openExternal`; a host without it (the Visual Studio shim, until its
   * shell adds one) says so instead of failing silently.
   */
  private async openExternalUrl(raw: string): Promise<void> {
    const url = raw.trim();
    if (!/^https?:\/\//i.test(url)) {
      return;
    }
    const env = (
      vscode as unknown as {
        env?: { openExternal?: (uri: vscode.Uri) => Thenable<boolean> };
      }
    ).env;
    if (env === undefined || typeof env.openExternal !== 'function') {
      this.send('notice', 'Could not open the link — this editor did not accept it.');
      return;
    }
    let ok = false;
    try {
      ok = await env.openExternal(vscode.Uri.parse(url));
    } catch {
      ok = false;
    }
    if (ok === false) {
      this.send('notice', 'Could not open the link — no browser accepted it.');
    }
  }

  /**
   * Attachments (2026-11-30): answer the page's hover for one message's
   * attachments.
   *
   * The text the preview shows is the STORED body — what was actually sent —
   * not a re-read that may have drifted. A file that has gone is said plainly.
   * The image rule is chosen here and stated once: a file that sits under a
   * resource root (a workspace folder, or Plato's own pasted store — both are
   * declared in `attach`) is served by `asWebviewUri`; anything else is inlined
   * as a data URI only up to `PREVIEW_INLINE_MAX`, because a webview cannot
   * load a file outside its roots and opening the whole filesystem to draw a
   * thumbnail is not a trade worth making. `file:` is never used.
   */
  private async sendAttachInfo(paths: string[]): Promise<void> {
    const stored = new Map<string, CarriedAtt>();
    for (const e of this.log) {
      if (e.k !== 'msg' || e.att === undefined) continue;
      for (const a of e.att) stored.set(a.path, a);
    }
    const entries: Record<string, unknown>[] = [];
    for (const raw of paths.slice(0, MAX_MESSAGE_ATTACH_FILES)) {
      const att = stored.get(raw);
      // Image round (2026-12-01): a row with a store copy is previewed from
      // THAT copy, so the hover still draws after the source has moved,
      // changed or gone — the same rule the replay follows. `path` stays the
      // source path; only what the host reads for the preview changes.
      const abs =
        (att !== undefined && att.kind === 'image' && typeof att.storedName === 'string'
          ? this.storedImagePath(att.storedName)
          : null) ?? this.resolveLocalPath(raw);
      const entry: Record<string, unknown> = {
        path: raw,
        name: att !== undefined ? att.name : this.baseNameOf(abs ?? raw),
        kind: att === undefined ? (looksLikeImage(raw) ? 'image' : 'text') : att.kind,
      };
      if (att !== undefined && att.kind === 'text') {
        entry['size'] = Buffer.byteLength(att.body, 'utf8');
        entry['lines'] = firstLines(att.body);
      }
      if (att !== undefined && att.kind === 'image') entry['size'] = att.size;
      if (att !== undefined && att.kind === 'pdf') entry['size'] = att.size;
      if (abs === null) {
        entry['missing'] = 'open a folder so Plato can find it';
        entries.push(entry);
        continue;
      }
      let size: number;
      try {
        const st = await stat(abs);
        if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
        size = st.size;
      } catch (e) {
        entry['missing'] = readErrorReason(e);
        entries.push(entry);
        continue;
      }
      if (entry['size'] === undefined) entry['size'] = size;
      // Limits (2026-11-30): a PDF previews by name and size, with the kind
      // named — there is no thumbnail and no page count, by decision.
      if (entry['kind'] === 'pdf') {
        entry['label'] = 'PDF';
        entries.push(entry);
        continue;
      }
      if (entry['kind'] === 'text') {
        if (typeof entry['lines'] === 'string') {
          entries.push(entry);
          continue;
        }
        // No stored body (a message from before this change, or an attachment
        // the run never read): read the file honestly, under the same cap and
        // deny-list a send applies.
        if (isSecretPath(abs)) {
          entry['missing'] = 'on the secret deny-list';
        } else {
          const r = await this.readOutsideText(abs);
          if (r.ok) entry['lines'] = firstLines(r.body);
          else entry['missing'] = r.reason;
        }
        entries.push(entry);
        continue;
      }
      const probe = await probeImageFile(abs, MAX_IMAGE_BYTES);
      if (!probe.ok) {
        entry['missing'] = probe.reason;
        entries.push(entry);
        continue;
      }
      const thumb = await this.previewUri(abs);
      if (thumb === null) entry['missing'] = 'no preview for this file';
      else entry['thumb'] = thumb;
      entries.push(entry);
    }
    void this.panel.webview.postMessage({ type: 'attach-info', entries });
  }

  /**
   * The URI the page can draw an attachment image from. A served URI where a
   * resource root covers the file; otherwise a data URI, capped — see the rule
   * on `sendAttachInfo`.
   */
  private async previewUri(abs: string): Promise<string | null> {
    if (
      this.insideWorkspace(abs) ||
      this.insidePastedStore(abs) ||
      this.insideAttachmentStore(abs)
    ) {
      try {
        return this.panel.webview.asWebviewUri(vscode.Uri.file(abs)).toString();
      } catch {
        // Fall through to the inlined form below.
      }
    }
    try {
      const st = await stat(abs);
      if (st.size > PREVIEW_INLINE_MAX) return null;
      const buf = await readFile(abs);
      const mime = sniffImageMime(buf);
      if (mime === null) return null;
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  /** /compact and the ring's Compact-now share one force-compact path. */
  private requestCompactNow(): void {
    if (!this.running) {
      this.send('notice', 'No active run — a run must be in progress to compact.');
      return;
    }
    this.controller.requestCompact();
    this.send('notice', 'Plato will compact the conversation at the next safe point.');
  }

  /** D44c/D44d: dispatch a real command to its host action. */
  private async runCommand(id: string, text = ''): Promise<void> {
    // 2026-12-02 (skills): the editor's own page. It is not in core's table,
    // because it opens this host's card rather than a shared action.
    if (id === 'skills') {
      await this.openSkillsPage();
      return;
    }
    // D49ig: /new (alias /clear) is the header's New chat button: the current
    // conversation is archived, so it stays in History, and no dialog asks to
    // confirm. A run in flight is refused with newChat's own notice.
    if (id === 'new') {
      await this.newChat({ fromHeader: true });
      return;
    }
    if (slashCommand(id) === undefined) {
      this.send('notice', 'Unknown command: /' + id);
      return;
    }
    // D49bo: the only command that takes text. The message is held, not sent —
    // and when nothing is running there is nothing to wait for, so it goes at
    // once through the same advance path every other start uses.
    if (id === 'queue') {
      const msg = text.trim();
      if (msg.length === 0) {
        this.send(
          'notice',
          'Type the message you want to queue — /queue <message> — or put it in the box and pick Queue.',
        );
        return;
      }
      // Attachments (2026-11-30): the message carries what was attached when it
      // was queued, exactly like a send. They are consumed here — the composer
      // shows them no longer — and the page is told to clear its chips.
      const attach = this.pendingAttachments.splice(0);
      const selections = this.pendingSelections.splice(0);
      const images = this.pendingImages.splice(0);
      const pdfs = this.pendingPdfs.splice(0);
      this.queue.push({ text: msg, attach, selections, images, pdfs });
      if (attach.length + selections.length + images.length + pdfs.length > 0) {
        this.send('attach-clear');
      }
      this.postQueue();
      this.advanceQueue();
      return;
    }
    if (id === 'compact') {
      // Mid-run /compact force-compacts the live run; idle it folds the
      // older turns of the conversation into a running summary.
      if (this.running) {
        this.requestCompactNow();
      } else {
        // D49do: `/compact <what to keep>` carries the focus to the prompt.
        await this.foldNow(text);
      }
      return;
    }
    if (id === 'history') {
      await this.importHistory();
    }
    // D45a-2: /system-prompt opens the project's PLATO.md, creating it from
    // the bundled default when absent — the worker prompt is on the file.
    if (id === 'system-prompt') {
      await this.openPlato('chat');
    }
    if (id === 'undo') {
      this.offerUndo();
    }
  }

  // ---- 2026-12-02: skills (S-C..S-I, shared by VS Code and Visual Studio) --

  /**
   * Read the catalog in the background, then draw the one question this launch
   * may put (S-H1). A scan or ledger that fails leaves the chat without skills,
   * which is a normal chat; the panel must never wait on a foreign folder.
   */
  private async initSkills(): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) return;
    const input = skillLoaderInput(root);
    let catalog: SkillCatalog;
    try {
      catalog = await loadSkills(input);
    } catch {
      return;
    }
    this.skillsState = { input, catalog };
    void this.postSlashMeta();
    const offer = catalog.offer;
    if (offer === null) return;
    this.skillsOffer = offer;
    // The ledger is not touched here: `postSkillsCard` records the offer only
    // after the card is on the page. A panel that closes first stays
    // unanswered, which is the rule S-H2 describes.
    this.postSkillsCard();
  }

  /** The card, once the page can draw it (S-H.2). */
  private postSkillsCard(): void {
    const state = this.skillsState;
    const offer = this.skillsOffer;
    if (!this.pageReady || state === undefined || offer === null) return;
    void this.panel.webview.postMessage({
      type: 'skills-card',
      ...skillsCardModel(state.catalog, offer),
    });
    // S-H2: record the offer only now that it is actually on the page. The
    // write is kept so an early click waits for it instead of writing a
    // decision the offer record would overwrite.
    if (!this.skillsOfferRecorded) {
      this.skillsOfferRecorded = true;
      this.skillsOfferRecord = markOfferShown(state.input, {
        scope: offer.scope,
        source: offer.source,
      }).catch(() => {
        // A ledger that cannot be written does not hide the question.
      });
    }
  }

  /** The card's three answers (S-H.2, S-H.4). Only two are consent. */
  private async answerSkillsOffer(value: unknown): Promise<void> {
    // The offer record is a read-modify-write over the ledger; finishing it
    // first means a fast click cannot have its decision overwritten.
    await this.skillsOfferRecord;
    const state = this.skillsState;
    const offer = this.skillsOffer;
    this.skillsOffer = null;
    if (state === undefined || offer === null) return;
    if (value !== 'import' && value !== 'decline') {
      // A dismissal: no line (S-H.4). The source stays `not-asked`, and the
      // offer record written when the card appeared is what stops a re-ask on
      // this version of the host.
      this.send('skills-card-done');
      return;
    }
    try {
      if (value === 'import') {
        const summary = await importSource(state.input, {
          scope: offer.scope,
          source: offer.source,
        });
        this.saySkillLine(importedLine(summary));
      } else {
        await declineSource(state.input, { scope: offer.scope, source: offer.source });
        this.saySkillLine(declinedLine(offer.display));
      }
    } catch (error) {
      this.send('error', `Skills: ${(error as Error).message}`);
    }
    this.send('skills-card-done');
    await this.refreshSkills();
  }

  /** A line in the transcript that survives a reload (S-H.4). */
  private saySkillLine(text: string): void {
    this.push({ k: 'msg', cls: 'sys', who: 'Plato', text });
    this.send('skills-line', text);
  }

  /**
   * `/skills` (S-E8, S-E10, S-E11). The catalog is read again here, so a folder
   * that changed since activation is shown as it is now; the page visit also
   * makes an unanswered source offerable again (S-H1).
   */
  private async openSkillsPage(): Promise<void> {
    const root = this.workspaceRoot();
    if (root === null) {
      this.send('notice', 'Open a folder to see skills.');
      return;
    }
    const input = this.skillsState?.input ?? skillLoaderInput(root);
    let catalog: SkillCatalog;
    try {
      catalog = await loadSkills(input);
    } catch (error) {
      this.send('error', `Skills: ${(error as Error).message}`);
      return;
    }
    this.skillsState = { input, catalog };
    try {
      await noteSkillsPageOpened(input);
    } catch {
      // A ledger that cannot be written does not close the page.
    }
    await this.reloadSkillsPage();
    this.skillsPageWanted = true;
    await this.ctx.workspaceState.update(tabSkillsPageKey(this.tabId), true);
    void this.postSlashMeta();
  }

  /**
   * Reopen the page a reload closed. The catalog load is awaited first, because
   * a panel can be ready before its background scan finishes; the intent is
   * checked after that, so a page closed while the load ran stays closed.
   */
  private async restoreSkillsPage(): Promise<void> {
    await this.skillsReady;
    if (!this.skillsPageWanted || this.skillsState === undefined) return;
    await this.reloadSkillsPage();
  }

  /** Recompute the page's "Source changed" / "Source missing" and redraw it. */
  private async reloadSkillsPage(): Promise<void> {
    const state = this.skillsState;
    if (state === undefined) return;
    let changes: SkillChange[] = [];
    try {
      changes = await detectSkillChanges(state.input, state.catalog.skills);
    } catch {
      changes = [];
    }
    // Box 2: the page carries the per-skill `allowed-tools` line and the
    // conversation's grants, read from this host's store at draw time.
    const root = this.workspaceRoot();
    const page = buildSkillsPage(state.catalog, changes, {
      store: this.grantStore,
      // Box 3: the conversation's hook consents, read at draw time.
      hooks: this.hookStore,
      platform: process.platform,
      ...(root === null ? {} : { projectDir: root }),
    });
    this.skillsPageOpen = page;
    void this.panel.webview.postMessage({ type: 'skills-page', ...page });
  }

  /** The card was dismissed; an answer to it is now inert. */
  private closeSkillsPage(): void {
    this.forgetSkillsPage();
    this.send('skills-page-done');
  }

  /**
   * The page belongs to the transcript it was opened in. A reload reopens it;
   * a close, a New Chat or an opened History conversation drops it.
   */
  private forgetSkillsPage(): void {
    this.skillsPageOpen = null;
    this.skillsPageWanted = false;
    void this.ctx.workspaceState.update(tabSkillsPageKey(this.tabId), false);
  }

  /**
   * Box 2 (2026-12-03): the run's `allowed-tools` question. The card stays up
   * until it is answered; a webview reload re-posts the same pending card, and
   * the answer resolves this promise. The run is parked on it, so it is
   * released by Cancel and by the panel closing, like every other card.
   */
  private askSkillGrant(request: SkillGrantRequest): Promise<SkillGrantAnswer> {
    return new Promise<SkillGrantAnswer>((resolve) => {
      this.pendingGrant = {
        resolve,
        card: {
          skill: request.skill,
          patterns: [...request.patterns],
          wholeShell: request.wholeShell,
        },
      };
      this.postSkillGrant();
    });
  }

  /** The card itself. Core owns every word on it; the host only carries them. */
  private postSkillGrant(): void {
    const pending = this.pendingGrant;
    if (pending === null) return;
    const { skill, patterns, wholeShell } = pending.card;
    void this.panel.webview.postMessage({
      type: 'skills-grant',
      title: GRANT_CARD_TITLE,
      body: grantCardBody(skill, patterns),
      options: [...GRANT_CARD_OPTIONS],
      skill,
      patterns,
      wholeShell,
      // The whole-shell caution is the HOST's row: the page draws the icon and
      // the sentence; core owns both words.
      ...(wholeShell
        ? { warning: EVERY_SHELL_WARNING, warningTooltip: EVERY_SHELL_TOOLTIP }
        : {}),
    });
  }

  /**
   * The card's answer. Message and conversation are consent; Keep asking is a
   * refusal; a dismissal closes the card without declining for the
   * conversation. The sentence after the choice is core's, so both hosts say
   * the same words.
   */
  private answerSkillGrant(value: unknown): void {
    const pending = this.pendingGrant;
    if (pending === null) return;
    this.pendingGrant = null;
    const { patterns } = pending.card;
    let answer: SkillGrantAnswer;
    if (value === 'message') {
      answer = { approved: true, scope: 'run' };
      this.saySkillLine(allowedForMessageLine(patterns));
    } else if (value === 'conversation') {
      answer = { approved: true, scope: 'conversation' };
      this.saySkillLine(allowedForConversationLine(patterns));
    } else if (value === 'keep') {
      answer = { approved: false };
      this.saySkillLine(GRANT_KEEP_ASKING);
    } else {
      // Dismissed (× or Esc): the run is not offered it again, but the
      // conversation is not declined, so the next run may ask again.
      answer = { approved: false, dismissed: true };
    }
    this.send('skills-grant-done');
    pending.resolve(answer);
  }

  /**
   * The grants belong to the conversation. New Chat, an opened History
   * conversation and a closed panel each start with none; a reload keeps them
   * because it keeps the conversation.
   */
  private forgetGrants(): void {
    const pending = this.pendingGrant;
    this.pendingGrant = null;
    pending?.resolve({ approved: false, dismissed: true });
    this.send('skills-grant-done');
    this.grantStore = createSkillGrantStore();
  }

  /**
   * Box 3 (2026-12-04): the hook consent card. Core asks once per skill per run
   * when no consent is stored; the run is parked on the answer, so the reload
   * path re-posts the same card and Cancel dismisses it like every other card.
   */
  private askSkillConsent(request: HookConsentRequest): Promise<HookConsentAnswer> {
    return new Promise<HookConsentAnswer>((resolve) => {
      this.pendingHooks = {
        resolve,
        card: { skill: request.skill, lines: [...request.lines] },
      };
      this.postSkillHooks();
    });
  }

  /** The card itself. Core owns every word on it; the host only carries them. */
  private postSkillHooks(): void {
    const pending = this.pendingHooks;
    if (pending === null) return;
    const { skill, lines } = pending.card;
    void this.panel.webview.postMessage({
      type: 'skills-hooks',
      title: HOOK_CARD_TITLE,
      body: hookCardBody(skill),
      lines,
      cautionLead: HOOK_CAUTION_LEAD,
      cautionBody: HOOK_CAUTION_BODY,
      foot: HOOK_CARD_FOOT,
      options: [...HOOK_CARD_OPTIONS],
      skill,
    });
  }

  /**
   * The card's answer. "Allow this time" arms the run and stores nothing;
   * "Allow for this session" stores consent for the conversation; "Do not run
   * them" is a decline that the store remembers. A dismissal is this run's
   * business alone. The person answered the card, so the HOST prints the state
   * line (as the CLI does); core tells the model instead of restating the
   * answer. A load with a remembered decline has no card, so core prints its
   * own line there.
   */
  private answerSkillHooks(value: unknown): void {
    const pending = this.pendingHooks;
    if (pending === null) return;
    this.pendingHooks = null;
    let answer: HookConsentAnswer;
    if (value === 'run') {
      answer = { approved: true, scope: 'run' };
      this.saySkillLine(HOOKS_ALLOWED_RUN_LINE);
    } else if (value === 'session') {
      answer = { approved: true, scope: 'session' };
      this.saySkillLine(HOOKS_ALLOWED_SESSION_LINE);
    } else if (value === 'decline') {
      answer = { approved: false };
      this.saySkillLine(HOOKS_DECLINED_LINE);
    } else {
      // Dismissed (× or Esc): not offered again this run, asked again next run.
      answer = { approved: false, dismissed: true };
    }
    this.send('skills-hooks-done');
    pending.resolve(answer);
  }

  /**
   * The hook consents belong to the conversation. New Chat, an opened History
   * conversation and a closed panel each start with none; a reload keeps them
   * because it keeps the conversation.
   */
  private forgetHooks(): void {
    const pending = this.pendingHooks;
    this.pendingHooks = null;
    pending?.resolve({ approved: false, dismissed: true });
    this.send('skills-hooks-done');
    this.hookStore = createSkillHookConsentStore();
    this.currentHookRuntime = null;
  }

  /**
   * Box 3: the process primitive core asks for but never supplies itself. Core
   * builds the argv (`hookShellCommand`); this host spawns it, writes the JSON
   * payload on stdin and reads the result. The child gets the PARENT
   * environment merged with the three variables core names — a hook is a shell
   * command and needs PATH like any other, so the three are additions, never
   * the whole environment.
   */
  private runHookProcess(request: HookProcessRequest): Promise<HookProcessResult> {
    const command = hookShellCommand(request.shell, request.command, process.env);
    if (command === null) {
      return Promise.resolve({
        code: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        spawnError: 'no shell',
      });
    }
    return new Promise<HookProcessResult>((resolve) => {
      const child = execFile(
        command.file,
        command.args,
        {
          cwd: request.cwd,
          env: { ...process.env, ...request.env },
          timeout: request.timeoutMs,
          maxBuffer: 1_000_000,
          windowsHide: command.windowsHide ?? false,
        },
        (error, stdout, stderr) => {
          const err = error as NodeJS.ErrnoException & { killed?: boolean } | null;
          if (err === null) {
            resolve({ code: 0, stdout: String(stdout), stderr: String(stderr), timedOut: false });
            return;
          }
          if (err.killed === true) {
            // Node's timeout kill: the hook took too long, not a spawn failure.
            resolve({
              code: null,
              stdout: String(stdout),
              stderr: String(stderr),
              timedOut: true,
            });
            return;
          }
          if (typeof err.code === 'number') {
            resolve({
              code: err.code,
              stdout: String(stdout),
              stderr: String(stderr),
              timedOut: false,
            });
            return;
          }
          resolve({
            code: null,
            stdout: String(stdout),
            stderr: String(stderr),
            timedOut: false,
            spawnError: err.code ?? err.message,
          });
        },
      );
      // The payload is one JSON object followed by EOF (section 1.1). A child
      // that exits before reading it raises EPIPE; that is its business, not a
      // reason to fail the call here.
      child.stdin?.on('error', () => {});
      child.stdin?.end(request.payload);
    });
  }

  /** The live run's JSONL, for the hook payload's `transcript_path`. */
  private runRecordPath(runId: string): string | undefined {
    const dir = this.runsDir();
    if (dir === null || runId.length === 0) return undefined;
    try {
      const file = readdirSync(dir)
        .filter((name) => name.endsWith(`-${runId}.jsonl`))
        .sort()
        .pop();
      return file === undefined ? undefined : join(dir, file);
    } catch {
      return undefined;
    }
  }

  /**
   * One action from the page. The message is a boundary, so the action is
   * matched against the skills the catalog holds, not trusted as a description.
   */
  private async answerSkillsPage(raw: unknown): Promise<void> {
    const action = this.asSkillsAction(raw);
    const state = this.skillsState;
    if (action === null || state === undefined || this.skillsPageOpen === null) {
      return;
    }
    const input = state.input;
    try {
      switch (action.kind) {
        case 'import': {
          const summary = await importSource(input, {
            scope: action.scope,
            source: action.source,
          });
          this.saySkillLine(importedLine(summary));
          break;
        }
        case 'decline': {
          // The page's action carries only ids; the display comes from the
          // catalog, so the line can name the source. A source the catalog no
          // longer holds is a stale page — the sentence then says "that
          // source", still naming its referent as the one just declined.
          const source = state.catalog.sources.find(
            (s) => s.scope === action.scope && s.source === action.source,
          );
          await declineSource(input, { scope: action.scope, source: action.source });
          this.saySkillLine(
            source === undefined
              ? 'Not now. /skills shows that source again.'
              : declinedLine(source.display),
          );
          break;
        }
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
          this.saySkillLine(`Updated ${updated} ${updated === 1 ? 'skill' : 'skills'}.`);
          break;
        }
        case 'remove-all': {
          const removed = await removeSkillSource(input, {
            scope: action.scope,
            source: action.source,
          });
          this.saySkillLine(`Removed ${removed} ${removed === 1 ? 'copy' : 'copies'}.`);
          break;
        }
        case 'enable':
        case 'disable':
          await setSkillEnabledInStore(input, action, action.kind === 'enable');
          // Box 2: a skill that is off cannot load, so its grants are moot;
          // dropping them means an Enable later starts from no grant.
          if (action.kind === 'disable') {
            this.grantStore.revokeSkill(action.typed);
            // Box 3: consent to code does not outlive the skill being off.
            this.hookStore.purge(action.typed, '');
          }
          this.saySkillLine(
            `${action.kind === 'enable' ? 'Enabled' : 'Disabled'} ${action.typed}.`,
          );
          break;
        case 'remove': {
          const skill = state.catalog.skills.find(
            (entry) =>
              entry.typed === action.typed &&
              entry.command === action.command &&
              entry.scope === action.scope &&
              entry.source === action.source,
          );
          if (skill === undefined) break;
          await removeSkillCopy(input, skill);
          this.grantStore.revokeSkill(action.typed);
          this.saySkillLine(`Removed ${action.typed}.`);
          break;
        }
        case 'revoke':
          // Box 2: the conversation's grant is gone, so the tools ask again.
          this.grantStore.revoke(action.pattern);
          this.saySkillLine(grantRevokedLine([action.pattern]));
          break;
        case 'hook-revoke':
          // Box 3: later calls in this run skip the skill's hooks, and the
          // stored consent is dropped, so the next load draws the card again.
          this.currentHookRuntime?.revoke(action.typed);
          this.hookStore.purge(action.typed, '');
          break;
      }
    } catch (error) {
      this.send('error', `Skills: ${(error as Error).message}`);
    }
    await this.refreshSkills();
    await this.reloadSkillsPage();
  }

  /** Accept only a well-formed action naming a skill this catalog holds. */
  private asSkillsAction(raw: unknown): SkillsPageAction | null {
    if (raw === null || typeof raw !== 'object') return null;
    const a = raw as Record<string, unknown>;
    const kind = a['kind'];
    // Box 2: a revoke names a stored pattern, not a catalog skill, so it is
    // matched against the grant store and nothing else.
    if (kind === 'revoke') {
      const pattern = a['pattern'];
      if (typeof pattern !== 'string' || !this.grantStore.has(pattern)) return null;
      return { kind, pattern, label: '' };
    }
    // Box 3: "Stop running them" names a catalog skill that has hooks. The
    // catalog decides the name is real; the store is read at answer time.
    if (kind === 'hook-revoke') {
      const typed = a['typed'];
      if (typeof typed !== 'string') return null;
      const known = this.skillsState?.catalog.skills.some(
        (skill) => skill.typed === typed && skill.hooks.length > 0,
      );
      if (known !== true) return null;
      return { kind, typed, label: '' };
    }
    const scope = a['scope'];
    const source = a['source'];
    if (
      kind !== 'import' &&
      kind !== 'decline' &&
      kind !== 'update' &&
      kind !== 'remove-all' &&
      kind !== 'enable' &&
      kind !== 'disable' &&
      kind !== 'remove'
    ) {
      return null;
    }
    if (scope !== 'home' && scope !== 'project') return null;
    if (source !== 'claude' && source !== 'agents' && source !== 'github' && source !== 'gemini') {
      return null;
    }
    const label = '';
    if (kind === 'enable' || kind === 'disable' || kind === 'remove') {
      const typed = a['typed'];
      const command = a['command'];
      if (typeof typed !== 'string' || typeof command !== 'string') return null;
      const known = this.skillsState?.catalog.skills.some(
        (skill) =>
          skill.typed === typed &&
          skill.command === command &&
          skill.scope === scope &&
          skill.source === source,
      );
      if (known !== true) return null;
      if (kind === 'remove') {
        const folder = a['folder'];
        if (typeof folder !== 'string') return null;
        return { kind, typed, command, folder, scope, source, label };
      }
      return { kind, typed, command, scope, source, label };
    }
    return { kind, scope, source, label };
  }

  /** One run's skill runtime, or none when nothing may be loaded (S-C2). */
  private skillRuntime(initial?: { name: string; args?: string }): SkillRuntime | undefined {
    const skills = this.skillsState?.catalog.skills;
    if (skills === undefined || skills.length === 0) return undefined;
    const root = this.workspaceRoot();
    // Box 3: core asks for `transcriptPath` once per hook, on this thread, and
    // the run's record path does not change while the run lives. Resolve it on
    // first use and reuse it; the map belongs to this run's runtime, so it is
    // dropped with the run and can never outlive the conversation it describes.
    const recordPaths = new Map<string, string | undefined>();
    const runtime = new SkillRuntime({
      skills,
      ...(root === null ? {} : { projectDir: root }),
      sessionId: this.tabId,
      // Phase 2 (D49gd): a loaded skill's shell blocks run through this host's
      // ordinary decision, card and executor, never a private spawn.
      runCommand: (request) =>
        this.runSkillCommand(request.command, this.currentSkillRuntime ?? undefined),
      // The live mode and platform from the start: the typed path asks its
      // grant BEFORE the loop exists to bind them, and `considerGrant` is
      // silent outside edit.
      getMode: () => this.mode,
      platform: process.platform,
      // Box 2 (2026-12-03): an `allowed-tools` grant is offered on its own card
      // and remembered for the message or the conversation.
      requestGrant: (request) => this.askSkillGrant(request),
      grantStore: this.grantStore,
      // Box 3 (2026-12-04): the run's hook runtime. It is built here, with the
      // conversation's consent store and this host's process primitive, so the
      // typed path (which has no loop yet) and the model path arm hooks the
      // same way. `beginRun` clears what an earlier run armed.
      ...(root === null
        ? {}
        : {
            hooks: new HookRuntime({
              root,
              sessionId: this.tabId,
              platform: process.platform,
              transcriptPath: (runId) => {
                if (!recordPaths.has(runId)) {
                  recordPaths.set(runId, this.runRecordPath(runId));
                }
                return recordPaths.get(runId);
              },
              processRunner: (request) => this.runHookProcess(request),
              requestConsent: (request) => this.askSkillConsent(request),
              store: this.hookStore,
            }),
          }),
    });
    // The counters start with the person's initial skill counted (S-C6.3).
    runtime.beginRun(initial);
    return runtime;
  }

  /**
   * A typed `/name args` line (S-C5, S-F). Returns `none` for ordinary text,
   * `refused` when the line names a skill the person may not type or that
   * cannot load, and `run` with the expanded body otherwise.
   */
  private async typedSkillInvocation(text: string): Promise<
    | { kind: 'none' }
    | { kind: 'refused' }
    | {
        kind: 'run';
        task: string;
        display: string;
        skill: { name: string; args: string };
        skillRuntime?: SkillRuntime;
      }
  > {
    const trimmed = text.trim();
    if (trimmed.charAt(0) !== '/') return { kind: 'none' };
    const space = trimmed.search(/\s/);
    const typed = (space < 0 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase();
    if (typed.length === 0) return { kind: 'none' };
    await this.skillsReady;
    const state = this.skillsState;
    if (state === undefined) return { kind: 'none' };
    const skill = state.catalog.skills.find(
      (entry) => entry.enabled && entry.typed === typed,
    );
    if (skill === undefined) return { kind: 'none' };
    if (!skill.userInvocable) {
      this.send('notice', userInvocableMessage(skill.typed));
      return { kind: 'refused' };
    }
    if (skill.body.length > SKILL_BODY_MAX_CHARS) {
      this.send(
        'error',
        `Skill "${skill.typed}" is too long to load (${skill.body.length} characters).`,
      );
      return { kind: 'refused' };
    }
    const args = space < 0 ? '' : trimmed.slice(space + 1).trim();
    // Box 2 (2026-12-03): this run's runtime exists BEFORE the body expands, so
    // an approved `allowed-tools` grant covers the skill's own commands in the
    // same run. `beginRun` has counted the typed skill already.
    const runtime = this.skillRuntime({ name: skill.typed, args });
    if (runtime !== undefined) await runtime.considerGrant(skill);
    const expanded = await this.expandTypedSkill(skill, args, runtime);
    if (expanded.kind === 'refused') return { kind: 'refused' };
    return {
      kind: 'run',
      task: expanded.text,
      display: typedSkillLine(skill.typed, args),
      skill: { name: skill.typed, args },
      ...(runtime === undefined ? {} : { skillRuntime: runtime }),
    };
  }

  /**
   * Expand a typed `/name args` line (phase 2, D49gd). A body with shell
   * blocks runs each command through the host's same decision, approval card
   * and executor as the model's shell tool; a body with none delegates to the
   * plain expansion. A stopped skill shows core's pinned sentence and sends no
   * body.
   *
   * Plan mode is checked BEFORE anything runs. The card names the actual
   * command; approving switches to edit and retries, because nothing ran on
   * the first attempt. This approval is the person's, not the model's, so it
   * does not count against the model's three requests.
   */
  private async expandTypedSkill(
    skill: NamedSkill,
    args: string,
    runtime: SkillRuntime | undefined,
  ): Promise<{ kind: 'text'; text: string } | { kind: 'refused' }> {
    const root = this.workspaceRoot();
    const expand = () =>
      expandSkillBodyWithShell({
        name: skill.typed,
        body: skill.body,
        args,
        names: skill.argumentsList,
        skillDir: skill.dir,
        ...(root === null ? {} : { projectDir: root }),
        sessionId: this.tabId,
        maxChars: SKILL_BODY_MAX_CHARS,
        beforeRun: (commands) => this.blockSkillInPlan(commands),
        runCommand: (command) => this.runSkillCommand(command, runtime),
      });
    const attempt = async (): Promise<
      { kind: 'text'; text: string } | { kind: 'refused' } | { kind: 'blocked'; command: string }
    > => {
      try {
        return { kind: 'text', text: (await expand()).text };
      } catch (error) {
        if (error instanceof SkillShellBlockedError) {
          return { kind: 'blocked', command: error.command };
        }
        if (error instanceof SkillShellError) {
          this.send('error', error.sentence);
          return { kind: 'refused' };
        }
        throw error;
      }
    };

    const first = await attempt();
    if (first.kind !== 'blocked') return first;
    const approved = await this.askModeRequest({
      mode: 'edit',
      reason:
        'The skill /' +
        skill.typed +
        ' needs to run a shell command that plan mode does not allow: ' +
        first.command,
    });
    if (!approved) {
      this.send('error', SKILL_SHELL_DECLINED);
      return { kind: 'refused' };
    }
    await this.applyMode('edit', 'request');
    // Box 2: the typed run's runtime is not this host's current one yet (the
    // run has not started), so its grant is asked here and now.
    await runtime?.askPendingGrants();
    const second = await attempt();
    // The gate cannot block again in edit, but a declined card, a failure or
    // the final-text cap can still stop it, and those keep their own mark.
    if (second.kind === 'blocked') {
      this.send('error', SKILL_SHELL_DECLINED);
      return { kind: 'refused' };
    }
    return second;
  }

  /** The plan gate: a command plan mode denies stops the skill before any run. */
  private blockSkillInPlan(commands: readonly string[]): void {
    if (this.mode !== 'plan') return;
    const platform = process.platform;
    for (const command of commands) {
      if (decideWithArgs('shell', 'plan', { command }, platform) === 'deny') {
        throw new SkillShellBlockedError(command);
      }
    }
  }

  /**
   * Run one substituted skill command the way the model's shell tool would:
   * the live mode decides, `edit` asks on the ordinary card, and the executor
   * applies the secret and path checks. The session vault scrubs the output.
   */
  private async runSkillCommand(
    command: string,
    runtime?: SkillRuntime,
  ): Promise<ShellCommandOutcome> {
    const root = this.workspaceRoot();
    if (root === null) return { kind: 'failed' };
    const decision = decideWithArgs('shell', this.mode, { command }, process.platform);
    if (decision === 'deny') return { kind: 'declined' };
    // Box 2: an approved grant turns `ask` into `allow`, exactly as it does for
    // the model's own shell calls. It can never reach a `deny`.
    if (decision === 'ask' && runtime?.grantFor('shell', { command }) === true) {
      const granted = await executeTool(root, 'shell', { command }, { vault: this.secretVault });
      if (granted.timeout === true) return { kind: 'timeout' };
      return granted.ok ? { kind: 'ok', output: granted.output } : { kind: 'failed' };
    }
    if (decision === 'ask') {
      const preview = await buildApprovalPreview(
        root,
        'shell',
        { command },
        undefined,
        this.secretVault,
      );
      const allowed = await this.approve({
        tool: 'shell',
        args: { command },
        preview,
        runId: this.currentRunId,
      });
      if (!allowed) return { kind: 'declined' };
    }
    const outcome = await executeTool(root, 'shell', { command }, { vault: this.secretVault });
    if (outcome.timeout === true) return { kind: 'timeout' };
    return outcome.ok ? { kind: 'ok', output: outcome.output } : { kind: 'failed' };
  }

  /** Re-read the catalog and repost the menu rows (after any consent or edit). */
  private async refreshSkills(): Promise<void> {
    const state = this.skillsState;
    if (state === undefined) return;
    try {
      state.catalog = await loadSkills(state.input);
    } catch {
      return;
    }
    void this.postSlashMeta();
  }

  /**
   * D49ax: work out what can be put back, and ask.
   *
   * Nothing is undone here. This reads the store and the workspace, draws what
   * the answer would be — including what it CANNOT do and why — and leaves the
   * decision to a click. A refusal is never silent: a run that half-undoes and
   * says nothing is how a user loses trust in the whole feature.
   */
  private offerUndo(): void {
    const dir = this.undoDir();
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (dir === null || root === undefined) {
      this.send('notice', 'Open a folder before using /undo.');
      return;
    }
    const plan = planUndo(dir, root, 'request');
    if (plan === null) {
      this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: undoNothingText() });
      this.send('notice', undoNothingText());
      return;
    }
    // D49az: the narrower action's target, so its button can NAME the file.
    // "Just the last change" made the user work out both the scope and which file
    // it meant; a label with the path in it cannot be misread.
    const last = planUndo(dir, root, 'last');
    const lastRel = last !== null && last.restore.length === 1 ? last.restore[0]!.rel : null;
    const card = undoCard(plan, lastRel);
    if (card === null) {
      // Everything was refused. Say so now rather than drawing a card whose only
      // button would fail.
      this.settleUndo(plan, { id: plan.id, applied: [], failed: [], redoId: null });
      return;
    }
    // The row is written BEFORE the card is posted, so a reload rebuilds it —
    // the same rule every other card in this panel follows.
    this.push({ k: 'undo-open', ...card });
    void this.panel.webview.postMessage({ type: 'undo', ...card });
  }

  /**
   * The user confirmed. **The plan is made again, here, from the files as they
   * are now.**
   *
   * Holding the plan from the card would be the obvious thing and it is Kilo
   * Code's bug: the user reads the card, edits a file, clicks, and the old copy
   * goes back over their work. The card is a description of a moment; the guard
   * has to be evaluated at the moment the write happens. Anything that changed
   * in between is refused, and the report says so.
   */
  private applyUndoNow(scope: UndoScope): void {
    const dir = this.undoDir();
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (dir === null || root === undefined) return;
    const plan = planUndo(dir, root, scope);
    if (plan === null) {
      this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: undoNothingText() });
      this.send('notice', undoNothingText());
      return;
    }
    this.settleUndo(plan, applyUndo(dir, root, plan));
    // Housekeeping straight after: an undo writes its redo into the same store,
    // so this is the moment its size is most likely to matter.
    this.sweepTranscripts();
  }

  /** The report, shared by the two paths above so they cannot drift apart. */
  private settleUndo(plan: UndoPlan, result: UndoResult): void {
    const text = undoResultText(plan, result, this.lastRequestCommands());
    this.push({ k: 'msg', cls: 'sys', who: 'Plato', text });
    this.push({ k: 'undo-done' });
    this.send('notice', text);
    void this.panel.webview.postMessage({ type: 'undo-done' });
  }

  /**
   * D49ax: the commands the last request ran, which undo cannot cover.
   *
   * Read from the log rather than remembered, so a reloaded window still names
   * them: the log is the record of what happened, and a caveat that vanishes on
   * reload is worse than no caveat. "The last request" is everything after the
   * user's most recent message.
   */
  private lastRequestCommands(): string[] {
    let start = 0;
    for (let i = this.log.length - 1; i >= 0; i -= 1) {
      const e = this.log[i];
      if (e !== undefined && e.k === 'msg' && e.cls === 'you') {
        start = i;
        break;
      }
    }
    const out: string[] = [];
    for (const e of this.log.slice(start)) {
      if (e.k === 'tool' && e.tool === 'shell' && e.digest !== undefined) {
        out.push(e.digest);
      }
    }
    return out;
  }

  /** /history: pick an archived chat and stage its transcript as context. */
  private async importHistory(): Promise<void> {
    const chats = this.sessions().filter((s) => s.id !== '__current__');
    if (chats.length === 0) {
      this.send('notice', 'No archived conversations yet.');
      return;
    }
    const items = chats.map((s) => {
      const when = new Date(s.ts);
      const whenLabel = Number.isNaN(when.getTime()) ? s.ts : when.toLocaleString();
      const msgs = s.log.filter((e) => e.k === 'msg' && e.cls !== 'work').length;
      return {
        label: s.title && s.title.trim().length > 0 ? s.title : 'Untitled chat',
        description: whenLabel + ' · ' + msgs + ' messages',
        id: s.id,
      };
    });
    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: 'Import a past conversation as context',
      matchOnDescription: true,
    });
    if (pick === undefined) return;
    const chat = this.sessions().find((s) => s.id === pick.id);
    if (chat === undefined) return;
    this.pendingHistory = {
      title: pick.label,
      text: this.condenseTranscript(chat.log),
    };
    this.send(
      'notice',
      '[context: ' + pick.label + '] loaded — will accompany your next message.',
    );
  }

  /** Condense an archived log to role-prefixed text the model can read. */
  private condenseTranscript(log: Entry[]): string {
    // Keep the most recent messages (the tail of the conversation), newest
    // considered first but emitted oldest-first, until the char budget bites.
    const msgs = log.filter(
      (e): e is Extract<Entry, { k: 'msg' }> =>
        e.k === 'msg' && (e.cls === 'you' || e.cls === 'bot'),
    ).slice(-80);
    const lines: string[] = [];
    let chars = 0;
    const cap = 32_000;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const e = msgs[i];
      if (e === undefined) break;
      const quoted =
        Array.isArray(e.quotes) && e.quotes.length > 0
          ? quoteBlockForModel(e.quotes)
          : '';
      const line = (e.cls === 'you' ? '[user] ' : '[assistant] ') + quoted + e.text;
      if (chars + line.length > cap) break;
      lines.push(line);
      chars += line.length;
    }
    return lines.reverse().join('\n');
  }

  // ---- D44d: cross-message memory fold -----------------------------------

  /**
   * The provider for a connection (2026-12-11). Copilot borrows inference from
   * vscode.lm and has no key; the keyed adapters keep their own construction.
   */
  private providerFor(
    conn: ConnectionConfig,
    apiKey: string | undefined,
  ): ChatProvider {
    if (conn.kind === 'copilot') {
      return new CopilotProvider(this.opts.capabilities.host);
    }
    return createProvider(conn.kind, {
      apiKey: apiKey ?? '',
      baseUrl: conn.baseUrl,
    });
  }

  /** Resolve connection + apiKey + model ref for an idle (fold) call. */
  private async resolveTurnTargets(): Promise<{
    conn: ConnectionConfig;
    apiKey: string;
    ref: string;
  } | null> {
    const ref = this.effectiveModel();
    const parts = splitModelRef(ref);
    const conn = parts
      ? readConnections().find((c) => c.id === parts.connectionId) ?? null
      : null;
    if (conn === null) return null;
    let apiKey = await this.ctx.secrets.get(`plato.providers.${conn.id}.apiKey`);
    if (!apiKey && conn.id === 'anthropic') {
      apiKey = await this.ctx.secrets.get(LEGACY_KEY);
    }
    if (conn.kind === 'copilot') return { conn, apiKey: '', ref };
    return apiKey ? { conn, apiKey, ref } : null;
  }

  /** Index of the last compact entry in the log, or -1. */
  private lastCompactIndex(): number {
    return lastSummaryIndex(this.log);
  }

  /**
   * D49aa: apply the display cap, and leave a row saying what it cost. The cap
   * used to splice the front off in silence, which was survivable only while a
   * fold cleared the log often enough to keep it under the limit — with the fold
   * no longer deleting anything, this is the one place rows can still leave.
   *
   * D49aa amended: WHICH rows leave is core's rule (`planTrim`) — the work goes
   * before the conversation. This method only carries the running count: the
   * note already at the head is folded into the new one, so a log that trims
   * often still has a single note that tells the whole story.
   */
  private recordTrim(max: number): void {
    if (this.log.length <= max) return;
    const head = this.log[0];
    const prior = head !== undefined && head.k === 'trim' ? head : null;
    if (prior !== null) this.log.shift();
    // The note takes one slot; the rest of the bound is the rows' to keep.
    const { rows, removed } = planTrim(this.log, max - 1);
    this.log = rows;
    // A note written before `tools`/`messages` existed has no kind breakdown to
    // merge, so the merged note keeps the generic wording rather than inventing
    // a split for rows it cannot classify.
    const priorHasKinds =
      prior !== null &&
      (prior.tools !== undefined || prior.messages !== undefined);
    const note: Entry = {
      k: 'trim',
      dropped:
        (prior?.dropped ?? 0) + removed.tools + removed.messages + removed.other,
      lostSummary: (prior?.lostSummary ?? false) || removed.lostSummary,
      ...((prior?.lostRetained ?? false) || removed.lostRetained
        ? { lostRetained: true }
        : {}),
      ...(prior !== null && !priorHasKinds
        ? {}
        : {
            tools: (prior?.tools ?? 0) + removed.tools,
            messages: (prior?.messages ?? 0) + removed.messages,
          }),
    };
    this.log.unshift(note);
  }

  /**
   * D44d amended: the context plan the fold and the run share — one window and
   * one threshold, resolved by the same helpers in both places. The in-run loop
   * receives `advertised` and `this.compactionState()`; the fold resolves the
   * same two here, so the two mechanisms cannot disagree about when a
   * conversation is full.
   */
  private contextPlan(
    conn: ConnectionConfig,
    ref: string,
  ): { maxContext: number; threshold: number } {
    const parts = splitModelRef(ref);
    const advertised = parts
      ? this.advertisedLimits(conn, parts.model)
      : undefined;
    return {
      maxContext:
        resolveMaxContext(advertised?.context) ?? DEFAULT_CONTEXT_WINDOW,
      threshold: this.compactionState().threshold,
    };
  }

  /**
   * Fold everything older than the keep budget into a summary, WRITTEN into the
   * log. The rows it accounts for stay where they are (D49aa) — a fold changes
   * what the model is sent, never what the user can read. Returns true on a fold.
   *
   * The TRIGGER is named because the notice names it: `manual` is `/compact`
   * (the user's request IS the trigger), `idle` is D49dl (an hour of silence at
   * 200,000 tokens, behind a setting), and `auto` is the size threshold. All
   * three use the same keep budget.
   *
   * D49do: `focus` is what the user asked the summary to keep, passed to the
   * prompt. Empty for every trigger but `/compact`.
   */
  private async foldTail(
    conn: ConnectionConfig,
    apiKey: string | undefined,
    ref: string,
    trigger: 'auto' | 'manual' | 'idle',
    focus = '',
  ): Promise<boolean> {
    if (
      this.memoryMode === 'full' &&
      this.rawHistory !== undefined &&
      this.rawHistory.length > 0
    ) {
      return this.foldRawTail(conn, apiKey, ref, trigger, focus);
    }
    const c = this.lastCompactIndex();
    const prior =
      c >= 0 && this.log[c]!.k === 'compact' ? this.log[c]!.text : null;
    const ctx = this.contextPlan(conn, ref);
    const plan = planFold(this.log, {
      ...ctx,
      manual: trigger !== 'auto',
      overheadTokens: this.retainedOverhead(),
    });
    if (plan === null) return false;
    const older = plan.covered;
    // D49ag: the count the user is TOLD stays a count of exchanges. `covered`
    // now also carries the tool rows, and "Summary added for 47 earlier
    // messages" would be a lie when 40 of them were tool calls.
    const foldCount = older.filter(isMessageRow).length;

    // D49ag: the prompt is built in core, where it is tested — the shell has no
    // unit tests, and this is the half that decides whether a fold records the
    // work or only the model's narration of it.
    // 2026-12-07: a fold must account for what a message QUOTED, or the summary
    // records a message that never mentioned it. Core reads `text`; a shallow
    // copy carries the plain quote block there without changing the log.
    const olderForFold = older.map((e) =>
      e.k === 'msg' && Array.isArray(e.quotes) && e.quotes.length > 0
        ? { ...e, text: quoteBlockForModel(e.quotes) + e.text }
        : e,
    );
    const prompt = buildFoldPrompt(prior, olderForFold, focus);
    const provider = this.providerFor(conn, apiKey);
    const res = await provider.completeTurn({
      model: ref,
      system: COMPACT_SYSTEM_PROMPT,
      tools: [],
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: prompt }],
        },
      ],
      maxTokens: compactMaxTokensFor(ref),
    });
    const text = res.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join(' ')
      .trim();
    if (text.length === 0) return false;

    // D49aa: the summary is WRITTEN, never swapped in. The rows it accounts for
    // stay in the log, so the transcript the user scrolls is unaffected by a
    // fold — and `historyFor` already treats the newest summary row as the
    // boundary of the model's memory. Clearing the log here is what deleted the
    // founder's conversation the moment a run ended.
    this.log = applyFold(
      this.log,
      plan,
      { k: 'compact', text } as Entry,
    );
    if (this.log.length > LOG_MAX) {
      this.recordTrim(LOG_MAX);
    }
    await this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    // 2026-12-19: the retained ring is recomputed from the updated log, so it
    // follows the fold straight away.
    this.postContextSnapshot();
    // A fold adds its summary row, so the live log differs from the stored
    // copy and the next archive updates it instead of being skipped.
    const decorated = this.pageLog();
    void this.panel.webview.postMessage({
      type: 'restore',
      log: decorated,
      hasConnections: readConnections().length > 0,
      model: this.effectiveModel(),
      title: this.chatTitle,
      context: this.restoreContextPayload(),
    });
    this.postMemoryState();
    // D49aa: the count is what it is, but the old wording — "Compacted N earlier
    // messages into a summary" — now describes something that did NOT happen: the
    // founder read it directly above the very messages it implied were gone.
    //
    // D44d amended: and it names the CAUSE. A client run was told a summary had
    // been added at 20% of its window and had no way to know a row count, rather
    // than the setting he had made, had decided it. The threshold is the user's
    // own number, so the line can say it.
    const label = foldCount === 1 ? 'message' : 'messages';
    this.send(
      'notice',
      trigger === 'manual'
        ? 'Summary added for ' + foldCount + ' earlier ' + label
          + ', as you asked. Nothing was removed from the transcript.'
        : trigger === 'idle'
          ? 'Compacted while idle at ' + fmtTokens(plan.tokens)
            + ' — earlier messages were summarised so the conversation stays'
            + ' within the context window. Nothing was removed from the'
            + ' transcript.'
          : 'Conversation reached ' + Math.round(ctx.threshold * 100)
            + "% of this model's context — earlier messages were summarised so"
            + ' the whole conversation still fits. Nothing was removed from the'
            + ' transcript.',
    );
    return true;
  }

  /**
   * 2026-12-19: between-run fold in Full results mode. The exact raw history
   * is folded through core's bounded-summary helper (the prompt-side bound is
   * named in the prompt; raw history itself is never truncated), repersisted,
   * and the same summary notice row as Short notes is written to the log.
   */
  private async foldRawTail(
    conn: ConnectionConfig,
    apiKey: string | undefined,
    ref: string,
    trigger: 'auto' | 'manual' | 'idle',
    focus: string,
  ): Promise<boolean> {
    const raw = this.rawHistory;
    if (raw === undefined || raw.length === 0) return false;
    const ctx = this.contextPlan(conn, ref);
    const overhead = this.retainedOverhead();
    const outcome = await foldRawHistory({
      messages: raw,
      provider: this.providerFor(conn, apiKey),
      model: ref,
      maxContext: ctx.maxContext,
      threshold: ctx.threshold,
      cause: trigger,
      overheadTokens: overhead,
      ...(focus.trim().length > 0 ? { focus } : {}),
      maxPromptTokens: rawFoldPromptBudget(ctx.maxContext),
    });
    if (!outcome.folded) return false;
    this.rawHistory = outcome.messages;
    await this.persistRawHistory();
    this.log = applyFold(
      this.log,
      { insertAt: this.log.length, covered: [], tokens: 0 },
      { k: 'compact', text: outcome.summary, rawFold: true } as Entry,
    );
    if (this.log.length > LOG_MAX) {
      this.recordTrim(LOG_MAX);
    }
    await this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    this.postContextSnapshot();
    this.postMemoryState();
    const decorated = this.pageLog();
    void this.panel.webview.postMessage({
      type: 'restore',
      log: decorated,
      hasConnections: readConnections().length > 0,
      model: this.effectiveModel(),
      title: this.chatTitle,
      context: this.restoreContextPayload(),
    });
    const foldCount = outcome.coveredMessageRows;
    const label = foldCount === 1 ? 'message' : 'messages';
    this.send(
      'notice',
      trigger === 'manual'
        ? 'Summary added for ' + foldCount + ' earlier ' + label
          + ', as you asked. Nothing was removed from the transcript.'
        : trigger === 'idle'
          ? 'Compacted while idle at ' + fmtTokens(outcome.tokens)
            + ' — earlier messages were summarised so the conversation stays'
            + ' within the context window. Nothing was removed from the'
            + ' transcript.'
          : 'Conversation reached ' + Math.round(ctx.threshold * 100)
            + "% of this model's context — earlier messages were summarised so"
            + ' the whole conversation still fits. Nothing was removed from the'
            + ' transcript.',
    );
    return true;
  }

  /**
   * /compact while idle: fold the tail, or say there is nothing to fold.
   * D49do: `focus` is the text after the command, passed to the summary prompt.
   */
  private async foldNow(focus = ''): Promise<void> {
    if (this.folding) return;
    const targets = await this.resolveTurnTargets();
    if (targets === null) {
      this.send('notice', 'Connect a provider before compacting.');
      return;
    }
    this.folding = true;
    try {
      const folded = await this.foldTail(
        targets.conn,
        targets.apiKey,
        targets.ref,
        'manual',
        focus,
      );
      if (!folded) {
        // D44d amended: say the measurement, not a verdict about length. A fold
        // has nothing to do only when every message fits the keep budget.
        const budget = this.contextPlan(targets.conn, targets.ref);
        const used =
          this.memoryMode === 'full' &&
          this.rawHistory !== undefined &&
          this.rawHistory.length > 0
            ? rawThresholdTokens(this.rawHistory, this.retainedOverhead())
            : this.retainedNow().total;
        const share = Math.round((used / budget.maxContext) * 100);
        this.send(
          'notice',
          'Conversation is at ' + share + "% of this model's context — nothing"
            + ' to compact yet.',
        );
      }
    } catch {
      this.send('notice', 'Compaction failed — try again in a moment.');
    } finally {
      this.folding = false;
    }
  }

  /**
   * D49dl: start the idle clock, or stop it when the setting is off. Called at
   * every run end and when the setting changes.
   */
  private scheduleIdleFold(): void {
    if (!this.compactionState().idle) {
      this.idleFold.cancel();
      return;
    }
    this.idleFold.schedule();
  }

  /**
   * After a run finishes, fold the history if it has reached the user's
   * threshold of the model's window — the same test the run's own compaction
   * makes (`planFold` inside `foldTail`). Fire-and-forget: never runs while a
   * run or an approval/question is pending, and a failure is silently retried
   * later.
   */
  private scheduleAutoFold(
    conn: ConnectionConfig,
    apiKey: string | undefined,
    ref: string,
  ): void {
    setTimeout(() => {
      // D49dl: the idle clock starts when a run ends, whether or not the size
      // fold ran just now.
      this.scheduleIdleFold();
      void (async () => {
        if (this.running || this.folding) return;
        if (
          this.pendingApproval !== null ||
          this.pendingQuestion !== null ||
          this.pendingStuck !== null
        ) {
          return;
        }
        this.folding = true;
        try {
          await this.foldTail(conn, apiKey, ref, 'auto');
        } catch {
          // Leave the log untouched; the next completed run retries.
        } finally {
          this.folding = false;
        }
      })();
    }, 0);
  }

  /**
   * The model-visible task: user text + attached files, read fresh.
   *
   * Attachments (2026-11-30): returns, beside the text, the exact bodies that
   * went into it. That snapshot — not a re-read at replay time — is what the
   * stored conversation keeps, so a file edited after sending cannot silently
   * change what a later turn shows the model.
   *
   * 2026-12-01: one message includes at most MAX_TEXT_INCLUDE_CHARS characters
   * across its text files. A file that crosses that line is cut, and the task
   * says so with core's own note — naming the path, so the model can read the
   * rest itself when the file is in the project. The stored body is the part
   * that was sent, and a later turn repeats the same note.
   */
  private async buildModelTask(
    task: string,
    ctx: RunCtx,
    root: string,
  ): Promise<{ text: string; att: CarriedAtt[] }> {
    let out = task;
    const att: CarriedAtt[] = [];
    let usedText = 0;
    const include = (entry: string, label: string, body: string): void => {
      const room = Math.max(0, MAX_TEXT_INCLUDE_CHARS - usedText);
      if (body.length <= room) {
        out += '\n\n[attachment: ' + label + ']\n```\n' + body + '\n```';
        att.push({ kind: 'text', path: entry, name: label, body });
        usedText += body.length;
        return;
      }
      const part = body.slice(0, room);
      usedText += part.length;
      if (room === 0) {
        // The budget was spent by earlier files: say that, rather than claim a
        // cut of this one. The file is still marked on the row.
        out +=
          '\n\n[attachment: ' +
          label +
          ' — not included; this message already holds ' +
          MAX_TEXT_INCLUDE_CHARS +
          ' characters of text]';
        att.push({ kind: 'text', path: entry, name: label, body: '', cut: 'omitted' });
        return;
      }
      // Core's own words when the cut starts at the top of the budget (the
      // ordinary case, and the field case's wording); an honest count when an
      // earlier file had already used part of it.
      out +=
        '\n\n' +
        (room === MAX_TEXT_INCLUDE_CHARS
          ? textCutNote(label)
          : '[attachment: ' + label + ' — first ' + room +
            ' characters shown; the file is at ' + label + ']') +
        '\n```\n' + part + '\n```';
      att.push({ kind: 'text', path: entry, name: label, body: part, cut: 'partial' });
    };
    for (const entry of ctx.attach ?? []) {
      // D49cd: an absolute entry is a user-picked file outside the root. Its
      // base name labels it; the deny-list is applied again here, because the
      // file may have changed between attach and send.
      const outside = isAbsoluteAttachmentPath(entry);
      const label = outside ? basename(entry) : entry;
      if (outside) {
        if (isSecretPath(entry)) continue;
        const r = await this.readOutsideText(entry);
        if (r.ok) include(entry, label, r.body);
        continue;
      }
      const r = await loadProjectFile(entry, root, MAX_TEXT_ATTACH_BYTES);
      if (r.found) include(entry, label, r.body);
    }
    // 2026-12-07: editor selections are snapshots, not files — the body is
    // exactly what the user selected, and the label carries the line range.
    // A secret file may have been taken off or put on the deny-list since the
    // selection was added, so the list is checked again here.
    for (const sel of ctx.selections ?? []) {
      if (!selectionAllowedAtSend(sel, isSecretPath)) continue;
      include(sel.path, sel.label, sel.body);
    }
    return { text: out, att };
  }

  // ---- Settings surface (D27) -------------------------------------------

  /**
   * D49bi: answer every card the run is parked on, so a cancel takes effect now.
   *
   * **Four cards park a run** — approval, question, stuck and reveal — and each
   * one holds a promise the loop is `await`ing with nothing else able to
   * interrupt it. Until this existed the release lived inline in the user's own
   * Cancel button, so **only the button could do it**: an observer in
   * `duo`/`academy` calling `cancel()` set the abort flag and left the run
   * parked on a card it could not answer. Both callers now run this, which is
   * the whole reason it is a method.
   *
   * The **undo** card is deliberately absent: it keeps no resolver, because it is
   * raised between runs rather than from inside one, so there is nothing to
   * release. Every answer given here is the SAFE one — a denial, a cancelled
   * answer, a stop, and a refusal to show a file — so releasing cannot approve
   * something the user never saw.
   *
   * Guarded per card rather than assumed, because both callers can arrive and the
   * second must be inert: each resolver is nulled before it is called, and the
   * log row is written only when a question was actually open.
   */
  private releaseParkedCards(): void {
    // Unblock a waiting approval, so cancel takes effect now.
    const r = this.pendingApproval;
    const card = this.pendingApprovalCard;
    this.pendingApproval = null;
    this.pendingApprovalCard = null;
    this.attentionShown = false;
    r?.(false);
    // D49cg: the card is CLOSED on screen and in the log, as the question card
    // already is. Cancel used to release the resolver and leave the buttons
    // live, so the user could answer a card that belonged to a dead run.
    if (card !== null) {
      const title = approvalCancelled(card.heading);
      this.push({
        k: 'card-done',
        title,
        preview: card.preview,
        outcome: 'cancelled',
        t: Date.now(),
      });
      this.send('approval-done', title);
    }
    // D49aq: and unblock a waiting QUESTION, which cancel used to miss. The loop
    // awaits the answer with nothing that can interrupt it, so with a question
    // card on screen Cancel did nothing at all — the run stayed blocked until the
    // user answered it, which is the one moment they are least likely to want to.
    // One answer per question, so the loop's per-question mapping does not read
    // `undefined`.
    const q = this.pendingQuestion;
    this.pendingQuestion = null;
    const n = this.pendingQuestionCount;
    this.pendingQuestionCount = 0;
    q?.(Array.from({ length: n }, () => CANCELLED_ANSWER));
    // D49bg: the card is closed in the LOG as well as on screen — but only when
    // one was open, or every ordinary cancel would add a row saying a question
    // had been closed that was never asked. No echo rows either: the user
    // answered nothing, and a row saying they did would be the transcript lying
    // about what happened.
    if (q !== null) {
      this.openQuestions = [];
      this.push({ k: 'question-done' });
    }
    this.send('question-done');
    // D49aw: the stuck card, for the same reason — the loop is parked on this
    // promise, and Cancel has to mean cancel.
    const s = this.pendingStuck;
    this.pendingStuck = null;
    s?.({ action: 'stop' });
    this.send('stuck-done');
    // D49bc: and the reveal card. The loop is parked on this one too, and "no" is
    // the safe answer — the file is not shown.
    const rv = this.pendingReveal;
    this.pendingReveal = null;
    rv?.(false);
    this.send('reveal-done');
    // D49dk: and the outside-read card. The loop is parked on it; a cancel
    // means "no", so nothing is read.
    const or = this.pendingOutsideRead;
    this.pendingOutsideRead = null;
    or?.('deny');
    this.send('outside-read-done');
    // D49cb: and the mode card. The loop is parked on it through `requestMode`,
    // and "no" is the safe answer — the permission table does not change.
    const mr = this.pendingModeRequest;
    this.pendingModeRequest = null;
    if (mr !== null) this.push({ k: 'mode-done' });
    mr?.(false);
    this.send('mode-request-done');
    // Box 2: and the grant card, which the skill load is parked on. A dismissal
    // is the safe answer: the skill still loads and its tools ask as usual.
    const g = this.pendingGrant;
    this.pendingGrant = null;
    g?.resolve({ approved: false, dismissed: true });
    this.send('skills-grant-done');
    // Box 3: and the hook consent card — a dismissal, so the skill loads and
    // runs without hooks rather than being silently armed.
    const hk = this.pendingHooks;
    this.pendingHooks = null;
    hk?.resolve({ approved: false, dismissed: true });
    this.send('skills-hooks-done');
  }

  /**
   * D49ih: an approval or a question card is now waiting in this chat. If the
   * tab is not on screen, or the window is not focused, say once that Plato
   * needs an answer — and offer a click that brings the tab back. Never for a
   * plain notice: only the two cards that block a run.
   *
   * VS Code shows a window notification whose "Show chat" button reveals this
   * tab. The Visual Studio shim's information message is a modal dialog, so
   * there the shell is asked through its own attention hook instead.
   */
  private notifyAttention(): void {
    if (this.attentionShown) return;
    const state = (
      vscode.window as unknown as { state?: { focused?: boolean } }
    ).state;
    const focused = state === undefined || state.focused !== false;
    if (this.panel.active && focused) return;
    this.attentionShown = true;
    const title = this.chatTitle.trim();
    const message =
      title.length > 0
        ? `Plato needs your answer in \u201c${title}\u201d.`
        : 'Plato needs your answer.';
    if (this.opts.capabilities.host === 'vscode') {
      void vscode.window
        .showInformationMessage(message, 'Show chat')
        .then((pick) => {
          if (pick === 'Show chat') this.panel.reveal();
        });
      return;
    }
    this.panel.attention?.(message);
  }

  /** D34: ask_user — posts stacked question cards (one per question). */
  private askUser(req: { questions: AskQuestion[] }): Promise<string[]> {
    // D49bg: the row is written BEFORE the promise, as the stuck card's is, so a
    // reload rebuilds the card the host is still waiting on.
    this.push({ k: 'question-open', questions: req.questions });
    this.openQuestions = req.questions;
    return new Promise((resolve) => {
      this.pendingQuestion = resolve;
      // D49aq: remembered so a cancel can resolve with one answer per question.
      this.pendingQuestionCount = req.questions.length;
      void this.panel.webview.postMessage({
        type: 'user-question',
        questions: req.questions,
      });
      this.notifyAttention();
    });
  }
  /**
   * D49v: `open` marks the payload sent IN REPLY TO a request to see Settings.
   * Every other settings payload is a background refresh, and the webview must
   * not move the view for one — the host sends them after any connection
   * change, including a model fetch that lands a network round trip after the
   * user has already gone back to the chat.
   */
  /**
   * D49bz: writes the .gitignore switch to the target that already holds a
   * value — the folder or workspace override if there is one, otherwise the
   * user settings. Writing Global while a workspace override exists would
   * change nothing visible and read as a broken switch.
   */
  private async setRespectGitignore(value: boolean): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('plato');
    const current = cfg.inspect<boolean>('search.respectGitignore');
    const hasFolder = (vscode.workspace.workspaceFolders ?? []).length > 0;
    const target =
      current?.workspaceFolderValue !== undefined && hasFolder
        ? vscode.ConfigurationTarget.WorkspaceFolder
        : current?.workspaceValue !== undefined
          ? vscode.ConfigurationTarget.Workspace
          : vscode.ConfigurationTarget.Global;
    // `update` resolving is not the configuration having changed: a payload
    // built immediately afterwards can still read the old value, and the switch
    // then re-renders in the state the user just clicked away from. Wait for the
    // change event (bounded) before the panel re-reads.
    const applied = new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        sub.dispose();
        resolve();
      };
      const sub = vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('plato.search.respectGitignore')) done();
      });
      const timer = setTimeout(done, 1000);
    });
    try {
      await cfg.update('search.respectGitignore', value, target);
    } catch (e) {
      void this.sendSettings(
        'Could not save the search setting — ' +
          (e instanceof Error ? e.message : String(e)),
      );
      return;
    }
    await applied;
    void this.sendSettings();
  }

  /** D49iw: one of the two outside-project settings; false unless set true. */
  private outsideSetting(kind: 'read' | 'write'): boolean {
    return (
      vscode.workspace
        .getConfiguration('plato')
        .get<boolean>(kind === 'read' ? 'outside.read' : 'outside.write', false) ===
      true
    );
  }

  /**
   * D49iw: writes one of the outside-project switches ("Read files outside the
   * project" / "Write files outside the project") to the target that already
   * holds a value — the same rule as the .gitignore switch above.
   */
  private async setOutsideSetting(
    kind: 'read' | 'write',
    value: boolean,
  ): Promise<void> {
    const key = kind === 'read' ? 'outside.read' : 'outside.write';
    const cfg = vscode.workspace.getConfiguration('plato');
    const current = cfg.inspect<boolean>(key);
    const hasFolder = (vscode.workspace.workspaceFolders ?? []).length > 0;
    const target =
      current?.workspaceFolderValue !== undefined && hasFolder
        ? vscode.ConfigurationTarget.WorkspaceFolder
        : current?.workspaceValue !== undefined
          ? vscode.ConfigurationTarget.Workspace
          : vscode.ConfigurationTarget.Global;
    const applied = new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        sub.dispose();
        resolve();
      };
      const sub = vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('plato.' + key)) done();
      });
      const timer = setTimeout(done, 1000);
    });
    try {
      await cfg.update(key, value, target);
    } catch (e) {
      void this.sendSettings(
        'Could not save the setting — ' +
          (e instanceof Error ? e.message : String(e)),
      );
      return;
    }
    await applied;
    void this.sendSettings();
  }

  /**
   * Push the Settings page.
   *
   * `flash` is the one-line banner at the top of the page. `error` names its
   * tone: a thing that did not happen must read as a failure, not as a saved
   * setting (the founder's 2026-12-10 report — a refused key looked like a
   * plain note).
   */
  /** What the Settings card needs to say about GitHub Copilot (2026-12-11). */
  private async copilotSettingsState(): Promise<{
    experimental: true;
    hostAvailable: boolean;
    /**
     * The ONE derived state the page renders (2026-12-11, second round). The
     * page used to combine three booleans itself and could draw a Connected
     * chip over a "not signed in" sentence; models decide, and the session
     * only separates "signed in, not started" from "signed out".
     */
    status: 'ready' | 'not-started' | 'signing-in' | 'signed-out';
    githubSignedIn: boolean;
    signedIn: boolean;
    connected: boolean;
    waiting: boolean;
    /** A sign-in attempt is in flight; the page shows its own state for it. */
    signingIn: boolean;
    /** Which editor hosts this page (2026-12-14): `vs` omits VS Code-only copy and controls. */
    host: 'cli' | 'vscode' | 'vs';
    extension: { present: boolean; active: boolean };
    models: { id: string; name: string; family: string; maxInputTokens: number }[];
    excluded: { id: string; reason: string; detail: string }[];
  }> {
    const connected = readConnections().some((c) => c.kind === 'copilot');
    const host = this.opts.capabilities.host ?? 'vscode';
    if (copilotLm() === undefined) {
      return {
        experimental: true,
        hostAvailable: false,
        host,
        status: 'signed-out',
        githubSignedIn: false,
        signedIn: false,
        // A stored connection alone is never "connected" (2026-12-11): this
        // host cannot confirm a single model.
        connected: false,
        waiting: false,
        signingIn: false,
        extension: { present: false, active: false },
        models: [],
        excluded: [],
      };
    }
    // 2026-12-11: models are the primary truth. The session is read silently,
    // with no scope request, only to tell "signed in, not started" from
    // "signed out" — and a failed lookup is UNKNOWN, which is never signed out.
    const session = await copilotGithubSession();
    try {
      const models = await listCopilotModels();
      const evidence = this.copilotEvidence(models);
      // 2026-12-11 (ORDER, not priority): a sign-out counts only while it is
      // newer than the last model listing and the last signed-in session.
      // This REPLACES "an absent session beats models" — the session read lags
      // right after a sign-in, and that rule painted a working Copilot red.
      //
      // And while a sign-in attempt is in flight (2026-12-11, founder), the
      // card shows the ATTEMPT: a Signed out render between the browser return
      // and the first listing is a false state, so it is never produced.
      const pendingRemoval = this.copilotSignedOut();
      const status =
        models.length > 0 && !pendingRemoval
          ? 'ready'
          : this.copilotSigningIn
            ? 'signing-in'
            : pendingRemoval
              ? 'signed-out'
              : session.state === 'absent'
                ? 'signed-out'
                : 'not-started';
      const offered = status === 'signed-out' ? [] : evidence.offered;
      return {
        experimental: true,
        hostAvailable: true,
        host,
        status,
        githubSignedIn: session.state === 'present',
        signedIn: status === 'ready',
        // Models are the primary truth: a stored connection counts as
        // connected only while Copilot actually offers a model in this window.
        connected: connected && status === 'ready',
        waiting: this.copilotWaiting,
        signingIn: this.copilotSigningIn,
        extension: copilotExtensionState(),
        models: offered.map((m) => ({
          id: m.id,
          name: m.name,
          family: m.family,
          maxInputTokens: m.maxInputTokens,
        })),
        excluded: status === 'signed-out' ? [] : evidence.excluded,
      };
    } catch {
      return {
        experimental: true,
        hostAvailable: true,
        host,
        status: this.copilotSigningIn
          ? 'signing-in'
          : this.copilotSignedOut() || session.state === 'absent'
            ? 'signed-out'
            : 'not-started',
        githubSignedIn: session.state === 'present',
        signedIn: false,
        connected: false,
        waiting: this.copilotWaiting,
        signingIn: this.copilotSigningIn,
        extension: copilotExtensionState(),
        models: [],
        excluded: [],
      };
    }
  }

  private async sendSettings(
    flash?: string,
    open = false,
    error = false,
  ): Promise<void> {
    // D49jj: the page drops the prompt view when it draws Settings.
    if (open) this.promptViewOpen = false;
    const userRaw = new Set(rawUserConnections().map((u) => u.id));
    // 2026-12-11 (founder): one truth per state. The Copilot state decides
    // whether its connection may appear at all, so "Providers — N configured"
    // counts a Copilot connection only while it is actually usable.
    const copilotState = await this.copilotSettingsState();
    const connections = [];
    for (const c of readConnections()) {
      if (c.kind === 'copilot' && !copilotState.signedIn) continue;
      // Copilot borrows the signed-in account; it has no key of Plato's.
      const keyStatus =
        c.kind === 'copilot' ||
        (await this.ctx.secrets.get(`plato.providers.${c.id}.apiKey`)) !==
          undefined
          ? 'set'
          : 'missing';
      // D49t: the per-model context windows, so the Settings list can show them
      // as a subtitle. Resolved through the SAME rule as the run and the
      // composer picker, so no two surfaces can quote different numbers. Only
      // models with a known window appear; absence is what makes the UI say
      // "context unknown" instead of inventing a figure.
      const poolByName = new Map(
        (c.pool ?? []).map((p) => [p.id, p] as const),
      );
      const ctx: Record<string, number> = {};
      // D49z: one offered list, the same one the run and the composer picker
      // see. It was two fields — a ticked subset and the fetched pool — until
      // the tick boxes went.
      const offered = resolveOfferedModels(c.allModels, c.models);
      for (const mid of offered) {
        const n = resolveMaxContext(poolByName.get(mid)?.maxContext);
        if (n !== null) ctx[mid] = n;
      }
      connections.push({
        id: c.id,
        kind: c.kind,
        baseUrl: c.baseUrl ?? '',
        models: offered,
        ctx,
        // "We could not ask" is not "the provider published nothing". The
        // page has different words for each; only the former is a check that
        // failed, and only the latter is a fact about the model.
        ctxError: this.poolCheckErrors.has(c.id),
        keyStatus,
        builtin: !userRaw.has(c.id),
      });
    }
    const defaultModel = this.effectiveModel();
    // D49hb: the compact-model tip. It comes from the worker's OWN connection
    // only, and never for Copilot (its inference is the plan's, with no list
    // price). The webview shows it in Duo and Academy when a philosopher is
    // still on the worker's model.
    const workerConnId = splitModelRef(defaultModel)?.connectionId;
    const workerConn = connections.find((c) => c.id === workerConnId);
    const compactTip =
      workerConn && workerConn.kind !== 'copilot'
        ? compactModelTip(defaultModel, workerConn.models)
        : null;
    void this.panel.webview.postMessage({
      type: 'settings',
      open,
      connections,
      defaultModel,
      modelItems: this.modelItems(),
      reasoning: vscode.workspace
        .getConfiguration('plato')
        .get<string>('reasoning', 'off'),
      // D49bz: the same value the Settings editor shows, so the gear's switch
      // and the editor's checkbox can never disagree — one setting, two doors.
      respectGitignore: vscode.workspace
        .getConfiguration('plato')
        .get<boolean>('search.respectGitignore', false),
      // D49iw: the two outside-project switches in Others, off by default.
      outside: {
        read: this.outsideSetting('read'),
        write: this.outsideSetting('write'),
      },
      presets: PROVIDER_PRESETS.map((p) => ({
        value: p.id,
        label: p.label,
        kind: p.kind,
        baseUrl: p.baseUrl,
      })),
      // D37/D44d: the Settings page's Context slider reads `d.compaction`.
      // This payload used to omit it, so every render fell back to 0.8 and a
      // stored 0.7 was displayed as 80% while the file held 0.7. The ring read
      // the same state from `postModelState`; both surfaces now get one value.
      compaction: this.compactionState(),
      memory: { defaultMode: this.defaultMemoryMode() },
      orchestration: {
        mode: vscode.workspace
          .getConfiguration('plato')
          .get<'solo' | 'duo' | 'academy'>('orchestration', 'solo'),
        personas: PERSONAS.map((p) => ({
          id: p.id,
          name: p.name,
          epithet: p.epithet,
          role: p.role,
        })),
        // D47f: the philosopher colour palette. The webview is a plain
        // template literal with no imports, so the ids + hexes ride along.
        colors: PHILOSOPHER_COLORS.map((c) => ({ id: c.id, hex: c.hex })),
        // D47g: the role cap, for the same reason — the parser enforces it,
        // and the box mirrors it with maxlength.
        roleMaxChars: ROLE_MAX_CHARS,
        duo: this.duoStatus(),
        academy: this.academyStatus(),
        compactTip,
      },
      workers: await this.workersState(),
      // D49bc: the protected-file lists, so the panel can show and edit them
      // (D45c — a knob that exists only in settings.json is not discoverable).
      // The built-in names ride along to be SHOWN and not edited: removing
      // `.env` everywhere is a silent hole, so the deliberate way to unprotect
      // one is a path on the allow list, where the user can see which file they
      // meant.
      secrets: {
        builtin: [...SECRET_DENYLIST],
        extra: this.secretSetting('secrets.protect'),
        allow: this.secretSetting('secrets.allow'),
      },
      // D49bt: MCP configuration + the last run's outcome. A sibling of
      // `secrets`, deliberately NOT inside `orchestration` — that object is the
      // Duo/Academy block and putting MCP there would say it is staff.
      mcp: this.mcpStatus(),
      // 2026-12-11 (D49gy): the Copilot card's state. `experimental` is part of
      // the payload on purpose, so the label cannot drift from the feature.
      copilot: copilotState,
      ...(flash ? { flash, ...(error ? { flashError: true } : {}) } : {}),
    });
    this.postModelState();
    if (open) { this.refreshStaleModelWindows(); }
  }

  /** The advertised context window of the model a run would use, or null. */
  private contextWindowForEffectiveModel(): number | null {
    const parts = splitModelRef(this.effectiveModel());
    const conn = parts
      ? readConnections().find((c) => c.id === parts.connectionId)
      : undefined;
    const advertised =
      conn && parts ? this.advertisedLimits(conn, parts.model) : undefined;
    return resolveMaxContext(advertised?.context);
  }

  /** Save this tab's context snapshot (undefined clears the stored key). */
  private persistContextSnapshot(): Thenable<void> {
    return this.ctx.workspaceState.update(
      tabContextKey(this.tabId),
      this.contextSnapshot ?? undefined,
    );
  }

  /** The Settings default for new chats only; never applied to open chats. */
  private defaultMemoryMode(): MemoryMode {
    const v = vscode.workspace
      .getConfiguration('plato')
      .get<string>('memory.mode', 'short');
    return v === 'full' ? 'full' : 'short';
  }

  /** Where this chat's raw full history lives in local workspaceState. */
  private rawStoreKey(): string {
    return this.linkedChatId !== ''
      ? chatRawKey(this.linkedChatId)
      : tabRawKey(this.tabId);
  }

  private persistMemoryMode(): Thenable<void> {
    return this.ctx.workspaceState.update(
      tabMemoryModeKey(this.tabId),
      this.memoryMode,
    );
  }

  /** Save (or clear) this chat's raw full history. */
  private persistRawHistory(): Thenable<void> {
    if (
      this.memoryMode !== 'full' ||
      this.rawHistory === undefined ||
      this.rawHistory.length === 0
    ) {
      return this.ctx.workspaceState.update(this.rawStoreKey(), undefined);
    }
    return this.ctx.workspaceState.update(this.rawStoreKey(), this.rawHistory);
  }

  /** Delete raw full history from every storage place this chat can own. */
  private async deleteRawHistoryStorage(): Promise<void> {
    const keys = new Set<string>([tabRawKey(this.tabId)]);
    if (this.linkedChatId !== '') keys.add(chatRawKey(this.linkedChatId));
    for (const key of keys) {
      await this.ctx.workspaceState.update(key, undefined);
    }
  }

  private hasSavedRaw(): boolean {
    return (
      this.memoryMode === 'full' &&
      this.rawHistory !== undefined &&
      this.rawHistory.length > 0
    );
  }

  /**
   * Full-mode raw-history overflow warning, or null. The raw tail is never
   * truncated; when the next full request would exceed the model's window the
   * popover says so and names `/compact` as the way to shrink it.
   */
  private memoryOverflowWarning(): string | null {
    if (this.liveOverflow !== null) return this.liveOverflow;
    if (this.memoryMode !== 'full') return null;
    const raw = this.rawHistory;
    if (raw === undefined || raw.length === 0) return null;
    const window = this.retainedWindow();
    if (window === null || !Number.isFinite(window) || window <= 0) return null;
    const overhead = this.retainedNow().overhead;
    const overflow = rawOverflow(raw, overhead, window);
    return overflow === null ? null : rawOverflowNotice(overflow);
  }

  /** 2026-12-19: state of the in-chat Plato Memory control. */
  private memoryFields(): {
    mode: MemoryMode;
    pending: MemoryMode | null;
    working: boolean;
    hasRaw: boolean;
    overflow: string | null;
    defaultMode: MemoryMode;
  } {
    return {
      mode: this.memoryMode,
      pending: this.pendingMemoryMode,
      working: this.busy,
      hasRaw: this.hasSavedRaw(),
      overflow: this.memoryOverflowWarning(),
      defaultMode: this.defaultMemoryMode(),
    };
  }

  private postMemoryState(): void {
    void this.panel.webview.postMessage({
      type: 'memory',
      ...this.memoryFields(),
    });
  }

  /** Update the linked History row's mode in place so reopen keeps it. */
  private updateLinkedChatMemoryMode(mode: MemoryMode): Promise<void> {
    if (this.linkedChatId === '') return Promise.resolve();
    const id = this.linkedChatId;
    return queueSessionsWrite(async () => {
      const list = this.sessions();
      const prev = list.find((s) => s.id === id);
      if (prev === undefined || prev.memoryMode === mode) return;
      await this.ctx.workspaceState.update(
        SESSIONS_KEY,
        list.map((s) => (s.id === id ? { ...s, memoryMode: mode } : s)),
      );
    });
  }

  /**
   * 2026-12-19: drop summary rows written by a Full results raw-history fold.
   * They are boundaries for raw replay only; if they stayed in the log after a
   * Full -> Short switch, the short request would treat the newest one as its
   * boundary and drop the kept tail rows before it. Ordinary short-fold rows
   * and in-run compaction rows are kept. Returns true when a row was removed.
   */
  private async removeRawFoldRows(): Promise<boolean> {
    const kept = this.log.filter(
      (e) => !(e.k === 'compact' && e.rawFold === true),
    );
    if (kept.length === this.log.length) return false;
    this.log.length = 0;
    this.log.push(...kept);
    await this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    return true;
  }

  /**
   * Change THIS chat's Plato Memory mode now (the run is not active). Full to
   * Short deletes every saved raw result; Short to Full starts raw saving from
   * the next message and keeps earlier messages as Short notes.
   */
  private async applyMemoryMode(
    target: MemoryMode,
    opts: { hadRaw?: boolean; holdNotice?: boolean } = {},
  ): Promise<void> {
    if (target === this.memoryMode && this.pendingMemoryMode === null) return;
    const hadRaw = opts.hadRaw ?? this.hasSavedRaw();
    const hasEarlier = this.log.some(
      (e) =>
        e.k === 'msg' &&
        (e.cls === 'you' || e.cls === 'bot' || e.cls === 'in'),
    );
    this.pendingMemoryMode = null;
    this.memoryMode = target;
    await this.persistMemoryMode();
    if (target === 'short') {
      this.rawHistory = undefined;
      await this.deleteRawHistoryStorage();
      await this.updateLinkedChatMemoryMode('short');
      // Remove Full-only raw-fold summary boundaries before this chat can send
      // a short request; the kept tail rows stay in the log.
      const removedRawFold = await this.removeRawFoldRows();
      const hadRawText = hadRaw
        ? 'Short notes from your next message on. Saved full results were deleted.'
        : 'Short notes from your next message on.';
      this.postMemoryState();
      if (removedRawFold) this.repostTranscript();
      this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: hadRawText });
      if (opts.holdNotice === true) this.heldMemoryNotice = hadRawText;
      else this.send('notice', hadRawText);
    } else {
      // Earlier raw output cannot be recovered; raw turns start with the next
      // message while earlier conversation replays in short form.
      this.rawHistory = undefined;
      await this.deleteRawHistoryStorage();
      await this.updateLinkedChatMemoryMode('full');
      const fullText = hasEarlier
        ? 'Full results from your next message on. Earlier messages stay short notes.'
        : 'Full results from your next message on.';
      this.postMemoryState();
      this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: fullText });
      if (opts.holdNotice === true) this.heldMemoryNotice = fullText;
      else this.send('notice', fullText);
    }
    this.postContextSnapshot();
  }

  /** Request from the in-chat control (or the page after its confirmation). */
  private async setChatMemoryMode(target: MemoryMode): Promise<void> {
    if (target === this.memoryMode) {
      if (this.pendingMemoryMode !== null) {
        this.pendingMemoryMode = null;
        this.postMemoryState();
      }
      return;
    }
    if (this.pendingMemoryMode === target) return;
    if (this.busy) {
      this.pendingMemoryMode = target;
      this.postMemoryState();
      return;
    }
    await this.applyMemoryMode(target);
  }

  /**
   * 2026-12-19: settle Plato Memory once a run has ended (success, failure or
   * an early return). A switch queued during the run is applied FIRST, so a
   * Full -> Short switch deletes any raw results the run produced instead of
   * saving them; a Short -> Full switch does not save this run's raw turns,
   * which begin with the next message. On a failed run `produced` is undefined
   * and the previously saved raw history is kept untouched.
   */
  private async settleMemoryAfterRun(
    produced: CanonicalMessage[] | undefined,
    holdNotice = false,
  ): Promise<void> {
    const target = this.pendingMemoryMode;
    if (target !== null) {
      const hadRaw =
        target === 'short'
          ? this.hasSavedRaw() || produced !== undefined
          : undefined;
      await this.applyMemoryMode(target, {
        ...(hadRaw === undefined ? {} : { hadRaw }),
        ...(holdNotice ? { holdNotice: true } : {}),
      });
      return;
    }
    if (this.runMemoryMode === 'full' && produced !== undefined) {
      this.rawHistory = produced;
      await this.persistRawHistory();
      this.postMemoryState();
      this.postContextSnapshot();
      return;
    }
    if (this.memoryMode === 'short' && this.rawHistory !== undefined) {
      this.rawHistory = undefined;
      await this.deleteRawHistoryStorage();
      this.postMemoryState();
      this.postContextSnapshot();
    }
  }

  /** The window the ring divides by, or null when the model publishes none. */
  private retainedWindow(): number | null {
    const advertised = this.contextWindowForEffectiveModel();
    if (advertised !== null) return advertised;
    return this.contextSnapshot?.maxContext ?? null;
  }

  /** Log rows the retained ring measures (pending in-run summary previewed). */
  private retainedRows(): Entry[] {
    const pending = this.pendingCompaction;
    if (pending === null) return this.log;
    return withPendingCompaction(this.log, pending.summary, pending.boundary, {
      taskRow: this.runTaskRow,
      historyRows: this.runHistoryRows,
    });
  }

  /**
   * The retained conversation memory the next message would carry: fixed
   * overhead plus the capped history `planRequest` sends. Live in-run working
   * context is never part of this figure.
   */
  private retainedNow(): RetainedBreakdown {
    const snap = this.contextSnapshot;
    const input = {
      ...(snap?.overhead !== undefined ? { overhead: snap.overhead } : {}),
      ...(snap?.basePrompt !== undefined
        ? { basePrompt: snap.basePrompt }
        : {}),
      ...(snap?.toolDefs !== undefined ? { toolDefs: snap.toolDefs } : {}),
      maxContext: this.retainedWindow(),
      threshold: this.compactionState().threshold,
    };
    // Full results: the retained history is the stored exact raw conversation,
    // not the short row log. While a full run is live, the ring follows the
    // capped live context core reports; at run end the persisted raw history
    // becomes the figure again. Before the first raw turn (Short -> Full
    // switch), the earlier short conversation is what the next request carries.
    if (this.memoryMode === 'full') {
      if (this.rawHistory !== undefined && this.rawHistory.length > 0) {
        const b = rawRetainedBreakdown(this.rawHistory, input);
        if (this.runFullRetained !== null) {
          return { ...b, total: this.runFullRetained };
        }
        return b;
      }
      // The first full run after a Short -> Full switch has no stored raw yet;
      // while it is live, follow the live full-mode retained total.
      if (this.runFullRetained !== null) {
        return {
          ...retainedBreakdown(this.retainedRows(), input),
          total: this.runFullRetained,
        };
      }
    }
    return retainedBreakdown(this.retainedRows(), input);
  }

  /** Fixed prompt overhead used by folds and the idle clock. */
  private retainedOverhead(): number {
    return this.retainedNow().overhead;
  }

  /**
   * Keep the snapshot's denominator in step with the effective model. Called
   * whenever the model list refreshes (the picker, a settings write, a pool
   * refresh), so a model switch re-sizes the ring without waiting for a run.
   */
  private syncContextWindow(): void {
    if (this.contextSnapshot === null) return;
    const maxContext = this.contextWindowForEffectiveModel();
    if (this.contextSnapshot.maxContext === maxContext) return;
    this.contextSnapshot = { ...this.contextSnapshot, maxContext };
    void this.persistContextSnapshot();
  }

  /**
   * 2026-12-19: the retained context payload the page draws its ring and
   * popover from. The ring total is always recomputed; `peak` is the live
   * working-context peak of this run (or the last run when idle), kept
   * separate from the retained total.
   */
  private contextFields(): ContextFields {
    const b = this.retainedNow();
    const snap = this.contextSnapshot;
    const running = this.running;
    const peak = running ? this.runPeak : snap?.lastRunPeak ?? 0;
    return {
      total: b.total,
      overhead: b.overhead,
      basePrompt: b.basePrompt,
      toolDefs: b.toolDefs,
      receipts: b.receipts,
      user: b.user,
      assistant: b.assistant,
      summary: b.summary,
      maxContext: b.maxContext,
      threshold: this.compactionState().threshold,
      lastInputTokens: snap?.lastInputTokens ?? null,
      peak: peak > 0 ? peak : null,
      running,
    };
  }

  /**
   * Post the retained context — recomputed from the log on every row change,
   * fold, model switch, resume and run event. Empty conversations post zeros,
   * legacy chats without a snapshot still get a computed number, and the
   * window stays null only when the model publishes none.
   */
  private postContextSnapshot(): void {
    void this.panel.webview.postMessage({
      type: 'context',
      runId: '',
      turn: 0,
      ...this.contextFields(),
    });
  }

  /** The same payload for a restore message. */
  private restoreContextPayload(): ContextFields {
    return this.contextFields();
  }

  /**
   * 2026-12-19: write the run's last in-run compaction into the log once, at
   * its resolved boundary. Called before the final reply row is appended, so a
   * boundary at the end places the summary ahead of that reply.
   */
  private commitRunCompaction(): boolean {
    const pending = this.pendingCompaction;
    if (pending === null) return false;
    this.pendingCompaction = null;
    const insertAt = resolveCompactionBoundary(this.log, pending.boundary, {
      taskRow: this.runTaskRow,
      historyRows: this.runHistoryRows,
    });
    this.log = applyFold(
      this.log,
      { insertAt, covered: [], tokens: 0 },
      { k: 'compact', text: pending.summary } as Entry,
    );
    if (this.log.length > LOG_MAX) {
      this.recordTrim(LOG_MAX);
    }
    void this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    return true;
  }

  /** Rebuild the page transcript from the current log and retained context. */
  private repostTranscript(): void {
    // D49jj: a restore returns the page to the chat; the prompt view is closed.
    this.promptViewOpen = false;
    void this.panel.webview.postMessage({
      type: 'restore',
      copilotAvailable: copilotLm() !== undefined,
      log: this.pageLog(),
      hasConnections: readConnections().length > 0,
      model: this.effectiveModel(),
      title: this.chatTitle,
      context: this.restoreContextPayload(),
    });
    this.postMemoryState();
  }

  /**
   * A stored model list written before the reader knew an endpoint's window
   * field can hold no window at all. `ensureModelPool` refreshes that list when
   * a run starts, but a user who has just connected is looking at Settings
   * before any run — and "context unknown" about a model whose window is one
   * request away is exactly the wrong first impression. Opening Settings is
   * that moment.
   *
   * The rule is not restated here: each connection is offered to
   * `ensureModelPool`, so the TTL and the "every entry carries a window" test
   * stay in one place. A successful refresh posts the settings again, which
   * fills the open page in; a failed one is as silent as a failed run refresh.
   */
  private refreshStaleModelWindows(): void {
    for (const conn of readConnections()) {
      if (conn.kind === 'copilot') continue;
      void (async () => {
        let apiKey = await this.ctx.secrets.get(
          `plato.providers.${conn.id}.apiKey`,
        );
        if (!apiKey && conn.id === 'anthropic') {
          apiKey = await this.ctx.secrets.get(LEGACY_KEY);
        }
        if (!apiKey) {
          // Nothing to ask with. The provider card already says the key is
          // missing; a "could not check" left over from before is not useful.
          if (this.poolCheckErrors.delete(conn.id)) void this.sendSettings();
          return;
        }
        const hadError = this.poolCheckErrors.has(conn.id);
        const outcome = await this.ensureModelPool(conn, apiKey, {
          // A page the user is looking at gets a longer leash than a run start,
          // and one more try after a pause. Nothing is waiting on this.
          timeoutMs: 15000,
          retries: 1,
          retryPauseMs: 1000,
        });
        if (outcome === 'failed') this.poolCheckErrors.add(conn.id);
        else this.poolCheckErrors.delete(conn.id);
        // 'fresh' with no earlier error has nothing to repaint.
        if (outcome !== 'fresh' || hadError) void this.sendSettings();
      })();
    }
  }

  /** True when the effective model supports reasoning (D28 phase 2). */
  private reasoningCapable(): boolean {
    const parts = splitModelRef(this.effectiveModel());
    return parts ? modelSupportsReasoning(parts.model) : false;
  }

  /** Done-card extras for philosopher health (D33+): unparseable/degraded. */
  /** D49hf: waits for in-flight checks up to a bound, then lets the run end. */
  private async settleObserverChecks(
    pending: Set<Promise<void>>,
    maxMs = 5000,
  ): Promise<void> {
    if (pending.size === 0) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, maxMs);
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
      Promise.all([...pending]).then(done, done);
    });
  }

  private obsExtras(
    observers: { agent: ObserverAgent; name: string }[],
  ): string {
    const parts: string[] = [];
    // D49eo: a check that produced no usable answer, for either reason — the
    // allowance ran out, or the reply could not be read.
    const unanswered = observers.reduce(
      (s, o) => s + o.agent.parseErrors + o.agent.cutShort,
      0,
    );
    const degraded = observers.reduce((s, o) => s + o.agent.degraded, 0);
    if (unanswered > 0) {
      parts.push(`${unanswered} unanswered`);
    }
    if (degraded > 0) {
      parts.push(`${degraded} tier-blocked`);
    }
    const tokens = observers.reduce(
      (sum, o) => sum + o.agent.inputTokens + o.agent.outputTokens,
      0,
    );
    if (tokens > 0) {
      parts.push(`${tokens.toLocaleString('en-US')} tok`);
    }
    // D49ii: no price in the product UI. Observer cost still reaches the run
    // record; the line reads tokens only.
    return parts.length > 0 ? ` · ${parts.join(' · ')}` : '';
  }

  /**
   * D47: Duo state for the Settings editor + header chip. A missing file is
   * NOT an error — the form pre-fills from the built-in default and the first
   * edit materializes ~/.plato/DUO.yaml (edits create it). A present-but-
   * broken file surfaces its parse error and the form pre-fills defaults so
   * the next edit repairs it.
   */
  private duoStatus(): {
    source: 'file' | 'default';
    name: string;
    error: string;
    philosopher: {
      persona: string;
      name: string;
      role: string;
      model: string;
      color: string;
      pause: boolean;
      cancel: boolean;
      maxInterventions: number;
    };
  } {
    let cfg: ReturnType<typeof loadDuoConfig> = null;
    let source: 'file' | 'default' = 'default';
    let error = '';
    try {
      cfg = loadDuoConfig(this.homePlatoDir());
      if (cfg !== null) {
        source = 'file';
      }
    } catch (e) {
      source = 'file'; // the file exists but does not parse
      error = e instanceof Error ? e.message : 'error';
    }
    const raw = cfg !== null ? cfg.philosopher : defaultDuoPhilosopher();
    return {
      source,
      name: duoObserverSpec(raw, '').name,
      error,
      philosopher: {
        persona: raw.persona,
        name: raw.name ?? '',
        role: raw.role ?? '',
        model: raw.model ?? '',
        color: raw.color ?? '',
        pause: raw.pause ?? false,
        cancel: raw.cancel ?? false,
        maxInterventions: raw.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS,
      },
    };
  }

  /** Academy state for the Settings editor (D47): full member detail. */
  private academyStatus(): {
    available: boolean;
    name: string;
    members: {
      name: string;
      kind: string;
      model: string;
      role?: string;
      persona?: string;
      color?: string;
      guidance?: boolean;
      pause?: boolean;
      cancel?: boolean;
      maxInterventions?: number;
    }[];
    error: string;
  } {
    try {
      const team = loadTeamConfig(this.homePlatoDir());
      if (team === null) {
        // Missing file is not an error: the Settings editor pre-seeds a
        // council and the first change creates the file.
        return {
          available: false,
          name: '',
          members: [],
          error: '',
        };
      }
      return {
        available: true,
        name: team.name,
        members: team.members.map((m) => ({
          name: m.name,
          kind: m.kind,
          model: m.model,
          role: m.role ?? '',
          persona: m.persona ?? '',
          color: m.color ?? '',
          guidance: m.guidance ?? true,
          pause: m.pause ?? false,
          cancel: m.cancel ?? false,
          maxInterventions: m.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS,
        })),
        error: '',
      };
    } catch (e) {
      return {
        available: false,
        name: '',
        members: [],
        error: e instanceof Error ? e.message : 'error',
      };
    }
  }

  /**
   * MCP state for the Settings section (D49bt). Mirrors `academyStatus`'s
   * contract exactly: a missing file is NOT an error, a malformed one is.
   *
   * This reports CONFIGURATION plus the outcome of the last run. It deliberately
   * does not start servers — `sendSettings` is not a once-per-open call (it fires
   * on every connection change, model fetch and home-file watcher event), and
   * `McpServer.start` spawns a child process from the user's own config with a
   * 20-second handshake. Rendering a settings page must not execute the user's
   * configured commands, repeatedly, or block on a hung one.
   *
   * `tools: null` is "has not run yet" and `0` is "ran and exposed nothing" —
   * the two are different facts and the panel says so.
   */
  private mcpStatus(): {
    available: boolean;
    servers: {
      name: string;
      disabled: boolean;
      tools: number | null;
      error: string;
    }[];
    error: string;
  } {
    try {
      const cfg = loadMcpConfig(this.homePlatoDir());
      const names = Object.keys(cfg);
      if (names.length === 0) {
        // No file, and an empty file, are the same thing to a user: none
        // configured. Neither is an error.
        return { available: false, servers: [], error: '' };
      }
      return {
        available: true,
        servers: names.map((name) => ({
          name,
          disabled: cfg[name]?.disabled === true,
          tools: this.mcpLastRun.get(name)?.tools ?? null,
          error: this.mcpLastRun.get(name)?.error ?? '',
        })),
        error: '',
      };
    } catch (e) {
      return {
        available: false,
        servers: [],
        error: e instanceof Error ? e.message : 'error',
      };
    }
  }

  /** Posts grouped dropdown + reasoning state in one payload. */
  private postModelState(): void {
    // The effective model may have changed (the picker, a settings write, a
    // refreshed pool) — re-size the context ring's denominator first.
    this.syncContextWindow();
    void this.panel.webview.postMessage({
      type: 'models',
      // D43: the webview toggles its empty-composer state from this.
      hasConnections: readConnections().length > 0,
      items: this.modelItems(),
      // D47h: the authoritative model, so the panel cannot drift from what a
      // run would actually use (the composer picker and the Duo/Academy doer
      // rows are all views of this one value).
      effectiveModel: this.effectiveModel(),
      reasoningCapable: this.reasoningCapable(),
      reasoning: vscode.workspace
        .getConfiguration('plato')
        .get<string>('reasoning', 'off'),
      orchestration: vscode.workspace
        .getConfiguration('plato')
        .get<'solo' | 'duo' | 'academy'>('orchestration', 'solo'),
      duo: this.duoStatus(),
      academy: this.academyStatus(),
      // D37: live context UI state.
      compaction: this.compactionState(),
    });
    // A model change, a settings refresh, a first load or a reopened chat must
    // leave the ring with the saved snapshot (or zeros on an empty chat).
    this.postContextSnapshot();
    // Full-mode overflow can change with the model window.
    this.postMemoryState();
  }

  /**
   * D37: shape used by the webview header pill + settings slider.
   * `mode` defaults to auto so first-time users get the safe default;
   * `threshold` is clamped to [0.5, 0.95] in the loop itself.
   */
  /** D44d: compaction is always auto at the threshold (Manual is gone). */
  private compactionState(): {
    mode: 'auto' | 'manual';
    threshold: number;
    idle: boolean;
    hideBeforeSummary: boolean;
  } {
    const cfg = vscode.workspace.getConfiguration('plato');
    const threshold = cfg.get<number>('compaction.threshold', 0.8);
    return {
      mode: 'auto',
      threshold: typeof threshold === 'number' && Number.isFinite(threshold)
        ? threshold
        : 0.8,
      // D49dl: off unless the user asked. It summarises BELOW the threshold by
      // design, which is exactly what the user must opt into.
      idle: cfg.get<boolean>('compaction.idle', false) === true,
      // D49dm: a VIEW preference. The transcript keeps every row either way.
      hideBeforeSummary:
        cfg.get<boolean>('chat.hideBeforeSummary', true) !== false,
    };
  }

  /**
   * 2026-12-11 (founder feedback): there is no separate Connect step. When
   * VS Code has a signed-in Copilot that lists models, the connection is
   * stored silently so the models are simply available; VS Code's own consent
   * prompt still appears once, when the first message is actually sent.
   * Returns true when the stored connection changed.
   */
  /**
   * A GitHub session just changed (2026-12-11): the exact moment a browser
   * sign-in lands. Pick it up, nudge Copilot, and poll its model list for up
   * to ~30 s so the card heals itself; the page shows the wait in the amber
   * tone. Check again and Reload appear only when this times out.
   */
  private async onGithubSessionChange(): Promise<void> {
    if (copilotLm() === undefined) return;
    // 2026-12-11 (ORDER, not priority — this replaces the earlier
    // "absent beats models" rule): a sign-out holds only while it is newer
    // than every model listing and every signed-in session. That is what
    // keeps a lagging session read from painting a working Copilot as
    // signed out, and a stale re-announcement from undoing a sign-out.
    if (this.copilotSignedOut()) {
      await this.removeCopilotConnection();
      void this.sendSettings();
      return;
    }
    if (this.copilotWaiting) return;
    this.copilotWaiting = true;
    void this.sendSettings();
    try {
      // No sign-in command here: a session change must never raise another
      // prompt (2026-12-11 sign-in loop).
      const outcome = await waitForCopilotModels({ waitMs: 30_000, intervalMs: 2_000 });
      if (outcome === 'ready') {
        // The wait saw models after the session event: a fresh listing.
        this.noteCopilotModels();
        await this.validateCopilotModels();
      }
    } finally {
      this.copilotWaiting = false;
      void this.sendSettings();
    }
  }

  /**
   * Is a sign-out still the newest fact? (2026-12-11.) The markers are
   * monotonic and every decision reads them, so Settings open, a re-render and
   * a poll can never disagree about the order they happened in.
   */
  private copilotSignedOut(): boolean {
    return (
      this.copilotRemovalAt >
      Math.max(this.copilotModelsAt, this.copilotSignedInAt)
    );
  }

  /** A model listing was observed; it outranks every earlier sign-out. */
  private noteCopilotModels(): void {
    this.copilotModelsAt = ++this.copilotSeq;
  }

  /** Remove the stored Copilot connection when it cannot be used. */
  private async removeCopilotConnection(): Promise<void> {
    // 2026-12-11 (0.31.54): a sign-out releases the composer too. A copilot
    // ref left in the stored model is what the page kept selecting, and the
    // next send then refused it as an unknown connection. The default is the
    // same one the model setting is read with (2179, 8513).
    if (this.preferredModel().startsWith('copilot:')) {
      this.modelOverride = 'anthropic:claude-sonnet-4-5';
      await vscode.workspace
        .getConfiguration('plato')
        .update('model', this.modelOverride, vscode.ConfigurationTarget.Global);
    }
    const user = rawUserConnections();
    if (!user.some((u) => u.kind === 'copilot')) return;
    await vscode.workspace.getConfiguration('plato').update(
      'connections',
      user.filter((u) => u.kind !== 'copilot'),
      vscode.ConfigurationTarget.Global,
    );
  }

  /**
   * What the platform itself proved about Copilot models, keyed id@version
   * (2026-12-11, founder's rule: no name heuristics, no list-wide probes).
   */
  private copilotKnown(): Record<string, CopilotValidationRecord> {
    return this.ctx.globalState.get<Record<string, CopilotValidationRecord>>(
      'plato.copilot.validation',
      {},
    );
  }

  private async saveCopilotKnown(
    next: Record<string, CopilotValidationRecord>,
  ): Promise<void> {
    await this.ctx.globalState.update('plato.copilot.validation', next);
  }

  /**
   * Split the list into offered and not-offered models using EVIDENCE only:
   * a capability the API advertises (tool calling) or a refusal the platform
   * returned for this exact id@version. Everything else stays offered.
   */
  private copilotEvidence(models: Awaited<ReturnType<typeof listCopilotModels>>): {
    offered: typeof models;
    /**
     * 2026-12-11 (Option A): the short label the row shows, and the platform's
     * own sentence beneath it. The sentence is never rewritten.
     */
    excluded: { id: string; reason: string; detail: string }[];
  } {
    const known = this.copilotKnown();
    const offered: typeof models = [];
    const excluded: { id: string; reason: string; detail: string }[] = [];
    for (const model of models) {
      if (model.toolCalling === false) {
        // A capability the model object advertised — no platform sentence.
        excluded.push({ id: model.id, reason: 'Cannot call tools', detail: '' });
        continue;
      }
      const record = known[copilotValidationKey(model.id, model.version)];
      if (record !== undefined && record.ok === false) {
        const raw = (record.reason ?? '').trim();
        // 2026-12-11 (founder): when the short label was MAPPED it already
        // says what happened, so the platform sentence is omitted — three
        // lines per model repeated themselves. The verbatim sentence is shown
        // ONLY when the short reason had to cut it, so it always adds text.
        const mapped = /only available to VS Code core/i.test(raw);
        excluded.push({
          id: model.id,
          reason:
            raw === ''
              ? 'Not usable for agent runs'
              : copilotShortReason(raw, this.opts.capabilities.host),
          detail: !mapped && copilotReasonTruncated(raw) ? raw : '',
        });
        continue;
      }
      offered.push(model);
    }
    return { offered, excluded };
  }

  /**
   * Learn the platform's answer for EVERY offered model, once per id@version
   * (2026-12-11, second round). Every unknown model gets one tiny request,
   * capped at the list size or 10; a quota/permission answer stops the pass
   * and brands nothing. The stored connection is then rewritten from the
   * offered set, so the composer and the card read the same list.
   */
  private validateCopilotModels(): Promise<void> {
    if (this.copilotValidation !== undefined) return this.copilotValidation;
    const pass = this.runCopilotValidation().finally(() => {
      this.copilotValidation = undefined;
    });
    this.copilotValidation = pass;
    return pass;
  }

  private async runCopilotValidation(): Promise<void> {
    if (copilotLm() === undefined) return;
    // 2026-12-11: while a sign-out is the newest fact, nothing is learned or
    // synced from the stale list. Order decides, not the session lookup.
    if (this.copilotSignedOut()) {
      await this.removeCopilotConnection();
      return;
    }
    let models: Awaited<ReturnType<typeof listCopilotModels>>;
    try {
      models = await listCopilotModels();
    } catch {
      return;
    }
    models = models.filter((m) => m.toolCalling !== false);
    if (models.length === 0) return;
    const known = this.copilotKnown();
    const result = await validateCopilotPass({
      models,
      known,
      probe: (id) => probeCopilotModel(id),
    });
    if (result.outcomes.length > 0) {
      const next = { ...known };
      for (const o of result.outcomes) {
        const key = copilotValidationKey(o.id, o.version);
        if (o.outcome.kind === 'ok') next[key] = { ok: true };
        else if (o.outcome.kind === 'not-usable') {
          next[key] = { ok: false, reason: o.outcome.reason };
        }
        // inconclusive leaves no record: the model is not proven bad.
      }
      await this.saveCopilotKnown(next);
    }
    // Rewrite the stored connection from the offered set (which drops every
    // proven-bad model) and move a stale selection. One list feeds the card
    // and the composer; neither can offer a model the platform refused.
    await this.syncCopilotConnection();
  }

  /**
   * Move a stale Copilot selection to the first offered model (2026-12-11).
   * The setting and this tab's snapshot both move, so the composer and the
   * next run agree at once.
   */
  private async resetCopilotSelection(
    offered: Awaited<ReturnType<typeof listCopilotModels>>,
  ): Promise<boolean> {
    if (offered.length === 0) return false;
    const next = copilotSelectionReset(
      this.preferredModel(),
      offered.map((m) => m.id),
    );
    if (next === null) return false;
    this.modelOverride = next;
    await vscode.workspace
      .getConfiguration('plato')
      .update('model', next, vscode.ConfigurationTarget.Global);
    return true;
  }

  private async syncCopilotConnection(): Promise<boolean> {
    if (copilotLm() === undefined) return false;
    // 2026-12-11 (order): a stored connection may not outlive a sign-out that
    // is still the newest fact. A stale model list cannot resurrect it.
    if (this.copilotSignedOut()) {
      await this.removeCopilotConnection();
      return false;
    }
    let models: Awaited<ReturnType<typeof listCopilotModels>>;
    try {
      models = await listCopilotModels();
    } catch {
      return false;
    }
    const usable = this.copilotEvidence(models).offered;
    // A stored selection that this list no longer offers moves here too, so a
    // Settings open heals the composer even with no model-list event.
    await this.resetCopilotSelection(usable);
    if (usable.length === 0) return false;
    const ids = usable.map((m) => m.id);
    const user = rawUserConnections();
    const existing = user.find((u) => u.kind === 'copilot');
    const same =
      existing !== undefined &&
      JSON.stringify(existing.models ?? []) === JSON.stringify(ids) &&
      JSON.stringify((existing.pool ?? []).map((p) => p.id)) === JSON.stringify(ids);
    if (same) return false;
    let entry = existing;
    if (entry === undefined) {
      entry = { id: 'copilot', kind: 'copilot' };
      user.push(entry);
    }
    entry.kind = 'copilot';
    entry.models = ids;
    entry.allModels = ids;
    entry.pool = usable.map((m) => {
      const p: ConnectionPoolEntry = { id: m.id };
      if (m.maxInputTokens > 0) p.maxContext = m.maxInputTokens;
      return p;
    });
    entry.pooledAt = Date.now();
    await vscode.workspace
      .getConfiguration('plato')
      .update('connections', user, vscode.ConfigurationTarget.Global);
    return true;
  }

  /**
   * The card's "Open Copilot Chat" action (2026-12-11): starts Copilot Chat in
   * this window, which is what fills its model switchboard the first time.
   * Then the same 30 s brake runs; the model event usually ends the wait.
   */
  private async openCopilotChatCard(): Promise<void> {
    if (this.copilotWaiting) return;
    const opened = await openCopilotChat();
    if (!opened) {
      void this.sendSettings(
        'Could not open the Copilot Chat view in this window.',
        false,
        true,
      );
      return;
    }
    this.copilotWaiting = true;
    void this.sendSettings();
    try {
      const outcome = await recheckCopilot({ waitMs: 30_000, intervalMs: 2_000 });
      if (outcome === 'ready') {
        // A listing was observed after the wait: it outranks any sign-out.
        this.noteCopilotModels();
        await this.validateCopilotModels();
      }
    } finally {
      this.copilotWaiting = false;
      void this.sendSettings();
    }
  }

  /**
   * The card's Check again action (2026-12-11): signed in to GitHub, but
   * Copilot listed no models. Nudge Copilot and re-list; the flash says the
   * outcome, and the settings re-post moves the card if models appeared.
   */
  private async recheckCopilotCard(): Promise<void> {
    const outcome = await recheckCopilot();
    const vs = this.opts.capabilities.host === 'vs';
    if (outcome === 'unavailable') {
      void this.sendSettings(
        vs
          ? 'GitHub Copilot is not available to Plato in Visual Studio.'
          : 'GitHub Copilot is available only in VS Code. This host cannot use it.',
        false,
        true,
      );
      return;
    }
    if (outcome === 'no-models') {
      void this.sendSettings(
        vs
          ? 'Still no models from GitHub Copilot in this window. Check again in a moment, or open Settings again.'
          : 'Still no models from GitHub Copilot in this window. Reload the window, or sign in again from GitHub Copilot.',
      );
      return;
    }
    this.noteCopilotModels();
    await this.validateCopilotModels();
    void this.sendSettings('GitHub Copilot is ready.');
  }

  /**
   * The card's Sign in with GitHub action (2026-12-11). The supported route is
   * Copilot's own sign-in command; the outcome is always said in plain words,
   * and a success re-posts Settings so the card moves on to Ready without the
   * person doing anything else.
   */
  private async signInCopilot(): Promise<void> {
    if (copilotLm() === undefined) {
      void this.sendSettings(
        'GitHub sign-in is not available in this host.',
        false,
        true,
      );
      return;
    }
    // The browser carries the sign-in. Say so in this window too, so the
    // button visibly does something even when the browser opens behind it.
    // VS Code's toast is non-modal; this window stays usable.
    void vscode.window.showInformationMessage(
      'Opening GitHub sign-in in your browser. Return to this window when you are signed in.',
    );
    // 2026-12-11 (founder): an explicit SIGNING-IN state from the click until
    // the attempt ends. Without it the card falls back to "Signed out" between
    // the browser return and the first models listing — a false state that
    // reads as failure while the sign-in is actually working.
    this.copilotSigningIn = true;
    void this.sendSettings();
    const deadline = setTimeout(() => {
      if (this.copilotSigningIn) {
        this.copilotSigningIn = false;
        void this.sendSettings(
          'GitHub sign-in is taking longer than expected. If the browser is still open, finish there, then choose Check again.',
        );
      }
    }, 60_000);
    const outcome = await copilotSignIn({ waitMs: 60_000 });
    clearTimeout(deadline);
    this.copilotSigningIn = false;
    if (outcome === 'unavailable') {
      // 2026-12-11: the only unavailable answer left is "Copilot offers no
      // sign-in command". Name the route that does exist instead of a dead end.
      void this.sendSettings(
        'GitHub Copilot did not offer its sign-in step in this window. Open Copilot Chat and use the Accounts icon, then choose Check again.',
        false,
        true,
      );
      return;
    }
    if (outcome === 'cancelled') {
      void this.sendSettings('GitHub sign-in was cancelled.');
      return;
    }
    if (outcome === 'failed') {
      void this.sendSettings(
        'GitHub sign-in did not complete. Try again.',
        false,
        true,
      );
      return;
    }
    if (outcome === 'no-models') {
      void this.sendSettings(
        'Signed in to GitHub, but GitHub Copilot reported no models yet. Wait a moment, then open Settings again.',
      );
      return;
    }
    // The sign-in flow observed models: a fresh listing, newer than the
    // sign-out that started this round.
    this.noteCopilotModels();
    await this.validateCopilotModels();
    void this.sendSettings('Signed in to GitHub \u2014 GitHub Copilot is ready.');
  }

  /**
   * The GitHub Copilot card's Connect action (2026-12-11).
   *
   * It does what the card promises: asks the Language Model API for Copilot's
   * models, makes ONE tiny request so the consent gate appears here rather than
   * mid-run, and stores the model list. A model that cannot call tools is left
   * out of the connection, because Plato's runs always call tools and the card
   * says why instead of a run failing partway. Nothing is retried.
   */
  private async addConnection(c: ConnectionConfig): Promise<boolean> {
    if (!/^[a-z0-9_-]+$/i.test(c.id)) {
      this.send('error', 'Connection id may use letters, numbers, - and _ only.');
      return false;
    }
    const user = rawUserConnections();
    if (user.some((u) => u.id.toLowerCase() === c.id.toLowerCase())) {
      this.send('error', `Connection "${c.id}" already exists.`);
      return false;
    }
    user.push(c);
    await vscode.workspace.getConfiguration('plato').update(
      'connections',
      user,
      vscode.ConfigurationTarget.Global,
    );
    return true;
  }

  /** Live model discovery (D28): GET /models, store ids on the profile. */
  private async fetchAndStoreModels(connId: string): Promise<void> {
    const conn = readConnections().find((c) => c.id === connId);
    if (!conn) {
      this.send('error', `Unknown connection "${connId}".`);
      return;
    }
    if (conn.kind === 'copilot') {
      // Its model list comes from the signed-in Copilot account, not an HTTP
      // endpoint; the card's Connect action refreshes it.
      void this.sendSettings();
      return;
    }
    let apiKey = await this.ctx.secrets.get(
      `plato.providers.${conn.id}.apiKey`,
    );
    if (!apiKey && conn.id === 'anthropic') {
      apiKey = await this.ctx.secrets.get(LEGACY_KEY);
    }
    if (!apiKey) {
      void this.sendSettings(
        'Set the API key first (\u25CB missing), then Fetch models.',
      );
      return;
    }
    try {
      const pool = await fetchModelPool({
        kind: conn.kind,
        apiKey,
        baseUrl:
          conn.kind === 'openai'
            ? conn.baseUrl ?? 'https://api.openai.com/v1'
            : conn.baseUrl ?? undefined,
      });
      const ids = pool.map((p) => p.id);
      const user = rawUserConnections();
      let entry = user.find((u) => u.id === connId);
      if (!entry) {
        entry = { id: connId, kind: conn.kind };
        user.push(entry);
      }
      entry.models = ids;
      entry.allModels = ids; // full pool; selection edits never shrink it
      // D37: persist the rich pool too so the UI can show each model's
      // context window without re-fetching.
      entry.pool = pool.map((p) => {
        const e: ConnectionPoolEntry = { id: p.id };
        if (p.maxContext !== undefined) {
          e.maxContext = p.maxContext;
        }
        if (p.maxOutput !== undefined) {
          e.maxOutput = p.maxOutput;
        }
        if (p.price !== undefined) {
          e.price = p.price;
        }
        return e;
      });
      await vscode.workspace.getConfiguration('plato').update(
        'connections',
        user,
        vscode.ConfigurationTarget.Global,
      );
      void this.sendSettings(`Found ${ids.length} models for ${connId}.`);
    } catch (e) {
      void this.sendSettings(
        'Fetch failed \u2014 ' +
          (e instanceof Error ? e.message : 'unknown error'),
        false,
        true,
      );
    }
  }

  private sessions(): StoredChat[] {
    return this.ctx.workspaceState.get<StoredChat[]>(SESSIONS_KEY, []);
  }

  /**
   * Archives the current conversation (called when the tab closes).
   *
   * It is an UPSERT: one conversation is one History item for its whole life.
   * A conversation resumed from a stored chat updates that chat's title, time
   * and log in place and moves it to the front; it never gains a second row.
   * With no link — or a link whose entry is gone, deleted from History — it
   * inserts a new entry and links it.
   *
   * The "nothing new" guard compares against the STORED log, not an in-memory
   * marker: a reload resets every field in memory, and a marker that reset to
   * zero archived the whole conversation again (the founder's third case).
   */
  private archiveCurrentChat(): Promise<void> {
    // The read-modify-write runs in a queue shared by every host in this
    // window: two tabs can close within the same tick, and the second archive
    // must see the first one's snapshot rather than overwrite it.
    return queueSessionsWrite(async () => {
      const msgs = this.log.filter((e) => e.k === 'msg');
      if (msgs.length === 0) {
        return;
      }
      const sessions = this.sessions();
      const prev =
        this.linkedChatId === ''
          ? undefined
          : sessions.find((s) => s.id === this.linkedChatId);
      if (prev !== undefined) {
        // Keep the title the entry already has; the live title wins only when
        // there is one (a rename after the resume). Never regenerate it.
        const title = this.chatTitle || prev.title || 'Chat';
        // Nothing new since the last archive: same stored length and title. A
        // log at its cap can grow without the length moving, so the tail row
        // decides too — otherwise a capped conversation would freeze its stored
        // copy. A title-only rename is new activity and updates the row in place.
        if (
          this.log.length === prev.log.length &&
          tailOf(this.log) === tailOf(prev.log) &&
          title === prev.title
        ) {
          return;
        }
        await this.ctx.workspaceState.update(
          SESSIONS_KEY,
          [{
            ...prev,
            title,
            ts: new Date().toISOString(),
            log: [...this.log],
            context: this.contextSnapshot ?? undefined,
            memoryMode: this.memoryMode,
          }, ...sessions.filter((s) => s !== prev)].slice(0, SESSIONS_MAX),
        );
        if (
          this.memoryMode === 'full' &&
          this.rawHistory !== undefined &&
          this.rawHistory.length > 0
        ) {
          await this.ctx.workspaceState.update(
            chatRawKey(this.linkedChatId),
            this.rawHistory,
          );
        } else if (this.memoryMode === 'short') {
          await this.ctx.workspaceState.update(
            chatRawKey(this.linkedChatId),
            undefined,
          );
        }
        return;
      }
      const first = msgs.find((e) => e.k === 'msg' && e.cls === 'you');
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      sessions.unshift({
        id,
        // D40: the model-generated / user-renamed title wins; the first
        // user message is only the fallback.
        title:
          this.chatTitle ||
          ((first && first.k === 'msg' ? first.text : '') || 'Chat').slice(0, 80),
        ts: new Date().toISOString(),
        log: [...this.log],
        context: this.contextSnapshot ?? undefined,
        memoryMode: this.memoryMode,
      });
      await this.ctx.workspaceState.update(
        SESSIONS_KEY,
        sessions.slice(0, SESSIONS_MAX),
      );
      this.linkedChatId = id;
      await this.ctx.workspaceState.update(tabChatIdKey(this.tabId), id);
      // Move an unlinked tab's raw full history to the saved chat's key.
      if (
        this.memoryMode === 'full' &&
        this.rawHistory !== undefined &&
        this.rawHistory.length > 0
      ) {
        await this.ctx.workspaceState.update(chatRawKey(id), this.rawHistory);
      }
      await this.ctx.workspaceState.update(tabRawKey(this.tabId), undefined);
    });
  }

  /**
   * D49bq: open a stored conversation in the panel.
   *
   * Shared by the webview's History list and the activity-bar launcher, which is
   * why it is a method rather than inline in the message handler.
   *
   * The run guard is new here, and it is new because the sidebar made this
   * reachable in a state the webview never offered it in: replacing the log
   * under a live run feeds the model a different conversation, while the run's
   * own events keep landing in the panel. Refusing is the only honest answer.
   */
  async resumeSession(id: string): Promise<void> {
    if (this.running) {
      this.send(
        'notice',
        'A run is active — wait for it to finish before opening another conversation.',
      );
      return;
    }
    const s = this.sessions().find((x) => x.id === id);
    if (!s) {
      return;
    }
    this.log.length = 0;
    this.log.push(...s.log.slice(-LOG_MAX));
    await this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    this.forgetSkillsPage();
    // Box 2: grants belong to the conversation, so another one starts with none.
    this.forgetGrants();
    // Box 3: hook consents are per conversation too.
    this.forgetHooks();
    // D40: resuming adopts the archived session's title.
    this.chatTitle = s.title || '';
    await this.ctx.workspaceState.update(tabTitleKey(this.tabId), this.chatTitle);
    this.applyPanelTitle();
    this.stateChanged();
    // This conversation now IS that History entry: closing updates it in place
    // rather than adding a second row. The link is persisted so a reload keeps
    // the same answer.
    this.linkedChatId = s.id;
    await this.ctx.workspaceState.update(tabChatIdKey(this.tabId), s.id);
    // 2026-12-19: reopening keeps the chat's own mode; a legacy record with no
    // mode is Short notes. Raw full results live in the local per-chat key.
    this.pendingMemoryMode = null;
    this.memoryMode = s.memoryMode === 'full' ? 'full' : 'short';
    await this.persistMemoryMode();
    await this.ctx.workspaceState.update(tabRawKey(this.tabId), undefined);
    this.rawHistory = undefined;
    const storedRaw = this.ctx.workspaceState.get<unknown>(
      chatRawKey(s.id),
      undefined,
    );
    const parsedRaw = rawHistoryForMode(
      this.memoryMode,
      parseRawHistory(storedRaw),
    );
    if (parsedRaw !== undefined) {
      this.rawHistory = [...parsedRaw];
    } else if (storedRaw !== undefined) {
      await this.ctx.workspaceState.update(chatRawKey(s.id), undefined);
    }
    // 2026-12-19: a Short chat reopened from History drops any stale Full-only
    // raw-fold summary boundary and persists the clean log right away.
    if (this.memoryMode === 'short') await this.removeRawFoldRows();
    // 2026-12-18: History carries the conversation's last measured context,
    // so reopening it restores the ring instead of "unknown".
    this.contextSnapshot = normalizeSnapshot(s.context);
    await this.persistContextSnapshot();
    this.pendingApprovalNote = null;
    const decorated = this.pageLog();
    void this.panel.webview.postMessage({
      type: 'restore',
      copilotAvailable: copilotLm() !== undefined,
      log: decorated,
      hasConnections: readConnections().length > 0,
      model: this.effectiveModel(),
      title: this.chatTitle,
      context: this.restoreContextPayload(),
    });
    this.postModelState();
    this.postMemoryState();
  }

  /**
   * D41: archive the conversation when the panel closes, so History
   * lists past chats even without an explicit New Chat. The log itself
   * stays persisted, so reopening the panel continues the conversation.
   */
  async dispose(): Promise<void> {
    // D49bn: the panel is the run's only supervisor — the buttons, the cards and
    // the log all live in it. Closing it used to leave the run going with
    // nothing able to see or stop it: it kept calling tools and writing files,
    // and the first write in `edit` parked on a card nobody could answer, for
    // good. Closing the panel now stops the run.
    this.disposed = true;
    if (this.running) {
      // `releaseParkedCards` first, exactly as the Cancel button does: the loop
      // is parked on a promise that only an answer can resolve.
      this.releaseParkedCards();
      this.controller.cancel();
    }
    // The record of WHY is written by the run itself, in its `finally` — see the
    // note there. From here it cannot be: a run still being prepared has no bus
    // yet, and a bus notice emitted before the first `run-started` is dropped
    // for having no file to land in, which is exactly the silence this is meant
    // to remove.
    this.editorDiag.dispose();
    for (const w of this.homeWatchers) {
      w.dispose();
    }
    this.homeWatchers = [];
    // The cancelled run pushes its last rows and closes its writer on the way
    // out, so archiving before it finishes would persist a log about to change.
    try {
      await this.runPromise;
      await this.archiveCurrentChat();
    } finally {
      // D49cq: the endpoint goes with the chat, and the Visual Studio shell
      // awaits this call before it stops the sidecar — so a closed window
      // cannot leave an entry that answers a handshake and then never reads.
      await this.live?.close();
      this.live = undefined;
    }
  }

  /**
   * Prior conversation for LLM context: the running summary (if a fold has
   * happened) followed by the raw tail since it — the fold keeps that tail to a
   * token budget.
   *
   * D44d amended: the safety cap is the user's own line (the same threshold x
   * window the fold uses), measured in TOKENS. The cap used to be 60 message
   * rows and it dropped the older ones in silence; if this one ever bites, the
   * model is told in the request and the user is told here. The log loses
   * nothing either way.
   */
  private async historyFor(
    conn: ConnectionConfig,
    ref: string,
    includeRecent = true,
  ): Promise<RequestTurn[]> {
    const plan = this.contextPlan(conn, ref);
    const cap = Math.floor(plan.maxContext * plan.threshold);
    // Exclude the entry for the task being sent now.
    const before = this.log.slice(0, -1);
    // 2026-12-19: remember the rows the run's sourceRow indexes point into, so
    // a persisted compaction boundary can find its original row at run end.
    this.runHistoryRows = before;
    const root = this.workspaceRoot();
    // Attachments (2026-11-30): the stored rows are never modified. The request
    // is built from CLONES that append their text bodies and carry the loaded
    // image bytes, so no base64 can reach workspaceState, History, a transcript
    // or a run record (D49n).
    const req = planRequest(await this.requestRows(before, root), cap);
    if (req.omitted > 0) {
      this.send(
        'notice',
        req.omitted
          + " older messages were left out of this request to fit the model's"
          + ' context. The full conversation is still in the transcript.',
      );
    }
    // D49dn: after a summary, the model is shown the CURRENT state of the work
    // the summary can no longer show. Built fresh here, at run start; absent
    // before a fold, so nothing is carried twice.
    if (includeRecent && root !== null) {
      const block = await recentWorkBlock(before, { root });
      if (block !== null) req.turns.push({ role: 'user', text: block });
    }
    return req.turns;
  }

  /**
   * 2026-12-19: history for a Full results run. With saved raw history, core
   * replays the exact canonical conversation (assistant tool calls and raw
   * tool results included), plus an optional request-only recent-work block.
   * After a Short -> Full switch, earlier messages replay in the short form
   * core's helper builds from the existing short request turns; raw turns
   * begin with this run. No raw tail is truncated here.
   */
  private async fullHistoryFor(
    conn: ConnectionConfig,
    ref: string,
  ): Promise<{
    historyMessages: readonly CanonicalMessage[];
    requestOnlyMessages?: CanonicalMessage[];
  }> {
    const before = this.log.slice(0, -1);
    this.runHistoryRows = before;
    const root = this.workspaceRoot();
    const block = root !== null ? await recentWorkBlock(before, { root }) : null;
    const requestOnly: CanonicalMessage[] | undefined =
      block === null
        ? undefined
        : [{ role: 'user', content: [{ type: 'text', text: block }] }];
    const stored = this.rawHistory;
    if (stored !== undefined && stored.length > 0) {
      return {
        historyMessages: stored,
        ...(requestOnly === undefined
          ? {}
          : { requestOnlyMessages: requestOnly }),
      };
    }
    const turns = await this.historyFor(conn, ref, false);
    const prefix = shortHistoryToRawMessages(turns);
    return {
      historyMessages: prefix,
      ...(requestOnly === undefined ? {} : { requestOnlyMessages: requestOnly }),
    };
  }

  /**
   * Attachments (2026-11-30): the rows a request is built from.
   *
   * A row that carried attachments is CLONED; the clone's text gains each stored
   * text body verbatim, and its `images` carries the loaded bytes of at most the
   * newest `IMAGE_REPLAY_MAX` images in the whole conversation. An older image
   * stays in its turn as a text placeholder, so the model knows it existed and
   * the turn's words are unchanged. A file that is gone or whose digest no
   * longer matches becomes a short honest note — never a silent gap, never stale
   * bytes.
   *
   * A row without attachments is passed through as the same object, so a
   * conversation written before this change produces a byte-identical request.
   */
  private async requestRows(
    rows: Entry[],
    root: string | null,
  ): Promise<
    (Entry & {
      images?: { mime: ImageMime; data: string }[];
      documents?: DocumentAttachment[];
    })[]
  > {
    // Which image and PDF occurrences are inside their replay windows. Walk
    // newest first, and within a row newest first, so the budget always covers
    // the newest.
    const inWindow = new Map<Entry, Set<number>>();
    const pdfWindow = new Map<Entry, Set<number>>();
    let leftImages = IMAGE_REPLAY_MAX;
    let leftPdfs = PDF_REPLAY_MAX;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const e = rows[i]!;
      if (e.k !== 'msg' || e.att === undefined) continue;
      for (let j = e.att.length - 1; j >= 0; j -= 1) {
        const kind = e.att[j]!.kind;
        if (kind === 'image' && leftImages > 0) {
          let set = inWindow.get(e);
          if (set === undefined) {
            set = new Set();
            inWindow.set(e, set);
          }
          set.add(j);
          leftImages -= 1;
        } else if (kind === 'pdf' && leftPdfs > 0) {
          let set = pdfWindow.get(e);
          if (set === undefined) {
            set = new Set();
            pdfWindow.set(e, set);
          }
          set.add(j);
          leftPdfs -= 1;
        }
      }
      if (leftImages === 0 && leftPdfs === 0) break;
    }
    const out: (Entry & {
      images?: { mime: ImageMime; data: string }[];
      documents?: DocumentAttachment[];
    })[] = [];
    for (const e of rows) {
      if (e.k !== 'msg' || e.att === undefined || e.att.length === 0) {
        out.push(e);
        continue;
      }
      let text = e.text;
      const images: { mime: ImageMime; data: string }[] = [];
      const documents: DocumentAttachment[] = [];
      const window = inWindow.get(e);
      const pdfs = pdfWindow.get(e);
      for (let j = 0; j < e.att.length; j += 1) {
        const a = e.att[j]!;
        if (a.kind === 'text') {
          if (a.cut === 'omitted') {
            text +=
              '\n\n[attachment: ' + a.name +
              ' — not included; this message already holds ' +
              MAX_TEXT_INCLUDE_CHARS + ' characters of text]';
          } else if (a.cut === 'partial') {
            text +=
              '\n\n' + textCutNote(a.name) + '\n```\n' + a.body + '\n```';
          } else {
            text += '\n\n[attachment: ' + a.name + ']\n```\n' + a.body + '\n```';
          }
          continue;
        }
        if (a.kind === 'pdf') {
          if (pdfs === undefined || !pdfs.has(j)) {
            text += '\n\n[PDF: ' + a.name + ' — not included]';
            continue;
          }
          const r = await this.readReplayPdf(a, root);
          if ('doc' in r) documents.push(r.doc);
          else text += '\n\n[PDF: ' + a.name + ' — ' + r.note + ']';
          continue;
        }
        if (window === undefined || !window.has(j)) {
          text += '\n\n[image: ' + a.name + ' — not included]';
          continue;
        }
        const r = await this.readReplayImage(a, root);
        if ('image' in r) {
          images.push(r.image);
        } else {
          text += '\n\n[image: ' + a.name + ' — ' + r.note + ']';
        }
      }
      const clone: Entry & {
        images?: { mime: ImageMime; data: string }[];
        documents?: DocumentAttachment[];
      } = { ...e, text };
      if (images.length > 0) clone.images = images;
      if (documents.length > 0) clone.documents = documents;
      out.push(clone);
    }
    return out;
  }

  /**
   * Limits (2026-11-30): replay one stored PDF, under the same rules as an
   * image — the same loader a send uses (deny-list, header, cap) and the digest
   * checked against the row, so changed bytes are refused rather than presented
   * as current.
   */
  private async readReplayPdf(
    a: Extract<CarriedAtt, { kind: 'pdf' }>,
    root: string | null,
  ): Promise<{ doc: DocumentAttachment } | { note: string }> {
    const abs = isAbsoluteAttachmentPath(a.path)
      ? a.path
      : root === null
        ? null
        : join(root, a.path);
    if (abs === null) return { note: 'no longer available' };
    const r = await this.loadPdfFile(abs);
    if (!r.ok) return { note: 'no longer available' };
    const bytes = Buffer.from(r.data, 'base64');
    if (createHash('sha256').update(bytes).digest('hex') !== a.digest) {
      return { note: 'changed since it was sent' };
    }
    return {
      doc: {
        mime: 'application/pdf',
        data: r.data,
        name: this.baseNameOf(a.name),
      },
    };
  }

  /**
   * Replay one stored image.
   *
   * Image round (2026-12-01): a row written by this round names its copy in
   * the attachment store, and that copy is replayed — the source path is never
   * touched again, so a moved, edited or deleted source cannot change what a
   * later turn shows the model. The store name is the digest of the stored
   * bytes; the read checks it again, so a tampered file becomes a note.
   *
   * A row from before the store has no `storedName` and keeps the old rule:
   * read the source, refuse it if it changed since it was sent, and say so
   * plainly if it is gone.
   */
  private async readReplayImage(
    a: Extract<CarriedAtt, { kind: 'image' }>,
    root: string | null,
  ): Promise<
    | { image: { mime: ImageMime; data: string } }
    | { note: string }
  > {
    if (typeof a.storedName === 'string' && root !== null) {
      let bytes: Buffer;
      try {
        bytes = await readStoredImage({
          home: this.homePlatoDir(),
          projectKey: this.projectKey(root),
          name: a.storedName,
        });
      } catch {
        return { note: 'the stored copy is no longer available' };
      }
      if (createHash('sha256').update(bytes).digest('hex') !== a.storedName.slice(0, 64)) {
        return { note: 'the stored copy changed since it was sent' };
      }
      return { image: { mime: a.mime, data: bytes.toString('base64') } };
    }
    const abs = isAbsoluteAttachmentPath(a.path)
      ? a.path
      : root === null
        ? null
        : join(root, a.path);
    if (abs === null) return { note: 'no longer available at its stored path' };
    const r = await loadImageFile(abs, MAX_IMAGE_BYTES);
    if (!r.ok) return { note: 'no longer available (' + r.reason + ')' };
    const bytes = Buffer.from(r.image.data, 'base64');
    if (createHash('sha256').update(bytes).digest('hex') !== a.digest) {
      return { note: 'the file changed since it was sent' };
    }
    return { image: { mime: r.image.mime, data: r.image.data } };
  }

  // ---- Transcript replay (M3) -------------------------------------------

  private runsDir(): string | null {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return root ? join(this.homePlatoDir(), 'runs', this.projectKey(root)) : null;
  }

  /**
   * D49ax: this project's undo store, beside the run records.
   *
   * One folder the user can open, inspect and delete by hand — an extension that
   * quietly keeps a copy of their source on disk owes them that. Deleting it
   * loses undo history and nothing else; Plato recreates it.
   */
  private undoDir(): string | null {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return root ? join(this.homePlatoDir(), 'undo', this.projectKey(root)) : null;
  }

  /**
   * D49bb: the session's secret map.
   *
   * It lives on the HOST and not on the run, and that is the whole point: a
   * value masked in one run has to stay masked in the next, or the model reads
   * it straight back out of a file the previous run copied it into. It is never
   * written to disk — it holds real secret values, and the transcript is the one
   * file in this product that would turn into a secret-bearing artifact if it
   * ever reached one.
   */
  private secretVault: SecretVault = createVault();

  /**
   * D49ay: compress transcripts that have aged out, at the two moments that cost
   * the user nothing — when the panel opens, and when a run ends.
   *
   * The work is off the hot path by construction: nothing here runs while a
   * model is being waited on. It never throws. `sweepRuns` is written not to,
   * and this is the belt for the braces, because housekeeping that can stop a
   * panel from opening is a worse bug than the disk usage it prevents.
   *
   * D49ax's undo store is swept on the same two occasions, and for the same
   * reason: it is bounded either way, so there is never a moment when the user
   * has to think about it.
   */
  sweepTranscripts(): void {
    const dir = this.runsDir();
    if (dir) {
      try {
        sweepRuns(dir);
      } catch {
        // Nothing to do and nothing to say: the files are exactly as they were.
      }
    }
    const store = this.undoDir();
    if (store) {
      try {
        sweepProject(store);
      } catch {
        // Same contract: housekeeping never fails the thing it is attached to.
      }
    }
  }

  /**
   * D49ay: delete one transcript, or all of them.
   *
   * These are the ONLY two paths in Plato that remove a transcript, and both are
   * the user asking. The automatic sweep compresses instead, because a
   * transcript is the only record of what a run did — see `retention.ts`.
   *
   * `file` arrives from the webview, so it is validated by the same rule that
   * governs reading one. No separator and no `..` survives `isRunFileName`, so
   * the unlink can only ever name a file inside the runs directory.
   */
  private deleteRun(file: string): void {
    const dir = this.runsDir();
    if (!dir || !isRunFileName(file)) {
      this.send('error', 'Bad run file.');
      return;
    }
    try {
      rmSync(join(dir, file), { force: true });
    } catch (e) {
      this.send(
        'error',
        'Could not delete run: ' + (e instanceof Error ? e.message : 'error'),
      );
    }
    this.sendHistory();
  }

  /**
   * D49cd: remove one conversation. A saved chat leaves storage; the CURRENT
   * chat (the synthetic `__current__` row) is discarded instead of archived,
   * so it does not come back in History. Both ask the page first — the host
   * never opens its own box for a delete.
   */
  private deleteChat(id: string): void {
    if (id.length === 0) return;
    if (id === '__current__') {
      if (this.running) {
        this.send(
          'notice',
          'A run is active — wait for it to finish before deleting this chat.',
        );
        return;
      }
      // No sendHistory here: a `history` payload opens the History page in the
      // shell, and the user must end on the fresh chat, not on an empty list.
      // The next open re-sends it anyway.
      void this.discardCurrentChat();
      return;
    }
    void queueSessionsWrite(async () => {
      const list = this.sessions();
      const next = list.filter((s) => s.id !== id);
      if (next.length !== list.length) {
        await this.ctx.workspaceState.update(SESSIONS_KEY, next);
      }
      // 2026-12-19: deleting a saved chat deletes its raw full history too.
      await this.ctx.workspaceState.update(chatRawKey(id), undefined);
      // If this tab is showing that conversation, the link is now a ghost: a
      // later close must start a fresh entry, not update the deleted one.
      if (this.linkedChatId === id) {
        this.linkedChatId = '';
        await this.ctx.workspaceState.update(tabChatIdKey(this.tabId), '');
      }
    }).then(() => this.sendHistory());
  }

  /** Delete every chat: the saved ones and the live one. Ends on a fresh chat. */
  private deleteAllChats(): void {
    if (this.running) {
      this.send(
        'notice',
        'A run is active — wait for it to finish before deleting the chats.',
      );
      return;
    }
    // The live chat is cleared last, after storage, so a failed write cannot
    // leave History empty while the conversation still sits in the panel. As
    // above, no history payload: the view ends on the fresh chat.
    void queueSessionsWrite(async () => {
      const saved = this.sessions();
      await this.ctx.workspaceState.update(SESSIONS_KEY, []);
      for (const s of saved) {
        await this.ctx.workspaceState.update(chatRawKey(s.id), undefined);
      }
    }).then(() => this.discardCurrentChat());
  }

  /**
   * D49cd: History's search. The host does the file work so the page never
   * blocks: chats are in memory, run records are read once each, newest first.
   *
   * Scope, by the founder's rule: chat title and every message text (both
   * roles); run task, every assistant text event, and every notice. Never tool
   * arguments or output — those are absent from the record by design.
   */
  private searchHistory(rawQuery: string): void {
    const query = rawQuery;
    const needle = query.trim().toLowerCase();
    const results: HistorySearchHit[] = [];
    let truncated = false;
    let scanCapped = false;
    const MAX_RESULTS = 40;
    const MAX_PER_RUN = 3;
    const MAX_RUN_FILES = 200;
    const push = (hit: HistorySearchHit): boolean => {
      if (results.length >= MAX_RESULTS) {
        truncated = true;
        return false;
      }
      results.push(hit);
      return true;
    };

    if (needle.length > 0) {
      // The live conversation is a chat too — History lists it first, so search
      // must find it. Its row is marked current, and clicking it returns to the
      // chat instead of resuming something.
      const liveMsgs = this.log.filter((e) => e.k === 'msg');
      if (liveMsgs.length > 0) {
        const first = this.log.find((e) => e.k === 'msg' && e.cls === 'you');
        const title =
          this.chatTitle ||
          String((first && first.k === 'msg' ? first.text : '') || 'Chat').slice(0, 80);
        const sources = [title, ...liveMsgs.map((e) => String(e.text ?? ''))];
        for (const text of sources) {
          const at = text.toLowerCase().indexOf(needle);
          if (at < 0) continue;
          push({
            kind: 'chat',
            current: true,
            title,
            ts: new Date().toISOString(),
            ...searchSnippet(text, at, needle.length),
          });
          break;
        }
      }
      // Saved chats: the title and every message, one row at the first hit.
      for (const s of this.sessions()) {
        // The linked stored chat is the SAME conversation as the live hit
        // above, so through this door it would appear twice — the list's
        // defect again. While the conversation is open, its current hit
        // represents it here too.
        if (liveMsgs.length > 0 && s.id === this.linkedChatId) continue;
        const sources = [
          String(s.title ?? ''),
          ...s.log.filter((e) => e.k === 'msg').map((e) => String(e.text ?? '')),
        ];
        for (const text of sources) {
          const at = text.toLowerCase().indexOf(needle);
          if (at < 0) continue;
          push({
            kind: 'chat',
            id: s.id,
            title: s.title || 'Chat',
            ts: s.ts,
            ...searchSnippet(text, at, needle.length),
          });
          break;
        }
        if (truncated) break;
      }
    }

    const dir = this.runsDir();
    if (dir && !truncated && needle.length > 0) {
      const files = runFilesIn(dir);
      if (files.length > MAX_RUN_FILES) scanCapped = true;
      for (const f of files.slice(0, MAX_RUN_FILES)) {
        let lines: string[];
        let header: Record<string, unknown>;
        try {
          lines = readRunText(dir, f)
            .split('\n')
            .filter((l) => l.trim().length > 0);
          header = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
        } catch {
          continue;
        }
        const task = String(header['task'] ?? '');
        const startedAt = String(header['startedAt'] ?? '');
        const sources: string[] = [task];
        for (const l of lines.slice(1)) {
          try {
            const e = JSON.parse(l) as Record<string, unknown>;
            if (
              (e['type'] === 'text' || e['type'] === 'notice') &&
              typeof e['text'] === 'string'
            ) {
              sources.push(e['text']);
            }
          } catch {
            /* a corrupt line is not the search's to fail on */
          }
        }
        let perRun = 0;
        for (const text of sources) {
          let from = 0;
          while (perRun < MAX_PER_RUN) {
            const at = text.toLowerCase().indexOf(needle, from);
            if (at < 0) break;
            if (
              !push({
                kind: 'run',
                file: f,
                title: task || '(no task)',
                ts: startedAt,
                ...searchSnippet(text, at, needle.length),
              })
            ) {
              break;
            }
            perRun += 1;
            from = at + needle.length;
          }
          if (perRun >= MAX_PER_RUN || truncated) break;
        }
        if (truncated) break;
      }
    }

    void this.panel.webview.postMessage({
      type: 'historySearchResults',
      query,
      results,
      truncated,
      scanCapped,
    });
  }

  private deleteAllRuns(): void {
    const dir = this.runsDir();
    if (!dir) return;
    // `runFilesIn` returns only names that passed the same validation, so every
    // path here is inside `dir`. A file that will not delete does not stop the
    // rest — the user asked for all of them gone.
    for (const f of runFilesIn(dir)) {
      try {
        rmSync(join(dir, f), { force: true });
      } catch {
        // Leave it and carry on; the list that follows shows what remains.
      }
    }
    this.sendHistory();
  }

  /** The History page's payload. Sent on open, and re-sent after a deletion. */
  private sendHistory(): void {
    // D49je: working notes are transcript-only and are not counted.
    const curMsgs = this.log.filter((e) => e.k === 'msg' && e.cls !== 'work').length;
    const chats: {
      id: string;
      title: string;
      ts: string;
      count: number;
      current?: boolean;
    }[] = this.sessions()
      // The stored chat this conversation came from is the SAME conversation as
      // the current row below, so listing both made an open chat read twice in
      // History. The current row represents it while the tab is open.
      .filter((s) => !(curMsgs > 0 && s.id === this.linkedChatId))
      .map((s) => ({
        id: s.id,
        title: s.title,
        ts: s.ts,
        count: s.log.filter((e) => e.k === 'msg' && e.cls !== 'work').length,
      }));
    // This conversation, then the saved ones. Open conversations are editor
    // tabs now, and that is where they are switched between: a History page
    // that also listed them made the list a third thing to read (Open (2),
    // Open, saved…) and the founder could not tell what he was looking at.
    if (curMsgs > 0) {
      const first = this.log.find((e) => e.k === 'msg' && e.cls === 'you');
      chats.unshift({
        id: '__current__',
        title:
          this.chatTitle ||
          ((first && first.k === 'msg' ? first.text : '') || 'Chat').slice(0, 80),
        ts: new Date().toISOString(),
        count: curMsgs,
        current: true,
      });
    }
    void this.panel.webview.postMessage({
      type: 'history',
      runs: this.listRuns(),
      chats,
    });
  }

  private listRuns(): Record<string, unknown>[] {
    const dir = this.runsDir();
    if (!dir) {
      return [];
    }
    // D49ay: `runFilesIn` returns plain and compressed runs in one newest-first
    // list, so a compressed transcript is still a transcript to the user.
    const files = runFilesIn(dir);
    const runs: Record<string, unknown>[] = [];
    for (const f of files) {
      try {
        const lines = readRunText(dir, f)
          .split('\n')
          .filter((l) => l.trim().length > 0);
        const header = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
        const sum: Record<string, unknown> = {
          file: f,
          runId: String(header['runId'] ?? ''),
          task: String(header['task'] ?? ''),
          startedAt: String(header['startedAt'] ?? ''),
        };
        for (const l of lines.slice(1)) {
          const e = JSON.parse(l) as Record<string, unknown>;
          if (e['type'] === 'run-completed') {
            sum['reason'] = e['reason'];
            sum['turns'] = e['turns'];
            sum['inputTokens'] = e['inputTokens'];
            sum['outputTokens'] = e['outputTokens'];
            // D49ii: no price in the product UI. costUsd stays in the run
            // record only and is not sent to the page.
          } else if (e['type'] === 'run-failed') {
            sum['reason'] = 'failed';
          }
        }
        runs.push(sum);
      } catch {
        // Corrupt line/file: skip, replay must never break on bad data.
      }
    }
    return runs;
  }

  private openRun(file: string): void {
    if (!isRunFileName(file)) {
      this.send('error', 'Bad run file.');
      return;
    }
    const dir = this.runsDir();
    if (!dir) {
      return;
    }
    try {
      const lines = readRunText(dir, file)
        .split('\n')
        .filter((l) => l.trim().length > 0);
      let events = lines
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .map((e) =>
          e['type'] === 'text'
            ? { ...e, html: renderMarkdown(String(e['text'] ?? '')) }
            : e,
        );
      // D49gy: a Copilot record still carries the loop's estimate internally,
      // but the run view must never display a price for it.
      const copilot = events.some(
        (e) => e['type'] === 'run-started' && isCopilotRunModel(e['model']),
      );
      if (copilot) {
        events = events.map((e) => {
          if (!('costUsd' in e)) return e;
          const { costUsd: _costUsd, ...rest } = e;
          return rest;
        });
      }
      void this.panel.webview.postMessage({ type: 'run', file, events });
    } catch (e) {
      this.send(
        'error',
        'Could not read run: ' + (e instanceof Error ? e.message : 'error'),
      );
    }
  }

  private async promptForKey(connId: string): Promise<void> {
    const input = await vscode.window.showInputBox({
      prompt: `${connId} API key (stored in the system credential store, never displayed)`,
      password: true,
      ignoreFocusOut: true,
    });
    if (input && input.trim().length > 0) {
      await this.ctx.secrets.store(
        `plato.providers.${connId}.apiKey`,
        input.trim(),
      );
      if (connId === 'anthropic') {
        await this.ctx.secrets.store(LEGACY_KEY, input.trim());
      }
    }
  }

  /**
   * D49j: re-render the in-progress reply, at most once per throttle window.
   * Trailing rather than leading — the LAST fragment of a turn is the one that
   * must end up on screen, and a leading throttle would drop it.
   */
  private postStreamSoon(): void {
    if (this.streamTimer !== null) {
      return;
    }
    this.streamTimer = setTimeout(() => {
      this.streamTimer = null;
      this.send('md', renderMarkdown(this.replyBuffer + this.streamPreview));
    }, STREAM_THROTTLE_MS);
  }

  /** Drop a pending repaint; the caller is about to post its own. */
  private cancelStreamTimer(): void {
    if (this.streamTimer !== null) {
      clearTimeout(this.streamTimer);
      this.streamTimer = null;
    }
  }

  /**
   * D49j: fold streamed-but-uncommitted text into the reply buffer. A turn that
   * ran to completion has none — every block was committed, and committing
   * clears the preview. A turn cut short mid-stream does, and the user watched
   * that text appear, so it is what should be recorded.
   */
  private foldPreview(): void {
    this.cancelStreamTimer();
    if (this.streamPreview.length > 0) {
      this.replyBuffer += this.streamPreview;
      this.streamPreview = '';
    }
  }

  private push(entry: Entry): Entry {
    // D49fj: every message the record keeps is stamped here rather than at each
    // of its call sites, so a row cannot be added without a time — and a reload
    // shows the same time the live page showed.
    //
    // Returns the row that is now IN the log, so a caller that will learn more
    // about it later (the attachments a run actually read) can hold the exact
    // object and fill it in, instead of searching the log for a look-alike.
    const stored: Entry =
      entry.k === 'msg' && entry.t === undefined
        ? { ...entry, t: Date.now() }
        : entry;
    this.log.push(stored);
    if (this.log.length > LOG_MAX) {
      this.recordTrim(LOG_MAX);
    }
    void this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    // 2026-12-19: every row change recomputes the retained ring.
    this.postContextSnapshot();
    return stored;
  }

  /**
   * The log as the PAGE receives it. A bot row also carries host-rendered
   * markdown (D25a); an attachment is reduced to its display form — kind, path
   * and name — so no text body, digest or image byte ever rides a message to
   * the page. The page asks the host for a preview when one is hovered.
   */
  private pageLog(): (Entry | Record<string, unknown>)[] {
    return this.log.map((e) => {
      if (e.k === 'tool') {
        // 2026-12-19: the excerpt is model input, never chat text; the page
        // keeps the receipt's digest only.
        const { excerpt: _excerpt, ...rest } = e;
        return rest;
      }
      if (e.k !== 'msg') return e;
      const { att, display, ...rest } = e;
      const row: Record<string, unknown> = { ...rest };
      // 2026-12-02 (skills): a typed `/name args` row stores the expanded body
      // as `text` — what the model read — and the typed line as `display`. The
      // page is a transcript of what the person did, so it receives the typed
      // line under the same key every message row already uses. The stored row
      // is unchanged, so the model's memory keeps the expanded text.
      if (display !== undefined) row['text'] = display;
      if (att !== undefined && att.length > 0) row['att'] = att.map(shownAtt);
      // D49je: working notes replay as rendered markdown inside the collapsed
      // block, like a bot row inside its own.
      if (e.cls === 'bot' || e.cls === 'work') row['html'] = renderMarkdown(e.text);
      return row;
    });
  }

  /**
   * Start a new conversation: archive, clear the persisted log, reset the
   * per-session write consents (a new chat is a new session, D23), and
   * blank the webview. Refuses while a run is active.
   *
   * D49cd: the confirmation is kept for the command and menu paths, which have
   * no visible button behind them. The header mark passes `fromHeader` and
   * clears at once: the button is visible, and the conversation is archived,
   * so asking to confirm something retrievable is the guard that becomes a
   * nuisance.
   */
  async newChat(opts: { fromHeader?: boolean } = {}): Promise<void> {
    if (this.running) {
      this.send('notice', 'A run is active — wait for it to finish before starting a new chat.');
      return;
    }
    if (opts.fromHeader !== true) {
      const pick = await vscode.window.showWarningMessage(
        'Start a new chat? The current conversation will be cleared.',
        { modal: true },
        'New Chat',
      );
      if (pick !== 'New Chat') {
        return;
      }
    }
    await this.archiveCurrentChat();
    await this.discardCurrentChat();
  }

  /**
   * D49cd: end this conversation and leave a fresh one, WITHOUT archiving it.
   * New Chat archives first and then calls this; deleting the current chat from
   * History calls it alone, which is the whole difference between the two. The
   * state left behind is identical, and shared here so it cannot drift.
   */
  private async discardCurrentChat(): Promise<void> {
    this.log.length = 0;
    await this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
    this.forgetSkillsPage();
    // Box 2: a fresh chat gets no grants from the last one.
    this.forgetGrants();
    // Box 3: and no hook consents.
    this.forgetHooks();
    // D40: a fresh chat gets a fresh title.
    this.chatTitle = '';
    this.titleManuallySet = false;
    // The old conversation's History entry is not this new chat's to update.
    this.linkedChatId = '';
    await this.ctx.workspaceState.update(tabChatIdKey(this.tabId), '');
    // 2026-12-19: a new chat takes the current Setting default for new chats;
    // the active tab's raw store is cleared (an archived chat keeps its own).
    this.rawHistory = undefined;
    this.pendingMemoryMode = null;
    this.memoryMode = this.defaultMemoryMode();
    await this.persistMemoryMode();
    await this.ctx.workspaceState.update(tabRawKey(this.tabId), undefined);
    await this.ctx.workspaceState.update(tabTitleKey(this.tabId), '');
    this.applyPanelTitle();
    this.stateChanged();
    this.sessionWrites.clear();
    this.sessionApprovals.clear();
    // D49bc: a fresh chat is a new session, so the reveals go with the other two.
    // A file the user agreed to show once is not agreed to for the next chat.
    this.revealedPaths.clear();
    this.pendingAttachments = [];
    // 2026-12-07: a new chat is a new message; staged selections and any chip
    // still held for a loading page go with the old conversation.
    this.pendingSelections = [];
    clearHeldChips(this.heldChipPosts);
    // The same rule for images and PDFs: a staged file that survives into a
    // chat whose chips were cleared is payload the person cannot see.
    this.pendingImages = [];
    this.pendingImageStore.clear();
    this.pendingPdfs = [];
    this.pendingHistory = null;
    this.pendingApproval = null;
    this.pendingApprovalCard = null;
    this.attentionShown = false;
    this.protectedNoticeShown = false;
    this.pendingStuck = null;
    this.pendingReveal = null;
    // D49dk: a fresh chat is a new session, so a folder allowed in the old one
    // is not allowed in this one.
    this.pendingOutsideRead = null;
    this.outsideSession = false;
    this.idleFold.cancel();
    this.replyBuffer = '';
    this.promptViewOpen = false;
    // 2026-12-18: a fresh chat has no measured context; the ring goes back to
    // zeros with the effective model's window.
    this.contextSnapshot = null;
    this.pendingApprovalNote = null;
    await this.ctx.workspaceState.update(tabContextKey(this.tabId), undefined);
    // D49j: the webview is about to be blanked; a pending repaint would post
    // the old conversation's text into the new one.
    this.streamPreview = '';
    this.cancelStreamTimer();
    await this.panel.webview.postMessage({
      type: 'restore',
      // 2026-12-11: the empty state may name the Copilot route only where the
      // host has one. The VS shim has no vscode.lm and gets false.
      copilotAvailable: copilotLm() !== undefined,
      log: [],
      hasConnections: readConnections().length > 0,
      title: '',
    });
    this.postMemoryState();
    this.postContextSnapshot();
  }

  /** The picker's live choice, else the plato.model setting. */
  private preferredModel(): string {
    return (
      this.modelOverride ??
      vscode.workspace
        .getConfiguration('plato')
        .get<string>('model', 'anthropic:claude-sonnet-4-5')
    );
  }

  /**
   * D49x: the model a run uses, which must be one the pickers can offer.
   *
   * The old rule asked only whether the ref's CONNECTION existed, and a model the
   * user had just unchecked satisfied that: the connection was still there. The
   * run then sent a model the key did not allow and got a 403, while the composer
   * showed that model as the current one — the founder's screenshot.
   */
  private effectiveModel(): string {
    return pickEffectiveModel(
      this.modelItems().map((it) => it.value),
      this.preferredModel(),
    );
  }

  /** True when the pickers can offer this ref, i.e. it is an enabled model. */
  private isSelectable(ref: string): boolean {
    return this.modelItems().some((it) => it.value === ref);
  }

  /**
   * D40: conversation title. After the first completed run of a
   * conversation with no title yet, ask the same model (one cheap
   * non-streaming turn, no tools, ~40 output tokens) for a 3-6 word
   * title. Fire and forget: failures are silent and the next run
   * retries; a user rename always wins.
   */
  private async maybeGenerateTitle(
    conn: ConnectionConfig,
    apiKey: string | undefined,
    ref: string,
    task: string,
  ): Promise<void> {
    if (this.titleInFlight || this.chatTitle || this.titleManuallySet) {
      return;
    }
    this.titleInFlight = true;
    const firstYou = this.log.find((e) => e.k === 'msg' && e.cls === 'you');
    const seed =
      (firstYou && firstYou.k === 'msg' ? firstYou.text : '') || task;
    const lastBot = [...this.log]
      .reverse()
      .find((e) => e.k === 'msg' && e.cls === 'bot');
    const excerpt =
      lastBot && lastBot.k === 'msg' ? lastBot.text.slice(0, 400) : '';
    try {
      const provider = this.providerFor(conn, apiKey);
      const parts = splitModelRef(ref);
      const res = await provider.completeTurn({
        model: ref,
        system:
          'Write a short conversation title (3-6 words) summarizing the exchange. Reply with the title only: no quotes, no period, no explanation.',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `User: ${seed.slice(0, 500)}${
                  excerpt ? `\n\nAssistant: ${excerpt}` : ''
                }`,
              },
            ],
          },
        ],
        tools: [],
        // D42: reasoning models spend tokens thinking before the title —
        // a 120-token budget was eaten whole, leaving content empty.
        maxTokens: 512,
        // D42: when the model supports reasoning, keep it brief but let
        // it think (the Anthropic adapter raises max_tokens above the
        // budget automatically).
        ...(parts && modelSupportsReasoning(parts.model)
          ? { reasoning: { effort: 'low' as const } }
          : {}),
      });
      const raw = res.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join(' ')
        // Some OpenAI-compatible reasoning models emit inline <think>.
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/^["'\u201c\u201d]+|["'\u201c\u201d.]+$/g, '')
        .trim()
        .slice(0, 80);
      if (this.chatTitle || this.titleManuallySet) {
        return;
      }
      if (raw) {
        this.chatTitle = raw;
      } else {
        // D42: diagnose why the model gave nothing usable (Extension
        // Host console), then fall back to the prompt's own words.
        console.warn(
          `[plato] title: empty model reply (stop=${res.stopReason}, ` +
            `blocks=${res.content.length}) — using prompt fallback`,
        );
        const STOP = new Set([
          'the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'for',
          'with', 'on', 'in', 'at', 'then', 'is', 'are',
        ]);
        const words = seed
          .trim()
          .split(/\s+/)
          .slice(0, 6)
          .join(' ')
          .split(/\s+/);
        while (
          words.length > 1 &&
          STOP.has(
            (words[words.length - 1] ?? '')
              .toLowerCase()
              .replace(/[^a-z]/g, ''),
          )
        ) {
          words.pop();
        }
        const fallback = words.join(' ').slice(0, 40).trim();
        if (!fallback) {
          return;
        }
        this.chatTitle = fallback;
      }
      await this.ctx.workspaceState.update(
        tabTitleKey(this.tabId),
        this.chatTitle,
      );
      this.applyPanelTitle();
      this.stateChanged();
      this.send('title', this.chatTitle);
    } catch (e) {
      // Diagnostics only (Extension Host console); the UI stays silent.
      console.warn('[plato] title generation failed:', e);
    } finally {
      this.titleInFlight = false;
    }
  }

  /**
   * Dropdown entries grouped by provider (D29); only connections that
   * have a model set appear — fetched lists are the source of truth.
   * D37: also returns the per-model `maxContext` so the header can
   * show "200k ctx" next to the model name.
   */
  private modelItems(): {
    value: string;
    label: string;
    group: string;
    maxContext: number | null;
  }[] {
    const items: {
      value: string;
      label: string;
      group: string;
      maxContext: number | null;
    }[] = [];
    for (const c of readConnections()) {
      const poolByName = new Map(
        (c.pool ?? []).map((p) => [p.id, p] as const),
      );
      // D49z: everything the connection fetched, so the picker cannot show a
      // model the run would refuse — nor hide one it would accept.
      for (const m of resolveOfferedModels(c.allModels, c.models)) {
        const poolEntry = poolByName.get(m);
        // D26c/D49t/D49bf: ONE resolution rule, shared with the run. The window
        // is whatever the CONNECTION advertised — the shipped catalog no longer
        // claims one (D49bf), so the ring the user reads is the same number
        // compaction uses, and when the connection says nothing this is `null`
        // and the UI says "ctx unknown" rather than inventing precision.
        const maxContext = resolveMaxContext(poolEntry?.maxContext);
        items.push({
          value: `${c.id}:${m}`,
          label: m,
          group: c.id,
          maxContext,
        });
      }
    }
    return items;
  }

  /**
   * D49t: ensures a connection's model metadata is present and reasonably
   * fresh, fetching it if not.
   *
   * Discovery used to be an explicit "Fetch models" button, so a connection the
   * user never refreshed had NO advertised limits and the run fell back to 8192
   * — the fault that made the first real runs summarise after three files. This
   * runs before a run starts, bounded by a short timeout so a slow endpoint
   * cannot hold up the work, and swallows every failure: the fallback is still
   * correct, just less informed.
   *
   * A **stale** pool is refreshed too (see POOL_MAX_AGE_MS). A key can be rotated
   * or a model withdrawn on the provider's side, and a cached number that
   * outlives its key is exactly the kind of quiet wrongness this feature exists
   * to remove.
   */
  private async ensureModelPool(
    conn: ConnectionConfig,
    apiKey: string,
    options: { timeoutMs?: number; retries?: number; retryPauseMs?: number } = {},
  ): Promise<'fresh' | 'ok' | 'failed'> {
    if (conn.kind === 'copilot') return 'fresh';
    // The budget belongs to the CALLER. A run start keeps 5 s with no retry:
    // a slow discovery must never hold up the work, and the fallback is right.
    // A page the user is looking at is different — Settings and the chat open
    // pass 15 s and one retry, because filling that page is the point.
    const timeoutMs = options.timeoutMs ?? 5000;
    const retries = options.retries ?? 0;
    const retryPauseMs = options.retryPauseMs ?? 1000;
    const fresh =
      conn.pool !== undefined &&
      conn.pool.length > 0 &&
      conn.pooledAt !== undefined &&
      Date.now() - conn.pooledAt < POOL_MAX_AGE_MS &&
      // The same rule the CLI's model cache uses (packages/cli/src/models.ts):
      // a list with no window on some entry is not trusted for a day. It may
      // be what an older parser stored before it read this endpoint's field
      // (core now reads DeepSeek's `context_window`), and a cached 131k
      // fallback is exactly the wrong answer the user cannot see. Ask again; a
      // list that still advertises nothing simply fits the run's own fallback.
      conn.pool.every((entry) => entry.maxContext !== undefined);
    if (fresh) return 'fresh';
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const pool = await fetchModelPool({
          kind: conn.kind,
          apiKey,
          baseUrl:
            conn.kind === 'openai'
              ? conn.baseUrl ?? 'https://api.openai.com/v1'
              : conn.baseUrl ?? undefined,
          fetchImpl: (url, init) =>
            fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
        });
        if (pool.length === 0) return 'failed';
        const user = rawUserConnections();
        const entry = user.find((u) => u.id === conn.id);
        if (!entry) return 'failed';
        entry.pool = pool.map((p) => {
          const e: ConnectionPoolEntry = { id: p.id };
          if (p.maxContext !== undefined) e.maxContext = p.maxContext;
          if (p.maxOutput !== undefined) e.maxOutput = p.maxOutput;
          if (p.price !== undefined) e.price = p.price;
          return e;
        });
        entry.pooledAt = Date.now();
        await vscode.workspace
          .getConfiguration('plato')
          .update('connections', user, vscode.ConfigurationTarget.Global);
        return 'ok';
      } catch {
        // Offline, refused, or an endpoint that does not answer /models. One
        // retry may be asked for by the quiet page refresh; a run never does.
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, retryPauseMs));
        }
      }
    }
    return 'failed';
  }

  /**
   * D49t: the limits the connection advertised for `model`, in the shape the run
   * wants. Undefined when it advertised nothing, so the loop's own resolution
   * takes over rather than receiving zeros.
   */
  private advertisedLimits(
    conn: ConnectionConfig,
    model: string,
  ): { context?: number; maxOutput?: number } | undefined {
    const e = (conn.pool ?? []).find((p) => p.id === model);
    if (!e) return undefined;
    const out: { context?: number; maxOutput?: number } = {};
    if (e.maxContext !== undefined) out.context = e.maxContext;
    if (e.maxOutput !== undefined) out.maxOutput = e.maxOutput;
    return Object.keys(out).length > 0 ? out : undefined;
  }

  private reasoningFor():
    | { effort: 'low' | 'medium' | 'high' }
    | undefined {
    const v = vscode.workspace.getConfiguration('plato').get<string>(
      'reasoning',
      'off',
    );
    return v === 'off' ? undefined : { effort: v as 'low' | 'medium' | 'high' };
  }

  /**
   * D49bo: the only way a run is started. One run at a time is enforced HERE
   * rather than assumed — the queue starts a run from the end of another, so a
   * second start would otherwise interleave two runs over one controller and
   * one webview. The promise is kept so `dispose()` can wait for the run it
   * just cancelled to finish unwinding before it archives the chat.
   */
  private startRun(task: string, ctx: RunCtx = {}): void {
    // D49dl: a new message cancels a pending idle fold. It may never summarise
    // a conversation the user has just continued.
    this.idleFold.cancel();
    // `runInFlight`, NOT `running` — see the field's note. `running` is false for
    // the whole of a run's preparation, so a second start in that window slipped
    // through and ran two runs at once.
    if (this.runInFlight) return;
    this.runInFlight = true;
    this.postMemoryState();
    // D49cq: the registry must say BUSY from here, not from the moment the run
    // reaches the wire. `receive()` already queues for the whole preparation
    // window (`runInFlight`), and preparation is not instant — it reads the key,
    // may fetch the model pool, and starts MCP servers (up to 20 s each). With-
    // out this write a peer lists the chat as idle, sends, and is told the
    // message was queued: the exact contradiction the founder met. Publishing
    // the same flag that decides the queueing is what makes the two agree.
    this.live?.refresh();
    this.runPromise = this.run(task, ctx).finally(() => {
      this.runInFlight = false;
      // D49cq: the registry's busy flag was last written inside the run's own
      // `finally`, while `running` was false but `runInFlight` still true — so
      // the session stayed listed as running after it had stopped. Publish the
      // state that is true NOW, before anything else can start.
      this.live?.refresh();
      this.postMemoryState();
      // D49bo: hand the queue on from HERE, not from inside `run()`. The slot has
      // to be free before the next run may start, and this is the one place that
      // is true for every exit — including the guards that return early, which is
      // why the advance cannot live at the end of the body.
      this.advanceAfterRun();
    });
  }

  /**
   * D49bo: hand the queue on, now that the run has fully unwound — state cleared,
   * writer closed, MCP servers stopped, and the run slot free.
   */
  private advanceAfterRun(): void {
    if (this.disposed) return;
    if (!this.queueHeld && this.queue.length > 0) {
      if (nextQueued(this.queue.map((q) => q.text), this.lastRunEnd) !== null) {
        this.advanceQueue();
      } else {
        // Cancel, stuck, or a failure. The hold is sticky until the user asks
        // for the queue to continue — one cancel must not be quietly undone.
        this.queueHeld = true;
        this.postQueue();
      }
    }
    // D49cq: a message from another session was queued behind this run. The
    // user's own queue goes first, and the drain checks that for itself.
    this.drainInbound();
  }

  /**
   * 2026-12-09: a send that ends before a run starts.
   *
   * The send consumed the staging when the page posted it, so a refusal puts
   * it back where it was: the person's next send carries the same files,
   * selections and images. The row type lets a real failure stay an error; the
   * `refused` message is what unlocks the page and restores the draft — it is
   * sent for every kind, because in all of them nothing ran.
   */
  private refuseSend(
    ctx: RunCtx,
    message: string,
    kind: 'notice' | 'error' = 'notice',
  ): void {
    this.restoreStaged(ctx);
    this.send(kind, message);
    this.send('refused');
  }

  private restoreStaged(ctx: RunCtx): void {
    if (ctx.attach !== undefined && ctx.attach.length > 0) {
      this.pendingAttachments.unshift(...ctx.attach);
    }
    if (ctx.selections !== undefined && ctx.selections.length > 0) {
      this.pendingSelections.unshift(...ctx.selections);
    }
    if (ctx.images !== undefined && ctx.images.length > 0) {
      this.pendingImages.unshift(...ctx.images);
    }
    if (ctx.pdfs !== undefined && ctx.pdfs.length > 0) {
      this.pendingPdfs.unshift(...ctx.pdfs);
    }
  }

  private async run(task: string, ctx: RunCtx = {}): Promise<void> {
    // D49bm: a control pressed while the host was still preparing. Cancel is
    // checked FIRST and means the run never starts — the user asked it to stop,
    // and starting it anyway is the one answer that cannot be defended.
    if (this.pendingCancel) {
      this.pendingCancel = false;
      this.pendingPause = false;
      this.send('notice', 'Stopped before it started.');
      this.send('done', { note: 'stopped before it started', secs: 0, tools: 0, tok: '', obs: '' });
      return;
    }
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) {
      // 2026-12-09: no folder is a notice, not a failure; the sentence names
      // the action that fixes it. The two hosts word the instruction to match
      // their own menus. The send is REFUSED, so the page unlocks and the text
      // and chips come back — an error row used to do that unlocking, and a
      // bare notice left the composer dead.
      this.refuseSend(
        ctx,
        noFolderNotice(this.opts.capabilities.host ?? 'vscode', 'send your message again'),
      );
      return;
    }
    // D43: nothing to run until a provider is connected. The webview
    // hides the composer entirely in this state; guard direct sends.
    if (readConnections().length === 0) {
      this.refuseSend(ctx, 'Connect a provider first — open Settings → Providers.');
      return;
    }
    // Orchestration (D32): the SETTING decides the mode, never file presence.
    const orchestration = vscode.workspace
      .getConfiguration('plato')
      .get<'solo' | 'duo' | 'academy'>('orchestration', 'solo');
    // Academy (D31/D32/D46): the council lives in ~/.plato/ACADEMY.yaml —
    // Plato's global config, not a project file. Validation is loud: a broken
    // file aborts the run before it starts.
    let team: ReturnType<typeof loadTeamConfig> = null;
    try {
      team = loadTeamConfig(this.homePlatoDir());
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'error';
      if (orchestration === 'academy') {
        this.refuseSend(
          ctx,
          e instanceof TeamConfigError
            ? msg
            : `ACADEMY.yaml could not be read — ${msg}`,
          'error',
        );
        return;
      }
      // Not in Academy mode: a stray/broken ACADEMY.yaml is inert — ignore it
      // (D45a-4: ACADEMY.yaml is only surfaced in Academy mode).
    }
    if (team === null && orchestration === 'academy') {
      this.refuseSend(
        ctx,
        'Academy mode needs ~/.plato/ACADEMY.yaml — build a council in Settings → Orchestration → Academy (edits create the file), or switch to Solo/Duo.',
        'error',
      );
      return;
    }
    const useAcademy = orchestration === 'academy' && team !== null;
    if (useAcademy && team) {
      this.send('notice', `Academy "${team.name || 'unnamed'}" active`);
      // D49ch: this payload is NOT a text message, so it must not go through
      // `send()`. That helper wraps its argument in `{ type, text }`, and the
      // page reads the team card's name and members at the top level — so every
      // council run rendered "Team unnamed" with no rows. Structured payloads
      // (`restore`, `settings`, `queue`) are posted flat; this is one of them.
      void this.panel.webview.postMessage({
        type: 'team',
        name: team.name,
        members: team.members.map((m) => ({
          name: m.name,
          kind: m.kind,
          model: m.model,
          color: colorHex(m.color), // D47f: same colour as the Settings card
          tiers:
            m.kind === 'philosopher'
              ? [
                  m.guidance ?? true ? 'guidance' : '',
                  m.pause ?? false ? 'pause' : '',
                  m.cancel ?? false ? 'cancel' : '',
                ].filter(Boolean)
              : [],
        })),
      });
    }
    // Resolve the composite ref to a connection profile (D26a). D47e: Plato is
    // the doer in every mode, so the chat composer's model is the one used —
    // there is no per-council worker model any more.
    const ref = this.effectiveModel();
    const parts = splitModelRef(ref);
    let conn = parts
      ? readConnections().find((c) => c.id === parts.connectionId) ?? null
      : null;
    if (!conn) {
      this.refuseSend(
        ctx,
        `Unknown connection in "${ref}". Configured: ${readConnections()
          .map((c) => c.id)
          .join(', ')}.`,
        'error',
      );
      return;
    }
    let apiKey = await this.ctx.secrets.get(
      `plato.providers.${conn.id}.apiKey`,
    );
    if (!apiKey && conn.id === 'anthropic') {
      apiKey = await this.ctx.secrets.get(LEGACY_KEY);
    }
    if (!apiKey && conn.kind !== 'copilot') {
      const set = await vscode.window.showErrorMessage(
        `Plato needs an API key for ${conn.id}.`,
        'Set API Key',
      );
      if (set === 'Set API Key') {
        await vscode.commands.executeCommand('plato.setApiKey', conn.id);
      }
      // 2026-12-09: the prompt is the row; the refusal unlocks the composer and
      // gives the draft back, as every send that ends before a run does.
      this.restoreStaged(ctx);
      this.send('refused');
      return;
    }
    // D49t: make sure the connection's model metadata exists BEFORE the run
    // resolves its limits. The window and output cap used to be discovered only
    // when the user pressed "Fetch models" — so a connection that was never
    // manually refreshed ran on the 8192 fallback and summarised the
    // conversation after a few files. Best-effort and short: a slow or offline
    // endpoint must not hold up a run, so failures are swallowed and the
    // fallback stands.
    // Copilot models come from vscode.lm; there is no HTTP pool to fetch.
    const poolOutcome: 'fresh' | 'ok' | 'failed' =
      conn.kind === 'copilot' ? 'ok' : await this.ensureModelPool(conn, apiKey!);
    // The run-start budget is the default: 5 s, one attempt. A discovery
    // refresh is a nicety, never a reason to hold up the work.
    if (poolOutcome !== 'failed') {
      const hadError = this.poolCheckErrors.delete(conn.id);
      if (poolOutcome === 'ok' || hadError) void this.sendSettings();
    }
    // The refresh writes what it fetched to the configuration; `conn` is the
    // object read BEFORE it. Re-read so THIS run — its limits, its history
    // budget and the fold that follows it — uses the pool that was just
    // fetched. Without this a connection whose stored pool predates the reader
    // would run once more on the fallback it was meant to replace.
    const currentConnId = conn.id;
    conn = readConnections().find((c) => c.id === currentConnId) ?? conn;
    const advertised = parts
      ? this.advertisedLimits(conn, parts.model)
      : undefined;
    // D49hf: a price the provider published in its model list (OpenRouter).
    const workerPrice = parts
      ? (conn.pool ?? []).find((p) => p.id === parts.model)?.price
      : undefined;
    this.replyBuffer = '';
    // D49cb: the count is per run. A model may ask once, twice, three times at
    // most; a new request needs a new run.
    this.modeRequestsThisRun = 0;
    // D49j: drop anything the previous run left in the streaming preview, and
    // the pending repaint with it — a timer firing into a fresh run would post
    // the old turn's text over the new one.
    this.streamPreview = '';
    this.cancelStreamTimer();
    // D41: name the conversation from the prompt immediately — the
    // title arrives a second or two into the run, not after it.
    void this.maybeGenerateTitle(conn, apiKey, ref, task);
    const started = Date.now();
    let toolsUsed = 0;
    // D49as: the plan as the run last set it. Empty until the model writes one.
    let lastPlan: TodoItem[] = [];
    // M2: every run is transcribed under ~/.plato/runs/<project-key>/ (D24c,
    // D46) — personal state, never the shared repo.
    const bus = new AgentBus();
    // D49aq: the approval paths report on this bus (see `approval-card`), so
    // hold it for the run. Set before the loop starts and nulled in the finally.
    this.runBus = bus;
    // D49av: the loop mints the runId, and the diagnostics notice needs it. The
    // bus delivers synchronously, so it is set long before the first write.
    // D49bj: kept on the host as well, because a mode switch arrives from the
    // panel rather than from this scope and still has to name the run it landed
    // in.
    let runId = '';
    bus.on((e) => {
      if (e.type === 'run-started') {
        runId = e.runId;
        this.currentRunId = e.runId;
      }
    });
    const writer = new TranscriptWriter(
      join(this.homePlatoDir(), 'runs', this.projectKey(root)),
      { task, root },
    );
    writer.attach(bus);
    // D49ca: a switch made between runs belongs to the next record. The writer
    // is attached above, so the event lands after the header; a switch made
    // while this run was still being PREPARED takes the same path, because no
    // `run-started` exists yet to name before it.
    bus.on((e) => {
      if (e.type !== 'run-started' || this.pendingModeChanges.length === 0) return;
      for (const c of this.pendingModeChanges.splice(0)) {
        bus.emit({
          type: 'mode-changed',
          runId: e.runId,
          from: c.from,
          to: c.to,
          at: c.at,
          via: c.via,
        });
      }
    });
    // MCP servers (D06, D46, D49bt): read from ~/.plato/mcp.json; failures
    // degrade to zero tools for that server, never break the run.
    //
    // D49bt: these go to the screen only, and that is not an oversight. Servers
    // start while the run is being PREPARED — before `run-started` — and the
    // transcript writer drops a notice that arrives before the record it would
    // land in exists (the rule D49bn records). Emitting on the bus as well was
    // tried and is inert; a comment claiming otherwise would be a lie about what
    // the record holds.
    const mcpNotice = (text: string) => {
      this.send('notice', text);
    };
    const mcpServers: McpServer[] = [];
    // D49bt: `plan` denies every MCP tool (modes.ts), so the servers are not
    // started there. Starting them would run the user's configured commands in
    // the one mode that promises to change nothing, and a hung server costs up
    // to 20 seconds before the first turn — all for tools that can never be
    // called in that mode.
    //
    // The last run's outcome is deliberately NOT cleared in plan: nothing ran,
    // so "not run yet" would be a worse answer than the last run that did. A
    // server removed from the config stops appearing regardless, because the
    // panel only reports names the file still has.
    const mcpStartsThisMode = this.mode !== 'plan';
    if (mcpStartsThisMode) {
      this.mcpLastRun = new Map();
    }
    try {
      const cfg = loadMcpConfig(this.homePlatoDir());
      for (const [name, c] of Object.entries(cfg)) {
        if (!mcpStartsThisMode) {
          continue;
        }
        // D49bt: a disabled server is not started and says NOTHING — no notice,
        // not even a failure one. Silence is what "off" has to mean.
        if (c.disabled === true) {
          continue;
        }
        const srv = new McpServer(name, c);
        try {
          await srv.start(20_000);
          mcpServers.push(srv);
          this.mcpLastRun.set(name, { tools: srv.tools.length, error: '' });
          if (srv.tools.length > 0) {
            mcpNotice(`MCP ${name}: ${srv.tools.length} tools available`);
          }
        } catch (e) {
          this.mcpLastRun.set(name, {
            tools: 0,
            error: e instanceof Error ? e.message : 'error',
          });
          mcpNotice(
            `MCP ${name} failed to start — ${
              e instanceof Error ? e.message : 'error'
            }`,
          );
        }
      }
    } catch (e) {
      mcpNotice(
        `mcp.json ignored — ${e instanceof Error ? e.message : 'error'}`,
      );
    }
    // Philosophers (D30 + D32): ACADEMY.yaml members in Academy mode; the
    // Duo philosopher from settings otherwise. Solo = none.
    // Invariant unchanged: philosophers NEVER approve tool calls.
    const obsSpecs: {
      name: string;
      ref: string;
      role: string;
      guidance: boolean;
      pause: boolean;
      cancel: boolean;
      maxInterventions: number;
      /** D47f: identity colour hex, shown with every notice this one emits. */
      hex: string;
    }[] = [];
    if (useAcademy && team) {
      for (const m of team.members) {
        if (m.kind === 'philosopher') {
          obsSpecs.push({
            name: m.name,
            ref: m.model,
            role: m.role ?? '',
            guidance: m.guidance ?? true,
            pause: m.pause ?? false,
            cancel: m.cancel ?? false,
            maxInterventions: m.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS,
            hex: colorHex(m.color),
          });
        }
      }
    } else if (orchestration === 'duo') {
      // D47: ~/.plato/DUO.yaml is the store (edits create it); a missing
      // file runs the built-in default. A broken file aborts loudly, like
      // Academy's — and, like ACADEMY.yaml, it is inert in the other modes
      // because this branch never reads it.
      let duoCfg: ReturnType<typeof loadDuoConfig> = null;
      try {
        duoCfg = loadDuoConfig(this.homePlatoDir());
      } catch (e) {
        this.send(
          'error',
          e instanceof DuoConfigError
            ? e.message
            : `DUO.yaml could not be read — ${
                e instanceof Error ? e.message : 'error'
              }`,
        );
        return;
      }
      obsSpecs.push({
        ...duoObserverSpec(
          duoCfg !== null ? duoCfg.philosopher : defaultDuoPhilosopher(),
          ref,
        ),
        // duoObserverSpec supplies the colour id; the wire wants the hex.
        hex: colorHex(duoObserverSpec(
          duoCfg !== null ? duoCfg.philosopher : defaultDuoPhilosopher(),
          ref,
        ).color),
      });
    }
    // D49hd: a continuing conversation after a fold carries its summary to
    // each philosopher, so it knows more than the newest message.
    const recap = conversationRecap(this.log.slice(0, -1));
    const observers: { agent: ObserverAgent; name: string }[] = [];
    // D49hf: in-flight checks; the run end waits for them (bounded) so the
    // record and the closing line include the last check.
    const pendingObserverChecks = new Set<Promise<void>>();
    // D49hj: live reviewer at each tool-turn boundary, and D49hi: one
    // final-answer reviewer per started philosopher.
    const liveReviewers: Array<() => Promise<void>> = [];
    const finalReviewers: Array<
      (answer: string, completionFlags: CompletionFlag[]) => Promise<void>
    > = [];
    const bounded = async (p: Promise<void>, ms: number): Promise<void> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          p,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, ms);
            (timer as { unref?: () => void }).unref?.();
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    // A philosopher's pause ANSWER is not the pause. `pause()` only states the
    // request; the run then works on to the next safe point, and in the demo
    // take that was another 90 seconds with the footer still reading "reading a
    // file" and the buttons still Pause and Stop. The line said paused while
    // the run was not. Each answer is held here and spoken by `onPark` below,
    // where the run has actually stopped. A run that ends before it parks ends
    // this function, and the held line with it.
    const heldPauseNotices: {
      text: string;
      meta: { color: string };
      // The parked screen's own copy of the sentence and its speaker: raw,
      // without the bracket prefix or the line's full stop, so the composer
      // can be filled with exactly what the philosopher asked for.
      note?: string;
      by?: string;
    }[] = [];
    // Observer hardening D (2026-12-26): one guidance history per run, shared
    // by reference with every philosopher, so each digest shows who asked what.
    const guidanceHistory: ObserverGuidanceEntry[] = [];
    // Observer hardening B/C (2026-12-26): deterministic completion facts from
    // the run's own tool events, kept in every mode (solo included).
    const completionTimeline = new CompletionTimeline();
    const stashTracker = new StashTracker();
    // Digest provenance fix A′ (2026-12-26): labels of edit-tool calls that
    // applied nothing, the newest four kept; shown on every check.
    const noopEdits: string[] = [];
    // D49hh: only a git work tree has a real working-tree diff to read; plain
    // folders and the scripted tests keep the old, instant check path. The
    // baseline is captured before the worker starts, and the session vault
    // scrubs any known secret value out of the diff before it reaches a check.
    // Observer hardening B: the reader is built in EVERY mode, because the
    // deterministic completion check needs the run-start diff in solo too.
    const workspaceDiff =
      root === undefined
        ? undefined
        : await createWorkspaceDiffReader(root, (text) => this.secretVault.scrub(text));
    for (const spec of obsSpecs) {
      const oParts = splitModelRef(spec.ref);
      const oConn = oParts
        ? readConnections().find((c) => c.id === oParts.connectionId)
        : undefined;
      const oKey = oConn
        ? (await this.ctx.secrets.get(`plato.providers.${oConn.id}.apiKey`)) ??
          (oConn.id === 'anthropic'
            ? await this.ctx.secrets.get(LEGACY_KEY)
            : undefined)
        : undefined;
      if (!oConn || (oConn.kind !== 'copilot' && !oKey)) {
        this.send(
          'notice',
          `[${spec.name}] observer unavailable — no model/key for '${spec.ref}'`,
        );
        continue;
      }
      const oPrice = oParts
        ? (oConn.pool ?? []).find((p) => p.id === oParts.model)?.price
        : undefined;
      const agent = new ObserverAgent(
        this.providerFor(oConn, oKey),
        {
          model: spec.ref,
          role: spec.role,
          ...(recap === null ? {} : { recap }),
          ...(oPrice === undefined ? {} : { price: oPrice }),
          guidance: spec.guidance,
          pause: spec.pause,
          cancel: spec.cancel,
          maxInterventions: spec.maxInterventions,
          // Observer hardening D (2026-12-26): the same per-run array reaches
          // every philosopher, so each digest names who guided what.
          guidanceHistory,
        },
      );
      const name = spec.name;
      const noticeMeta = { color: spec.hex }; // D47f: colour-tag every notice
      observers.push({ agent, name });
      const digest: DigestEntry[] = [];
      const evidence: {
        changes: string[];
        commands: { command: string; stashActive?: boolean }[];
        failure?: string;
        failureCommand?: string;
        failureAt?: number;
        failureStashActive?: boolean;
        output?: string;
        outputAt?: number;
        outputStashActive?: boolean;
      } = {
        changes: [],
        commands: [],
      };
      // Observer hardening C3 (2026-12-26): whether a git stash was active
      // when each foreground shell command started, by tool-event id.
      const stashBeforeCommand = new Map<string, boolean>();
      let errNotified = false;
      let parseErrNotified = false;
      let cutShortNotified = false;
      this.send('notice', `[${name}] watching — ${spec.ref}`, noticeMeta);
      const launchCheck = (
        finalAnswer?: string,
        completionFlags?: CompletionFlag[],
      ): Promise<void> => {
        // D49hh: snapshot turn-boundary state before the async working-tree
        // read, and send only edits made since the previous check.
        const entriesSnapshot = digest.slice();
        const narrationSnapshot = agent.narrationSnapshot();
        // Observer hardening C2 (2026-12-26): an output or failure is 'stale'
        // when it predates the last source edit, and 'current' otherwise;
        // omitted when either time is unknown.
        const stateAt = (
          at: number | undefined,
        ): 'current' | 'stale' | undefined => {
          const lastEdit = completionTimeline.snapshot().lastSourceEditAt;
          if (at === undefined || lastEdit === undefined) return undefined;
          return at >= lastEdit ? 'current' : 'stale';
        };
        const failureState = stateAt(evidence.failureAt);
        const outputState = stateAt(evidence.outputAt);
        const snapshot: {
          changes: string[];
          recentCommands: { command: string; stashActive?: boolean }[];
          failure?: string;
          output?: string;
          failureState?: 'current' | 'stale';
          outputState?: 'current' | 'stale';
          failureStashActive?: boolean;
          outputStashActive?: boolean;
          noopEdits?: string[];
        } = {
          changes: [...evidence.changes],
          recentCommands: [...evidence.commands],
          ...(noopEdits.length === 0 ? {} : { noopEdits: [...noopEdits] }),
          ...(evidence.failure === undefined ? {} : { failure: evidence.failure }),
          ...(evidence.output === undefined ? {} : { output: evidence.output }),
          ...(failureState === undefined ? {} : { failureState }),
          ...(outputState === undefined ? {} : { outputState }),
          ...(evidence.failureStashActive === undefined
            ? {}
            : { failureStashActive: evidence.failureStashActive }),
          ...(evidence.outputStashActive === undefined
            ? {}
            : { outputStashActive: evidence.outputStashActive }),
        };
        evidence.changes = [];
        const observeWith = (diff: WorkspaceDiff | undefined): Promise<void> => {
          const assembled: ObserverEvidence = {
            ...snapshot,
            // Observer hardening B: the deterministic check flags ride into
            // the FINAL ANSWER REVIEW digest on a final check only.
            ...(completionFlags === undefined ? {} : { completionFlags }),
            // Digest provenance fix A′ (2026-12-26): the run-start changed
            // files ride on EVERY check (live and final), from the same
            // per-check diff read.
            ...(diff?.files === undefined ? {} : { changedFiles: diff.files }),
            ...(diff === undefined
              ? {}
              : { diff: diff.text, ...(diff.truncated ? { diffTruncated: true } : {}) }),
          };
          const stats = evidenceStats(assembled);
          // A clean working tree has no counts; still pass it so the check is
          // told the tracked tree is clean instead of seeing nothing.
          const sentEvidence =
            assembled.diff === undefined && stats === undefined ? undefined : assembled;
          const recordDigest = agent.digest(
            task,
            entriesSnapshot,
            undefined,
            narrationSnapshot,
            finalAnswer,
          );
          const checkIn = agent.inputTokens;
          const checkOut = agent.outputTokens;
          const gate = new AbortController();
          const timer = setTimeout(() => gate.abort(), COMPLETION_GATE_TIMEOUT_MS);
          return agent
            .observe(
              task,
              entriesSnapshot,
              sentEvidence,
              narrationSnapshot,
              finalAnswer,
              gate.signal,
            )
            .then((a) => {
              if (gate.signal.aborted) return;
              bus.emit({
                type: 'observer-check',
                runId: this.currentRunId,
                name,
                model: spec.ref,
                action: a.action,
                ...('message' in a && a.message !== undefined ? { message: a.message } : {}),
                inputTokens: agent.inputTokens - checkIn,
                outputTokens: agent.outputTokens - checkOut,
                digest: recordDigest,
                ...(finalAnswer === undefined ? {} : { final: true as const }),
                ...(stats === undefined ? {} : { evidence: stats }),
              });
              if (agent.lastError !== null && !errNotified) {
                errNotified = true;
                this.send(
                  'notice',
                  `[${name}] unavailable — ${agent.lastError}`,
                  noticeMeta,
                );
              }
              if (agent.cutShort > 0 && !cutShortNotified) {
                cutShortNotified = true;
                this.send(
                  'notice',
                  `[${name}] could not finish this check. The run continues.`,
                  noticeMeta,
                );
              }
              if (agent.parseErrors > 0 && !parseErrNotified) {
                parseErrNotified = true;
                this.send(
                  'notice',
                  `[${name}] gave an answer Plato could not read. The run continues.`,
                  noticeMeta,
                );
              }
              if (a.action === 'guidance') {
                // Observer hardening D (2026-12-26): every philosopher in the
                // run sees every guidance sent so far, with its author.
                addGuidanceHistory(guidanceHistory, name, a.message);
                this.controller.sendGuidance(a.message);
                // D49hh: the next check sees what this one already asked, so
                // a resolved point is not repeated turn after turn.
                digest.push(guidanceDigestNote(a.message));
                // The notice goes on the bus, like the pause and cancel lines,
                // so the run record keeps it and the chat log can restore it
                // after a reload. A guidance is immediate — it is not a park.
                bus.emit({
                  type: 'notice',
                  runId: this.currentRunId,
                  text: `[${name}] guidance: ${a.message}`,
                  color: noticeMeta.color,
                });
              } else if (a.action === 'pause') {
                // The philosopher's one sentence is the only account the user
                // gets of WHY the run stopped, so it rides on the notice. A
                // model that wrote none gets the plain line, not a dumb dash.
                const reason =
                  a.message === undefined
                    ? undefined
                    : a.message.replace(/[.!?]+$/, '');
                const why = reason === undefined ? '' : ` — ${reason}`;
                this.controller.pause();
                heldPauseNotices.push({
                  text: `[${name}] paused the run${why}.`,
                  meta: noticeMeta,
                  ...(reason === undefined ? {} : { note: reason, by: name }),
                });
              } else if (a.action === 'cancel') {
                // D49bi: release the parked cards BEFORE cancelling, exactly as
                // the user's own Cancel does. Without this the abort flag was
                // set while the run stayed parked on a card the observer could
                // not answer, so an observer's cancel only took effect once the
                // user answered it themselves.
                this.releaseParkedCards();
                this.controller.cancel();
                const why =
                  a.message === undefined
                    ? ''
                    : ` — ${a.message.replace(/[.!?]+$/, '')}`;
                // On the bus, so the cancel reason is in the run record too.
                // It is immediate — the run is already stopping.
                bus.emit({
                  type: 'notice',
                  runId: this.currentRunId,
                  text: `[${name}] cancelled the run${why}.`,
                  color: noticeMeta.color,
                });
              }
            })
            .finally(() => {
              if (timer !== null) clearTimeout(timer);
            });
        };
        return workspaceDiff === undefined
          ? observeWith(undefined)
          : workspaceDiff().catch(() => undefined).then((diff) => observeWith(diff));
      };
      bus.on((e) => {
        if (e.type === 'tool-event') {
          // Observer hardening C1 (2026-12-26): core's shared tool digest line
          // shows the full command or path, with a visible cut marker.
          digest.push({
            kind: 'tool',
            text: toolDigestLine(e.tool, e.args, e.phase, e.ok),
          });
          // Observer hardening C3: remember whether a git stash was active
          // when a foreground shell command starts; the command's output or
          // failure is labelled "tree without your change" when it was.
          if (
            e.phase === 'allowed' &&
            e.tool === 'shell' &&
            e.id !== undefined &&
            typeof e.args === 'object' &&
            e.args !== null &&
            typeof (e.args as Record<string, unknown>)['command'] === 'string' &&
            (e.args as Record<string, unknown>)['run_in_background'] !== true
          ) {
            stashBeforeCommand.set(e.id, stashTracker.active);
          }
          if (e.phase === 'done') {
            const argsForCommand =
              typeof e.args === 'object' && e.args !== null
                ? (e.args as Record<string, unknown>)
                : undefined;
            const stashActive =
              e.id === undefined ? undefined : stashBeforeCommand.get(e.id);
            if (e.id !== undefined) stashBeforeCommand.delete(e.id);
            // D49hj: keep the last few foreground shell commands in full
            // bounded form for the live check; never recorded raw.
            if (e.tool === 'shell' && argsForCommand?.['run_in_background'] !== true) {
              const command =
                typeof argsForCommand?.['command'] === 'string'
                  ? argsForCommand['command'].trim()
                  : '';
              if (
                command.length > 0 &&
                evidence.commands.at(-1)?.command !== command
              ) {
                evidence.commands.push(
                  stashActive === undefined ? { command } : { command, stashActive },
                );
                if (evidence.commands.length > EVIDENCE_MAX_COMMANDS) {
                  evidence.commands.shift();
                }
              }
            }
            if (e.ok !== false) {
              const change = changeEvidence(e.tool, e.args);
              if (change !== null) {
                evidence.changes.push(change);
                if (evidence.changes.length > EVIDENCE_MAX_CHANGES) {
                  evidence.changes.shift();
                }
              }
              // D49hh: keep the latest shell output. When the SAME command
              // fails and later succeeds, the failure is resolved; a different
              // command succeeding leaves the earlier failure visible. A
              // background launch is not a result: it arrives via bash_output.
              const args =
                typeof e.args === 'object' && e.args !== null
                  ? (e.args as Record<string, unknown>)
                  : undefined;
              if (e.tool === 'shell' && args?.['run_in_background'] !== true) {
                const command = typeof args?.['command'] === 'string' ? args['command'] : undefined;
                if (command !== undefined && command === evidence.failureCommand) {
                  evidence.failure = undefined;
                  evidence.failureCommand = undefined;
                  evidence.failureAt = undefined;
                  evidence.failureStashActive = undefined;
                }
                const out = commandOutputEvidence(e.tool, e.args, e.output);
                evidence.output = out ?? undefined;
                evidence.outputAt = out === null ? undefined : Date.now();
                evidence.outputStashActive = out === null ? undefined : stashActive;
              } else if (e.tool === 'bash_output') {
                const out = commandOutputEvidence(e.tool, e.args, e.output);
                if (out !== null) {
                  evidence.output = out;
                  evidence.outputAt = Date.now();
                  evidence.outputStashActive = undefined;
                }
              }
            } else {
              const failure = failureEvidence(e.tool, e.args, e.output);
              if (failure !== null) {
                evidence.failure = failure;
                evidence.failureAt = Date.now();
                evidence.failureStashActive = stashActive;
                const args =
                  typeof e.args === 'object' && e.args !== null
                    ? (e.args as Record<string, unknown>)
                    : undefined;
                evidence.failureCommand =
                  typeof args?.['command'] === 'string' ? args['command'] : undefined;
                // A newer shell failure supersedes an older success output.
                if (e.tool === 'shell') {
                  evidence.output = undefined;
                  evidence.outputAt = undefined;
                  evidence.outputStashActive = undefined;
                }
              }
            }
          }
        } else if (e.type === 'turn-started') {
          agent.beginTurn();
        } else if (e.type === 'text') {
          agent.noteText(e.text);
        } else if (e.type === 'context-compacted') {
          // D49hd: the philosopher learns that Plato's own memory was folded.
          digest.push({ kind: 'note', text: COMPACTED_DIGEST_NOTE });
        }
      });

      const runTracked = async (
        finalAnswer?: string,
        completionFlags?: CompletionFlag[],
      ): Promise<void> => {
        let tracked: Promise<void>;
        tracked = launchCheck(finalAnswer, completionFlags)
          .catch(() => undefined)
          .finally(() => {
            pendingObserverChecks.delete(tracked);
          });
        pendingObserverChecks.add(tracked);
        await bounded(tracked, COMPLETION_GATE_TIMEOUT_MS);
      };

      liveReviewers.push(async () => {
        if (agent.exhausted) return;
        await runTracked();
      });
      finalReviewers.push(
        async (answer: string, completionFlags: CompletionFlag[]): Promise<void> => {
          // Observer hardening A (2026-12-26): the final-answer review is never
          // skipped by the intervention budget. Live checks keep the exhausted
          // gate above; core lets one final-review guidance go beyond the cap.
          await runTracked(answer, completionFlags);
        },
      );
    }
    // Observer hardening B (2026-12-26): the facts behind the deterministic
    // completion checks are collected in EVERY mode, including solo.
    bus.on((e) => {
      if (e.type !== 'tool-event' || e.phase !== 'done') return;
      const args =
        typeof e.args === 'object' && e.args !== null
          ? (e.args as Record<string, unknown>)
          : undefined;
      // Timeline: successful edits to non-doc files and finished foreground
      // test commands (core's shared rules).
      completionTimeline.noteTool(e.tool, e.args, e.ok !== false, Date.now());
      // Digest provenance fix A′ (2026-12-26): an edit-tool call whose output
      // says it wrote nothing is recorded so no check reads its patch as a
      // change.
      if (e.ok !== false && (e.tool === 'apply_diff' || e.tool === 'apply_patch')) {
        const label = noopEditLabel(e.tool, e.args, e.excerpt ?? e.output);
        if (label !== null) {
          noopEdits.push(label);
          if (noopEdits.length > 4) noopEdits.shift();
        }
      }
      if (e.tool === 'shell' && typeof args?.['command'] === 'string') {
        // Only a foreground command changes the stash state; a background
        // launch has not run yet.
        if (args['run_in_background'] !== true) {
          stashTracker.note(args['command']);
        }
      }
    });
    // Observer hardening B (2026-12-26): at every final-answer attempt, run
    // the deterministic completion checks (no model call) in every mode. The
    // event is recorded on the run, the plain notice shows under the final
    // answer, and observer modes also see the flags in the review digest.
    const runCompletionChecks = async (
      answer: string,
    ): Promise<CompletionFlag[]> => {
      const ws =
        workspaceDiff === undefined
          ? undefined
          : await workspaceDiff().catch(() => undefined);
      const stashCount =
        root === undefined ? undefined : await readStashCount(root);
      const input = {
        ...(ws?.files === undefined ? {} : { diff: ws.files }),
        ...(ws === undefined
          ? {}
          : {
              stash: stashTracker.snapshot(
                stashCount,
                ws.text.trim().length === 0,
              ),
            }),
        timeline: completionTimeline.snapshot(),
        finalAnswer: answer,
      };
      const flags = emitCompletionCheck(bus, runId, input);
      for (const line of completionNoticeLines(flags)) {
        bus.emit({ type: 'notice', runId, text: line });
      }
      return flags;
    };
    // D49bm: the park edges come from the LOOP, not from the click. `pause()`
    // states a request; only `gate()` knows the run has actually stopped, and it
    // may never be reached at all. Relaying a signal to the bus is the pattern
    // this host already uses for the mode switch and the diagnostics look.
    // D49bm: a fresh run starts with no pause history, so the closing line
    // below cannot report a pause that belonged to the run before.
    this.pauseRequested = false;
    this.pauseEverParked = false;
    this.controller = new RunController({
      onPark: (parked) => {
        if (parked) this.pauseEverParked = true;
        // The pause the run has now honoured was asked for by a philosopher:
        // speak its line here, once, and before the safe-point line below, so
        // the chat reads the reason and then what to do next. It goes on the
        // bus now, so the run record keeps it too; the `notice` listener below
        // is the one that both records it (via the transcript) and sends it
        // (D49bz). The colour rides the event, so the record and the screen
        // carry the same line once (D47f). A run with several held answers
        // takes the last one's note for the parked composer.
        let note: string | undefined;
        let by: string | undefined;
        if (parked) {
          for (const held of heldPauseNotices.splice(0)) {
            bus.emit({
              type: 'notice',
              runId: this.currentRunId,
              text: held.text,
              color: held.meta.color,
            });
            note = held.note;
            by = held.by;
          }
        }
        const line = parked
          ? 'Plato paused at a safe point. Resume to continue, or type a note first.'
          : 'Plato resumed.';
        // D49ch: ONE notice. The `notice` listener below both writes the log
        // and sends the line (D49bz), so the explicit `send` this used to make
        // drew every pause and resume twice — visible in the real window as two
        // "Plato paused at a safe point." rows.
        bus.emit({ type: 'notice', runId: this.currentRunId, text: line });
        this.send(
          'pause-state',
          parked && note !== undefined ? { parked, note, by } : { parked },
        );
      },
    });
    this.running = true;
    // 2026-12-19: live working context and retained memory are separate. The
    // peak starts at zero for this run; any in-flight compaction is tracked
    // until the run ends and never overwrites the retained ring's total.
    this.runPeak = 0;
    this.runFirstContext = true;
    this.pendingCompaction = null;
    this.runTaskRow = ctx.row;
    this.runHistoryRows = undefined;
    this.runCompacted = false;
    // 2026-12-19: the active run keeps the mode it started with. A switch made
    // while Plato is working waits in pendingMemoryMode and applies at run end.
    this.runMemoryMode = this.memoryMode;
    this.runFullRetained = null;
    this.liveOverflow = null;
    // 2026-12-18: a fresh run starts with no stale approval note, and with the
    // page-heartbeat watch running for its duration.
    this.pendingApprovalNote = null;
    this.startHeartbeatWatch();
    // D49cq: what another session's `list_sessions` will read. A session-origin
    // task carries the provenance header; the summary must not.
    this.lastTask = ctx.summary ?? task;
    this.stateChanged();
    // D49bm: a pause asked for before the controller existed. Applied now, so a
    // click during the setup is honoured rather than swallowed.
    if (this.pendingPause) {
      this.pendingPause = false;
      this.pauseRequested = true;
      this.controller.pause();
    }
    // D49bn: the panel closed while this run was still being prepared — before
    // there was a controller for `dispose()` to cancel, and before there was a
    // bus for it to write to. There is no view left to supervise this run, so it
    // stops here; `run()`'s own `finally` says why, once the bus exists.
    if (this.disposed) this.controller.cancel();
    // D37: forward live context + compaction events straight to the
    // webview. The ring + the compact-button + the post-compact notice
    // all read from these.
    bus.on((e) => {
      if (e.type === 'context') {
        // 2026-12-19: a live context event measures the fixed overhead and
        // updates the live working-context peak. Its live `total` is NEVER the
        // retained ring; that is always recomputed from the log below.
        const prev = this.contextSnapshot;
        const first = this.runFirstContext;
        this.runFirstContext = false;
        const basePrompt = first ? e.system : prev?.basePrompt;
        const toolDefs =
          first && basePrompt !== undefined
            ? Math.max(0, e.overhead - basePrompt)
            : prev?.toolDefs;
        this.contextSnapshot = {
          overhead: e.overhead,
          ...(basePrompt !== undefined ? { basePrompt } : {}),
          ...(toolDefs !== undefined ? { toolDefs } : {}),
          maxContext: e.maxContext,
          ...(e.lastInputTokens !== undefined
            ? { lastInputTokens: e.lastInputTokens }
            : prev?.lastInputTokens !== undefined
              ? { lastInputTokens: prev.lastInputTokens }
              : {}),
          ...(prev?.lastRunPeak !== undefined
            ? { lastRunPeak: prev.lastRunPeak }
            : {}),
        };
        this.runPeak = Math.max(this.runPeak, e.total);
        if (this.runMemoryMode === 'full') {
          const win =
            typeof e.maxContext === 'number' &&
            Number.isFinite(e.maxContext) &&
            e.maxContext > 0
              ? e.maxContext
              : undefined;
          this.runFullRetained = rawRetainedFromTotal(
            e.total,
            win,
            this.compactionState().threshold,
          );
          const overflow =
            win === undefined ? null : rawOverflowForTotal(e.total, win);
          const nextNotice =
            overflow === null ? null : rawOverflowNotice(overflow);
          if (nextNotice !== this.liveOverflow) {
            this.liveOverflow = nextNotice;
            this.postMemoryState();
          }
        }
        void this.persistContextSnapshot();
        this.postContextSnapshot();
      } else if (e.type === 'context-compacted') {
        // 2026-12-19: keep the run's last compaction. The log is not changed
        // until run end; while the run is live the retained ring previews the
        // summary at its mapped boundary so the ring stays stable, and the
        // live afterTokens never touches the retained total.
        this.pendingCompaction = {
          summary: e.summary,
          boundary: e.keptFrom,
        };
        this.runCompacted = true;
        void this.panel.webview.postMessage({
          type: 'context-compacted',
          runId: e.runId,
          turn: e.turn,
          mode: e.mode,
          beforeTokens: e.beforeTokens,
          afterTokens: e.afterTokens,
          summaryTokens: e.summaryTokens,
          keptMessages: e.keptMessages,
        });
        // Also surface as a human-readable notice in the chat log so
        // the user can scroll back and see when Plato compacted.
        this.push({
          k: 'msg',
          cls: 'sys',
          who: 'Plato',
          text: compactedTranscriptLine(e),
        });
      } else if (e.type === 'notice') {
        // D49jj: core reports a skipped former-default PLATO.md on the bus on
        // every run. The host's own card shows it once per workspace, so the
        // bus copy is not repeated in the chat (the run record still keeps it).
        if (this.isFormerDefaultNotice(e.text)) {
          void this.announceFormerDefaultIfPresent(
            e.text === formerDefaultNotice({ source: 'global', path: '~/.plato/PLATO.md', sha256: '' })
              ? 'global'
              : 'project',
          );
          return;
        }
        // D49bz: a run's own notice — a stopped shell, a stuck nudge, a result in
        // a .gitignore path — was PERSISTED but never posted, so it appeared only
        // after a reload. `context-compacted` above has always done both; this is
        // the same two lines, for every other notice the loop raises.
        this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: e.text });
        // D47f: a colour that rode the event (a philosopher's line) keeps the
        // same tag on screen and in the record.
        this.send('notice', e.text, e.color ? { color: e.color } : undefined);
      }
    });
    // Chronological reply segmentation (founder UX feedback): the reply was
    // previously streamed as ONE growing block, so a guidance notice or tool
    // summary injected mid-run sat ABOVE later narration that streamed after
    // it — appearing misplaced. Now each turn boundary commits the current
    // segment to a finished message in #log, so notices/tools land BETWEEN
    // turns in true chronological order.
    bus.on((e) => {
      if (e.type === 'turn-started' && e.turn > 1) {
        this.send('turn', {});
        // D49j: a turn cut short mid-stream leaves uncommitted preview text.
        this.foldPreview();
        if (this.replyBuffer.trim().length > 0) {
          this.push({
            k: 'msg',
            cls: 'bot',
            who: 'Plato',
            text: this.replyBuffer,
          });
          this.replyBuffer = '';
        }
      }
    });
    // D49bo: how the run ended, or null when it threw. Read AFTER the try, so a
    // failure is distinguishable from every clean ending — the queue holds on a
    // failure, and the pause line must not be written after a cancel.
    let ended: RunEndReason | null = null;
    // D49bo: cleared per run, so a guard that returns early cannot leave the
    // PREVIOUS run's ending behind for the queue to act on. Null means "no
    // result", which is how a failure and an abandoned start both read — and
    // both must hold the queue.
    this.lastRunEnd = null;
    try {
      const built = await this.buildModelTask(task, ctx, root);
      let modelTask = built.text;
      // D44c: /history-imported context rides this run's task. Consumed here,
      // so an aborted run (the guards above) keeps it for the next attempt.
      if (this.pendingHistory !== null) {
        modelTask +=
          '\n\n[imported conversation: ' + this.pendingHistory.title + ']\n' +
          this.pendingHistory.text;
        this.pendingHistory = null;
      }
      // D49o: images ride the opening user turn as their own channel — never
      // folded into `modelTask`, which is emitted on `run-started` and written
      // verbatim to the transcript.
      const runImages =
        ctx.images && ctx.images.length > 0
          ? await this.loadRunImages(ctx.images, root)
          : [];
      // Limits (2026-11-30): PDFs ride the same turn as documents. A PDF that
      // has become unreadable since it was attached is skipped, exactly as an
      // image is — the user asked for a reply, not for an error.
      const runPdfs =
        ctx.pdfs && ctx.pdfs.length > 0
          ? await this.loadRunPdfs(ctx.pdfs, root)
          : [];
      // Limits (2026-11-30): the aggregate is checked AGAIN here, on the bytes
      // as they are now — a file replaced by a larger one between attach and
      // send must not slip past the cap the composer showed. The refusal names
      // the total and the way forward, and nothing was sent.
      const sentBytes =
        runImages.reduce((n, r) => n + r.att.size, 0) +
        runPdfs.reduce((n, r) => n + r.att.size, 0) +
        built.att.reduce(
          (n, a) => n + (a.kind === 'text' ? Buffer.byteLength(a.body, 'utf8') : 0),
          0,
        );
      if (sentBytes > MAX_MESSAGE_ATTACH_BYTES) {
        // The run ends here, as an error, so the page leaves its "thinking"
        // state and the person reads the same sentence the attach path uses.
        this.send(
          'error',
          'These files add up to ' + humanBytes(sentBytes) + '. One message can hold '
            + humanBytes(MAX_MESSAGE_ATTACH_BYTES)
            + ' — remove a file, or send it in a second message.',
        );
        return;
      }
      // Attachments (2026-11-30): the stored row records exactly what this run
      // read — the text bodies it sent, and the image and PDF digests. The row
      // was pushed when the message was sent, so it is updated in place.
      if (
        ctx.row !== undefined &&
        ctx.row.k === 'msg' &&
        (built.att.length > 0 || runImages.length > 0 || runPdfs.length > 0)
      ) {
        ctx.row.att = [
          ...runImages.map((r) => r.att),
          ...runPdfs.map((r) => r.att),
          ...built.att,
        ];
        void this.ctx.workspaceState.update(tabLogKey(this.tabId), this.log);
      }
      // D49cd: files whose language never answered, counted per language for
      // this run. Emitted once at the end so the line can carry the count — the
      // per-file version fired on every write and said nothing new.
      const diagMisses = new Map<string, { files: Set<string>; shown: boolean }>();
      // Skills (2026-12-02, S-C2): one runtime per run. It carries the listing,
      // the `skill` tool and the S-C6 counters; `beginRun` has already counted
      // the person's own `/name` line, when this run began from one. Box 2: the
      // typed path built it before the body expanded, so it is reused here.
      const skillRun = ctx.skillRuntime ?? this.skillRuntime(ctx.skill);
      // Box 2: the live run's grants are asked when the mode enters edit.
      this.currentSkillRuntime = skillRun ?? null;
      // Box 3: the live run's hooks, for the /skills Stop action.
      this.currentHookRuntime = skillRun?.hookRuntime() ?? null;
      // 2026-12-19: Short notes sends the capped short history exactly as
      // before; Full results sends the exact canonical raw history (or the
      // short prefix on the first run after a Short -> Full switch).
      const memoryRequest: {
        history?: RequestTurn[];
        historyMessages?: readonly CanonicalMessage[];
        requestOnlyMessages?: CanonicalMessage[];
      } =
        this.runMemoryMode === 'full'
          ? await this.fullHistoryFor(conn, ref)
          : { history: await this.historyFor(conn, ref) };
      const result = await runAgentLoop({
        root,
        task: modelTask,
        ...(skillRun === undefined ? {} : { skills: skillRun }),
        // The worker is told which watchers actually started, so its account of
        // the team matches the one the user sees.
        team: { mode: orchestration, watchers: observers.map((o) => o.name) },
        // D49bz: read per run, not at activation, so a change in Settings
        // applies to the next run without reloading the window. Off by default:
        // an ignored file is found and labelled rather than silently missed.
        respectGitignore: vscode.workspace
          .getConfiguration('plato')
          .get<boolean>('search.respectGitignore', false),
        ...(runImages.length > 0
          ? { images: runImages.map(({ mime, data }) => ({ mime, data })) }
          : {}),
        // Limits (2026-11-30): PDFs ride the opening turn as documents, in the
        // same order rule the history merge uses (images, documents, text).
        ...(runPdfs.length > 0
          ? { documents: runPdfs.map(({ doc }) => doc) }
          : {}),
        // D49cq: the registry is this host's, so the engine is handed the two
        // callbacks and nothing else. `origin` is depth 1: a run that arrived
        // from another session may not send one.
        ...(this.live === undefined
          ? {}
          : {
              sessions: {
                list: () => this.live!.list(),
                // D49cq (amended): the reply flag rides the send. Dropping it
                // would make a reply arrive as a fresh message, and the chain
                // could continue instead of ending where it must.
                send: async (to: string, text: string, options?: { reply?: boolean }) => {
                  const res = await this.live!.send(to, text, options);
                  // The model reads the tool result; the person reads this
                  // row, and it is the only place they can learn the outcome.
                  this.noteRelayOut(to, text, res, options?.reply === true);
                  return res;
                },
              },
            }),
        // D49cq (amended): where the task came from decides what the run may
        // send — a user run sends; a session run answers its sender once; a
        // reply run does not send at all. Core owns the rule; the host supplies
        // the sender, without which core offers no reply tool.
        ...(ctx.origin === 'session' || ctx.origin === 'reply'
          ? { origin: ctx.origin }
          : {}),
        ...(ctx.originFrom === undefined ? {} : { originFrom: ctx.originFrom }),
        approve: (req) => this.approve(req),
        // D49dk: what the model knows about this machine. Appended after the
        // body, so a project PLATO.md cannot delete it: a model that assumes
        // the wrong shell writes commands that cannot run.
        env: this.workerEnv(root),
        // D49dk: a path outside the project — read OR write — asks here, at the
        // moment the model tries. The host decides whether to ask; core only
        // offers.
        outsidePath: (req) => this.outsidePath(req),
        // D49iw (founder 2026-12-30): the two outside-project settings, off by
        // default and read per run so a toggle applies to the next run. With
        // the matching setting ON, core allows the path with no card; with it
        // OFF the card (read) or refusal (write) is unchanged and the refusal
        // names the setting, located "in Settings".
        readOutsideProject: this.outsideSetting('read'),
        writeOutsideProject: this.outsideSetting('write'),
        outsideReadHint: 'in Settings',
        outsideWriteHint: 'in Settings',
        // D49iw: the protected-files notice shows once per conversation; later
        // runs still seed the vault, silently.
        announceProtectedFiles: !this.protectedNoticeShown,
        getMode: () => this.mode,
        // D49cb: the model can ask; the user's card is what changes anything.
        requestMode: (req) => this.requestMode(req),
        bus,
        controller: this.controller,
        // D49bm (desktop): Esc and Pause also work while the closing answer is
        // streaming, so the run parks before that answer lands and Resume can
        // continue it. Off by default in core, so a run nobody pauses is
        // unchanged; the terminal sets the same flag (packages/cli/src/host.ts).
        pauseFinalAnswer: true,
        // D49hj: live review at the turn boundary, awaited before the next
        // worker turn so guidance is current when it arrives.
        ...(liveReviewers.length === 0
          ? {}
          : {
              turnReview: async (_completedTurn: number) => {
                await Promise.all(
                  liveReviewers.map((review) =>
                    review().catch(() => undefined),
                  ),
                );
              },
            }),
        // D49hi: the completion gate. Each philosopher reviews the final answer
        // against the working-tree diff and latest command output before done.
        // Observer hardening B (2026-12-26): the deterministic completion
        // checks run at EVERY final answer in EVERY mode, solo included; they
        // add no model call. Observers, when present, also see the flags.
        finalAnswerReview: async (answer: string) => {
          const flags = await runCompletionChecks(answer).catch(
            (): CompletionFlag[] => [],
          );
          if (finalReviewers.length === 0) return;
          await Promise.all(
            finalReviewers.map((review) =>
              review(answer, flags).catch(() => undefined),
            ),
          );
        },
        askUser: async (req) => {
          const answer = await this.askUser(req);
          return answer;
        },
        // D49aw: the repetition bound. It reaches the model first (a nudge in
        // the next turn) and only the user if that does not work.
        onStuckAsk: (req) => this.promptStuck(req),
        // D49ax: keep what every write replaced, so the user can put it back.
        // The loop files them under this run's id — that is what makes "undo
        // everything from this request" one action instead of a file list.
        ...(this.undoDir() ? { undoStore: { dir: this.undoDir()! } } : {}),
        // D49bb: a protected file is readable and its values are masked. The
        // vault is what holds those values for the session so a write can put
        // them back and every tool result can be scrubbed of them.
        secretVault: this.secretVault,
        // D49bc: a protected file Plato cannot mask is offered rather than
        // refused, when the file is text. The session memory of the answer lives
        // here, so the question is asked once per file.
        revealProtected: (rel) => this.revealProtected(rel),
        onStuckNudge: (note) => {
          // The user hears about it BEFORE the card, so the pause is never a
          // surprise. Pushed as well as sent, because this is part of the run's
          // story and a reload should keep it.
          this.push({ k: 'msg', cls: 'sys', who: 'Plato', text: note });
          this.send('notice', note);
        },
        provider: this.providerFor(conn, apiKey),
        model: ref,
        // 2026-12-18: carry the previous run's measured input count into this
        // run, so the ring's "last request" line is not blank on turn 1.
        ...(this.contextSnapshot?.lastInputTokens !== undefined
          ? { priorInputTokens: this.contextSnapshot.lastInputTokens }
          : {}),
        // D49t: what the connection reported about this model. Without it the
        // run assumes 8192 and summarises far too early.
        ...(advertised ? { advertised } : {}),
        ...(workerPrice === undefined ? {} : { price: workerPrice }),
        // D45a-3: project files (PLATO.md + AGENTS.md/CLAUDE.md) always join
        // the worker prompt when present — the includeProjectRules opt-out was
        // removed. D46: globalConfigDir feeds the ~/.plato/PLATO.md fallback.
        // D47e: no Academy worker role override — the doer's prompt is the same
        // in every mode (project PLATO.md > global PLATO.md > bundled default).
        globalConfigDir: this.homePlatoDir(),
        ...(parts && modelSupportsReasoning(parts.model)
          ? { reasoning: this.reasoningFor() }
          : {}),
        // D49g: the worker prompt and tool schemas are identical on every turn
        // of a run, so mark them cacheable. A no-op for OpenAI, which caches
        // implicitly; on Anthropic it is a straight input-cost saving.
        cache: true,
        ...(memoryRequest.history === undefined
          ? {}
          : { history: memoryRequest.history }),
        ...(memoryRequest.historyMessages === undefined
          ? {}
          : { historyMessages: memoryRequest.historyMessages }),
        ...(memoryRequest.requestOnlyMessages === undefined
          ? {}
          : { requestOnlyMessages: memoryRequest.requestOnlyMessages }),
        mcpServers,
        // D37: context compaction. Mode + threshold come from settings
        // (the header pill toggles mode; the slider sets threshold).
        compact: this.compactionState(),
        // D49p: web_fetch's domain lists. Enforced on every hop.
        // D49j: the reply appears as it is written. The loop hands us the text
        // SO FAR for this turn, so the preview is replaced rather than appended
        // and a retried turn cannot concatenate onto the text it abandoned.
        onTextDelta: (soFar) => {
          this.streamPreview = soFar;
          this.postStreamSoon();
        },
        onText: (t: string, working?: boolean) => {
          // D49j: a committed block is authoritative, so it SUPERSEDES the
          // preview instead of following it — keeping both would show the
          // turn's text twice.
          this.streamPreview = '';
          this.cancelStreamTimer();
          if (t.trim().length > 0) {
            if (working === true) {
              // D49je: working notes — the model's narration from a turn that
              // also calls tools (or a degenerate reply the loop stopped). It
              // is committed at once, before the turn's tool rows, as `cls:
              // 'work'`: the page folds it into the collapsed Working notes
              // block, and core's isMessageRow ignores it, so it never goes
              // back to the model as an assistant message.
              const text = this.replyBuffer + t;
              this.replyBuffer = '';
              this.push({ k: 'msg', cls: 'work', who: 'Plato', text });
              void this.panel.webview.postMessage({
                type: 'work',
                text,
                html: renderMarkdown(text),
                t: Date.now(),
              });
              return;
            }
            this.replyBuffer += t;
            // Host renders cumulative markdown once per turn (D25a).
            this.send('md', renderMarkdown(this.replyBuffer));
          }
        },
        onToolEvent: (e) => {
          if (e.phase === 'done') {
            toolsUsed += 1;
          }
          // D49av: what the editor knew about the file BEFORE this write. Taken
          // here, on the event immediately before the executor runs, so nothing
          // can move underneath it — the loop's own `requested` fires before the
          // user is even asked on the `ask` path, which could be a minute earlier.
          // One slot is enough: the loop runs a batch of tool calls strictly one
          // at a time, `allowed` then `done` per call, in order.
          if (e.phase === 'allowed' && isWriteTool(e.tool)) {
            this.pendingDiag = this.editorDiag.snapshot(root, e.tool, e.args);
          }
          // D49fg: how long the call took. `allowed` fires for every call the
          // loop goes on to run, immediately before it runs, and the loop runs
          // tools strictly one at a time — the fact the slot above already
          // relies on. A call that never reached `allowed` (denied, declined)
          // has no duration, and says so rather than borrowing the last one's.
          if (e.phase === 'allowed') this.toolStart = Date.now();
          const ended =
            e.phase === 'done' || e.phase === 'denied' || e.phase === 'declined';
          const ms = e.phase === 'done' && this.toolStart > 0
            ? Date.now() - this.toolStart
            : undefined;
          if (ended) this.toolStart = 0;
          // 2026-12-18: a new request clears any note left over from the last
          // call; the ended event takes the session-approval note that answered
          // it, so the live row and the reloaded row say the same thing.
          if (e.phase === 'requested') this.pendingApprovalNote = null;
          let approvalNote: string | undefined;
          if (ended && this.pendingApprovalNote !== null) {
            approvalNote = this.pendingApprovalNote;
            this.pendingApprovalNote = null;
          }
          // One computation for the wire and the record: the line the person
          // opens and the line a reload draws must name the same target.
          const digest = ended ? digestToolCall(e.tool, e.args) : undefined;
          void this.panel.webview.postMessage({
            type: 'tool',
            tool: e.tool,
            phase: e.phase,
            ok: e.ok,
            digest,
            ms,
            // D49as: the guard's reason. Without it the live log can say a call
            // was stopped but not which guard stopped it.
            reason: e.reason,
            ...(approvalNote !== undefined ? { approvalNote } : {}),
          });
          // D49as: 'refused' joins the persisted set. The guard's decisions are
          // part of what happened in the run, so a reload must not lose them —
          // and a run the user is watching must show them as they happen.
          if (
            e.phase === 'done' ||
            e.phase === 'denied' ||
            e.phase === 'declined' ||
            e.phase === 'refused'
          ) {
            this.push({
              k: 'tool',
              tool: e.tool,
              phase: e.phase,
              digest: digest,
              ok: e.ok,
              reason: e.reason,
              // D49fg: the duration travels with the row, so a reloaded chain
              // reports what the live one did instead of going quiet. Rows
              // written before this keep no `ms` and draw no time.
              ...(ms !== undefined ? { ms } : {}),
              ...(approvalNote !== undefined ? { approvalNote } : {}),
              ...(e.id !== undefined ? { callId: e.id } : {}),
              ...(e.excerpt !== undefined ? { excerpt: e.excerpt } : {}),
            });
          }
          // D49ah: the plan is shown as it is set, and recorded so a reload
          // rebuilds it. Parsed with the same reader the tool itself used, so a
          // list the panel draws is a list the runner accepted — never a
          // half-read one.
          // D49as: the newest list is ALSO kept here, so the run's closing line
          // can say when it ended against its own plan. The panel draws every
          // list as it was set; this holds what the run FINISHED with.
          if (e.tool === 'todo_write' && e.phase === 'done') {
            const parsed = parseTodos(e.args['todos']);
            if ('todos' in parsed) {
              lastPlan = parsed.todos;
              this.push({ k: 'todo', todos: parsed.todos });
              void this.panel.webview.postMessage({
                type: 'todo',
                todos: parsed.todos,
              });
            }
          }
        },
        // D49av: the editor's verdict on a file Plato just changed, appended to
        // the result so the model learns in the SAME turn that it broke
        // something. `collect` never throws and returns `undefined`-equivalent
        // states, so a window with no language server simply appends nothing.
        afterToolResult: async (e) => {
          const snap = this.pendingDiag;
          this.pendingDiag = null;
          if (snap === null) return undefined;
          const result = await this.editorDiag.collect(snap, e.signal);
          if (result.kind === 'not-analysed') {
            // D49cd: counted, not posted one file at a time. The run's record
            // line is emitted after the loop, where the count is known.
            for (const m of result.misses ?? []) {
              const entry =
                diagMisses.get(m.language) ?? { files: new Set<string>(), shown: false };
              entry.files.add(m.rel);
              entry.shown = entry.shown || m.shown;
              diagMisses.set(m.language, entry);
            }
          } else {
            // The notice is the RECORD: it says whether the editor was asked and
            // what it said. Without it, "the server found nothing" and "the server
            // was never reached" look identical in a transcript — and silence that
            // cannot be told from success is this codebase's oldest lesson.
            bus.emit({ type: 'notice', runId, text: describeDiagLook(result, snap) });
          }
          if (result.kind !== 'found') return undefined;
          const block = formatDiagnostics(result.diagnostics, { root });
          return block.length > 0 ? block : undefined;
        },
      });
      // D49iw: this conversation has had its first run, so the protected-files
      // notice is silent from the next one on.
      this.protectedNoticeShown = true;
      ended = result.reason;
      // D49cd: one line per language that was never checked, now that the count
      // is known. Emitted before the writer closes, so the run record holds it —
      // and still before `done`, so the UI shows it with the run it belongs to.
      for (const line of describeDiagMisses(diagMisses)) {
        bus.emit({ type: 'notice', runId, text: line });
      }
      // D49bo: kept on the host, because the queue's advance runs after this
      // method has returned and cannot see a local.
      this.lastRunEnd = ended;
      // D49j: a run cancelled mid-stream leaves text in the preview that never
      // reached a committed block. Fold it in before the reply is recorded.
      this.foldPreview();
      // 2026-12-19: persist the run's last in-run compaction before the final
      // reply row, so an end boundary places the summary ahead of that reply.
      const compactedNow = this.commitRunCompaction();
      if (this.replyBuffer.trim().length > 0) {
        this.push({
          k: 'msg',
          cls: 'bot',
          who: 'Plato',
          text: this.replyBuffer,
        });
        this.replyBuffer = '';
      }
      if (compactedNow) {
        this.repostTranscript();
      }
      // D49as: the run's own account of how it ended. `unfinishedPlanNote`
      // returns '' for a finished plan and for no plan at all, so this adds a
      // line only where one is earned.
      const endNotes: string[] = [];
      if (result.reason === 'cap') {
        endNotes.push('stopped early — output hit the token cap');
      } else if (result.reason === 'cancelled') {
        // The closing note speaks to the person, so it says what they did —
        // they stopped the run. `cancelled` is the RECORD's word for the same
        // event, and the record keeps it.
        endNotes.push('stopped');
      } else if (result.reason === 'stuck') {
        // D49aw: the sentence is written in core, so the closing line and the
        // record say the same thing — and it names what Plato was actually
        // doing, not "the same call repeated".
        endNotes.push(result.stuckNote ?? 'stopped — the run was repeating itself');
      }
      const unfinished = unfinishedPlanNote(lastPlan);
      if (unfinished !== '') endNotes.push(unfinished);
      // D49hf: let a check still in flight answer before the closing line and
      // the record are final (bounded, so a slow observer never hangs the UI).
      await this.settleObserverChecks(pendingObserverChecks);
      // D49ay: the run is over and nobody is waiting, so this is the other free
      // moment to age out transcripts.
      this.sweepTranscripts();
      // 2026-12-19: settle Plato Memory before the done line lands, so raw is
      // saved (or deleted by a queued switch) before anything can archive the
      // run. A held switch notice is posted right after the done line, so it
      // still reads as applying after this reply.
      const producedRaw =
        this.runMemoryMode === 'full'
          ? nextRawHistory(result.summary, result.conversation)
          : undefined;
      this.heldMemoryNotice = null;
      if (
        this.runMemoryMode === 'full' ||
        this.pendingMemoryMode !== null ||
        this.rawHistory !== undefined
      ) {
        await this.settleMemoryAfterRun(producedRaw, true);
      }
      const heldNotice = this.heldMemoryNotice;
      this.heldMemoryNotice = null;
      this.send('done', {
        note: endNotes.join(' · '),
        secs: Math.max(1, Math.round((Date.now() - started) / 1000)),
        tools: toolsUsed,
        // Copilot reports no usage; the provider estimates it, and the tilde
        // is the same fallback mark the CLI uses. Keyed providers stay exact.
        tok:
          (conn.kind === 'copilot' ? '~' : '') +
          fmtTokens(result.inputTokens + result.outputTokens),
        // D49ii: no price in the product UI. result.costUsd still goes into
        // the run record; the done row reads tokens only.
        obs:
          observers.length > 0
            ? `observer ${observers.reduce(
                (s, o) => s + o.agent.checks,
                0,
              )} checks · ${observers.reduce(
                (s, o) => s + o.agent.interventions,
                0,
              )} interventions${this.obsExtras(observers)}`
            : '',
      });
      if (heldNotice !== null) this.send('notice', heldNotice);
    } catch (e) {
      // D49j: drop the streaming preview. This path has never recorded a
      // partial reply (it reports the failure and stops), so the preview is not
      // folded in — but it must not linger as state the next run would inherit.
      // A user CANCELLED run does record its partial text: it returns normally
      // with `reason === 'cancelled'`, not through here.
      this.streamPreview = '';
      this.cancelStreamTimer();
      // D49d: report what actually failed. This used to be one fixed sentence
      // for a 401, a 429 and a dead socket alike, while the provider's own
      // message — built by the adapter and carried on the error — was discarded
      // here by a bare `catch {}`.
      // D49u: say WHERE the request went and WHICH model it named. A provider
      // error alone cannot distinguish "the key is wrong" from "Plato sent your
      // Anthropic selection to LiteLLM" — and that second case looks identical
      // from the outside. One line makes the mismatch self-evident instead of a
      // mystery.
      const wentTo =
        conn.kind === 'openai'
          ? `${conn.id} (${conn.baseUrl ?? 'https://api.openai.com/v1'})`
          : `${conn.id} (api.anthropic.com)`;
      // 2026-12-11 (Windows): a Copilot request has no endpoint of Plato's to
      // name — the provider's sentence already names GitHub Copilot and the
      // next step. The "Sent to ..." wrapper is for keyed endpoints only; it
      // put "api.anthropic.com" in front of a Copilot error.
      const text =
        conn.kind === 'copilot'
          ? describeError(e)
          : `Sent to ${wentTo} for model "${parts?.model ?? ref}".\n` +
            describeError(e);
      // 2026-12-11: the platform just told us this model cannot serve a run.
      // Record it per id@version so it is not offered again, and re-post.
      if (conn.kind === 'copilot') {
        const reason = copilotRefusalReason(describeError(e));
        const modelId = parts?.model;
        if (reason !== null && modelId !== undefined) {
          void (async () => {
            const models = await listCopilotModels().catch(() => []);
            const model = models.find((m) => m.id === modelId);
            if (model === undefined) return;
            const known = this.copilotKnown();
            known[copilotValidationKey(model.id, model.version)] = {
              ok: false,
              reason,
            };
            await this.saveCopilotKnown(known);
            void this.sendSettings();
          })();
        }
      }
      const compactedOnError = this.commitRunCompaction();
      this.send('error', text);
      this.push({ k: 'msg', cls: 'bot', who: 'Error', text });
      if (compactedOnError) {
        this.repostTranscript();
      }
      // 2026-12-19: a queued switch still applies after a failed run; previous
      // saved raw results are kept unless the switch is Full -> Short.
      await this.settleMemoryAfterRun(undefined);
    } finally {
      // D49bn: closing the panel is what stopped this run — whether the cancel
      // came from `dispose()` while it ran, or from the check above because the
      // panel went while the run was still being prepared. Written HERE, and
      // only here: a run still being prepared has no bus, and a notice emitted
      // before the first `run-started` is dropped for having no file to land in.
      if (this.disposed) {
        bus.emit({
          type: 'notice',
          runId,
          text: 'The chat panel closed, so the run stopped.',
        });
      }
      // D49bm: a pause that was asked for and never honoured. The loop only
      // stops at a safe point, and a turn that returns no tool calls ends the
      // run — so the request can simply run out of run. Without this line the
      // button read "Pausing...", the run ended, and nothing said why the pause
      // never landed. A cancel already narrates itself, so it is not repeated.
      if (this.pauseRequested && !this.pauseEverParked && ended !== 'cancelled') {
        // One notice, on the bus: the `notice` listener above both records and
        // sends it. The explicit `send` this used to make drew the line twice.
        bus.emit({
          type: 'notice',
          runId,
          text: 'The run finished before the pause took effect.',
        });
      }
      // A compaction that was somehow still pending at exit is committed here
      // too, so a cancelled or failed run never loses its summary.
      if (this.pendingCompaction !== null) {
        if (this.commitRunCompaction()) {
          this.repostTranscript();
        }
      }
      // 2026-12-19: an early return before the loop still honours a queued
      // Plato Memory switch, and no live full-mode measurement survives the run.
      if (this.pendingMemoryMode !== null) {
        await this.settleMemoryAfterRun(undefined, false);
      }
      this.heldMemoryNotice = null;
      this.runFullRetained = null;
      this.liveOverflow = null;
      const compactedThisRun = this.runCompacted;
      // The live peak is kept as the last-run figure; the ring itself stays the
      // retained memory carried to the next message.
      if (this.runPeak > 0 && this.contextSnapshot !== null) {
        this.contextSnapshot = {
          ...this.contextSnapshot,
          lastRunPeak: this.runPeak,
        };
        void this.persistContextSnapshot();
      }
      this.running = false;
      this.stopHeartbeatWatch();
      this.pendingApprovalNote = null;
      this.stateChanged();
      this.postContextSnapshot();
      this.postMemoryState();
      this.runMemoryMode = 'short';
      this.runTaskRow = undefined;
      this.runHistoryRows = undefined;
      this.runCompacted = false;
      // Box 2: the run's grants (and its pending card) go with the run; the
      // conversation-lifetime ones live in the store.
      this.currentSkillRuntime = null;
      // Box 3: the armed hooks went with the run too (B-3); the consent the
      // store remembers does not.
      this.currentHookRuntime = null;
      // D49aq: cleared with the run, so no later approval can report against a
      // run that has ended.
      this.runBus = null;
      // D49bj: and the id with it, so a mode switch between runs cannot be
      // filed against the run that just ended.
      this.currentRunId = '';
      // D44d: once idle, auto-fold the conversation tail on its cadence.
      await this.settleObserverChecks(pendingObserverChecks);
      if (compactedThisRun) {
        // Already compacted in-run: do not fold a second time for this run.
        this.scheduleIdleFold();
      } else {
        this.scheduleAutoFold(conn, apiKey, ref);
      }
      writer.close();
      for (const s of mcpServers) {
        s.stop();
      }
    }
  }

  /**
   * D49bo: start the head of the queue, if nothing is in the way.
   *
   * The single place the queue is drained, so "when does a queued message run?"
   * has one answer: when none is running, none is held, and the panel is open.
   */
  private advanceQueue(): void {
    // `runInFlight`, not `running`: a queued message may NOT start while a run is
    // still being prepared, or two runs share one controller and one webview.
    if (this.disposed || this.runInFlight || this.queueHeld) return;
    const next = this.queue.shift();
    if (next === undefined) return;
    this.postQueue();
    // D49cg: the host starts this run, so no `ask` set the page's run UI. Tell
    // it now, with the task, or Pause and Cancel stay hidden for the whole
    // queued run and the conversation loses the message that started it.
    //
    // Attachments (2026-11-30): the marker rides the same message, because the
    // page never saw this text in its own composer and cannot draw one itself.
    const row = this.push({ k: 'msg', cls: 'you', who: 'You', text: next.text });
    this.send('queue-run', next.text, {
      att: shownAttOf(next.attach, next.images, next.pdfs),
    });
    this.startRun(next.text, {
      attach: next.attach,
      selections: next.selections,
      images: next.images,
      pdfs: next.pdfs,
      row,
    });
  }

  /** The queue is host-authoritative; the view only draws what it is sent. */
  private postQueue(): void {
    void this.panel.webview.postMessage({
      type: 'queue',
      items: this.queue.map((q) => q.text),
      held: this.queueHeld,
    });
  }

  /**
   * D49aq: put on the record what happened to an ask.
   *
   * The loop's `approval-requested` is emitted BEFORE the host is consulted, so
   * it says an ask was RAISED and never that a card was DRAWN. Both session
   * memories here answer without drawing one, so a run can carry two
   * `approval-requested` entries while the user saw a single card — which is
   * what the field-test page's claim ("an `approval-requested` entry per card")
   * got wrong. This is the event that makes the count readable from the file.
   */
  private noteApproval(
    via: 'shown' | 'session-memory' | 'session-approval',
    req: ApprovalRequest,
  ): void {
    this.runBus?.emit({
      type: 'approval-card',
      runId: req.runId,
      tool: req.tool,
      via,
    });
  }

  private async approve(req: ApprovalRequest): Promise<boolean> {
    // 2026-12-18: an approve-all for this session already covers the call.
    // promptCard answers it without a card and records the session approval;
    // without this check the edit-mode branch below would also remember the
    // path for every new file, even though the user already chose every edit
    // for the session.
    if (this.sessionApprovals.has(this.approvalKey(req))) {
      return this.promptCard(req);
    }
    // D49ak: in `edit`, a write is approve-once-per-file-per-session. This is the
    // half of the old `edit` that survived the merge into it — it is what makes
    // the merged mode quieter than the old `act`, which asked on every single
    // write. A `shell` call is NOT cached here: it asks every time, with the
    // card's own "approve all for this session" as the way to widen it.
    //
    // The tool test and the path list both come from core. They used to be a
    // local pair here, and the local list missed `apply_patch` — see the comment
    // on `isWriteTool`. `paths` is empty for a malformed patch, which falls
    // through to the card without remembering anything.
    if (this.mode === 'edit' && isWriteTool(req.tool)) {
      const paths = writePathsOf(req.tool, req.args);
      if (paths.length > 0 && paths.every((p) => this.sessionWrites.has(p))) {
        this.noteApproval('session-memory', req);
        return true;
      }
      // The yes this card waits for is REMEMBERED for every path on it, so
      // the button must say that. It said "Allow once", promising one call
      // while granting a standing approval — the demo video shows the
      // contradiction. A malformed patch names no path and remembers nothing,
      // so it keeps the plain label.
      const once =
        paths.length === 1
          ? 'Allow this file'
          : paths.length > 1
            ? 'Allow these files'
            : undefined;
      const ok = await this.promptCard(req, once);
      if (ok) {
        // The answer may have been "Allow every edit this session": the key is
        // in sessionApprovals now. That choice already covers this call and
        // every later edit, so do not record the path or post the per-file
        // sentence under it.
        if (this.sessionApprovals.has(this.approvalKey(req))) {
          return true;
        }
        for (const p of paths) {
          this.sessionWrites.add(p);
        }
        // D49io: no notice follows the yes — the allowed card already says what
        // the answer means, and the paths are named on it.
      }
      return ok;
    }
    return this.promptCard(req);
  }

  /**
   * D49p: what a session approval is remembered against. For a tool that
   * contacts a host, that is the tool AND the host — an approval covers one
   * host, so "approve all" must not silently cover a different one reached
   * later by a redirect.
   */
  private approvalKey(req: ApprovalRequest): string {
    return req.host !== undefined && req.host.length > 0
      ? `${req.tool}:${req.host}`
      : req.tool;
  }

  /**
   * D49aw: put a stuck run to the user.
   *
   * This is the ONLY card `auto` will ever raise, and that is the point: `auto`
   * means "no card for every write", not "nobody is watching". The alternative
   * — stopping on its own — is silent, and a silent stop cannot be told apart
   * from a finished run. Cline and Roo both pause and ask here for the same
   * reason, and neither aborts.
   *
   * The row is written BEFORE the promise so a reload rebuilds the card: an
   * answer posted to a card the host is no longer waiting on is ignored, so an
   * old card left in the log is inert rather than dangerous.
   */
  private promptStuck(
    req: StuckRequest,
  ): Promise<{ action: 'continue' | 'stop'; guidance?: string }> {
    const card = stuckCard(req);
    this.push({ k: 'stuck-open', ...card });
    return new Promise((resolve) => {
      this.pendingStuck = resolve;
      // The card's own wording goes over the wire verbatim, so the live card and
      // a reloaded one cannot drift apart.
      void this.panel.webview.postMessage({ type: 'stuck', ...card });
    });
  }

  /**
   * D49bc: the owner's two protected-file lists, read and written from the panel.
   *
   * The store stays VS Code settings — the way the composer writes `plato.model`
   * — so the panel and a hand-edited settings.json cannot disagree, and a user
   * who prefers the editor keeps it. Global scope, like every other panel-written
   * setting: the entries are names and workspace-relative paths, and a workspace
   * override still wins for anyone who wants one.
   */
  private secretSetting(key: 'secrets.protect' | 'secrets.allow'): string[] {
    return readStringList(vscode.workspace.getConfiguration('plato'), key);
  }

  private async setSecretSetting(
    key: 'secrets.protect' | 'secrets.allow',
    values: string[],
  ): Promise<void> {
    await vscode.workspace
      .getConfiguration('plato')
      .update(key, values, vscode.ConfigurationTarget.Global);
    // `onDidChangeConfiguration` re-applies the policy to core; this redraws the
    // list. The row appearing IS the confirmation, so success adds no flash.
    void this.sendSettings();
  }

  /**
   * D49bc: may Plato show this protected file in full?
   *
   * The answer is remembered for the session, so the card is drawn ONCE per file
   * however many times a run reads it — the difference between a question and a
   * nuisance. Core decides whether the file is a candidate at all (opaque
   * content never gets here); this decides what the user said.
   */
  private async revealProtected(rel: string): Promise<boolean> {
    if (this.revealedPaths.has(rel)) return true;
    const ok = await this.promptReveal(rel);
    if (ok) this.revealedPaths.add(rel);
    return ok;
  }

  /**
   * D49dk: may Plato touch these paths, which are outside the project — read
   * or write?
   *
   * Three answers. "Allow once" approves this call and is forgotten — the next
   * call asks again. "Allow for this session" covers every outside path, read
   * or write, until the chat ends; a new chat asks again. "Deny" returns false
   * and core turns it into a normal result the model reads.
   */
  private async outsidePath(req: {
    paths: readonly string[];
    tool: string;
    kind: 'read' | 'write';
  }): Promise<boolean> {
    // EVERY path the call carries is named on the card: a call can carry
    // several, and an answer given while one path was shown would be a consent
    // the user could not have meant.
    const entries: Array<{ path: string; abs: string }> = [];
    for (const p of req.paths) {
      const raw = String(p);
      const abs = this.resolveLocalPath(raw);
      if (abs === null) return false;
      entries.push({ path: raw, abs });
    }
    if (entries.length === 0) return false;
    if (this.outsideSession) return true;
    const answer = await this.promptOutsidePath(req.kind, req.tool, entries);
    if (answer === 'session') this.outsideSession = true;
    return answer !== 'deny';
  }

  private promptOutsidePath(
    kind: 'read' | 'write',
    tool: string,
    entries: ReadonlyArray<{ path: string; abs: string }>,
  ): Promise<'once' | 'session' | 'deny'> {
    const card = outsidePathCard(kind, tool, entries);
    // In the log before the wait, so a reload rebuilds the card.
    this.push({ k: 'outside-open', ...card });
    return new Promise((resolve) => {
      this.pendingOutsideRead = resolve;
      void this.panel.webview.postMessage({ type: 'outside-read', ...card });
    });
  }

  private promptReveal(rel: string): Promise<boolean> {
    const card = revealCard(rel);
    // The row goes into the log BEFORE the promise, so a reload rebuilds the
    // card — an answer to a card the host is no longer waiting on is inert
    // rather than dangerous, the rule the undo and stuck cards both follow.
    this.push({ k: 'reveal-open', ...card });
    return new Promise((resolve) => {
      this.pendingReveal = resolve;
      void this.panel.webview.postMessage({ type: 'reveal', ...card });
    });
  }

  /**
   * `allowOnce` is what this call's own button says, when the answer outlives
   * the call (D49ak's per-file memory). Omitted, the view says "Allow once" —
   * which is exactly true for every card whose yes is forgotten.
   */
  private promptCard(req: ApprovalRequest, allowOnce?: string): Promise<boolean> {
    const key = this.approvalKey(req);
    // Check if this tool (and host) is already approved for this session
    if (this.sessionApprovals.has(key)) {
      // 2026-12-18: a session approval answers this call without a card. The
      // old notice repeated the same line under every auto-approved call; the
      // explanation now rides the call's own tool event as `approvalNote`
      // and shows behind the row's "?".
      this.pendingApprovalNote = approvalAllowedEarlier(req.tool, req.host);
      this.noteApproval('session-approval', req);
      return Promise.resolve(true);
    }
    // A real card is being drawn: nothing from an earlier auto-approval may
    // attach to this call.
    this.pendingApprovalNote = null;
    this.noteApproval('shown', req);

    // D49ba: the copy goes into the log row as well as the wire, so a reloaded
    // card is rebuilt with the same heading the user first read.
    const heading = approvalHeading(req.tool, req.args);
    const allowAll = approvalAllowAll(req.tool, req.host);
    const preview = req.preview ?? JSON.stringify(req.args).slice(0, 800);
    this.push({
      k: 'card-open',
      tool: req.tool,
      preview,
      heading,
      allowAll,
    });
    return new Promise((resolve) => {
      this.pendingApproval = resolve;
      // D49cg: kept so the answer, the session approval, or a cancel can write
      // the card's close next to its open. The pair is what makes a replay
      // show a spent card as spent.
      this.pendingApprovalCard = { heading, preview };
      void this.panel.webview.postMessage({
        type: 'approval',
        tool: req.tool,
        sessionKey: key,
        // D49ba: the copy is built in core, where it is unit-tested, and sent
        // ready to draw. The view used to compose it from `tool`, which is how
        // the card came to read "Approve apply_diff?".
        heading,
        allowAll,
        headingAllowed: approvalAnswered(heading, true),
        headingDenied: approvalAnswered(heading, false),
        headingSession: approvalAnsweredSession(heading),
        ...(allowOnce !== undefined ? { allowOnce } : {}),
        ...(req.host !== undefined ? { host: req.host } : {}),
        preview,
      });
      this.notifyAttention();
    });
  }
}

/**
 * D49cq: the window is going away. Every chat's panel normally disposes first
 * and closes its own session; this is the backstop for the ones that did not,
 * so the registry never keeps an address that cannot answer.
 */
export async function deactivate(): Promise<void> {
  await Promise.all([...liveSessions].map((live) => live.close()));
  liveSessions.clear();
}
