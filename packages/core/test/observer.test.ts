import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_CHANGE_MAX_CHARS,
  EVIDENCE_FAILURE_MAX_CHARS,
  ObserverAgent,
  RECAP_MAX_CHARS,
  changeEvidence,
  evidenceStats,
  failureEvidence,
} from '../src/runtime/observer.js';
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

describe('observer evidence (D49hg)', () => {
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

  it('reports safe evidence counts without the evidence text', () => {
    expect(evidenceStats(undefined)).toBeUndefined();
    expect(evidenceStats({ changes: [] })).toBeUndefined();
    expect(evidenceStats({ changes: ['abc'], failure: 'def' })).toEqual({
      changes: 1,
      failure: true,
      chars: 6,
    });
  });

  it('puts changes and failure evidence in the digest before the narration tail', async () => {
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
        failure: 'shell python3 -m unittest failed:\nAssertionError',
      },
    );
    expect(seen).toContain('RECENT FILE CHANGES (truncated):\n--- a.py\nx = 1');
    expect(seen).toContain(
      'LAST FAILED TOOL OUTPUT (truncated):\nshell python3 -m unittest failed:\nAssertionError',
    );
    expect(seen.indexOf('RECENT FILE CHANGES')).toBeLessThan(
      seen.indexOf('CODER RECENT REPLY'),
    );
    expect(seen.indexOf('LAST FAILED TOOL OUTPUT')).toBeLessThan(
      seen.indexOf('CODER RECENT REPLY'),
    );
  });

  it('keeps only the newest four changes and omits empty evidence', () => {
    const o = new ObserverAgent(fakeProvider('{"action":"noop"}'), OPTS);
    const d = o.digest('t', [], {
      changes: ['--- 1', '--- 2', '--- 3', '--- 4', '--- 5'],
    });
    expect(d).not.toContain('--- 1');
    expect(d).toContain('--- 5');
    const empty = o.digest('t', [], { changes: ['   '] });
    expect(empty).not.toContain('RECENT FILE CHANGES');
    expect(empty).not.toContain('LAST FAILED TOOL OUTPUT');
  });
});
