import { describe, expect, it } from 'vitest';
import {
  CHANGED_FILES_BLOCK_MAX_CHARS,
  CHANGED_FILES_HEADING,
  DIGEST_PATH_MAX_CHARS,
  GUIDANCE_HISTORY_MAX_CHARS,
  GUIDANCE_HISTORY_MAX_ENTRIES,
  EDIT_RELATION_CURRENT,
  EDIT_RELATION_STALE,
  EVIDENCE_CHANGE_MAX_CHARS,
  EVIDENCE_COMMAND_MAX_CHARS,
  EVIDENCE_FAILURE_MAX_CHARS,
  EVIDENCE_FINAL_ANSWER_MAX_CHARS,
  EVIDENCE_OUTPUT_MAX_CHARS,
  GUIDANCE_DIGEST_MAX_CHARS,
  NOOP_EDITS_HEADING,
  ObserverAgent,
  RECAP_MAX_CHARS,
  STASH_ACTIVE_LABEL,
  StashTracker,
  addGuidanceHistory,
  changeEvidence,
  clipCommandLine,
  clipPathLine,
  countToolCalls,
  toolDigestLine,
  commandContextNote,
  commandOutputEvidence,
  evidenceStats,
  failureEvidence,
  formatChangedFiles,
  formatNoopEdits,
  guidanceDigestNote,
  guidanceHistoryNote,
  noopEditLabel,
} from '../src/runtime/observer.js';
import type { DigestEntry, ObserverGuidanceEntry } from '../src/runtime/observer.js';
import type { ChatProvider, TurnRequest, TurnResponse } from '../src/providers/types.js';

function fakeProvider(reply: string | Error): ChatProvider {
  return {
    id: 'anthropic',
    async completeTurn(_req: TurnRequest): Promise<TurnResponse> {
      if (reply instanceof Error) {
        throw reply;
      }
      return {
        content: [{ type: 'text', text: reply }],
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    },
  };
}

const OPTS = {
  model: 'anthropic:claude-3-5-haiku-latest',
  guidance: true,
  pause: true,
  cancel: true,
  maxInterventions: 5,
};

describe('ObserverAgent', () => {
  it('parses a clean JSON guidance action and counts it', async () => {
    const o = new ObserverAgent(
      fakeProvider('{"action":"guidance","message":"check the manifest"}'),
      OPTS,
    );
    const a = await o.observe('fix bugs', []);
    expect(a).toEqual({ action: 'guidance', message: 'check the manifest' });
    expect(o.interventions).toBe(1);
  });

  it('accepts JSON wrapped in prose or fences', async () => {
    const o = new ObserverAgent(
      fakeProvider('Here is my decision:\n```json\n{"action":"pause"}\n```\nthanks'),
      OPTS,
    );
    expect(await o.observe('t', [])).toEqual({ action: 'pause' });
  });

  it('carries the philosopher’s reason for a pause, as one clean line', async () => {
    const o = new ObserverAgent(
      fakeProvider(
        '{"action":"pause","message":"The edit rewrites checkoutTotal.\\n  Check the price rule."}',
      ),
      OPTS,
    );
    expect(await o.observe('t', [])).toEqual({
      action: 'pause',
      message: 'The edit rewrites checkoutTotal. Check the price rule.',
    });
  });

  it('drops an empty pause reason rather than showing an empty one', async () => {
    const o = new ObserverAgent(fakeProvider('{"action":"pause","message":"   "}'), OPTS);
    expect(await o.observe('t', [])).toEqual({ action: 'pause' });
  });

  it('cuts a long pause reason to the width of one notice row', async () => {
    const o = new ObserverAgent(
      fakeProvider(`{"action":"pause","message":"${'x'.repeat(400)}"}`),
      OPTS,
    );
    const a = await o.observe('t', []);
    const message = a.action === 'pause' ? a.message ?? '' : '';
    expect(message).toHaveLength(240);
    expect(message.endsWith('…')).toBe(true);
  });

  it('enforces permission tiers: disabled cancel degrades to noop', async () => {
    const o = new ObserverAgent(
      fakeProvider('{"action":"cancel"}'),
      { ...OPTS, cancel: false },
    );
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(o.interventions).toBe(0);
  });

  it('does not count noop; garbage degrades to noop', async () => {
    const o = new ObserverAgent(fakeProvider('all good, no JSON here'), OPTS);
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(o.interventions).toBe(0);
  });

  it('stops intervening after the cap', async () => {
    const o = new ObserverAgent(
      fakeProvider('{"action":"pause"}'),
      { ...OPTS, maxInterventions: 2 },
    );
    await o.observe('t', []);
    await o.observe('t', []);
    expect(o.interventions).toBe(2);
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(o.interventions).toBe(2);
  });

  it('runs a final-answer review at the cap and allows one guidance beyond it (change A)', async () => {
    let calls = 0;
    const provider: ChatProvider = {
      id: 'anthropic',
      async completeTurn(): Promise<TurnResponse> {
        calls += 1;
        return {
          content: [
            { type: 'text', text: '{"action":"guidance","message":"fix the failing test"}' },
          ],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(provider, { ...OPTS, maxInterventions: 2 });
    await o.observe('t', []);
    await o.observe('t', []);
    expect(o.exhausted).toBe(true);
    expect(o.canCheck(false)).toBe(false);
    expect(o.canCheck(true)).toBe(true);

    // A live check is still skipped at the cap and makes no provider call.
    const before = calls;
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(calls).toBe(before);

    // The final review runs: one guidance may go beyond the cap.
    const first = await o.observe('t', [], undefined, 'n', 'all done, tests pass');
    expect(first).toEqual({ action: 'guidance', message: 'fix the failing test' });
    expect(o.interventions).toBe(3);
    expect(o.finalGuidanceBeyondCap).toBe(1);

    // A second final guidance beyond the cap is refused.
    const second = await o.observe('t', [], undefined, 'n', 'all done again');
    expect(second).toEqual({ action: 'noop' });
    expect(o.interventions).toBe(3);
    expect(o.finalGuidanceBeyondCap).toBe(1);
  });

  it('still honours pause and cancel on a final review at the cap (change A)', async () => {
    const o = new ObserverAgent(
      fakeProvider('{"action":"cancel","message":"the diff does not do the task"}'),
      { ...OPTS, maxInterventions: 1 },
    );
    await o.observe('t', []);
    expect(o.exhausted).toBe(true);
    expect(await o.observe('t', [], undefined, 'n', 'done')).toEqual({
      action: 'cancel',
      message: 'the diff does not do the task',
    });
  });

  it('does not count final guidance against the beyond-cap counter under the cap (change A)', async () => {
    const o = new ObserverAgent(
      fakeProvider('{"action":"guidance","message":"check the second test"}'),
      OPTS,
    );
    await o.observe('t', [], undefined, 'n', 'done, tests pass');
    await o.observe('t', [], undefined, 'n', 'done again, tests pass');
    expect(o.interventions).toBe(2);
    expect(o.finalGuidanceBeyondCap).toBe(0);
  });

  it('provider failure never disturbs the run', async () => {
    const o = new ObserverAgent(
      fakeProvider(new Error('observer endpoint down')),
      OPTS,
    );
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
  });

  it('counts checks and tracks provider failures for health reporting', async () => {
    let fail = true;
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(): Promise<TurnResponse> {
        if (fail) {
          throw new Error('observer endpoint down');
        }
        return { content: [{ type: 'text', text: '{"action":"noop"}' }], usage: { inputTokens: 0, outputTokens: 0 } };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    await o.observe('t', []);
    await o.observe('t', []);
    expect(o.checks).toBe(2);
    expect(o.apiErrors).toBe(2);
    expect(o.lastError).toBe('observer endpoint down');

    fail = false;
    await o.observe('t', []);
    expect(o.apiErrors).toBe(0);
    expect(o.lastError).toBeNull();
    expect(o.checks).toBe(3);
  });

  it('counts unparseable replies as parse errors, not silent noops', async () => {
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: 'The coder seems fine to me, no issues.' }],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(o.checks).toBe(1);
    expect(o.parseErrors).toBe(1);
    expect(o.lastRaw).toContain('coder seems fine');
  });

  it('gives the philosopher room for a reasoning model', async () => {
    let seen: TurnRequest | undefined;
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        seen = req;
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    await o.observe('t', []);
    expect(seen?.maxTokens).toBe(2500);
  });

  it('counts a reply cut off by the allowance apart from an unreadable one', async () => {
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: '' }],
          usage: { inputTokens: 1, outputTokens: 2500 },
          stopReason: 'max_tokens',
        };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(o.cutShort).toBe(1);
    expect(o.parseErrors).toBe(0);
  });

  it('counts tier-degraded actions (pause wanted, pause disabled)', async () => {
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: '{"action":"pause"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(p, { ...OPTS, pause: false });
    expect(await o.observe('t', [])).toEqual({ action: 'noop' });
    expect(o.degraded).toBe(1);
    expect(o.interventions).toBe(0);
    // Same reply with the tier enabled counts as an intervention.
    const o2 = new ObserverAgent(p, { ...OPTS, pause: true });
    const a = await o2.observe('t', []);
    expect(a).toEqual({ action: 'pause' });
    expect(o2.degraded).toBe(0);
    expect(o2.interventions).toBe(1);
  });

  it('meters philosopher usage and prices it via the catalog (D33+)', async () => {
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1000, outputTokens: 100 },
        };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    await o.observe('t', []);
    await o.observe('t', []);
    expect(o.inputTokens).toBe(2000);
    expect(o.outputTokens).toBe(200);
    // haiku 3.5: $0.8/MTok in, $4/MTok out
    expect(o.costUsd).toBeCloseTo((2000 * 0.8 + 200 * 4) / 1_000_000, 8);
  });

  it('digest includes task and recent tool lines', async () => {
    let seen = '';
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req) {
        seen = (req.messages[0]?.content[0] as { text: string }).text;
        return { content: [{ type: 'text', text: '{"action":"noop"}' }], usage: { inputTokens: 0, outputTokens: 0 } };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    o.noteText('I will read the files now.');
    await o.observe('fix the bug', [
      { kind: 'tool', text: 'read_file done' },
      { kind: 'tool', text: 'grep done' },
    ]);
    expect(seen).toContain('TASK: fix the bug');
    expect(seen).toContain('[tool] grep done');
    expect(seen).toContain('CODER RECENT REPLY');
  });

  it('carries a folded-conversation recap above the run events', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), {
      ...OPTS,
      recap: 'Goal: migrate billing.\nDone: schema updated.',
    });
    const d = o.digest('now the tests', [{ kind: 'tool', text: 'grep done' }]);
    expect(d.split('\n')[0]).toBe('TASK: now the tests');
    expect(d).toContain('EARLIER CONVERSATION: Goal: migrate billing.');
    expect(d.indexOf('EARLIER CONVERSATION')).toBeLessThan(d.indexOf('[tool] grep done'));
  });

  it('omits the recap when none is given or it is blank', () => {
    const a = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS).digest('t', []);
    const b = new ObserverAgent(fakeProvider('{"action":"noop"}'), {
      ...OPTS,
      recap: '   ',
    }).digest('t', []);
    expect(a).not.toContain('EARLIER CONVERSATION');
    expect(b).not.toContain('EARLIER CONVERSATION');
  });

  it('caps a long recap so one check stays bounded', () => {
    const long = 'x'.repeat(RECAP_MAX_CHARS + 500);
    const d = new ObserverAgent(fakeProvider('{"action":"noop"}'), {
      ...OPTS,
      recap: long,
    }).digest('t', []);
    const line = d.split('\n')[1] ?? '';
    expect(line.startsWith('EARLIER CONVERSATION: ')).toBe(true);
    expect(line.endsWith('…')).toBe(true);
    expect(line.length).toBeLessThanOrEqual('EARLIER CONVERSATION: '.length + RECAP_MAX_CHARS);
  });

  it('philosopher system does NOT include project-file content (D45a invariant)', async () => {
    let seenSystem = '';
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        seenSystem = req.system;
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(p, { ...OPTS, role: 'A SKEPTICAL REVIEWER' });
    await o.observe('fix the bug', []);
    // D45a: philosophers see the observer SYSTEM + their role only.
    // PLATO.md / AGENTS.md / DEFAULT_PLATO_BODY must NOT appear here.
    // 'Karpathy Guidelines' is a marker unique to DEFAULT_PLATO_BODY.
    expect(seenSystem).not.toContain('Karpathy Guidelines');
    expect(seenSystem).not.toContain('PROJECT TUNING');
    expect(seenSystem).not.toContain('AGENTS BODY');
    expect(seenSystem).toContain('A SKEPTICAL REVIEWER');
  });
});

describe('observer evidence (D49hg/D49hh)', () => {
  it('formats write_file, apply_diff and apply_patch edits as bounded change evidence', () => {
    expect(changeEvidence('write_file', { path: 'a.py', content: 'x = 1\n' })).toContain(
      '--- a.py\nx = 1',
    );
    const diff = changeEvidence('apply_diff', {
      path: 'b.py',
      diffs: [{ search: 'old()', replace: 'new()' }],
    });
    expect(diff).toContain('--- b.py');
    expect(diff).toContain('- old()');
    expect(diff).toContain('+ new()');
    const patch = changeEvidence('apply_patch', {
      patches: [
        { path: 'a.py', diffs: [{ search: 'a', replace: 'b' }] },
        { path: 'b.py', diffs: [{ search: 'c', replace: 'd' }] },
      ],
    });
    expect(patch).toContain('--- a.py');
    expect(patch).toContain('--- b.py');
    expect(changeEvidence('read_file', { path: 'a.py' })).toBeNull();
    const huge = changeEvidence('write_file', {
      path: 'big.py',
      content: 'x'.repeat(EVIDENCE_CHANGE_MAX_CHARS + 500),
    });
    expect(huge?.length).toBeLessThanOrEqual(EVIDENCE_CHANGE_MAX_CHARS);
    expect(huge?.endsWith('…')).toBe(true);
  });

  it('renders a search/replace block as a true line diff, not whole old and new blocks (D49hh)', () => {
    const search = [
      '    """',
      '    than the minimal number of successive lines required.',
      '    """',
      '    decl_1',
      '    decl_2',
    ].join('\n');
    const replace = [
      '    """',
      '    than the minimal number of successive lines required.',
      '    """',
      '    if self.min_lines == 0:',
      '        return',
      '    decl_1',
      '    decl_2',
    ].join('\n');
    const shown = changeEvidence('apply_diff', {
      path: 'pylint/checkers/similar.py',
      diffs: [{ search, replace }],
    });
    expect(shown).toContain('+     if self.min_lines == 0:');
    expect(shown).toContain('+         return');
    // The unchanged docstring and declarations are context, never removed or
    // re-added lines: that misreading caused seven false docstring alarms.
    expect(shown).not.toContain('-     than the minimal');
    expect(shown).not.toContain('+     than the minimal');
    expect(shown).not.toContain('-     decl_1');
    expect(shown).not.toContain('+     decl_1');
    expect(shown).toContain('      than the minimal number of successive lines required.');

    const changed = changeEvidence('apply_diff', {
      path: 'c.py',
      diffs: [{ search: 'a\nold\nc', replace: 'a\nnew\nc' }],
    });
    expect(changed).toContain('- old');
    expect(changed).toContain('+ new');
    expect(changed).toContain('  a');
    expect(changed).toContain('  c');
  });

  it('keeps the head of both sides when a replacement block is too large for LCS (D49hh)', () => {
    const oldLines = Array.from({ length: 400 }, (_, i) => `old-${i}`);
    const newLines = Array.from({ length: 400 }, (_, i) => `new-${i}`);
    const shown = changeEvidence('apply_diff', {
      path: 'huge.py',
      diffs: [{ search: oldLines.join('\n'), replace: newLines.join('\n') }],
    });
    expect(shown).not.toBeNull();
    expect(shown!.length).toBeLessThanOrEqual(EVIDENCE_CHANGE_MAX_CHARS);
    expect(shown).toContain('- old-0');
    expect(shown).toContain('+ new-0');
    expect(shown).toContain('more lines removed');
    expect(shown).toContain('more lines added');
  });

  it('trims long context runs and keeps one divider between hunks (D49hh)', () => {
    const search = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n');
    const replace = ['a', 'B', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'J'].join('\n');
    const shown = changeEvidence('apply_diff', {
      path: 'many.py',
      diffs: [{ search, replace }],
    });
    expect(shown).toContain('- b');
    expect(shown).toContain('+ B');
    expect(shown).toContain('- j');
    expect(shown).toContain('+ J');
    expect(shown).toContain('@@');
    // Unchanged middle lines far from either change are dropped.
    expect(shown).not.toContain('  e');
  });

  it('formats failed tool output with the tail and a bound', () => {
    const failed = failureEvidence(
      'shell',
      { command: 'python3 -m unittest' },
      'trace\nAssertionError: expected 2 got 1',
    );
    expect(failed).toContain('shell python3 -m unittest failed:');
    expect(failed).toContain('AssertionError: expected 2 got 1');
    expect(failureEvidence('shell', { command: 'true' }, '   ')).toBeNull();
    const long = failureEvidence('shell', { command: 'pytest' }, 'x'.repeat(5000));
    const body = long?.split('\n')[1] ?? '';
    expect(body.length).toBeLessThanOrEqual(EVIDENCE_FAILURE_MAX_CHARS);
    expect(body.startsWith('…')).toBe(true);
  });

  it('formats shell and background command output with the tail and a bound (D49hh)', () => {
    const ok = commandOutputEvidence(
      'shell',
      { command: 'pytest -q' },
      '....\n5 passed in 0.12s',
    );
    expect(ok).toContain('shell pytest -q succeeded:');
    expect(ok).toContain('5 passed in 0.12s');
    expect(commandOutputEvidence('read_file', { path: 'a.py' }, 'file text')).toBeNull();
    expect(commandOutputEvidence('shell', { command: 'true' }, '   ')).toBeNull();
    // A background launch is not the command's result.
    expect(
      commandOutputEvidence(
        'shell',
        { command: 'pytest -q', run_in_background: true },
        'started shell 1 (pid 10)',
      ),
    ).toBeNull();
    const bg = commandOutputEvidence(
      'bash_output',
      { id: '1' },
      'shell 1 (exited 1)\nFAILED test_x',
    );
    expect(bg).toBe('bash_output: shell 1 (exited 1)\nFAILED test_x');
    // The status line survives even when the body is long.
    const bgLong = commandOutputEvidence(
      'bash_output',
      { id: '1' },
      `shell 1 (exited 0)\n${'line\n'.repeat(1000)}tail-marker`,
    );
    expect(bgLong).toContain('bash_output: shell 1 (exited 0)');
    expect(bgLong).toContain('tail-marker');
    expect(bgLong!.length).toBeLessThanOrEqual(EVIDENCE_OUTPUT_MAX_CHARS);
    const long = commandOutputEvidence('shell', { command: 'pytest' }, 'x'.repeat(5000));
    const body = long?.split('\n')[1] ?? '';
    expect(body.length).toBeLessThanOrEqual(EVIDENCE_OUTPUT_MAX_CHARS);
    expect(body.startsWith('…')).toBe(true);
  });

  it('builds a bounded previous-guidance digest note (D49hh)', () => {
    expect(guidanceDigestNote('  Check   the diff\nnow  ')).toEqual({
      kind: 'note',
      text: 'YOUR PREVIOUS GUIDANCE: Check the diff now',
    });
    const long = guidanceDigestNote('x'.repeat(1000));
    expect(long.text.length).toBeLessThanOrEqual(
      'YOUR PREVIOUS GUIDANCE: '.length + GUIDANCE_DIGEST_MAX_CHARS,
    );
    expect(long.text.endsWith('…')).toBe(true);
  });

  it('reports safe evidence counts without the evidence text', () => {
    expect(evidenceStats(undefined)).toBeUndefined();
    expect(evidenceStats({ changes: [] })).toBeUndefined();
    expect(evidenceStats({ changes: ['abc'], failure: 'def' })).toEqual({
      changes: 1,
      failure: true,
      diff: false,
      output: false,
      chars: 6,
      // D′ manifest: the heading label actually used (plain, no state known).
      failureLabel: 'plain',
    });
    expect(
      evidenceStats({ changes: [], diff: 'difftext', output: 'outputtext' }),
    ).toEqual({
      changes: 0,
      failure: false,
      diff: true,
      output: true,
      chars: 18,
      diffFilesShown: [],
      outputLabel: 'plain',
    });
  });

  it('puts changes, real diff, failure and command output before the narration tail', async () => {
    let seen = '';
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req) {
        seen = (req.messages[0]?.content[0] as { text: string }).text;
        return {
          content: [{ type: 'text', text: '{"action":"noop"}' }],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    };
    const o = new ObserverAgent(p, OPTS);
    o.noteText('The worker says it is done.');
    await o.observe(
      'fix the bug',
      [{ kind: 'tool', text: 'shell done' }],
      {
        changes: ['--- a.py\nx = 1'],
        diff: 'diff --git a/a.py b/a.py\n+++ b/a.py\n+ x = 1',
        failure: 'shell python3 -m unittest failed:\nAssertionError',
        output: 'shell pytest -q succeeded:\n5 passed',
      },
    );
    expect(seen).toContain(
      'WORKING TREE DIFF — changes made during THIS run only (actual files, earlier uncommitted changes are not shown; truncated):',
    );
    expect(seen).toContain('diff --git a/a.py b/a.py');
    // The tracked edit is in the real diff; the tool-arg copy is not repeated.
    expect(seen).not.toContain('FILE CHANGES SINCE YOUR LAST CHECK');
    expect(seen).not.toContain('EDIT TOOL CHANGES FROM THIS RUN NOT SHOWN');
    expect(seen).toContain(
      'LAST FAILED TOOL OUTPUT (truncated):\nshell python3 -m unittest failed:\nAssertionError',
    );
    expect(seen).toContain(
      'LAST COMMAND OUTPUT (truncated):\nshell pytest -q succeeded:\n5 passed',
    );
    expect(seen.indexOf('WORKING TREE DIFF')).toBeLessThan(
      seen.indexOf('CODER RECENT REPLY'),
    );
    expect(seen.indexOf('LAST FAILED TOOL OUTPUT')).toBeLessThan(
      seen.indexOf('CODER RECENT REPLY'),
    );
    expect(seen.indexOf('LAST COMMAND OUTPUT')).toBeLessThan(
      seen.indexOf('CODER RECENT REPLY'),
    );
  });

  it('never drops tool edits when the working-tree diff is truncated (D49hh)', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: ['--- a.py\n- old\n+ new'],
      diff: 'diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n- old\n+ new\n…',
      diffTruncated: true,
    });
    expect(d).toContain('EDIT TOOL CHANGES SINCE YOUR LAST CHECK (the diff above is truncated):');
    expect(d).toContain('--- a.py\n- old\n+ new');
    expect(evidenceStats({
      changes: ['--- a.py\n- old\n+ new'],
      diff: 'diff --git a/a.py b/a.py\n…',
      diffTruncated: true,
    })).toEqual({
      changes: 1,
      failure: false,
      diff: true,
      output: false,
      chars: expect.any(Number),
      diffFilesShown: ['a.py'],
    });
  });

  it('says when the tracked tree is clean instead of quietly showing stale tool edits (D49hh)', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: ['--- a.py\nREVERTED = 1'],
      diff: '',
    });
    expect(d).toContain(
      'WORKING TREE DIFF: no tracked changes were made during this run (earlier uncommitted work is not shown; files may still be modified from before the run).',
    );
    expect(d).toContain(
      'EDIT TOOL CHANGES FROM THIS RUN NOT SHOWN IN THE WORKING TREE DIFF ABOVE (truncated):',
    );
    expect(d).toContain('REVERTED = 1');
    // A clean diff is not a diff in the record.
    expect(evidenceStats({ changes: ['--- a.py\nREVERTED = 1'], diff: '' })).toEqual({
      changes: 1,
      failure: false,
      diff: false,
      output: false,
      chars: '--- a.py\nREVERTED = 1'.length,
    });
  });

  it('says the diff blocks cover this run only (D49ky)', async () => {
    let system = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req: TurnRequest): Promise<TurnResponse> {
          system = req.system;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    const withDiff = o.digest('t', [], {
      changes: [],
      diff: 'diff --git a/a.py b/a.py\n+++ b/a.py\n+ x = 1',
    });
    expect(withDiff).toContain(
      'WORKING TREE DIFF — changes made during THIS run only (actual files, earlier uncommitted changes are not shown; truncated):',
    );
    const clean = o.digest('t', [], { changes: [], diff: '' });
    expect(clean).toContain(
      'WORKING TREE DIFF: no tracked changes were made during this run (earlier uncommitted work is not shown; files may still be modified from before the run).',
    );
    await o.observe('t', []);
    const flat = system.replace(/\s+/g, ' ');
    expect(flat).toContain(
      'The WORKING TREE DIFF and CHANGED FILES SINCE RUN START blocks list only changes made during this run, against the run-start baseline.',
    );
    expect(flat).toContain(
      'Never tell the coder that earlier work is missing, and never ask it to check or re-verify a file, just because the file is absent from those blocks',
    );
    expect(flat).toContain(
      "the coder's own command output (git status, git diff, build) is the evidence of earlier state",
    );
    expect(flat).toContain(
      'If the point you would send repeats anything in GUIDANCE SENT SO FAR, reply noop; send it again only when new evidence shows a previously raised point was acted on and did not hold.',
    );
  });

  it('keeps tool-arg edits for files the working-tree diff does not cover', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: ['--- tracked.py\n- old\n+ new', '--- new_test.py\nTESTS = 1'],
      diff: 'diff --git a/tracked.py b/tracked.py\n--- a/tracked.py\n+++ b/tracked.py\n- old\n+ new',
    });
    expect(d).toContain(
      'EDIT TOOL CHANGES FROM THIS RUN NOT SHOWN IN THE WORKING TREE DIFF ABOVE (truncated):',
    );
    expect(d).toContain('--- new_test.py');
    expect(d).not.toContain('--- tracked.py\n- old');
  });

  it('keeps only the newest four changes and omits empty evidence', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: ['--- 1', '--- 2', '--- 3', '--- 4', '--- 5'],
    });
    expect(d).not.toContain('--- 1');
    expect(d).toContain('--- 5');
    expect(d).toContain('FILE CHANGES SINCE YOUR LAST CHECK (truncated):');
    const empty = o.digest('t', [], { changes: ['   '] });
    expect(empty).not.toContain('FILE CHANGES SINCE YOUR LAST CHECK');
    expect(empty).not.toContain('LAST FAILED TOOL OUTPUT');
  });

  it('uses the narration snapshot passed to observe, not text noted later (D49hh)', async () => {
    let seen = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req) {
          seen = (req.messages[0]?.content[0] as { text: string }).text;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    o.noteText('at check time');
    const snapshot = o.narrationSnapshot();
    o.noteText('arrived during the async read');
    await o.observe('t', [], undefined, snapshot);
    expect(seen).toContain('CODER RECENT REPLY (truncated to last 1500 chars): at check time');
    expect(seen).not.toContain('arrived during the async read');
  });

  it('keeps narration to the latest turn instead of every earlier reply (D49hk)', async () => {
    let seen = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req) {
          seen = (req.messages[0]?.content[0] as { text: string }).text;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    o.noteText('OLD FINAL SUMMARY: I did not add a test and 201 passed.');
    o.beginTurn();
    o.noteText('I added the regression test and reran the file.');
    await o.observe('t', [], undefined, o.narrationSnapshot());
    expect(seen).toContain('CODER RECENT REPLY');
    expect(seen).toContain('I added the regression test and reran the file.');
    expect(seen).not.toContain('OLD FINAL SUMMARY');

    // A tool-only turn keeps only the most recent reply as context.
    o.beginTurn();
    expect(o.narrationSnapshot()).toBe('I added the regression test and reran the file.');
    o.beginTurn();
    expect(o.narrationSnapshot()).toBe('I added the regression test and reran the file.');
  });

  it('holds back a repeated live guidance until the working-tree diff changes (D49hk)', async () => {
    let reply = '{"action":"guidance","message":"Run the failing test."}';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn() {
          return {
            content: [{ type: 'text', text: reply }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    const diffA = 'diff --git a/a.py b/a.py\n+ one';
    const first = await o.observe('t', [], { changes: [], diff: diffA });
    expect(first.action).toBe('guidance');
    expect(o.interventions).toBe(1);

    // Same working tree, reworded demand: held back, no intervention used.
    reply = '{"action":"guidance","message":"Please rerun the test and do not call it done."}';
    const repeat = await o.observe('t', [], { changes: [], diff: diffA });
    expect(repeat.action).toBe('noop');
    expect(o.interventions).toBe(1);

    // A new file change reopens guidance.
    const changed = await o.observe('t', [], {
      changes: [],
      diff: 'diff --git a/a.py b/a.py\n+ one\n+ two',
    });
    expect(changed.action).toBe('guidance');
    expect(o.interventions).toBe(2);

    // The final-answer review is not gated: the end of the run is new evidence.
    const gate = await o.observe('t', [], {
      changes: [],
      diff: 'diff --git a/a.py b/a.py\n+ one\n+ two',
    }, undefined, 'All tests pass.');
    expect(gate.action).toBe('guidance');
    expect(o.interventions).toBe(3);
  });

  it('does not gate guidance when no working-tree diff is available (D49hk)', async () => {
    const o = new ObserverAgent(
      fakeProvider('{"action":"guidance","message":"Run the tests."}'),
      OPTS,
    );
    const a = await o.observe('t', [], { changes: [] });
    const b = await o.observe('t', [], { changes: [] });
    expect(a.action).toBe('guidance');
    expect(b.action).toBe('guidance');
    expect(o.interventions).toBe(2);
  });
});

describe('observer command context and completion gate (D49hi)', () => {
  it('keeps the full bounded command and warns when it uses git stash', () => {
    const command =
      'cd /tmp/proj && git stash push -- packages/foo.py && ' +
      'python -m pytest tests/test_a.py -k "' + 'important_case_' + 'x'.repeat(150) + '" ' +
      '--maxfail=1 > /tmp/out.txt 2>&1; git stash pop';
    const ev = commandOutputEvidence('shell', { command }, '5 passed');
    expect(ev).not.toBeNull();
    expect(ev!).toContain(command);
    expect(ev!).toContain('NOTE: this command uses git stash;');
    expect(ev!).toContain('5 passed');
    // The old 120-char header lost the stash/pop and flags after that point.
    expect(ev!.indexOf('git stash pop')).toBeGreaterThan(120);
  });

  it('bounds a long command head and tail so trailing flags stay visible', () => {
    const command = 'echo ' + 'a'.repeat(EVIDENCE_COMMAND_MAX_CHARS + 200) + ' --flag-at-end';
    const ev = commandOutputEvidence('shell', { command }, 'ok');
    expect(ev).not.toBeNull();
    expect(ev!).toContain('echo ');
    expect(ev!).toContain('…');
    expect(ev!).toContain('--flag-at-end');
    expect(ev!.split('\n')[0]!.length).toBeLessThanOrEqual(
      'shell  succeeded:'.length + EVIDENCE_COMMAND_MAX_CHARS,
    );
  });

  it('does not warn for read-only stash listing or ordinary git commands', () => {
    expect(commandContextNote('git stash list')).toBeNull();
    expect(commandContextNote('git stash show -p')).toBeNull();
    expect(commandContextNote('git diff --stat && git status --short')).toBeNull();
    expect(commandContextNote('git stash push -m wip')).toContain('NOTE:');
    expect(commandContextNote('git checkout -q HEAD -- a.py')).toContain('NOTE:');
    expect(commandContextNote('git restore a.py')).toContain('NOTE:');
  });

  it('adds the baseline warning to failed shell output as well', () => {
    const ev = failureEvidence(
      'shell',
      { command: 'git stash && python -m pytest tests/test_a.py' },
      'FAILED test_a',
    );
    expect(ev).not.toBeNull();
    expect(ev!.toLowerCase()).toContain('git stash');
    expect(ev!).toContain('NOTE: this command uses git stash;');
    expect(ev!).toContain('FAILED test_a');
  });

  it('shows the final answer in the digest and sends it to the provider', async () => {
    let seen = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req) {
          seen = (req.messages[0]?.content[0] as { text: string }).text;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    const answer = 'I fixed the bug and all tests pass.\n' + 'y'.repeat(80);
    const d = o.digest('t', [], undefined, 'narration', answer);
    expect(d).toContain('FINAL ANSWER REVIEW');
    expect(d).toContain(answer);
    expect(d.indexOf('FINAL ANSWER REVIEW')).toBeLessThan(d.indexOf('CODER RECENT REPLY'));
    await o.observe('t', [], undefined, 'narration', answer);
    expect(seen).toContain('FINAL ANSWER REVIEW');
    expect(seen).toContain(answer);
  });

  it('bounds a long final answer head and tail', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const answer =
      'START ' + 'm'.repeat(EVIDENCE_FINAL_ANSWER_MAX_CHARS + 500) + ' END';
    const d = o.digest('t', [], undefined, 'n', answer);
    expect(d).toContain('START ');
    expect(d).toContain(' END');
    expect(d).toContain('…');
    expect(d.length).toBeLessThan(EVIDENCE_FINAL_ANSWER_MAX_CHARS + 2000);
  });

  it('returns noop on an aborted check without counting an API error', async () => {
    const ctrl = new AbortController();
    let gotSignal: AbortSignal | undefined;
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req) {
          gotSignal = req.signal;
          ctrl.abort();
          throw new Error('aborted');
        },
      },
      OPTS,
    );
    const action = await o.observe('t', [], undefined, 'n', 'final answer', ctrl.signal);
    expect(gotSignal).toBe(ctrl.signal);
    expect(action).toEqual({ action: 'noop' });
    expect(o.apiErrors).toBe(0);
    expect(o.lastError).toBeNull();
  });
});

describe('recent command history and guidance clipping (D49hj)', () => {
  it('shows recent shell commands in full bounded form with tree-state notes', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const first = 'python - <<\'E\' p="sympy/polys/densetools.py"; /tmp/t.py';
    const second = 'git stash push -q; python -m pytest tests/test_a.py; git stash pop -q';
    const d = o.digest('t', [], { changes: [], recentCommands: [first, second] });
    expect(d).toContain('RECENT SHELL COMMANDS (most recent last, truncated):');
    expect(d).toContain(`1. ${first}`);
    expect(d).toContain(`2. ${second} NOTE: this command uses git stash;`);
  });

  it('bounds each recent command head and tail and reports safe audit markers', () => {
    const long = 'git stash push -q -- a.py; echo ' + 'a'.repeat(EVIDENCE_COMMAND_MAX_CHARS + 100) + ' --tail-flag';
    const stats = evidenceStats({
      changes: [],
      recentCommands: [long, 'git checkout -- a.py'],
    });
    expect(stats).toMatchObject({
      commands: 2,
      commandContext: 'both',
      commandTruncated: true,
    });
    const d = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS).digest(
      't',
      [],
      { changes: [], recentCommands: [long] },
    );
    expect(d).toContain('echo ');
    expect(d).toContain('--tail-flag');
    expect(d).toContain('…');
  });

  it('clips a long guidance reply at a sentence then word boundary, never mid-word', async () => {
    const sentences = 'Check the failing test before you report completion. '.repeat(20);
    const o = new ObserverAgent(
      fakeProvider(JSON.stringify({ action: 'guidance', message: sentences })),
      OPTS,
    );
    const a = await o.observe('t', []);
    const message = a.action === 'guidance' ? a.message : '';
    expect(message.length).toBeLessThanOrEqual(500);
    expect(message.endsWith('…')).toBe(true);
    expect(message.slice(0, -1).trimEnd().endsWith('completion.')).toBe(true);

    const words = 'alpha beta gamma delta '.repeat(60);
    const o2 = new ObserverAgent(
      fakeProvider(JSON.stringify({ action: 'guidance', message: words })),
      OPTS,
    );
    const b = await o2.observe('t', []);
    const message2 = b.action === 'guidance' ? b.message : '';
    expect(message2.length).toBeLessThanOrEqual(500);
    expect(message2.endsWith('…')).toBe(true);
    expect(
      message2
        .slice(0, -1)
        .trimEnd()
        .split(/\s+/)
        .every((word) => ['alpha', 'beta', 'gamma', 'delta'].includes(word)),
    ).toBe(true);
  });
});

describe('digest state-tracking (change C)', () => {
  it('C1 keeps a full command line and cuts a long one with a visible marker', () => {
    const command = 'python -m pytest testing/tests/test_very_long_module_name.py -k test_something -x';
    expect(command.length).toBeGreaterThan(80);
    const line = toolDigestLine('shell', { command }, 'done', true);
    expect(line).toBe(`shell ${command} done`);
    expect(line).not.toContain('INCOMPLETE');

    const long = `python -m pytest ${'dir/'.repeat(200)}test_all.py --maxfail=1`;
    const cut = toolDigestLine('shell', { command: long }, 'done', true);
    expect(cut).toContain('INCOMPLETE COMMAND');
    expect(cut).toContain(`cut at ${EVIDENCE_COMMAND_MAX_CHARS} characters`);
    expect(cut).toContain('--maxfail=1');
    expect(clipCommandLine(long).length).toBeLessThanOrEqual(EVIDENCE_COMMAND_MAX_CHARS);

    expect(toolDigestLine('apply_diff', { path: 'src/a.ts' }, 'requested')).toBe(
      'apply_diff src/a.ts requested',
    );
    expect(toolDigestLine('shell', { command: 'pytest' }, 'done', false)).toBe(
      'shell pytest done (error)',
    );
    const longPath = `src/${'deep/'.repeat(80)}file.ts`;
    const pathLine = toolDigestLine('write_file', { path: longPath }, 'done', true);
    expect(pathLine).toContain('INCOMPLETE PATH');
    expect(clipPathLine(longPath).length).toBeLessThanOrEqual(DIGEST_PATH_MAX_CHARS);
  });

  it('C2 labels a failure and an output as current or stale, and leaves the heading plain when unknown', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const current = o.digest('t', [], {
      changes: [],
      failure: 'shell pytest failed:\nFAILED test_a',
      output: 'shell pytest succeeded:\n5 passed',
      failureState: 'current',
      outputState: 'current',
    });
    expect(current).toContain(`LAST FAILED TOOL OUTPUT — ${EDIT_RELATION_CURRENT} (truncated):`);
    expect(current).toContain(`LAST COMMAND OUTPUT — ${EDIT_RELATION_CURRENT} (truncated):`);
    expect(current).not.toContain('STALE');

    const stale = o.digest('t', [], {
      changes: [],
      failure: 'shell pytest failed:\nFAILED test_a',
      output: 'shell pytest succeeded:\n5 passed',
      failureState: 'stale',
      outputState: 'stale',
    });
    expect(stale).toContain(
      `LAST FAILED TOOL OUTPUT — ${EDIT_RELATION_STALE}; not a current failure (truncated):`,
    );
    expect(stale).toContain(
      `LAST COMMAND OUTPUT — ${EDIT_RELATION_STALE}; not a current result (truncated):`,
    );

    const unknown = o.digest('t', [], {
      changes: [],
      failure: 'shell pytest failed:\nFAILED test_a',
      output: 'shell pytest succeeded:\n5 passed',
    });
    expect(unknown).toContain('LAST FAILED TOOL OUTPUT (truncated):');
    expect(unknown).toContain('LAST COMMAND OUTPUT (truncated):');
  });

  it('C3 labels commands and outputs produced while a git stash was active', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: [],
      recentCommands: [
        'git stash push -q',
        { command: 'python -m pytest tests/test_a.py', stashActive: true },
      ],
      output: 'shell python -m pytest tests/test_a.py succeeded:\n2 passed',
      outputState: 'current',
      outputStashActive: true,
      failure: 'shell python -m pytest tests/test_b.py failed:\nFAILED test_b',
      failureState: 'stale',
      failureStashActive: true,
    });
    expect(d).toContain(
      `2. python -m pytest tests/test_a.py [${STASH_ACTIVE_LABEL}]`,
    );
    expect(d).toContain(
      `LAST COMMAND OUTPUT — ${STASH_ACTIVE_LABEL}: this command ran while git stash was active (truncated):`,
    );
    expect(d).toContain(
      `LAST FAILED TOOL OUTPUT — ${STASH_ACTIVE_LABEL}: this command ran while git stash was active; ${EDIT_RELATION_STALE} (truncated):`,
    );
    // A plain string command carries no stash label.
    const plain = o.digest('t', [], { changes: [], recentCommands: ['pytest -q'] });
    expect(plain).toContain('1. pytest -q');
    expect(plain).not.toContain(STASH_ACTIVE_LABEL);
  });

  it('tracks stash push, pop and read-only stash commands in order', () => {
    const t = new StashTracker();
    expect(t.active).toBe(false);
    expect(t.usedDuringRun).toBe(false);
    t.note('git stash list');
    t.note('git stash show');
    expect(t.active).toBe(false);
    expect(t.usedDuringRun).toBe(false);

    t.note('git stash push -q -- a.py');
    expect(t.active).toBe(true);
    expect(t.usedDuringRun).toBe(true);
    t.note('python -m pytest tests/test_a.py');
    expect(t.active).toBe(true);
    t.note('git stash pop -q');
    expect(t.active).toBe(false);
    expect(t.usedDuringRun).toBe(true);
    expect(t.snapshot(0, false)).toEqual({
      usedDuringRun: true,
      listCount: 0,
      workingTreeEmpty: false,
    });

    const bare = new StashTracker();
    bare.note('git stash -u');
    expect(bare.active).toBe(true);
    const chained = new StashTracker();
    chained.note('git stash push -q; pytest -q; git stash apply -q');
    expect(chained.usedDuringRun).toBe(true);
    expect(chained.active).toBe(false);
    expect(chained.snapshot()).toEqual({ usedDuringRun: true });
  });
});

describe('shared guidance history across philosophers (change D)', () => {
  it('shows the other philosopher’s guidance with its author in every digest', () => {
    const history: ObserverGuidanceEntry[] = [];
    const aristotle = new ObserverAgent(fakeProvider('{"action":"noop"}'), {
      ...OPTS,
      guidanceHistory: history,
    });
    const pythagoras = new ObserverAgent(fakeProvider('{"action":"noop"}'), {
      ...OPTS,
      guidanceHistory: history,
    });
    expect(aristotle.digest('t', [])).not.toContain('GUIDANCE SENT SO FAR');

    addGuidanceHistory(history, 'Aristotle', 'Run the failing test before you finish.');
    const seen = pythagoras.digest('t', []);
    expect(seen).toContain('GUIDANCE SENT SO FAR IN THIS RUN (all philosophers):');
    expect(seen).toContain('- Aristotle: Run the failing test before you finish.');
    // The author of the message also sees the shared list.
    expect(aristotle.digest('t', [])).toContain('- Aristotle: Run the failing test before you finish.');

    addGuidanceHistory(history, 'Pythagoras', 'Add a regression test for the edge case.');
    const after = aristotle.digest('t', []);
    expect(after).toContain('- Aristotle: Run the failing test before you finish.');
    expect(after).toContain('- Pythagoras: Add a regression test for the edge case.');

    // The existing own-guidance note still works alongside the shared list.
    const own = aristotle.digest('t', [
      guidanceDigestNote('Run the failing test before you finish.'),
    ]);
    expect(own).toContain('YOUR PREVIOUS GUIDANCE: Run the failing test before you finish.');
    expect(own).toContain('- Pythagoras: Add a regression test for the edge case.');
  });

  it('keeps the shared guidance block bounded in entries, message length and total size', () => {
    const history: ObserverGuidanceEntry[] = [];
    for (let i = 1; i <= 14; i++) {
      addGuidanceHistory(history, i % 2 === 0 ? 'Aristotle' : 'Pythagoras', `message ${i}`);
    }
    const note = guidanceHistoryNote(history);
    expect(note).not.toBeNull();
    const lines = note!.text.split('\n');
    expect(lines[0]).toBe('GUIDANCE SENT SO FAR IN THIS RUN (all philosophers):');
    expect(lines).toHaveLength(1 + GUIDANCE_HISTORY_MAX_ENTRIES);
    expect(note!.text).toContain('- Aristotle: message 14');
    expect(note!.text).not.toContain('message 3');

    const long = 'x'.repeat(2000);
    addGuidanceHistory(history, 'Aristotle', long);
    const clipped = guidanceHistoryNote(history)!;
    expect(clipped.text).toContain(`${'x'.repeat(GUIDANCE_DIGEST_MAX_CHARS - 1)}…`);
    expect(clipped.text.length).toBeLessThanOrEqual(GUIDANCE_HISTORY_MAX_CHARS + 120);

    expect(guidanceHistoryNote([])).toBeNull();
    const empty: ObserverGuidanceEntry[] = [];
    addGuidanceHistory(empty, 'Aristotle', '   ');
    expect(empty).toEqual([]);
    expect(guidanceHistoryNote(empty)).toBeNull();
  });

  it('the observer prompt tells philosophers not to repeat another philosopher’s point', async () => {
    const history: ObserverGuidanceEntry[] = [];
    let system = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req: TurnRequest): Promise<TurnResponse> {
          system = req.system;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      { ...OPTS, guidanceHistory: history },
    );
    addGuidanceHistory(history, 'Aristotle', 'Run the failing test.');
    await o.observe('t', []);
    expect(system).toContain('GUIDANCE SENT SO FAR');
    expect(system).toContain("do not repeat another philosopher's point");
  });
});

describe('final-answer review prompt (change E)', () => {
  it('asks the five review questions and keeps the action format and guidance-only rules', async () => {
    let system = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req: TurnRequest): Promise<TurnResponse> {
          system = req.system;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    await o.observe('t', []);
    expect(system).toContain('When the digest says FINAL ANSWER REVIEW');
    expect(system).toMatch(/\(1\) does the diff modify or delete\s+existing tests/);
    expect(system).toMatch(/\(2\) does the diff change behaviour the task did not ask\s+for/);
    expect(system).toMatch(/\(3\) is every claim in the final answer backed by a command run after\s+the last edit/);
    expect(system).toMatch(/\(4\) if DETERMINISTIC COMPLETION CHECK FLAGS are shown, are\s+they addressed;/);
    // D49ji (P10): the fifth check names the fabricated-answer shape.
    expect(system).toMatch(
      /\(5\) does the final answer say that a command ran, a file\s+was read, or a result was observed when the tool calls of this run do not\s+show it\?/,
    );
    expect(system).toContain('An answer that reports results from a run with no tool calls is fabricated');
    expect(system).toContain('name the claim that has no tool call behind it');
    // D49ji (P10): the live rule for a repeated or markup reply.
    expect(system.replace(/\s+/g, ' ')).toContain(
      "Intervene at once when the coder's latest reply repeats one sentence several times, or contains a tool call written as markup instead of made as a call: tell it to make the call in the same reply.",
    );
    expect(system.replace(/\s+/g, ' ')).toContain(
      'Check that answer against the working-tree diff, the tool calls of this run, and the latest command output',
    );
    // Output format and action schema are unchanged.
    expect(system).toContain('Answer with EXACTLY one line of');
    expect(system).toContain('{"action":"noop"}');
    expect(system).toContain('{"action":"guidance","message":"..."}');
    expect(system).toContain('{"action":"pause","message":"..."}');
    expect(system).toContain('{"action":"cancel","message":"..."}');
    expect(system).toContain('Be conservative: intervene only when clearly warranted');
  });
});

describe('changed-files provenance block (change A′, D49hs)', () => {
  const files = [
    { path: 'src/a.py', status: 'modified' as const, removedLines: 1, addedLines: 3 },
    { path: 'tests/test_y.py', status: 'modified' as const, removedLines: 2, addedLines: 3 },
    { path: 'tests/test_x.py', status: 'added' as const, removedLines: 0, addedLines: 40 },
    { path: 'tests/test_z.py', status: 'modified' as const, removedLines: 0, addedLines: 5 },
  ];

  it('names new test files, existing test files with removals and pure additions plainly, tests first', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], { changes: [], changedFiles: files });
    expect(d).toContain(CHANGED_FILES_HEADING);
    const lines = d.slice(d.indexOf(CHANGED_FILES_HEADING)).split('\n');
    expect(lines[1]).toBe('- tests/test_x.py: NEW test file added in this run (+40 -0)');
    expect(lines[2]).toBe(
      '- tests/test_y.py: existing test file, 2 lines removed or replaced (+3 -2)',
    );
    expect(lines[3]).toBe(
      '- tests/test_z.py: existing test file edited, no existing lines removed (+5 -0)',
    );
    expect(lines[4]).toBe('- src/a.py: existing, +3 -1');
    // Test lines precede the source line.
    expect(d.indexOf('tests/test_x.py')).toBeLessThan(d.indexOf('src/a.py'));
    // The block is on a live check too, not only the final one.
    expect(d).not.toContain('FINAL ANSWER REVIEW');
  });

  it('covers deleted tests, pure-addition source edits and deleted source files', () => {
    const block = formatChangedFiles([
      { path: 'tests/test_old.py', status: 'deleted', removedLines: 20, addedLines: 0 },
      { path: 'src/b.py', status: 'modified', removedLines: 0, addedLines: 5 },
      { path: 'src/c.py', status: 'deleted', removedLines: 7, addedLines: 0 },
      { path: 'src/new.py', status: 'added', removedLines: 0, addedLines: 12 },
    ]);
    expect(block?.text).toContain('- tests/test_old.py: existing test file DELETED in this run (-20)');
    expect(block?.text).toContain('- src/b.py: edited, no existing lines removed (+5 -0)');
    expect(block?.text).toContain('- src/c.py: DELETED in this run (-7)');
    expect(block?.text).toContain('- src/new.py: new file added in this run (+12 -0)');
    expect(block?.omitted).toBe(0);
  });

  it('folds files beyond the bound into "+N more files" and stays within the block bound', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      path: `tests/test_case_${String(i).padStart(2, '0')}_long_name.py`,
      status: 'modified' as const,
      removedLines: 1,
      addedLines: 4,
    }));
    const block = formatChangedFiles(many);
    expect(block).not.toBeNull();
    expect(block!.text.length).toBeLessThanOrEqual(CHANGED_FILES_BLOCK_MAX_CHARS + 1);
    expect(block!.shown.length).toBeLessThan(15);
    expect(block!.shown.length + block!.omitted).toBe(15);
    expect(block!.text).toMatch(new RegExp(`\\+${block!.omitted} more files?$`));
    expect(formatChangedFiles([])).toBeNull();
    expect(formatChangedFiles(undefined)).toBeNull();
    // Same input in any order gives the same block.
    const reversed = [...files].reverse();
    expect(formatChangedFiles(reversed)!.text).toBe(formatChangedFiles(files)!.text);
  });

  it('shows no-op edit calls in their own block and never as changed files', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: [],
      changedFiles: [{ path: 'src/a.py', status: 'modified', removedLines: 1, addedLines: 2 }],
      noopEdits: ['apply_diff tests/test_residue.py'],
    });
    expect(d).toContain(NOOP_EDITS_HEADING);
    expect(d).toContain('- apply_diff tests/test_residue.py: no change applied');
    expect(d.indexOf(CHANGED_FILES_HEADING)).toBeLessThan(d.indexOf(NOOP_EDITS_HEADING));

    const block = formatNoopEdits(['a', 'b', 'c', 'd', 'e']);
    expect(block?.shown).toEqual(['b', 'c', 'd', 'e']);
    expect(formatNoopEdits([])).toBeNull();
    expect(formatNoopEdits(undefined)).toBeNull();
  });

  it('labels only real no-op outputs as no-op edits', () => {
    const diffArgs = { path: 'tests/test_residue.py' };
    expect(
      noopEditLabel('apply_diff', diffArgs, 'no change: the edits cancel each other out — nothing was written'),
    ).toBe('apply_diff tests/test_residue.py');
    expect(noopEditLabel('apply_diff', diffArgs, 'no change: the SEARCH and REPLACE blocks are identical — nothing was written')).toBe(
      'apply_diff tests/test_residue.py',
    );
    expect(noopEditLabel('apply_diff', diffArgs, 'applied 0 block(s), no-op 2, 1 unchanged')).toBe(
      'apply_diff tests/test_residue.py',
    );
    expect(
      noopEditLabel(
        'apply_patch',
        { patches: [{ path: 'a.py' }, { path: 'b.py' }] },
        'no changes (2 file(s) already applied)',
      ),
    ).toBe('apply_patch a.py, b.py');
    expect(noopEditLabel('apply_diff', diffArgs, 'applied 1 block(s), no-op 0')).toBeNull();
    expect(noopEditLabel('apply_diff', diffArgs, 'patched 1 file(s)\na.py: 1 block(s), no-op 0')).toBeNull();
    expect(noopEditLabel('write_file', { path: 'a.py' }, 'created a.py')).toBeNull();
    expect(noopEditLabel('shell', { command: 'pytest' }, 'no change: text')).toBeNull();
    expect(noopEditLabel('apply_diff', diffArgs, undefined)).toBeNull();
  });
});

describe('digest provenance prompt (change C′, D49hs)', () => {
  it('explains the excerpt, the edit-tool excerpts and the existing-test rule', async () => {
    let system = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req: TurnRequest): Promise<TurnResponse> {
          system = req.system;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    await o.observe('t', []);
    expect(system).toContain('at most 1800 characters, changed test files first');
    expect(system).toContain('can stop mid-file; a file not shown may still have changed');
    expect(system).toContain('check the CHANGED FILES block');
    expect(system).toContain('shows what the tool was asked to apply, not a confirmed change to the workspace');
    expect(system).toContain('an edit can apply nothing');
    expect(system).toContain('Do not claim that a test existed before this run');
    expect(system).toContain('unless the CHANGED FILES block, a diff hunk, or a completion-check flag shows it');
    // Output format, action schema and guidance-only rules unchanged.
    expect(system).toContain('Answer with EXACTLY one line of');
    expect(system).toContain('{"action":"noop"}');
    expect(system).toContain('{"action":"guidance","message":"..."}');
    expect(system).toContain('Be conservative: intervene only when clearly warranted');
  });
});

describe('evidence manifest in the run record (change D′, D49hs)', () => {
  it('records files shown and omitted, changed-file lines, labels and flags', () => {
    const stats = evidenceStats({
      changes: [],
      diff: [
        'diff --git a/tests/test_a.py b/tests/test_a.py',
        '+def test_new():',
        'diff --git a/src/a.py b/src/a.py',
        '+x = 1',
        '…',
        'DIFF EXCERPT TRUNCATED — not shown: src/b.py',
        'UNTRACKED FILES (not in this diff): tests/test_new.py',
      ].join('\n'),
      diffTruncated: true,
      changedFiles: [
        { path: 'src/a.py', status: 'modified', removedLines: 1, addedLines: 2 },
        { path: 'src/b.py', status: 'modified', removedLines: 3, addedLines: 0 },
        { path: 'tests/test_a.py', status: 'modified', removedLines: 0, addedLines: 4 },
        { path: 'tests/test_new.py', status: 'added', removedLines: 0, addedLines: 10 },
      ],
      noopEdits: ['apply_diff tests/test_residue.py', 'apply_patch a.py'],
      failure: 'shell pytest failed:\nFAILED test_a',
      failureState: 'stale',
      output: 'shell pytest succeeded:\n3 passed',
      outputState: 'current',
      outputStashActive: true,
      completionFlags: [
        { id: 'B1', name: 'existing-test-modified', message: 'm', evidence: 'e' },
      ],
    });
    expect(stats).toBeDefined();
    expect(stats!.diffFilesShown).toEqual([
      'tests/test_a.py',
      'src/a.py',
      'tests/test_new.py',
    ]);
    expect(stats!.diffFilesOmitted).toBe(1); // src/b.py
    // Paths and status only — no lines, no message, no evidence text.
    expect(stats!.changedFiles).toEqual([
      { path: 'tests/test_a.py', status: 'modified' },
      { path: 'tests/test_new.py', status: 'added' },
      { path: 'src/a.py', status: 'modified' },
      { path: 'src/b.py', status: 'modified' },
    ]);
    expect(stats!.changedFilesOmitted).toBe(0);
    expect(stats!.noopEdits).toBe(2);
    expect(stats!.failureLabel).toBe('stale');
    expect(stats!.outputLabel).toBe('stash');
    expect(stats!.flagsPrinted).toBe(true);
    const json = JSON.stringify(stats);
    expect(json).not.toContain('FAILED test_a');
    expect(json).not.toContain('3 passed');
    expect(json).not.toContain('apply_diff tests/test_residue.py');
  });

  it('maps every heading label and stays compatible with old records', () => {
    const label = (extra: Record<string, unknown>) =>
      evidenceStats({
        changes: [],
        failure: 'x failed:\nboom',
        ...extra,
      })?.failureLabel;
    expect(label({})).toBe('plain');
    expect(label({ failureState: 'current' })).toBe('current');
    expect(label({ failureState: 'stale' })).toBe('stale');
    expect(label({ failureStashActive: true })).toBe('stash');
    expect(label({ failureState: 'stale', failureStashActive: true })).toBe('stash+stale');

    // Old calls without the new evidence fields yield the old stats shape plus
    // only the label for a block that was printed; no manifest fields appear
    // that the evidence could not support.
    const bare = evidenceStats({ changes: ['abc'] });
    expect(bare).toEqual({ changes: 1, failure: false, diff: false, output: false, chars: 3 });
    const withFlags = evidenceStats({
      changes: [],
      completionFlags: [
        { id: 'B3', name: 'no-test-after-edit', message: 'm', evidence: 'e' },
      ],
    });
    expect(withFlags).toEqual({
      changes: 0,
      failure: false,
      diff: false,
      output: false,
      chars: 0,
      flagsPrinted: true,
    });
  });

  it('records changed files even when the excerpt hides some and folds the rest', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      path: `tests/test_case_${String(i).padStart(2, '0')}_long_name.py`,
      status: 'modified' as const,
      removedLines: 1,
      addedLines: 4,
    }));
    const stats = evidenceStats({ changes: [], changedFiles: many, diff: '' });
    expect(stats?.changedFiles?.length).toBeGreaterThan(0);
    expect(stats?.changedFiles?.length).toBeLessThan(15);
    expect(stats?.changedFilesOmitted).toBe(15 - stats!.changedFiles!.length);
    // Each recorded line is path + status only.
    for (const line of stats!.changedFiles!) {
      expect(Object.keys(line).sort()).toEqual(['path', 'status']);
    }
  });
});

describe('the observer is told to guide early giving up (D49jd)', () => {
  it('names giving up early and handing tool work to the user as a reason to send guidance', async () => {
    let system = '';
    const o = new ObserverAgent(
      {
        id: 'anthropic',
        async completeTurn(req: TurnRequest): Promise<TurnResponse> {
          system = req.system;
          return {
            content: [{ type: 'text', text: '{"action":"noop"}' }],
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      OPTS,
    );
    await o.observe('t', []);
    expect(system.replace(/\s+/g, ' ')).toContain(
      'Early giving up, or asking the user to do what a tool could do, is a reason to send guidance.',
    );
  });
});

/**
 * D49ji (2026-12-30, P10): the final-answer digest shows the run's tool-call
 * count, so the observer's fifth check can see a final answer that reports
 * work a run with no tool calls never did.
 */
describe('the final-answer digest shows the run tool-call count (D49ji)', () => {
  const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);

  it('counts calls from the tool digest entries: requested opens, allowed and done continue', () => {
    const entries: DigestEntry[] = [
      { kind: 'tool', text: 'read_file src/a.ts requested' },
      { kind: 'tool', text: 'read_file src/a.ts allowed' },
      { kind: 'tool', text: 'read_file src/a.ts done' },
      { kind: 'tool', text: 'shell npm test requested' },
      { kind: 'tool', text: 'shell npm test allowed' },
      { kind: 'tool', text: 'shell npm test done (error)' },
      { kind: 'note', text: '[guidance] carry on' },
    ];
    expect(countToolCalls(entries)).toBe(2);
    // Refused, denied and standalone declined are one call each; a declined
    // right after requested answers that same call.
    expect(
      countToolCalls([
        { kind: 'tool', text: 'read_file C:\\x.txt refused' },
        { kind: 'tool', text: 'shell ls denied' },
        { kind: 'tool', text: 'write_file out requested' },
        { kind: 'tool', text: 'write_file out declined' },
        { kind: 'tool', text: 'read_file C:\\y.txt declined' },
      ]),
    ).toBe(4);
    expect(countToolCalls([])).toBe(0);
  });

  it('shows 0 tool calls in the final-answer digest and names what that means', () => {
    const d = o.digest('t', [], undefined, 'n', 'Results, observed:');
    expect(d).toContain('FINAL ANSWER REVIEW');
    expect(d).toContain(
      'TOOL CALLS IN THIS RUN: 0 — no tool call was made, so nothing was read, run, or observed in this run.',
    );
    expect(d.indexOf('TOOL CALLS IN THIS RUN')).toBeLessThan(d.indexOf('Results, observed:'));
  });

  it('shows the run count when calls were made, counting past the 40-entry window', () => {
    const many: DigestEntry[] = [];
    for (let i = 0; i < 30; i += 1) {
      many.push({ kind: 'tool', text: `shell step ${i} requested` });
      many.push({ kind: 'tool', text: `shell step ${i} allowed` });
      many.push({ kind: 'tool', text: `shell step ${i} done` });
    }
    const d = o.digest('t', many, undefined, 'n', 'All done.');
    expect(d).toContain('TOOL CALLS IN THIS RUN: 30.');
    expect(d).not.toContain('no tool call was made');
  });
});

describe('an exit-0 no-output shell note is not observer output evidence (D49ji H6)', () => {
  it('returns null for the H6 note and a block for real output', () => {
    expect(
      commandOutputEvidence('shell', { command: 'node -e "1"' }, 'exited 0 with no output'),
    ).toBeNull();
    expect(commandOutputEvidence('shell', { command: 'echo hi' }, 'hi\n')).toContain('hi');
  });
});
