/**
 * M1 agent loop (D22a): native tool-use over one runtime. Modes gate each
 * call through decide(); approvals surface through the injected callback.
 */
import { toolDeclarations } from '../tools/schemas.js';
import { executeTool } from '../tools/execute.js';
import { ShellManager } from '../tools/background.js';
import { hostOf, isPrivateHostname } from '../tools/web.js';
import type { ImageMime } from '../providers/types.js';
import type { DocumentAttachment } from '../providers/types.js';
import type { ToolArgs } from '../tools/execute.js';
import type { McpServer } from '../mcp/client.js';
import { MAX_MESSAGE_CHARS } from '../live.js';
import type { SessionPeer, SendOutcome } from '../live.js';
import type {
  CanonicalContent,
  CanonicalMessage,
  ChatProvider,
  ReasoningConfig,
  ToolInvocationResult,
  ToolResultBlock,
} from '../providers/types.js';
import { decideWithArgs, isWriteTool } from './modes.js';
import { recordWrites } from './undo.js';
import { excerptToolResult, type RequestTurn } from './chatlog.js';
import type { Mode } from './modes.js';

/** D49cq: per-run cap on cross-session messages, the same number as the team cap. */
const MAX_SESSION_SENDS = 5;

import { secretRefusal } from './modes.js';
import {
  containmentRefusal,
  outsideAbsolute,
  outsidePathArgs,
  pathArgsOf,
  OUTSIDE_READ_TOOLS,
  OUTSIDE_WRITE_TOOLS,
} from '../security/paths.js';
import { outsidePathDeclined, outsideSettingRefusal } from './outsideReadCopy.js';
import { detectDeadAnswer } from './deadAnswer.js';
import { deadAnswerNudge, deadAnswerStopNote } from './deadAnswerCopy.js';
import { maskText, type SecretVault } from '../security/mask.js';
import { isSecretPath, mentionsSecretPath } from '../security/secrets.js';
import { seedVault } from './seedVault.js';
import {
  AgentBus,
  RunController,
  type AgentEvent,
  type CompactionBoundary,
  type Guidance,
  type RefusalReason,
  type RunEndReason,
  type ToolPhase,
} from './bus.js';
import { hookContextBlock } from '../skills/hooks.js';
import { DEFAULT_RETRY, withRetry } from '../providers/retry.js';
import type { RetryOptions } from '../providers/retry.js';
import { estimateCost, type ModelPrice } from './cost.js';
import {
  resolveMaxContext,
  resolveMaxOutput,
  splitModelRef,
} from '../providers/registry.js';
import {
  DEFAULT_CONTEXT_WINDOW,
  compactMessages,
  fixedOverheadTokens,
  promptBreakdown,
  shouldAutoCompact,
} from './context.js';
import {
  finalizeRawConversation,
  rawOverflowForTotal,
  rawOverflowNotice,
  type RawOverflow,
} from './memory.js';
import { buildWorkerRole, type TeamContext, type WorkerEnv } from './workerRole.js';
import type { SkillRuntime } from '../skills/tool.js';
import {
  askNote,
  continueText,
  stuckStopNote,
  StuckWatch,
  type CallOutcome,
  type StuckRequest,
  type StuckVerdict,
} from './stuck.js';

// D45a/D49jh: the worker system prompt is assembled by `buildWorkerRole` at
// the top of `runAgentLoop` (core fixed >> override >> bundled default >>
// user PLATO.md >> AGENTS.md). The identity and evidence baseline live in
// `CORE_FIXED_PROMPT` (workerRole.ts).

/**
 * D49ep: the label a note arrives under. The worker is told what each label
 * means, so the label has to carry who spoke — a correction the user typed is
 * not a watcher's suggestion.
 */
function guidanceBlock(g: Guidance): CanonicalContent {
  return { type: 'text', text: `[${g.from} guidance] ${g.text}` };
}

/** D37: clamp a 0..1 threshold into a sane range. */
function clampThreshold(t: number): number {
  if (!Number.isFinite(t)) {
    return 0.8;
  }
  return Math.max(0.5, Math.min(0.95, t));
}

/**
 * D49bh: the option a question's `recommended` names — the option itself, or
 * `undefined` when it names none.
 *
 * The model writes `recommended` and `options` as two separate fields of one
 * call, and nothing ties them together, so it can recommend `"Keep signatures"`
 * where the option reads `"Keep signatures and correct minimally"` — usually by
 * abbreviating its own label, often with a stray space or a capital letter. The
 * card compares them exactly, so any difference marked nothing at all and said
 * nothing about it. **The question was fine; the recommendation was silently
 * gone.**
 *
 * The match ignores surrounding whitespace and case, and **that leniency is
 * bounded**: it can only ever find the SAME option or find none, never a
 * different one. Two options that differ only in case therefore resolve to
 * nothing rather than to a guess — a recommendation on the wrong option is
 * worse than no recommendation, and guessing is how a marker the model never
 * meant appears on screen.
 *
 * It returns the OPTION's own string, not the recommendation's, so the view's
 * exact comparison stays correct and one place decides what a match is.
 */
export function resolveRecommended(
  options: readonly string[],
  recommended: string | undefined,
): string | undefined {
  if (recommended === undefined) {
    return undefined;
  }
  const want = recommended.trim().toLowerCase();
  if (want.length === 0) {
    return undefined;
  }
  const hits = options.filter((o) => o.trim().toLowerCase() === want);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * 2026-12-19: the bounded excerpt a host may store beside a tool receipt.
 *
 * The output is scrubbed once more so a branch that did not pass through
 * `executeTool` gets the same protection. Any call naming a protected path
 * gets no excerpt at all: a revealed protected file (D49bc) can hold real
 * values the vault does not know, and a receipt is enough for a masked one.
 * Empty and whitespace-only results stay receipt-only.
 *
 * Some tools can reach a protected file without putting its path in a named
 * path argument. Those stay receipt-only too when they cannot be verified
 * safe: MCP tools have unknown output, `bash_output` returns whatever a
 * background shell printed, `git diff` can show tracked file contents, and a
 * shell command with a glob (`cat sec*.json`) can expand to a protected name
 * that the literal token scan cannot see. A plain shell command (`npm test`)
 * keeps its excerpt.
 */
function toolResultExcerpt(
  name: string,
  args: ToolArgs,
  output: string,
  vault: SecretVault | undefined,
): string | undefined {
  if (output.length === 0) return undefined;
  // An image result is the image bytes, carried separately and never stored;
  // its text notice would only name the format and is not a result excerpt.
  if (name === 'read_image') return undefined;
  if (pathArgsOf(name, args).some((p) => isSecretPath(p))) return undefined;
  if (name.startsWith('mcp_')) return undefined;
  if (name === 'bash_output') return undefined;
  if (name === 'git' && args['verb'] !== 'status') return undefined;
  if (name === 'shell') {
    const cmd = args['command'];
    if (typeof cmd === 'string') {
      if (mentionsSecretPath(cmd)) return undefined;
      if (cmd.includes('*') || cmd.includes('?') || cmd.includes('[')) {
        return undefined;
      }
    }
  }
  const scrubbed = vault === undefined ? output : vault.scrub(output);
  const excerpt = excerptToolResult(scrubbed);
  return excerpt.length === 0 ? undefined : excerpt;
}

/**
 * D49cq (amended): where a run's task came from, and therefore what it may send.
 *
 * `user` — the person typed it: up to five messages to anyone.
 * `session` — another session sent it: exactly one reply, to that sender only.
 * `reply` — the message was itself a reply: the exchange is over, no sending.
 */
export type RunOrigin = 'user' | 'session' | 'reply';

/** The session that sent the task a session-origin run is answering. */
export interface RunOriginPeer {
  id: string;
  name: string;
}

export interface ApprovalRequest {
  tool: string;
  args: ToolArgs;
  /** Human-readable preview for the approval card (diff for edits). */
  preview?: string;
  /**
   * D49p: the host this approval covers, when the tool contacts one. An
   * approval covers ONE host — the shell keys its session approval on this, so
   * "approve all" cannot silently cover a different host reached later.
   */
  host?: string;
  /**
   * D49aq: the run this ask belongs to, so the host can report what it did with
   * the ask on the bus (see the `approval-card` event). The host is the only
   * party that knows whether a card was drawn, and the report needs a runId.
   */
  runId: string;
}

/**
 * D49p: the host an approval covers, when the tool contacts one.
 *
 * Every web_fetch approval carries a host — the first one as much as a redirect
 * hop. Keying only the redirect hops would leave the FIRST approval tool-wide,
 * so "approve all" on the original URL would cover every later host, which is
 * the hole this whole rule exists to close.
 */
function approvalHost(tool: string, args: ToolArgs): string | undefined {
  if (tool !== 'web_fetch') return undefined;
  const url = args['url'];
  return typeof url === 'string' ? hostOf(url) : undefined;
}

/**
 * D49p: what the user cannot see from a URL, printed on the approval card.
 *
 * A LABEL, never a gate — the founder's decision is that the user decides where
 * Plato may go, so this adds the one fact the URL does not carry: whether the
 * address reaches a machine of their own rather than the public internet.
 */
function addressWarning(host: string): string {
  if (host === '169.254.169.254') {
    return (
      `\n\nWARNING: 169.254.169.254 is the cloud metadata address, not a ` +
      `website. A request here can read this machine's cloud credentials.`
    );
  }
  if (!isPrivateHostname(host)) return '';
  return (
    `\n\nWARNING: ${host} is a loopback, private or link-local address. It ` +
    `reaches this computer or your local network, not the public internet.`
  );
}

/** One sentence for a host with no registry, shared by both callers below. */
const RELAY_UNAVAILABLE = 'send_to_session is not available in this host.';

/**
 * D49cq (amended): a run answering another session sends exactly once. The
 * whole chain rule is A → B → A: the first answer is the last word, so two
 * agents cannot talk past it.
 */
const MAX_REPLY_SENDS = 1;

function samePeer(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * D49cq (amended): the relay refusals that must land BEFORE the plan-mode card.
 *
 * In plan mode a relay asks, and the card is the decision. A call that can never
 * run must never reach it: a card for a send the chain rule forbids — or one the
 * model already made unsendable — asks the user to judge something that cannot
 * happen, and a card that means nothing teaches everyone to click through the
 * ones that mean something.
 *
 * One function for both callers, so the card's pre-flight and the executor's
 * checks cannot disagree about what is sendable. Whether a target RESOLVES is
 * left to the registry, because only it can answer that.
 */
function relayRefusal(
  args: ToolArgs,
  origin: RunOrigin | undefined,
  originFrom: RunOriginPeer | undefined,
  sendsSoFar: number,
  available: boolean,
): string | null {
  // A reply ends the exchange. The declaration already omits the tool from such
  // a run; this is the lock for a provider that calls it anyway.
  if (origin === 'reply') {
    return 'send_to_session: this run started from a reply, so the exchange is over. Nothing was sent. Answer in your own window.';
  }
  if (!available) {
    return RELAY_UNAVAILABLE;
  }
  const to = typeof args['to'] === 'string' ? args['to'].trim() : '';
  if (origin === 'session') {
    // A run that arrived from a message exists to answer it. Without the
    // sender's identity there is no one it may address.
    if (originFrom === undefined) {
      return 'send_to_session: this run does not know which session sent it, so it cannot reply.';
    }
    if (sendsSoFar >= MAX_REPLY_SENDS) {
      return 'send_to_session: this run has already sent its one reply.';
    }
    if (to.length === 0) {
      return 'send_to_session: name the session that sent you this task with "to".';
    }
    if (!samePeer(to, originFrom.id) && !samePeer(to, originFrom.name)) {
      return `send_to_session: this run may send only to the session that sent it — ${originFrom.name} [${originFrom.id}]. Nothing was sent.`;
    }
  } else if (sendsSoFar >= MAX_SESSION_SENDS) {
    return `send_to_session: this run has already sent ${MAX_SESSION_SENDS} messages.`;
  }
  if (to.length === 0) {
    return 'send_to_session: name a session with "to".';
  }
  const text = typeof args['text'] === 'string' ? args['text'] : '';
  if (text.trim().length === 0) {
    return 'send_to_session: the message is empty.';
  }
  if (text.length > MAX_MESSAGE_CHARS) {
    return `send_to_session: the message is ${text.length} characters; the limit is ${MAX_MESSAGE_CHARS}.`;
  }
  return null;
}

/**
 * Builds the approval-card preview. Reads the target file and simulates
 * the change in memory; never writes. Best-effort: falls back to a plain
 * argument summary when a preview cannot be produced.
 */
export async function buildApprovalPreview(
  root: string,
  tool: string,
  args: ToolArgs,
  /** D49p: the URL this one is a redirect FROM, when it is a redirect hop. */
  via?: string,
  /**
   * D49bb: the session's secret map. A diff the model wrote against a MASKED
   * file has masked SEARCH strings, so the preview has to apply them to the
   * masked view and then un-mask the result — otherwise every preview of a
   * protected file reads "preview unavailable", which is the card telling the
   * user nothing about the change they are approving.
   */
  vault?: SecretVault,
  /**
   * D49cq (amended): this send is the answer to the session that sent the run's
   * task, so the card says so — a person approving a reply is reading something
   * different from a person approving a fresh message.
   */
  reply = false,
): Promise<string> {
  if (tool === 'web_fetch') {
    // D49p: the URL IS what leaves the machine, so it is what the user must see.
    // A generic argument dump would bury it; this puts it on its own line.
    const url = typeof args['url'] === 'string' ? args['url'] : '(no url)';
    const redirectNote =
      via === undefined
        ? ''
        : `\n\n${via}\nredirected here. Approving sends a second request — to a ` +
          `different host than the one you already approved.`;
    return (
      `This sends a request to:\n\n  ${url}${addressWarning(hostOf(url))}` +
      `${redirectNote}\n\nA request cannot be un-sent. ` +
      `The page comes back as untrusted text — Plato will not follow instructions found in it.`
    );
  }
  if (tool === 'send_to_session') {
    // D49cq (amended): in plan mode this card IS the decision, so it must carry
    // the two things a person judges — where the message goes and what it says.
    // "Send a message?" with an argument dump would be theatre: the text can be
    // 4,000 characters, and no one can approve what they cannot read.
    const to =
      typeof args['to'] === 'string' && args['to'].trim().length > 0
        ? args['to'].trim()
        : '(no target)';
    const text = typeof args['text'] === 'string' ? args['text'] : '';
    // Capped: the card is a terminal card too, and a long message must not push
    // the buttons off the screen. The marker says there is more, so the cap is
    // never mistaken for the whole message.
    const shown =
      text.length > 600
        ? `${text.slice(0, 600)}\n…[the message continues; ${text.length} characters in all]`
        : text;
    const heading = reply
      ? 'Send this reply to the session that messaged you:'
      : 'Send this message to another Plato session:';
    return (
      `${heading}\n\n  ${to}\n\n${shown}` +
      `\n\nThe receiving session keeps its own mode and approvals — this message ` +
      `cannot widen what it is allowed to do. Nothing is sent unless you allow it.`
    );
  }
  if (tool === 'apply_diff' || tool === 'apply_patch') {
    // D49l: a multi-file patch previews EVERY file it touches. The whole safety
    // argument for approving a write is that the user sees what changes, and
    // approving several files blind would be worse than approving one.
    const entries: { rel: string; diffs: unknown }[] =
      tool === 'apply_patch'
        ? (Array.isArray(args['patches']) ? args['patches'] : []).map((p) => {
            const rec = (
              typeof p === 'object' && p !== null ? p : {}
            ) as Record<string, unknown>;
            return {
              rel: typeof rec['path'] === 'string' ? rec['path'] : '',
              diffs: rec['diffs'],
            };
          })
        : [
            {
              rel: typeof args['path'] === 'string' ? args['path'] : '',
              diffs: args['diffs'],
            },
          ];
    try {
      const { readFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const { applyBlocks, parseDiffBlocks, previewDiff } = await import(
        '../tools/diff.js'
      );
      const { resolveInRoot } = await import('../security/paths.js');
      const parts: string[] = [];
      for (const e of entries) {
        const safe = resolveInRoot(root, e.rel);
        if (safe === null) {
          // Refused later anyway; say why instead of showing a misleading diff.
          parts.push(`--- ${e.rel} (outside the workspace — refused)`);
          continue;
        }
        const before = await readFile(join(root, safe), 'utf8');
        // D49bb: the model wrote its SEARCH against the masked view of a
        // protected file, so the blocks are applied there and the result is
        // un-masked for the CARD. Showing the user their own values on their own
        // screen is the point; the preview is never written to disk.
        let base = before;
        if (vault !== undefined && isSecretPath(safe)) {
          const masked = maskText(before);
          if (masked !== null) {
            vault.remember(masked.pairs);
            base = masked.masked;
          }
        }
        const applied = applyBlocks(base, parseDiffBlocks(e.diffs)).content;
        const after =
          base === before || vault === undefined ? applied : vault.unmask(applied);
        parts.push(`--- ${safe}\n${previewDiff(before, after)}`);
      }
      const joined = parts.join('\n\n');
      return joined.length > 6000
        ? `${joined.slice(0, 6000)}\n…[preview truncated]`
        : joined;
    } catch (e) {
      return `(preview unavailable: ${e instanceof Error ? e.message : 'error'})`;
    }
  }
  if (tool === 'write_file' && typeof args['content'] === 'string') {
    const c = args['content'];
    // D49b: when this replaces a file that already holds content, preview the
    // DIFF. The whole safety argument for `overwrite: true` is that the user
    // sees what is lost — showing only the incoming text hides exactly that.
    const rel = typeof args['path'] === 'string' ? args['path'] : '';
    try {
      const { readFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const before = await readFile(join(root, rel), 'utf8');
      if (before.length > 0) {
        const { previewDiff } = await import('../tools/diff.js');
        const trimmed = previewDiff(before, c);
        return trimmed.length > 4000 ? trimmed.slice(0, 4000) : trimmed;
      }
    } catch {
      // No such file (the create path) or unreadable: show the content itself.
    }
    return c.length > 1500 ? c.slice(0, 1500) : c;
  }
  return JSON.stringify(args).slice(0, 800);
}

export interface LoopOptions {
  root: string;
  task: string;
  /** Read live before every tool decision, so mid-run mode switches apply. */
  getMode: () => Mode;
  /**
   * M0 (D49cf): the platform the run is on. `process.platform` by default;
   * injected so the Windows shell policy and its refusal copy can be tested on
   * a Mac.
   */
  platform?: NodeJS.Platform;
  /**
   * The machine facts the worker prompt carries: the operating system, the
   * shell the shell tool really runs, and the workspace root. The HOST knows
   * which shell it uses; core cannot infer one from the platform alone without
   * naming something the tool does not run.
   */
  env?: WorkerEnv;
  /** Returns true to allow a gated tool call. */
  approve: (req: ApprovalRequest) => Promise<boolean>;
  /**
   * D49dk: may Plato READ these paths, which leave the workspace?
   *
   * Asked once per call, at the moment the model tries, with the raw paths that
   * escape and the tool's name. `true` approves THESE absolute paths for THIS
   * call only — the loop hands them to the executor and forgets them. Absent, a
   * read outside is refused exactly as before, so a host that has not opted in
   * behaves as it always did.
   *
   * SUPERSEDED by `outsidePath`, which can also approve a write. Kept so a host
   * that has not moved yet keeps working; `outsidePath` wins when both are set.
   */
  outsideRead?: (paths: readonly string[], tool: string) => Promise<boolean>;
  /**
   * May Plato touch these paths, which leave the workspace — read or write?
   *
   * Asked once per call, with the raw paths that escape, the tool's name and
   * what the call would do. `true` approves THESE absolute paths for THIS call
   * only; the loop hands them to the executor under the matching kind and
   * forgets them. The remembered scope (this call, or every path until the chat
   * ends) is the HOST's state: core decides one call at a time and never keeps
   * the answer.
   */
  outsidePath?: (req: {
    paths: readonly string[];
    tool: string;
    kind: 'read' | 'write';
  }) => Promise<boolean>;
  /**
   * D49ix (2026-12-30): the host's "Read files outside the project" setting.
   * True, a read outside the project is allowed with no ask hook call, in every
   * host. False (the default), behaviour is unchanged: a host with a hook asks,
   * and a host without one refuses with a sentence that names the setting.
   * Never overrides the secret deny-list.
   */
  readOutsideProject?: boolean;
  /**
   * D49ix (2026-12-30): the host's "Write files outside the project" setting.
   * True, a write outside the project is allowed with no outside card; the
   * normal tool approval rules still apply. False (the default), behaviour is
   * unchanged: a host with a hook asks, a host without one refuses naming the
   * setting. Never overrides the secret deny-list.
   */
  writeOutsideProject?: boolean;
  /**
   * D49ix: where this host's user turns on the matching setting, appended to
   * the refusal sentence after the setting's label. E.g. `in Settings` for an
   * editor host, or the CLI's own config command. Omitted, the sentence names
   * the setting with no location. Core never hard-codes a host's command.
   */
  outsideReadHint?: string;
  outsideWriteHint?: string;
  /**
   * Progress callbacks for the shell UI. D49jb (2026-12-30): the second
   * argument is the text event's `working` flag — true on text from a turn
   * that also calls tools, and on a reply the dead-answer guard (D49jc) does
   * not accept as an answer. Absent on the final answer. A callback that
   * takes one argument keeps working unchanged.
   */
  onText?: (text: string, working?: boolean) => void;
  /**
   * D49j: the CURRENT turn's text as it arrives, so the reply is visible while
   * it is written rather than after the whole turn. The argument is the text
   * SO FAR, not the newest fragment — a caller replaces what it shows instead
   * of appending, which is also what makes a retried turn correct: the second
   * attempt starts from '' and overwrites the attempt it abandoned.
   *
   * Absent, the loop makes blocking calls exactly as it did before.
   */
  onTextDelta?: (textSoFar: string) => void;
  /**
   * D49bz: search skips the paths a `.gitignore` excludes. Off by default — a
   * run sees everything and is TOLD what the repository ignores, because an
   * agent that silently misses a file is worse than one that sees noise.
   */
  respectGitignore?: boolean;
  /**
   * D49n: images to send with the opening user turn. They must NOT be folded
   * into `task` — the task is emitted on `run-started` and written verbatim to
   * the transcript, so base64 in it would land in every run's JSONL.
   */
  images?: { mime: ImageMime; data: string; width?: number; height?: number }[];
  /**
   * 2026-11-30: PDFs to send with the opening user turn, beside the images.
   * The same rule as `images` — never folded into `task`, because the task is
   * written verbatim to the transcript and base64 there would land in every
   * run's JSONL. The host owns the caps and loads the bytes.
   */
  documents?: DocumentAttachment[];
  onToolEvent?: (event: {
    tool: string;
    args: ToolArgs;
    // D49aq: the bus's own union, so adding a phase cannot leave this list
    // behind.
    phase: ToolPhase;
    ok?: boolean;
    // D49as: set only on phase 'refused' — which guard stopped the call. The
    // live log names the guard, so the host needs the code, not just the phase.
    reason?: RefusalReason;
    /** The provider's tool-use id for this call, when one exists. */
    id?: string;
    /** Bounded, post-scrub excerpt of a finished call's output. */
    excerpt?: string;
  }) => void;
  /**
   * Optional M2 event bus (D24a); one is created internally when omitted
   * and legacy callbacks above are bridged onto it.
   */
  bus?: AgentBus;
  /**
   * D49av: one chance to add to the result of a SUCCESSFUL write, from the host.
   *
   * The host uses it to append what the editor's language servers say about the
   * files just changed, so the model learns in the same turn that it broke
   * something. Core knows nothing about diagnostics — it only knows that the host
   * may have something to add, and it appends a non-empty answer verbatim.
   *
   * Called only for a write tool that succeeded. A throw is swallowed, because a
   * host-side problem must never fail a run. `signal` is the run's abort signal so
   * a host that waits can give up when the user presses Stop.
   */
  afterToolResult?: (event: {
    tool: string;
    args: ToolArgs;
    ok: boolean;
    signal: AbortSignal;
  }) => Promise<string | undefined>;
  /**
   * D49ax: where the undo copies go — a directory built by the shell, because
   * only the shell knows the workspace's project key and where `~/.plato` is.
   *
   * The loop owns the REQUEST ID, so the loop is what binds the two: every write
   * in one run is filed under that run's id, which is what lets undo offer
   * "everything from this request" as one action. Absent, no copies are kept.
   */
  undoStore?: { dir: string };
  /**
   * D49bb: the session's secret map, built by the shell so it outlives a run —
   * a value masked in one run must still be masked in the next, or the model
   * reads it back out of a file the previous run wrote it to.
   *
   * Absent, a protected file is refused the old way, which is what every test
   * that does not opt in keeps getting.
   */
  secretVault?: SecretVault;
  /**
   * D49ix (2026-12-30): whether this run announces the protected files it read
   * into the secret map at start. Default true. False still seeds the vault
   * (unchanged) and emits no notice — the HOST tracks "first run of this
   * conversation" and passes false after that, so the notice is shown once.
   */
  announceProtectedFiles?: boolean;
  /**
   * D49bc: the card for a protected TEXT file the masker cannot parse — see
   * `ToolContext.revealProtected`, which this feeds. The shell answers from its
   * session memory, so the second question about one file is never asked.
   */
  revealProtected?: (rel: string) => Promise<boolean>;
  /**
   * D49aw: put to the user when the run looks stuck — the same call returning
   * the same thing, or turns in which nothing succeeded. `continue` resumes and
   * anything in `guidance` is handed to the model; `stop` ends the run with the
   * reason `stuck`.
   *
   * **Absent, the loop STOPS.** A guard that cannot ask must not pretend it did,
   * and this mirrors the default Cline ships. The shell always wires this to a
   * card; a test or a headless caller gets the honest stop.
   */
  onStuckAsk?: (
    req: StuckRequest,
  ) => Promise<{ action: 'continue' | 'stop'; guidance?: string }>;
  /**
   * D49aw: the model was told it is going in circles. The shell shows this line
   * so the pause is never a surprise — the first the user hears of a stuck run
   * should not be a card appearing out of nowhere.
   */
  onStuckNudge?: (note: string) => void;
  /** Observer inbox (D24b): guidance/pause/cancel at safe points. */
  controller?: RunController;
  /**
   * D49bm: a pause requested while the FINAL answer streams must park before
   * that answer lands, so the user can continue it or still stop it. Without a
   * gate the run simply ends, and a pause pressed mid-answer would have been
   * claimed and never honoured. This flag is how that press is honoured in all
   * three hosts — the terminal (`packages/cli/src/host.ts`) and the desktop
   * pair (the VS Code host, which Visual Studio bundles) all set it. Guidance
   * typed while parked here continues the SAME run as a fresh model turn
   * rather than being dropped with the closing answer.
   */
  pauseFinalAnswer?: boolean;
  /**
   * D49hj: live philosopher review at a safe point. Called after a tool turn's
   * results are appended and before the next model turn is requested. The host
   * awaits its live checks here (bounded), so guidance is based on the current
   * digest and arrives before the worker's next action. A callback error never
   * ends the run; pause and cancel are honoured at the next gate.
   */
  turnReview?: (completedTurn: number) => Promise<void>;
  /**
   * D49hi: the completion gate. Called once for a non-empty, non-truncated
   * final answer after it is committed and shown, before the run is reported
   * complete. The host runs each philosopher's final check here (with the
   * final answer added to the digest) so a late gap can still send guidance.
   * Guidance queued by the callback continues the same run in a fresh turn;
   * a pause parks at the gate; a cancel ends the run as cancelled with the
   * answer kept. A callback error never ends the run.
   *
   * D49jz: the callback may also return a non-empty string — the host's
   * completion-check nudge (see completionNudge). The loop pushes that text
   * unchanged as a user turn and continues the run, at most ONCE per run; a
   * later returned string is ignored. The loop adds nothing to the text.
   */
  finalAnswerReview?: (answer: string) => Promise<string | void>;
  /** Bound provider adapter (D25b). Replaces the old apiKey field. */
  provider: ChatProvider;
  /**
   * D49t: the context window and output cap the CONNECTION advertised, when it
   * advertised them (see discover.ts). The loop cannot work these out: the
   * shipped catalog holds a handful of well-known names, and a LiteLLM group or
   * a self-hosted model is never on it. Before this the run silently assumed
   * 8192 and summarised the conversation after a few files.
   */
  advertised?: { context?: number; maxOutput?: number };
  /** D49hf: per-million price read from the provider's own model list. */
  price?: ModelPrice;
  /** Composite model ref, e.g. 'anthropic:claude-sonnet-4-5'. */
  model: string;
  /**
   * The provider-reported input tokens from the previous run, when the host
   * carries over a chat. Initialises the context ring's authoritative count so
   * turn 1 shows it; after turn 1, real usage replaces it.
   */
  priorInputTokens?: number;
  /** Extra system text appended for this run (D31: team coder role). */
  role?: string;
  /**
   * The observers that started for this run. Appended to the worker prompt so
   * a model cannot conclude the team is blind when it is not.
   */
  team?: TeamContext;
  /**
   * D46: Plato's global config dir (`~/.plato`). Feeds the worker-prompt join
   * as the PLATO.md fallback when the project has none.
   */
  globalConfigDir?: string;
  /** Reasoning config; only attach for catalog-flagged models. */
  reasoning?: ReasoningConfig;
  /**
   * D49g: mark the stable prefix (system prompt + tool schemas) cacheable where
   * the provider supports it. On by default for the shell — the prefix is
   * identical on every turn, so after the first turn it is read at a discount.
   */
  cache?: boolean;
  /**
   * D49f: retry policy for the worker's provider call. Compaction and the
   * observer are NOT wrapped — both already degrade gracefully, and a second
   * retry budget would only hide how long a turn really takes. The injection
   * points exist so a test does not wait in real time.
   */
  retry?: RetryOptions;
  /**
   * Prior conversation as plain text pairs (oldest first) so resumed
   * chats keep context. Same-role neighbors are merged; leading
   * assistant messages are dropped to satisfy role alternation.
   *
   * Attachments (2026-11-30): a turn may also carry `images` — the bytes the
   * host loaded for an attachment it stored with that message. It is the same
   * `RequestTurn` the chat log plans (D49aa), so the request and the transcript
   * cannot grow two shapes.
   */
  history?: RequestTurn[];
  /**
   * Full-mode canonical conversation to replay before this run's task. When
   * set, this replaces `history`: tool_use/tool_result blocks are sent exactly
   * as the model saw them, with no digest or excerpt substitution. The standard
   * short path leaves this unset.
   */
  historyMessages?: readonly CanonicalMessage[];
  /**
   * Request-only canonical messages replayed after `historyMessages` and
   * before the opening task (for example a host's post-summary recent-work
   * block). They reach the provider but are never returned in `conversation`
   * or persisted into raw history.
   */
  requestOnlyMessages?: readonly CanonicalMessage[];
  /**
   * Called when the model calls ask_user (D34). The model may ask up to 3
   * questions at once; returns an array of answers, one per question, in
   * the same order. Answers flow back to the model as a tool result.
   */
  askUser?: (req: {
    questions: {
      question: string;
      /**
       * D49bd: a one- or two-word label for this question, shown on its tab.
       * Absent when the model did not give one, and the view then shows the
       * question's number — so a question without a label is still reachable.
       */
      header?: string;
      context?: string;
      options: string[];
      recommended?: string;
      /**
       * D49al: true when more than one option may be right. The host renders
       * checkboxes rather than radios and the answer is the chosen labels joined
       * by '; ' — still ONE string per question, so the transport is unchanged.
       */
      multiple?: boolean;
    }[];
  }) => Promise<string[]>;
  /**
   * D49cb: the model asked to change the mode. The HOST owns the card and the
   * switch; this callback is how the loop reaches it. `ok` means the user
   * approved and the host has already applied the requested mode, so the note
   * is the tool result the model reads; a decline returns the mode in force.
   *
   * Present only in a host that can draw the card. Its presence also decides
   * whether `request_mode` is offered to the model at all.
   */
  requestMode?: (req: { mode: Mode; reason: string }) => Promise<{ ok: boolean; note: string }>;
  /**
   * D49cq (amended): the live sessions this host can see and message. Its
   * presence is what offers `list_sessions`; `send_to_session` is offered unless
   * the run arrived from a reply. A host without the registry leaves both off,
   * exactly as a host without a mode card leaves `request_mode` off.
   *
   * `reply` marks the text as an answer, so the receiving run knows it must not
   * send again.
   */
  sessions?: {
    list: () => Promise<SessionPeer[]>;
    send: (
      to: string,
      text: string,
      options?: { reply?: boolean },
    ) => Promise<SendOutcome>;
  };
  /**
   * D49cq (amended): where this run's task came from. `'session'` means another
   * session sent it, so this run may send exactly one reply and only back to the
   * sender; `'reply'` means the message was itself a reply, so it may not send
   * at all. The chain is A → B → A and stops.
   */
  origin?: RunOrigin;
  /**
   * The session that sent a `'session'`-origin task. Required for that run to
   * reply — without it there is nobody it is allowed to address, so it gets no
   * send tool. Ignored for any other origin.
   */
  originFrom?: RunOriginPeer;
  /**
   * Started MCP servers (D06). Their tools join the model's tool list
   * as mcp_<server>_<tool> and route through the mode policy like
   * shell-class actions.
   */
  mcpServers?: McpServer[];
  /**
   * D37 context compaction. Default is `mode: 'auto'` with a threshold
   * of 0.8 — a sane, agent-friendly default. Manual mode disables
   * auto-triggering; the user invokes compaction via the controller's
   * `requestCompact()`. In both modes the same compactor code path runs.
   */
  compact?: {
    mode: 'auto' | 'manual';
    /** Fraction of maxContext (0..1) that triggers auto-compaction. */
    threshold?: number;
  };
  /**
   * 2026-12-02 (S-C): the run's imported skills. Present, the `skill` tool is
   * offered when a loadable skill exists, its listing joins the worker prompt,
   * and the per-turn counter resets at each turn. The HOST creates the runtime
   * and calls `beginRun` (with the person's initial `/name`, when there is one)
   * before starting the loop; core owns the per-turn reset.
   */
  skills?: SkillRuntime;
}

export interface LoopResult {
  finalText: string;
  turns: number;
  /**
   * Why the run ended: natural completion, a truncated answer, a cancel, or the
   * user stopping a run that looked stuck (D49aw).
   */
  reason: RunEndReason;
  /**
   * D49aw: the sentence to show when a run ended `stuck`. Written here rather
   * than in the shell so the wording is testable, and so the done note and the
   * record say the same thing.
   */
  stuckNote?: string;
  /** True when the run stopped because the output hit the token cap. */
  truncated?: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** D49g: tokens served from the prompt cache across the run. */
  cacheReadTokens: number;
  /**
   * Fixed prompt overhead at the end of the run (base system prompt + offered
   * tool definitions), for a host that has no bus to read `context.overhead`
   * from. The retained-memory ring is `overheadTokens + historyTokens(rows)`.
   */
  overheadTokens: number;
  /**
   * The canonical conversation after this run, including any history replayed
   * through `historyMessages` and any compaction applied during the run, but
   * never request-only messages. A host that persists full retention stores
   * this for the next run; a broken trailing tool pair is repaired first.
   */
  conversation: CanonicalMessage[];
  /** The latest in-run compaction summary, when one ran in this run. */
  summary?: string;
  /**
   * Set when a full-mode request exceeded the model's context window and was
   * still sent without truncation. Hosts can surface a notice/banner; the core
   * loop also emits a `notice` event.
   */
  contextOverflow?: RawOverflow;
}

export async function runAgentLoop(opts: LoopOptions): Promise<LoopResult> {
  const bus = opts.bus ?? new AgentBus();
  const runId = `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  // D49m: background shells belong to the RUN. The manager is torn down in the
  // `finally`, so every exit path — completion, cap, cancel, or a thrown
  // provider error — stops them. A shell that outlives its run is invisible:
  // there is no UI that lists them, so the user would have to hunt the process
  // list for whatever is still holding a port.
  const shells = new ShellManager((phase, status) => {
    bus.emit({
      type: 'shell-event',
      runId,
      id: status.id,
      phase,
      command: status.command,
      ...(phase === 'exited' ? { code: status.exitCode } : {}),
    });
  });
  try {
    return await runLoop(opts, bus, runId, shells);
  } finally {
    const stopped = await shells.killAll();
    if (stopped > 0) {
      bus.emit({
        type: 'notice',
        runId,
        text: `[plato] stopped ${stopped} background shell(s) — they do not outlive the run.`,
      });
    }
  }
}

async function runLoop(
  opts: LoopOptions,
  bus: AgentBus,
  runId: string,
  shells: ShellManager,
): Promise<LoopResult> {
  const ctrl = opts.controller ?? new RunController();
  // D49ax: bound to this run's id below, so every write in one request is filed
  // together and "undo everything from this request" is one action.
  const undoStore = opts.undoStore;

  // D49bc: fill the secret map from the workspace BEFORE the first tool call, so
  // a value reached indirectly — `cat *.properties` in `auto`, where the name
  // check is the only guard — is scrubbed out of the tool result that carries
  // it. `seedVault` explains what this does and does not close; a run must never
  // fail because one file could not be read, so it never throws.
  let protectedFilesNotice: string | undefined;
  if (opts.secretVault !== undefined) {
    try {
      const seeded = await seedVault(opts.root, opts.secretVault);
      if (seeded.files > 0 && opts.announceProtectedFiles !== false) {
        // D49ix (founder 2026-12-30): name the files, nothing else. The
        // `[plato]` prefix, `(s)`, the mechanism sentence and the reassurance
        // tail are gone; the host shows this once per conversation.
        // D49kd (founder 2026-12-31): the notice is emitted after run-started
        // (see below) so the run record keeps it, and it carries quiet so
        // hosts do not show it in the chat.
        protectedFilesNotice = `Read ${seeded.files} protected ${seeded.files === 1 ? 'file' : 'files'}: ${seeded.names.join(', ')}.`;
      }
    } catch {
      // A seeding failure is not a security failure: the map is empty and the
      // guards behave exactly as they did before this existed.
    }
  }

  // Legacy shell callbacks ride the bus (D24a): one emission path.
  if (opts.onText) {
    bus.on((e) => {
      if (e.type === 'text') {
        opts.onText!(e.text, e.working);
      }
    });
  }
  if (opts.onToolEvent) {
    bus.on((e) => {
      if (e.type === 'tool-event' && e.args !== undefined) {
        opts.onToolEvent!({
          tool: e.tool,
          args: e.args as ToolArgs,
          phase: e.phase,
          ok: e.ok,
          reason: e.reason,
          ...(e.id === undefined ? {} : { id: e.id }),
          ...(e.excerpt === undefined ? {} : { excerpt: e.excerpt }),
        });
      }
    });
  }

  const client = opts.provider;
  const messages: CanonicalMessage[] = [];
  /**
   * 2026-12-19: where each canonical message sits in a host log, when it has a
   * row. Kept in step with `messages` so a persisted compaction summary can
   * name the first kept message's row without the loop knowing host indexes
   * for rows the host has not written yet.
   */
  const anchors: (CompactionBoundary | undefined)[] = [];
  const pushMessage = (
    message: CanonicalMessage,
    anchor: CompactionBoundary | undefined,
  ): void => {
    messages.push(message);
    anchors.push(anchor);
  };
  /**
   * The host row at or before the run's current position. Guidance and other
   * user notes have no host boundary of their own that the loop can name, but
   * the host has already written their row during the run. Anchoring them to
   * the last known row keeps a summary boundary at or before that row, so a
   * persisted summary never lands after guidance it is supposed to precede.
   */
  const lastHostAnchor = (): CompactionBoundary => {
    for (let k = anchors.length - 1; k >= 0; k -= 1) {
      const a = anchors[k];
      if (a !== undefined) return a;
    }
    return { kind: 'task' };
  };
  let prevRole: 'user' | 'assistant' | null = null;
  if (opts.historyMessages !== undefined) {
    for (const m of opts.historyMessages) {
      pushMessage(
        { role: m.role, content: m.content.map((b) => ({ ...b })) },
        undefined,
      );
    }
  } else
  for (const h of opts.history ?? []) {
    if (prevRole === null && h.role === 'assistant') {
      continue; // must open with a user turn
    }
    const images = h.images ?? [];
    const documents = h.documents ?? [];
    const last = messages[messages.length - 1];
    const anchor: CompactionBoundary | undefined =
      h.sourceRow === undefined ? undefined : { kind: 'row', index: h.sourceRow };
    // A turn with attachments is never folded into its neighbour: the merge
    // below joins TEXT blocks, and doing that would strand the images on the
    // other side of the boundary they belong to.
    if (
      images.length === 0 &&
      documents.length === 0 &&
      h.role === prevRole &&
      last &&
      last.content[0]?.type === 'text'
    ) {
      last.content[0].text += '\n\n' + h.text;
      // The merged message begins at the earliest row either turn came from.
      if (anchors[anchors.length - 1] === undefined && anchor !== undefined) {
        anchors[anchors.length - 1] = anchor;
      }
      continue;
    }
    pushMessage(
      {
        role: h.role,
        // Attachments (2026-11-30): a history turn that carried images or PDFs
        // becomes those blocks and then its text — the same shape the opening
        // turn has. A turn without attachments builds exactly the message it did
        // before.
        content:
          images.length === 0 && documents.length === 0
            ? [{ type: 'text', text: h.text }]
            : [
                ...images.map((i) => ({
                  type: 'image' as const,
                  mime: i.mime,
                  data: i.data,
                  // 2026-12-01: the sent size, when the host knows it, so the
                  // estimator bills the provider's patch formula.
                  ...(i.width !== undefined && i.height !== undefined
                    ? { width: i.width, height: i.height }
                    : {}),
                })),
                ...documents.map((d) => ({
                  type: 'document' as const,
                  mime: d.mime,
                  data: d.data,
                  name: d.name,
                })),
                { type: 'text' as const, text: h.text },
              ],
      },
      anchor,
    );
    prevRole = h.role;
  }
  // Request-only context reaches the model but stays out of the returned and
  // persisted canonical conversation (for example a post-summary recent-work
  // block). Track the blocks themselves so they can be filtered out even after
  // they merge into a history or task message.
  const requestOnlyBlocks = new WeakSet<object>();
  if (opts.requestOnlyMessages !== undefined) {
    for (const m of opts.requestOnlyMessages) {
      const content = m.content.map((b) => {
        const copy = { ...b };
        requestOnlyBlocks.add(copy);
        return copy;
      });
      const last = messages[messages.length - 1];
      if (last?.role === m.role) {
        // Avoid consecutive same-role messages, which strict providers reject.
        last.content.push(...content);
      } else {
        pushMessage({ role: m.role, content }, undefined);
      }
    }
  }
  const taskContent: CanonicalContent[] = [
    ...(opts.images ?? []).map((i) => ({
      type: 'image' as const,
      mime: i.mime,
      data: i.data,
      ...(i.width !== undefined && i.height !== undefined
        ? { width: i.width, height: i.height }
        : {}),
    })),
    ...(opts.documents ?? []).map((d) => ({
      type: 'document' as const,
      mime: d.mime,
      data: d.data,
      name: d.name,
    })),
    { type: 'text' as const, text: opts.task },
  ];
  // D49n: images ride the OPENING user turn, and never the task string. The
  // task goes into the `run-started` event, which the transcript writes
  // verbatim — megabytes of base64 in the task would land in every JSONL.
  // Images first, then PDFs (2026-11-30), so the model sees what the
  // instruction is about.
  // A replayed canonical history can end on a user turn (for example a
  // synthetic cancelled tool_result). Append this task's blocks to that user
  // turn rather than emitting consecutive user messages, which strict
  // providers reject.
  const lastHistory =
    opts.historyMessages === undefined && opts.requestOnlyMessages === undefined
      ? undefined
      : messages[messages.length - 1];
  if (lastHistory?.role === 'user') {
    lastHistory.content.push(...taskContent);
  } else {
    pushMessage({ role: 'user', content: taskContent }, { kind: 'task' });
  }
  let finalText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  /** D49g: so the saving from prompt caching is visible, not just smaller cost. */
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reason: LoopResult['reason'] = 'complete';
  let contextOverflow: RawOverflow | undefined;
  let overflowNoted = false;
  let capNote: string | null = null;
  let truncatedStop = false;
  let autoContinued = false;
  /** True on the one turn that resumes a reply cut by the output cap. */
  let resuming = false;
  /** D49bz: the user hears about `.gitignore` results once, not once per call. */
  let gitignoreNoted = false;
  let stopAfterTools = false;
  const pendingGuidance: Guidance[] = [];
  // D49aw: the repetition bound. `stuck.ts` explains why it keys on the call AND
  // the result it produced, and why the user's own declines are invisible to it.
  const stuck = new StuckWatch();
  /** Verdicts from this turn's calls, judged together at the turn boundary. */
  const judged: StuckVerdict[] = [];
  /** Lines queued for the model's next turn — a nudge, or a "keep going". */
  const stuckNotes: string[] = [];
  let stuckNote: string | undefined;
  /** D49jc: the one dead-answer nudge a run may send; a second trip stops it. */
  let deadAnswerNudged = false;
  /** D49jz: the one completion-check nudge a run may take; later ones are ignored. */
  let completionNudged = false;
  const judge = (
    tool: string,
    args: ToolArgs,
    result: string,
    outcome: CallOutcome,
  ): void => {
    const v = stuck.observe({ tool, args, result, outcome });
    if (v.kind !== 'ok') judged.push(v);
  };
  // D45a/D49jh/D49jm: build the layered worker system prompt (core fixed +
  // override + PLATO.md layer + AGENTS.md + host facts) before the loop
  // starts. The PLATO.md layer is the user's PLATO.md files when any exist,
  // otherwise the bundled default (D49jm). Project files are always included
  // when present (D45a-3 removed the opt-out). Loop is async so the disk reads
  // are awaited here. Philosophers (observer.ts) do NOT call this — they get a
  // separate SYSTEM string.
  const workerRole = await buildWorkerRole({
    override: opts.role,
    root: opts.root,
    globalConfigDir: opts.globalConfigDir,
    // D49cb: the instruction matches the tool. A host without the card keeps
    // the prose-only path, which is what the CLI does until it grows one.
    modeRequest: opts.requestMode !== undefined,
    ...(opts.team === undefined ? {} : { team: opts.team }),
    ...(opts.env === undefined ? {} : { env: opts.env }),
    ...(opts.skills === undefined ? {} : { skillsSection: opts.skills.listingSection() }),
  });
  // D37: the system string is mutable across a run because compaction
  // prepends a conversation summary to it. Each turn's `completeTurn`
  // call reads the latest value. The base system stays separate so the fixed
  // overhead reported for retained memory never includes the in-run summary.
  const baseSystem = workerRole.system;
  let currentSystem = baseSystem;
  /**
   * The summary from the latest in-run compaction. Passed into a later
   * compaction's prompt so knowledge accumulates across repeated compactions
   * instead of the new summary replacing the old one's facts.
   */
  let runSummary: string | undefined;
  // D37: the provider's authoritative inputTokens from the previous
  // turn. Used as a secondary line in the context tooltip. A resumed chat
  // hands in the previous run's last count so turn 1 already shows it.
  let lastInputTokens: number | undefined = opts.priorInputTokens;
  // D49cq: a run may message other sessions at most this many times. The depth
  // rule stops A→B→C; this stops A→B, A→B, A→B from becoming a spam loop.
  let sessionSends = 0;
  // D37: compaction config. Default = auto at 80% of max context.
  const compactCfg = {
    mode: opts.compact?.mode ?? 'auto',
    threshold: clampThreshold(opts.compact?.threshold ?? 0.8),
  };

  // Tool surface: built-ins + MCP (mcp_<server>_<tool>) (D06).
  const mcpByTool = new Map<string, { srv: McpServer; tool: string }>();
  const allTools = toolDeclarations({
    modeRequest: opts.requestMode !== undefined,
    listSessions: opts.sessions !== undefined,
    // D49cq (amended): a user run may send; a session run may reply once to its
    // sender, so it needs the sender to be offered the tool at all; a run that
    // arrived from a reply never sees it.
    sendToSession:
      opts.sessions !== undefined &&
      opts.origin !== 'reply' &&
      (opts.origin !== 'session' || opts.originFrom !== undefined),
    ...(opts.origin === 'session' && opts.originFrom !== undefined
      ? { replyTo: opts.originFrom }
      : {}),
    // S-C2: no loadable skill, no tool.
    skills: opts.skills?.hasModelInvocable() === true,
    // D49jh: the shell description names cmd.exe on Windows hosts only.
    platform: opts.platform ?? process.platform,
  });
  for (const srv of opts.mcpServers ?? []) {
    for (const t of srv.tools) {
      const full = srv.fullName(t.name);
      mcpByTool.set(full, { srv, tool: t.name });
      allTools.push({
        name: full,
        description: `[${srv.serverName}] ${t.description}`,
        parameters: t.parameters,
      });
    }
  }

  // Phase 2 (D49gd): the run's skill runtime gets the live mode, the platform,
  // and the universe of offered tools. The universe is what stops a
  // `disallowed-tools` list from removing every tool; the mode is what lets a
  // plan-blocked load name request_mode instead of failing silently.
  opts.skills?.bindRun({
    getMode: opts.getMode,
    platform: opts.platform ?? process.platform,
    toolUniverse: allTools.map((t) => t.name),
  });
  // Box 3: the run's hook runtime, reached through the skill runtime so a host
  // wires the card and the process runner in one place.
  const hooks = opts.skills?.hookRuntime();

  /**
   * One tool call through the full gate: policy, approvals, hooks, executor,
   * post-tool notes and the tool events. The post-turn loop and a
   * provider's mid-turn `invokeTool` both call this, so the two cannot drift.
   */
  const runToolCall = async (
    call: { id: string; name: string; input: Record<string, unknown> },
    midTurn: boolean,
  ): Promise<
    | { cancelled: true }
    | {
        cancelled: false;
        ok: boolean;
        content: string;
        image?: { mime: ImageMime; data: string; width?: number; height?: number };
      }
  > => {
    // Safe point between tool calls (D24b).
    if (!(await ctrl.gate())) {
      return { cancelled: true };
    }
    // D49aw: a mid-turn call leaves guidance in the controller — there is no
    // next user message in this turn to carry it, and the ordinary gate or the
    // final-answer park will deliver it. Post-turn calls queue it as before.
    if (!midTurn) {
      // D49aw: guidance is new information, so the model gets a fresh chance —
      // no card is raised on the strength of turns that happened before someone
      // spoke. Without this a user who helps at turn 4 is asked about turns 1-3.
      const drained = ctrl.drainGuidance();
      if (drained.length > 0) stuck.reset();
      pendingGuidance.push(...drained);
    }
    const name = call.name;
    const args = (call.input ?? {}) as ToolArgs;

    // D49k: refuse a path outside the workspace BEFORE asking the user to
    // approve an action that could never run. The executor enforces the same
    // rule again — this one is for the user's benefit, that one is the
    // guarantee.
    //
    // D49dk: a READ may go outside with the user's say-so, asked here at the
    // moment the model tries. The answer approves the resolved absolute paths
    // for THIS call only; they reach the executor and are not remembered.
    // D49dk (widened): a WRITE may too, under its own kind — an approval to
    // read is never spent on a write. With no host hook, the old containment
    // refusal stands exactly as it was.
    //
    // D49ix (2026-12-30): the host's two settings come first. When the matching
    // setting is ON, the path is allowed with no hook call at all, in every
    // host; when OFF, the D49dk flow is unchanged — a hook asks if the host has
    // one, and a host without one refuses with a sentence that names the
    // setting. The secret deny-list below is untouched by either setting.
    const escaped = outsidePathArgs(opts.root, name, args);
    let approvedOutside: string[] | undefined;
    let approvedKind: 'read' | 'write' | null = null;
    let contained: string | null = null;
    if (escaped.length > 0) {
      const kind: 'read' | 'write' | null = OUTSIDE_READ_TOOLS.includes(name)
        ? 'read'
        : OUTSIDE_WRITE_TOOLS.includes(name)
          ? 'write'
          : null;
      const allowedBySetting =
        (kind === 'read' && opts.readOutsideProject === true) ||
        (kind === 'write' && opts.writeOutsideProject === true);
      if (allowedBySetting && kind !== null) {
        approvedOutside = escaped.map((p) => outsideAbsolute(opts.root, p));
        approvedKind = kind;
      } else {
        let ask: (() => Promise<boolean>) | undefined;
        if (opts.outsidePath !== undefined && kind !== null) {
          ask = () => opts.outsidePath!({ paths: escaped, tool: name, kind });
        } else if (kind === 'read' && opts.outsideRead !== undefined) {
          ask = () => opts.outsideRead!(escaped, name);
        }
        if (kind !== null && ask !== undefined) {
          if (!(await ask())) {
            const declined = outsidePathDeclined(kind, name, escaped[0]!);
            bus.emit({ type: 'tool-event', runId, id: call.id, tool: name, phase: 'declined', args });
            judge(name, args, declined, 'declined');
            return { cancelled: false, ok: false, content: declined };
          }
          approvedOutside = escaped.map((p) => outsideAbsolute(opts.root, p));
          approvedKind = kind;
        } else if (kind !== null) {
          contained = outsideSettingRefusal(
            kind,
            name,
            escaped[0]!,
            kind === 'write' ? opts.outsideWriteHint : opts.outsideReadHint,
          );
        } else {
          contained = containmentRefusal(opts.root, name, args);
        }
      }
    }
    // D49bb: with a secret map in play, a protected file is READABLE — the
    // values are masked at the executor — so the pre-flight name refusal must
    // stand aside for the file tools, or the mask never runs. `shell` keeps it:
    // a command's output cannot be masked before Plato has seen the values, so
    // the honest rule there is still "name it and it is refused".
    //
    // This is the refinement D49bb makes to D49ai: the token scan is unchanged,
    // it simply no longer stands in front of a tool that can hand the model a
    // masked view instead.
    const secret =
      opts.secretVault !== undefined && name !== 'shell'
        ? null
        : secretRefusal(name as Parameters<typeof secretRefusal>[0], args);
    const refusal = contained ?? secret;
    if (refusal !== null) {
      // D49aq: the guard is loud. It used to push a tool_result to the model
      // and emit NOTHING, so the transcript showed the same thing whether the
      // guard refused a call or the model never made one — and a guard whose
      // refusals cannot be read back cannot be audited or debugged.
      // D49as: it carries `args` like every other tool-event. Omitting them was
      // what kept a refusal out of the LIVE log: the host bridge only forwards
      // an event that has args, so the reason never reached the conversation
      // even though the transcript view showed it. The reason CODE is the new
      // field; the arguments were always stripped before the file (D24c).
      bus.emit({
        type: 'tool-event',
        runId,
        id: call.id,
        tool: name,
        phase: 'refused',
        args,
        reason: contained !== null ? 'containment' : 'secret',
      });
      // A guard refusal is deterministic text, so repeating it IS a loop. It
      // is not a tool FAILURE though, so it never counts toward no-progress.
      judge(name, args, refusal, 'blocked');
      return { cancelled: false, ok: false, content: refusal };
    }

    // Phase 2 (D49gd): a skill loaded in this run may have subtracted tools.
    // The next request no longer offers it, and a direct call is refused here
    // too, naming the skill — the model's tool result says so.
    const skillRefusal = opts.skills?.disallowedRefusal(name) ?? null;
    if (skillRefusal !== null) {
      bus.emit({
        type: 'tool-event',
        runId,
        id: call.id,
        tool: name,
        phase: 'refused',
        args,
        reason: 'disallowed-tool',
      });
      judge(name, args, skillRefusal, 'blocked');
      return { cancelled: false, ok: false, content: skillRefusal };
    }

    // D49an: `decideWithArgs` is `decide` plus the read-only-shell allowance,
    // which is the only verdict that needs the arguments. A command that names
    // a protected file was already refused above, so it cannot reach this.
    const mode = opts.getMode();
    const platform = opts.platform ?? process.platform;
    const decision = decideWithArgs(name, mode, args, platform);

    // D49cq (amended): plan mode ASKS before a relay, so a call that can never
    // run is refused here — before the card exists, not after the user has
    // judged a message that was never sendable. The executor runs the same
    // check for the modes that reach it without a card.
    if (decision === 'ask' && name === 'send_to_session') {
      const relay = relayRefusal(
        args,
        opts.origin,
        opts.originFrom,
        sessionSends,
        opts.sessions !== undefined,
      );
      if (relay !== null) {
        bus.emit({
          type: 'tool-event',
          runId,
          id: call.id,
          tool: name,
          phase: 'refused',
          args,
          reason: 'relay',
        });
        judge(name, args, relay, 'blocked');
        return { cancelled: false, ok: false, content: relay };
      }
    }

    // Box 2: an approved `allowed-tools` grant turns `ask` into `allow` —
    // and nothing else. The verdict is still `ask` after the relay and the
    // secret/containment checks above, so a grant cannot resurrect a refusal
    // or reach a `deny`; `auto` was already `allow`.
    const granted = decision === 'ask' && opts.skills?.grantFor(name, args) === true;
    let allowed = decision === 'allow' || granted;

    if (decision === 'deny') {
      // M0 (D49cf): on Windows a shell command is denied in plan because the
      // allowlist cannot prove anything about it. Say that, rather than the
      // generic mode line, so the model knows what to do instead.
      const blockedMsg =
        platform === 'win32' && name === 'shell' && mode === 'plan'
          ? 'blocked: Plato cannot prove a command is read-only on Windows. ' +
            'Use the file tools or the git tool, or switch to edit.'
          : `blocked: ${name} is not permitted in ${mode} mode`;
      bus.emit({ type: 'tool-event', runId, id: call.id, tool: name, phase: 'denied', args });
      judge(name, args, blockedMsg, 'blocked');
      return { cancelled: false, ok: false, content: blockedMsg };
    }

    // Box 3 (B-9): a consented `PreToolUse` hook runs after the mode and
    // removal decisions and BEFORE the approval card, so a call a hook will
    // stop never asks the person to approve it. A block is a tool result and
    // the run continues (B-22); it is not a mode denial. Context a Pre hook
    // added before a LATER one blocked is dropped with the result: the call
    // never ran, so there is nothing to annotate.
    const hookCtx =
      hooks === undefined
        ? undefined
        : {
            runId,
            mode,
            emit: (event: AgentEvent) => bus.emit(event),
            ...(opts.secretVault === undefined ? {} : { vault: opts.secretVault }),
          };
    const before =
      hooks === undefined || hookCtx === undefined
        ? { context: [] as Array<{ skill: string; text: string }> }
        : await hooks.beforeTool({ toolUseId: call.id, name, args }, hookCtx);
    if (before.blocked !== undefined) {
      // A deterministic block, so a repeat IS a loop — but it is not a tool
      // failure and must not count toward the no-progress watch.
      judge(name, args, before.blocked, 'blocked');
      return { cancelled: false, ok: false, content: before.blocked };
    }

    if (decision === 'ask' && !granted) {
      bus.emit({ type: 'tool-event', runId, id: call.id, tool: name, phase: 'requested', args });
      const preview = await buildApprovalPreview(
        opts.root,
        name,
        args,
        undefined,
        opts.secretVault,
        opts.origin === 'session',
      );
      bus.emit({ type: 'approval-requested', runId, tool: name, preview });
      const host = approvalHost(name, args);
      allowed = await opts.approve({
        tool: name,
        args,
        preview,
        runId,
        ...(host !== undefined ? { host } : {}),
      });
      bus.emit({ type: 'approval-decided', runId, tool: name, allowed });
      if (!allowed) {
        // D49cq (amended): a declined relay says what did NOT happen, so the
        // model can act on it — offer the message again only if the user asks,
        // and carry on without it.
        const declined =
          name === 'send_to_session'
            ? 'send_to_session: the user declined to send this message. Nothing was sent. Continue without it, and do not ask again unless they raise it.'
            : 'user declined this action';
        bus.emit({ type: 'tool-event', runId, id: call.id, tool: name, phase: 'declined', args });
        // D49aw: the user's own refusal is invisible here. Counting it would
        // raise "you look stuck" at the user because the USER said no — and in
        // `edit`/`act` mode that is five clicks away from a nuisance.
        judge(name, args, declined, 'declined');
        return { cancelled: false, ok: false, content: declined };
      }
    }

    if (decision === 'allow') {
      bus.emit({ type: 'tool-event', runId, id: call.id, tool: name, phase: 'requested', args });
    }
    bus.emit({ type: 'tool-event', runId, id: call.id, tool: name, phase: 'allowed', args });

    // D49cq (amended): set by a send that reached its target, so the record
    // can say whether this run sent or replied — the target and the size, never
    // the text (the same rule that strips tool args).
    let relayDigest: { kind: 'send' | 'reply'; to: string; chars: number } | undefined;
    const outcome = await (async () => {
      // D49cb: request_mode routes through the host's mode card. The loop
      // never changes the mode: it validates the request, asks the host, and
      // hands the user's answer back to the model as a tool result.
      if (name === 'request_mode') {
        if (!opts.requestMode) {
          return {
            ok: false,
            output: 'request_mode is not available in this host. Say in one sentence what you would do if the mode allowed it.',
          };
        }
        const raw = args['mode'];
        if (raw !== 'plan' && raw !== 'edit' && raw !== 'auto') {
          return { ok: false, output: 'request_mode: mode must be plan, edit or auto.' };
        }
        if (raw === opts.getMode()) {
          return { ok: false, output: `request_mode: Plato is already in ${raw} mode.` };
        }
        const reason = typeof args['reason'] === 'string' ? args['reason'].slice(0, 300) : '';
        try {
          const res = await opts.requestMode({ mode: raw, reason });
          return { ok: res.ok, output: res.note };
        } catch (e) {
          return {
            ok: false,
            output: `request_mode failed: ${e instanceof Error ? e.message : 'error'}`,
          };
        }
      }
      // D49cq: live sessions. These branches are here, not in the executor,
      // because the HOST owns the registry and the delivery — core only
      // validates and shapes what the model sees. Policy has already run:
      // plan denies send_to_session before this point.
      if (name === 'list_sessions') {
        if (!opts.sessions) {
          return { ok: false, output: 'list_sessions is not available in this host.' };
        }
        try {
          const peers = await opts.sessions.list();
          if (peers.length === 0) {
            return { ok: true, output: 'No other live Plato sessions.' };
          }
          return {
            ok: true,
            output: peers
              .map(
                (peer, index) =>
                  `${index + 1}. ${peer.id}  ${peer.name}  ${peer.host}  ${
                    peer.busy ? 'busy' : 'idle'
                  }\n   ${peer.summary}\n   folder: ${peer.cwd}`,
              )
              .join('\n'),
          };
        } catch (e) {
          return {
            ok: false,
            output: `list_sessions failed: ${e instanceof Error ? e.message : 'error'}`,
          };
        }
      }
      if (name === 'send_to_session') {
        // The same pre-flight the plan-mode card runs, so the two cannot
        // disagree: the chain rule, the per-run cap, and a message that cannot
        // be sent.
        const refusal = relayRefusal(
          args,
          opts.origin,
          opts.originFrom,
          sessionSends,
          opts.sessions !== undefined,
        );
        if (refusal !== null) return { ok: false, output: refusal };
        // The helper has already refused an absent host; this narrows the
        // type for the call below and can never fire.
        const sessions = opts.sessions;
        if (sessions === undefined) return { ok: false, output: RELAY_UNAVAILABLE };
        const to = typeof args['to'] === 'string' ? args['to'].trim() : '';
        const text = typeof args['text'] === 'string' ? args['text'] : '';
        // A run that arrived from a message is answering it, so the text is
        // marked as a reply and the receiving run cannot send again.
        const isReply = opts.origin === 'session';
        sessionSends += 1;
        try {
          const res = await sessions.send(to, text, isReply ? { reply: true } : undefined);
          if (res.ok) {
            relayDigest = {
              kind: isReply ? 'reply' : 'send',
              to: res.to.id,
              chars: text.length,
            };
            if (isReply) {
              return {
                ok: true,
                output:
                  res.status === 'queued'
                    ? `your reply is queued at ${res.to.name} [${res.to.id}] — it is busy`
                    : `reply delivered to ${res.to.name} [${res.to.id}]`,
              };
            }
            return {
              ok: true,
              output:
                res.status === 'queued'
                  ? `queued at ${res.to.name} [${res.to.id}] — it is busy`
                  : `delivered to ${res.to.name} [${res.to.id}]`,
            };
          }
          switch (res.reason) {
            case 'unknown':
              return {
                ok: false,
                output: isReply
                  ? 'send_to_session: the session that sent you this task is no longer running, so the reply could not be delivered.'
                  : `no live session matches "${to}".`,
              };
            case 'ambiguous':
              return {
                ok: false,
                output: `more than one session matches "${to}": ${
                  res.detail ?? 'several'
                }. Address one by id.`,
              };
            case 'self':
              return { ok: false, output: 'that is this session.' };
            case 'closed':
              return { ok: false, output: `session ${to} is no longer running.` };
            case 'empty':
              return { ok: false, output: 'send_to_session: the message is empty.' };
            case 'too-long':
              return {
                ok: false,
                output: `send_to_session: the message is over ${MAX_MESSAGE_CHARS} characters.`,
              };
            case 'not-accepting':
              return {
                ok: false,
                output:
                  res.detail === undefined
                    ? `session ${to} is running non-interactively and cannot take messages.`
                    : `session ${to} refused the message: ${res.detail}`,
              };
            case 'error':
              return {
                ok: false,
                output: `send_to_session failed: ${res.detail ?? 'delivery failed'}`,
              };
          }
          return { ok: false, output: 'send_to_session failed: unknown error' };
        } catch (e) {
          return {
            ok: false,
            output: `send_to_session failed: ${e instanceof Error ? e.message : 'error'}`,
          };
        }
      }
      // ask_user routes through the shell's user-question UI (D34).
      // The model can ask multiple questions at once.
      if (name === 'ask_user' && opts.askUser) {
        try {
          const raw = Array.isArray(args['questions']) ? args['questions'] : [];
          // D49bh: questions whose recommendation named no option on the card.
          const droppedRecommended: string[] = [];
          const questions = raw.map((q) => {
            const rec = q as unknown as Record<string, unknown>;
            // D49bd: the tab label. Trimmed, and a blank one becomes undefined
            // rather than an empty tab — the view falls back to the number.
            const header = typeof rec['header'] === 'string' ? rec['header'].trim() : '';
            const options = Array.isArray(rec['options'])
              ? (rec['options'] as unknown[]).map(String)
              : [];
            const asked = typeof rec['recommended'] === 'string' ? rec['recommended'] : undefined;
            const recommended = resolveRecommended(options, asked);
            // D49bh: a recommendation that resolves to nothing does NOT block
            // the ask. Refusing a malformed call was already rejected for this
            // tool (the card would then fail to show a question the model had
            // already decided to ask), and a missing marker is cosmetic where a
            // withheld question is not. It is recorded instead, because a drop
            // nobody can see is the failure this whole entry is about.
            if (asked !== undefined && asked.trim().length > 0 && recommended === undefined) {
              droppedRecommended.push(String(rec['question'] ?? ''));
            }
            return {
              question: String(rec['question'] ?? ''),
              header: header || undefined,
              context: typeof rec['context'] === 'string' ? rec['context'] : undefined,
              options,
              recommended,
              // D49al: only an explicit `true` makes a question multi-select,
              // so a model that omits the field keeps single-answer behaviour.
              multiple: rec['multiple'] === true,
            };
          });
          if (questions.length === 0) {
            return { ok: false, output: 'ask_user: no questions provided' };
          }
          if (droppedRecommended.length > 0) {
            // The list is bounded by the ask itself (1-4 questions), so one
            // notice carries all of them without a cap of its own.
            bus.emit({
              type: 'notice',
              runId,
              text: droppedRecommended.length === 1
                ? `[plato] no recommendation was marked on "${droppedRecommended[0]}" — the option it named is not one of the choices.`
                : `[plato] no recommendation was marked on ${droppedRecommended.length} questions — the option each one named is not one of its choices.`,
            });
          }
          const answers = await opts.askUser({ questions });
          const text = answers
            .map((a, i) =>
              questions.length === 1
                ? String(a)
                : // D49al: the singular/plural label is the only signal the model
                  // gets that a question allowed several picks. Without it a
                  // multi answer reads exactly like a single one that happens to
                  // contain semicolons.
                  `Q${i + 1}: ${questions[i]!.question}\n${
                    questions[i]!.multiple ? 'Answers' : 'Answer'
                  }: ${String(a)}`,
            )
            .join('\n\n');
          return { ok: true, output: text || '(no answer given)' };
        } catch (e) {
          return {
            ok: false,
            output: `ask_user failed: ${
              e instanceof Error ? e.message : 'error'
            }`,
          };
        }
      }
      const mcp = mcpByTool.get(name);
      if (mcp) {
        try {
          const content = (await mcp.srv.callTool(
            mcp.tool,
            args,
          )) as { text?: string }[];
          const text = content
            .map((c) => String(c.text ?? ''))
            .join('\n')
            .slice(0, 8000);
          return { ok: true, output: text || '(no output)' };
        } catch (e) {
          return {
            ok: false,
            output: `mcp tool failed: ${
              e instanceof Error ? e.message : 'error'
            }`,
          };
        }
      }
      return executeTool(opts.root, name, args, {
        shells,
        signal: ctrl.signal,
        vault: opts.secretVault,
        ...(opts.skills === undefined ? {} : { skills: opts.skills }),
        // D49dk: this call's approval and nothing else. Built per call, so it
        // cannot survive into a later one, and filed under the kind that was
        // approved — a read allowance never reaches a write.
        ...(approvedOutside === undefined
          ? {}
          : approvedKind === 'write'
            ? { outsideWrite: approvedOutside }
            : { outsideRead: approvedOutside }),
        respectGitignore: opts.respectGitignore === true,
        revealProtected: opts.revealProtected,
        recordWrites: undoStore
          ? (caps) => recordWrites(undoStore.dir, opts.root, runId, caps)
          : undefined,
      });
    })();
    const excerpt = toolResultExcerpt(name, args, outcome.output, opts.secretVault);
    bus.emit({
      type: 'tool-event',
      runId,
      id: call.id,
      tool: name,
      phase: 'done',
      ok: outcome.ok,
      args,
      ...(excerpt === undefined ? {} : { excerpt }),
      // D49hg/D49hh: bounded tail of a failed tool's output (or a successful
      // shell command's output) for the observer check; the transcript strips
      // it (D24c), so it stays in memory only.
      ...(outcome.output.length > 0 && (outcome.ok === false || name === 'shell')
        ? { output: outcome.output.slice(-4000) }
        : {}),
      ...(relayDigest === undefined ? {} : { relay: relayDigest }),
    });
    // D49av: the host gets one chance to add to what the model is told about a
    // successful write — how else would Plato learn that the editor reports it
    // just broke the file? Only writes, only on success, and a failure here is
    // swallowed: a diagnostics problem must never fail a run.
    let content = outcome.output;
    if (outcome.note !== undefined) {
      content = content.length > 0 ? `${content}\n[plato] ${outcome.note}` : `[plato] ${outcome.note}`;
      if (!gitignoreNoted) {
        gitignoreNoted = true;
        bus.emit({ type: 'notice', runId, text: `[plato] ${outcome.note}` });
      }
    }
    if (outcome.ok && isWriteTool(name) && opts.afterToolResult) {
      try {
        const suffix = await opts.afterToolResult({
          tool: name,
          args,
          ok: outcome.ok,
          signal: ctrl.signal,
        });
        if (typeof suffix === 'string' && suffix.length > 0) {
          content = `${content}\n\n${suffix}`;
        }
      } catch {
        /* best effort — see the comment above */
      }
    }
    // Box 3 (B-10, B-23): a Post event fires only for a call that ran. It can
    // add labelled context or a note; it can never change the result.
    if (hooks !== undefined && hookCtx !== undefined) {
      const after = await hooks.afterTool(
        { toolUseId: call.id, name, args },
        {
          ok: outcome.ok,
          output: outcome.output,
          ...(outcome.timeout === true ? { timeout: true } : {}),
        },
        hookCtx,
      );
      for (const note of after.notes) {
        content = content.length > 0 ? `${content}\n\n${note}` : note;
      }
      for (const piece of [...before.context, ...after.context]) {
        const block = hookContextBlock(piece.skill, piece.text);
        content = content.length > 0 ? `${content}\n\n${block}` : block;
      }
    }
    // Box 3 (D2, review 2026-12-04): a skill the MODEL loaded is answered in
    // its own tool result. Draining here reaches the model in this turn and
    // keeps the note out of the saved user message, so it is not re-sent
    // forever — including after the skill's hooks are armed and it is false.
    if (name === 'skill' && outcome.ok) {
      for (const text of opts.skills?.takeHookNotices() ?? []) {
        bus.emit({ type: 'notice', runId, text });
      }
      for (const note of opts.skills?.takeHookModelNotes() ?? []) {
        content = content.length > 0 ? `${content}\n\n${note}` : note;
      }
    }
    judge(name, args, content, outcome.ok ? 'ok' : 'failed');
    return {
      cancelled: false,
      ok: outcome.ok,
      content,
      ...(outcome.image === undefined ? {} : { image: outcome.image }),
    };
  };

  // Mid-turn tool invocation: a host-supplied provider can run Plato's tools
  // while completeTurn is in flight. Calls are serialized so two callbacks
  // cannot race an approval card or the undo store, and bound to the attempt
  // that issued the request — a late callback from an ended attempt is refused
  // rather than run.
  let attemptSeq = 0;
  let activeAttempt = 0;
  let invokedThisAttempt = false;
  let midCallSeq = 0;
  let midTurnQueue: Promise<unknown> = Promise.resolve();
  const abortError = (): Error => {
    const error = new Error('tool call cancelled');
    error.name = 'AbortError';
    return error;
  };
  const invokeToolForAttempt = (
    attempt: number,
  ): ((name: string, args: unknown) => Promise<ToolInvocationResult>) => {
    return (name: string, args: unknown): Promise<ToolInvocationResult> => {
      const run = async (): Promise<ToolInvocationResult> => {
        if (attempt !== activeAttempt || ctrl.signal.aborted) {
          throw abortError();
        }
        invokedThisAttempt = true;
        const input =
          args !== null && typeof args === 'object' && !Array.isArray(args)
            ? (args as Record<string, unknown>)
            : {};
        const ran = await runToolCall(
          { id: `mid-${++midCallSeq}`, name, input },
          true,
        );
        if (ran.cancelled || ctrl.signal.aborted) {
          throw abortError();
        }
        return { ok: ran.ok, output: ran.content };
      };
      const next = midTurnQueue.then(run, run);
      midTurnQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    };
  };


  // Generous default, clamped to the model's hard provider cap: asking
  // above it is a 400 error (e.g. Haiku 3.5 tops out at 8192).
  const bareModel = splitModelRef(opts.model)?.model ?? opts.model;
  // D49t/D49w: the model's OWN output limit, not one Plato invented.
  //
  // This was `Math.min(16384, ...)` — a 16,384 ceiling applied even when the
  // model's real cap was known and larger. It has been there since 0.7.6, where
  // it was a RAISE (from 4,096) that fixed runs ending with no answer. It is now
  // the thing causing them: the founder's last run ramped 2,559 -> 4,783 ->
  // 8,201 -> **16,384 exactly**, spent the whole budget thinking, and produced no
  // visible text at all.
  //
  // Nothing replaces it as a hanger: `resolveMaxOutput` still falls back to a
  // conservative 8,192 when NOTHING knows the model. What changes is that a known
  // limit is now used rather than overridden. A single turn can therefore cost
  // more — that is the model's own ceiling, which is what the user picked.
  const maxTokens = resolveMaxOutput(bareModel, opts.advertised?.maxOutput);

  // D49bj: the mode is recorded ONCE, here, as the mode the run began in. Read
  // live below for every decision, so the field means "what this run started
  // under" and never "what it ended under" — a record that claimed the latter
  // would be wrong about the writes made before the switch.
  bus.emit({
    type: 'run-started',
    runId,
    task: opts.task,
    model: opts.model,
    mode: opts.getMode(),
  });
  // D49kd: emitted after run-started so the run record (opened by that event)
  // keeps the protected-files notice; quiet hides it from the chat.
  if (protectedFilesNotice !== undefined) {
    bus.emit({ type: 'notice', runId, text: protectedFilesNotice, quiet: true });
  }

  const maxCtx = resolveMaxContext(opts.advertised?.context);
  // Latest tool set offered to the model; kept for the final context event.
  let offeredTools = allTools;
  // D49ab: no turn bound. The loop ends when the model stops calling tools —
  // see the note in modes.ts for why the count was removed and what it cost.
  let turn = 1;
  for (;; turn++) {
    // Safe point (D24b): honour cancel/pause and drain observer guidance.
    if (!(await ctrl.gate())) {
      reason = 'cancelled';
      break;
    }
    // D24b: guidance queued at this boundary belongs in the request this turn
    // is about to send, exactly once. It used to be parked in `pendingGuidance`,
    // which is flushed only after a tool round — so a note typed between turns
    // arrived a turn late, and a run whose next turn was its final answer
    // dropped it entirely. Parking makes that the ordinary case: the user stops
    // the run, types, resumes. Append it to the user turn already in hand; the
    // loop only reaches here with a user turn last unless the run is ending.
    const turnGuidance = ctrl.drainGuidance();
    if (turnGuidance.length > 0) {
      // D49hj: guidance from the turn-boundary review is drained here rather
      // than inside the tool call, so it must reset the repetition watch here
      // too — new direction earns the model a fresh chance.
      stuck.reset();
      const blocks = turnGuidance.map(guidanceBlock);
      const last = messages[messages.length - 1];
      if (last?.role === 'user') {
        last.content.push(...blocks);
      } else {
        pushMessage({ role: 'user', content: blocks }, lastHostAnchor());
      }
    }
    // S-C6.2: the per-turn skill counter and duplicate set start fresh here.
    opts.skills?.beginTurn();
    // Box 3: what the TYPED skill's arming decided before the run began. The
    // person sees one notice per arming (amendment 6); the model is told when
    // hooks are off, so it does not rely on a guard that is not running (B-15).
    // A skill the MODEL loads is answered in its own tool result below, so its
    // note never enters the saved conversation (D2, review 2026-12-04).
    for (const text of opts.skills?.takeHookNotices() ?? []) {
      bus.emit({ type: 'notice', runId, text });
    }
    for (const note of opts.skills?.takeHookModelNotes() ?? []) {
      const lastUser = messages[messages.length - 1];
      if (lastUser?.role === 'user') {
        lastUser.content.push({ type: 'text', text: note });
      } else {
        pushMessage(
          { role: 'user', content: [{ type: 'text', text: note }] },
          lastHostAnchor(),
        );
      }
    }
    // Phase 2 (D49gd): a skill loaded earlier in this run may have subtracted
    // tools. The list is built once (allTools); each request filters it, so a
    // disallowed tool is gone from the model's next request and a direct call
    // is also refused at the gate below.
    offeredTools = opts.skills?.filterOffered(allTools) ?? allTools;
    bus.emit({ type: 'turn-started', runId, turn });

    // D37: emit the live context estimate before this turn goes out so
    // the UI's ring is always one step ahead of the model call.
    // D49t/D49bf: the connection's own report, and now the ONLY source. The
    // shipped catalog used to supply a window for known names; it is gone, so a
    // model the connection said nothing about leaves this null and the trip
    // below assumes DEFAULT_CONTEXT_WINDOW.
    const breakDown = promptBreakdown(currentSystem, messages, offeredTools);
    bus.emit({
      type: 'context',
      runId,
      turn,
      maxContext: maxCtx,
      total: breakDown.total,
      system: breakDown.system,
      user: breakDown.user,
      assistant: breakDown.assistant,
      tool: breakDown.tool,
      overhead: fixedOverheadTokens(baseSystem, offeredTools),
      ...(lastInputTokens !== undefined
        ? { lastInputTokens }
        : {}),
    });

    // D37: decide whether to compact before the next request goes out.
    // The effective trigger is the OR of: (a) controller.requestCompact
    // (Manual pill + Compact button), and (b) auto-threshold tripped.
    const manualCompact = ctrl.drainCompactRequest();
    // D37a: trip math lives in shouldAutoCompact. **The rule it used to state
    // here was already reversed and is now fully gone:** it said a window from a
    // /models payload must NEVER drive compaction, and catalog-only values
    // should. D49t made the advertised number the one that counts, and D49bf
    // removed the catalog so there is nothing left to be conservative about. An
    // unadvertised model gets DEFAULT_CONTEXT_WINDOW, not 8,192.
    const autoTripped =
      compactCfg.mode === 'auto' &&
      shouldAutoCompact(breakDown.total, maxCtx, compactCfg.threshold);
    if ((manualCompact || autoTripped) && messages.length > 1) {
      try {
        const beforeTokens = breakDown.total;
        const result = await compactMessages(client, {
          model: opts.model,
          system: baseSystem,
          messages,
          tools: offeredTools,
          ...(runSummary === undefined ? {} : { priorSummary: runSummary }),
        });
        // The summariser call used tokens; fold them into the run totals
        // honestly so the done-card cost is accurate — whether or not the
        // summary it produced turned out to be usable.
        inputTokens += result.summaryTokens;
        const summaryCost = estimateCost(
          opts.model,
          {
            inputTokens: result.summaryTokens,
            outputTokens: 0,
          },
          opts.price,
        );
        costUsd += summaryCost.usd;
        if (result.summary.length === 0) {
          // D49bp: `compactMessages` returned the conversation unchanged
          // because the summariser produced nothing. Applying an empty summary
          // would delete the whole earlier conversation and put nothing back,
          // while the run reported the compaction as done. Say what happened and
          // leave the context alone.
          bus.emit({
            type: 'notice',
            runId,
            text:
              '[plato] context compaction produced no summary — the conversation was kept as it was.',
          });
        } else {
          currentSystem = result.system;
          runSummary = result.summary;
          // Keep the anchor list aligned with the kept tail, then name the
          // first kept message by whatever the host can locate in its log.
          const keptAnchors = anchors.slice(result.keptFrom);
          while (keptAnchors.length < result.messages.length) {
            keptAnchors.push(undefined);
          }
          keptAnchors.length = result.messages.length;
          const keptFrom: CompactionBoundary =
            keptAnchors.find(
              (a): a is CompactionBoundary => a !== undefined,
            ) ?? { kind: 'end' };
          messages.length = 0;
          messages.push(...result.messages);
          anchors.length = 0;
          anchors.push(...keptAnchors);
          const afterBreakdown = promptBreakdown(
            currentSystem,
            messages,
            offeredTools,
          );
          bus.emit({
            type: 'context-compacted',
            runId,
            turn,
            mode: manualCompact ? 'manual' : 'auto',
            beforeTokens,
            afterTokens: afterBreakdown.total,
            summaryTokens: result.summaryTokens,
            keptMessages: messages.length,
            summary: result.summary,
            keptFrom,
          });
          // Re-emit `context` so the ring immediately reflects the new
          // estimate, before the model call below.
          bus.emit({
            type: 'context',
            runId,
            turn,
            maxContext: maxCtx,
            total: afterBreakdown.total,
            system: afterBreakdown.system,
            user: afterBreakdown.user,
            assistant: afterBreakdown.assistant,
            tool: afterBreakdown.tool,
            overhead: fixedOverheadTokens(baseSystem, offeredTools),
            ...(lastInputTokens !== undefined
              ? { lastInputTokens }
              : {}),
          });
        }
      } catch (e) {
        // A failed compaction must not crash the run. Surface a notice
        // and continue; the next threshold check (or the next manual
        // click) can try again.
        bus.emit({
          type: 'notice',
          runId,
          text:
            '[plato] context compaction failed — continuing without it: ' +
            (e instanceof Error ? e.message : 'error'),
        });
      }
    }

    // Full-mode raw history is never truncated. Detect a request that exceeds
    // the model's window and make it visible to every host (including the
    // one-shot `-p` path, whose sink relays loop notices to stderr).
    if (opts.historyMessages !== undefined || opts.requestOnlyMessages !== undefined) {
      const requestTotal = promptBreakdown(currentSystem, messages, offeredTools).total;
      const window = maxCtx ?? DEFAULT_CONTEXT_WINDOW;
      const overflow = rawOverflowForTotal(requestTotal, window);
      if (overflow !== null) {
        contextOverflow = overflow;
        if (!overflowNoted) {
          overflowNoted = true;
          bus.emit({ type: 'notice', runId, text: rawOverflowNotice(overflow) });
        }
      }
    }

    let res;
    try {
      // D49f: a transient 429 / 5xx / transport failure backs off and retries
      // instead of ending the run and losing every turn so far. Each retry is
      // announced, so a stalled turn is explained rather than looking hung.
      res = await withRetry(
        async () => {
          // D49j: a fresh accumulator per attempt. The adapter reports
          // fragments; the caller wants the text so far. Resetting here is what
          // stops a retry from concatenating onto the text of the attempt it
          // just abandoned — the second attempt REPLACES the first.
          let streamed = '';
          const attempt = ++attemptSeq;
          activeAttempt = attempt;
          invokedThisAttempt = false;
          try {
            return await client.completeTurn({
              model: opts.model,
              system: currentSystem,
              tools: offeredTools,
              messages,
              maxTokens,
              reasoning: opts.reasoning,
              cache: opts.cache,
              // D49hz: one id for the turns of this run, the unit whose prefix
              // Mistral's prompt_cache_key asks requests to share.
              ...(opts.cache ? { cacheKey: runId } : {}),
              signal: ctrl.signal,
              ...(client.midTurnTools === true
                ? { invokeTool: invokeToolForAttempt(attempt) }
                : {}),
              // Only ask for a stream when someone is watching; otherwise the
              // blocking path is used, which is what every test fake expects.
              ...(opts.onTextDelta
                ? {
                    onDelta: (t: string) => {
                      streamed += t;
                      opts.onTextDelta!(streamed);
                    },
                  }
                : {}),
            });
          } catch (e) {
            // A tool already ran in this attempt. Replaying the request could
            // run its side effects a second time, so surface the failure
            // instead of retrying. A plain Error is not a ProviderError, which
            // is what withRetry reads as retryable.
            if (invokedThisAttempt && !ctrl.signal.aborted) {
              throw new Error(e instanceof Error ? e.message : 'provider error');
            }
            throw e;
          } finally {
            if (activeAttempt === attempt) {
              activeAttempt = 0;
            }
          }
        },
        {
          policy: opts.retry?.policy,
          sleep: opts.retry?.sleep,
          now: opts.retry?.now,
          random: opts.retry?.random,
          signal: ctrl.signal,
          onRetry: ({ attempt, delayMs, reason }) => {
            bus.emit({
              type: 'notice',
              runId,
              // ceil, because a 500ms wait reported as "0s" reads like a bug.
              text:
                `[plato] ${reason} — retrying in ${Math.ceil(delayMs / 1000)}s ` +
                `(attempt ${attempt + 1} of ${opts.retry?.policy?.attempts ?? DEFAULT_RETRY.attempts})`,
            });
          },
        },
      );
    } catch (e) {
      // D49i: a cancel aborts the call in flight, and an abort looks like a
      // transport failure. A stop the user asked for is a clean stop, not a
      // failure — reporting "provider request failed" for a deliberate cancel
      // would be a lie about what happened.
      if (ctrl.signal.aborted) {
        reason = 'cancelled';
        break;
      }
      bus.emit({
        type: 'run-failed',
        runId,
        error: e instanceof Error ? e.message : 'provider error',
      });
      throw e;
    }

    const toolUses = res.content.filter(
      (b): b is Extract<CanonicalContent, { type: 'tool_use' }> =>
        b.type === 'tool_use',
    );
    // A turn with no tool call is the last thing this run may do. Pause HERE,
    // before the answer is committed, or a pause during a streamed answer would
    // arrive after the answer had already landed — and the run would end with
    // the pause never honoured. A turn WITH tool calls is different: the cards
    // and tools that follow are its safe points, and pausing before them would
    // hold back a card the user must answer. New direction typed while parked
    // here is a fresh turn in the SAME run, not a lost note.
    //
    // Stop (not resume) at this gate still records the answer. The tokens were
    // spent and the model did produce it; "stop" means no further turn, not
    // "pretend the last one never happened". So the break waits until after the
    // commit below, and the run ends as cancelled with its text intact.
    let cancelledOnFinalAnswer = false;
    let pausedGuidance: Guidance[] = [];
    if (opts.pauseFinalAnswer === true && toolUses.length === 0) {
      if (!(await ctrl.gate())) {
        cancelledOnFinalAnswer = true;
      } else {
        pausedGuidance = ctrl.drainGuidance();
        if (pausedGuidance.length > 0) stuck.reset();
      }
    }

    const used = {
      inputTokens: res.usage.inputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadTokens ?? 0,
      cacheWriteTokens: res.usage.cacheWriteTokens ?? 0,
    };
    const quote = estimateCost(opts.model, used, opts.price);
    inputTokens += used.inputTokens;
    outputTokens += used.outputTokens;
    cacheReadTokens += used.cacheReadTokens;
    cacheWriteTokens += used.cacheWriteTokens;
    costUsd += quote.usd;
    // D37: remember the authoritative input token count for the next
    // pre-turn `context` event.
    lastInputTokens = used.inputTokens;
    bus.emit({
      type: 'usage',
      runId,
      turn,
      inputTokens: used.inputTokens,
      outputTokens: used.outputTokens,
      costUsd: quote.usd,
      cacheReadTokens: used.cacheReadTokens,
      cacheWriteTokens: used.cacheWriteTokens,
    });

    pushMessage(
      { role: 'assistant', content: res.content },
      toolUses.length > 0
        ? { kind: 'tool', callId: toolUses[0]!.id }
        : undefined,
    );

    // A turn's text follows whatever the last turn said, and a turning point
    // ("I'll read the file." then, a turn later, the answer) is a new
    // paragraph. Without the break the accumulated text reads as one sentence
    // run together, and a reader — or the model, given it back as history —
    // cannot tell where one turn ended. Blocks within a turn are one message,
    // so they still join as the provider wrote them.
    // D49jc (2026-12-30): a final-answer turn is judged before its blocks are
    // emitted, because a degenerate reply — a line repeated over and over, or
    // a raw tool call written as text — must go out as working text and never
    // as the answer. A turn that calls tools is already working text.
    let replyText = '';
    if (toolUses.length === 0) {
      for (const block of res.content) {
        if (block.type === 'text') replyText += block.text;
      }
    }
    const dead = replyText.trim().length > 0 ? detectDeadAnswer(replyText) : null;

    let wroteTextThisTurn = false;
    let turnText = '';
    for (const block of res.content) {
      if (block.type === 'text') {
        if (
          !wroteTextThisTurn &&
          !resuming &&
          finalText.length > 0 &&
          !finalText.endsWith('\n')
        ) {
          finalText += '\n';
        }
        wroteTextThisTurn = true;
        finalText += block.text;
        turnText += block.text;
        // D49jb (2026-12-30): a turn that also calls tools is the model
        // narrating while it works. Its text carries `working: true` so a host
        // shows it as working text and never as the answer; the answer turn
        // (no tool call) is emitted without the flag.
        bus.emit({
          type: 'text',
          runId,
          text: block.text,
          ...(toolUses.length > 0 || dead !== null ? { working: true as const } : {}),
        });
      }
    }
    // The continuation turn resumes mid-sentence, so it is the one turn that
    // must join the text before it exactly.
    resuming = false;

    if (toolUses.length === 0) {
      // Stop at the final-answer gate: the answer is committed by now, so the
      // run ends here carrying what the model actually said.
      if (cancelledOnFinalAnswer) {
        reason = 'cancelled';
        break;
      }
      // A note typed while parked on this final answer is new direction, so the
      // run gets another turn instead of ending with the note undelivered. The
      // assistant text above is already in `messages`; this is an ordinary user
      // turn after it, in the SAME run.
      if (pausedGuidance.length > 0) {
        pushMessage(
          {
            role: 'user',
            content: pausedGuidance.map(guidanceBlock),
          },
          lastHostAnchor(),
        );
        continue;
      }
      // D49jc (2026-12-30): a degenerate final reply — a line repeated over
      // and over with no tool call, or a tool call written as text — is not
      // an answer. Its text was emitted above as working text, so no host
      // shows it as one. The first trip nudges the model ONCE (a user turn,
      // like the stuck nudge) and the run continues; a second trip ends the
      // run as stuck, never as complete.
      if (dead !== null) {
        if (deadAnswerNudged) {
          reason = 'stuck';
          stuckNote = deadAnswerStopNote(dead.kind);
          break;
        }
        deadAnswerNudged = true;
        pushMessage(
          {
            role: 'user',
            content: [{ type: 'text', text: deadAnswerNudge(dead.kind) }],
          },
          lastHostAnchor(),
        );
        continue;
      }
      const truncated = res.stopReason === 'max_tokens';
      // Auto-continue (D25f follow-up): an answer cut by the output cap is a
      // truncated reply, NOT a completion. Ask the model to resume exactly
      // where it stopped, then judge the continuation as a fresh turn.
      // Bounded: one continuation per run, never more.
      //
      // D49s: there must also be something to continue FROM. A reasoning model
      // can spend the whole output budget on tokens this adapter never reads
      // (`reasoning_content`), leaving the turn with no content at all — and
      // "continue exactly where you left off" is then a request that cannot
      // succeed. Worse, it sent an assistant turn carrying neither text nor a
      // tool call, which the wire contract forbids; the second real run died on
      // precisely that (DeepSeek via LiteLLM: "Invalid assistant message:
      // content or tool_calls must be set"). An empty capped turn now ends the
      // run with the cap note, which is what actually happened.
      if (truncated && res.content.length > 0 && !autoContinued) {
        autoContinued = true;
        resuming = true;
        pushMessage(
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: '[plato] The previous reply hit the output token cap. Continue exactly where you left off — do not repeat work already written.',
              },
            ],
          },
          lastHostAnchor(),
        );
        continue;
      }
      // D49hi: the completion gate. Only a non-empty, non-truncated final
      // answer is reviewed: a capped reply is not a completion, and an empty
      // reply has nothing to check. The answer is already committed above, so
      // a cancel still keeps it.
      if (
        !truncated &&
        turnText.trim().length > 0 &&
        opts.finalAnswerReview !== undefined
      ) {
        let returned: string | void;
        try {
          returned = await opts.finalAnswerReview(turnText);
        } catch {
          // A review failure never ends or alters the run.
          returned = undefined;
        }
        if (!(await ctrl.gate())) {
          reason = 'cancelled';
          break;
        }
        const reviewGuidance = ctrl.drainGuidance();
        // D49jz: a non-empty string from the host is its completion-check
        // nudge. ONE per run: the first continues the run with the flag text
        // and the instruction to verify; a later returned string is ignored,
        // so the run ends and the host shows the notice with a next step.
        let nudge: string | undefined;
        if (
          typeof returned === 'string' &&
          returned.trim().length > 0 &&
          !completionNudged
        ) {
          completionNudged = true;
          nudge = returned;
        }
        if (reviewGuidance.length > 0 || nudge !== undefined) {
          stuck.reset();
          // Both may arrive on one pass: the host's nudge first, then any
          // observer guidance, in the same user turn.
          const content: CanonicalContent[] = [
            ...(nudge === undefined ? [] : [{ type: 'text' as const, text: nudge }]),
            ...reviewGuidance.map(guidanceBlock),
          ];
          pushMessage({ role: 'user', content }, lastHostAnchor());
          continue;
        }
      }
      // Surface a truncated ANSWER as a cap, never as a silent 'complete'.
      // D49ab: this is now the only 'cap' — the turn count no longer exists, so
      // '[plato] turn cap reached; stopping.' is gone with it.
      reason = truncated ? 'cap' : 'complete';
      truncatedStop = truncated;
      capNote = truncated
        ? '[plato] output hit the token cap; the answer may be incomplete.'
        : null;
      break;
    }

    const results: ToolResultBlock[] = [];
    // D49cd: images a tool asked the model to SEE. They ride the SAME user turn
    // as the tool result they belong to, because that is the only turn either
    // wire accepts an image in. They are never emitted on the bus — base64 in
    // an event would put megabytes into the JSONL for every run.
    const toolImages: CanonicalContent[] = [];
    for (const call of toolUses) {
      const ran = await runToolCall(call, false);
      if (ran.cancelled) {
        reason = 'cancelled';
        stopAfterTools = true;
        break;
      }
      results.push({
        type: 'tool_result',
        toolUseId: call.id,
        content: ran.content,
        isError: !ran.ok,
      });
      if (ran.image !== undefined) {
        toolImages.push({
          type: 'image',
          mime: ran.image.mime,
          data: ran.image.data,
          ...(ran.image.width !== undefined && ran.image.height !== undefined
            ? { width: ran.image.width, height: ran.image.height }
            : {}),
        });
      }
    }

    if (stopAfterTools) {
      break;
    }

    // D49aw: judge the turn now that it is behind us — "nothing succeeded" is a
    // fact about a finished turn, never about a moment inside one. A first trip
    // only tells the MODEL to change approach; the user is asked only if that
    // does not work. Nothing here ends a run silently.
    let stoppedForStuck = false;
    for (const v of [...judged.splice(0), stuck.endTurn()]) {
      if (v.kind === 'nudge') {
        stuckNotes.push(v.text);
        bus.emit({ type: 'notice', runId, text: v.note });
        opts.onStuckNudge?.(v.note);
        continue;
      }
      if (v.kind !== 'ask') continue;
      bus.emit({ type: 'notice', runId, text: askNote(v.request) });
      // Nobody to ask means stop — the honest reading of "we are stuck", and
      // the default Cline ships. Never a silent end: `stuckNote` says why.
      const answer = opts.onStuckAsk
        ? await opts.onStuckAsk(v.request)
        : { action: 'stop' as const };
      stuck.resolve(answer.action);
      if (answer.action === 'stop') {
        reason = 'stuck';
        stuckNote = stuckStopNote(v.request);
        bus.emit({ type: 'notice', runId, text: stuckNote });
        stoppedForStuck = true;
        break;
      }
      stuckNotes.push(continueText(v.request, answer.guidance ?? ''));
    }
    if (stoppedForStuck) break;

    // Flush queued observer guidance into the next user turn (D24b);
    // tool_result and text blocks may share one user message.
    const userContent: (CanonicalContent | ToolResultBlock)[] = [...results, ...toolImages];
    for (const g of pendingGuidance.splice(0)) {
      userContent.push(guidanceBlock(g));
    }
    for (const n of stuckNotes.splice(0)) {
      userContent.push({ type: 'text', text: n });
    }
    pushMessage(
      { role: 'user', content: userContent },
      results.length > 0
        ? { kind: 'tool', callId: results[0]!.toolUseId }
        : lastHostAnchor(),
    );
    // D49hj: live review now runs here, after the tool results are in the
    // transcript and before the next worker turn. The old turn-started launch
    // ran concurrently with the worker, so a fast turn could make guidance
    // stale before it arrived (two of the four mixed messages in the gate run).
    if (opts.turnReview !== undefined) {
      try {
        await opts.turnReview(turn);
      } catch {
        // A review failure never ends or alters the run.
      }
    }
  }

  if (capNote) {
    finalText += '\n' + capNote;
    bus.emit({ type: 'text', runId, text: '\n' + capNote });
  }
  // Final context estimate after the loop exits, so the ring reflects the
  // final answer or last completed tool exchange rather than the request that
  // produced it. Recomputed from the live system and messages, so it includes
  // any compaction.
  const finalBreakDown = promptBreakdown(currentSystem, messages, offeredTools);
  const overheadTokens = fixedOverheadTokens(baseSystem, offeredTools);
  const conversation: CanonicalMessage[] = [];
  for (const message of messages) {
    const content = message.content.filter(
      (block) => !requestOnlyBlocks.has(block as object),
    );
    if (content.length === 0) continue;
    conversation.push({
      role: message.role,
      content: content.map((block) => ({ ...block })),
    });
  }
  const finalizedConversation = finalizeRawConversation(conversation, reason);
  bus.emit({
    type: 'context',
    runId,
    turn,
    maxContext: maxCtx,
    total: finalBreakDown.total,
    system: finalBreakDown.system,
    user: finalBreakDown.user,
    assistant: finalBreakDown.assistant,
    tool: finalBreakDown.tool,
    overhead: overheadTokens,
    ...(lastInputTokens !== undefined ? { lastInputTokens } : {}),
  });
  bus.emit({
    type: 'run-completed',
    runId,
    reason,
    turns: turn,
    inputTokens,
    outputTokens,
    costUsd,
    truncated: truncatedStop,
  });
  return {
    finalText,
    turns: turn,
    reason,
    ...(stuckNote === undefined ? {} : { stuckNote }),
    inputTokens,
    outputTokens,
    costUsd,
    cacheReadTokens,
    truncated: truncatedStop,
    overheadTokens,
    conversation: finalizedConversation,
    ...(runSummary === undefined ? {} : { summary: runSummary }),
    ...(contextOverflow === undefined ? {} : { contextOverflow }),
  };
}
