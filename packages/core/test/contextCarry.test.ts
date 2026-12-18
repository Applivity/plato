import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ACTIVITY_LABEL,
  DIGEST_MAX,
  EXCERPT_MAX,
  EXCERPT_SEPARATOR,
  buildFoldPrompt,
  digestToolCall,
  excerptToolResult,
  historyTokens,
  planFold,
  planRequest,
  planTrim,
  requestFromLog,
  retainedTokens,
  toolLine,
  applyFold,
  type LogRow,
} from '../src/runtime/chatlog.js';
import {
  TOOL_DEF_TOKENS,
  buildCompactPrompt,
  compactMessages,
  estimateTokens,
  fixedOverheadTokens,
  promptBreakdown,
} from '../src/runtime/context.js';
import { toolDeclarations } from '../src/tools/schemas.js';
import { runAgentLoop } from '../src/runtime/loop.js';
import { AgentBus, RunController } from '../src/runtime/bus.js';
import { createVault } from '../src/security/mask.js';
import { TranscriptWriter } from '../src/runtime/transcript.js';
import type {
  CanonicalMessage,
  ChatProvider,
  TurnRequest,
  TurnResponse,
} from '../src/providers/types.js';

const you = (text: string): LogRow => ({ k: 'msg', cls: 'you', text });
const bot = (text: string): LogRow => ({ k: 'msg', cls: 'bot', text });
const summary = (text: string): LogRow => ({ k: 'compact', text });
const ran = (
  tool: string,
  digest: string,
  extra: Partial<LogRow> = {},
): LogRow => ({ k: 'tool', tool, phase: 'done', ok: true, digest, ...extra });

function scripted(turns: TurnResponse[]): {
  p: ChatProvider;
  requests: TurnRequest[];
} {
  const requests: TurnRequest[] = [];
  let i = 0;
  return {
    requests,
    p: {
      id: 'anthropic',
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        requests.push({
          ...req,
          messages: req.messages.map((m) => ({
            ...m,
            content: m.content.map((b) => ({ ...b })),
          })),
        });
        const turn = turns[i];
        i += 1;
        if (turn === undefined) throw new Error('unexpected extra turn');
        return turn;
      },
    },
  };
}

const BASE = {
  task: 'test task',
  getMode: () => 'edit' as const,
  approve: () => Promise.resolve(true),
  model: 'anthropic:claude-3-5-haiku-latest',
};

const toolUse = (
  id: string,
  tool: string,
  input: Record<string, unknown>,
): TurnResponse => ({
  content: [{ type: 'tool_use', id, name: tool, input }],
  usage: { inputTokens: 1, outputTokens: 1 },
  stopReason: 'tool_use',
});

const finalText = (text = 'done'): TurnResponse => ({
  content: [{ type: 'text', text }],
  usage: { inputTokens: 1, outputTokens: 1 },
  stopReason: 'stop',
});

function ws(): string {
  return mkdtempSync(join(tmpdir(), 'plato-carry-'));
}

describe('bounded receipt excerpts (2026-12-19)', () => {
  it('keeps short output, normalises line endings, and drops empty output', () => {
    expect(excerptToolResult('')).toBe('');
    expect(excerptToolResult('  \n ')).toBe('');
    expect(excerptToolResult('  first\r\nsecond  ')).toBe('first\nsecond');
    expect(excerptToolResult('short result')).toBe('short result');
  });

  it('caps a long result head+tail with an explicit omitted count, total <= EXCERPT_MAX', () => {
    const raw = 'HEAD-' + 'm'.repeat(5_000) + '-TAIL';
    const excerpt = excerptToolResult(raw);
    expect(excerpt.length).toBeLessThanOrEqual(
      EXCERPT_MAX - EXCERPT_SEPARATOR.length,
    );
    expect(excerpt.startsWith('HEAD-')).toBe(true);
    expect(excerpt.endsWith('-TAIL')).toBe(true);
    expect(excerpt).toMatch(/\[\d+ chars omitted\]/);
    const base = toolLine(ran('shell', './gradlew test'));
    const withExcerpt = toolLine(
      ran('shell', './gradlew test', { excerpt }),
    );
    expect(withExcerpt.startsWith(base + EXCERPT_SEPARATOR)).toBe(true);
    expect(withExcerpt.length - base.length).toBeLessThanOrEqual(EXCERPT_MAX);
  });

  it('appends the excerpt to the receipt line and leaves a row without one byte-identical', () => {
    const plain = toolLine(ran('read_file', 'src/A.ts'));
    expect(plain).toBe('read_file src/A.ts');
    const withExcerpt = toolLine(
      ran('read_file', 'src/A.ts', { excerpt: 'export const x = 1;' }),
    );
    expect(withExcerpt).toBe(
      'read_file src/A.ts — export const x = 1;',
    );
  });

  it('is carried into requests, historyTokens and the fold prompt, never the raw middle', () => {
    const raw =
      'START-'.padEnd(1_200, 'a') +
      'MIDDLE_RAW_MARKER' +
      'b'.repeat(2_000) +
      '-END';
    const excerpt = excerptToolResult(raw);
    expect(excerpt).not.toContain('MIDDLE_RAW_MARKER');
    const rows: LogRow[] = [
      you('read the file'),
      ran('read_file', 'src/A.ts', { excerpt }),
      bot('done'),
    ];
    const activity = requestFromLog(rows).find((t) =>
      t.text.startsWith('[tool activity'),
    );
    expect(activity?.text).toContain('read_file src/A.ts');
    expect(activity?.text).toContain('START-');
    expect(activity?.text).not.toContain('MIDDLE_RAW_MARKER');
    expect(historyTokens(rows)).toBeGreaterThan(
      historyTokens([
        you('read the file'),
        ran('read_file', 'src/A.ts'),
        bot('done'),
      ]),
    );
    const fold = buildFoldPrompt(null, rows);
    expect(fold).toContain('START-');
    expect(fold).not.toContain('MIDDLE_RAW_MARKER');
  });

  it('labels a refused guard call separately from a failure (refusal parity)', () => {
    expect(
      toolLine({
        k: 'tool',
        tool: 'shell',
        phase: 'refused',
        digest: 'cat .env',
        reason: 'secret',
      }),
    ).toBe('shell cat .env (refused: protected path)');
    expect(
      toolLine({
        k: 'tool',
        tool: 'read_file',
        phase: 'refused',
        digest: '../outside',
        reason: 'containment',
      }),
    ).toContain('(refused: outside the workspace)');
    expect(
      toolLine({
        k: 'tool',
        tool: 'shell',
        phase: 'refused',
        digest: 'ls',
        reason: 'relay',
      }),
    ).toContain('(refused: not allowed to send)');
    expect(
      toolLine({
        k: 'tool',
        tool: 'web_fetch',
        phase: 'refused',
        digest: 'https://example.com',
        reason: 'disallowed-tool',
      }),
    ).toContain('(not permitted by the loaded skill)');
    expect(
      toolLine({ k: 'tool', tool: 'shell', phase: 'refused', digest: 'ls' }),
    ).toBe('shell ls (refused)');
  });
});

describe('excerpt and digest bounds and Unicode safety', () => {
  const loneSurrogate = (s: string): boolean => {
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const n = s.charCodeAt(i + 1);
        if (!(n >= 0xdc00 && n <= 0xdfff)) return true;
        i += 1;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        return true;
      }
    }
    return false;
  };

  it('returns an empty excerpt for a non-positive budget', () => {
    expect(excerptToolResult('something', 0)).toBe('');
    expect(excerptToolResult('something', -10)).toBe('');
  });

  it('does not split surrogate pairs at excerpt or digest cuts', () => {
    const emoji = '😀';
    for (const max of [10, 11, 100, 101, 997]) {
      const e = excerptToolResult(emoji.repeat(600), max);
      expect(e.length).toBeLessThanOrEqual(max);
      expect(loneSurrogate(e), `excerpt max ${max}`).toBe(false);
    }
    const d = digestToolCall('shell', { command: emoji.repeat(600) });
    expect(d.length).toBeLessThanOrEqual(DIGEST_MAX);
    expect(loneSurrogate(d)).toBe(false);
  });
});

describe('receipt coverage (digest + excerpt)', () => {
  const samples: Record<string, Record<string, unknown>> = {
    read_file: { path: 'src/a.ts', offset: 100, limit: 50 },
    read_image: { path: 'pic.png' },
    write_file: { path: 'src/b.ts', content: 'x'.repeat(5_000) },
    apply_diff: {
      path: 'src/c.ts',
      diffs: [{ search: 'old body', replace: 'new body' }],
    },
    apply_patch: {
      patches: [{ path: 'a.ts', diffs: [] }, { path: 'b.ts', diffs: [] }],
    },
    shell: { command: 'npm test' },
    bash_output: { id: 'sh-1' },
    kill_shell: { id: 'sh-1' },
    list_dir: { path: 'src' },
    grep: {
      pattern: 'todo',
      regex: true,
      path: 'src',
      glob: '*.ts',
      mode: 'files_with_matches',
    },
    glob: { pattern: '**/*.ts' },
    ask_user: { questions: [{ question: 'which?' }] },
    request_mode: { mode: 'edit', reason: 'PRIVATE_REASON' },
    list_sessions: {},
    send_to_session: { to: 'Plato 2', text: 'PRIVATE_MESSAGE' },
    skill: { name: 'demo', args: 'PRIVATE_SKILL_ARGS' },
    web_fetch: { url: 'https://example.com/page' },
    git: { verb: 'status' },
    todo_write: {
      todos: [{ content: 'one step', status: 'in_progress' }],
    },
  };

  const all = [
    ...toolDeclarations({
      modeRequest: true,
      listSessions: true,
      sendToSession: true,
      skills: true,
    }).map((t) => t.name),
    'mcp__server__search',
  ];

  it('leaves a usable receipt for every declared tool, skill and MCP sample', () => {
    for (const name of all) {
      const args =
        name === 'mcp__server__search'
          ? { query: 'hello', limit: 5 }
          : (samples[name] ?? {});
      const d = digestToolCall(name, args);
      expect(d, name).not.toBe('');
      expect(d.length, name).toBeLessThanOrEqual(DIGEST_MAX);
      const rows: LogRow[] = [
        you('work'),
        ran(name, d, { excerpt: 'bounded piece' }),
        bot('done'),
      ];
      const activity = requestFromLog(rows).find((t) =>
        t.text.startsWith('[tool activity'),
      );
      expect(activity?.text, name).toContain(name);
      expect(activity?.text, name).toContain('bounded piece');
    }
  });

  it('keeps salient arguments for the richer tools and excludes private bodies', () => {
    expect(digestToolCall('read_file', samples['read_file']!)).toBe(
      'src/a.ts offset 100 limit 50',
    );
    expect(digestToolCall('grep', samples['grep']!)).toBe(
      'src for todo (regex) in *.ts mode files_with_matches',
    );
    expect(digestToolCall('skill', samples['skill']!)).toBe(
      'demo (18 chars args)',
    );
    expect(digestToolCall('skill', samples['skill']!)).not.toContain(
      'PRIVATE_SKILL_ARGS',
    );
    expect(digestToolCall('request_mode', samples['request_mode']!)).toBe(
      'edit',
    );
    expect(
      digestToolCall('send_to_session', samples['send_to_session']!),
    ).toBe('to Plato 2 (15 chars)');
    expect(digestToolCall('list_sessions', {})).toBe('running sessions');
    expect(
      digestToolCall('mcp__server__search', {
        query: 'hello',
        limit: 5,
        body: 'z'.repeat(5_000),
      }),
    ).toBe('query(5 chars) limit(number) body(5000 chars)');
    expect(
      digestToolCall('mcp__server__search', { body: 'z'.repeat(5_000) }),
    ).not.toContain('zzzz');
    // Unknown MCP schemas may carry secrets in short string or scalar fields.
    const auth = digestToolCall('mcp__server__auth', {
      token: 'abc123',
      apiKey: 'sk-live-999',
      pin: 1234,
      query: 'hello',
    });
    expect(auth).toBe('token(6 chars) apiKey(11 chars) pin(number) query(5 chars)');
    for (const secret of ['abc123', 'sk-live-999', '1234', 'hello']) {
      expect(auth).not.toContain(secret);
    }
  });

  it('keeps only the start of a long shell command and never its credential tail', () => {
    const cmd =
      'start-' +
      'x'.repeat(500) +
      '-end -H "Authorization: Bearer SECRET_AFTER_CUT"';
    const d = digestToolCall('shell', {
      command: cmd,
      run_in_background: true,
    });
    expect(d.length).toBeLessThanOrEqual(DIGEST_MAX);
    expect(d.startsWith('start-')).toBe(true);
    expect(d.endsWith('(background)')).toBe(true);
    expect(d).not.toContain('-end');
    expect(d).not.toContain('SECRET_AFTER_CUT');
    expect(d).not.toContain('Bearer');
    expect(d).not.toContain('\n');
  });

  it('keeps only the start of a long web_fetch URL and never its credential tail', () => {
    const url =
      'https://example.com/' +
      'a'.repeat(200) +
      '?api_key=SECRET_URL_TAIL&page=2';
    const d = digestToolCall('web_fetch', { url });
    expect(d.length).toBeLessThanOrEqual(140);
    expect(d.startsWith('https://example.com/')).toBe(true);
    expect(d.endsWith('…')).toBe(true);
    expect(d).not.toContain('SECRET_URL_TAIL');
    expect(d).not.toContain('api_key');
  });

  it('redacts credential-shaped pieces inside the kept digest prefix', () => {
    const shell = digestToolCall('shell', {
      command:
        'curl -H "Authorization: Bearer SHORT_SHELL_SECRET" https://example.com',
    });
    expect(shell).not.toContain('SHORT_SHELL_SECRET');
    expect(shell).toContain('Authorization: [redacted]');
    const url = digestToolCall('web_fetch', {
      url: 'https://example.com/page?token=SHORT_URL_SECRET&page=2',
    });
    expect(url).not.toContain('SHORT_URL_SECRET');
    expect(url).toContain('token=[redacted]');
  });

  it('packs a long multi-file patch without cutting a path or losing the count', () => {
    const patches = Array.from({ length: 80 }, (_, i) => ({
      path: `f${i}.ts`,
      diffs: [],
    }));
    const d = digestToolCall('apply_patch', { patches });
    expect(d.length).toBeLessThanOrEqual(DIGEST_MAX);
    expect(d.startsWith('f0.ts')).toBe(true);
    expect(d).toContain('f79.ts');
    expect(d).toMatch(/… \+\d+ more/);
  });

  it('packs a very large patch list within bound', () => {
    const patches = Array.from({ length: 5_000 }, (_, i) => ({
      path: `f${i}.ts`,
      diffs: [],
    }));
    const d = digestToolCall('apply_patch', { patches });
    expect(d.length).toBeLessThanOrEqual(DIGEST_MAX);
    expect(d.startsWith('f0.ts')).toBe(true);
    expect(d).toContain('f4999.ts');
    expect(d).toMatch(/… \+\d+ more/);
  });
});

describe('retained memory measurement and fold threshold', () => {
  it('separates fixed overhead (base system + tool definitions) from live results', () => {
    const tools = toolDeclarations().slice(0, 2);
    const b = promptBreakdown('base system', [], tools);
    expect(b.toolDefs).toBe(2 * TOOL_DEF_TOKENS);
    expect(b.tool).toBe(b.toolDefs);
    expect(fixedOverheadTokens('base system', tools)).toBe(b.total);
    const live = promptBreakdown(
      'base system',
      [
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              toolUseId: 't',
              content: 'x'.repeat(400),
              isError: false,
            },
          ],
        },
      ],
      tools,
    );
    expect(live.toolDefs).toBe(b.toolDefs);
    expect(live.tool).toBeGreaterThan(live.toolDefs);
  });

  it('measures retained memory as overhead + next-request history, with the request cap', () => {
    const rows: LogRow[] = [
      you('hello'),
      ran('read_file', 'src/a.ts', { excerpt: 'export const a = 1;' }),
      bot('answer'),
    ];
    expect(retainedTokens(rows, 500)).toBe(historyTokens(rows) + 500);
    const many = Array.from({ length: 10 }, (_, i) =>
      you(('m' + i).padEnd(400, 'x')),
    );
    const p = planRequest(many, 250);
    const expected = p.turns.reduce((n, t) => n + estimateTokens(t.text), 0);
    expect(historyTokens(many, 250)).toBe(expected);
    expect(historyTokens(many, 250)).toBeLessThan(historyTokens(many));
  });

  it('triggers a fold on overhead + history, not history alone', () => {
    const rows: LogRow[] = [
      you('a'.repeat(400)),
      bot('b'.repeat(400)),
      you('c'.repeat(400)),
      bot('d'.repeat(400)),
    ];
    expect(historyTokens(rows)).toBe(400);
    expect(planFold(rows, { maxContext: 1_000, threshold: 0.8 })).toBeNull();
    const p = planFold(rows, {
      maxContext: 1_000,
      threshold: 0.8,
      overheadTokens: 500,
    });
    expect(p).not.toBeNull();
    expect(p!.tokens).toBe(900);
  });

  it('keeps leading tool receipts after a summary under a tight request cap', () => {
    const rows: LogRow[] = [
      summary('S'),
      ran('read_file', 'src/a.ts', { excerpt: 'piece of output' }),
      bot('done'),
    ];
    const turns = requestFromLog(rows, 1);
    expect(turns).toHaveLength(3);
    expect(turns[1]!.text).toContain('read_file src/a.ts');
    expect(turns[1]!.text).toContain('piece of output');
    // The same must hold when the budget keeps every message.
    const more: LogRow[] = [
      summary('S'),
      ran('read_file', 'src/a.ts', { excerpt: 'piece of output' }),
      you('first'),
      bot('second'),
    ];
    const all = requestFromLog(more, 100_000);
    expect(all).toHaveLength(4);
    expect(all[1]!.text).toContain('read_file src/a.ts');
    expect(all[1]!.text).toContain('piece of output');
  });

  it('keeps the 25% fold tail on a normal window even with fixed overhead', () => {
    const rows: LogRow[] = Array.from({ length: 50 }, (_, i) =>
      (i % 2 === 0 ? you : bot)('x'.repeat(1_000)),
    );
    const base = planFold(rows, {
      maxContext: 16_384,
      threshold: 0.8,
      manual: true,
    });
    const withOverhead = planFold(rows, {
      maxContext: 16_384,
      threshold: 0.8,
      manual: true,
      overheadTokens: 4_005,
    });
    expect(base).not.toBeNull();
    expect(withOverhead).not.toBeNull();
    // 25% of 16,384 is 4,096 tokens: sixteen 250-token messages stay.
    expect(withOverhead!.insertAt).toBe(34);
    expect(withOverhead!.insertAt).toBe(base!.insertAt);
    expect(historyTokens(rows.slice(withOverhead!.insertAt))).toBe(4_000);
  });

  it('caps the fold keep budget only when overhead plus 25% exceeds threshold', () => {
    const rows: LogRow[] = Array.from({ length: 50 }, (_, i) =>
      (i % 2 === 0 ? you : bot)('x'.repeat(1_000)),
    );
    const capped = planFold(rows, {
      maxContext: 16_384,
      threshold: 0.8,
      manual: true,
      overheadTokens: 11_000,
    });
    expect(capped).not.toBeNull();
    // Threshold room is 13,107 - 11,000 = 2,107 tokens: eight messages stay.
    expect(capped!.insertAt).toBe(42);
    expect(historyTokens(rows.slice(capped!.insertAt))).toBe(2_000);
  });

  it('recomputes the same retained total from stored rows after a JSON round trip', () => {
    const rows: LogRow[] = [
      you('hello'),
      ran('read_file', 'src/a.ts', { excerpt: 'piece of output' }),
      bot('answer'),
      summary('earlier fact'),
      you('later question'),
      bot('later answer'),
    ];
    const overhead = 4_039;
    const fresh = retainedTokens(rows, overhead);
    const loaded = JSON.parse(JSON.stringify(rows)) as LogRow[];
    expect(retainedTokens(loaded, overhead)).toBe(fresh);
    // A later answer grows the recomputed figure.
    const grown = [...loaded, bot('one more answer')];
    expect(retainedTokens(grown, overhead)).toBeGreaterThan(fresh);
    // A summary hides the history before it: the recomputed figure follows the
    // current rows, not an older total.
    const unfolded: LogRow[] = [
      you('first question '.padEnd(400, 'x')),
      bot('first answer '.padEnd(400, 'x')),
      you('second question'),
      bot('second answer'),
    ];
    const folded = [
      summary('s'),
      ...unfolded.slice(2),
    ];
    expect(retainedTokens(folded, overhead)).toBeLessThan(
      retainedTokens(unfolded, overhead),
    );
  });
});

describe('request cap accounting (2026-12-19)', () => {
  it('counts inbound provenance headers when capping a request', () => {
    const inbound = (text: string): LogRow => ({
      k: 'msg',
      cls: 'in',
      who: 'From Pluto',
      from: 'host',
      text,
    });
    const rows = [
      inbound('one '.padEnd(100, 'x')),
      inbound('two '.padEnd(100, 'x')),
      inbound('three '.padEnd(100, 'x')),
    ];
    const cap = historyTokens(rows.slice(1)) - 1;
    const p = planRequest(rows, cap);
    expect(p.omitted).toBe(1);
  });

  it('counts every activity label when a kept span holds separate tool groups', () => {
    const rows: LogRow[] = [
      you('a'),
      bot('b'),
      bot('c'),
      ran('read_file', 'a.ts'),
      bot('d'),
      ran('read_file', 'b.ts'),
    ];
    const msg = estimateTokens('a');
    const tool = estimateTokens('- read_file a.ts');
    const label = estimateTokens(ACTIVITY_LABEL);
    // The kept span starts at row 2 and holds two tool groups, so two labels.
    // A budget one token below that span must not reach back to row 1.
    const cap = msg * 2 + tool * 2 + label * 2 - 1;
    const p = planRequest(rows, cap);
    expect(p.omitted).toBe(2);
  });
});

describe('planTrim keeps retained memory visible (2026-12-19)', () => {
  it('drops rows a summary already hides before any retained row', () => {
    const rows: LogRow[] = [
      you('ancient question'),
      ran('read_file', 'old.ts'),
      summary('S'),
      you('recent question'),
      ran('read_file', 'new.ts', { excerpt: 'new output' }),
      bot('recent answer'),
    ];
    const { rows: kept, removed } = planTrim(rows, rows.length - 1);
    expect(removed.retained).toBe(0);
    expect(removed.lostRetained).toBe(false);
    expect(kept.some((r) => r.text === 'ancient question')).toBe(false);
    expect(kept.some((r) => r.k === 'compact')).toBe(true);
    expect(kept.some((r) => r.k === 'tool' && r.digest === 'new.ts')).toBe(
      true,
    );
  });

  it('drops display-only rows before a retained tool receipt', () => {
    const rows: LogRow[] = [
      you('question'),
      ran('read_file', 'src/a.ts'),
      { k: 'card-open', tool: 'read_file', preview: 'p' } as LogRow,
    ];
    const { rows: kept, removed } = planTrim(rows, 2);
    expect(removed.retained).toBe(0);
    expect(removed.other).toBe(1);
    expect(kept.some((r) => r.k === 'card-open')).toBe(false);
    expect(kept.some((r) => r.k === 'tool')).toBe(true);
  });

  it('does not count an older hidden summary as the lost active summary', () => {
    const rows: LogRow[] = [
      you('old question'),
      summary('OLD SUMMARY'),
      bot('old answer'),
      summary('ACTIVE SUMMARY'),
      you('new question'),
      bot('new answer'),
    ];
    const { rows: kept, removed } = planTrim(rows, 4);
    expect(removed.lostSummary).toBe(false);
    expect(kept.some((r) => r.k === 'compact' && r.text === 'ACTIVE SUMMARY')).toBe(
      true,
    );
    expect(kept.some((r) => r.text === 'OLD SUMMARY')).toBe(false);
  });

  it('reports retained loss explicitly when the cap reaches retained rows', () => {
    const rows: LogRow[] = [
      you('q'),
      ran('read_file', 'a.ts', { excerpt: 'a' }),
      ran('read_file', 'b.ts', { excerpt: 'b' }),
    ];
    const { removed } = planTrim(rows, 2);
    expect(removed.retained).toBe(1);
    expect(removed.lostRetained).toBe(true);
  });
});

describe('compaction primitives (2026-12-19)', () => {
  const user = (text: string): CanonicalMessage => ({
    role: 'user',
    content: [{ type: 'text', text }],
  });
  const asst = (text: string): CanonicalMessage => ({
    role: 'assistant',
    content: [{ type: 'text', text }],
  });

  it('feeds an earlier summary into a repeat compaction prompt', () => {
    const prompt = buildCompactPrompt([user('newer')], 'OLDER FACTS');
    expect(prompt).toContain('[existing summary of the earlier conversation]');
    expect(prompt).toContain('OLDER FACTS');
    expect(buildCompactPrompt([user('newer')])).not.toContain(
      '[existing summary of the earlier conversation]',
    );
  });

  it('reports keptFrom and forwards priorSummary to the summariser', async () => {
    const seen: TurnRequest[] = [];
    const client = {
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        seen.push(req);
        return {
          content: [{ type: 'text', text: 'NEW SUMMARY' }],
          usage: { inputTokens: 10, outputTokens: 5 },
          stopReason: 'stop',
        };
      },
    };
    const msgs: CanonicalMessage[] = [
      user('a'),
      asst('b'),
      user('c'),
      asst('d'),
      user('e'),
      asst('f'),
    ];
    const r = await compactMessages(client, {
      model: 'anthropic:claude-sonnet-4-5',
      system: 'BASE',
      messages: msgs,
      tools: [],
      keepRecent: 2,
      priorSummary: 'OLDER FACTS',
    });
    expect(r.keptFrom).toBe(4);
    expect(r.messages).toEqual([user('e'), asst('f')]);
    expect(r.summary).toBe('NEW SUMMARY');
    expect(r.system).toBe('BASE\n\n[Conversation summary so far]\nNEW SUMMARY');
    const prompt = (seen[0]!.messages[0]!.content[0] as { text: string }).text;
    expect(prompt).toContain('OLDER FACTS');
  });

  it('does nothing when the split has no older messages, even with a prior summary', async () => {
    let calls = 0;
    const client = {
      async completeTurn(): Promise<TurnResponse> {
        calls += 1;
        return {
          content: [{ type: 'text', text: 'SHOULD NOT HAPPEN' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    const msgs: CanonicalMessage[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 't1', name: 'read_file', input: {} },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolUseId: 't1',
            content: 'ok',
            isError: false,
          },
        ],
      },
    ];
    const r = await compactMessages(client, {
      model: 'anthropic:claude-sonnet-4-5',
      system: 'BASE',
      messages: msgs,
      tools: [],
      priorSummary: 'OLDER FACTS',
    });
    expect(calls).toBe(0);
    expect(r.summary).toBe('');
    expect(r.keptFrom).toBe(0);
    expect(r.messages).toEqual(msgs);
    expect(r.system).toBe('BASE');
  });

  it('returns keptFrom 0 and the full list when the summary is empty', async () => {
    const client = {
      async completeTurn(): Promise<TurnResponse> {
        return {
          content: [],
          usage: { inputTokens: 1, outputTokens: 0 },
          stopReason: 'stop',
        };
      },
    };
    const msgs = [user('a'), asst('b'), user('c')];
    const r = await compactMessages(client, {
      model: 'anthropic:claude-sonnet-4-5',
      system: 'BASE',
      messages: msgs,
      tools: [],
      keepRecent: 1,
    });
    expect(r.keptFrom).toBe(0);
    expect(r.messages).toEqual(msgs);
  });
});

describe('loop: retained overhead, excerpts, scrubbing and compaction boundaries', () => {
  it('reports fixed overhead unchanged while live tool results grow, and emits an excerpt', async () => {
    const root = ws();
    const body =
      'HEAD-' +
      'm'.repeat(1_500) +
      'MIDDLE_RAW_MARKER' +
      'n'.repeat(1_500) +
      '-TAIL';
    writeFileSync(join(root, 'sample.txt'), body);
    const { p } = scripted([
      toolUse('t1', 'read_file', { path: 'sample.txt' }),
      finalText(),
    ]);
    const bus = new AgentBus();
    const contexts: { turn: number; overhead: number; total: number; tool: number }[] = [];
    const done: { id?: string; excerpt?: string }[] = [];
    bus.on((e) => {
      if (e.type === 'context') {
        contexts.push({
          turn: e.turn,
          overhead: e.overhead,
          total: e.total,
          tool: e.tool,
        });
      }
      if (e.type === 'tool-event' && e.phase === 'done') {
        done.push({ id: e.id, ...(e.excerpt === undefined ? {} : { excerpt: e.excerpt }) });
      }
    });
    const r = await runAgentLoop({ ...BASE, root, provider: p, bus });
    expect(r.reason).toBe('complete');
    expect(contexts.length).toBeGreaterThanOrEqual(3);
    const overhead = contexts[0]!.overhead;
    expect(overhead).toBeGreaterThan(0);
    expect(contexts.every((c) => c.overhead === overhead)).toBe(true);
    expect(r.overheadTokens).toBe(overhead);
    expect(contexts[1]!.tool).toBeGreaterThan(contexts[0]!.tool);
    expect(contexts[1]!.total - overhead).toBeGreaterThan(
      contexts[0]!.total - overhead,
    );
    expect(done).toHaveLength(1);
    expect(done[0]!.id).toBe('t1');
    const excerpt = done[0]!.excerpt;
    expect(excerpt).toBeDefined();
    expect(excerpt!.length).toBeLessThanOrEqual(
      EXCERPT_MAX - EXCERPT_SEPARATOR.length,
    );
    expect(excerpt).toContain('HEAD-');
    expect(excerpt).toContain('-TAIL');
    expect(excerpt).not.toContain('MIDDLE_RAW_MARKER');
  });

  it('next request carries receipt + excerpt, never the raw result body', async () => {
    const root = ws();
    const body =
      'START-' +
      'a'.repeat(1_200) +
      'MIDDLE_RAW_MARKER' +
      'b'.repeat(2_000) +
      '-END';
    writeFileSync(join(root, 'sample.txt'), body);
    const first = scripted([
      toolUse('t1', 'read_file', { path: 'sample.txt' }),
      finalText(),
    ]);
    const bus = new AgentBus();
    let excerpt: string | undefined;
    bus.on((e) => {
      if (e.type === 'tool-event' && e.phase === 'done' && e.excerpt !== undefined) {
        excerpt = e.excerpt;
      }
    });
    await runAgentLoop({ ...BASE, root, provider: first.p, bus });
    expect(excerpt).toBeDefined();
    const rows: LogRow[] = [
      you('read the file'),
      ran('read_file', 'sample.txt', { excerpt: excerpt! }),
      bot('done'),
    ];
    const history = requestFromLog(rows);
    const second = scripted([finalText('ok')]);
    await runAgentLoop({
      ...BASE,
      root,
      provider: second.p,
      history,
    });
    const sent = JSON.stringify(second.requests[0]!.messages);
    expect(sent).toContain('read_file sample.txt');
    expect(sent).toContain('START-');
    expect(sent).toContain('-END');
    expect(sent).not.toContain('MIDDLE_RAW_MARKER');
  });

  it('scrubs known secrets from an excerpt and suppresses a protected path', async () => {
    const root = ws();
    const secret = 'supersecretvalue123';
    writeFileSync(join(root, '.env'), `API_KEY=${secret}\n`);
    writeFileSync(join(root, 'notes.txt'), `the key is ${secret} in this file\n`);
    const { p } = scripted([
      toolUse('t1', 'read_file', { path: 'notes.txt' }),
      toolUse('t2', 'read_file', { path: '.env' }),
      finalText(),
    ]);
    const bus = new AgentBus();
    const done: { id?: string; excerpt?: string }[] = [];
    bus.on((e) => {
      if (e.type === 'tool-event' && e.phase === 'done') {
        done.push({
          id: e.id,
          ...(e.excerpt === undefined ? {} : { excerpt: e.excerpt }),
        });
      }
    });
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      secretVault: createVault(),
    });
    const notes = done.find((d) => d.id === 't1');
    const protectedRead = done.find((d) => d.id === 't2');
    expect(notes?.excerpt).toBeDefined();
    expect(notes!.excerpt!).not.toContain(secret);
    expect(notes!.excerpt!).toContain('the key is');
    expect(protectedRead).toBeDefined();
    expect(protectedRead!.excerpt).toBeUndefined();
  });

  it('emits summary + keptFrom for a history-row cut, not just counts', async () => {
    const root = ws();
    const rows: LogRow[] = Array.from({ length: 8 }, (_, i) =>
      (i % 2 === 0 ? you : bot)(`row ${i} `.padEnd(400, 'x')),
    );
    const history = requestFromLog(rows);
    let summariseCalls = 0;
    let normalCalls = 0;
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req): Promise<TurnResponse> {
        if (req.system.startsWith('You are a context compactor')) {
          summariseCalls += 1;
          return {
            content: [{ type: 'text', text: 'short summary' }],
            usage: { inputTokens: 5, outputTokens: 2 },
            stopReason: 'stop',
          };
        }
        normalCalls += 1;
        return finalText('ok');
      },
    };
    const bus = new AgentBus();
    const controller = new RunController();
    const compacted: { summary: string; keptFrom: unknown }[] = [];
    bus.on((e) => {
      if (e.type === 'context-compacted') {
        compacted.push({ summary: e.summary, keptFrom: e.keptFrom });
      }
    });
    controller.requestCompact();
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      controller,
      compact: { mode: 'manual' },
      history,
    });
    expect(summariseCalls).toBe(1);
    expect(normalCalls).toBe(1);
    expect(compacted).toHaveLength(1);
    expect(compacted[0]!.summary).toBe('short summary');
    // 8 history turns + task = 9; keep the last 6, so the cut is turn 3.
    expect(compacted[0]!.keptFrom).toEqual({ kind: 'row', index: 3 });
    const folded = applyFold(
      rows,
      { insertAt: 3, covered: [], tokens: 0 },
      summary('short summary'),
    );
    expect(folded).toHaveLength(rows.length + 1);
    let j = 0;
    for (const row of folded) {
      if (row.k === 'compact') continue;
      expect(row).toBe(rows[j]);
      j += 1;
    }
    expect(historyTokens(folded)).toBeLessThan(historyTokens(rows));
  });

  it('names a tool call as the kept boundary and feeds repeated compactions the prior summary', async () => {
    const root = ws();
    const rows: LogRow[] = [
      you('a'),
      bot('b'),
      you('c'),
      bot('d'),
    ];
    const history = requestFromLog(rows);
    const compactorPrompts: string[] = [];
    let normalCalls = 0;
    const controller = new RunController();
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req): Promise<TurnResponse> {
        if (req.system.startsWith('You are a context compactor')) {
          const text = (req.messages[0]!.content[0] as { text: string }).text;
          compactorPrompts.push(text);
          return {
            content: [
              {
                type: 'text',
                text: compactorPrompts.length === 1 ? 'SUM ONE' : 'SUM TWO',
              },
            ],
            usage: { inputTokens: 5, outputTokens: 2 },
            stopReason: 'stop',
          };
        }
        normalCalls += 1;
        controller.requestCompact();
        if (normalCalls === 1) {
          return toolUse('t1', 'glob', { pattern: '*.ts' });
        }
        return finalText('ok');
      },
    };
    const bus = new AgentBus();
    const cuts: unknown[] = [];
    bus.on((e) => {
      if (e.type === 'context-compacted') cuts.push(e.keptFrom);
    });
    controller.requestCompact();
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      controller,
      compact: { mode: 'manual' },
      history,
    });
    expect(compactorPrompts).toHaveLength(2);
    expect(compactorPrompts[0]).not.toContain('[existing summary of the earlier conversation]');
    expect(compactorPrompts[1]).toContain('[existing summary of the earlier conversation]');
    expect(compactorPrompts[1]).toContain('SUM ONE');
    // First cut: 4 history turns + task -> keep last 4, starting at turn 1.
    expect(cuts[0]).toEqual({ kind: 'row', index: 1 });
    // Second cut: the kept history tail + task + tool exchange; the boundary
    // moves to the later history row (the tool call is the final turn).
    expect(cuts[1]).toEqual({ kind: 'row', index: 2 });
  });

  it('names the first kept tool call when compaction keeps only the exchange', async () => {
    const root = ws();
    const controller = new RunController();
    let normalCalls = 0;
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req): Promise<TurnResponse> {
        if (req.system.startsWith('You are a context compactor')) {
          return {
            content: [{ type: 'text', text: 'tool summary' }],
            usage: { inputTokens: 5, outputTokens: 2 },
            stopReason: 'stop',
          };
        }
        normalCalls += 1;
        if (normalCalls === 1) {
          controller.requestCompact();
          return toolUse('call-42', 'glob', { pattern: '*.ts' });
        }
        return finalText('ok');
      },
    };
    const bus = new AgentBus();
    const cuts: unknown[] = [];
    bus.on((e) => {
      if (e.type === 'context-compacted') cuts.push(e.keptFrom);
    });
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      controller,
      compact: { mode: 'manual' },
    });
    expect(cuts).toEqual([{ kind: 'tool', callId: 'call-42' }]);
  });

  it('anchors guidance at the last host row so a kept tail cannot push the summary to end', async () => {
    const root = ws();
    const controller = new RunController();
    let summariseCalls = 0;
    let answerCalls = 0;
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req): Promise<TurnResponse> {
        if (req.system.startsWith('You are a context compactor')) {
          summariseCalls += 1;
          return {
            content: [{ type: 'text', text: 'guidance summary' }],
            usage: { inputTokens: 5, outputTokens: 2 },
            stopReason: 'stop',
          };
        }
        answerCalls += 1;
        return finalText(answerCalls === 1 ? 'first answer' : 'second answer');
      },
    };
    const bus = new AgentBus();
    const cuts: unknown[] = [];
    bus.on((e) => {
      if (e.type === 'context-compacted') cuts.push(e.keptFrom);
    });
    let reviewed = false;
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      controller,
      compact: { mode: 'manual' },
      finalAnswerReview: async () => {
        if (!reviewed) {
          reviewed = true;
          controller.sendGuidance('new direction', 'user');
          controller.requestCompact();
        }
      },
    });
    expect(summariseCalls).toBe(1);
    expect(cuts).toEqual([{ kind: 'task' }]);
  });

  it('suppresses excerpts for indirect secret readers but keeps a normal shell excerpt', async () => {
    const root = ws();
    writeFileSync(join(root, 'sample.txt'), 'VISIBLE_OUTPUT\n');
    writeFileSync(join(root, 'sec1.json'), 'SECRET_IN_GLOB\n');
    const fakeServer = {
      serverName: 'srv',
      tools: [
        {
          name: 'read',
          description: 'read a file',
          parameters: { type: 'object', properties: {} },
        },
      ],
      fullName: (n: string) => `mcp__srv__${n}`,
      callTool: async () => [{ text: 'SECRET_FROM_MCP\n' }],
    };
    const { p } = scripted([
      toolUse('ok', 'shell', { command: 'cat sample.txt' }),
      toolUse('glob', 'shell', { command: 'cat *.json' }),
      toolUse('diff', 'git', { verb: 'diff' }),
      toolUse('mcp', 'mcp__srv__read', { path: 'src/a.ts' }),
      finalText(),
    ]);
    const bus = new AgentBus();
    const done = new Map<string, { excerpt?: string; output?: string }>();
    bus.on((e) => {
      if (e.type === 'tool-event' && e.phase === 'done') {
        done.set(e.id!, {
          ...(e.excerpt === undefined ? {} : { excerpt: e.excerpt }),
          ...(e.output === undefined ? {} : { output: e.output }),
        });
      }
    });
    await runAgentLoop({
      ...BASE,
      root,
      provider: p,
      bus,
      mcpServers: [fakeServer as never],
    });
    expect(done.get('ok')?.excerpt).toContain('VISIBLE_OUTPUT');
    expect(done.get('glob')?.output).toContain('SECRET_IN_GLOB');
    expect(done.get('glob')?.excerpt).toBeUndefined();
    expect(done.get('diff')?.excerpt).toBeUndefined();
    expect(done.get('mcp')?.excerpt).toBeUndefined();
    expect(JSON.stringify([...done.values()])).not.toContain('SECRET_FROM_MCP');
  });
});

describe('transcript record strips excerpts and compaction summaries', () => {
  it('never writes tool result excerpts or the compaction summary to the JSONL record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-carry-rec-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 't', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'r1',
      task: 't',
      model: 'anthropic:claude-3-5-haiku-latest',
      mode: 'edit',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'r1',
      id: 't1',
      tool: 'read_file',
      phase: 'done',
      ok: true,
      args: { path: 'secret-args' },
      excerpt: 'EXCERPT_LEAK_SENTINEL',
      output: 'OUTPUT_LEAK_SENTINEL',
    });
    bus.emit({
      type: 'context-compacted',
      runId: 'r1',
      turn: 2,
      mode: 'auto',
      beforeTokens: 10,
      afterTokens: 4,
      summaryTokens: 2,
      keptMessages: 6,
      summary: 'SUMMARY_LEAK_SENTINEL',
      keptFrom: { kind: 'tool', callId: 't1' },
    });
    writer.close();
    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    expect(name).toBeDefined();
    const raw = readFileSync(join(runsDir, name!), 'utf8');
    expect(raw).not.toContain('EXCERPT_LEAK_SENTINEL');
    expect(raw).not.toContain('OUTPUT_LEAK_SENTINEL');
    expect(raw).not.toContain('SUMMARY_LEAK_SENTINEL');
    expect(raw).not.toContain('secret-args');
    const events = raw
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const compacted = events.find((e) => e['type'] === 'context-compacted');
    expect(compacted).toBeDefined();
    expect(compacted!['summary']).toBeUndefined();
    expect(compacted!['keptFrom']).toEqual({ kind: 'tool', callId: 't1' });
  });
});
