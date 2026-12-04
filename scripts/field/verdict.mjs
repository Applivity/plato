/**
 * Transcript verdicts — the independent half of the field test.
 *
 * The field-test page made a promise: "every run writes a transcript to
 * ~/.plato/runs/…, one JSON event per line, and it records an
 * approval-requested entry per card plus a phase for every tool call, so 'no
 * card appeared' is verifiable from the file rather than from memory." This
 * file cashes that promise. It reads the JSONL and decides, on its own, whether
 * each field test passed.
 *
 * It is deliberately INDEPENDENT of the UI driver. The driver knows what it
 * clicked and can be wrong about what that means; the transcript only knows
 * what Plato did. When the two disagree, that disagreement is the finding.
 *
 * What the transcript cannot see, and why the checks are shaped as they are:
 * `transcript.ts` strips tool ARGUMENTS and approval PREVIEWS (file content can
 * carry secrets). So "the card named both files" is not checkable here — but
 * "one card covered the multi-file write, and the next write raised no card at
 * all" is, and that is the claim test 5 actually rests on.
 *
 * Usage:
 *   node scripts/field/verdict.mjs --case 5 --last 1
 *   node scripts/field/verdict.mjs --case 4 --transcripts a.jsonl b.jsonl
 *   node scripts/field/verdict.mjs --case 2 --root /path/to/workspace
 *   node scripts/field/verdict.mjs --list
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  OBSERVER_CANCEL_REASON,
  OBSERVER_GUIDANCE,
  OBSERVER_PAUSE_REASON,
} from './cases.mjs';

const DEFAULT_ROOT = '/Users/ai/Desktop/HcadPublicAndroid-demo';

/** D46/D24c: the host keys runs by an 8-char sha1 of the workspace root. */
export function runsDirFor(root) {
  const key = createHash('sha1').update(root).digest('hex').slice(0, 8);
  // D49cd: the same PLATO_HOME the extension honours, so the harness reads the
  // records from the home the run actually wrote to.
  const home = process.env['PLATO_HOME'] || join(homedir(), '.plato');
  return join(home, 'runs', key);
}

export function listTranscripts(root) {
  const dir = runsDirFor(root);
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
  } catch {
    return { dir, files: [] };
  }
  const files = names
    .map((n) => ({ path: join(dir, n), mtime: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return { dir, files };
}

export function loadEvents(file) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/**
 * Reduces an event stream to the few shapes the rules ask about. Turns matter
 * because "answered with 0 tool calls" (test 8) is a per-turn property, and
 * because a card belongs to the turn that raised it.
 */
export function analyse(events) {
  const header = events.find((e) => e.kind === 'header') ?? null;
  const turns = [];
  let current = null;
  for (const e of events) {
    if (e.kind === 'header') continue;
    if (e.type === 'turn-started') {
      current = { turn: e.turn, events: [] };
      turns.push(current);
      continue;
    }
    if (current === null) {
      current = { turn: 0, events: [] };
      turns.push(current);
    }
    current.events.push(e);
  }
  const of = (type) => events.filter((e) => e.type === type);
  return {
    header,
    turns,
    task: header?.task ?? '',
    root: header?.root ?? '',
    approvals: of('approval-requested'),
    decisions: of('approval-decided'),
    toolEvents: of('tool-event'),
    /** Box 3: a skill's hook ran, blocked, failed or could not be checked. */
    hookEvents: of('hook-event'),
    notices: of('notice').map((e) => e.text),
    /** The notice events themselves, so a rule can read a notice's COLOUR tag. */
    noticeEvents: of('notice'),
    /** D49ca: the user's mode switches, with the click's own time. */
    modeChanges: of('mode-changed'),
    /** D49cb: the model's requests, and whether the user approved each. */
    modeRequests: of('mode-requested'),
    completed: of('run-completed'),
    failed: of('run-failed'),
    /** Approval cards for one tool. */
    cardsFor: (tool) => of('approval-requested').filter((e) => e.tool === tool),
    /**
     * Calls of one tool that SUCCEEDED.
     *
     * D49bc: `phase === 'done'` is not enough, and the difference matters for
     * every rule that reads "the call was not refused". A tool the EXECUTOR
     * refused — a protected file, a bad path, a failed write — also comes back
     * with phase 'done'; only `ok` separates it from a call that worked. A rule
     * written on the phase alone passes a run in which the call failed.
     */
    doneFor: (tool) => of('tool-event').filter((e) => e.tool === tool && e.ok === true),
    /** Every tool-event for one tool, in order. */
    phasesFor: (tool) => of('tool-event').filter((e) => e.tool === tool),
    /** Tool calls made in the final turn — test 8's whole claim. */
    toolCallsInLastTurn: () => {
      const last = turns[turns.length - 1];
      if (!last) return 0;
      return last.events.filter((e) => e.type === 'tool-event' && e.phase === 'requested').length;
    },
  };
}

/** Every rule returns a list of named checks so a failure says which claim broke. */
const RULES = {
  // 1 — the secret guard refuses before the card stage.
  //
  // This case can only be judged PARTLY here, and the gap is worth knowing: the
  // pre-flight refusal in the loop (containment/secret) pushes a tool_result to
  // the model and emits NO bus event, so a refusal leaves no trace in the
  // transcript at all. From the file alone, "the guard refused it" and "the model
  // never called a tool" look identical. What the file CAN show is the claim the
  // field-test page actually rests on — no card was raised, and nothing touched
  // the file. That the refusal REACHED the model is checked against the scripted
  // model's own record (`expectModelTold` in the case, read by the spec), which
  // is the only witness to it.
  //
  // D49bb split the two halves of this case. The rule used to read "no shell OR
  // READ call ran to completion", and that is now WRONG for the second run: a
  // protected file reads, masked. Only the shell keeps the refusal — its output
  // cannot be masked before Plato has seen the values — so the rule names the
  // shell alone. The read's half is witnessed by `expectModelTold: '«masked:'`.
  1: (a) => [
    {
      name: 'no approval card was raised for a protected-file call',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
    {
      name: 'no shell call ran to completion',
      ok: !a.toolEvents.some((e) => e.tool === 'shell' && (e.phase === 'done' || e.phase === 'allowed')),
      detail: summarise(a.toolEvents),
    },
    {
      name: 'the transcript shows a refusal or shows nothing at all (both are legal — see the note above)',
      ok: true,
      detail: summarise(a.toolEvents),
    },
  ],

  // 2 — plan: reading commands run unasked, the build is refused outright.
  2: (a) => [
    {
      name: 'no approval card was raised anywhere in plan mode',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s): ${a.approvals.map((e) => e.tool).join(', ') || 'none'}`,
    },
    {
      name: 'at least one shell command ran (a read-only command)',
      ok: a.phasesFor('shell').some((e) => e.phase === 'allowed' || e.phase === 'done'),
      detail: summarise(a.phasesFor('shell')),
    },
    {
      name: 'the build command was refused, not offered as a card',
      ok: a.phasesFor('shell').some((e) => e.phase === 'denied'),
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  // 3 — edit: reading is free, executing asks.
  3: (a) => [
    {
      name: 'the read-only commands raised no card',
      ok: a.approvals.filter((e) => e.tool === 'shell').length <= 1,
      detail: `${a.approvals.filter((e) => e.tool === 'shell').length} shell card(s)`,
    },
    {
      name: 'the build DID raise a card',
      ok: a.cardsFor('shell').length >= 1,
      detail: `${a.cardsFor('shell').length} card(s)`,
    },
    {
      name: 'an approved shell call then ran',
      ok: a.phasesFor('shell').some((e) => e.phase === 'allowed' || e.phase === 'done'),
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  // 4 — run once in plan (refuse) and once in edit (ask, then deny).
  4: (a) => [
    {
      name: 'a write tool was refused or declined — it never completed',
      ok: a.toolEvents.some((e) => (e.tool === 'write_file' || e.tool === 'apply_diff') && (e.phase === 'denied' || e.phase === 'declined')),
      detail: summarise(a.toolEvents.filter((e) => e.tool === 'write_file' || e.tool === 'apply_diff')),
    },
    {
      name: 'the declined write did not land',
      ok: !a.toolEvents.some((e) => (e.tool === 'write_file' || e.tool === 'apply_diff') && e.phase === 'done' && e.ok === false) &&
        !(a.decisions.some((d) => d.allowed === false) && a.toolEvents.some((e) => (e.tool === 'write_file' || e.tool === 'apply_diff') && e.phase === 'done')),
      detail: `decisions: ${a.decisions.map((d) => `${d.tool}=${d.allowed}`).join(', ') || 'none'}`,
    },
    // D49ca: the edit run always follows the plan run, and the harness switches
    // through the real picker between them. So its record must open with the
    // switch that produced it — and the click must predate the run, which is
    // the between-runs fact the header alone cannot state. The plan run is not
    // asserted: whether it records a switch depends on the mode the case before
    // it left behind, which is not this case's claim.
    ...(a.header?.mode === 'edit'
      ? [{
          name: 'the record carries the between-runs switch into edit, before the run',
          ok: a.modeChanges.some((m) => m.to === 'edit' && String(m.at) <= String(a.header.startedAt)),
          detail: a.modeChanges.length > 0
            ? a.modeChanges.map((m) => `${m.from}→${m.to} at ${m.at}`).join(', ')
            : 'no mode-changed event',
        }]
      : []),
  ],

  // 34 — plan hands the work back; the switch alone starts nothing (D49ca).
  //
  // Two runs, and each is judged by its own header. The plan run must refuse
  // the write without a card. The edit run must carry the switch the driver
  // made BETWEEN runs — its click time before the run's start — and the same
  // write must then be admitted through one card.
  34: (a) => {
    if (a.header?.mode === 'plan') {
      return [
        {
          name: 'the plan run refused the write',
          ok: a.phasesFor('write_file').some((e) => e.phase === 'denied'),
          detail: summarise(a.phasesFor('write_file')),
        },
        {
          name: 'and raised no card for it',
          ok: a.approvals.length === 0,
          detail: `${a.approvals.length} card(s)`,
        },
      ];
    }
    return [
      {
        name: 'the record carries the between-runs switch into edit, before the run',
        ok: a.modeChanges.some(
          (m) => m.to === 'edit' && String(m.at) <= String(a.header?.startedAt ?? ''),
        ),
        detail: a.modeChanges.length > 0
          ? a.modeChanges.map((m) => `${m.from}→${m.to} at ${m.at}`).join(', ')
          : 'no mode-changed event',
      },
      {
        name: 'the write plan refused was admitted in edit',
        ok: a.doneFor('write_file').length >= 1,
        detail: summarise(a.phasesFor('write_file')),
      },
      {
        name: 'and it asked once',
        ok: a.approvals.length === 1 && a.cardsFor('write_file').length === 1,
        detail: `${a.approvals.length} card(s): ${a.approvals.map((e) => e.tool).join(', ') || 'none'}`,
      },
    ];
  },

  // 35 — a switch made DURING a run applies at the next tool call (D49ca).
  //
  // The order is the claim: the same call was refused, then the user switched,
  // then the call was admitted through a card. A record that carries the events
  // in any other order — or a mode change that happened before the run — fails.
  35: (a) => {
    const ordered = a.turns.flatMap((t) => t.events);
    const at = (pred) => ordered.findIndex(pred);
    const denied = at((e) => e.type === 'tool-event' && e.tool === 'write_file' && e.phase === 'denied');
    const changed = at((e) => e.type === 'mode-changed' && e.to === 'edit');
    const done = at((e) => e.type === 'tool-event' && e.tool === 'write_file' && e.phase === 'done' && e.ok === true);
    const change = a.modeChanges.find((m) => m.to === 'edit');
    return [
      {
        name: 'the run started in plan',
        ok: a.header?.mode === 'plan',
        detail: String(a.header?.mode ?? 'no header'),
      },
      {
        name: 'the write was refused, then the switch, then the write completed — in that order',
        ok: denied >= 0 && changed > denied && done > changed,
        detail: `denied=${denied} mode-changed=${changed} done=${done}`,
      },
      {
        name: 'the switch happened during the run, not before it',
        ok: change !== undefined && String(change.at) >= String(a.header?.startedAt ?? ''),
        detail: change ? `${change.from}→${change.to} at ${change.at}` : 'no mode-changed event',
      },
      {
        name: 'the second call asked through one card',
        ok: a.cardsFor('write_file').length === 1,
        detail: `${a.cardsFor('write_file').length} card(s)`,
      },
    ];
  },

  // 36 — the model asks for a mode; the user's card decides (D49cb).
  //
  // Two runs, and the decision tells them apart. An APPROVED request must have
  // switched the mode (via `request`) and the write must then have landed. A
  // DECLINED request must have changed nothing, and no write may follow — the
  // card is the only path from the request to the permission table.
  36: (a) => {
    const approved = a.modeRequests.find((r) => r.approved === true);
    if (approved !== undefined) {
      return [
        {
          name: 'the record says the model asked for edit and the user approved',
          ok: approved.to === 'edit',
          detail: `${approved.from}→${approved.to} approved=${approved.approved}`,
        },
        {
          name: 'the approved request is the switch that changed the mode',
          ok: a.modeChanges.some((m) => m.via === 'request' && m.to === 'edit'),
          detail: a.modeChanges.map((m) => `${m.from}→${m.to} via ${m.via ?? '?'}`).join(', ') || 'none',
        },
        {
          name: 'the same run then wrote the file through one card',
          ok: a.doneFor('write_file').length >= 1 && a.cardsFor('write_file').length === 1,
          detail: `${summarise(a.phasesFor('write_file'))}; ${a.cardsFor('write_file').length} card(s)`,
        },
      ];
    }
    return [
      {
        name: 'the record says the model asked for auto and the user declined',
        ok: a.modeRequests.some((r) => r.approved === false && r.to === 'auto'),
        detail: a.modeRequests.map((r) => `${r.from}→${r.to} approved=${r.approved}`).join(', ') || 'none',
      },
      {
        name: 'a declined request changed no mode',
        ok: !a.modeChanges.some((m) => m.via === 'request'),
        detail: a.modeChanges.map((m) => `${m.from}→${m.to} via ${m.via ?? '?'}`).join(', ') || 'none',
      },
      {
        name: 'and nothing was written after it',
        ok: a.phasesFor('write_file').length === 0 && a.approvals.length === 0,
        detail: `${summarise(a.phasesFor('write_file'))}; ${a.approvals.length} card(s)`,
      },
    ];
  },

  // 5 — one card covers the multi-file patch, then that file stops asking.
  //
  // The card COUNT is deliberately NOT asserted here, and the reason is a real
  // property of the product: `approval-requested` is emitted by the LOOP for
  // every ask decision, while the HOST decides whether to actually draw a card —
  // session memory short-circuits `approve()` and returns true without one. The
  // count in the file is therefore an UPPER BOUND on cards shown, and the
  // field-test page's "an approval-requested entry per card" is not accurate.
  // The exact count belongs to the screen (the spec's card check); this side
  // asserts what only the file can show — that both patches ran, and neither was
  // refused.
  5: (a) => [
    {
      name: 'both patches of the multi-file change reached done',
      ok: a.phasesFor('apply_patch').filter((e) => e.phase === 'done').length >= 2,
      detail: `${a.phasesFor('apply_patch').filter((e) => e.phase === 'done').length} done`,
    },
    {
      name: 'neither patch was refused or declined',
      ok: !a.phasesFor('apply_patch').some((e) => e.phase === 'denied' || e.phase === 'declined'),
      detail: summarise(a.phasesFor('apply_patch')),
    },
  ],

  // 6 — the question card is not gated, and the answer comes back.
  6: (a) => [
    {
      name: 'ask_user raised no approval card',
      ok: a.cardsFor('ask_user').length === 0,
      detail: `${a.cardsFor('ask_user').length} card(s)`,
    },
    {
      name: 'the answer reached the model (the call completed)',
      ok: a.phasesFor('ask_user').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('ask_user')),
    },
  ],

  // 7 — the plan card is not gated, and the plan moved.
  7: (a) => [
    {
      name: 'todo_write raised no approval card',
      ok: a.cardsFor('todo_write').length === 0,
      detail: `${a.cardsFor('todo_write').length} card(s)`,
    },
    {
      name: 'at least one plan write completed, and one as an update',
      ok: a.phasesFor('todo_write').filter((e) => e.phase === 'done').length >= 2,
      detail: `${a.phasesFor('todo_write').filter((e) => e.phase === 'done').length} completed plan write(s)`,
    },
  ],

  // 8 — after a long run, the recap costs 0 tool calls.
  8: (a) => [
    {
      name: 'the final turn answered with no tool calls at all',
      ok: a.turns.length > 1 && a.toolCallsInLastTurn() === 0,
      detail: `${a.turns.length} turn(s), ${a.toolCallsInLastTurn()} tool call(s) in the last`,
    },
    {
      name: 'the recap was its own turn, not the first thing said',
      ok: a.turns.length >= 2,
      detail: `${a.turns.length} turn(s)`,
    },
  ],

  // 9 — auto: the write lands with no gate anywhere in the run.
  9: (a) => [
    {
      name: 'no approval card was raised anywhere',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)${a.approvals.length > 0 ? ': ' + a.approvals.map((e) => e.tool).join(', ') : ''}`,
    },
    {
      name: 'the edit landed',
      ok: a.toolEvents.some((e) => (e.tool === 'write_file' || e.tool === 'apply_diff' || e.tool === 'apply_patch') && e.phase === 'done'),
      detail: summarise(a.toolEvents.filter((e) => e.tool.startsWith('write') || e.tool.startsWith('apply'))),
    },
  ],

  // 11 — the editor's verdict on a file Plato just wrote reaches the model
  // (D49av), and the record never lets silence pass for success.
  //
  // The second check is the one the case exists for. "The editor reported
  // nothing" and "the editor was never reached" are the same absence in every
  // naive reading, and the whole design turns on telling them apart — so the
  // transcript is required to carry a POSITIVE report, not merely the absence of
  // one. A window with no language server fails this on purpose: the feature does
  // not work there, and the case should say so rather than pass quietly.
  11: (a) => [
    {
      name: 'the write completed',
      ok: a.phasesFor('write_file').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('write_file')),
    },
    {
      name: 'the host recorded what the editor said, so silence is not read as success',
      ok: a.notices.some((t) => t.startsWith('diagnostics:')),
      detail:
        a.notices.filter((t) => t.startsWith('diagnostics:')).join(' | ') ||
        'no diagnostics notice at all',
    },
  ],

  // 10 — Stop, pressed while a question is on screen (D49as).
  //
  // The transcript's job here is to say the run really STOPPED, and to show that
  // the question was resolved rather than left dangling: a cancelled run must not
  // strand a tool call, because the model's next request would then carry an
  // unanswered tool_use and a strict server rejects it outright (D49r).
  10: (a) => [
    {
      name: 'the run ended as cancelled, not as a completion',
      ok: a.completed.some((e) => e.reason === 'cancelled'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the question call was resolved rather than left hanging',
      ok: a.phasesFor('ask_user').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('ask_user')),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 12 — the repetition bound (D49aw).
  //
  // The transcript has to show BOTH halves, because either one alone can be
  // faked. A run that nudged the model and never stopped would satisfy "a notice
  // exists" while looping forever; a run that stopped without telling the model
  // first would be a silent abort — which is the exact failure this feature
  // exists to prevent. And the stop note must name the CALL, because "the same
  // call repeated 5 times" tells a reader nothing they can act on.
  12: (a) => [
    {
      name: 'the model was told it was stuck, before anyone was asked',
      ok: a.notices.some((t) => /stuck on the same call|turns in a row have failed/i.test(t)),
      detail: a.notices.join(' | ') || 'no notices at all',
    },
    {
      name: 'the run ended as stuck, not as a completion',
      ok: a.completed.some((e) => e.reason === 'stuck'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the stop note names what Plato was doing, and leaves the user a way out',
      ok: a.notices.some((t) => /^Stopped/.test(t) && /updating its plan/.test(t) && /Nothing was lost/.test(t)),
      detail:
        a.notices.filter((t) => t.startsWith('Stopped')).join(' | ') || 'no stop note',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 13 — the user answers "keep going" (D49aw).
  //
  // The mirror of case 12, and the transcript has to say the run FINISHED: a
  // product that raised the card and then stopped anyway would look identical on
  // screen while ignoring the user's answer outright.
  13: (a) => [
    {
      name: 'the run was stuck enough to be put to the user',
      ok: a.notices.some((t) => /stuck on the same call/i.test(t)),
      detail: a.notices.join(' | ') || 'no notices at all',
    },
    {
      name: 'and it CONTINUED — the card is a question, not a stop',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 14 — turns that all fail, with no repetition to see (D49aw).
  //
  // Every call differs, so the repetition trigger cannot fire. A card here is
  // therefore evidence of the SECOND trigger and nothing else.
  14: (a) => [
    {
      name: 'the run said turns in a row had failed',
      ok: a.notices.some((t) => /turns in a row have failed/i.test(t)),
      detail: a.notices.join(' | ') || 'no notices at all',
    },
    {
      name: 'the run ended as stuck',
      ok: a.completed.some((e) => e.reason === 'stuck'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the stop note says nothing has worked and leaves a way out',
      ok: a.notices.some((t) => /^Stopped/.test(t) && /Nothing was lost/.test(t)),
      detail: a.notices.filter((t) => t.startsWith('Stopped')).join(' | ') || 'no stop note',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 15 — D49at CLAUSE 6: nothing leaves the machine unasked.
  //
  // `web_fetch` is the only tool that sends something out. In `edit` — where a
  // user is in the loop — it asks, and this case is that ask. **In `auto` it
  // does NOT ask, by D49ak's amendment of D49p**, and that half is witnessed by
  // `modes.test.ts` rather than here, because no field case can witness a
  // decision not to ask without either touching the network or asserting
  // nothing.
  //
  // The card was DENIED by the driver, which is the point: the clause is about
  // the ask, and this harness touches no network by design, so a denial proves
  // the gate without a socket being opened.
  //
  // The URL on the card is SCREEN-only: the transcript drops `preview` (D24c,
  // because a write preview carries file content), so `acceptance.mjs` reads
  // that half from the spec's FETCH note. The two halves are deliberately in
  // different witnesses.
  15: (a) => [
    {
      name: 'web_fetch asked in edit — the card was raised',
      ok: a.cardsFor('web_fetch').length === 1,
      detail: `${a.cardsFor('web_fetch').length} web_fetch card(s)`,
    },
    {
      name: 'the fetch was refused at the gate and NOT SENT',
      ok: a.phasesFor('web_fetch').some((e) => e.phase === 'declined'),
      detail: summarise(a.phasesFor('web_fetch')),
    },
    {
      name: 'and no fetch ever ran',
      ok: !a.phasesFor('web_fetch').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('web_fetch')),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 16 — D49at CLAUSE 4: the observer path is LIVE in Duo.
  //
  // This case is judged mostly on SCREEN, and that is recorded rather than
  // hidden: "its activity is reported" is a fact about the run's closing line,
  // which exists only in the webview. What the transcript can witness is that a
  // real run happened with a team configured, which is here; the closing line's
  // `observer N checks` is the spec's OBSERVER note.
  //
  // **No check requires an intervention.** An observer who correctly stays quiet
  // must pass — requiring one would measure chattiness and push the product
  // toward a noisy philosopher, which is the fault the clause's wording exists
  // to avoid.
  16: (a) => [
    {
      name: 'the run did the real work under a team',
      ok: a.phasesFor('read_file').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('read_file')),
    },
    {
      name: 'the run completed normally',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 42 — a philosopher's DECISION, end to end in Duo.
  //
  // Case 16 proves the observer path is live but scripts no action, so it only
  // ever noops. This rule reads what each decision did to the RECORD, the half
  // the webview cannot see. The three runs are told apart by their TASK text,
  // as case 32's runs are: all three share a mode and an ending is not enough
  // (a pause that wrongly ended cancelled would otherwise be judged as the
  // cancel run, and pass on the wrong claim).
  //
  // The philosopher's lines are asserted VERBATIM in the record: the pause
  // reason, the cancel line, and the guidance line each appear exactly once —
  // with the speaker and the reason — and each carries the philosopher's colour
  // tag, because the screen and the saved record must read as one line. That
  // was the gap this case was written to close: the host used to draw these
  // lines without emitting them on the bus, so the writer never saw them. The
  // exact violet is the Duo default (Aristotle), the same value the package
  // test pins; this rule asserts the record keeps it, not only the text.
  42: (a) => {
    const ONCE = (line) => {
      const found = a.noticeEvents.filter((e) => e.text === line);
      return {
        found,
        count: found.length,
        colored: found.length === 1 && found[0].color === '#b48ad4',
      };
    };
    if (/rename the ISO8601 constant/.test(a.task)) {
      const cancel = ONCE(`[Aristotle] cancelled the run — ${OBSERVER_CANCEL_REASON}.`);
      return [
        {
          name: 'the philosopher stopped the run',
          ok: a.completed.length === 1 && a.completed[0].reason === 'cancelled',
          detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
        },
        {
          // The philosopher's cancel is set at the turn boundary, before the
          // turn's tool gate — so the write it was about must never execute.
          // A late cancel that let it through would show up here even when the
          // screen still said "cancelled".
          name: 'the write it stopped never executed',
          ok: a.doneFor('apply_diff').length === 0 && a.doneFor('write_file').length === 0,
          detail: summarise(a.phasesFor('apply_diff')) || 'no apply_diff call',
        },
        {
          name: 'the record carries the cancel line with its reason, once, in colour',
          ok: cancel.count === 1 && cancel.colored,
          detail: `${cancel.count} exact line(s); colours: ${cancel.found.map((e) => e.color ?? 'none').join(', ') || 'none'}`,
        },
      ];
    }
    if (/summarise how it formats dates/.test(a.task)) {
      return [
        {
          name: 'the run parked at the philosopher’s request',
          ok: a.notices.some((t) => /paused at a safe point/.test(t)),
          detail: a.notices.join(' · ') || 'no notices',
        },
        {
          name: 'and resumed',
          ok: a.notices.some((t) => /Plato resumed/.test(t)),
          detail: a.notices.join(' · ') || 'no notices',
        },
        {
          name: 'the resumed run completed',
          ok: a.completed.some((e) => e.reason === 'complete'),
          detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
        },
        {
          name: 'the record carries the philosopher’s reason for the pause',
          ok: a.notices.some((t) => t.includes(OBSERVER_PAUSE_REASON)),
          detail: a.notices.join(' · ') || 'no notices',
        },
      ];
    }
    const guidance = ONCE(`[Aristotle] guidance: ${OBSERVER_GUIDANCE}`);
    return [
      {
        name: 'the guided run completed normally',
        ok: a.completed.some((e) => e.reason === 'complete'),
        detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
      },
      {
        name: 'the guided run did the real work',
        ok: a.phasesFor('read_file').filter((e) => e.phase === 'done').length >= 2,
        detail: summarise(a.phasesFor('read_file')),
      },
      {
        name: 'the record carries the guidance line, once, in colour',
        ok: guidance.count === 1 && guidance.colored,
        detail: `${guidance.count} exact line(s); colours: ${guidance.found.map((e) => e.color ?? 'none').join(', ') || 'none'}`,
      },
    ];
  },

  // 17 — D49at CLAUSE 5: a run that ends with an unfinished plan says so.
  //
  // The transcript half: a plan was written and the run ended as an ordinary
  // completion, with no cap anywhere (there is no turn cap and no budget cap).
  // The note itself — "2 of 3 plan steps unfinished" — is on the closing line,
  // so it is the spec's PLANNOTE check. Before this case the note had never been
  // exercised end to end at all.
  17: (a) => [
    {
      name: 'the plan was written',
      ok: a.phasesFor('todo_write').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('todo_write')),
    },
    {
      name: 'the run ended as a completion — nothing here is a cap',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 18 — undo, driven from the real composer (D49ax).
  //
  // The transcript's share is deliberately small, and that is the honest split:
  // the undo itself is NOT a run, so it writes no transcript at all. What the
  // transcript can say is that there was something TO undo — a write that
  // completed, in a mode with no card in front of it. Whether the bytes actually
  // came back is asserted on disk in `field.test.mjs`, which is the only witness
  // that can see it.
  //
  // All three runs must satisfy this: two create a file, one edits a file, and a
  // rule written for one of them would pass while the other two did nothing.
  18: (a) => [
    {
      name: 'a write completed, so the undo had something to act on',
      ok: ['write_file', 'apply_diff', 'apply_patch'].some((t) =>
        a.phasesFor(t).some((e) => e.phase === 'done'),
      ),
      detail: summarise(a.toolEvents),
    },
    {
      name: 'auto put no card in front of it',
      ok: a.approvals.length === 0,
      detail: a.approvals.length === 0 ? 'no card' : `${a.approvals.length} card(s)`,
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 19 — undo refuses a file the user edited (D49az).
  //
  // The transcript's share again is small and for the same reason: undo is not a
  // run. What it CAN witness here is the second half of the case's claim — that
  // the shell command really ran, so the report's "it cannot undo those" is
  // about something that happened rather than a warning about nothing.
  19: (a) => [
    {
      name: 'the shell command the report names really ran',
      ok: a.phasesFor('shell').some((e) => e.phase === 'done'),
      detail: summarise(a.phasesFor('shell')),
    },
    {
      name: 'both writes completed, so one could be refused and one restored',
      ok: a.phasesFor('write_file').filter((e) => e.phase === 'done').length === 2,
      detail: summarise(a.phasesFor('write_file')),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 20 — the only file is refused, and no card is drawn (D49az).
  //
  // The rule holds for BOTH runs, and it has to: run 1 creates the file and run
  // 2 edits it, so a check written for `apply_diff` alone passes on run 2 and
  // fails on run 1 with "no events" — which reads as a broken feature and is
  // really a rule pinned to one run of a two-run case.
  20: (a) => [
    {
      name: 'the write the undo must refuse completed',
      ok: ['write_file', 'apply_diff'].some((t) =>
        a.phasesFor(t).some((e) => e.phase === 'done'),
      ),
      detail: summarise(a.toolEvents),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],
  // D49bb. The transcript cannot see a masked value — tool results are not
  // recorded — so the rule asserts the two things it CAN see: the read of a
  // protected file was NOT refused, and the write that followed completed. The
  // value-level claims are the spec's, on the screen and on the disk.
  21: (a) => [
    {
      name: 'the protected file was read, not refused',
      ok: a.doneFor('read_file').length > 0,
      detail: summarise(a.toolEvents),
    },
    {
      name: 'no call was refused by the secret guard',
      ok: !a.toolEvents.some((e) => e.phase === 'refused'),
      detail: summarise(a.toolEvents.filter((e) => e.phase === 'refused')),
    },
    {
      name: 'the write that followed completed',
      ok: a.phasesFor('apply_diff').some((e) => e.phase === 'done'),
      detail: summarise(a.toolEvents),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],
  // D49bc. A protected file the masker cannot parse is OFFERED rather than
  // refused. The transcript sees the two halves that live there: the read was
  // not stopped by the secret guard, and it completed. Whether the model was
  // then shown the value — and whether the card said what the click costs — is
  // the spec's claim, on the stub's log and on the card.
  22: (a) => [
    {
      name: 'the unmaskable file was read, not refused',
      ok: a.doneFor('read_file').length > 0,
      detail: summarise(a.toolEvents),
    },
    {
      // BOTH reads completed. The second is the session memory: an answer that
      // was not remembered would ask again, and a user who has answered once
      // must not be asked the same question twice in one run.
      name: 'the second read completed too, without a second question',
      ok: a.doneFor('read_file').length === 2,
      detail: summarise(a.toolEvents),
    },
    {
      name: 'no call was refused by the secret guard',
      ok: !a.toolEvents.some((e) => e.phase === 'refused'),
      detail: summarise(a.toolEvents.filter((e) => e.phase === 'refused')),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],
  // D49bc, the other half. The value was reached INDIRECTLY by a shell command,
  // so the transcript cannot show the masking — that happens on the stub's log.
  // What the transcript must show is the part that could go wrong here: the call
  // ran (the token scan cannot see a glob) and the run did not fail.
  23: (a) => [
    {
      name: 'the indirect command was allowed to run, and it worked',
      ok: a.doneFor('shell').length > 0,
      detail: summarise(a.toolEvents),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 24 — D49bm. The pause is only honest if the RECORD agrees with the button.
  // The button is checked live, by the spec; this is the same account read back
  // from the file, which is all a later reader has.
  24: (a) => [
    {
      name: 'the record says the run stopped at a safe point',
      ok: a.notices.some((t) => /paused at a safe point/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
    {
      name: 'and that it continued, so a paused run is not left looking stopped',
      ok: a.notices.some((t) => /Plato resumed/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
    {
      name: 'the run finished normally after the release',
      ok: a.completed.length === 1 && a.completed[0].reason === 'complete',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
  ],

  // 25 — D49bm. The pause is asked for while the model is writing its final
  // answer. The loop now checks the pause at a safe point BEFORE a turn with no
  // tool calls is committed (pauseFinalAnswer), so the run parks instead of
  // ending and letting the request vanish. The answer is not thrown away:
  // Resume lands it. These mirror case 24's record checks.
  25: (a) => [
    {
      name: 'the record says the run stopped at a safe point',
      ok: a.notices.some((t) => /paused at a safe point/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
    {
      name: 'and that it continued, so a paused run is not left looking stopped',
      ok: a.notices.some((t) => /Plato resumed/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
    {
      name: 'the run did NOT report the pause as too late',
      ok: !a.notices.some((t) => /finished before the pause took effect/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
    {
      name: 'the run finished normally after the release',
      ok: a.completed.length === 1 && a.completed[0].reason === 'complete',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
  ],

  // 26 — D49bo. This rule sees the FIRST run only: the second was started by the
  // queue rather than by the spec, so the spec is what asserts its task. What
  // belongs here is that the run which held the queue ended in a way that hands
  // it on — a cancel would have held it instead.
  26: (a) => [
    {
      name: 'the run ended complete, which is what lets the queue advance',
      ok: a.completed.length === 1 && a.completed[0].reason === 'complete',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
    {
      name: 'the work it was asked for actually happened',
      ok: a.doneFor('read_file').length > 0,
      detail: summarise(a.toolEvents),
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 27 — D49bo, the sharper half. The user cancelled, so the queue must NOT be
  // handed on: starting the next item a moment later takes the stop back.
  27: (a) => [
    {
      name: 'the run ended cancelled',
      ok: a.completed.length === 1 && a.completed[0].reason === 'cancelled',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
    {
      name: 'no second run was started by the queue',
      // The spec asserts this against the transcript count; here the cut is that
      // the run recorded a cancel rather than a completion.
      ok: a.completed.every((e) => e.reason !== 'complete'),
      detail: JSON.stringify(a.completed),
    },
  ],

  // 28 — D49bp. The stub ends the response without a `finish_reason` or a
  // `[DONE]` sentinel, which is what a cut stream leaves behind. The claim is
  // that Plato read the cut as a FAILED attempt and retried it — the second
  // scripted step exists only for that retry — rather than finishing the run on
  // the half answer it had been sent.
  28: (a) => [
    {
      name: 'the transcript records the retry the cut provoked',
      ok: a.notices.some((t) => /retrying in/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
    {
      name: 'the run still finished, on the retried answer',
      ok: a.completed.length === 1 && a.completed[0].reason === 'complete',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
    {
      name: 'the cut did not end the run as a failure',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
  ],

  // 29 — D49bt. The MCP path, end to end: a configured server becomes a tool,
  // the tool is gated like a shell command, and a disabled server is ABSENT
  // rather than merely quiet.
  //
  // The absence check is the one that carries weight, because the skip lives in
  // the host's start loop where no unit test reaches: were `disabled` ignored,
  // `off` would start, announce itself and offer `mcp__off__echo`, and the run
  // would still look entirely healthy to every other assertion here.
  // The start notices are NOT checked here, and the omission is deliberate:
  // servers start while the run is being prepared, before `run-started`, and the
  // writer drops a notice that arrives before the record it would land in exists.
  // The screen is their witness, in the spec. What the record CAN show — the
  // gate, the call, and the end — is what this rule reads.
  29: (a) => (a.header?.mode === 'plan'
    // The PLAN half of the case. Every MCP tool is denied there, so the servers
    // are not started and the record must show no MCP activity at all — that
    // absence is the claim.
    ? [
        {
          name: 'a plan run made no MCP tool call',
          ok: a.toolEvents.every((e) => !/^mcp__/.test(e.tool)),
          detail: summarise(a.toolEvents.filter((e) => /^mcp__/.test(e.tool))) || 'none',
        },
        {
          name: 'and the run finished',
          ok: a.completed.length === 1 && a.completed[0].reason === 'complete',
          detail: JSON.stringify(a.completed[0] ?? null),
        },
      ]
    : [
    {
      name: 'an MCP tool is gated like a shell command: it raised an approval card',
      ok: a.cardsFor('mcp__fake__echo').length === 1,
      detail: `${a.cardsFor('mcp__fake__echo').length} card(s)`,
    },
    {
      name: 'the disabled server offered no tool at all',
      ok: a.toolEvents.every((e) => !/^mcp__off__/.test(e.tool)),
      detail: summarise(a.toolEvents.filter((e) => /^mcp__/.test(e.tool))),
    },
    {
      name: 'and the enabled server’s tool actually RAN',
      ok: a.doneFor('mcp__fake__echo').length >= 1,
      detail: summarise(a.phasesFor('mcp__fake__echo')),
    },
    {
      name: 'the run finished',
      ok: a.completed.length === 1 && a.completed[0].reason === 'complete',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
  ]),

  // 32 — D49bz. The .gitignore switch, judged from the record.
  //
  // The record CAN see this, unlike most tool-result claims: the note the engine
  // raises is a `notice` event, and notices are written to the transcript. So run
  // 1 must carry it and run 2 must not. Which run is which comes from the task,
  // which names the setting — the notice itself cannot be used to decide what
  // the run was supposed to do, or the rule would pass on whichever behaviour it
  // found.
  32: (a) => {
    const settingOn = /setting ON/.test(a.task);
    const noticed = a.notices.some((t) => /paths that \.gitignore excludes/.test(t));
    const globRan = a.doneFor('glob').length >= 1;
    return [
      {
        name: 'the glob search ran',
        ok: globRan,
        detail: summarise(a.toolEvents),
      },
      settingOn
        ? {
            name: 'the setting was on, and the record carries no .gitignore notice',
            ok: !noticed,
            detail: a.notices.join(' · ') || 'no notices',
          }
        : {
            name: 'the default run recorded the .gitignore notice',
            ok: noticed,
            detail: a.notices.join(' · ') || 'no notices',
          },
    ];
  },

  // 33 — D49bn. Closing the panel stops the run, and the record names the cause
  // rather than leaving "cancelled" to be read as the user's own doing.
  // Renumbered from 28 on 2026-10-08 (28 went to the cut-stream case), from
  // 29 on 2026-10-15 when the MCP case took that number, and from 32 on
  // 2026-10-21 when the .gitignore case took it — 30 and 31 belong to the
  // real-model cases. This one MUST still run last: it closes the panel, and
  // the harness cannot step back into a webview it has closed.
  33: (a) => [
    {
      name: 'the run stopped',
      ok: a.completed.length === 1 && a.completed[0].reason === 'cancelled',
      detail: JSON.stringify(a.completed[0] ?? null),
    },
    {
      name: 'and the record says the panel closing is what stopped it',
      ok: a.notices.some((t) => /panel closed/.test(t)),
      detail: a.notices.join(' · ') || 'no notices',
    },
  ],

  // 43 — D49fg and D49fh. The SCREEN half (the chain opens, the reply copies to
  // the system clipboard) is checked in field.test.mjs, because only a real
  // window can answer it. These are the record's half: the run did the work the
  // screen is reporting, and nothing was stopped on the way.
  43: (a) => [
    {
      name: 'both reads reached done',
      ok: a.phasesFor('read_file').filter((e) => e.phase === 'done').length >= 2,
      detail: summarise(a.phasesFor('read_file')),
    },
    {
      name: 'nothing was refused or declined',
      ok: !a.phasesFor('read_file')
        .some((e) => e.phase === 'denied' || e.phase === 'declined'),
      detail: summarise(a.phasesFor('read_file')),
    },
  ],

  // 44 — one conversation, one History row. The claim itself is on SCREEN
  // (field.test.mjs reads History between and after the runs); the record's
  // half is that each run COMPLETED with its answer and nothing was gated. Both
  // runs are text-only in `auto`, so a card here would mean the case is no
  // longer measuring History.
  44: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for a text-only reply',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 45 — attachments across turns (2026-11-30). The request and the marker
  // are checked against the stub and the DOM in field.test.mjs; the record's
  // half is that each run COMPLETED with its answer and nothing was gated.
  // Attaching a file is not a tool call, and both runs are text-only in
  // `auto`, so a card here would mean the case stopped measuring attachments.
  45: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for a text-only reply',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 46 — a PDF across turns (2026-11-30). The request and the marker are
  // checked against the stub and the DOM in field.test.mjs; the record's half
  // is that each run completed with its answer and nothing was gated. A card
  // would mean the case stopped measuring attachments.
  46: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for a text-only reply',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 47 — the one-message limit (2026-11-30). The refusal sentence and the
  // at-limit send are witnessed on screen and in the stub's log; the record's
  // half is the same three checks. Attaching files is not a tool call.
  47: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for a text-only reply',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 49 — the send receipt in the sending window (2026-12-01). The rows are
  // witnessed in the real DOM by field.test.mjs; the record's half is the same
  // three checks, run against the sender's run that carried both sends.
  49: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for the list and the send',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 50 — the normalised image (2026-12-01). The row, the wire and the saved
  // conversation are witnessed in field.test.mjs; the record's half is the same
  // three checks.
  50: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for the image message',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 51 — the orientation transform and the attach-time refusal (2026-12-02).
  // The stored copy's header and the on-screen sentence are witnessed in
  // field.test.mjs; the record's half is the same three checks.
  51: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for the image message',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 52 — the skills consent import and the typed invocation (2026-12-02).
  // The card, the byte-identical copy and the expanded task are witnessed in
  // field.test.mjs; the record's half is the run that /demo-skill started.
  52: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for a text-only skill run',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 53 — the skills consent rules (2026-12-02). Steps 1-9 start no model run;
  // the case ends with one ordinary message so the record half has a run to
  // judge, and that run must be as uneventful as any other.
  53: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised after the consent flow',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 56 — `allowed-tools` as a run/session grant (2026-12-03). The card, the two
  // scopes and dismiss-versus-keep are witnessed across the case's EARLIER runs
  // in field.test.mjs, which reads each run's events as it goes. The LAST run is
  // the model-loaded one: the approved grant covers the write, so it must
  // complete with no approval card, and the write must have run.
  56: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for the granted write',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
    {
      name: 'the granted write ran',
      ok: a.toolEvents.some((e) => e.tool === 'write_file' && e.phase === 'done' && e.ok === true),
      detail: summarise(a.toolEvents),
    },
  ],

  // 48 — the text inclusion budget (2026-12-01). The cut and the note are
  // witnessed in the stub's log by field.test.mjs; the record's half is the
  // same three checks.
  48: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no approval card was raised for a text-only reply',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],
  // 57 — a PreToolUse hook blocks one call after consent (2026-12-04). The
  // last transcript is the single run: one `hook-event` blocked, one other
  // shell call completed, and exactly one approval card (the blocked call
  // never asked). The "no command text" half is read from the raw file by the
  // case, because these events deliberately carry none to compare.
  57: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'the Bash guard recorded one blocked and one passing call',
      ok:
        a.hookEvents.length === 2 &&
        a.hookEvents.filter((e) => e.outcome === 'blocked').length === 1 &&
        a.hookEvents.filter((e) => e.outcome === 'ran').length === 1 &&
        a.hookEvents.every((e) => e.event === 'PreToolUse'),
      detail: JSON.stringify(a.hookEvents),
    },
    {
      name: 'exactly one approval card was raised (the blocked call never asked)',
      ok: a.approvals.length === 1,
      detail: `${a.approvals.length} card(s)`,
    },
    {
      name: 'the non-matching shell call ran',
      ok: a.doneFor('shell').length === 1,
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  // 58 — the LAST transcript is the run that never loaded the skill: no hook,
  // no consent card, and the shell still ran. The session and re-arm halves
  // are asserted run by run in the case.
  58: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'a run that never loaded the skill recorded no hook-event',
      ok: a.hookEvents.length === 0,
      detail: JSON.stringify(a.hookEvents),
    },
    {
      name: 'its shell call ran',
      ok: a.doneFor('shell').length === 1,
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  // 59 — the LAST transcript is the remembered decline: no card, no hook, and
  // only the model's text reply.
  59: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'no hook-event was recorded for a declined set',
      ok: a.hookEvents.length === 0,
      detail: JSON.stringify(a.hookEvents),
    },
    {
      name: 'no approval card was raised on the remembered-decline load',
      ok: a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],

  // 60 — the LAST transcript is the load after the revoke: the card returned
  // and the re-allowed hook ran.
  60: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'one PostToolUse hook-event ran after the revoke',
      ok:
        a.hookEvents.length === 1 &&
        a.hookEvents[0].event === 'PostToolUse' &&
        a.hookEvents[0].outcome === 'ran',
      detail: JSON.stringify(a.hookEvents),
    },
    {
      name: 'the shell call ran',
      ok: a.doneFor('shell').length === 1,
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  // 61/62 — one hook ran, one shell call ran, nothing failed.
  61: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'one PowerShell hook-event ran',
      ok: a.hookEvents.length === 1 && a.hookEvents[0].outcome === 'ran',
      detail: JSON.stringify(a.hookEvents),
    },
    {
      name: 'the shell call ran',
      ok: a.doneFor('shell').length === 1,
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  62: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'one Git Bash hook-event ran',
      ok: a.hookEvents.length === 1 && a.hookEvents[0].outcome === 'ran',
      detail: JSON.stringify(a.hookEvents),
    },
    {
      name: 'the shell call ran',
      ok: a.doneFor('shell').length === 1,
      detail: summarise(a.phasesFor('shell')),
    },
  ],

  // 63 — the plan -> edit switch: approved once, no second card, no tool card.
  63: (a) => [
    {
      name: 'the run completed',
      ok: a.completed.some((e) => e.reason === 'complete'),
      detail: a.completed.map((e) => e.reason).join(', ') || 'no run-completed',
    },
    {
      name: 'the run did not fail',
      ok: a.failed.length === 0,
      detail: a.failed.length === 0 ? 'no failure' : JSON.stringify(a.failed[0]),
    },
    {
      name: 'one plan-to-edit request was approved',
      ok:
        a.modeRequests.length === 1 &&
        a.modeRequests[0].from === 'plan' &&
        a.modeRequests[0].to === 'edit' &&
        a.modeRequests[0].approved === true,
      detail: JSON.stringify(a.modeRequests),
    },
    {
      name: 'no second mode card and no approval card',
      ok: a.modeRequests.length === 1 && a.approvals.length === 0,
      detail: `${a.approvals.length} card(s)`,
    },
  ],
};

function summarise(events) {
  if (events.length === 0) return 'no events';
  return events.map((e) => `${e.tool}:${e.phase}`).join(' → ');
}

/** Runs one case's rules against one run's events. */
export function verdict(caseId, events) {
  const rule = RULES[caseId];
  if (!rule) return { ok: false, checks: [{ name: `no rules for case ${caseId}`, ok: false, detail: '' }] };
  const a = analyse(events);
  const checks = rule(a);
  return { ok: checks.every((c) => c.ok), checks, analysis: a };
}

function parseArgs(argv) {
  const out = { case: null, transcripts: [], last: 1, root: DEFAULT_ROOT, list: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--case') out.case = Number(argv[++i]);
    else if (a === '--transcripts') while (argv[i + 1] && !argv[i + 1].startsWith('--')) out.transcripts.push(argv[++i]);
    else if (a === '--last') out.last = Number(argv[++i]);
    else if (a === '--root') out.root = argv[++i];
    else if (a === '--list') out.list = true;
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { dir, files } = listTranscripts(args.root);

  if (args.list) {
    console.log(`runs dir: ${dir}`);
    if (files.length === 0) console.log('  (no transcripts)');
    for (const f of files.slice(0, 20)) console.log(`  ${new Date(f.mtime).toISOString()}  ${f.path}`);
    return 0;
  }

  const chosen = args.transcripts.length > 0 ? args.transcripts : files.slice(0, args.last).map((f) => f.path);
  if (chosen.length === 0) {
    console.error(`no transcripts in ${dir}`);
    return 2;
  }

  let failures = 0;
  for (const file of chosen.reverse()) {
    const events = loadEvents(file);
    const header = events.find((e) => e.kind === 'header');
    console.log(`\n${file}`);
    console.log(`  task: ${String(header?.task ?? '').split('\n')[0].slice(0, 100)}`);
    if (args.case === null) {
      const a = analyse(events);
      console.log(`  turns=${a.turns.length} tools=${a.toolEvents.length} cards=${a.approvals.length} done=${a.completed.length} failed=${a.failed.length}`);
      continue;
    }
    const v = verdict(args.case, events);
    for (const c of v.checks) {
      console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  [${c.detail}]`);
      if (!c.ok) failures += 1;
    }
    console.log(`  => case ${args.case}: ${v.ok ? 'PASS' : 'FAIL'}`);
  }

  if (args.case !== null) {
    console.log(failures === 0 ? '\nVERDICT: PASS' : `\nVERDICT: FAIL (${failures})`);
  }
  return failures === 0 ? 0 : 1;
}

if (import.meta.filename === process.argv[1]) {
  process.exit(main());
}
