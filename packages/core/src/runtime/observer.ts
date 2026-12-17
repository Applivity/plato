/**
 * Observer-AI v1 (D30): a second model that watches the coder run and
 * answers with exactly one JSON action. This module owns the prompt,
 * digest shaping, and response parsing — providers and the controller
 * are injected, so everything here is unit-testable without network.
 */
import type { ChatProvider, TurnResponse } from '../providers/types.js';
import { estimateCost, type ModelPrice } from './cost.js';

export type ObserverAction =
  | { action: 'noop' }
  | { action: 'guidance'; message: string }
  | { action: 'pause'; message?: string }
  | { action: 'cancel'; message?: string };

export interface ObserverOptions {
  model: string;
  /** Extra role text appended to the system prompt. */
  role?: string;
  /**
   * D49hd: the newest fold summary of a continuing conversation. Each check
   * is a fresh request, so without this a philosopher knows only the current
   * message while the worker also carries the conversation's memory.
   */
  recap?: string;
  guidance: boolean;
  pause: boolean;
  cancel: boolean;
  maxInterventions: number;
  /** D49hf: per-million price read from the provider's own model list. */
  price?: ModelPrice;
}

/**
 * D49hd: what a philosopher is told when Plato's own context is compacted
 * mid-run. The digest's 40-entry window and narration tail carry no signal
 * that earlier turns are now a summary, so a repeated action would read as a
 * mistake instead of memory loss.
 */
export const COMPACTED_DIGEST_NOTE =
  "Plato's earlier conversation was compacted into a summary; it may no longer remember earlier details.";

/** D49hd: the longest fold summary one check carries, in characters. */
export const RECAP_MAX_CHARS = 3000;

export interface DigestEntry {
  kind: 'tool' | 'text' | 'note';
  text: string;
}

/**
 * D49hg: bounded evidence from the run's own tool calls, sent to the
 * philosopher with the digest. A philosopher never reads the workspace itself;
 * code and test output are therefore attached per check and are NOT written
 * to the run record (the record keeps only `evidenceStats`).
 */
export interface ObserverEvidence {
  /** Recent successful edit excerpts, already bounded. */
  changes: string[];
  /** The latest failed tool/command output excerpt, already bounded. */
  failure?: string;
}

export interface ObserverEvidenceStats {
  changes: number;
  failure: boolean;
  chars: number;
}

/** Keep the four most recent changes; each is bounded to about 900 chars. */
export const EVIDENCE_MAX_CHANGES = 4;
export const EVIDENCE_CHANGE_MAX_CHARS = 900;
export const EVIDENCE_FAILURE_MAX_CHARS = 1200;

function clipHead(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function clipTail(text: string, max: number): string {
  return text.length <= max ? text : `…${text.slice(-(max - 1))}`;
}

function evidenceTarget(args: unknown): string {
  if (typeof args !== 'object' || args === null) {
    return '';
  }
  const a = args as Record<string, unknown>;
  if (typeof a['path'] === 'string') {
    return a['path'].slice(0, 120);
  }
  if (typeof a['command'] === 'string') {
    return a['command'].slice(0, 120);
  }
  return '';
}

function formatDiffEntries(
  entries: { path: string; diffs: unknown }[],
  max: number,
): string {
  const parts: string[] = [];
  for (const entry of entries) {
    const blocks: string[] = [];
    if (Array.isArray(entry.diffs)) {
      for (const raw of entry.diffs) {
        if (typeof raw !== 'object' || raw === null) continue;
        const block = raw as Record<string, unknown>;
        const search = block['search'];
        const replace = block['replace'];
        if (typeof search !== 'string' || typeof replace !== 'string') continue;
        blocks.push(
          `- ${search.replace(/\n/g, '\n  ')}\n+ ${replace.replace(/\n/g, '\n  ')}`,
        );
      }
    }
    parts.push(`--- ${entry.path}\n${blocks.join('\n')}`);
  }
  return clipHead(parts.join('\n'), max);
}

/** Formats a successful edit tool call as bounded change evidence. */
export function changeEvidence(tool: string, args: unknown): string | null {
  if (typeof args !== 'object' || args === null) {
    return null;
  }
  const a = args as Record<string, unknown>;
  if (
    tool === 'write_file' &&
    typeof a['path'] === 'string' &&
    typeof a['content'] === 'string'
  ) {
    return clipHead(`--- ${a['path']}\n${a['content']}`, EVIDENCE_CHANGE_MAX_CHARS);
  }
  if (tool === 'apply_diff' && typeof a['path'] === 'string' && Array.isArray(a['diffs'])) {
    return formatDiffEntries(
      [{ path: a['path'], diffs: a['diffs'] }],
      EVIDENCE_CHANGE_MAX_CHARS,
    );
  }
  if (tool === 'apply_patch' && Array.isArray(a['patches'])) {
    const entries: { path: string; diffs: unknown }[] = [];
    for (const raw of a['patches']) {
      if (typeof raw !== 'object' || raw === null) continue;
      const p = raw as Record<string, unknown>;
      if (typeof p['path'] !== 'string') continue;
      entries.push({ path: p['path'], diffs: p['diffs'] });
    }
    if (entries.length === 0) {
      return null;
    }
    return formatDiffEntries(entries, EVIDENCE_CHANGE_MAX_CHARS);
  }
  return null;
}

/** Formats a failed tool call's output as bounded failure evidence. */
export function failureEvidence(
  tool: string,
  args: unknown,
  output: unknown,
): string | null {
  if (typeof output !== 'string' || output.trim().length === 0) {
    return null;
  }
  const target = evidenceTarget(args);
  const header = `${tool}${target.length > 0 ? ` ${target}` : ''} failed:`;
  return `${header}\n${clipTail(output.trim(), EVIDENCE_FAILURE_MAX_CHARS)}`;
}

/** Small safe metadata stored in the run record instead of the evidence text. */
export function evidenceStats(
  evidence: ObserverEvidence | undefined,
): ObserverEvidenceStats | undefined {
  if (evidence === undefined) {
    return undefined;
  }
  const changes = evidence.changes.filter((c) => c.trim().length > 0);
  const failure = evidence.failure?.trim() ?? '';
  if (changes.length === 0 && failure.length === 0) {
    return undefined;
  }
  const chars =
    changes.reduce((sum, c) => sum + c.length, 0) + failure.length;
  return { changes: changes.length, failure: failure.length > 0, chars };
}

/**
 * A pause or a cancel message is read by the user as one notice row, so it
 * arrives as one line: whitespace runs collapse, and a long reply is cut at a
 * length that fits the row. `undefined` when the model wrote nothing usable,
 * so each host falls back to its own sentence instead of showing an empty
 * reason.
 */
function userFacing(text: string | undefined): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length === 0) {
    return undefined;
  }
  return one.length > 240 ? `${one.slice(0, 239)}…` : one;
}

const SYSTEM =
  'You are the observer of an AI coding agent (the "coder") working ' +
  'inside a user workspace. You see a digest of the run so far. Judge ' +
  'whether the coder needs steering. Answer with EXACTLY one line of ' +
  'JSON, nothing else: ' +
  '{"action":"noop"} if all is well (use this most of the time), ' +
  '{"action":"guidance","message":"..."} to inject a short instruction ' +
  'at the next safe point, ' +
  '{"action":"pause","message":"..."} to hold at the next safe point ' +
  'until the human resumes, ' +
  '{"action":"cancel","message":"..."} if the run is wrong or dangerous ' +
  'and must stop after the current tool call. Be ' +
  'conservative: intervene only when clearly warranted; never try to ' +
  'approve or execute anything yourself. ' +
  'The message on a pause or a cancel is read by the user exactly as you ' +
  'write it, with no other explanation, so it must say what you saw in the ' +
  'run and what the user should check or do next, in one plain sentence. ' +
  'Do not describe yourself or the rules you follow, and never name a file, ' +
  'command, or secret the digest does not show.';

/**
 * The only home for the default philosopher budget: how many interventions
 * each philosopher may make per run. DUO.yaml / ACADEMY.yaml
 * `maxInterventions` overrides it per philosopher.
 */
export const DEFAULT_MAX_INTERVENTIONS = 5;

export class ObserverAgent {
  interventions = 0;
  /** How many times the observer was consulted (healthy or not). */
  checks = 0;
  /** Consecutive provider failures; reset on the next success. */
  apiErrors = 0;
  /** Last provider error message, null while healthy. */
  lastError: string | null = null;
  /** Replies that were not parseable as one-line JSON (D33+). */
  parseErrors = 0;
  /**
   * Checks where the model used the whole reply allowance before it answered.
   * A reasoning model does this: its thinking is billed inside `maxTokens`, so
   * a 300-token allowance left the answer empty and the host reported it as an
   * unreadable reply. The two are different faults and are counted apart.
   */
  cutShort = 0;
  /** First 200 chars of the last unparseable reply, for diagnostics. */
  lastRaw: string | null = null;
  /** Actions the philosopher wanted but the tier config disabled (D33+). */
  degraded = 0;
  /** Metered philosopher usage (D33+): tokens across all checks. */
  inputTokens = 0;
  outputTokens = 0;
  /** Estimated USD across all checks; 0 when the model is unpriced. */
  costUsd = 0;
  private lastText = '';

  constructor(
    private readonly provider: ChatProvider,
    private readonly opts: ObserverOptions,
  ) {}

  get exhausted(): boolean {
    return this.interventions >= this.opts.maxInterventions;
  }

  /** Builds the condensed run digest for the model. */
  digest(task: string, entries: DigestEntry[], evidence?: ObserverEvidence): string {
    const lines = [`TASK: ${task}`];
    const recap = this.opts.recap?.trim() ?? '';
    if (recap.length > 0) {
      const shown =
        recap.length > RECAP_MAX_CHARS
          ? `${recap.slice(0, RECAP_MAX_CHARS - 1)}…`
          : recap;
      lines.push(`EARLIER CONVERSATION: ${shown}`);
    }
    for (const e of entries.slice(-40)) {
      lines.push(e.kind === 'tool' ? `[tool] ${e.text}` : `[${e.kind}] ${e.text}`);
    }
    const changes = (evidence?.changes ?? [])
      .map((c) => c.trim())
      .filter((c) => c.length > 0)
      .slice(-EVIDENCE_MAX_CHANGES);
    if (changes.length > 0) {
      lines.push('RECENT FILE CHANGES (truncated):');
      for (const change of changes) {
        lines.push(change);
      }
    }
    const failure = evidence?.failure?.trim() ?? '';
    if (failure.length > 0) {
      lines.push('LAST FAILED TOOL OUTPUT (truncated):');
      lines.push(failure);
    }
    // The coder's recent narration is the strongest steering signal: it says
    // what the coder believes it is doing. Keep the tail (most recent), not
    // the head (D33+ enrichment: was a 600-char cap).
    if (this.lastText.length > 0) {
      lines.push(
        `CODER RECENT REPLY (truncated to last 1500 chars): ${this.lastText.slice(-1500)}`,
      );
    }
    return lines.join('\n');
  }

  noteText(text: string): void {
    if (text.trim().length > 0) {
      this.lastText += (this.lastText ? '\n' : '') + text;
    }
  }

  /** Asks the observer for one action; permission tiers are enforced. */
  async observe(
    task: string,
    entries: DigestEntry[],
    evidence?: ObserverEvidence,
  ): Promise<ObserverAction> {
    if (this.exhausted) {
      return { action: 'noop' };
    }
    let raw: string;
    let stopReason: TurnResponse['stopReason'];
    this.checks += 1;
    try {
      const res = await this.provider.completeTurn({
        model: this.opts.model,
        // D45a: philosophers never see PLATO.md or AGENTS.md — their
        // system is the observer SYSTEM + their persona/academy role.
        // No buildWorkerRole call here; no root access needed.
        system: SYSTEM + (this.opts.role ? '\n' + this.opts.role : ''),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: this.digest(task, entries, evidence) },
            ],
          },
        ],
        tools: [],
        // D49eo: 300 was too small. A reasoning model bills its thinking
        // inside this allowance, so a dozen digest lines used all 300 on
        // reasoning and returned an empty answer. Measured 2026-11-25 on
        // deepseek-v4-pro: 620 output tokens at most, 300 always cut short,
        // 1200 clean. 2500 is four times the measured need and costs
        // nothing unless a model uses it.
        maxTokens: 2500,
      });
      stopReason = res.stopReason;
      raw =
        res.content.find((b) => b.type === 'text')?.text?.trim() ?? '';
      // Philosopher cost metering (D33+): usage rides here, not the bus.
      this.inputTokens += res.usage.inputTokens;
      this.outputTokens += res.usage.outputTokens;
      this.costUsd += estimateCost(this.opts.model, res.usage, this.opts.price).usd;
      this.apiErrors = 0;
      this.lastError = null;
    } catch (e) {
      this.apiErrors += 1;
      this.lastError = e instanceof Error ? e.message : 'observer error';
      return { action: 'noop' }; // observer failure never disturbs the run
    }

    // The allowance ran out before the model answered. The reply is empty or
    // partial because of the cap, not because the model wrote prose, so the
    // host must not report it as an unreadable reply.
    if (stopReason === 'max_tokens') {
      this.cutShort += 1;
      this.lastRaw = raw.slice(0, 200);
      return { action: 'noop' };
    }

    const parsed = this.parseAction(raw);
    if (parsed === null) {
      // Unparseable reply (e.g. prose with no JSON). Count it so the done
      // card can distinguish "chose noop" from "could not answer" (D33+).
      this.parseErrors += 1;
      this.lastRaw = raw.slice(0, 200);
      return { action: 'noop' };
    }
    // Tier enforcement (D30b): disabled verbs degrade to noop — but they
    // are counted (D33+), so "0 interventions" stays explainable.
    if (parsed.action === 'guidance' && !this.opts.guidance) {
      this.degraded += 1;
      return { action: 'noop' };
    }
    if (parsed.action === 'pause' && !this.opts.pause) {
      this.degraded += 1;
      return { action: 'noop' };
    }
    if (parsed.action === 'cancel' && !this.opts.cancel) {
      this.degraded += 1;
      return { action: 'noop' };
    }
    if (parsed.action !== 'noop') {
      this.interventions += 1;
    }
    return parsed;
  }

  /** Accepts the JSON with or without surrounding prose/fences. */
  private parseAction(raw: string): ObserverAction | null {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) {
      return null;
    }
    try {
      const obj = JSON.parse(raw.slice(start, end + 1)) as {
        action?: unknown;
        message?: unknown;
      };
      const msg =
        typeof obj.message === 'string' ? obj.message.slice(0, 500) : undefined;
      switch (obj.action) {
        case 'noop':
          return { action: 'noop' };
        case 'guidance':
          return typeof msg === 'string' && msg.length > 0
            ? { action: 'guidance', message: msg }
            : null;
        case 'pause':
          return { action: 'pause', message: userFacing(msg) };
        case 'cancel':
          return { action: 'cancel', message: userFacing(msg) };
        default:
          return null;
      }
    } catch {
      return null;
    }
  }
}
