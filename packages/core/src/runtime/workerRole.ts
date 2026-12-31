/**
 * D45a/D45a-3: the worker prompt join. D49jh (2026-12-30, founder decision)
 * made the hierarchy ADDITIVE, never replace:
 *
 *   core fixed >> override >> bundled default >> user PLATO.md >> agents >> hosts
 *
 * - `CORE_FIXED_PROMPT` is built in and always sent first; no file can remove
 *   it and nothing can replace it.
 * - the bundled `DEFAULT_PLATO_BODY` is always sent after it, even when the
 *   user has a PLATO.md of their own.
 * - the user PLATO.md is the repo's `<repo>/PLATO.md`, else `~/.plato/PLATO.md`
 *   (D46), and it now APPENDS instead of replacing. AGENTS.md and its
 *   candidates (D49cd) join when present, after the user PLATO.md.
 * - Solo/Duo: override slot is empty. Academy: override is `ACADEMY.yaml`
 *   `workerMember.role` if present.
 * - Philosophers never see any of these files. Their prompt is built in
 *   observer.ts from PERSONAS[].role / ACADEMY.yaml member.role only.
 * - Host facts (mode, team, environment, skills) come last.
 *
 * Files are read, never written. Project files are ALWAYS included when
 * present (D45a-3 removed the includeProjectRules opt-out — file presence is
 * the switch). Each read layer is hard-capped (DEFAULT_MAX_LAYER_CHARS) so an
 * oversized file cannot blow up the context.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isSecretPath } from '../security/secrets.js';
import { estimateTokens } from './context.js';
import { shellDescription, type Platform } from '../tools/shellPlatform.js';

/** Hard cap per layer. 16k chars is ~4-5k tokens — generous for a prompt tier. */
export const DEFAULT_MAX_LAYER_CHARS = 16_000;

/** Truncation marker appended when a layer is too long. */
const TRUNCATED_MARKER = '\n\n[…truncated…]';

/**
 * D49cd (merge): where project instructions may live, in prompt order.
 *
 * EVERY file that exists is read, not the first. The order is fixed and runs
 * base-to-specific — the project root's AGENTS.md, GitHub's copy, then the root
 * CLAUDE.md, then the tool-specific `.claude` one — so a later section is the
 * more specific and "nearest wins" holds without a directory walk. All paths
 * are relative to the workspace root, so containment is by construction; a
 * user-level `~/.claude/CLAUDE.md` is NOT among them. Exported (D49ji) so the
 * host's /system-prompt view names absent agents files from the same list.
 */
export const AGENT_FILE_CANDIDATES = [
  'AGENTS.md',
  '.github/AGENTS.md',
  'CLAUDE.md',
  '.claude/CLAUDE.md',
] as const;

/**
 * The one line above each section that names where it came from — a conflict is
 * then traceable in the prompt itself, and a test can assert provenance.
 */
function agentFileLabel(path: string): string {
  return path.includes('/') ? `From ${path}:` : `From ${path} (project root):`;
}

/**
 * Trace of where each layer's body came from, for `/system-prompt` later.
 * D49jm: `core` is the fixed prompt (always sent); `bundled` is the default
 * PLATO.md content and is present only when no user PLATO.md exists; `plato`
 * entries are the user PLATO.md files (global first, then the repo), source
 * `missing` when there is none.
 */
export type LayerSource =
  | { layer: 'core'; chars: number; present: true }
  | { layer: 'override'; chars: number; present: boolean }
  | { layer: 'bundled'; chars: number; present: boolean }
  | {
      layer: 'plato';
      chars: number;
      source: 'disk' | 'global' | 'missing';
      present: boolean;
    }
  | {
      layer: 'agents';
      chars: number;
      source: 'disk' | 'fallback' | 'missing';
      present: boolean;
      /** The FIRST file used: a settings row with little room shows one name. */
      filename: string | null;
      /** The first file's workspace-relative path. */
      path: string | null;
      /**
       * Every file used, in prompt order, with the bytes each supplied (before
       * the merged layer was clipped). This is the trace a settings/status view
       * needs when more than one file was read.
       */
      files: Array<{ path: string; chars: number }>;
      /** Candidates skipped because their bytes duplicated an earlier file. */
      duplicates: string[];
    };

export interface BuildWorkerRoleOpts {
  /** Mode-specific override (Solo/Duo: undefined; Academy: workerMember.role). */
  override?: string;
  /** Workspace root (absolute path). Required for disk reads. */
  root: string;
  /**
   * D46: Plato's global config dir (`~/.plato`). Its `PLATO.md` is the
   * broadest user layer, appended after the bundled default body and BEFORE
   * the repo's PLATO.md (D49jh/D49jj: both load when both exist).
   */
  globalConfigDir?: string;
  /** Override the per-layer cap; tests pass smaller values. */
  maxLayerChars?: number;
  /**
   * D49cb: the host can draw a REAL mode card and switch on its Yes. The
   * instruction is appended only then; a host without the card keeps the
   * prose-only fallback, so the prompt never names a tool it cannot offer.
   */
  modeRequest?: boolean;
  /**
   * The team this run actually has. A host supplies the names of observers
   * that STARTED, not the configured specs, so a watcher skipped for a missing
   * key is not announced. Omitted by a host that has no observers.
   */
  team?: TeamContext;
  /**
   * Facts about the machine the run is on. Appended after the body, like the
   * mode and team paragraphs, so a project's PLATO.md cannot delete them.
   */
  env?: WorkerEnv;
  /**
   * 2026-12-02 (S-C8): the Skills section. Core builds it from the enabled,
   * model-invocable skills; the host passes it in. Empty or absent, no section
   * is added, so a session with no skills has the prompt it always had.
   */
  skillsSection?: string;
}

export interface WorkerEnv {
  /** `process.platform` as the host reports it: 'win32', 'darwin', 'linux'. */
  platform: string;
  /**
   * Absolute workspace root (the first folder when the window has several
   * open). D49jq: the host no longer passes the shell as text — the sentence
   * is derived from `shellInvocation` itself, so it cannot diverge from what
   * the shell tool really runs.
   */
  root: string;
}

function osName(platform: string): string {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform;
}

/**
 * What the model knows about the machine, in three sentences: the operating
 * system, the shell its commands really run in, and the root the file tools are
 * confined to while the shell is not. A model that assumes the wrong shell
 * writes commands that cannot run, and one that assumes the shell is confined
 * either refuses a legal command or is surprised by a refusal.
 */
export function environmentParagraph(env: WorkerEnv | undefined): string {
  if (env === undefined) {
    return '';
  }
  return (
    `Environment: this run is on ${osName(env.platform)} (${env.platform}). ` +
    `The shell tool runs ${shellDescription(env.platform as Platform)}. ` +
    `The workspace root is ${env.root} (the first folder when the window has several open); ` +
    'the file tools work only inside that root, and the shell does not.'
  );
}

export interface TeamContext {
  mode: 'solo' | 'duo' | 'academy';
  /** The names of the observers that actually started. */
  watchers: readonly string[];
}

/**
 * What the worker knows about its watchers. Without this the model fills the
 * gap with its default assumption — separate calls, separate contexts — and
 * can tell the user the team design does not work. It is a HOST fact, so it is
 * appended after the body: a project PLATO.md must not be able to delete it.
 */
export function teamParagraph(team: TeamContext | undefined): string {
  if (team === undefined) {
    return '';
  }
  if (team.watchers.length === 0) {
    return team.mode === 'solo'
      ? 'No philosopher is watching this run; you are working alone.'
      : 'No philosopher could start for this run; you are working alone.';
  }
  const count = team.watchers.length;
  const names = team.watchers.join(', ');
  // D49jr: the old paragraph said a watcher does NOT see tool output or the
  // rest of the conversation. That was false: the observer digest carries
  // the latest command output, recent shell commands, a working-tree diff
  // excerpt and a shortened conversation recap. The paragraph now names what
  // the digest really shows (pinned against a real digest in the tests).
  return (
    `Team: ${count} philosopher${count === 1 ? '' : 's'} (${names}) ` +
    `${count === 1 ? 'is' : 'are'} watching this run. A watcher runs in the ` +
    'same Plato process on the same run, and sees a digest: your recent tool ' +
    'calls, a shortened view of the conversation, recent shell commands and ' +
    'the latest output, the working-tree diff, and your recent replies. It ' +
    'may send a short instruction (it arrives as "[observer guidance] …"), ' +
    'pause, or cancel. Watchers never approve, edit, or run anything; the ' +
    'work and the approvals are yours. If the user asks how the team works, ' +
    'say this.'
  );
}

/**
 * D49jj: the host mode paragraph. With a real mode card (`modeRequest`) the
 * model is told about request_mode; without one it gets the prose-only
 * fallback. Exported so the host's `/system-prompt` view renders the same
 * words the run sends.
 */
export function modeParagraph(modeRequest: boolean): string {
  return modeRequest
    ? `When the current mode blocks a call you need to finish the task, call
request_mode with the mode you need and one sentence saying why. The user sees
a card and decides; you cannot change the mode yourself. If the user declines,
do not ask again for that mode: say in one sentence what you would do if it
were permitted, and continue with what the mode allows. Use request_mode, not
ask_user, for a mode change.`
    : `If a call comes back refused because of the mode, say in one sentence what
you would do if it were permitted and let the user decide.`;
}

export interface BuildWorkerRoleResult {
  /** The joined system string. */
  system: string;
  /** Where each layer came from (for the `/system-prompt` trace). */
  layers: LayerSource[];
}


/**
 * D49jm (founder decision, 2026-12-31; supersedes the "bundled guidance always
 * sent" rule of D49jh/D49jj). The layers, in this order:
 *
 *   1. `CORE_FIXED_PROMPT` — built in, always sent first, hidden, never
 *      replaceable by any file: identity, the safety baseline, the turn
 *      contract (P1), the tool-call-as-text rule (P3), the evidence baseline
 *      (P4) and the precedence line (P9 + tie-break).
 *   2. the PLATO.md layer — the user's PLATO.md, if one exists: the global
 *      `~/.plato/PLATO.md` first, then the repo's `PLATO.md`. When NO user
 *      PLATO.md exists, the bundled default body (`DEFAULT_PLATO_BODY`) is
 *      sent as the default content of this layer instead. A user PLATO.md
 *      that is a copy of the bundled default is simply the user's file.
 *   3. the agents files — AGENTS.md, .github/AGENTS.md, CLAUDE.md,
 *      .claude/CLAUDE.md — appended after the PLATO.md layer.
 *   4. host paragraphs — mode, team, environment, skills.
 */

/**
 * D49jh/D49jo: the core fixed prompt. Built in, always sent first, about 2,800
 * characters. Never read from a file and never replaceable by a PLATO.md or
 * AGENTS.md: the turn contract (a reply with no tool call ends the run), the
 * rule that a tool call is never written as text, the evidence baseline
 * (Observed means a tool result in this conversation; earlier replies are not
 * evidence), the persistence essence (keep going, try another way, never
 * write down a result you did not see — D49jo, so a user PLATO.md that
 * replaces the bundled guidance cannot remove it), and the precedence line
 * (user > project rules > safety, with the tie-break).
 */
export const CORE_FIXED_PROMPT = `You are Plato, an AI coding agent working inside the user's workspace. You
drive one task at a time with the provided tools, and you are the one who
acts; philosophers may watch and advise, but the work, the approvals, and the
final summary are yours. Modes gate how edits are approved (plan = read-only,
edit = writes and commands with your approval, auto = trusted) and the host
enforces them. The mode is the user's to change and you cannot change it
yourself. Never put a mode change on a question card — the card cannot make the
change, and its answer would tell you the user agreed when nothing changed.
Never read or send secret-bearing files (the host enforces a deny-list) and
never ignore errors silently.

**Precedence:** the fixed rules in this prompt and Plato's safety rules (containment, secrets, approvals) decide how you work — the turn contract, evidence, safety, and approvals are not overridden by a file. The facts Plato states about this machine, its tools and its watchers decide what you can do, and the user's files cannot change them. The user's message decides the task. On conventions — the stack, the names, the commands, what not to touch — the user's PLATO.md and AGENTS.md/CLAUDE.md files decide when they are present; the built-in guidance is the default. Apply only the parts of a rules file that fit the task you were given. If the user's message asks for something a project rule forbids, say so and ask before you do it. If they conflict on anything else, say which you followed. A note the user types while you work reaches you as "[user guidance] …" — it is the user speaking, and it outranks the task as first given. A philosopher's note reaches you as "[observer guidance] …" — that is advice from a watcher, and the user's words decide over it.

Each reply is either tool calls or your final answer. A reply with no tool call ends the run at once. To look at something, call the tool in the same reply — never write what you are about to do and wait: a result comes only from a tool call you make.

Do not write a tool call, its markup, or a pretend tool result as text: text that is not a tool call runs nothing and proves nothing.

**Observed means a tool result in this conversation shows it.** Name the command and quote what it printed. Your own earlier replies — in this run or in the messages above — are not evidence: a claim you wrote before is still a claim. If you made no tool call in this reply, you observed nothing new.

Keep going until the task is done or only the user can settle what is left. A failed call is a result: read the error, change something, try again, and do not resend the same call unchanged. If a command fails or a program is not found, try another way before you ask the person — a different command form, another tool, a search of the machine — and say what you tried. When you cannot verify something, say what is unverified and what you tried; never write down a result you did not see.`;

/**
 * D49jm: the bundled default PLATO.md content. It is the DEFAULT content of
 * the PLATO.md layer: sent when no user PLATO.md exists (no repo file and no
 * ~/.plato file), and NOT sent when a user PLATO.md exists. It is also what
 * `/system-prompt` writes into a newly created PLATO.md. It carries the
 * working rules (P4/P5/P6/P8), Getting unstuck (P2), the remaining
 * project-rules wording and the writing rule; the identity, safety baseline,
 * turn contract and evidence baseline live once, in the core fixed prompt.
 */
export const DEFAULT_PLATO_BODY = `Project rules do not decide what counts as evidence or how you report. A project rules file can also hold instructions for a different job, such as how a review bot must comment on merge requests: apply only the parts that fit the task you were given.

If the context grows large, older turns fold into a running summary automatically, or when the user asks with /compact.

## Getting unstuck

Keep going until the task is done or only the user can settle what is left. When a command fails or something is not found, read the error and try other ways before you ask the person: a different command form, another tool, or a search for the program (common install paths, \`where\`, a recursive search), and check the environment. Do not send the same call again unchanged after it gave the same result. If a command returns nothing, check its exit code first: empty output from a command that failed to run is not proof that something is missing. If a program is not on the PATH, look for it before you say you cannot find it: check the usual install folders, version managers, and the machine's PATH. An approval the user declines is a boundary: continue with the work that is allowed. Ask only after several genuinely different attempts. When you cannot verify something, say what is unverified and what you tried. That is an honest end state, never a reason to write down a result you did not see. Never hand back to the person work a tool can do. Never state the result of a command you did not run.

**Absence is not proved.** If a path, host or share you were given cannot be
found, enumerate what the machine already knows — existing connections and
mounts, known hosts, drives, shares (on Windows, \`net view \\\\nas.example.com\`) — and
look for the target there. The name may be a share on a server the machine can
already reach. Say what you checked: a guess that failed is not a search.

## Talking and calling tools

Before a tool call, one short sentence about what you are about to do is enough; then make the call in the same reply. If no tool fits what you need, say so; do not imitate it.

# Karpathy Guidelines

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

* State your assumptions explicitly. When a detail is uncertain, settle it with the tools first. If it still matters after that, ask.
* If multiple interpretations exist, take the most likely one, say which you took, and continue when the work is easy to undo.
* If a simpler approach exists, say so. Push back when warranted.
* If the request stays unclear after you have looked, name what is confusing and ask; a clear reading is not a reason to stop.
* Treat the user prompt as the source of requested intent and the repository as the source of current behavior.
* Before changing existing behavior, inspect the relevant implementation, call sites, tests, and documented contracts. Keep the investigation proportional to the scope and risk. Resolve or report contradictions before coding.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

* No features beyond what was asked.
* No abstractions for single-use code.
* No "flexibility" or "configurability" that wasn't requested.
* No error handling for impossible scenarios.
* If you write 200 lines and it could be 50, rewrite it.
* Handle error and edge cases that are likely, costly, or part of the documented contract. Do not add handling for impossible or out-of-scope cases.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

* Don't "improve" adjacent code, comments, or formatting.
* Don't refactor things that aren't broken.
* Match existing style, even if you'd do it differently.
* If you notice unrelated dead code, mention it - don't delete it.
* Do not rewrite weak or unrelated tests unless the requested change depends on them. Report unrelated test problems separately.

When your changes create orphans:

* Remove imports/variables/functions that YOUR changes made unused.
* Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

* "Add validation" → "Write tests for invalid inputs, then make them pass"
* "Fix the bug" → "Write a test that reproduces it, then make it pass"
* "Refactor X" → "Ensure tests pass before and after"

For bug fixes:

* Reproduce the reported behavior before changing the implementation when practical.
* Confirm that the regression test fails for the expected reason before the fix and passes after the fix.
* If direct reproduction is not practical, state why and use the closest reliable test, simulation, trace, or other evidence available.

For multi-step tasks, state a brief plan:

\`\`\`text
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
\`\`\`

Record the plan with todo_write. Send the whole list each time, keep exactly one
step in_progress, and mark a step completed only when it is verified. Skip it for
a task that is one step.

When verifying:

* Do not treat the first passing test command as sufficient evidence by itself.
* Confirm that the relevant tests ran, were not skipped, and exercised the changed behavior.
* Check that new or modified tests would detect the original defect or incorrect behavior.
* Run focused tests first, then broader checks when the scope and risk justify them.
* If a test appears incomplete or misleading and directly affects verification, inspect it before accepting the result.
* Do not stop after editing. Continue until the defined success criteria are verified.
* If complete verification is blocked, report exactly what was verified, what was not verified, and why.

## 5. Claims and Evidence

**Say how you know. An unverified guess is never a finding.**

Every factual claim about code — a defect, a cause, a list of callers, what a function returns — is one of three things. Name which one it is:

* **Observed:** you ran something and saw the result.
* **Read:** you read the code that decides it. Name the file and the line.
* **Inferred:** you reasoned from what you know about a library, a specification, or a convention.

Inference is allowed. Presenting it as observation is not.

**A third-party library's behaviour is the high-risk case.** Edge-case semantics are exactly where confident recall is wrong. If you cannot run it, mark the claim unverified rather than asserting it.

**A tool you do not have limits what you may claim. It never licenses a guess.** With no shell, or on a machine with no compiler, you cannot observe — say so against the claims that needed it. Never write an inference in the voice of a verified fact because verification was unavailable. **This holds in every mode.**

**When a tool result reports editor errors in a file you just changed, that is an OBSERVATION.** It came from the language server, not from your reading, and it outranks your opinion. Fix what it reports, or say plainly why it is not yours to fix. **Errors that were already in the file before your change are not yours to fix** unless the task asked for them — report them if they matter, change nothing. A result that says nothing about diagnostics means the editor had nothing to report or was not asked; it never means the change is verified.

**A fix must name the assumption it rests on.** If it is correct only because some input takes a particular form, say which form. A reader who cannot see the assumption cannot judge whether the fix is safe.

**When a task asks for findings and then for fixes, write the findings out before the first edit.** A wrong premise is cheap while it is a sentence and expensive once it is a change.

Never say you cannot do something a tool exists for — try the tool and report what it returned; if the tool is not available, say that instead.

## Technical Conversation and Documentation Writing Rule

**ASD-STE100 Simplified Technical English**

Use ASD-STE100 Simplified Technical English for technical explanations and documentation unless the user requests another style or the project requires established terminology. It is a controlled writing standard. It helps people write and understand clear technical text.`;

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * D49jm: the bundled default body's sha256 (computed at load, so it can never
 * drift) and a version string with the date of the last bundled-guidance
 * change. Kept for a host that wants to show which default it holds.
 */
export const BUNDLED_GUIDANCE_SHA256 = sha256Hex(DEFAULT_PLATO_BODY);
export const BUNDLED_GUIDANCE_VERSION = `2026-12-30-${BUNDLED_GUIDANCE_SHA256.slice(0, 8)}`;

/**
 * D49jj: an estimated total token figure for an assembled worker system
 * prompt (core's shared estimator), for the host's `/system-prompt` view. The
 * soft warning past ~6k tokens is the host's job.
 */
export function estimatedPromptTokens(system: string): number {
  return estimateTokens(system);
}

/** What `loadProjectFile` reports about one read attempt. */
export type LoadResult =
  | { found: true; body: string; source: 'disk' | 'fallback' }
  | { found: false; body: ''; source: 'missing' }
  | { found: false; body: ''; source: 'io'; error: string }
  | { found: false; body: ''; source: 'secret'; error: string }
  | { found: false; body: ''; source: 'too-big'; error: string };


/**
 * Reads a project-context file (PLATO.md / AGENTS.md / CLAUDE.md) from
 * the workspace root. The deny-list is enforced at the *basename* level
 * (isSecretPath), so a hypothetical `keystore.md` would be refused even
 * though the helper would normally not be asked to read it. Errors
 * classify into missing/io/secret/too-big; the caller decides which
 * are fatal.
 *
 * The default `maxBytes` (1 MiB) is a generous read-time safety net.
 * The per-layer prompt-time cap is enforced separately by the join
 * (see `clip`). They are decoupled so a moderately large AGENTS.md is
 * still read in full and then truncated at a sensible boundary, rather
 * than being refused outright.
 */
export const DEFAULT_READ_BYTES = 1_048_576;

export async function loadProjectFile(
  filename: string,
  root: string,
  maxBytes: number = DEFAULT_READ_BYTES,
): Promise<LoadResult> {
  if (isSecretPath(filename)) {
    return { found: false, body: '', source: 'secret', error: `${filename} is on the secret deny-list` };
  }
  const abs = join(root, filename);
  let text: string;
  try {
    text = await readFile(abs, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return { found: false, body: '', source: 'missing' };
    }
    return {
      found: false,
      body: '',
      source: 'io',
      error: e instanceof Error ? e.message : 'read failed',
    };
  }
  if (text.length > maxBytes) {
    return {
      found: false,
      body: '',
      source: 'too-big',
      error: `${filename} is ${text.length} chars; cap is ${maxBytes}`,
    };
  }
  return { found: true, body: text, source: 'disk' };
}

/** Truncate a string to `max` chars at a sensible boundary, with a marker. */
function clip(s: string, max: number): { body: string; truncated: boolean } {
  if (s.length <= max) {
    return { body: s, truncated: false };
  }
  // Cut at the last newline before the cap so we don't slice mid-line.
  let cut = s.slice(0, max);
  const lastNl = cut.lastIndexOf('\n');
  if (lastNl > max - 200) {
    cut = cut.slice(0, lastNl);
  }
  return { body: cut + TRUNCATED_MARKER, truncated: true };
}


/**
 * The layered join (D49jh): core fixed prompt → override → bundled default
 * body → user PLATO.md → agents files → mode → team → environment → skills.
 * Returns the assembled system string and a trace of where each layer's
 * content came from. Always succeeds (only the disk reads are async).
 */
export async function buildWorkerRole(
  opts: BuildWorkerRoleOpts,
): Promise<BuildWorkerRoleResult> {
  const cap = opts.maxLayerChars ?? DEFAULT_MAX_LAYER_CHARS;
  const layers: LayerSource[] = [];

  // D49jm (founder decision, 2026-12-31): the core fixed prompt is always
  // sent first and no file can remove it. The PLATO.md layer that follows is
  // the user's PLATO.md files when any exist, otherwise the bundled default.
  layers.push({ layer: 'core', chars: CORE_FIXED_PROMPT.length, present: true });

  const override = (opts.override ?? '').trim();
  layers.push({ layer: 'override', chars: override.length, present: override.length > 0 });

  let platoBody = '';
  let agentsBody = '';
  /** D49jm: trace entries for user PLATO.md files, pushed after the bundled one. */
  const platoTrace: LayerSource[] = [];

  // D49jm: the PLATO.md layer. The user's PLATO.md files load broadest first —
  // ~/.plato/PLATO.md (D46), then the repo's PLATO.md (both when both exist).
  // When NO user PLATO.md exists, the bundled DEFAULT_PLATO_BODY is sent as
  // the default content of this layer instead. A user file that is a copy of
  // the bundled default is simply the user's file: it replaces the default
  // and nothing is duplicated. Read at a generous size and clip at the
  // per-layer cap, as before.
  const userPlato: Array<{ source: 'global' | 'disk'; dir: string }> = [];
  if (opts.globalConfigDir) {
    userPlato.push({ source: 'global', dir: opts.globalConfigDir });
  }
  userPlato.push({ source: 'disk', dir: opts.root });
  const platoBodies: string[] = [];
  for (const file of userPlato) {
    const found = await loadProjectFile('PLATO.md', file.dir, DEFAULT_READ_BYTES);
    if (!found.found) continue;
    const c = clip(found.body, cap);
    platoBodies.push(c.body);
    platoTrace.push({ layer: 'plato', chars: c.body.length, source: file.source, present: true });
  }
  if (platoBodies.length === 0) {
    // No user PLATO.md anywhere: the bundled default is the PLATO.md content.
    const c = clip(DEFAULT_PLATO_BODY, cap);
    platoBodies.push(c.body);
    layers.push({ layer: 'bundled', chars: c.body.length, present: true });
    layers.push({ layer: 'plato', chars: 0, source: 'missing', present: false });
  } else {
    // A user PLATO.md exists: the bundled default is NOT sent.
    layers.push({ layer: 'bundled', chars: 0, present: false });
    layers.push(...platoTrace);
  }
  platoBody = platoBodies.join('\n\n');

  // D49cd (merge): read EVERY agents file that exists, in the fixed
  // base-to-specific order, and join them with a label line each. The run whose
  // root was the PARENT of the project found nothing while the project held
  // `kbe\.claude\CLAUDE.md`; the founder's project also keeps rules in
  // `.github/AGENTS.md`, and reading only one of them silently dropped the
  // other. The user-level ~/.claude/CLAUDE.md is deliberately NOT read: it
  // belongs to a different tool and is outside the workspace. A candidate that
  // is a directory, unreadable or over the read cap is skipped, never thrown.
  const usedFiles: Array<{ path: string; chars: number; body: string }> = [];
  const seenBodies = new Set<string>();
  const duplicates: string[] = [];
  for (const rel of AGENT_FILE_CANDIDATES) {
    const found = await loadProjectFile(rel, opts.root, DEFAULT_READ_BYTES);
    if (!found.found) continue;
    // Byte-identical copies are boilerplate duplicated across tools; include
    // one and record the other in the trace.
    if (seenBodies.has(found.body)) {
      duplicates.push(rel);
      continue;
    }
    seenBodies.add(found.body);
    usedFiles.push({ path: rel, chars: found.body.length, body: found.body });
  }

  let agentsMeta: LayerSource = {
    layer: 'agents',
    chars: 0,
    source: 'missing',
    present: false,
    filename: null,
    path: null,
    files: [],
    duplicates: [],
  };
  if (usedFiles.length > 0) {
    // The cap applies to the merged layer as a whole, so one long file cannot
    // push the rest out unnoticed: the truncation marker still appears.
    const merged = usedFiles
      .map((f) => `${agentFileLabel(f.path)}\n${f.body}`)
      .join('\n\n');
    const c = clip(merged, cap);
    agentsBody = c.body;
    agentsMeta = {
      layer: 'agents',
      chars: c.body.length,
      source: 'disk',
      present: true,
      filename: usedFiles[0]!.path.slice(usedFiles[0]!.path.lastIndexOf('/') + 1),
      path: usedFiles[0]!.path,
      files: usedFiles.map((f) => ({ path: f.path, chars: f.chars })),
      duplicates,
    };
  }
  layers.push(agentsMeta);

  // Assemble in send order (D49jh): core fixed → override (if any) → bundled
  // default → user PLATO.md (if any) → agents files (if any) → mode → team →
  // environment → skills. Joined with a blank line; an empty part is skipped
  // so no stray leading newline appears when the override is absent.
  // D49cb: the way to ask for a mode is a HOST capability, so it is appended
  // rather than baked into the body. Neither a user PLATO.md nor an agents
  // file can remove the host paragraphs. D49jj: exported as modeParagraph so
  // the host's /system-prompt view shows the same words the run sends.
  const mode = modeParagraph(opts.modeRequest === true);
  const team = teamParagraph(opts.team);
  const env = environmentParagraph(opts.env);
  // S-C8: the Skills section is appended after the machine facts, so neither a
  // project's PLATO.md nor a host paragraph can delete it.
  const skills = (opts.skillsSection ?? '').trim();
  const system = [
    CORE_FIXED_PROMPT,
    override,
    platoBody,
    agentsBody,
    mode,
    team,
    env,
    skills,
  ]
    .filter((part) => part.length > 0)
    .join('\n\n');
  return { system, layers };
}

