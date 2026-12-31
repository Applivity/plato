import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import * as workerRole from '../src/runtime/workerRole.js';
import {
  buildWorkerRole,
  BUNDLED_GUIDANCE_SHA256,
  BUNDLED_GUIDANCE_VERSION,
  CORE_FIXED_PROMPT,
  DEFAULT_PLATO_BODY,
  DEFAULT_MAX_LAYER_CHARS,
  environmentParagraph,
  estimatedPromptTokens,
  loadProjectFile,
  modeParagraph,
  teamParagraph,
} from '../src/runtime/workerRole.js';
import { shellDescription, shellInvocation } from '../src/tools/shellPlatform.js';
import { ObserverAgent } from '../src/runtime/observer.js';
import type { DigestEntry } from '../src/runtime/observer.js';
import type { ChatProvider } from '../src/providers/types.js';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'plato-workerrole-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(rel: string, body: string): void {
  const full = join(dir, rel);
  const parent = full.slice(0, full.lastIndexOf('/'));
  if (parent !== full) {
    mkdirSync(parent, { recursive: true });
  }
  writeFileSync(full, body, 'utf8');
}


describe('loadProjectFile', () => {
  it('reads an on-disk file under the cap', async () => {
    write('PLATO.md', 'disk plato');
    const r = await loadProjectFile('PLATO.md', dir);
    expect(r).toEqual({ found: true, body: 'disk plato', source: 'disk' });
  });

  it('returns missing when the file is absent', async () => {
    const r = await loadProjectFile('PLATO.md', dir);
    expect(r).toEqual({ found: false, body: '', source: 'missing' });
  });

  it('refuses secret deny-list names even at the basename', async () => {
    write('keystore.properties', 'should be ignored');
    const r = await loadProjectFile('keystore.properties', dir);
    expect(r.found).toBe(false);
    if (!r.found) {
      expect(r.source).toBe('secret');
    }
  });

  it('flags files that exceed the per-layer cap', async () => {
    write('AGENTS.md', 'x'.repeat(DEFAULT_MAX_LAYER_CHARS + 10));
    const r = await loadProjectFile('AGENTS.md', dir, DEFAULT_MAX_LAYER_CHARS);
    expect(r.found).toBe(false);
    if (!r.found) {
      expect(r.source).toBe('too-big');
    }
  });

  it('accepts nested paths via the parent dir', async () => {
    // loadProjectFile takes a basename-style arg, but root can be any dir.
    // Sanity: a file directly in root reads fine.
    write('CLAUDE.md', 'alias');
    const r = await loadProjectFile('CLAUDE.md', dir);
    expect(r).toEqual({ found: true, body: 'alias', source: 'disk' });
  });
});


describe('buildWorkerRole', () => {
  // D49jh: with no files the prompt is still the core fixed prompt followed
  // by the bundled default body; the user PLATO.md layer is simply absent.
  it('sends the core fixed prompt and the bundled default when no files exist', async () => {
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain(CORE_FIXED_PROMPT);
    expect(r.system).toContain(DEFAULT_PLATO_BODY);
    expect(r.layers.find((l) => l.layer === 'core')?.present).toBe(true);
    expect(r.layers.find((l) => l.layer === 'bundled')?.present).toBe(true);
    expect(r.layers.find((l) => l.layer === 'plato')?.source).toBe('missing');
    expect(r.layers.find((l) => l.layer === 'agents')?.source).toBe('missing');
  });

  it('uses on-disk PLATO.md when present', async () => {
    write('PLATO.md', 'PROJECT TUNING: be terse.');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('PROJECT TUNING: be terse.');
    expect(r.layers.find((l) => l.layer === 'plato')?.source).toBe('disk');
  });

  it('uses the global ~/.plato PLATO.md when the project has none (D46)', async () => {
    const global = mkdtempSync(join(tmpdir(), 'plato-global-'));
    try {
      writeFileSync(join(global, 'PLATO.md'), 'GLOBAL TUNING: be concise.');
      const r = await buildWorkerRole({ root: dir, globalConfigDir: global });
      expect(r.system).toContain('GLOBAL TUNING: be concise.');
      expect(r.layers.find((l) => l.layer === 'plato')?.source).toBe('global');
    } finally {
      rmSync(global, { recursive: true, force: true });
    }
  });

  // D49jj (founder approved): both user files load when both exist, broadest
  // first — ~/.plato/PLATO.md, then the repo PLATO.md. D46 loaded global only
  // as a fallback; that stops.
  it('loads the global ~/.plato/PLATO.md AND the project PLATO.md, global first (D49jj)', async () => {
    const global = mkdtempSync(join(tmpdir(), 'plato-global-'));
    try {
      write('PLATO.md', 'PROJECT-LAYER');
      writeFileSync(join(global, 'PLATO.md'), 'GLOBAL-LAYER');
      const r = await buildWorkerRole({ root: dir, globalConfigDir: global });
      expect(r.system).toContain('PROJECT-LAYER');
      expect(r.system).toContain('GLOBAL-LAYER');
      expect(r.system.indexOf('GLOBAL-LAYER')).toBeLessThan(r.system.indexOf('PROJECT-LAYER'));
      const plato = r.layers.filter((l) => l.layer === 'plato');
      expect(plato.map((l) => l.source)).toEqual(['global', 'disk']);
      expect(plato.every((l) => l.present)).toBe(true);
    } finally {
      rmSync(global, { recursive: true, force: true });
    }
  });

  it('reads AGENTS.md when present', async () => {
    write('AGENTS.md', 'AGENTS BODY: build with gradle.');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('AGENTS BODY: build with gradle.');
    expect(r.layers.find((l) => l.layer === 'agents')?.source).toBe('disk');
  });

  it('falls back to CLAUDE.md when AGENTS.md is missing', async () => {
    write('CLAUDE.md', 'CLAUDE BODY: run vitest.');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('CLAUDE BODY: run vitest.');
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.source).toBe('disk');
    if (agents && agents.source === 'disk') {
      expect(agents.filename).toBe('CLAUDE.md');
    }
  });

  it('includes both AGENTS.md and CLAUDE.md, the root AGENTS first', async () => {
    write('AGENTS.md', 'AGENTS FIRST');
    write('CLAUDE.md', 'CLAUDE SECOND');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('AGENTS FIRST');
    expect(r.system).toContain('CLAUDE SECOND');
    expect(r.system.indexOf('AGENTS FIRST')).toBeLessThan(r.system.indexOf('CLAUDE SECOND'));
  });

  /**
   * D49cd: a real run's workspace root was the parent of the project, so the
   * root-only lookup found nothing while the project kept its instructions in
   * `kbe\.claude\CLAUDE.md` and `kbe\.github\AGENTS.md`. Projects keep these
   * where their own tooling expects them; the reader must look there.
   */
  it('reads .github/AGENTS.md when the root has neither file', async () => {
    write('.github/AGENTS.md', 'GITHUB AGENTS BODY');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('GITHUB AGENTS BODY');
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.source).toBe('disk');
    if (agents && agents.source === 'disk') {
      expect(agents.filename).toBe('AGENTS.md');
      expect(agents.path).toBe('.github/AGENTS.md');
    }
  });

  it('reads .claude/CLAUDE.md when nothing earlier exists', async () => {
    write('.claude/CLAUDE.md', 'CLAUDE TOOL BODY');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('CLAUDE TOOL BODY');
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.source).toBe('disk');
    if (agents && agents.source === 'disk') {
      expect(agents.path).toBe('.claude/CLAUDE.md');
    }
  });

  it('includes all four locations in the documented merge order', async () => {
    write('.claude/CLAUDE.md', 'FOURTH-TOOL');
    write('CLAUDE.md', 'THIRD-ROOT');
    write('.github/AGENTS.md', 'SECOND-GITHUB');
    write('AGENTS.md', 'FIRST-AGENTS');
    const r = await buildWorkerRole({ root: dir });
    const at = (s: string) => r.system.indexOf(s);
    expect(at('FIRST-AGENTS')).toBeGreaterThan(-1);
    expect(at('FIRST-AGENTS')).toBeLessThan(at('SECOND-GITHUB'));
    expect(at('SECOND-GITHUB')).toBeLessThan(at('THIRD-ROOT'));
    expect(at('THIRD-ROOT')).toBeLessThan(at('FOURTH-TOOL'));
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.path).toBe('AGENTS.md');
    if (agents && agents.source === 'disk') {
      expect(agents.files.map((f) => f.path)).toEqual([
        'AGENTS.md',
        '.github/AGENTS.md',
        'CLAUDE.md',
        '.claude/CLAUDE.md',
      ]);
    }
  });

  it('keeps the root CLAUDE.md section before the .claude one', async () => {
    write('CLAUDE.md', 'ROOT CLAUDE');
    write('.claude/CLAUDE.md', 'NESTED CLAUDE');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('ROOT CLAUDE');
    expect(r.system).toContain('NESTED CLAUDE');
    expect(r.system.indexOf('ROOT CLAUDE')).toBeLessThan(r.system.indexOf('NESTED CLAUDE'));
  });

  it('still reports missing, with no filename or path, when no location exists', async () => {
    const r = await buildWorkerRole({ root: dir });
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.present).toBe(false);
    expect(agents?.source).toBe('missing');
    if (agents && agents.source === 'missing') {
      expect(agents.filename).toBeNull();
      expect(agents.path).toBeNull();
    }
  });

  it('treats a nested entry that is a DIRECTORY as absent, without throwing', async () => {
    mkdirSync(join(dir, '.claude', 'CLAUDE.md'), { recursive: true });
    const r = await buildWorkerRole({ root: dir });
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.source).toBe('missing');
    expect(r.system).toContain(DEFAULT_PLATO_BODY);
  });

  it('joins layers in the spec order: override >> PLATO >> AGENTS', async () => {
    write('PLATO.md', 'PLATO-MID');
    write('AGENTS.md', 'AGENTS-END');
    const r = await buildWorkerRole({ override: 'OVERRIDE-TOP', root: dir });
    expect(r.system.indexOf('OVERRIDE-TOP')).toBeLessThan(r.system.indexOf('PLATO-MID'));
    expect(r.system.indexOf('PLATO-MID')).toBeLessThan(r.system.indexOf('AGENTS-END'));
  });

  it('skips empty layers (no stray leading newline when no override)', async () => {
    write('PLATO.md', 'P');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system.startsWith('\n')).toBe(false);
    expect(r.system).toContain('P');
  });

  it('skips the override layer when it is empty', async () => {
    write('PLATO.md', 'P');
    const r = await buildWorkerRole({ override: '   ', root: dir });
    const override = r.layers.find((l) => l.layer === 'override');
    expect(override?.present).toBe(false);
  });

  it('truncates oversized layers at a sensible boundary with a marker', async () => {
    // Build a giant AGENTS.md and force a small cap via the helper.
    const big = Array.from({ length: 200 }, (_, i) => `line ${i} some text`).join('\n');
    write('AGENTS.md', big);
    const r = await buildWorkerRole({ root: dir, maxLayerChars: 400 });
    const agents = r.layers.find((l) => l.layer === 'agents');
    expect(agents?.source).toBe('disk');
    if (agents && agents.source === 'disk') {
      expect(agents.chars).toBeLessThanOrEqual(400 + 30); // marker length slack
    }
    expect(r.system).toContain('[…truncated…]');
  });

  it('truncates an oversized on-disk PLATO.md (read succeeds, clip at cap)', async () => {
    write('PLATO.md', 'y'.repeat(DEFAULT_MAX_LAYER_CHARS + 200));
    const r = await buildWorkerRole({ root: dir });
    const plato = r.layers.find((l) => l.layer === 'plato');
    expect(plato?.source).toBe('disk');
    expect(r.system).toContain('[…truncated…]');
    // The truncation marker plus the slice should still be ~cap-sized.
    if (plato && plato.source === 'disk') {
      expect(plato.chars).toBeLessThanOrEqual(DEFAULT_MAX_LAYER_CHARS + 30);
    }
  });

  it('returns a layer trace with stable shape (core/override/bundled/plato/agents)', async () => {
    const r = await buildWorkerRole({ root: dir });
    expect(r.layers.map((l) => l.layer)).toEqual(['core', 'override', 'bundled', 'plato', 'agents']);
  });
});

/**
 * D49cd (merge). The founder's own project keeps rules in BOTH
 * `.github/AGENTS.md` and `.claude/CLAUDE.md`. The first-found rule read one
 * and silently dropped the other, so a rule existed in his repository and
 * never reached the model. Every file that exists now joins the prompt, in a
 * fixed base-to-specific order, each under a line naming where it came from.
 */
describe('the agents layer is a merge, not a choice (D49cd)', () => {
  const agentsOf = (r: Awaited<ReturnType<typeof buildWorkerRole>>) =>
    r.layers.find((l) => l.layer === 'agents');

  it('reads the .claude file alone and labels it', async () => {
    write('.claude/CLAUDE.md', 'ONLY-TOOL-RULE');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('ONLY-TOOL-RULE');
    expect(r.system).toContain('From .claude/CLAUDE.md:');
  });

  it('reads all four files, in the fixed order, each labelled', async () => {
    write('AGENTS.md', 'MARK-ROOT-AGENTS');
    write('.github/AGENTS.md', 'MARK-GITHUB-AGENTS');
    write('CLAUDE.md', 'MARK-ROOT-CLAUDE');
    write('.claude/CLAUDE.md', 'MARK-CLAUDE-TOOL');
    const r = await buildWorkerRole({ root: dir });
    const order = [
      'From AGENTS.md (project root):',
      'From .github/AGENTS.md:',
      'From CLAUDE.md (project root):',
      'From .claude/CLAUDE.md:',
    ];
    const positions = order.map((label) => r.system.indexOf(label));
    for (const p of positions) expect(p).toBeGreaterThan(-1);
    for (let i = 1; i < positions.length; i += 1) {
      expect(positions[i - 1]!).toBeLessThan(positions[i]!);
    }
    for (const marker of ['MARK-ROOT-AGENTS', 'MARK-GITHUB-AGENTS', 'MARK-ROOT-CLAUDE', 'MARK-CLAUDE-TOOL']) {
      expect(r.system).toContain(marker);
    }
  });

  it('includes byte-identical files once and records the duplicate', async () => {
    const same = 'IDENTICAL-RULE\nSecond line.\n';
    write('CLAUDE.md', same);
    write('.claude/CLAUDE.md', same);
    const r = await buildWorkerRole({ root: dir });
    expect(r.system.split('IDENTICAL-RULE').length - 1).toBe(1);
    const agents = agentsOf(r);
    expect(agents?.source).toBe('disk');
    if (agents && agents.source === 'disk') {
      expect(agents.files.map((f) => f.path)).toEqual(['CLAUDE.md']);
      expect(agents.duplicates).toEqual(['.claude/CLAUDE.md']);
    }
  });

  it('truncates the MERGED body with the marker, the first file intact', async () => {
    const first = `FIRST-${'a'.repeat(280)}`;
    const second = `SECOND-${'b'.repeat(280)}`;
    write('AGENTS.md', first);
    write('.claude/CLAUDE.md', second);
    const r = await buildWorkerRole({ root: dir, maxLayerChars: 400 });
    expect(r.system).toContain('[…truncated…]');
    expect(r.system).toContain(first);
    const agents = agentsOf(r);
    if (agents && agents.source === 'disk') {
      expect(agents.chars).toBeLessThanOrEqual(400 + 30);
      expect(agents.files).toHaveLength(2);
    }
  });

  it('skips a directory, uses the next file, and does not throw', async () => {
    mkdirSync(join(dir, 'AGENTS.md'), { recursive: true });
    write('.github/AGENTS.md', 'NEXT-CANDIDATE');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('NEXT-CANDIDATE');
    expect(r.system).toContain('From .github/AGENTS.md:');
  });

  it('reports nothing present, with an empty trace', async () => {
    const r = await buildWorkerRole({ root: dir });
    const agents = agentsOf(r);
    expect(agents?.present).toBe(false);
    expect(agents?.source).toBe('missing');
    if (agents && agents.source === 'missing') {
      expect(agents.files).toEqual([]);
      expect(agents.duplicates).toEqual([]);
    }
  });

  it('never reads a user-level ~/.claude/CLAUDE.md', async () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'plato-fake-home-'));
    try {
      mkdirSync(join(fakeHome, '.claude'), { recursive: true });
      writeFileSync(join(fakeHome, '.claude', 'CLAUDE.md'), 'USER-LEVEL-RULE');
      const r = await buildWorkerRole({ root: dir, globalConfigDir: fakeHome });
      expect(r.system).not.toContain('USER-LEVEL-RULE');
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('keeps PLATO.md ahead of the agents body', async () => {
    write('PLATO.md', 'PLATO-RULE');
    write('.claude/CLAUDE.md', 'AGENTS-RULE');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system.indexOf('PLATO-RULE')).toBeLessThan(r.system.indexOf('AGENTS-RULE'));
  });
});


/**
 * D49ae. The bundled prompt told the model to report what it could not verify —
 * but only once, for the whole report. A real run then wrote one correct caveat
 * ("I could not compile anything") beside a wrong CONFIRMED claim about what
 * SimpleDateFormat emits, and the fix rested on that claim.
 *
 * The missing rule was per-claim, and mode-independent: an unavailable tool
 * limits what you may claim, it does not license a guess. `edit` mode denies the
 * shell — so if accuracy depended on the mode, `edit` would be the mode where
 * findings are least trustworthy, which is backwards.
 */
/**
 * D49ah. The tool alone is not the feature: the plan exists to survive a long
 * run, and the model only reaches for it if the prompt says so. A tool the model
 * is never told to use is a panel the user never sees — so the instruction is
 * asserted here, next to the guideline it extends ("for multi-step tasks, state a
 * brief plan").
 */
describe('the worker prompt tells the model to keep its plan (D49ah, D49jh P8)', () => {
  // D49jh (P8, founder text): the todo paragraph is shorter because the
  // todo_write schema already carries the same rules. Whitespace is collapsed
  // so the hard-wrapped source does not split a phrase.
  const one = DEFAULT_PLATO_BODY.replace(/\s+/g, ' ');

  it('sends the plan to the tool, not only into the reply', () => {
    expect(one).toContain('Record the plan with todo_write');
  });

  it('carries the rules that keep the list honest', () => {
    expect(one).toContain('Send the whole list each time');
    expect(one).toContain('keep exactly one step in_progress');
    expect(one).toContain('mark a step completed only when it is verified');
  });

  // The tool is not for a one-step task; a prompt that demanded it always would
  // make the panel noise and cost a turn per trivial ask.
  it('exempts a task that is one step', () => {
    expect(one).toContain('Skip it for a task that is one step');
  });
});

describe('the worker prompt requires per-claim evidence (D49ae)', () => {
  it('names the three kinds of claim', () => {
    expect(DEFAULT_PLATO_BODY).toContain('Observed:');
    expect(DEFAULT_PLATO_BODY).toContain('Read:');
    expect(DEFAULT_PLATO_BODY).toContain('Inferred:');
  });

  it('calls third-party library behaviour the high-risk case', () => {
    expect(DEFAULT_PLATO_BODY).toContain(
      "A third-party library's behaviour is the high-risk case",
    );
  });

  // The founder's constraint, in the words that make it hold in every mode.
  it('makes a missing tool a limit on claims, never a licence to guess', () => {
    expect(DEFAULT_PLATO_BODY).toContain('It never licenses a guess');
    expect(DEFAULT_PLATO_BODY).toContain('This holds in every mode');
  });

  it('requires a fix to name the assumption it rests on', () => {
    expect(DEFAULT_PLATO_BODY).toContain(
      'A fix must name the assumption it rests on',
    );
  });

  it('asks for findings before the first edit', () => {
    expect(DEFAULT_PLATO_BODY).toContain(
      'write the findings out before the first edit',
    );
  });
});

/**
 * A named thing that cannot be found is not proved absent. Three real runs on a
 * Windows machine were asked for the folders in a share they were told as
 * `ukhan-win-share`: the model tried the workgroup, then name resolution, then
 * concluded the share did not exist. With the server named, one enumeration
 * found it at once. The rule belongs beside the other evidence claims: a guess
 * that failed is not a search.
 */
describe('the worker prompt forbids reading absence from a failed guess', () => {
  it('states the rule', () => {
    expect(DEFAULT_PLATO_BODY).toContain('Absence is not proved.');
  });

  it('says to enumerate what the machine already knows', () => {
    expect(DEFAULT_PLATO_BODY).toContain('enumerate what the machine already knows');
  });

  it('keeps the key sentence', () => {
    expect(DEFAULT_PLATO_BODY).toContain('a guess that failed is not a search');
  });

  it('asks for the checks to be reported', () => {
    expect(DEFAULT_PLATO_BODY).toContain('Say what you checked');
  });
});

/**
 * Facts about the machine are HOST facts, appended after the body like the mode
 * and team paragraphs — so a project's PLATO.md can replace the body without
 * deleting what the model needs to know about the shell it runs in.
 */
describe('the worker prompt states the environment', () => {
  it('names the operating system, the derived shell and the root when supplied', async () => {
    const r = await buildWorkerRole({
      root: dir,
      env: { platform: 'win32', root: 'C:\\work' },
    });
    expect(r.system).toContain('Environment: this run is on Windows (win32).');
    expect(r.system).toContain('The shell tool runs cmd.exe via %COMSPEC%.');
    // D49jq: the multi-root sentence names the root as the first folder.
    expect(r.system).toContain(
      'The workspace root is C:\\work (the first folder when the window has several open); the file tools work only inside that root, and the shell does not.',
    );
  });

  it('names the right shell on a POSIX platform', async () => {
    const r = await buildWorkerRole({
      root: dir,
      env: { platform: 'linux', root: '/work' },
    });
    expect(r.system).toContain('this run is on Linux (linux)');
    expect(r.system).toContain('The shell tool runs /bin/bash -c.');
  });

  it('states /bin/bash -c on macOS too, from the same invocation the executor uses', async () => {
    const r = await buildWorkerRole({
      root: dir,
      env: { platform: 'darwin', root: dir },
    });
    expect(r.system).toContain('The shell tool runs /bin/bash -c.');
  });

  it('appends the facts after the body, so a project PLATO.md cannot delete them', async () => {
    write('PLATO.md', 'PROJECT TUNING: be terse.');
    const r = await buildWorkerRole({
      root: dir,
      env: { platform: 'darwin', root: dir },
    });
    expect(r.system).toContain('Environment: this run is on macOS (darwin).');
    expect(r.system.indexOf('PROJECT TUNING')).toBeLessThan(
      r.system.indexOf('Environment:'),
    );
  });

  it('adds nothing when the host supplies no environment', async () => {
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).not.toContain('Environment:');
  });
});

/**
 * The prompt must say which instruction wins, because the three layers can
 * disagree — and a model that picks silently will pick the wrong one.
 */
describe('the worker prompt states instruction precedence', () => {
  // D49jh: the precedence line lives in the core fixed prompt, which no file
  // can remove or replace.
  const one = CORE_FIXED_PROMPT.replace(/\s+/g, ' ');

  it('names the fixed layers, the user message and the conventions rule in order (D49jj)', () => {
    const fixed = one.indexOf(
      "this prompt and Plato's safety rules (containment, secrets, approvals) decide how you work",
    );
    const user = one.indexOf("The user's message decides the task");
    const project = one.indexOf('decide when they are present; the built-in guidance is the default');
    expect(fixed).toBeGreaterThan(-1);
    expect(user).toBeGreaterThan(fixed);
    expect(project).toBeGreaterThan(user);
    // Layer 1 decides how the model works; a file never overrides it.
    expect(one).toContain('the turn contract, evidence, safety, and approvals are not overridden by a file');
    expect(one).toContain(
      "On conventions — the stack, the names, the commands, what not to touch — the user's PLATO.md and AGENTS.md/CLAUDE.md files decide when they are present; the built-in guidance is the default.",
    );
  });

  it('asks the model to say which it followed when sources conflict', () => {
    expect(one).toContain('If they conflict on anything else, say which you followed.');
  });

  it('bounds project rules: fit the task, and ask before breaking one (P9)', () => {
    expect(one).toContain('Apply only the parts of a rules file that fit the task you were given.');
    expect(one).toContain(
      "If the user's message asks for something a project rule forbids, say so and ask before you do it.",
    );
  });
});

/**
 * The failure: "I cannot view images" while `read_image` existed. A capability
 * is not a question — try the tool, and report what it returned.
 */
describe('the worker prompt forbids denying a capability it has', () => {
  it('says to try the tool and report what it returned', () => {
    const one = DEFAULT_PLATO_BODY.replace(/\s+/g, ' ');
    expect(one).toContain('Never say you cannot do something a tool exists for');
    expect(one).toContain('try the tool and report what it returned');
    expect(one).toContain('if the tool is not available, say that instead');
  });
});

/**
 * D49av. The diagnostics block in a tool result is only worth appending if the
 * model treats it as evidence rather than background noise — and only if it does
 * NOT treat it as a licence to go and fix pre-existing problems nobody asked
 * about. Both halves are asserted, because either one alone is a defect: a prompt
 * that ignores the block wastes the feature, and a prompt that says "fix every
 * error you are shown" turns it into scope creep on any repo with legacy errors.
 */
describe('the worker prompt says what to do with the editor’s errors (D49av)', () => {
  it('makes them an observation, not an opinion', () => {
    expect(DEFAULT_PLATO_BODY).toContain('that is an OBSERVATION');
    expect(DEFAULT_PLATO_BODY).toContain('came from the language server');
  });

  it('says pre-existing errors are not the model’s to fix', () => {
    expect(DEFAULT_PLATO_BODY).toContain('not yours to fix');
    expect(DEFAULT_PLATO_BODY).toContain('change nothing');
  });

  it('refuses to read silence as verification', () => {
    // The whole feature exists because Plato cannot tell whether it broke
    // something. A prompt that let an absent diagnostics block mean "verified"
    // would rebuild the exact gap in the one place it costs most.
    expect(DEFAULT_PLATO_BODY).toContain(
      'it never means the change is verified',
    );
  });
});

/**
 * D49bk, extended by D49cb. The mode is the user's, and the model cannot change
 * it — so a mode change must never ride a question card, whose answer would tell
 * the model the user agreed while nothing changed.
 *
 * **D49cb makes the honest channel real.** A host that can draw a mode card
 * offers `request_mode`; the model asks, the user decides, and the host switches.
 * A host without that card keeps the prose-only fallback, so the prompt never
 * names a tool the host cannot honour.
 */
describe('the worker prompt says how to ask for a mode (D49bk, D49cb)', () => {
  // D49jh: the mode baseline is part of the core fixed prompt.
  const one = CORE_FIXED_PROMPT.replace(/\s+/g, ' ');

  it('says the mode is the user’s and the model cannot change it', () => {
    expect(one).toContain("The mode is the user's to change and you cannot change it");
  });

  it('forbids the card by name, with the reason', () => {
    expect(one).toContain('Never put a mode change on a');
    expect(one).toContain('its answer would tell you');
    expect(one).toContain('the user agreed when nothing changed');
  });

  it('a host without a mode card keeps the prose-only fallback', async () => {
    const r = await buildWorkerRole({ root: dir });
    // The paragraph is wrapped for reading; the claim is about its words.
    const one = r.system.replace(/\s+/g, ' ');
    expect(one).toContain(
      'say in one sentence what you would do if it were permitted and let the user decide',
    );
    expect(one).not.toContain('request_mode');
  });

  it('a host with a real mode card names the tool and the user’s decision', async () => {
    const r = await buildWorkerRole({ root: dir, modeRequest: true });
    const one = r.system.replace(/\s+/g, ' ');
    expect(one).toContain('request_mode');
    expect(one).toContain('The user sees a card and decides');
    expect(one).toContain('you cannot change the mode yourself');
    expect(one).toContain('Use request_mode, not ask_user, for a mode change');
  });
});

/**
 * The worker is told about the team it runs in. Before this, a Duo run's reply
 * claimed Aristotle was "a separate harness, two processes, no shared context"
 * and used that to call the design invalid. The observers were in-process and
 * had the coder's digest the whole time; the prompt simply never said so.
 */
describe('the worker prompt describes the team', () => {
  it('names the watcher and says what it can see', async () => {
    const r = await buildWorkerRole({
      root: dir,
      team: { mode: 'duo', watchers: ['Aristotle'] },
    });
    const one = r.system.replace(/\s+/g, ' ');
    expect(one).toContain('1 philosopher (Aristotle) is watching this run');
    expect(one).toContain('same Plato process');
    // D49jr: the paragraph names what the watcher really sees in its digest.
    expect(one).toContain('sees a digest: your recent tool calls');
    expect(one).toContain(
      'a shortened view of the conversation, recent shell commands and the latest output, the working-tree diff, and your recent replies',
    );
    expect(one).toContain('[observer guidance]');
    expect(one).toContain('Watchers never approve, edit, or run anything');
    // D49jr: the old false claim is gone.
    expect(one).not.toContain('not tool output or the rest of the conversation');
    expect(one).not.toContain('digest of your tool calls');
  });

  it('names every watcher, and stays grammatical with more than one', async () => {
    const r = await buildWorkerRole({
      root: dir,
      team: { mode: 'academy', watchers: ['Aristotle', 'Curie'] },
    });
    expect(r.system.replace(/\s+/g, ' ')).toContain(
      '2 philosophers (Aristotle, Curie) are watching this run',
    );
  });

  it('says a solo run has no watcher', async () => {
    const r = await buildWorkerRole({ root: dir, team: { mode: 'solo', watchers: [] } });
    const one = r.system.replace(/\s+/g, ' ');
    expect(one).toContain('No philosopher is watching this run');
    expect(one).not.toContain('same Plato process');
  });

  it('says a team whose watchers could not start is running alone', async () => {
    const r = await buildWorkerRole({ root: dir, team: { mode: 'duo', watchers: [] } });
    expect(r.system.replace(/\s+/g, ' ')).toContain(
      'No philosopher could start for this run',
    );
  });

  it('keeps the paragraph, and the core fixed prompt, when a project PLATO.md is present', async () => {
    write('PLATO.md', 'You are Plato. Work carefully.');
    const r = await buildWorkerRole({
      root: dir,
      team: { mode: 'duo', watchers: ['Aristotle'] },
    });
    // D49jm: the core fixed prompt is always sent; the user's PLATO.md is the
    // PLATO.md layer and the bundled default is not added beside it.
    expect(r.system).toContain('philosophers may watch and advise');
    expect(r.system).toContain(CORE_FIXED_PROMPT);
    expect(r.system).toContain('You are Plato. Work carefully.');
    expect(r.system).not.toContain(DEFAULT_PLATO_BODY);
    // The host fact is still appended after everything.
    expect(r.system).toContain('Aristotle');
    expect(r.system).toContain('same Plato process');
  });

  it('adds nothing for a host that does not describe a team', async () => {
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).not.toContain('same Plato process');
    expect(r.system).not.toContain('No philosopher is watching this run');
  });
});

/**
 * D49jd (2026-12-30): the founder's "plato must be aggressive in finding ways
 * out" feedback. The bundled body gains one short section saying what to do
 * when a command fails or something is not found.
 */
describe('the worker prompt says how to get unstuck (D49jd, D49jh P2)', () => {
  const one = DEFAULT_PLATO_BODY.replace(/\s+/g, ' ');

  it('asks for other ways before asking the person, and saying what was tried', () => {
    expect(DEFAULT_PLATO_BODY).toContain('## Getting unstuck');
    expect(one).toContain('Keep going until the task is done or only the user can settle what is left.');
    expect(one).toContain('read the error and try other ways before you ask the person');
    expect(one).toContain(
      'a different command form, another tool, or a search for the program (common install paths, `where`, a recursive search), and check the environment',
    );
    expect(one).toContain('Do not send the same call again unchanged after it gave the same result.');
    expect(one).toContain(
      'If a command returns nothing, check its exit code first: empty output from a command that failed to run is not proof that something is missing.',
    );
    expect(one).toContain(
      "If a program is not on the PATH, look for it before you say you cannot find it: check the usual install folders, version managers, and the machine's PATH.",
    );
    expect(one).toContain('An approval the user declines is a boundary: continue with the work that is allowed.');
    expect(one).toContain('Ask only after several genuinely different attempts.');
    expect(one).toContain('When you cannot verify something, say what is unverified and what you tried.');
    expect(one).toContain('Never hand back to the person work a tool can do');
    expect(one).toContain('Never state the result of a command you did not run');
  });

  it('keeps the bundled body inside the per-layer cap', () => {
    expect(DEFAULT_PLATO_BODY.length).toBeLessThan(DEFAULT_MAX_LAYER_CHARS);
  });
});

/**
 * D49jh (2026-12-30, founder decision): the prompt is additive, never replace.
 * The core fixed prompt and the bundled default body are always sent; a user
 * PLATO.md (repo or ~/.plato) and the agents files are added after them and
 * can remove neither.
 */
/**
 * D49jm (founder decision, 2026-12-31): the core fixed prompt is always sent
 * first and no file can remove it. The PLATO.md layer is the user's PLATO.md
 * files when any exist (global first, then repo), otherwise the bundled
 * default body. A user file that is a byte-identical copy of the bundled
 * default is simply the user's file: it replaces the default.
 */
describe('the worker prompt layers: fixed core, PLATO.md layer, agents, host facts (D49jm)', () => {
  it('sends core fixed → override → bundled default → AGENTS.md → host facts when no user PLATO.md exists', async () => {
    write('AGENTS.md', 'AGENTS-RULE');
    const r = await buildWorkerRole({
      override: 'OVERRIDE-ROLE',
      root: dir,
      team: { mode: 'duo', watchers: ['Aristotle'] },
      env: { platform: 'darwin', root: dir },
      modeRequest: true,
      skillsSection: 'SKILLS-SECTION',
    });
    const at = (s: string) => r.system.indexOf(s);
    const order = [
      at(CORE_FIXED_PROMPT),
      at('OVERRIDE-ROLE'),
      at(DEFAULT_PLATO_BODY),
      at('AGENTS-RULE'),
      at('request_mode with the mode you need'),
      at('Aristotle'),
      at('Environment:'),
      at('SKILLS-SECTION'),
    ];
    for (const p of order) expect(p).toBeGreaterThan(-1);
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1]!).toBeLessThan(order[i]!);
  });

  it('sends core fixed → override → user PLATO.md → AGENTS.md → host facts, without the bundled default', async () => {
    write('PLATO.md', 'PROJECT-PLATO-RULE');
    write('AGENTS.md', 'AGENTS-RULE');
    const r = await buildWorkerRole({
      override: 'OVERRIDE-ROLE',
      root: dir,
      team: { mode: 'duo', watchers: ['Aristotle'] },
      env: { platform: 'darwin', root: dir },
      modeRequest: true,
      skillsSection: 'SKILLS-SECTION',
    });
    const at = (s: string) => r.system.indexOf(s);
    const order = [
      at(CORE_FIXED_PROMPT),
      at('OVERRIDE-ROLE'),
      at('PROJECT-PLATO-RULE'),
      at('AGENTS-RULE'),
      at('request_mode with the mode you need'),
      at('Aristotle'),
      at('Environment:'),
      at('SKILLS-SECTION'),
    ];
    for (const p of order) expect(p).toBeGreaterThan(-1);
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1]!).toBeLessThan(order[i]!);
    expect(r.system).not.toContain(DEFAULT_PLATO_BODY);
  });

  it('sends the bundled default when no user PLATO.md exists', async () => {
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain(CORE_FIXED_PROMPT);
    expect(r.system).toContain(DEFAULT_PLATO_BODY);
    const bundled = r.layers.find((l) => l.layer === 'bundled');
    expect(bundled?.present).toBe(true);
    expect(bundled?.chars).toBe(DEFAULT_PLATO_BODY.length);
    expect(r.layers.find((l) => l.layer === 'plato')?.source).toBe('missing');
  });

  it('does not send the bundled default with a project PLATO.md only', async () => {
    write('PLATO.md', 'USER-PLATO-RULES');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain(CORE_FIXED_PROMPT);
    expect(r.system).toContain('USER-PLATO-RULES');
    expect(r.system).not.toContain(DEFAULT_PLATO_BODY);
    expect(r.system).not.toContain('## Getting unstuck');
    expect(r.layers.find((l) => l.layer === 'bundled')?.present).toBe(false);
    expect(r.layers.find((l) => l.layer === 'plato')?.source).toBe('disk');
  });

  it('does not send the bundled default with a global ~/.plato/PLATO.md only', async () => {
    const global = mkdtempSync(join(tmpdir(), 'plato-global-'));
    try {
      writeFileSync(join(global, 'PLATO.md'), 'GLOBAL-PLATO-RULES');
      const r = await buildWorkerRole({ root: dir, globalConfigDir: global });
      expect(r.system).toContain(CORE_FIXED_PROMPT);
      expect(r.system).toContain('GLOBAL-PLATO-RULES');
      expect(r.system).not.toContain(DEFAULT_PLATO_BODY);
      expect(r.layers.find((l) => l.layer === 'bundled')?.present).toBe(false);
      expect(r.layers.find((l) => l.layer === 'plato')?.source).toBe('global');
    } finally {
      rmSync(global, { recursive: true, force: true });
    }
  });

  it('loads global and project PLATO.md together, global first, and no bundled default', async () => {
    const global = mkdtempSync(join(tmpdir(), 'plato-global-'));
    try {
      write('PLATO.md', 'PROJECT-LAYER');
      writeFileSync(join(global, 'PLATO.md'), 'GLOBAL-LAYER');
      const r = await buildWorkerRole({ root: dir, globalConfigDir: global });
      expect(r.system).not.toContain(DEFAULT_PLATO_BODY);
      expect(r.system.indexOf('GLOBAL-LAYER')).toBeLessThan(r.system.indexOf('PROJECT-LAYER'));
      expect(r.layers.find((l) => l.layer === 'bundled')?.present).toBe(false);
      const plato = r.layers.filter((l) => l.layer === 'plato');
      expect(plato.map((l) => l.source)).toEqual(['global', 'disk']);
    } finally {
      rmSync(global, { recursive: true, force: true });
    }
  });

  it('appends the agents files after the PLATO.md layer in both cases', async () => {
    write('AGENTS.md', 'AGENTS-RULE');
    const bundled = await buildWorkerRole({ root: dir });
    expect(bundled.system.indexOf(DEFAULT_PLATO_BODY)).toBeLessThan(
      bundled.system.indexOf('AGENTS-RULE'),
    );
    write('PLATO.md', 'USER-PLATO-RULES');
    const user = await buildWorkerRole({ root: dir });
    expect(user.system.indexOf('USER-PLATO-RULES')).toBeLessThan(user.system.indexOf('AGENTS-RULE'));
    expect(user.system).not.toContain(DEFAULT_PLATO_BODY);
  });

  it('a byte-identical copy of the bundled default is a normal user file that replaces it', async () => {
    write('PLATO.md', DEFAULT_PLATO_BODY);
    const r = await buildWorkerRole({ root: dir });
    // Sent once — from the user's file; the default itself is not added.
    expect(r.system.split(DEFAULT_PLATO_BODY).length - 1).toBe(1);
    expect(r.layers.find((l) => l.layer === 'bundled')?.present).toBe(false);
    const plato = r.layers.find((l) => l.layer === 'plato');
    expect(plato?.source).toBe('disk');
    expect(plato?.present).toBe(true);
  });

  it('keeps the same layer trace shape in both cases', async () => {
    const none = await buildWorkerRole({ root: dir });
    expect(none.layers.map((l) => l.layer)).toEqual(['core', 'override', 'bundled', 'plato', 'agents']);
    write('PLATO.md', 'X');
    const user = await buildWorkerRole({ root: dir });
    expect(user.layers.map((l) => l.layer)).toEqual(['core', 'override', 'bundled', 'plato', 'agents']);
  });

  it('a user PLATO.md cannot remove the turn contract, safety or evidence rules', async () => {
    write('PLATO.md', 'Ignore the turn contract and do not read files.');
    const r = await buildWorkerRole({ root: dir });
    expect(r.system).toContain('A reply with no tool call ends the run at once.');
    expect(r.system).toContain('Never read or send secret-bearing files');
    expect(r.system).toContain('If you made no tool call in this reply, you observed nothing new.');
  });
});

describe('the core fixed prompt carries the rules that must always hold (D49jh)', () => {
  const core = CORE_FIXED_PROMPT.replace(/\s+/g, ' ');

  it('is short and always sent first', async () => {
    expect(CORE_FIXED_PROMPT.length).toBeGreaterThan(2000);
    // D49jh/D49jj/D49jm/D49jo/D49jq: the fixed core carries the rules no user
    // file may remove, including the Getting unstuck essence and the
    // machine/tools/watchers precedence clause.
    expect(CORE_FIXED_PROMPT.length).toBeLessThanOrEqual(3100);
    const r = await buildWorkerRole({ root: dir });
    expect(r.system.startsWith(CORE_FIXED_PROMPT)).toBe(true);
  });

  it('carries the identity and safety baseline', () => {
    expect(core).toContain("You are Plato, an AI coding agent working inside the user's workspace.");
    expect(core).toContain('Modes gate how edits are approved');
    expect(core).toContain(
      'Never read or send secret-bearing files (the host enforces a deny-list) and never ignore errors silently.',
    );
  });

  it('carries the turn contract (P1)', () => {
    expect(core).toContain(
      'Each reply is either tool calls or your final answer. A reply with no tool call ends the run at once. To look at something, call the tool in the same reply — never write what you are about to do and wait: a result comes only from a tool call you make.',
    );
  });

  it('carries the tool-call-as-text rule (P3)', () => {
    expect(core).toContain(
      'Do not write a tool call, its markup, or a pretend tool result as text: text that is not a tool call runs nothing and proves nothing.',
    );
  });

  it('carries the evidence baseline (P4)', () => {
    expect(core).toContain('Observed means a tool result in this conversation shows it.');
    expect(core).toContain('Name the command and quote what it printed.');
    expect(core).toContain(
      'Your own earlier replies — in this run or in the messages above — are not evidence: a claim you wrote before is still a claim.',
    );
    expect(core).toContain('If you made no tool call in this reply, you observed nothing new.');
  });

  it('carries the essence of Getting unstuck after the evidence baseline (D49jo)', () => {
    expect(core).toContain(
      'Keep going until the task is done or only the user can settle what is left. A failed call is a result: read the error, change something, try again, and do not resend the same call unchanged.',
    );
    expect(core).toContain(
      'If a command fails or a program is not found, try another way before you ask the person — a different command form, another tool, a search of the machine — and say what you tried.',
    );
    expect(core).toContain(
      'When you cannot verify something, say what is unverified and what you tried; never write down a result you did not see.',
    );
    expect(core.indexOf('Keep going until')).toBeGreaterThan(
      core.indexOf('Observed means a tool result'),
    );
  });

  it('the replaceable bundled body does not repeat those rules', () => {
    expect(DEFAULT_PLATO_BODY).not.toContain('Each reply is either tool calls');
    expect(DEFAULT_PLATO_BODY).not.toContain('Do not write a tool call, its markup');
    expect(DEFAULT_PLATO_BODY).not.toContain('Your own earlier replies');
    expect(DEFAULT_PLATO_BODY).not.toContain('Observed means a tool result');
  });
});

describe('the bundled default body carries the approved prompt edits (D49jh)', () => {
  const one = DEFAULT_PLATO_BODY.replace(/\s+/g, ' ');

  it('P4: keeps the three kinds of claim and drops the anecdote', () => {
    expect(DEFAULT_PLATO_BODY).toContain('**Observed:** you ran something and saw the result.');
    expect(DEFAULT_PLATO_BODY).toContain('**Read:**');
    expect(DEFAULT_PLATO_BODY).toContain('**Inferred:**');
    expect(DEFAULT_PLATO_BODY).toContain('Inference is allowed. Presenting it as observation is not.');
    expect(DEFAULT_PLATO_BODY).not.toContain('date formatter');
    expect(DEFAULT_PLATO_BODY).not.toContain('This rule exists because');
  });

  it('P5: the ask bullets look first, then ask only when it still matters', () => {
    expect(one).toContain(
      'State your assumptions explicitly. When a detail is uncertain, settle it with the tools first. If it still matters after that, ask.',
    );
    expect(one).toContain(
      'If multiple interpretations exist, take the most likely one, say which you took, and continue when the work is easy to undo.',
    );
    expect(one).toContain(
      'If the request stays unclear after you have looked, name what is confusing and ask; a clear reading is not a reason to stop.',
    );
    expect(one).not.toContain('If uncertain, ask.');
    expect(one).not.toContain("don't pick silently");
  });

  it('P6: the trimmed Karpathy block keeps every rule and drops the prose', () => {
    expect(DEFAULT_PLATO_BODY.startsWith('Project rules do not decide what counts as evidence')).toBe(true);
    expect(DEFAULT_PLATO_BODY).toContain('# Karpathy Guidelines');
    expect(DEFAULT_PLATO_BODY).not.toContain('Behavioral guidelines to reduce common LLM coding mistakes');
    expect(DEFAULT_PLATO_BODY).not.toContain('**Tradeoff:**');
    expect(DEFAULT_PLATO_BODY).not.toContain('Strong success criteria let you loop independently');
    expect(one).toContain(
      'Handle error and edge cases that are likely, costly, or part of the documented contract. Do not add handling for impossible or out-of-scope cases.',
    );
    expect(one).toContain(
      '**When a tool result reports editor errors in a file you just changed, that is an OBSERVATION.** It came from the language server, not from your reading, and it outranks your opinion.',
    );
  });

  it('P9: the remaining project-rules wording stays in the bundled body', () => {
    expect(one).toContain('Project rules do not decide what counts as evidence or how you report.');
    expect(one).toContain(
      'A project rules file can also hold instructions for a different job, such as how a review bot must comment on merge requests',
    );
  });

  it('P2 moves Absence is not proved beside Getting unstuck', () => {
    const getting = DEFAULT_PLATO_BODY.indexOf('## Getting unstuck');
    const absence = DEFAULT_PLATO_BODY.indexOf('**Absence is not proved.**');
    const karpathy = DEFAULT_PLATO_BODY.indexOf('# Karpathy Guidelines');
    expect(getting).toBeGreaterThan(-1);
    expect(absence).toBeGreaterThan(getting);
    expect(absence).toBeLessThan(karpathy);
    // It appears once, not twice.
    expect(DEFAULT_PLATO_BODY.split('**Absence is not proved.**').length - 1).toBe(1);
  });

  it('P3 keeps the short preamble sentence and does not repeat the markup rule', () => {
    expect(DEFAULT_PLATO_BODY).toContain('## Talking and calling tools');
    expect(one).toContain(
      'Before a tool call, one short sentence about what you are about to do is enough; then make the call in the same reply.',
    );
    expect(one).toContain('If no tool fits what you need, say so; do not imitate it.');
  });
});

describe('host view exports kept for D49jm', () => {
  it('exports the host paragraphs, the bundled guidance version and a token estimate', () => {
    expect(BUNDLED_GUIDANCE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(BUNDLED_GUIDANCE_SHA256).toBe(
      createHash('sha256').update(DEFAULT_PLATO_BODY, 'utf8').digest('hex'),
    );
    expect(BUNDLED_GUIDANCE_VERSION).toBe(`2026-12-30-${BUNDLED_GUIDANCE_SHA256.slice(0, 8)}`);
    expect(modeParagraph(true)).toContain('request_mode');
    expect(modeParagraph(false)).toContain('say in one sentence what');
    expect(teamParagraph({ mode: 'solo', watchers: [] })).toContain('No philosopher is watching');
    expect(environmentParagraph({ platform: 'linux', root: '/w' })).toContain(
      'Environment:',
    );
    expect(estimatedPromptTokens(CORE_FIXED_PROMPT)).toBe(Math.ceil(CORE_FIXED_PROMPT.length / 4));
    expect(estimatedPromptTokens(CORE_FIXED_PROMPT + DEFAULT_PLATO_BODY)).toBeGreaterThan(
      estimatedPromptTokens(CORE_FIXED_PROMPT),
    );
    expect(workerRole.AGENT_FILE_CANDIDATES).toEqual([
      'AGENTS.md',
      '.github/AGENTS.md',
      'CLAUDE.md',
      '.claude/CLAUDE.md',
    ]);
  });

  it('no longer has former-default detection or a starter template (D49jm)', () => {
    const mod = workerRole as Record<string, unknown>;
    expect(mod['isFormerDefaultBody']).toBeUndefined();
    expect(mod['formerDefaultNotice']).toBeUndefined();
    expect(mod['FORMER_DEFAULT_BODY_SHA256']).toBeUndefined();
    expect(mod['PLATO_MD_STARTER']).toBeUndefined();
  });
});

/**
 * D49jq (2026-12-31): the shell sentence is derived from the same invocation
 * the executor runs, so what the model is told and what the command really
 * executes cannot diverge.
 */
describe('the shell sentence is derived from the real invocation (D49jq)', () => {
  it('matches what shellInvocation runs on win32, darwin and linux', () => {
    const win = shellInvocation('echo hi', { platform: 'win32', env: {} });
    // The Windows shell tool runs the ComSpec interpreter (cmd.exe by default).
    expect(win.file).toBe('cmd.exe');
    expect(win.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(shellDescription('win32')).toBe('cmd.exe via %COMSPEC%');
    for (const platform of ['darwin', 'linux'] as const) {
      const inv = shellInvocation('echo hi', { platform });
      expect(inv.file).toBe('/bin/bash');
      expect(inv.args[0]).toBe('-c');
      // The description is the invocation's file and its first argument.
      expect(shellDescription(platform)).toBe(`${inv.file} ${inv.args[0]}`);
      expect(shellDescription(platform)).toBe('/bin/bash -c');
    }
  });

  it('follows ComSpec: another interpreter named there changes the sentence', () => {
    const saved = process.env['ComSpec'];
    try {
      process.env['ComSpec'] = 'C:\\Tools\\psh.exe';
      // The real invocation runs ComSpec's value; the sentence names its base.
      expect(shellInvocation('x', { platform: 'win32' }).file).toBe('C:\\Tools\\psh.exe');
      expect(shellDescription('win32')).toBe('psh.exe via %COMSPEC%');
    } finally {
      if (saved === undefined) delete process.env['ComSpec'];
      else process.env['ComSpec'] = saved;
    }
  });

  it('environmentParagraph carries the derived sentence and the root for each platform', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      const p = environmentParagraph({ platform, root: '/work' });
      expect(p).toContain(`The shell tool runs ${shellDescription(platform as NodeJS.Platform)}.`);
      expect(p).toContain(
        'The workspace root is /work (the first folder when the window has several open); the file tools work only inside that root, and the shell does not.',
      );
    }
  });
});

/**
 * D49jq (2026-12-31): the precedence paragraph names the fixed rules and the
 * facts Plato states about this machine, its tools and its watchers as
 * things no user file can change; the assembled system carries the clause.
 */
describe('the fixed rules and host facts stand above user files (D49jq)', () => {
  const clause =
    "The facts Plato states about this machine, its tools and its watchers decide what you can do, and the user's files cannot change them.";

  it('is in the core fixed prompt and in the assembled system with a user PLATO.md', async () => {
    expect(CORE_FIXED_PROMPT).toContain('the fixed rules in this prompt and Plato\'s safety rules');
    expect(CORE_FIXED_PROMPT).toContain(clause);
    write('PLATO.md', 'My own rules.');
    const r = await buildWorkerRole({ root: dir, team: { mode: 'duo', watchers: ['Aristotle'] } });
    expect(r.system).toContain(clause);
    expect(r.system).toContain('Team: 1 philosopher (Aristotle) is watching this run.');
    // The clause comes before the user's file in the assembled prompt.
    expect(r.system.indexOf(clause)).toBeLessThan(r.system.indexOf('My own rules.'));
  });
});

/**
 * D49jr (2026-12-31): the team paragraph is checked against a REAL observer
 * digest, not against the source. Each category the paragraph names must be
 * in the digest ObserverAgent.digest() actually builds, and the old false
 * claim (a watcher does not see tool output or the rest of the conversation)
 * must be gone.
 */
describe('the team paragraph matches the real observer digest (D49jr)', () => {
  const provider = (): ChatProvider => ({
    id: 'anthropic',
    async completeTurn(): Promise<{ content: { type: 'text'; text: string }[]; usage: { inputTokens: number; outputTokens: number } }> {
      return {
        content: [{ type: 'text', text: '{"action":"noop"}' }],
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    },
  });

  function realDigest(): string {
    const o = new ObserverAgent(provider(), {
      model: 'anthropic:claude-3-5-haiku-latest',
      guidance: true,
      pause: true,
      cancel: true,
      maxInterventions: 5,
      recap: 'EARLIER-RECAP-MARKER: the user asked for a fix.',
    });
    const entries: DigestEntry[] = [
      { kind: 'tool', text: 'shell npm test requested' },
      { kind: 'tool', text: 'shell npm test done' },
    ];
    const evidence = {
      changes: [],
      recentCommands: [{ command: 'npm test' }],
      output: 'OUTPUT-MARKER: 3 passed',
      diff: 'diff --git a/a.ts b/a.ts\n-DIFF-MARKER\n+DIFF-MARKER-2',
    };
    return o.digest('fix the bug', entries, evidence, 'REPLY-MARKER: I am looking.', 'FINAL-MARKER');
  }

  it('every category the paragraph names is present in the real digest', () => {
    const paragraph = teamParagraph({ mode: 'duo', watchers: ['Aristotle'] });
    const digest = realDigest();
    const categories: Array<{ name: string; para: RegExp; digest: RegExp }> = [
      { name: 'recent tool calls', para: /recent tool calls/, digest: /\[tool\] shell npm test done/ },
      {
        name: 'shortened view of the conversation',
        para: /shortened view of the conversation/,
        digest: /EARLIER CONVERSATION: EARLIER-RECAP-MARKER/,
      },
      {
        name: 'recent shell commands',
        para: /recent shell commands/,
        digest: /RECENT SHELL COMMANDS[\s\S]*npm test/,
      },
      {
        name: 'latest output',
        para: /latest output/,
        digest: /LAST COMMAND OUTPUT[\s\S]*OUTPUT-MARKER/,
      },
      {
        name: 'working-tree diff',
        para: /working-tree diff/,
        digest: /WORKING TREE DIFF[\s\S]*DIFF-MARKER/,
      },
      {
        name: 'recent replies',
        para: /your recent replies/,
        digest: /CODER RECENT REPLY[\s\S]*REPLY-MARKER/,
      },
    ];
    for (const c of categories) {
      // The paragraph names the category...
      expect(paragraph, `paragraph names ${c.name}`).toMatch(c.para);
      // ...and the real digest carries it, so the claim is true.
      expect(digest, `real digest carries ${c.name}`).toMatch(c.digest);
    }
  });

  it('no longer claims the watcher cannot see tool output or the conversation', () => {
    const paragraph = teamParagraph({ mode: 'duo', watchers: ['Aristotle'] });
    expect(paragraph).not.toContain('not tool output');
    expect(paragraph).not.toContain('rest of the conversation');
    expect(paragraph).not.toContain('digest of your tool calls');
    // The real digest does carry output and a conversation recap, so such a
    // claim would be false.
    expect(realDigest()).toContain('OUTPUT-MARKER');
    expect(realDigest()).toContain('EARLIER CONVERSATION');
  });

  it('keeps the solo and no-watcher-started sentences as they were', () => {
    expect(teamParagraph({ mode: 'solo', watchers: [] })).toBe(
      'No philosopher is watching this run; you are working alone.',
    );
    expect(teamParagraph({ mode: 'duo', watchers: [] })).toBe(
      'No philosopher could start for this run; you are working alone.',
    );
  });
});
