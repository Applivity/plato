/**
 * The `skill` tool (S-C), 2026-12-02.
 *
 * One meta tool: it reads an imported skill's text and adds it to the
 * conversation. It touches no workspace, network or process, so it is allowed
 * in plan, edit and auto (S-C3). The text it adds is instructions; every action
 * those instructions ask for is still gated by its own tool and the normal
 * approval card (S-G1).
 *
 * The counters are the whole guard (S-C6): a skill body is text, so there is
 * nothing to return to.
 */
import type { CanonicalTool } from '../providers/types.js';
import { editDistance } from './registry.js';
import { buildListing, modelInvocable, type NamedSkill } from './registry.js';
import { expandSkillBody } from './expand.js';

export const SKILL_TOOL_NAME = 'skill';

/** A skill body over this many characters is refused at invocation (S-C6.4). */
export const SKILL_BODY_MAX_CHARS = 128_000;

/** The three counters of S-C6. */
export const MAX_SKILL_LOADS_PER_TURN = 3;
export const MAX_SKILL_LOADS_PER_RUN = 6;

/** Structurally a ToolOutcome; kept local so this module needs no tool import. */
export interface SkillToolResult {
  ok: boolean;
  output: string;
}

/** The tool contract, exactly as the specification pins it (S-C1). */
export function skillToolDeclaration(): CanonicalTool {
  return {
    name: SKILL_TOOL_NAME,
    description:
      "Load a skill's instructions by name. The skills you may load are listed in the Skills section of your instructions. Pass the skill's arguments in args; Plato fills them into the skill's text the same way a person's /name line does.",
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        args: { type: 'string' },
      },
      required: ['name'],
    },
  };
}

export interface SkillRuntimeOptions {
  /** Every imported skill, with enabled state resolved (S-C9). */
  skills: readonly NamedSkill[];
  /** `${CLAUDE_PROJECT_DIR}` (S-B7). */
  projectDir?: string;
  /** `${CLAUDE_SESSION_ID}` (S-B7). */
  sessionId?: string;
  /**
   * Tokens left in the model's context, when the window is known. Rule 5 uses
   * it; absent, the rule cannot fire (the window is unknown, S-C6.5).
   */
  remainingTokens?: () => number | undefined;
}

/**
 * A run's skill state: the imported set, the listing, and the S-C6 counters.
 * The host creates one per run (or per session and calls `beginRun`).
 */
export class SkillRuntime {
  private readonly skills: readonly NamedSkill[];
  private readonly listing: { section: string; overflow: number };
  private readonly remainingTokens?: () => number | undefined;
  private readonly projectDir?: string;
  private readonly sessionId?: string;

  private turnLoads = 0;
  private runLoads = 0;
  private loadedThisTurn = new Set<string>();
  private pendingInitial: { name: string; args: string } | undefined;

  constructor(opts: SkillRuntimeOptions) {
    this.skills = opts.skills;
    this.listing = buildListing(opts.skills);
    this.remainingTokens = opts.remainingTokens;
    this.projectDir = opts.projectDir;
    this.sessionId = opts.sessionId;
  }

  /** The prompt section (S-C8..S-C10); '' when no skill may be listed. */
  listingSection(): string {
    return this.listing.section;
  }

  /** How many skills the whole-listing cap cut (S-F5). */
  overflowCount(): number {
    return this.listing.overflow;
  }

  /** True when at least one enabled, model-invocable skill exists (S-C2). */
  hasModelInvocable(): boolean {
    return modelInvocable(this.skills).length > 0;
  }

  /** Every name the model may pass, for a host's diagnostics. */
  loadableNames(): string[] {
    return modelInvocable(this.skills).map((s) => s.typed);
  }

  /**
   * Start a run. `initial` is the skill the person typed, when the run began
   * from `/name`; it counts toward the run cap (S-C6.3) and its key blocks a
   * duplicate in the first turn (S-C6.1).
   */
  beginRun(initial?: { name: string; args?: string }): void {
    this.turnLoads = 0;
    this.runLoads = 0;
    this.loadedThisTurn.clear();
    this.pendingInitial =
      initial === undefined ? undefined : { name: initial.name, args: initial.args ?? '' };
  }

  /** Start a turn: the per-turn duplicate set and counter reset (S-C6.1/.2). */
  beginTurn(): void {
    this.turnLoads = 0;
    this.loadedThisTurn.clear();
    if (this.pendingInitial !== undefined) {
      this.loadedThisTurn.add(`${this.pendingInitial.name}\u0000${this.pendingInitial.args}`);
      this.runLoads = 1;
      this.pendingInitial = undefined;
    }
  }

  /** The tool call (S-C4, S-C6, S-C7). */
  load(args: Record<string, unknown>): SkillToolResult {
    const rawName = args['name'];
    const name = typeof rawName === 'string' ? rawName : '';
    const rawArgs = args['args'];
    const argText = typeof rawArgs === 'string' ? rawArgs : '';

    const skill = this.skills.find((s) => s.enabled && s.typed === name);
    if (skill === undefined) {
      return { ok: false, output: this.unknownSentence(name) };
    }

    if (skill.disableModelInvocation) {
      return {
        ok: false,
        output:
          `Skill ${skill.typed} cannot be used with the skill tool due to disable-model-invocation. ` +
          `The person can run /${skill.typed} themselves. Do not replicate this skill's workflow by ` +
          'other means — it is reserved for explicit user invocation.',
      };
    }

    const key = `${skill.typed}\u0000${argText}`;
    if (this.loadedThisTurn.has(key)) {
      return {
        ok: false,
        output: `Skill "${skill.typed}" is already loaded in this turn. Continue with it.`,
      };
    }
    if (this.turnLoads >= MAX_SKILL_LOADS_PER_TURN) {
      return {
        ok: false,
        output: `This turn has loaded ${MAX_SKILL_LOADS_PER_TURN} skills. Continue with what you have.`,
      };
    }
    if (this.runLoads >= MAX_SKILL_LOADS_PER_RUN) {
      return {
        ok: false,
        output: `This run has loaded ${MAX_SKILL_LOADS_PER_RUN} skills. Continue with what you have.`,
      };
    }
    if (skill.body.length > SKILL_BODY_MAX_CHARS) {
      return {
        ok: false,
        output: `Skill "${skill.typed}" is too long to load (${skill.body.length} characters).`,
      };
    }

    const expanded = expandSkillBody({
      body: skill.body,
      args: argText,
      names: skill.argumentsList,
      skillDir: skill.dir,
      projectDir: this.projectDir,
      sessionId: this.sessionId,
    });

    if (this.remainingTokens !== undefined) {
      const remaining = this.remainingTokens();
      if (remaining !== undefined) {
        const estimate = Math.ceil(expanded.text.length / 4);
        if (estimate > remaining) {
          return {
            ok: false,
            output: `Skill "${skill.typed}" does not fit in the context that is left.`,
          };
        }
      }
    }

    this.loadedThisTurn.add(key);
    this.turnLoads++;
    this.runLoads++;

    const output =
      `Base directory for this skill: ${skill.dir}\n` +
      `Imported from: ${skill.sourcePath}\n\n` +
      expanded.text;
    return { ok: true, output };
  }

  /**
   * `Unknown skill: <name>`, plus the one suggestion when exactly one enabled,
   * model-invocable skill is within edit distance 2 (S-C4).
   */
  private unknownSentence(name: string): string {
    const base = `Unknown skill: ${name}`;
    const close = modelInvocable(this.skills)
      .map((s) => ({ typed: s.typed, distance: editDistance(name.toLowerCase(), s.typed.toLowerCase(), 2) }))
      .filter((c) => c.distance <= 2);
    if (close.length !== 1) return base;
    return `${base} Did you mean ${close[0]!.typed}?`;
  }
}
