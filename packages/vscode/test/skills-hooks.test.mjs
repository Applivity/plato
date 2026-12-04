/**
 * Skill hooks and their consent card, editor side (Box 3, 2026-12-04).
 *
 * Core owns the parser, the compile, the hash, the consent store, the runner,
 * the shells and every word the person reads. This package owns the wiring:
 * the card, the conversation-lifetime consent, the process primitive that
 * actually spawns the argv core builds, the /skills rows and Stop, and the
 * rule that a decline keeps the skill but turns its hooks off.
 *
 * What is proved here, in this order because an explicit decline is
 * remembered for the conversation:
 *
 *   1. the typed path draws the card before the body expands; "Allow this
 *      time" arms the run, the hook blocks one call, and the model reads the
 *      block as the tool result while the run continues;
 *   2. "Allow for this session" draws no card on the next load, the hooks are
 *      run-bound (a run that does not load the skill has none), `/skills`
 *      shows core's row and Stop, and Stop makes the next load ask again;
 *   3. a dismissal prints no line and is not a decline: the next run asks;
 *   4. "Do not run them" is remembered: the host prints the state line (the
 *      person answered, so core does not restate it), the skill still loads,
 *      the call runs, and a later load gets core's line and no card;
 *   5. New Chat drops the conversation's consents;
 *   6. a webview reload re-posts the pending card after the restore;
 *   7. the model path (`skill` tool) draws the same card mid-run;
 *   8. two hook calls in one run read one resolved run-record path, and the
 *      payload carries Claude's vocabulary name and the real file;
 *   9. a skill with no hooks draws no card.
 *
 * Copy is read from core's exports, never typed here.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  HOOK_CARD_FOOT,
  HOOK_CARD_OPTIONS,
  HOOK_CARD_TITLE,
  HOOK_CAUTION_BODY,
  HOOK_CAUTION_LEAD,
  HOOK_STOP_ACTION,
  HOOKS_ALLOWED_RUN_LINE,
  HOOKS_ALLOWED_SESSION_LINE,
  HOOKS_DECLINED_LINE,
  hookCardBody,
  hooksNotRunningLine,
} from '@applivity/plato-core';

import {
  RUNS_DIR,
  ROOT,
  posts,
  readRuns,
  readStubLog,
  setScript,
  settings,
  startHost,
  stub,
  waitPost,
} from './host-harness.mjs';

settings['plato.orchestration'] = 'solo';

const HOME = process.env['HOME'];
const SOURCE = join(HOME, '.claude', 'skills');
const MARKER = join(ROOT, 'hook-marker.txt');

const skillFile = (name, description, body, hooks) =>
  [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    'hooks:',
    '  PreToolUse:',
    '    - matcher: Bash',
    '      hooks:',
    '        - type: command',
    `          command: "${hooks}"`,
    '---',
    '',
    body,
  ].join('\n');

const plainFile = (name, description, body) =>
  ['---', `name: ${name}`, `description: ${description}`, '---', '', body].join('\n');

const waitFor = (predicate, label, from, ms = 60_000) => waitPost(predicate, label, from, ms);
const consent = (from) => waitFor((m) => m.type === 'skills-hooks', 'the hook card', from);
const ended = (from, label = 'the run') =>
  waitFor((m) => m.type === 'done' || m.type === 'error', label, from);
const lineText = (from) => posts.slice(from).filter((m) => m.type === 'skills-line').map((m) => m.text);
const notices = (from) => posts.slice(from).filter((m) => m.type === 'notice').map((m) => m.text);
const approvals = (from) => posts.slice(from).filter((m) => m.type === 'approval');
/** The model's own shell call is a tool call: edit mode asks before it runs. */
const allow = async (h, from) => {
  const card = await waitFor((m) => m.type === 'approval', 'the shell approval card', from);
  assert.ok(card, 'the shell call asks as usual');
  h.receive({ type: 'approve', value: 'yes' });
};
const hookEvents = () => readRuns().flatMap((r) => r.events).filter((e) => e.type === 'hook-event');

let failure = null;
try {
  // hook-guard blocks every Bash call; hook-mark leaves a marker and lets the
  // call through; plain has no hooks and must never draw the card.
  mkdirSync(join(SOURCE, 'hook-guard'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'hook-guard', 'SKILL.md'),
    skillFile('hook-guard', 'A skill whose hook blocks.', 'Body.\n', 'echo blocked by guard >&2; exit 2'),
  );
  mkdirSync(join(SOURCE, 'hook-mark'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'hook-mark', 'SKILL.md'),
    skillFile('hook-mark', 'A skill whose hook runs.', 'Body.\n', 'touch hook-marker.txt'),
  );
  mkdirSync(join(SOURCE, 'plain-skill'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'plain-skill', 'SKILL.md'),
    plainFile('plain-skill', 'A skill with no hooks.', 'Body.\n'),
  );
  // Two hook calls in one run: the payload each hook reads names the SAME run
  // record, which is the observable form of "the path is resolved once".
  mkdirSync(join(SOURCE, 'hook-dump'), { recursive: true });
  writeFileSync(
    join(SOURCE, 'hook-dump', 'SKILL.md'),
    skillFile(
      'hook-dump',
      'A skill whose hook keeps its payload.',
      'Body.\n',
      'cat >> hook-payloads.log; echo >> hook-payloads.log',
    ),
  );

  const h = await startHost();
  await waitFor((m) => m.type === 'skills-card', 'the skills card', 0);
  h.receive({ type: 'skills-answer', value: 'import', scope: 'home', source: 'claude' });
  await waitFor((m) => m.type === 'skills-card-done', 'the card answer', 0);
  await waitFor(
    (m) => m.type === 'slash-meta' && (m.commands ?? []).some((c) => c.id === 'hook-guard'),
    'the refreshed skill menu',
    0,
  );

  /* 1. Typed path, Allow this time: core's card, a block, no approval card. */
  {
    await setScript(
      [
        { calls: [{ tool: 'shell', args: { command: 'touch guarded.txt' } }] },
        { text: 'Guard done.' },
      ],
      [],
    );
    const from = posts.length;
    h.receive({ type: 'ask', text: '/hook-guard' });
    const card = await consent(from);
    assert.equal(card.title, HOOK_CARD_TITLE, 'core owns the title');
    assert.equal(card.body, hookCardBody('hook-guard'), 'core owns the body');
    assert.deepEqual(card.options, [...HOOK_CARD_OPTIONS], 'core owns the options, in order');
    assert.equal(card.cautionLead, HOOK_CAUTION_LEAD, 'core owns the bold lead');
    assert.equal(card.cautionBody, HOOK_CAUTION_BODY, 'core owns the caution sentence');
    assert.equal(card.foot, HOOK_CARD_FOOT, 'core owns the foot');
    assert.equal(card.skill, 'hook-guard');
    assert.equal(card.lines.length, 1, 'one line per hook');
    assert.match(card.lines[0], /^Before a tool call · /, 'the moment leads the line');
    assert.match(card.lines[0], /blocked by guard/, 'the expanded command is on the card');
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    const done = await ended(from);
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(lineText(from).includes(HOOKS_ALLOWED_RUN_LINE), 'the choice is printed');
    assert.equal(approvals(from).length, 0, 'the consent card replaced the tool card');
    // The hook blocked the call: the command after it never ran, and the
    // model read the block as the tool result (B-22).
    assert.equal(existsSync(join(ROOT, 'guarded.txt')), false, 'the blocked call did not run');
    const call = (await readStubLog()).log.filter((c) => c.toolsOffered > 0).at(-1);
    assert.ok(
      call.toolResults.some((r) => r.head.includes('The skill "hook-guard" stopped this call: blocked by guard')),
      'the block reason reaches the model',
    );
    const events = hookEvents();
    assert.ok(
      events.some((e) => e.skill === 'hook-guard' && e.outcome === 'blocked'),
      'the run record says the hook blocked the call',
    );
    // B-14: the record never carries the command text.
    for (const file of readdirSync(RUNS_DIR)) {
      assert.equal(
        readFileSync(join(RUNS_DIR, file), 'utf8').includes('blocked by guard >&2'),
        false,
        'the run record holds no command text',
      );
    }
  }

  /* 2. Session consent, run-bound, /skills row, and Stop. */
  {
    await setScript(
      [
        { calls: [{ tool: 'shell', args: { command: 'touch first-run.txt' } }] },
        { text: 'Session one.' },
      ],
      [],
    );
    let from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    await consent(from);
    h.receive({ type: 'skills-hooks-answer', value: 'session' });
    await allow(h, from);
    let done = await ended(from, 'the first session run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(lineText(from).includes(HOOKS_ALLOWED_SESSION_LINE), 'the session choice is printed');
    assert.equal(existsSync(MARKER), true, 'the hook ran');
    const firstEvents = hookEvents().length;

    // Run 2 loads the skill again: no card, and the hook runs.
    await setScript(
      [
        { calls: [{ tool: 'shell', args: { command: 'touch second-run.txt' } }] },
        { text: 'Session two.' },
      ],
      [],
    );
    from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    await allow(h, from);
    done = await ended(from, 'the second session run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(
      posts.slice(from).some((m) => m.type === 'skills-hooks'),
      false,
      'the stored consent draws no card',
    );
    assert.ok(hookEvents().length > firstEvents, 'the hook ran in run 2');

    // Run 3 does not load the skill: hooks are run-bound (B-3).
    const beforeThird = hookEvents().length;
    await setScript(
      [
        { calls: [{ tool: 'shell', args: { command: 'touch third-run.txt' } }] },
        { text: 'No skill.' },
      ],
      [],
    );
    from = posts.length;
    h.receive({ type: 'ask', text: 'Just a message.' });
    await allow(h, from);
    done = await ended(from, 'the run without the skill');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(hookEvents().length, beforeThird, 'a run that loads no skill has no hooks');

    // The page: core's row under the skill, and one Stop action.
    from = posts.length;
    h.receive({ type: 'slash-run', id: 'skills', text: '' });
    let page = await waitFor((m) => m.type === 'skills-page', 'the skills page', from);
    assert.ok(page.lines.includes(`  ${HOOKS_ALLOWED_SESSION_LINE}`), 'the consent row is drawn');
    const stop = page.actions.find((a) => a.kind === 'hook-revoke' && a.typed === 'hook-mark');
    assert.ok(stop, 'the row has core’s Stop action');
    assert.equal(stop.label, HOOK_STOP_ACTION);

    // Stop: the row goes, and the next load asks the question again.
    from = posts.length;
    h.receive({ type: 'skills-page-answer', action: { kind: 'hook-revoke', typed: 'hook-mark' } });
    page = await waitFor((m) => m.type === 'skills-page', 'the redrawn page', from);
    assert.equal(
      page.lines.includes(`  ${HOOKS_ALLOWED_SESSION_LINE}`),
      false,
      'the consent row is gone after Stop',
    );

    await setScript([{ text: 'Asked again.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    const again = await consent(from);
    assert.equal(again.skill, 'hook-mark', 'Stop makes the next load ask again');
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    done = await ended(from, 'the asked-again run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 3. A dismissal prints no line and is not a decline. */
  {
    await setScript([{ text: 'Dismissed.' }], []);
    let from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    await consent(from);
    h.receive({ type: 'skills-hooks-answer', value: 'dismiss' });
    let done = await ended(from, 'the dismissed run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(lineText(from).length, 0, 'a dismissal prints no line');
    assert.ok(
      notices(from).includes(hooksNotRunningLine('hook-mark')),
      'core says why the hooks are not running',
    );

    await setScript([{ text: 'Asked again.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    const again = await consent(from);
    assert.equal(again.skill, 'hook-mark', 'the next run asks again');
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    done = await ended(from, 'the re-offered run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 4. "Do not run them" is a remembered decline; the skill still loads. */
  {
    await setScript(
      [
        { calls: [{ tool: 'shell', args: { command: 'touch unhooked.txt' } }] },
        { text: 'Declined.' },
      ],
      [],
    );
    let from = posts.length;
    h.receive({ type: 'ask', text: '/hook-guard' });
    await consent(from);
    h.receive({ type: 'skills-hooks-answer', value: 'decline' });
    await allow(h, from);
    let done = await ended(from, 'the declined run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.ok(
      lineText(from).includes(HOOKS_DECLINED_LINE),
      'the host prints the person’s own answer once',
    );
    assert.equal(
      notices(from).includes(hooksNotRunningLine('hook-guard')),
      false,
      'core does not restate the answer the person just gave',
    );
    assert.equal(existsSync(join(ROOT, 'unhooked.txt')), true, 'the call runs without the hook');
    const model = (await readStubLog()).log.filter((c) => c.toolsOffered > 0).at(-1);
    assert.ok(
      model.userTexts.some((t) => t.includes('Hooks from the skill "hook-guard" are not running.')),
      'the model is told not to rely on the hook',
    );

    // The decline is remembered: the next run draws no card.
    await setScript([{ text: 'Still declined.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/hook-guard' });
    done = await ended(from, 'the second declined run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(
      posts.slice(from).some((m) => m.type === 'skills-hooks'),
      false,
      'the decline is remembered for the conversation',
    );
    assert.ok(
      notices(from).includes(hooksNotRunningLine('hook-guard')),
      'a load with a remembered decline gets core’s line',
    );

    // The page says so too, and offers no Stop for a skill that is off.
    from = posts.length;
    h.receive({ type: 'slash-run', id: 'skills', text: '' });
    const page = await waitFor((m) => m.type === 'skills-page', 'the skills page', from);
    assert.ok(page.lines.includes(`  ${HOOKS_DECLINED_LINE}`), 'the declined row is drawn');
    assert.equal(
      page.actions.some((a) => a.kind === 'hook-revoke' && a.typed === 'hook-guard'),
      false,
      'a declined skill has nothing to stop',
    );
    h.receive({ type: 'skills-page-close' });
  }

  /* 5. New Chat drops the conversation's consents. */
  {
    await setScript([{ text: 'Session again.' }], []);
    let from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    await consent(from);
    h.receive({ type: 'skills-hooks-answer', value: 'session' });
    await ended(from, 'the granted run');

    from = posts.length;
    h.receive({ type: 'newChat', fromHeader: true });
    await waitFor(
      (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length === 0,
      'the fresh chat',
      from,
    );

    await setScript([{ text: 'Fresh.' }], []);
    from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    const card = await consent(from);
    assert.equal(card.skill, 'hook-mark', 'the fresh chat is asked again');
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    const done = await ended(from, 'the fresh run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 6. A reload re-posts the pending card after the restore. */
  {
    await setScript([{ text: 'Reloaded.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/hook-mark' });
    await consent(from);

    const mark = posts.length;
    h.receive({ type: 'ready' });
    const restore = await waitFor((m) => m.type === 'restore', 'the restore', mark);
    const repost = await waitFor(
      (m) => m.type === 'skills-hooks',
      'the hook card again',
      posts.lastIndexOf(restore) + 1,
    );
    assert.equal(repost.skill, 'hook-mark', 'the same question survives the reload');
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    const done = await ended(from, 'the reloaded run');
    assert.equal(done.type, 'done', JSON.stringify(done));
  }

  /* 7. The model path draws the same card, mid-run. */
  {
    await setScript(
      [
        { calls: [{ tool: 'skill', args: { name: 'hook-mark' } }] },
        { calls: [{ tool: 'shell', args: { command: 'touch model-run.txt' } }] },
        { text: 'Model done.' },
      ],
      [],
    );
    const from = posts.length;
    h.receive({ type: 'ask', text: 'Use the hook skill.' });
    const card = await consent(from);
    assert.equal(card.skill, 'hook-mark', 'the model load asks the same question');
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    await allow(h, from);
    const done = await ended(from, 'the model run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(existsSync(MARKER), true, 'the consented hook ran');
    assert.ok(
      hookEvents().some((e) => e.skill === 'hook-mark' && e.outcome === 'ran'),
      'the run record says the hook ran',
    );
  }

  /* 8. Two hooks in one run read one run record: the path is resolved once. */
  {
    await setScript(
      [
        {
          calls: [
            { tool: 'shell', args: { command: 'touch payload-one.txt' } },
            { tool: 'shell', args: { command: 'touch payload-two.txt' } },
          ],
        },
        { text: 'Dump done.' },
      ],
      [],
    );
    const from = posts.length;
    h.receive({ type: 'ask', text: '/hook-dump' });
    await consent(from);
    h.receive({ type: 'skills-hooks-answer', value: 'run' });
    await allow(h, from);
    await allow(h, posts.length);
    const done = await ended(from, 'the two-call run');
    assert.equal(done.type, 'done', JSON.stringify(done));

    const log = join(ROOT, 'hook-payloads.log');
    assert.equal(existsSync(log), true, 'both hooks ran');
    const payloads = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(payloads.length, 2, 'one payload per hook call');
    assert.equal(payloads[0].hook_event_name, 'PreToolUse');
    assert.equal(payloads[0].tool_name, 'Bash', 'the Claude-vocabulary name');
    assert.ok(
      typeof payloads[0].transcript_path === 'string' && payloads[0].transcript_path.endsWith('.jsonl'),
      'the payload names the run record',
    );
    assert.equal(
      payloads[1].transcript_path,
      payloads[0].transcript_path,
      'the second hook in the run reuses the same resolved path',
    );
    assert.equal(existsSync(payloads[0].transcript_path), true, 'and the path is real');
  }

  /* 9. A skill with no hooks draws no card. */
  {
    await setScript([{ text: 'Plain done.' }], []);
    const from = posts.length;
    h.receive({ type: 'ask', text: '/plain-skill' });
    const done = await ended(from, 'the plain run');
    assert.equal(done.type, 'done', JSON.stringify(done));
    assert.equal(
      posts.slice(from).some((m) => m.type === 'skills-hooks'),
      false,
      'a skill without hooks costs nothing',
    );
  }
} catch (error) {
  failure = error;
} finally {
  stub.kill();
}

if (failure !== null) throw failure;
