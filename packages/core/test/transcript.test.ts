import { describe, expect, it } from 'vitest';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentBus } from '../src/runtime/bus.js';
import type { AgentEvent } from '../src/runtime/bus.js';
import { TranscriptWriter } from '../src/runtime/transcript.js';

describe('TranscriptWriter', () => {
  it('writes a header then whitelisted JSONL event lines', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-'));
    const runsDir = join(dir, '.plato', 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'fix bugs', root: dir });
    writer.attach(bus);

    bus.emit({
      type: 'run-started',
      runId: 'abc123',
      task: 'fix bugs',
      model: 'claude-sonnet-4-5',
      mode: 'edit',
    });
    // D49ca: a user mode switch is a structured event, so a record can say the
    // mode changed and between which two modes — the header alone cannot.
    bus.emit({
      type: 'mode-changed',
      runId: 'abc123',
      from: 'plan',
      to: 'edit',
      at: '2026-10-21T12:00:00.000Z',
      via: 'request',
    });
    // D49cb: a declined request has no mode-changed event, so it needs its own
    // line — and the model's reason must not reach the file.
    bus.emit({
      type: 'mode-requested',
      runId: 'abc123',
      from: 'plan',
      to: 'auto',
      approved: false,
    });
    bus.emit({ type: 'text', runId: 'abc123', text: 'hello' });
    bus.emit({
      type: 'tool-event',
      runId: 'abc123',
      tool: 'read_file',
      phase: 'done',
      ok: true,
      args: { path: 'SECRETARGS.env' },
    });
    bus.emit({
      type: 'tool-event',
      runId: 'abc123',
      tool: 'shell',
      phase: 'refused',
      ok: false,
      reason: 'secret',
      // D49as: a refusal now carries args so the LIVE log can name the guard.
      // The file must keep stripping them — a guard that leaks the command it
      // refused would be worse than the one that said nothing.
      args: { command: 'cat REFUSEDARGS.keystore' },
    });
    bus.emit({
      type: 'approval-requested',
      runId: 'abc123',
      tool: 'apply_diff',
      preview: 'PREVIEWLEAK',
    });
    bus.emit({ type: 'approval-decided', runId: 'abc123', tool: 'apply_diff', allowed: true });
    bus.emit({
      type: 'usage',
      runId: 'abc123',
      turn: 1,
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.001,
    });
    bus.emit({
      type: 'run-completed',
      runId: 'abc123',
      reason: 'complete',
      turns: 1,
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.001,
    });
    writer.close();

    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    expect(name).toBeDefined();
    const lines = readFileSync(join(runsDir, name!), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);

    expect(lines).toHaveLength(11);
    expect(lines[0]).toMatchObject({
      kind: 'header',
      schemaVersion: 1,
      runId: 'abc123',
      task: 'fix bugs',
      // D49bj: the header names the mode the run began in, so a record can say
      // what its writes were gated by. Still schemaVersion 1 — the field is
      // added, not redefined, and nothing branches on the number.
      mode: 'edit',
    });
    expect(lines[2]).toMatchObject({
      type: 'mode-changed',
      runId: 'abc123',
      from: 'plan',
      to: 'edit',
      at: '2026-10-21T12:00:00.000Z',
      via: 'request',
    });
    expect(lines[3]).toMatchObject({
      type: 'mode-requested',
      from: 'plan',
      to: 'auto',
      approved: false,
    });
    // Secret-safety (D24c): args and previews never reach disk.
    const raw = readFileSync(join(runsDir, name!), 'utf8');
    expect(raw).not.toContain('SECRETARGS');
    expect(raw).not.toContain('PREVIEWLEAK');
    // The refusal's arguments are stripped with everyone else's.
    expect(raw).not.toContain('REFUSEDARGS');
    // ...but its reason survives, because that is the part worth reading back.
    expect(raw).toContain('"reason":"secret"');
    // But ordinary payloads do.
    expect(raw).toContain('hello');

    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the relay digest — sent or replied, target, size — never the text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-relay-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'answer', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'rel1',
      task: 'answer',
      model: 'claude-sonnet-4-5',
      mode: 'edit',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'rel1',
      tool: 'send_to_session',
      phase: 'done',
      ok: true,
      args: { to: 'aaaa1111', text: 'TEXTMUSTNOTLEAK' },
      relay: { kind: 'reply', to: 'aaaa1111', chars: 16 },
    });
    writer.close();

    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    const raw = readFileSync(join(runsDir, name!), 'utf8');
    // The record says which kind of relay it was, where it went, and how long
    // it was — the three facts a reader needs, none of them its content.
    expect(raw).toContain('"relay":{"kind":"reply","to":"aaaa1111","chars":16}');
    expect(raw).not.toContain('TEXTMUSTNOTLEAK');
    rmSync(dir, { recursive: true, force: true });
  });

  it('persists a notice with its colour, so the screen and the record agree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-notice-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'pause', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'p1',
      task: 'pause',
      model: 'm',
      mode: 'edit',
    });
    // A philosopher's pause reason rides the bus now, so the record must keep
    // the same colour the screen draws — that is the whole point of the tag.
    bus.emit({
      type: 'notice',
      runId: 'p1',
      text: '[Aristotle] paused the run — keep price rules in pricing.js.',
      color: '#b48ad4',
    });
    writer.close();

    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    const lines = readFileSync(join(runsDir, name!), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l['type'] === 'notice')).toMatchObject({
      type: 'notice',
      text: '[Aristotle] paused the run — keep price rules in pricing.js.',
      color: '#b48ad4',
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a quiet notice in the record — the record is the audit trail (D49kd)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-quiet-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'audit', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'q1',
      task: 'audit',
      model: 'm',
      mode: 'edit',
    });
    bus.emit({
      type: 'notice',
      runId: 'q1',
      text: 'Read 1 protected file: .env.',
      quiet: true,
    });
    writer.close();

    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    const lines = readFileSync(join(runsDir, name!), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l['type'] === 'notice')).toMatchObject({
      type: 'notice',
      text: 'Read 1 protected file: .env.',
      quiet: true,
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('ignores events that arrive before a run-started anchor', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t2-'));
    const bus = new AgentBus();
    const writer = new TranscriptWriter(join(dir, 'runs'), {
      task: 't',
      root: dir,
    });
    writer.attach(bus);
    expect(() =>
      bus.emit({ type: 'text', runId: 'x', text: 'orphan' }),
    ).not.toThrow();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('close detaches: no writes after close', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t3-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 't', root: dir });
    writer.attach(bus);
    writer.close();
    const before = safeList(runsDir);
    bus.emit({
      type: 'run-started',
      runId: 'late',
      task: 't',
      model: 'm',
      mode: 'edit',
    } satisfies AgentEvent);
    expect(safeList(runsDir)).toEqual(before);
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps an observer check with the digest it judged and its token counts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-obs-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'fix bugs', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'obs1',
      task: 'fix bugs',
      model: 'm',
      mode: 'edit',
    });
    bus.emit({
      type: 'observer-check',
      runId: 'obs1',
      name: 'Aristotle',
      model: 'anthropic:claude-3-5-haiku-latest',
      action: 'guidance',
      message: 'check the manifest',
      inputTokens: 120,
      outputTokens: 15,
      digest: 'TASK: fix bugs\n[tool] read_file a.ts done',
    });
    writer.close();

    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    expect(name).toBeDefined();
    const lines = readFileSync(join(runsDir, name!), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatchObject({
      type: 'observer-check',
      runId: 'obs1',
      name: 'Aristotle',
      action: 'guidance',
      message: 'check the manifest',
      inputTokens: 120,
      outputTokens: 15,
      digest: 'TASK: fix bugs\n[tool] read_file a.ts done',
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('strips failed and successful tool output and keeps only evidence counts (D49hg/D49hh)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-obs-ev-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'fix bugs', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'obs2',
      task: 'fix bugs',
      model: 'm',
      mode: 'auto',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'obs2',
      tool: 'shell',
      phase: 'done',
      ok: false,
      args: { command: 'python3 -m unittest' },
      output: 'OUTPUTMUSTNOTLEAK AssertionError',
    });
    bus.emit({
      type: 'tool-event',
      runId: 'obs2',
      tool: 'shell',
      phase: 'done',
      ok: true,
      args: { command: 'pytest -q' },
      output: 'SUCCESSMUSTNOTLEAK 5 passed',
    });
    bus.emit({
      type: 'observer-check',
      runId: 'obs2',
      name: 'Aristotle',
      model: 'm',
      action: 'noop',
      inputTokens: 10,
      outputTokens: 2,
      digest: 'TASK: fix bugs',
      evidence: { changes: 1, failure: true, diff: true, output: true, chars: 1200 },
    });
    writer.close();

    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    expect(name).toBeDefined();
    const raw = readFileSync(join(runsDir, name!), 'utf8');
    expect(raw).not.toContain('OUTPUTMUSTNOTLEAK');
    expect(raw).not.toContain('SUCCESSMUSTNOTLEAK');
    expect(raw).not.toMatch(/"type":"tool-event"[^\n]*"output"/);
    expect(raw).toContain(
      '"evidence":{"changes":1,"failure":true,"diff":true,"output":true,"chars":1200}',
    );
    rmSync(dir, { recursive: true, force: true });
  });
});

function safeList(p: string): string[] {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
}

describe('TranscriptWriter working flag (D49jb)', () => {
  it('writes working: true on narration text and leaves answer text plain', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plato-t-work-'));
    const runsDir = join(dir, 'runs');
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 'fix', root: dir });
    writer.attach(bus);
    bus.emit({
      type: 'run-started',
      runId: 'work1',
      task: 'fix',
      model: 'anthropic:claude-sonnet-4-5',
      mode: 'edit',
    });
    bus.emit({ type: 'text', runId: 'work1', text: 'Let me look.', working: true });
    bus.emit({ type: 'text', runId: 'work1', text: 'Done.' });
    writer.close();
    const name = readdirSync(runsDir).find((f) => f.endsWith('.jsonl'));
    const lines = readFileSync(join(runsDir, name!), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ kind: 'header', schemaVersion: 1 });
    // Still schemaVersion 1: the flag is added, not a redefinition.
    expect(lines[2]).toMatchObject({ type: 'text', text: 'Let me look.', working: true });
    expect(lines[3]).toMatchObject({ type: 'text', text: 'Done.' });
    expect('working' in lines[3]!).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
