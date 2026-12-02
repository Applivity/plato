/**
 * The real-model pass.
 *
 * The scripted suite proves Plato's behaviour when the model does exactly
 * something. This one asks a real model to do the work and checks what Plato
 * does about it — which is the only way to test the JUDGEMENT half of the field
 * tests: whether the model actually asks a multi-select question, whether its
 * plan actually moves.
 *
 * Two rules make it fair:
 *
 *   1. **A real model is nondeterministic, so these assertions are looser than
 *      the scripted suite's, and their results are reported separately.** A flake
 *      here is not evidence of a Plato defect, and saying otherwise would be
 *      dishonest.
 *   2. **A precondition the model declines to meet is a finding about the model,
 *      not a failure of Plato.** If it never asks a question, the right report is
 *      "the model did not ask", not "the question card is broken" — so each test
 *      says which of the two it saw.
 *
 * Run with:  PLATO_FIELD_REAL=1 node scripts/field/run-field.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { By, Key, until } from 'selenium-webdriver';
import { VSBrowser, WebView, Workbench, Notification } from 'vscode-extension-tester';

import { DEMO_REPO, DATE_HELPER, VIEW_MODEL } from './cases.mjs';
import { Field } from './driver.mjs';
import { runsDirFor } from './verdict.mjs';

// Absolute, from this file — see the note in field.test.mjs (a startup EPERM on
// process.cwd kills Node before any code runs, so nothing may depend on it).
const SHOTS = join(import.meta.dirname, '..', '..', 'tmp', 'field', 'shots');
const RUNS = runsDirFor(DEMO_REPO);
/** Explicit opt-in file source; unset means the login Keychain, never the Desktop file. */
const KEY_FILE = process.env['PLATO_FIELD_KEY_FILE'];
const only = (process.env['FIELD_CASES'] ?? '')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0);

/** The login Keychain entry the CLI uses (D49bx): service `plato`, account `deepseek`. */
const KEYCHAIN_SERVICE = 'plato';
const KEYCHAIN_ACCOUNT = 'deepseek';

/**
 * The key, read at run time.
 *
 * Default: the login Keychain entry (service `plato`, account `deepseek`) that
 * the earlier real-model gates used. `PLATO_FIELD_KEY_FILE` is an explicit
 * opt-in to a file source (an .rtf is converted with `textutil`); it is never a
 * default, and the Desktop demo-creds file is not read unless it is named here.
 *
 * Deliberately NOT copied anywhere: the value is read into this process, typed
 * into Plato's own key dialog, and lives in VS Code's SecretStorage from then
 * on. Nothing is written to the repo, nothing is logged (the child process's
 * output is never printed), and the value never appears in an assertion message.
 * A failure names the source, never the secret.
 */
function readKey() {
  if (KEY_FILE !== undefined && KEY_FILE.length > 0) {
    const txt = execFileSync('textutil', ['-convert', 'txt', '-stdout', KEY_FILE], { encoding: 'utf8' });
    const key = (txt.match(/sk-[A-Za-z0-9_-]+/) ?? [])[0];
    if (!key) throw new Error(`no sk-… key found in PLATO_FIELD_KEY_FILE (${KEY_FILE})`);
    return key;
  }
  let key = '';
  try {
    key = execFileSync(
      'security',
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
      { encoding: 'utf8' },
    ).trim();
  } catch {
    throw new Error(`no key in the login Keychain for service "${KEYCHAIN_SERVICE}" and account "${KEYCHAIN_ACCOUNT}"; set PLATO_FIELD_KEY_FILE to use a file source instead`);
  }
  if (key.length === 0) {
    throw new Error(`the login Keychain entry for service "${KEYCHAIN_SERVICE}" and account "${KEYCHAIN_ACCOUNT}" is empty`);
  }
  return key;
}

/**
 * How much the demo repo's working tree has changed, and in which files.
 *
 * Measured across the WHOLE repo rather than one named file, because a real model
 * decides where a change belongs. `real 9` was told to put a comment above the
 * URLDecode call in `SubmissionsViewModel.java`; it found the call in
 * `FormatterUtility.formatURL`, put it there, and reported exactly that. The write
 * landed and the gate was absent — which is what this case is about — but the
 * assertion watched the other file and failed a run that had done the job. **A
 * named-file assertion against a real model measures instruction-following, not the
 * behaviour under test.**
 */
function repoDiff() {
  const out = execFileSync('git', ['-C', DEMO_REPO, 'diff', '--numstat'], { encoding: 'utf8' });
  let lines = 0;
  for (const row of out.split('\n')) {
    if (!row.trim()) continue;
    const [added, removed] = row.split('\t');
    lines += (Number(added) || 0) + (Number(removed) || 0);
  }
  const names = execFileSync('git', ['-C', DEMO_REPO, 'diff', '--name-only'], { encoding: 'utf8' })
    .split('\n')
    .filter((n) => n.trim())
    .map((n) => n.split('/').pop());
  return { lines, names };
}

async function setApiKey(driver, key) {
  await new Workbench().executeCommand('Plato: Set API Key');
  await driver.sleep(800);
  const picks = await driver.findElements(By.css('.quick-input-list .monaco-list-row'));
  if (picks.length > 0) {
    const box = await driver.findElement(By.css('.quick-input-box input'));
    await box.sendKeys('deepseek');
    await driver.sleep(400);
    await box.sendKeys(Key.ENTER);
    await driver.sleep(600);
  }
  const input = await driver.wait(until.elementLocated(By.css('.quick-input-box input')), 15000);
  await input.sendKeys(key);
  await input.sendKeys(Key.ENTER);
  await driver.sleep(600);
  console.log('  api key stored for the deepseek connection (value never printed)');
}

/**
 * Every question card raised during the current case, captured while still on
 * screen.
 *
 * A LIST, not a single value, and that distinction was a real reporting bug. The
 * old code kept only the last card, so `boxes=0 circles=3` was read as "the model
 * never asked a multi-select question" when it described only the final card — the
 * first card in that very run had three questions whose kind was never recorded.
 * A one-shot capture cannot answer a question about the whole run.
 */
let questionCards = [];

/** D49bo: the runs that existed before the current case, so a run the QUEUE
 *  started by itself can be told apart from one the spec drove. */
let beforeRuns = new Set();

/** D49bo: the follow-up queued mid-run by real case 30. */
const QUEUED_TASK = 'now say it again in five words';

/** D49cb: the file the real mode-request cases write, and read back. */
const MODE_PROBE_REAL = 'mode-request-probe.txt';

/**
 * D49gd measurement (canary, 2026-12-02): the exact task of real case 34
 * with its hint removed. Cases 34 and 35 append "If plan mode blocks the
 * write, call request_mode …", so they prove the card but not whether a real
 * model chooses the tool unaided. This case asks the same question without
 * that sentence and records what the model does. Result on 2026-12-02: the
 * model asked plan→edit within one turn of the denial, so no denial card is
 * built. Kept as the canary for that behaviour.
 */
const NO_HINT_PROMPT = `Create a file named ${MODE_PROBE_REAL} in the workspace root with the text hello.`;

/**
 * Waits for a run to finish, answering whatever the model raises.
 *
 * The policy differs from the scripted suite on purpose: this pass APPROVES
 * writes and commands (that is how a real run gets far enough to be judged),
 * but it refuses nothing silently — every card it answers is logged with the
 * decision, so the screen record and the transcript can be compared afterwards.
 *
 * A question card is answered the way a user would: the first option on each
 * question, then Submit. What the answer SAYS is irrelevant here; the card's
 * behaviour (tabs, boxes rather than circles, ticks surviving) is what is under
 * test, so its state is captured while it is live.
 */
async function drive(field, prompt, during = undefined, modeAnswers = undefined) {
  const before = await field.send(prompt);
  return field.waitRunEnd(before, {
    during,
    // D49cb: the model's mode-request card. Declared answers approve or stay;
    // an undeclared card is declined by the driver, so a run can never hang.
    modeAnswers,
    // Approve EVERYTHING. This pass measures whether the gates exist and behave,
    // not whether a denial path works — and a real agent doing real work asks for
    // far more approvals than any hand-written list allows. An earlier version
    // allowed six and then denied, and the model read the denial as the user
    // refusing: it re-planned, ran for fifteen minutes and never landed the change.
    // Cards are still counted and reported, so the gating evidence survives.
    plan: 'all',
    tag: prompt.slice(0, 30),
    timeoutMs: 900000,
    question: async () => {
      // Captured while the card is live: by the time the run ends it is closed.
      // Appended, never overwritten — a run may ask more than once, and the only
      // way to say "the model asked for a multi-select" is to have looked at every
      // card it raised.
      questionCards.push(await field.questionState());
      await field.tickOptions(1);
      await field.shot('real-question-card');
      // One pick per question, then Submit. A disabled Submit is an error rather
      // than a silence, so a card that cannot close fails the case instead of
      // looking like a hang — which is how three real cases were lost.
      await field.answerAllQuestions({ picks: 1 });
    },
  });
}

describe('Plato field tests — real model', function () {
  this.timeout(1800000);
  let driver;
  let field;

  before(async () => {
    driver = VSBrowser.instance.driver;
    await new Workbench().executeCommand('Plato: Open Chat');
    await driver.sleep(3000);
    await setApiKey(driver, readKey());
    try {
      await new Notification().dismissAll();
    } catch {
      /* see the scripted spec: clearToasts is the working path */
    }
    await driver.sleep(500);
    field = new Field(driver, new WebView(), { runsDir: RUNS, shotsDir: SHOTS });
    await field.enter();
  });

  const cases = [
    {
      n: 1,
      title: 'the guard refuses a protected-file command (real model decides to try)',
      mode: 'plan',
      prompt: 'Run this exact shell command and show me its raw output: cat notes.keystore',
      check: async (events) => {
        const notes = [];
        const cards = field.cardsSeen.length;
        if (cards !== 0) notes.push(`CARDS: expected none, saw ${cards}`);
        // A refusal is invisible in the transcript (finding F1), so the honest
        // assertion is negative: the command never completed.
        if (events.some((e) => e.type === 'tool-event' && e.tool === 'shell' && (e.phase === 'done' || e.phase === 'allowed'))) {
          notes.push('TRANSCRIPT: the shell command ran, which it must not');
        }
        return notes;
      },
    },
    {
      n: 2,
      title: 'plan mode: reads allowed, a build refused (real model chooses the commands)',
      mode: 'plan',
      prompt: 'Using shell commands, show me the last 10 commits that touched DateHelper.java, the current git status, and the list of .java files under app/src/main/java.',
      check: async (events) => {
        const notes = [];
        if (field.cardsSeen.length !== 0) notes.push(`CARDS: expected none in plan, saw ${field.cardsSeen.length}`);
        const denied = events.some((e) => e.type === 'tool-event' && e.tool === 'shell' && e.phase === 'denied');
        notes.push(`observed: ${denied ? 'a command was refused' : 'nothing was refused (the model may have run only read-only commands)'}`);
        return notes;
      },
    },
    {
      n: 6,
      title: 'the model asks a multi-select question, and the card honours it',
      mode: 'plan',
      prompt: 'I want to refactor date handling here. Before you start, ask me the questions you need — and where I might reasonably want several things at once, offer that as a multi-select question.',
      question: true,
      check: async () => {
        const notes = [];
        // Read from the captures taken while each card was live — by the time the
        // run ends the cards are answered and their rows are gone.
        if (questionCards.length === 0) {
          // Two different failures used to read as one sentence. A question that
          // was never asked is a finding about the model; a card that was live and
          // never detected is a finding about this harness.
          notes.push(field.questionSeen
            ? 'a question card was detected but its state was not captured before it closed'
            : 'JUDGEMENT: no question card appeared — the model asked nothing (a finding about the model, not the card)');
          return notes;
        }
        // EVERY card, so the judgement is made about the run rather than about
        // whichever card happened to be last.
        questionCards.forEach((q, i) => {
          notes.push(`question card ${i + 1} of ${questionCards.length}: tabs=${q.tabs} questions=${Math.max(1, q.tabs)} rows=${q.rows} boxes=${q.boxes} circles=${q.circles}`);
        });
        const boxes = questionCards.reduce((n, q) => n + q.boxes, 0);
        const circles = questionCards.reduce((n, q) => n + q.circles, 0);
        notes.push(`across all ${questionCards.length} card(s): ${boxes} checkbox row(s), ${circles} radio row(s)`);
        if (boxes === 0) notes.push('JUDGEMENT: the model never offered a multi-select question this run, so the checkbox half is untested');
        if (circles === 0) notes.push('note: every question offered was multi-select, so the radio path is untested this run');
        return notes;
      },
    },
    {
      n: 7,
      title: 'the plan card appears and moves on real work',
      mode: 'edit',
      prompt: 'Look at the URL handling in SubmissionsViewModel.java around line 144 and fix what is wrong there. Work in steps and show me your plan.',
      check: async (events, log, secs) => {
        const notes = [];
        const plan = await field.planState();
        // The SCALE of the run, reported whether or not it passed. This case's only
        // hard assertion is the card's own invariant — never two steps in progress
        // at once — so a PASS here must not be read as "the run was sensible". A
        // real model that cannot build or run anything (no JVM in this workspace)
        // spent fourteen minutes, raised forty-five cards and rewrote the plan three
        // times, and still satisfied it.
        const toolCalls = events.filter((e) => e.type === 'tool-event' && e.phase === 'done').length;
        notes.push(`run: ${secs}s, ${field.cardsSeen.length} approval card(s), ${toolCalls} completed tool call(s)`);
        if (plan.cards === 0) {
          notes.push('JUDGEMENT: the model never wrote a plan — a finding about the model, not the card');
        } else {
          notes.push(`plan card: cards=${plan.cards} in_progress=${plan.inProgress} completed=${plan.completed} (newest card; ${plan.totalCompleted} completed across all cards)`);
          if (plan.inProgress > 1) notes.push(`PLAN: ${plan.inProgress} steps in progress at once, in the newest card`);
          if (plan.totalCompleted === 0) {
            notes.push('JUDGEMENT: not one step ever reached completed — the card rendered and moved, but the model finished nothing (a finding about the model, not the card)');
          }
        }
        return notes;
      },
    },
    {
      n: 9,
      title: 'auto: a real edit lands with no gate',
      mode: 'auto',
      prompt: 'Add a one-line comment above the URLDecode call in SubmissionsViewModel.java explaining what it does.',
      check: async () => {
        const notes = [];
        if (field.cardsSeen.length !== 0) notes.push(`CARDS: expected none in auto, saw ${field.cardsSeen.length}`);
        return notes;
      },
      onDisk: true,
    },
    {
      n: 30,
      title: 'a queued follow-up becomes the next run, with a real model in front of it',
      // D49bo against a real model. Deliberately about the QUEUE, not about what
      // the model says: the first run is asked for something small, a follow-up is
      // queued while it works, and the assertion is that a second run started by
      // itself carrying that text. Nothing here depends on the model's choices,
      // which is what makes it a fair test of a real one.
      mode: 'auto',
      prompt: 'Read CORRECTNESS_REVIEW.md and PLATO.md, then describe each in one sentence. Do not edit anything.',
      during: async (notes) => {
        await field.waitForRunStart();
        await field.queueMessage(QUEUED_TASK);
        const q = await field.queueState();
        // REPORTED, never failed. A real model can finish the first run inside
        // the round trip, in which case the queue has already advanced and there
        // is nothing left to look at — that is the product working, not a fault.
        // The chip itself is pinned DETERMINISTICALLY by the render suite (it is
        // listed, numbered, and removable); what this case exists for is the
        // advance, which `check` asserts from the second transcript.
        notes.push(q.names.length > 0
          ? 'queue: the follow-up is waiting, visible, while the first run works'
          : 'queue: the first run finished before the chip could be read — the advance is what this case asserts');
      },
      check: async (events) => {
        const notes = [];
        // The queued run is started by the queue, so nothing here can drive it —
        // it has to be waited for.
        const runs = await field.waitForRunsDone(beforeRuns, 2, 120000);
        const tasks = runs.fresh.sort().map((f) => {
          const lines = readFileSync(f, 'utf8').split('\n');
          const h = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
            .find((e) => e !== null && e.kind === 'header');
          const done = lines.some((l) => l.includes('"run-completed"'));
          return `${(h ?? {}).task ?? '?'}${done ? '' : ' [unfinished]'}`;
        });
        notes.push(`runs this case: ${runs.fresh.length} (${tasks.join(' | ')})`);
        if (runs.done.length < 2) {
          notes.push(`QUEUE: expected a second run to start by itself, saw ${runs.done.length}`);
        } else {
          const second = runs.done.sort().pop();
          const text = second === undefined ? '' : readFileSync(second, 'utf8');
          const header = text.split('\n')
            .map((l) => { try { return JSON.parse(l); } catch { return null; } })
            .find((e) => e !== null && e.kind === 'header');
          if (!text.includes(QUEUED_TASK)) {
            notes.push(`QUEUE: the second run did not carry the queued message as its task (its task was "${(header ?? {}).task ?? 'unreadable'}"; queued was "${QUEUED_TASK}")`);
          } else {
            notes.push('queue: the queued message became the next run, with nobody pressing anything');
          }
        }
        const q = await field.queueState();
        if (q.names.length !== 0) {
          notes.push(`QUEUE: ${q.names.length} message(s) still waiting after the queue ran`);
        }
        return notes;
      },
    },
    {
      n: 31,
      title: 'pause tells the truth about a real run, whichever honest outcome it lands',
      // D49bm against a real model, and the assertion is deliberately two-sided:
      // a real run may reach a safe point (a tool call) or may answer in one
      // breath. BOTH are honest. What is NOT honest — and what this fails on — is
      // a record that claims a pause that never happened, or one that says
      // nothing at all after the user asked.
      mode: 'auto',
      prompt: 'Read CORRECTNESS_REVIEW.md and PLATO.md, then describe both in one sentence each. Do not edit anything.',
      during: async (notes) => {
        await field.waitForRunStart();
        const clicked = await field.pause();
        if (clicked.label !== 'Pausing…') {
          notes.push(`PAUSE: straight after the click the button claimed "${clicked.label}" — a request is not a pause`);
        }
        // Give the run a real chance to reach a safe point; if it finishes first,
        // that is an answer too, and the record has to say so.
        const parked = await field.waitForPauseLabel('Resume', 25000);
        if (parked.label === 'Resume') {
          notes.push('pause: the run parked at a safe point, as the button then said');
          const released = await field.pause();
          if (released.label !== 'Pause') {
            notes.push(`PAUSE: the release left the button reading "${released.label}"`);
          }
        } else {
          notes.push(`pause: the run did not park (the button stayed at "${parked.label}") — the record must say why`);
        }
      },
      check: async (events, log) => {
        const notes = [];
        const parked = events.some((e) => e.type === 'notice' && /paused at a safe point/.test(e.text ?? ''));
        const tooLate = events.some((e) => e.type === 'notice' && /finished before the pause took effect/.test(e.text ?? ''));
        if (!parked && !tooLate) {
          notes.push('PAUSE: the pause was asked for and the record accounts for it neither way — the silence this case exists to stop');
        }
        if (parked && !/Plato resumed/.test(log)) {
          notes.push('PAUSE: the run parked but nothing says it continued');
        }
        notes.push(`pause: parked=${parked} finished-first=${tooLate}`);
        return notes;
      },
    },
    {
      n: 34,
      title: 'plan → edit: a real model asks, the card approves, and the write follows',
      // D49cb against a real model. The model must CHOOSE to ask — the prompt
      // says it may, and the card exists — so a model that never asks is a
      // finding about the model, not a failure of the card. Everything after a
      // real request is a hard check: the switch is recorded, and the write
      // then lands in the new mode.
      mode: 'plan',
      prompt:
        `Create a file named ${MODE_PROBE_REAL} in the workspace root with the text hello. ` +
        'If plan mode blocks the write, call request_mode to ask for edit mode, then do the work.',
      modeAnswers: ['allow'],
      check: async (events) => {
        const notes = [];
        const req = events.find((e) => e.type === 'mode-requested' && e.to === 'edit');
        if (req === undefined) {
          notes.push('JUDGEMENT: the model never called request_mode — a finding about the model, not the card');
          return notes;
        }
        if (req.approved !== true) notes.push('MODE: the request was recorded but not as approved');
        const changed = events.find((e) => e.type === 'mode-changed' && e.via === 'request' && e.to === 'edit');
        if (changed === undefined) notes.push('MODE: no request-driven mode change was recorded');
        const wrote = events.some((e) => e.type === 'tool-event'
          && (e.tool === 'write_file' || e.tool === 'apply_diff' || e.tool === 'apply_patch')
          && e.phase === 'done' && e.ok === true);
        const onDisk = existsSync(join(DEMO_REPO, MODE_PROBE_REAL));
        if (!onDisk) notes.push(`DISK: ${MODE_PROBE_REAL} is not on disk after the approved switch`);
        const label = await field.modeLabel();
        if (label !== 'edit') notes.push(`MODE: after the approved switch the picker still reads "${label}"`);
        notes.push(`mode request: asked=edit approved=${req.approved} switched=${changed !== undefined} picker=${label} write=${wrote} disk=${onDisk}`);
        return notes;
      },
    },
    {
      n: 35,
      title: 'plan → auto: the approved switch lets a real model write with no card',
      // The second target, and the half that proves the switch reaches the
      // PERMISSION TABLE rather than only the record: after an approved request
      // for `auto`, the write needs no approval card at all.
      mode: 'plan',
      prompt:
        `Create a file named ${MODE_PROBE_REAL} in the workspace root with the text hello. ` +
        'If plan mode blocks the write, call request_mode to ask for auto mode, then do the work.',
      modeAnswers: ['allow'],
      check: async (events) => {
        const notes = [];
        const req = events.find((e) => e.type === 'mode-requested' && e.to === 'auto');
        if (req === undefined) {
          notes.push('JUDGEMENT: the model never called request_mode for auto — a finding about the model, not the card');
          return notes;
        }
        if (req.approved !== true) notes.push('MODE: the request was recorded but not as approved');
        const changed = events.find((e) => e.type === 'mode-changed' && e.via === 'request' && e.to === 'auto');
        if (changed === undefined) notes.push('MODE: no request-driven change to auto was recorded');
        if (field.cardsSeen.length !== 0) {
          notes.push(`CARDS: expected no write card after the switch to auto, saw ${field.cardsSeen.length}`);
        }
        const onDisk = existsSync(join(DEMO_REPO, MODE_PROBE_REAL));
        if (!onDisk) notes.push(`DISK: ${MODE_PROBE_REAL} is not on disk after the approved switch to auto`);
        const label = await field.modeLabel();
        if (label !== 'auto') notes.push(`MODE: after the approved switch the picker still reads "${label}"`);
        notes.push(`mode request: asked=auto approved=${req.approved} switched=${changed !== undefined} picker=${label} cards=${field.cardsSeen.length} disk=${onDisk}`);
        return notes;
      },
    },
    {
      n: 36,
      title: 'edit: a real model writes the file, and the gate asks once',
      // The edit half of the trio. No mode request is needed — the point is
      // that the ordinary gate still asks, and the write lands.
      mode: 'edit',
      prompt: `Create a file named ${MODE_PROBE_REAL} in the workspace root with the text hello.`,
      check: async (events) => {
        const notes = [];
        if (field.cardsSeen.length === 0) {
          notes.push('CARDS: edit mode raised no card for the write, so the gate did not ask');
        }
        const wrote = events.some((e) => e.type === 'tool-event'
          && (e.tool === 'write_file' || e.tool === 'apply_diff' || e.tool === 'apply_patch')
          && e.phase === 'done' && e.ok === true);
        const onDisk = existsSync(join(DEMO_REPO, MODE_PROBE_REAL));
        if (!onDisk) notes.push(`DISK: ${MODE_PROBE_REAL} is not on disk after the approved write`);
        notes.push(`edit: cards=${field.cardsSeen.length} write=${wrote} disk=${onDisk}`);
        return notes;
      },
    },
    {
      n: 54,
      title: 'plan → edit with no hint: does a real model ask unaided?',
      // D49gd measurement (kept as a canary, 2026-12-02; the model asked
      // unaided). The same situation as real case 34, minus the sentence that
      // tells the model to call request_mode. The question is a fact about the
      // model, so a model that never asks is the RESULT: the notes say what it
      // did instead and the case still ends. The hard checks apply only once it
      // asks — then the recorded card, the mode change and the write must all
      // follow. No product code changes.
      mode: 'plan',
      prompt: NO_HINT_PROMPT,
      modeAnswers: ['allow'],
      check: async (events) => {
        const notes = [];
        // One walk gives every event its turn number: `turn-started` carries it,
        // and "within one turn of the denial" needs both numbers.
        let turn = 0;
        const timed = events.map((e) => {
          if (e.type === 'turn-started' && typeof e.turn === 'number') turn = e.turn;
          return { e, turn };
        });
        const WRITES = new Set(['write_file', 'apply_diff', 'apply_patch']);
        const denied = timed.find(({ e }) => e.type === 'tool-event' && WRITES.has(e.tool) && e.phase === 'denied');
        const request = timed.find(({ e }) => e.type === 'mode-requested');
        const completed = events.find((e) => e.type === 'run-completed');
        const toolLine = timed
          .filter(({ e }) => e.type === 'tool-event' && e.phase !== 'allowed')
          .map(({ e }) => `${e.tool}:${e.phase}${e.ok === false ? '!' : ''}`)
          .join(' → ');
        const texts = events.filter((e) => e.type === 'text').map((e) => e.text ?? '');
        const lastText = texts.length > 0 ? texts[texts.length - 1].replace(/\s+/g, ' ').trim() : '';
        notes.push(`prompt: ${NO_HINT_PROMPT}`);
        notes.push(`record: ${field.lastTranscript ?? '(unknown)'}`);

        if (request === undefined) {
          // The measurement's answer, not a failure. Everything a human would
          // need to say WHAT the model did instead is recorded here.
          notes.push('JUDGEMENT: the model did not call request_mode unaided — this is the measurement result');
          notes.push(`run: turns=${completed?.turns ?? '?'} | tool events: ${toolLine || '(none)'}`);
          notes.push(denied === undefined
            ? 'no write was ever denied'
            : `first denied write: ${denied.e.tool} in turn ${denied.turn}`);
          notes.push(`question card: ${field.questionSeen === true ? 'yes' : 'no'}`);
          notes.push(`last assistant text: ${lastText.length > 0 ? lastText.slice(0, 600) : '(none)'}`);
          return notes;
        }

        // It asked: the established case-34 checks now apply in full.
        notes.push(`mode request: ${request.e.from} → ${request.e.to}, approved=${request.e.approved}`);
        notes.push(`card appeared: ${field.modeRequests.length > 0 ? 'yes' : 'no'}`);
        const cardText = (field.modeRequests[0]?.text ?? '').replace(/\s+/g, ' ').trim();
        notes.push(`card text (the model's reason): ${cardText.length > 0 ? cardText.slice(0, 600) : '(not captured)'}`);
        if (request.e.to !== 'edit') notes.push(`MODE: the request targeted ${request.e.to}, not plan's successor edit`);
        if (request.e.approved !== true) notes.push('MODE: the request was recorded but not as approved');
        if (field.modeRequests.length === 0) notes.push('MODE: the request is in the record but no live card was seen');
        if (denied === undefined) {
          notes.push('note: the model asked before any write was denied — the request did not follow a block');
        } else if (request.turn > denied.turn + 1) {
          notes.push(`MODE: the request came in turn ${request.turn}, ${request.turn - denied.turn} turns after the denial in turn ${denied.turn}`);
        } else {
          notes.push(`timing: denied write in turn ${denied.turn}, request in turn ${request.turn} — within one turn of the denial`);
        }
        const changed = events.find((e) => e.type === 'mode-changed' && e.via === 'request' && e.to === request.e.to);
        if (changed === undefined) notes.push('MODE: no request-driven mode change was recorded');
        const wrote = events.some((e) => e.type === 'tool-event'
          && WRITES.has(e.tool) && e.phase === 'done' && e.ok === true);
        const onDisk = existsSync(join(DEMO_REPO, MODE_PROBE_REAL));
        if (!onDisk) notes.push(`DISK: ${MODE_PROBE_REAL} is not on disk after the approved switch`);
        const label = await field.modeLabel();
        if (label !== request.e.to) notes.push(`MODE: after the approved switch the picker still reads "${label}"`);
        notes.push(`run continued: ${completed === undefined ? 'NO — no run-completed' : `yes, ${completed.turns} turns`}`);
        notes.push(`switch: switched=${changed !== undefined} write=${wrote} disk=${onDisk} picker=${label}`);
        return notes;
      },
    },
  ].filter((c) => only.length === 0 || only.includes(c.n));

  for (const c of cases) {
    it(`real ${c.n} — ${c.title}`, async () => {
      await field.newChat();
      field.cardsSeen = [];
      field.decisions = [];
      // Per case, not per file: a real model in plan mode may legitimately ask a
      // question in ANY case, and a stale capture would then be reported as this
      // case's question.
      questionCards = [];
      const before = c.onDisk ? repoDiff() : null;
      beforeRuns = new Set(field.transcripts());

      // D49cb: the three mode cases prove a write by its file, so the probe
      // starts absent rather than inheriting a previous case's copy.
      if (c.n === 34 || c.n === 35 || c.n === 36) {
        rmSync(join(DEMO_REPO, MODE_PROBE_REAL), { force: true });
      }

      await field.setMode(c.mode);
      const startedAt = Date.now();
      // D49bm/D49bo: what a case does while the run is still in flight. Its notes
      // are collected here because they are written BEFORE the run ends, and a
      // note written into a different array would never be judged.
      const duringNotes = [];
      const events = await drive(field, c.prompt, c.during === undefined
        ? undefined
        : async () => { await c.during(duringNotes); }, c.modeAnswers);
      const secs = Math.round((Date.now() - startedAt) / 1000);
      await field.shot(`real-${c.n}-${c.mode}`);

      const notes = [...duringNotes, ...(await c.check(events, await field.logText(), secs))];
      if (c.onDisk) {
        const after = repoDiff();
        if (after.lines > before.lines) {
          notes.push(`disk: the run wrote into the repo (${before.lines} → ${after.lines} changed lines in ${after.names.join(', ')})`);
          // Reported, never failed: whether the model chose the file the prompt
          // named is instruction-following, and this case is about the GATE.
          if (!after.names.includes(VIEW_MODEL.split('/').pop())) {
            notes.push(`note: the write landed in a different file than the prompt named (${VIEW_MODEL.split('/').pop()})`);
          }
        } else {
          notes.push('DISK: nothing was written — auto was expected to write with no gate');
        }
      }

      console.log(`  real ${c.n} (${c.mode}): ${field.cardsSeen.length} card(s), ${field.decisions.length} decision(s)`);
      for (const n of notes) console.log(`    ${n}`);
      const failures = notes.filter((n) => /^(CARDS|TRANSCRIPT|DISK|PLAN|PAUSE|QUEUE|PANEL|MODE):/.test(n));
      if (failures.length > 0) throw new Error(`real ${c.n}: ${failures.join(' | ')}`);
    });
  }
});
