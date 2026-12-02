/**
 * The `skill` tool (S-C), 2026-12-02; shell blocks and `disallowed-tools`
 * added in phase 2 (D49gd).
 *
 * One meta tool: it reads an imported skill's text and adds it to the
 * conversation. Its shell blocks run through the HOST's shell runner, so every
 * one meets the same mode rule and approval card as a command the model typed;
 * core never spawns. The text it adds is instructions; every action those
 * instructions ask for is still gated by its own tool.
 *
 * The counters are the whole guard (S-C6): a skill body is text, so there is
 * nothing to return to. A load stopped by a command does not consume one.
 */
import type { CanonicalTool } from '../providers/types.js';
import { decideWithArgs, type Mode } from '../runtime/modes.js';
import { collectShellCommands } from './format.js';
import {
  DISALLOWED_LIST_IGNORED,
  disallowedToolSentence,
} from './disallowed.js';
import {
  expandSkillBodyWithShell,
  SKILL_BODY_MAX_CHARS,
  SkillShellBlockedError,
  SkillShellError,
  type ShellCommandOutcome,
} from './expand.js';
import { editDistance } from './registry.js';
import { buildListing, modelInvocable, type NamedSkill } from './registry.js';

export const SKILL_TOOL_NAME = 'skill';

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

/** One command a skill asks the host to run (phase 2, D49gd). */
export interface SkillCommandRequest {
  /** The skill's typed name, for the approval preview. */
  skill: string;
  /** The command after argument and `${CLAUDE_*}` substitution. */
  command: string;
  /** Position in the skill's body, from 0. */
  index: number;
}

/**
 * The host's shell runner: run the command exactly as the shell tool would,
 * with its mode rule and approval card, and report what happened.
 */
export type SkillCommandRunner = (
  request: SkillCommandRequest,
) => Promise<ShellCommandOutcome>;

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
  /** The live mode; used to block a plan-mode load before anything runs. */
  getMode?: () => Mode;
  /** The platform whose read-only shell rule plan mode uses. */
  platform?: NodeJS.Platform;
  /** The host's shell runner. Core never spawns. */
  runCommand?: SkillCommandRunner;
}

/** What the loop tells the run's runtime once it knows these (phase 2). */
export interface SkillRunBinding {
  getMode?: () => Mode;
  platform?: NodeJS.Platform;
  /** Every tool name the loop offered before any subtraction. */
  toolUniverse?: readonly string[];
}

/** One skill's contribution to the run's subtraction, in load order. */
interface LoadedSkill {
  name: string;
  tools: string[];
}

/**
 * A run's skill state: the imported set, the listing, the S-C6 counters, and
 * the `disallowed-tools` union (phase 2).
 * The host creates one per session and calls `beginRun` for each run.
 */
export class SkillRuntime {
  private readonly skills: readonly NamedSkill[];
  private readonly listing: { section: string; overflow: number };
  private readonly remainingTokens?: () => number | undefined;
  private readonly projectDir?: string;
  private readonly sessionId?: string;
  private readonly runCommand?: SkillCommandRunner;

  private getMode?: () => Mode;
  private platform?: NodeJS.Platform;
  private toolUniverse: readonly string[] = [];
  private loadedSkills: LoadedSkill[] = [];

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
    this.runCommand = opts.runCommand;
    this.getMode = opts.getMode;
    this.platform = opts.platform;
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
   * The loop calls this once it has built the offered tool list: the live mode
   * for the plan gate, the platform, and the universe the never-all rule needs.
   */
  bindRun(binding: SkillRunBinding): void {
    if (binding.getMode !== undefined) this.getMode = binding.getMode;
    if (binding.platform !== undefined) this.platform = binding.platform;
    if (binding.toolUniverse !== undefined) this.toolUniverse = [...binding.toolUniverse];
  }

  /**
   * Start a run. `initial` is the skill the person typed, when the run began
   * from `/name`; it counts toward the run cap (S-C6.3), its key blocks a
   * duplicate in the first turn (S-C6.1), and its `disallowed-tools` list is
   * active from the first turn (phase 2).
   */
  beginRun(initial?: { name: string; args?: string }): void {
    this.turnLoads = 0;
    this.runLoads = 0;
    this.loadedThisTurn.clear();
    this.loadedSkills = [];
    this.pendingInitial =
      initial === undefined ? undefined : { name: initial.name, args: initial.args ?? '' };
    if (initial !== undefined) {
      const skill = this.skills.find((s) => s.typed === initial.name);
      if (skill !== undefined) this.recordLoaded(skill);
    }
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

  /** The tool call (S-C4, S-C6, S-C7; phase 2 shell blocks). */
  async load(args: Record<string, unknown>): Promise<SkillToolResult> {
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

    // Phase 2: a body whose commands the host cannot run is not sent, rather
    // than sending instructions that cannot be followed. Hosts wire a runner in
    // their own lane; core never spawns.
    const commands = collectShellCommands(skill.body);
    if (commands.length > 0 && this.runCommand === undefined) {
      return {
        ok: false,
        output: `This host cannot run the shell commands in skill "${skill.typed}", so the skill was not sent.`,
      };
    }

    let expanded: { text: string; substituted: boolean };
    try {
      expanded = await expandSkillBodyWithShell({
        name: skill.typed,
        body: skill.body,
        args: argText,
        names: skill.argumentsList,
        skillDir: skill.dir,
        ...(this.projectDir === undefined ? {} : { projectDir: this.projectDir }),
        ...(this.sessionId === undefined ? {} : { sessionId: this.sessionId }),
        maxChars: SKILL_BODY_MAX_CHARS,
        // The plan gate runs on the SUBSTITUTED commands, before any of them
        // runs: a blocked load must have no side effect and must not consume a
        // counter, so the retry after request_mode is not refused (D49gd).
        beforeRun: (substitutedCommands) => {
          if (this.getMode?.() !== 'plan') return;
          const platform = this.platform ?? process.platform;
          for (const command of substitutedCommands) {
            if (decideWithArgs('shell', 'plan', { command }, platform) === 'deny') {
              throw new SkillShellBlockedError(command);
            }
          }
        },
        runCommand: (command, index) => {
          const runner = this.runCommand;
          if (runner === undefined) return Promise.resolve({ kind: 'failed' });
          return runner({ skill: skill.typed, command, index });
        },
      });
    } catch (e) {
      if (e instanceof SkillShellBlockedError) {
        return { ok: false, output: this.planBlockSentence(skill.typed, e.command) };
      }
      if (e instanceof SkillShellError) {
        return { ok: false, output: e.sentence };
      }
      throw e;
    }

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
    this.recordLoaded(skill);

    const output =
      `Base directory for this skill: ${skill.dir}\n` +
      `Imported from: ${skill.sourcePath}\n\n` +
      expanded.text;
    return { ok: true, output };
  }

  /**
   * The union of every loaded skill's `disallowed-tools`, first load wins for
   * the sentence, and a list that would remove EVERY tool is ignored and noted
   * (phase 2, D49gd). A later skill can never re-enable what an earlier one
   * removed.
   */
  private effectiveDisallowed(): {
    set: Set<string>;
    by: Map<string, string>;
    ignored: Map<string, string>;
  } {
    const set = new Set<string>();
    const by = new Map<string, string>();
    const ignored = new Map<string, string>();
    for (const entry of this.loadedSkills) {
      if (entry.tools.length === 0) continue;
      const would = new Set([...set, ...entry.tools]);
      if (
        this.toolUniverse.length > 0 &&
        this.toolUniverse.every((tool) => would.has(tool))
      ) {
        ignored.set(entry.name, DISALLOWED_LIST_IGNORED);
        continue;
      }
      for (const tool of entry.tools) {
        if (set.has(tool)) continue;
        set.add(tool);
        by.set(tool, entry.name);
      }
    }
    return { set, by, ignored };
  }

  /** Every tool the active skills removed. */
  disallowedTools(): ReadonlySet<string> {
    return this.effectiveDisallowed().set;
  }

  /** The skill that removed `tool`, if any. */
  disallowedBy(tool: string): string | undefined {
    return this.effectiveDisallowed().by.get(tool);
  }

  /** The model-facing refusal for a direct call, or null when it is allowed. */
  disallowedRefusal(tool: string): string | null {
    const by = this.disallowedBy(tool);
    return by === undefined ? null : disallowedToolSentence(by, tool);
  }

  /** Remove the active skills' tools from the offered list, per request. */
  filterOffered<T extends { name: string }>(tools: readonly T[]): T[] {
    const set = this.effectiveDisallowed().set;
    return tools.filter((tool) => !set.has(tool.name));
  }

  /** The card's note when this skill's list was ignored, else null. */
  disallowedNoteFor(name: string): string | null {
    return this.effectiveDisallowed().ignored.get(name) ?? null;
  }

  private recordLoaded(skill: NamedSkill): void {
    if (this.loadedSkills.some((entry) => entry.name === skill.typed)) return;
    this.loadedSkills.push({ name: skill.typed, tools: skill.disallowedTools });
  }

  /**
   * The block result when plan mode stops a command. It names the command and
   * the way forward (request_mode); the load did not consume a counter, so the
   * retry after the switch is not refused (D49gd).
   */
  private planBlockSentence(name: string, command: string): string {
    return `Skill "${name}" cannot run this command in plan mode: "${command}". Call request_mode to ask for edit mode, then load the skill again.`;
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
