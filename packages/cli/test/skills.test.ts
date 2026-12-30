import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ChatProvider,
  HookProcessRequest,
  HookProcessResult,
  HookProcessRunner,
  Mode,
  SkillCommandRunner,
  TurnRequest,
  TurnResponse,
} from '@applivity/plato-core';
import type { PlatoConfig } from '../src/config.js';
import { Session } from '../src/session.js';
import { importedLine } from '../src/skills.js';

const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function environment(dir: string): Record<string, string> {
  return {
    PLATO_CONFIG_DIR: join(dir, 'config'),
    PLATO_DATA_DIR: join(dir, 'data'),
    PLATO_HOME: join(dir, 'home'),
    PLATO_DISABLE_KEYRING: '1',
  };
}

function config(): PlatoConfig {
  return {
    connections: [{ id: 'stub', kind: 'openai', baseUrl: 'http://localhost:1/v1' }],
    model: 'stub:test-model',
    team: 'solo',
    mode: 'edit',
    reasoning: 'off',
    compactionThreshold: 0.8,
    respectGitignore: false,
  };
}

type Step = { tool?: { name: string; input: Record<string, unknown> }; text?: string };

function scripted(steps: Step[], onTurn?: (request: TurnRequest) => void): ChatProvider {
  let step = 0;
  return {
    id: 'openai',
    async completeTurn(request: TurnRequest): Promise<TurnResponse> {
      onTurn?.(request);
      const next = steps[step] ?? { text: 'Done.' };
      step += 1;
      if (next.tool !== undefined) {
        return {
          content: [
            { type: 'tool_use', id: `call-${step}`, name: next.tool.name, input: next.tool.input },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'tool_use',
        };
      }
      return {
        content: [{ type: 'text', text: next.text ?? '' }],
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'stop',
      };
    },
  };
}

const DEMO = `---
name: demo-skill
description: A demo skill for the tests.
---
Do the demo.
`;

/** A workspace, a throwaway `~`, and one skill under `~/.claude/skills`. */
function setup(options: { source?: string; folder?: string; body?: string } = {}): {
  dir: string;
  root: string;
  home: string;
  env: Record<string, string>;
} {
  const dir = tempDir('plato-cli-skills-');
  const root = join(dir, 'root');
  const home = join(dir, 'user-home');
  const source = options.source ?? '.claude/skills';
  const folder = options.folder ?? 'demo-skill';
  const skillDir = join(home, source, folder);
  mkdirSync(root, { recursive: true });
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, 'SKILL.md'), options.body ?? DEMO);
  return { dir, root, home, env: environment(dir) };
}

function session(
  workspace: ReturnType<typeof setup>,
  provider: ChatProvider,
  extra: {
    skillsHomeDir?: string;
    mode?: Mode;
    skillRunner?: SkillCommandRunner;
    hookRunner?: HookProcessRunner;
  } = {},
): Session {
  return new Session({
    root: workspace.root,
    config: config(),
    env: workspace.env,
    provider,
    fetchImpl: (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch,
    skillsHomeDir: extra.skillsHomeDir ?? workspace.home,
    ...(extra.mode === undefined ? {} : { mode: extra.mode }),
    ...(extra.skillRunner === undefined ? {} : { skillRunner: extra.skillRunner }),
    ...(extra.hookRunner === undefined ? {} : { hookRunner: extra.hookRunner }),
  });
}

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 800; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe('the skills notice', () => {
  it('asks with the S-H.3 three lines for a home source', async () => {
    const workspace = setup();
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    expect(active.getSnapshot().skillsOffer?.lines).toEqual([
      'Claude Code skills found',
      '~/.claude/skills holds 1 skill. Import a copy into ~/.plato/skills?',
      'i import · n not now · /skills for all folders',
    ]);
  });

  it('imports on i, names the folder and count, and copies the bytes', async () => {
    const workspace = setup();
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    expect(active.getSnapshot().skillsOffer).toBeNull();
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Imported 1 skill from ~/.claude/skills.',
    );
    const copy = join(workspace.env['PLATO_HOME']!, 'skills', 'demo-skill', 'SKILL.md');
    expect(readFileSync(copy, 'utf8')).toBe(DEMO);
    expect(active.getSnapshot().skillRows).toEqual([
      expect.objectContaining({ name: 'demo-skill', tag: 'claude · home' }),
    ]);
  });

  it('declines on n and does not ask again on a launch of the same version', async () => {
    const workspace = setup();
    const first = session(workspace, scripted([{ text: 'ok' }]));
    await first.skillsReady;
    await first.answerSkillsOffer('decline');
    expect(first.getSnapshot().rows.map((row) => row.text)).toContain(
      'Not now. /skills can import from ~/.claude/skills later.',
    );
    expect(existsSync(join(workspace.env['PLATO_HOME']!, 'skills'))).toBe(false);

    const second = session(workspace, scripted([{ text: 'ok' }]));
    await second.skillsReady;
    expect(second.getSnapshot().skillsOffer).toBeNull();
  });

  it('offers a project source with its own heading and destination', async () => {
    const workspace = setup({ source: '.claude/skills', folder: 'deploy' });
    // The same fixture above is a project skill when the workspace holds it.
    const projectSkill = join(workspace.root, '.claude', 'skills', 'deploy');
    mkdirSync(projectSkill, { recursive: true });
    writeFileSync(
      join(projectSkill, 'SKILL.md'),
      '---\nname: deploy\ndescription: Ship it.\n---\nShip.\n',
    );
    rmSync(join(workspace.home, '.claude'), { recursive: true, force: true });
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    const offer = active.getSnapshot().skillsOffer;
    expect(offer?.scope).toBe('project');
    expect(offer?.lines).toEqual([
      'Project skills found',
      '.claude/skills holds 1 skill. Import a copy into .plato/skills?',
      'i import · n not now · /skills for all folders',
    ]);
  });
});

describe('a typed skill run', () => {
  it('runs with the body and the appended ARGUMENTS line', async () => {
    const workspace = setup();
    const tasks: string[] = [];
    const tools: string[][] = [];
    const active = session(
      workspace,
      scripted([{ text: 'done' }], (request) => {
        const last = request.messages.filter((message) => message.role === 'user').at(-1);
        tasks.push(
          (last?.content ?? [])
            .map((block) => (block.type === 'text' ? block.text : ''))
            .join(''),
        );
        tools.push(request.tools.map((tool) => tool.name));
      }),
    );
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.handleCommand('/demo-skill hello world');

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toContain('Do the demo.');
    expect(tasks[0]!.endsWith('\n\nARGUMENTS: hello world')).toBe(true);
    // The screen shows what was typed; the log keeps what the model read.
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      '/demo-skill hello world',
    );
    expect(tools[0]).toContain('skill');
  });

  it('leaves the body unchanged with no arguments', async () => {
    const workspace = setup();
    const tasks: string[] = [];
    const active = session(
      workspace,
      scripted([{ text: 'done' }], (request) => {
        const last = request.messages[request.messages.length - 1]!;
        tasks.push(
          last.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
        );
      }),
    );
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.handleCommand('/demo-skill');

    expect(tasks[0]).toContain('Do the demo.');
    expect(tasks[0]).not.toContain('ARGUMENTS:');
  });

  it('suggests the close name after a typo', async () => {
    const workspace = setup();
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.handleCommand('/demo-skll');
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Unknown command /demo-skll. Did you mean /demo-skill?',
    );
  });

  it('runs a disable-model-invocation skill when typed but keeps it out of the listing', async () => {
    const workspace = setup({
      folder: 'secret-skill',
      body: '---\nname: secret-skill\ndescription: Hidden from the model.\ndisable-model-invocation: true\n---\nSecret steps.\n',
    });
    const systems: string[] = [];
    const active = session(
      workspace,
      scripted([{ text: 'done' }], (request) => systems.push(request.system)),
    );
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.handleCommand('/secret-skill');

    expect(systems[0]).not.toContain('secret-skill');
    expect(systems[0]).not.toContain('Hidden from the model.');
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain('/secret-skill');
  });

  it('lets the model chain: the skill tool returns the body and its base directory', async () => {
    const workspace = setup();
    const toolResults: string[] = [];
    const active = session(
      workspace,
      scripted(
        [
          { tool: { name: 'skill', input: { name: 'demo-skill', args: 'chained' } } },
          { text: 'Chained.' },
        ],
        (request) => {
          const last = request.messages[request.messages.length - 1]!;
          for (const block of last.content) {
            if (block.type === 'tool_result' && typeof block.content === 'string') {
              toolResults.push(block.content);
            }
          }
        },
      ),
    );
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.submit('ask the model to chain');

    const result = toolResults.find((text) => text.includes('Base directory for this skill:'));
    expect(result).toBeDefined();
    // A home copy keeps the absolute source path (S-I3), never a `~` rewrite.
    expect(result).toContain('.claude/skills/demo-skill');
    expect(result).toContain('Do the demo.');
    expect(result!.endsWith('\n\nARGUMENTS: chained')).toBe(true);
  });

  it('says the S-C5 sentence for a skill the person may not type', async () => {
    const workspace = setup({
      folder: 'model-skill',
      body: '---\nname: model-skill\ndescription: For the model.\nuser-invocable: false\n---\nModel steps.\n',
    });
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.handleCommand('/model-skill');
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      '"model-skill" is for the model to use, not a command you can type. Ask for it in your message.',
    );
  });
});

describe('a typed skill with shell blocks', () => {
  const READ_ONLY = '---\nname: demo-skill\ndescription: A shell skill.\n---\nBefore.\n\n!`echo shell-ok`\n\nAfter.\n';
  const WRITE = '---\nname: demo-skill\ndescription: A shell skill.\n---\nWrite.\n\n!`touch made.txt`\n\nDone.\n';

  function tasksOf(requests: string[]): (request: TurnRequest) => void {
    return (request) => {
      const last = request.messages.filter((message) => message.role === 'user').at(-1);
      const content = last?.content ?? [];
      requests.push(
        typeof content === 'string'
          ? content
          : content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
      );
    };
  }

  it('runs a read-only command in plan mode without a card', async () => {
    const workspace = setup({ body: READ_ONLY });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'plan',
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    await active.handleCommand('/demo-skill now');

    expect(active.getSnapshot().card).toBeNull();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toContain('shell-ok');
    expect(tasks[0]).not.toContain('!`');
    expect(tasks[0]!.endsWith('\n\nARGUMENTS: now')).toBe(true);
  });

  it('draws the invocation card in plan and runs nothing when it is declined', async () => {
    const workspace = setup({ body: WRITE });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'plan',
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'invocation',
      'the invocation card',
    );
    const card = active.getSnapshot().card;
    expect(card?.kind).toBe('invocation');
    if (card?.kind === 'invocation') {
      expect(card.skill).toBe('demo-skill');
      expect(card.command).toBe('touch made.txt');
      expect(card.options).toEqual(['Stay in plan', 'Switch to edit and run']);
      expect(card.selected).toBe(0);
    }
    active.cardConfirm();
    await run;

    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Plato did not run this skill: the command was not approved.',
    );
    expect(tasks).toHaveLength(0);
    expect(existsSync(join(workspace.root, 'made.txt'))).toBe(false);
    expect(active.getSnapshot().status.mode).toBe('plan');
  });

  it('switches to edit on approval, asks with the ordinary card, then runs', async () => {
    const workspace = setup({ body: WRITE });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'plan',
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'invocation',
      'the invocation card',
    );
    active.cardMove(1);
    active.cardConfirm();

    await waitUntil(
      () => active.getSnapshot().card?.kind === 'approval',
      'the shell approval card',
    );
    const approval = active.getSnapshot().card;
    expect(approval?.kind).toBe('approval');
    if (approval?.kind === 'approval') {
      expect(approval.heading).toBe('Let Plato run this command?');
      expect(approval.preview).toContain('This command comes from the skill "demo-skill".');
    }
    expect(active.getSnapshot().status.mode).toBe('edit');
    active.cardMove(1);
    active.cardConfirm();
    await run;

    expect(existsSync(join(workspace.root, 'made.txt'))).toBe(true);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toContain('Write.');
    expect(tasks[0]).not.toContain('touch made.txt');
  });

  it('asks in edit mode, naming the skill, and a No stops the skill', async () => {
    const workspace = setup({ body: WRITE });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'edit',
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'approval',
      'the edit approval card',
    );
    const approval = active.getSnapshot().card;
    expect(approval?.kind).toBe('approval');
    if (approval?.kind === 'approval') {
      expect(approval.preview).toContain('This command comes from the skill "demo-skill".');
    }
    active.cardConfirm();
    await run;

    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Plato did not run this skill: the command was not approved.',
    );
    expect(tasks).toHaveLength(0);
    expect(existsSync(join(workspace.root, 'made.txt'))).toBe(false);
  });

  it('runs without a card in auto mode', async () => {
    const workspace = setup({ body: WRITE });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'auto',
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    await active.handleCommand('/demo-skill');

    expect(active.getSnapshot().card).toBeNull();
    expect(existsSync(join(workspace.root, 'made.txt'))).toBe(true);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toContain('Write.');
    expect(tasks[0]).not.toContain('touch made.txt');
  });

  it('stops with the failed sentence when the command fails', async () => {
    const workspace = setup({
      body: '---\nname: demo-skill\ndescription: A shell skill.\n---\nFail.\n\n!`false`\n',
    });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'auto',
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    await active.handleCommand('/demo-skill');

    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Plato stopped this skill: the command failed. The skill text was not sent.',
    );
    expect(tasks).toHaveLength(0);
  });

  it('stops with the timeout sentence when the command times out', async () => {
    const workspace = setup({ body: READ_ONLY });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'auto',
      skillRunner: async () => ({ kind: 'timeout' }),
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    await active.handleCommand('/demo-skill');

    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Plato stopped this skill: the command took too long and was stopped. The skill text was not sent.',
    );
    expect(tasks).toHaveLength(0);
  });

  it('stops with the too-long sentence when the output pushes past the cap', async () => {
    const workspace = setup({ body: READ_ONLY });
    const tasks: string[] = [];
    const active = session(workspace, scripted([{ text: 'done' }], tasksOf(tasks)), {
      mode: 'auto',
      // The shell tool caps its own stdout at 8k, so a cap test needs a large
      // output from the runner itself; the final-text cap is core's.
      skillRunner: async () => ({ kind: 'ok', output: 'x'.repeat(130_000) }),
    });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    await active.handleCommand('/demo-skill');

    expect(
      active
        .getSnapshot()
        .rows.some((row) => /^Skill "demo-skill" is too long to load \(\d+ characters\)\.$/.test(row.text)),
    ).toBe(true);
    expect(tasks).toHaveLength(0);
  });

  it('runs a shell block the model loads through the skill tool', async () => {
    const workspace = setup({ body: READ_ONLY });
    const toolResults: string[] = [];
    const active = session(
      workspace,
      scripted(
        [
          { tool: { name: 'skill', input: { name: 'demo-skill', args: 'chained' } } },
          { text: 'Chained.' },
        ],
        (request) => {
          const last = request.messages[request.messages.length - 1]!;
          for (const block of last.content) {
            if (block.type === 'tool_result' && typeof block.content === 'string') {
              toolResults.push(block.content);
            }
          }
        },
      ),
      { mode: 'edit' },
    );
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    await active.submit('ask the model to chain');

    const result = toolResults.find((text) => text.includes('Base directory for this skill:'));
    expect(result).toBeDefined();
    expect(result).toContain('shell-ok');
    expect(result).not.toContain('!`');
    expect(result!.endsWith('\n\nARGUMENTS: chained')).toBe(true);
  });
});

describe("a skill's allowed-tools grant", () => {
  // `touch` asks in edit; the grant names it as a prefix, so the first command
  // is covered and the second, `mkdir`, is not.
  const TWO_COMMANDS =
    '---\nname: demo-skill\ndescription: A grant skill.\nallowed-tools: Bash(touch:*)\n---\n' +
    'Steps.\n\n!`touch granted.txt`\n\n!`mkdir other`\n';
  const ONE_COMMAND =
    '---\nname: demo-skill\ndescription: A grant skill.\nallowed-tools: Bash(touch:*)\n---\n' +
    'Steps.\n\n!`touch granted.txt`\n';

  it('offers the card in edit; an allowed command runs without a shell card', async () => {
    const workspace = setup({ body: TWO_COMMANDS });
    const active = session(workspace, scripted([{ text: 'done' }]), { mode: 'edit' });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card');
    const grant = active.getSnapshot().card;
    expect(grant?.kind).toBe('grant');
    if (grant?.kind === 'grant') {
      expect(grant.options).toEqual([
        'Allow this time',
        'Allow for this session',
        'Ask every time',
      ]);
      // The default never widens permission on an unanswered card.
      expect(grant.selected).toBe(0);
      expect(grant.body).toContain(
        'The skill "demo-skill" wants to use these tools without asking you each time:',
      );
      expect(grant.body).toContain('  Bash(touch:*)');
      expect(grant.body).not.toContain('⚠');
    }
    active.cardConfirm();
    // The granted command ran with no card; the next one still asks.
    await waitUntil(() => active.getSnapshot().card?.kind === 'approval', 'the shell card');
    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(true);
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Allowed this time: Bash(touch:*).',
    );
    active.cardConfirm();
    await run;

    expect(existsSync(join(workspace.root, 'other'))).toBe(false);
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Plato did not run this skill: the command was not approved.',
    );
  });

  it('flags a whole-shell grant so the view can draw the caution', async () => {
    const workspace = setup({
      body: '---\nname: demo-skill\ndescription: A grant skill.\nallowed-tools: Bash\n---\n' +
        'Steps.\n\n!`touch granted.txt`\n',
    });
    const active = session(workspace, scripted([{ text: 'done' }]), { mode: 'edit' });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card');
    const card = active.getSnapshot().card;
    expect(card?.kind).toBe('grant');
    if (card?.kind === 'grant') {
      expect(card.wholeShell).toBe(true);
      expect(card.body).toContain('  Bash');
      // The sentence is core's; the host adds the icon, so it is not here.
      expect(card.body).not.toContain('This allows every command.');
    }
    active.cardConfirm();
    await run;
    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(true);
  });

  it('keeps asking when asked, and the declined set is not offered again', async () => {
    const workspace = setup({ body: ONE_COMMAND });
    const active = session(workspace, scripted([{ text: 'done' }]), { mode: 'edit' });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card');
    active.cardMove(2);
    active.cardConfirm();
    await waitUntil(() => active.getSnapshot().card?.kind === 'approval', 'the shell card');
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'The skill will run. Plato will ask before using these tools.',
    );
    active.cardConfirm();
    await run;
    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(false);

    // The same set declined in this session is not offered again; the run
    // goes straight to the shell card.
    const again = active.handleCommand('/demo-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'approval',
      'the shell card on the second run',
    );
    active.cardConfirm();
    await again;
  });

  it('a session grant survives the next message, and asking again restores the card', async () => {
    const workspace = setup({ body: ONE_COMMAND });
    const active = session(workspace, scripted([{ text: 'done' }]), { mode: 'edit' });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card');
    active.cardMove(1);
    active.cardConfirm();
    await run;
    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(true);
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Allowed for this session: Bash(touch:*). You can change this in /skills.',
    );

    // The next run asks nothing.
    rmSync(join(workspace.root, 'granted.txt'), { force: true });
    await active.handleCommand('/demo-skill');
    expect(active.getSnapshot().card).toBeNull();
    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(true);

    // /skills lists the session grant and takes it back.
    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    let card = active.getSnapshot().card;
    if (card?.kind !== 'skills') return;
    expect(card.lines.join('\n')).toContain('Allowed for this session');
    expect(card.lines.join('\n')).toContain('Bash(touch:*) (from demo-skill)');
    expect(card.options).toContain('Ask again for Bash(touch:*)');
    active.cardMove(card.options.indexOf('Ask again for Bash(touch:*)'));
    active.cardConfirm();
    // The page stays open; wait for the refreshed page itself, not just the
    // notice, or the pre-revoke card can still be on screen.
    await waitUntil(
      () => {
        const current = active.getSnapshot().card;
        return (
          current?.kind === 'skills' &&
          !current.lines.join('\n').includes('(from demo-skill)') &&
          active.getSnapshot().rows.some(
            (row) => row.text === 'Revoked. Plato asks before using Bash(touch:*) again.',
          )
        );
      },
      'the refreshed page without the grant',
    );
    card = active.getSnapshot().card;
    expect(card?.kind).toBe('skills');
    if (card?.kind === 'skills') {
      expect(card.lines.join('\n')).not.toContain('(from demo-skill)');
    }
    active.cardCancel();
    await page;

    // The card is back.
    const third = active.handleCommand('/demo-skill');
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card again');
    active.cardCancel();
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'approval',
      'the shell card after the dismissal',
    );
    active.cardConfirm();
    await third;
  });

  it('draws no grant card in plan; the switch to edit asks it before the command', async () => {
    const workspace = setup({ body: ONE_COMMAND });
    const active = session(workspace, scripted([{ text: 'done' }]), { mode: 'plan' });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.handleCommand('/demo-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'invocation',
      'the invocation card',
    );
    active.cardMove(1);
    active.cardConfirm();
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card');
    expect(active.getSnapshot().status.mode).toBe('edit');
    active.cardConfirm();
    await run;

    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(true);
  });

  it('asks nothing in auto mode', async () => {
    const workspace = setup({ body: ONE_COMMAND });
    const active = session(workspace, scripted([{ text: 'done' }]), { mode: 'auto' });
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    await active.handleCommand('/demo-skill');

    expect(active.getSnapshot().card).toBeNull();
    expect(existsSync(join(workspace.root, 'granted.txt'))).toBe(true);
  });

  it("covers the model's own shell call after a grant", async () => {
    const workspace = setup({ body: ONE_COMMAND });
    const active = session(
      workspace,
      scripted([
        { tool: { name: 'skill', input: { name: 'demo-skill' } } },
        { tool: { name: 'shell', input: { command: 'touch via-model.txt' } } },
        { text: 'Done.' },
      ]),
      { mode: 'edit' },
    );
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const run = active.submit('use the skill');
    await waitUntil(() => active.getSnapshot().card?.kind === 'grant', 'the grant card');
    active.cardConfirm();
    await run;

    expect(existsSync(join(workspace.root, 'via-model.txt'))).toBe(true);
    expect(
      active.getSnapshot().rows.filter(
        (row) => row.kind === 'notice' && row.text.includes('Let Plato run this command?'),
      ),
    ).toHaveLength(0);
  });
});

describe("a skill's hooks consent", () => {
  // The command never really runs: the injected runner answers with code 2 and
  // the reason on stderr, which is how a PreToolUse hook blocks (B-9).
  const GUARD =
    '---\nname: guard-skill\ndescription: A hook skill.\n' +
    'hooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n' +
    "          command: 'echo blocked >&2; exit 2'\n" +
    '---\nDo the guard.\n';
  const CARD_LINE = 'Before a tool call · echo blocked >&2; exit 2';

  interface FakeHooks {
    calls: HookProcessRequest[];
    runner: HookProcessRunner;
  }

  function fakeHooks(results: HookProcessResult[] = []): FakeHooks {
    const calls: HookProcessRequest[] = [];
    return {
      calls,
      runner: async (request) => {
        calls.push(request);
        return results.shift() ?? { code: 0, stdout: '', stderr: '', timedOut: false };
      },
    };
  }

  async function imported(
    body: string,
    provider: ChatProvider,
    extra: { mode?: Mode; hookRunner: HookProcessRunner },
  ): Promise<Session> {
    const workspace = setup({ folder: 'guard-skill', body });
    const active = session(workspace, provider, extra);
    await active.skillsReady;
    await active.answerSkillsOffer('import');
    return active;
  }

  it('offers the card in auto, before the body expands', async () => {
    const hooks = fakeHooks();
    const active = await imported(GUARD, scripted([{ text: 'ok' }]), {
      mode: 'auto',
      hookRunner: hooks.runner,
    });

    const run = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    const card = active.getSnapshot().card;
    if (card?.kind === 'hook-consent') {
      expect(card.body).toBe(
        'The skill "guard-skill" wants to run these commands by itself while it works:',
      );
      expect(card.lines).toEqual([CARD_LINE]);
      expect(card.options).toEqual([
        'Allow this time',
        'Allow for this session',
        'Do not run them',
      ]);
      // The default never widens permission on an unanswered card.
      expect(card.selected).toBe(0);
    }
    active.cardConfirm();
    await run;

    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Hooks: allowed for this run.',
    );
    // No tool call happened, so the hook itself never ran.
    expect(hooks.calls).toHaveLength(0);
  });

  it('a Pre hook block refuses one call, and the run continues', async () => {
    const hooks = fakeHooks([
      { code: 2, stdout: '', stderr: 'blocked', timedOut: false },
    ]);
    let seen = '';
    const provider = scripted(
      [
        { tool: { name: 'shell', input: { command: 'touch hooked.txt' } } },
        { text: 'Done.' },
      ],
      (request) => {
        seen = JSON.stringify(request.messages);
      },
    );
    const active = await imported(GUARD, provider, { mode: 'auto', hookRunner: hooks.runner });

    const run = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardConfirm();
    await run;

    expect(existsSync(join(active.root, 'hooked.txt'))).toBe(false);
    expect(hooks.calls).toHaveLength(1);
    expect(hooks.calls[0]?.event).toBe('PreToolUse');
    expect(hooks.calls[0]?.command).toBe('echo blocked >&2; exit 2');
    expect(hooks.calls[0]?.payload).toContain('"tool_name":"Bash"');
    // The reason is the tool result the model reads, not a run failure.
    expect(seen.replace(/\\"/g, '"')).toContain(
      'The skill "guard-skill" stopped this call: blocked',
    );
    // The run continued: the model's next answer was taken.
    expect(
      active.getSnapshot().rows.some(
        (row) => row.kind === 'assistant' && row.text.includes('Done.'),
      ),
    ).toBe(true);
  });

  it('a non-matching call runs and fires no hook', async () => {
    const WRITE_GUARD = GUARD.replace('matcher: Bash', 'matcher: Write');
    const hooks = fakeHooks();
    const active = await imported(
      WRITE_GUARD,
      scripted([
        { tool: { name: 'shell', input: { command: 'touch not-matched.txt' } } },
        { text: 'Done.' },
      ]),
      { mode: 'auto', hookRunner: hooks.runner },
    );

    const run = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardConfirm();
    await run;

    expect(existsSync(join(active.root, 'not-matched.txt'))).toBe(true);
    expect(hooks.calls).toHaveLength(0);
  });

  it('a session consent survives the next load; the hook still runs', async () => {
    const hooks = fakeHooks();
    const active = await imported(GUARD, scripted([{ text: 'ok' }]), {
      mode: 'edit',
      hookRunner: hooks.runner,
    });

    const first = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardMove(1);
    active.cardConfirm();
    await first;
    expect(active.getSnapshot().rows.map((row) => row.text)).toContain(
      'Hooks: allowed for this session.',
    );

    const second = active.handleCommand('/guard-skill');
    await second;
    expect(active.getSnapshot().card).toBeNull();
  });

  it('a decline is remembered, and the model is told the hooks are off', async () => {
    const hooks = fakeHooks();
    let seen = '';
    const provider = scripted([{ text: 'ok' }], (request) => {
      seen = JSON.stringify(request.messages);
    });
    const active = await imported(GUARD, provider, { mode: 'edit', hookRunner: hooks.runner });

    const first = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardMove(2);
    active.cardConfirm();
    await first;

    const rows = active.getSnapshot().rows.map((row) => row.text);
    expect(rows).toContain('Hooks: will not run.');
    // The host's line is the only one: the person just answered the card, so
    // core does not restate it with its "defines hooks" notice.
    expect(rows).not.toContain('The skill "guard-skill" defines hooks. They will not run.');
    expect(seen.replace(/\\"/g, '"')).toContain(
      'Hooks from the skill "guard-skill" are not running. Do not rely on them.',
    );

    const second = active.handleCommand('/guard-skill');
    await second;
    expect(active.getSnapshot().card).toBeNull();
  });

  it('Esc dismisses without storing; the next load asks again', async () => {
    const hooks = fakeHooks();
    const active = await imported(GUARD, scripted([{ text: 'ok' }]), {
      mode: 'edit',
      hookRunner: hooks.runner,
    });

    const first = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardCancel();
    await first;
    const rows = active.getSnapshot().rows.map((row) => row.text);
    expect(rows).not.toContain('Hooks: will not run.');
    expect(rows).not.toContain('Hooks: allowed for this run.');

    const second = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card again',
    );
    active.cardCancel();
    await second;
  });

  it('opens the full hook list with v, and Esc returns with the same selection', async () => {
    const hooks = fakeHooks();
    const active = await imported(GUARD, scripted([{ text: 'ok' }]), {
      mode: 'auto',
      hookRunner: hooks.runner,
    });

    const run = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardMove(1);
    active.cardShowHookList();
    let card = active.getSnapshot().card;
    expect(card?.kind).toBe('hook-list');
    if (card?.kind === 'hook-list') {
      expect(card.skill).toBe('guard-skill');
      expect(card.lines).toEqual([CARD_LINE]);
    }
    // Enter answers nothing while the view is open.
    active.cardConfirm();
    expect(active.getSnapshot().card?.kind).toBe('hook-list');

    active.cardCancel();
    card = active.getSnapshot().card;
    expect(card?.kind).toBe('hook-consent');
    if (card?.kind === 'hook-consent') {
      expect(card.selected).toBe(1);
    }

    active.cardCancel();
    await run;
  });

  it('/skills shows the session consent and Stop running them revokes it', async () => {
    const hooks = fakeHooks();
    const active = await imported(GUARD, scripted([{ text: 'ok' }]), {
      mode: 'edit',
      hookRunner: hooks.runner,
    });

    const first = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardMove(1);
    active.cardConfirm();
    await first;

    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    let card = active.getSnapshot().card;
    if (card?.kind === 'skills') {
      expect(card.lines.join('\n')).toContain('Hooks: allowed for this session.');
      expect(card.options).toContain('Stop running them');
      active.cardMove(card.options.indexOf('Stop running them'));
      active.cardConfirm();
    }
    await waitUntil(
      () => {
        const current = active.getSnapshot().card;
        return current?.kind === 'skills' && !current.lines.join('\n').includes('Hooks: allowed');
      },
      'the refreshed page without the consent',
    );
    active.cardCancel();
    await page;

    // The consent is gone, so the next load asks again.
    const third = active.handleCommand('/guard-skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card after revoking',
    );
    active.cardCancel();
    await third;
  });

  it('a model-loaded skill asks consent in the run, and a decline reaches it', async () => {
    const hooks = fakeHooks();
    let seen = '';
    const provider = scripted(
      [
        { tool: { name: 'skill', input: { name: 'guard-skill' } } },
        { tool: { name: 'shell', input: { command: 'touch model-hooked.txt' } } },
        { text: 'Done.' },
      ],
      (request) => {
        seen = JSON.stringify(request.messages);
      },
    );
    const active = await imported(GUARD, provider, { mode: 'auto', hookRunner: hooks.runner });

    const run = active.submit('use the guard skill');
    await waitUntil(
      () => active.getSnapshot().card?.kind === 'hook-consent',
      'the consent card',
    );
    active.cardMove(2);
    active.cardConfirm();
    await run;

    expect(existsSync(join(active.root, 'model-hooked.txt'))).toBe(true);
    expect(hooks.calls).toHaveLength(0);
    // One system note in the skill's own tool result, not one per call (A7).
    const notes =
      seen.replace(/\\"/g, '"').split('Hooks from the skill "guard-skill" are not running.')
        .length - 1;
    expect(notes).toBe(1);
  });
});

describe('the /skills page', () => {
  it('shows the source and its skill, and disabling removes it from the menu', async () => {
    const workspace = setup();
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    let card = active.getSnapshot().card;
    expect(card?.kind).toBe('skills');
    if (card?.kind !== 'skills') return;
    expect(card.lines.join('\n')).toContain("A skill's text is instructions to the model.");
    expect(card.lines.join('\n')).toContain('claude · home — ~/.claude/skills');
    expect(card.options).toContain('Disable demo-skill');
    expect(card.options).toContain('Remove demo-skill');
    expect(card.options).toContain('Remove all copies from ~/.claude/skills');

    const disableAt = card.options.indexOf('Disable demo-skill');
    active.cardMove(disableAt);
    active.cardConfirm();
    // The page stays open after an action, so the next card is the refreshed one.
    await waitUntil(
      () => {
        const current = active.getSnapshot().card;
        return current?.kind === 'skills' && current.options.includes('Enable demo-skill');
      },
      'the refreshed skills page',
    );
    card = active.getSnapshot().card;
    expect(card?.kind).toBe('skills');
    if (card?.kind === 'skills') {
      expect(card.lines.join('\n')).toContain('demo-skill — claude · home — disabled');
    }
    active.cardCancel();
    await page;

    // A disabled skill is absent from the menu (S-E11).
    expect(active.getSnapshot().skillRows).toEqual([]);
  });

  it('names the shell commands a skill will run', async () => {
    const workspace = setup({
      body: '---\nname: demo-skill\ndescription: A demo skill for the tests.\n---\nRun the check:\n\n!`echo hello`\n',
    });
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    const card = active.getSnapshot().card;
    expect(card?.kind).toBe('skills');
    if (card?.kind === 'skills') {
      expect(card.lines.join('\n')).toContain(
        'This skill runs 1 shell command; each one follows the current mode and its approval card.',
      );
    }
    active.cardCancel();
    await page;
  });

  it('names the tools a skill asks to use without a card', async () => {
    const workspace = setup({
      body: '---\nname: demo-skill\ndescription: A grant skill.\nallowed-tools: Bash(touch:*)\n---\nRun it.\n',
    });
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;
    await active.answerSkillsOffer('import');

    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    const card = active.getSnapshot().card;
    expect(card?.kind).toBe('skills');
    if (card?.kind === 'skills') {
      expect(card.lines.join('\n')).toContain(
        'This skill wants to use 1 tool without asking.',
      );
    }
    active.cardCancel();
    await page;
  });

  it('imports and updates from the page', async () => {
    const workspace = setup();
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;

    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    let card = active.getSnapshot().card;
    if (card?.kind !== 'skills') return;
    expect(card.options).toContain('Import 1 skill from ~/.claude/skills');
    expect(card.options).toContain('Not now — ~/.claude/skills');
    active.cardMove(card.options.indexOf('Import 1 skill from ~/.claude/skills'));
    active.cardConfirm();
    await waitUntil(
      () => {
        const current = active.getSnapshot().card;
        return (
          current?.kind === 'skills' &&
          active.getSnapshot().rows.some(
            (row) => row.text === 'Imported 1 skill from ~/.claude/skills.',
          )
        );
      },
      'the import and the refreshed page',
    );
    card = active.getSnapshot().card;
    expect(card?.kind).toBe('skills');
    if (card?.kind === 'skills') {
      expect(card.lines.join('\n')).toContain('demo-skill — claude · home — enabled');
    }
    active.cardCancel();
    await page;
    expect(active.getSnapshot().skillRows).toHaveLength(1);
  });

  it('declines from the page and names the source folder', async () => {
    const workspace = setup();
    const active = session(workspace, scripted([{ text: 'ok' }]));
    await active.skillsReady;

    const page = active.handleCommand('/skills');
    await waitUntil(() => active.getSnapshot().card?.kind === 'skills', 'the skills page');
    const card = active.getSnapshot().card;
    if (card?.kind !== 'skills') return;
    active.cardMove(card.options.indexOf('Not now — ~/.claude/skills'));
    active.cardConfirm();
    await waitUntil(
      () =>
        active.getSnapshot().card?.kind === 'skills' &&
        active
          .getSnapshot()
          .rows.some(
            (row) => row.text === 'Not now. /skills can import from ~/.claude/skills later.',
          ),
      'the decline notice and the refreshed page',
    );
    active.cardCancel();
    await page;
  });
});

describe('the H.4 summary sentences', () => {
  const base = {
    scope: 'home' as const,
    source: 'claude' as const,
    display: '~/.claude/skills',
    skipped: 0,
    folders: [],
    copiesFailed: [],
  };

  it('names the count when every skill imported', () => {
    expect(importedLine({ ...base, imported: 12, refused: 0, refusals: [] })).toBe(
      'Imported 12 skills from ~/.claude/skills.',
    );
  });

  it('names the one refusal reason beside the count', () => {
    expect(
      importedLine({
        ...base,
        imported: 11,
        refused: 1,
        refusals: [
          'Not imported: grill-me runs shell commands in its text, which Plato does not run yet.',
        ],
      }),
    ).toBe(
      'Imported 11 of 12 skills from ~/.claude/skills. 1 was not imported: grill-me runs shell commands in its text.',
    );
  });

  it('uses the plural for the total, not the imported count', () => {
    expect(
      importedLine({
        ...base,
        imported: 1,
        refused: 1,
        refusals: ['Not imported: draft has no name Plato can use.'],
      }),
    ).toBe(
      'Imported 1 of 2 skills from ~/.claude/skills. 1 was not imported: draft has no name Plato can use.',
    );
  });

  it('points at /skills when more than three were refused', () => {
    expect(importedLine({ ...base, imported: 8, refused: 4, refusals: [] })).toBe(
      'Imported 8 of 12 skills from ~/.claude/skills. 4 were not imported. /skills shows why.',
    );
  });
});
