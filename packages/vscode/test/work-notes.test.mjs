/**
 * D49je: working notes in the chat.
 *
 * Founder feedback (2026-12-30): the model's working narration ("Let me read
 * the file.") was committed as ordinary bot messages and, in the bad runs,
 * filled the conversation with one repeated line. Text from a turn that also
 * calls tools (and a degenerate reply the loop stopped, D49jc) now arrives
 * with core's `working` flag and is stored as `cls: 'work'`:
 *   - the host commits it as a work row BEFORE that turn's tool rows, and posts
 *     a `work` message so the page folds the streamed text into the collapsed
 *     Thoughts block instead of leaving it as an answer;
 *   - the final answer is still a `bot` row and nothing else is;
 *   - the row is TRANSCRIPT-ONLY: core's isMessageRow ignores it, so the
 *     request built from the log (planRequest) carries the user's messages,
 *     the final answers and the tool digests, never the working notes;
 *   - reload / History resume sends the row with its rendered markdown, so the
 *     page replays it collapsed (scripts/render/worknotes.mjs checks the DOM).
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  ROOT,
  STATE,
  posts,
  readRunEvents,
  setScript,
  settings,
  startHost,
  waitPost,
} from './host-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env['PLATO_WEBVIEW_OUT'] ?? join(HERE, '..', 'out', 'webview.js');
const { chatHtml } = createRequire(import.meta.url)(OUT);
const html = chatHtml();
const script = html.slice(html.indexOf('<script'));
const core = await import('../../core/dist/src/index.js');

let checks = 0;
const ok = (cond, why) => {
  assert.ok(cond, why);
  checks += 1;
};
const has = (text, why) => ok(script.includes(text), why);

/* ------------------------------------------------------------- the page */

has("function addWorkItem(html, text, at, live, ms) {", 'the page has the Thoughts block builder taking the note time');
has("className = 'work-block';", 'a Thoughts block is a .work-block');
has("className = 'msg work-summary';", 'its header is a .msg.work-summary button');
// The page template decodes \u00b7 to the middle dot in the shipped script.
has("(n === 1 ? 'Thought' : 'Thoughts') + (time ? ' · ' + time : '')",
  'the header says Thought for one line, Thoughts for more, then the summed time');
has("const time = untimed === 0 && totalMs > 0 ? spent(totalMs) : '';",
  'the block time is the sum of its notes and is off when any note is untimed');
has("if (t.cls === 'work') {", 'replay draws a stored work row as a Thoughts block');
has("case 'work': {", 'the live work message folds the streamed text into the block');
has("addWorkItem(String(m.html || ''), String(m.text || ''), m.t, true, m.ms);",
  'the live message passes live=true and the note time so the newest block opens while the run works');
has("addWorkItem(String(t.html || ''), String(t.text || ''), t.t, false, t.ms);",
  'replay passes live=false and the stored note time so a reload shows the same blocks collapsed');
has("function setWorkOpen(wrap, open) {", 'one helper opens and closes a block');
has("function settleThoughts() {", 'the newest live block settles when the next element arrives');
has('new MutationObserver((records) => {', 'the page watches for the next element after the live block');
// D49jv/D49ki: distinct from the tool chain by the accent left rule and the
// three-dot glyph beside muted proportional text — no tint, no italics.
ok(
  html.includes('.msg.work-summary { color:var(--pl-muted); font-size:11.5px; line-height:1.6;\n                      font-family:inherit;'),
  'the Thoughts header is muted proportional small text (not the tool chain\'s monospace)',
);
const workSummaryRule = html.slice(html.indexOf('.msg.work-summary {'), html.indexOf('}', html.indexOf('.msg.work-summary {')));
ok(!workSummaryRule.includes('italic'), 'the Thoughts header is not italic');
const workBlockRule = html.slice(html.indexOf('.work-block {'), html.indexOf('}', html.indexOf('.work-block {')));
ok(
  workBlockRule.includes('border-left:2px solid color-mix(in srgb, var(--pl-accent) 55%, var(--pl-border));'),
  'the Thoughts block keeps its accent left rule',
);
ok(!workBlockRule.includes('background'), 'the Thoughts block has no background tint');
ok(html.includes("glyph.className = 'think-glyph';"), 'the header has its own three-dot glyph');
ok(html.includes('.msg.tool-summary { color:var(--pl-muted); font-size:10.5px; line-height:1.6;\n                      font-family:var(--vscode-editor-font-family, monospace);'),
  'the tool chain keeps its muted monospace line');
ok(html.includes('.work-body[hidden] { display:none; }'), 'the notes stay hidden until asked for');
ok(
  html.includes('.msg.bot.work-note { color:var(--pl-muted); font-size:12px;'),
  'the notes themselves are muted',
);
ok(!html.includes("' line' : ' lines'"), 'the header no longer carries a line count');

/* ------------------------------------------------------------- the host */

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const stateFile = join(STATE, 'workspace-state.json');
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
function storedLog() {
  const raw = readState();
  const key = Object.keys(raw).find((k) => /^plato\.chat\..+\.log$/.test(k));
  assert.ok(key, 'the chat log is stored');
  return raw[key];
}

settings['plato.orchestration'] = 'solo';
settings['plato.secrets.protect'] = [];

let failure = null;
try {
  writeFileSync(join(ROOT, 'sample.txt'), 'hello\n', 'utf8');
  const host = await startHost();

  // ---- Run 1: a narration turn with a tool call, then the final answer.
  let from = posts.length;
  await setScript([
    {
      text: 'Let me read the file.',
      calls: [{ tool: 'read_file', args: { path: 'sample.txt' } }],
      // D49ki: the stub holds the turn for 300 ms, so the note's time is the
      // model's thinking time (turn-started to the text) and not zero.
      delayMs: 300,
    },
    { text: 'Final answer here.' },
  ], []);
  host.receive({ type: 'ask', text: 'inspect the sample' });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'run finish',
    from,
    60_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  await settle();

  const runPosts = posts.slice(from);
  const workPosts = runPosts.filter((m) => m.type === 'work');
  ok(
    workPosts.length === 1
      && workPosts[0].text === 'Let me read the file.'
      && typeof workPosts[0].html === 'string'
      && workPosts[0].html.includes('<p>Let me read the file.</p>'),
    'the live page is told to fold the narration into a working block: '
      + JSON.stringify(workPosts),
  );
  ok(
    typeof workPosts[0].ms === 'number' && workPosts[0].ms >= 250,
    'the live work message carries the note time, the 300 ms thinking time: '
      + JSON.stringify(workPosts[0].ms),
  );

  const log = storedLog();
  const workRows = log.filter((e) => e.k === 'msg' && e.cls === 'work');
  ok(
    workRows.length === 1
      && workRows[0].text === 'Let me read the file.'
      && workRows[0].who === 'Plato'
      && typeof workRows[0].t === 'number',
    'the narration is stored as one work row: ' + JSON.stringify(workRows),
  );
  ok(
    typeof workRows[0].ms === 'number' && workRows[0].ms >= 250
      && workRows[0].ms === workPosts[0].ms,
    'the stored work row keeps the same note time ms the page was sent: '
      + JSON.stringify({ stored: workRows[0].ms, live: workPosts[0].ms }),
  );
  const workAt = log.indexOf(workRows[0]);
  const toolAt = log.findIndex((e) => e.k === 'tool' && e.tool === 'read_file');
  ok(
    workAt >= 0 && toolAt > workAt,
    'the work row lands before the tool rows of its turn',
  );
  const botRows = log.filter((e) => e.k === 'msg' && e.cls === 'bot');
  ok(
    botRows.length === 1 && botRows[0].text === 'Final answer here.',
    'the final answer is the only bot row: ' + JSON.stringify(botRows.map((r) => r.text)),
  );
  ok(
    !log.some(
      (e) => e.k === 'msg' && e.cls === 'bot' && String(e.text).includes('Let me read the file.'),
    ),
    'the narration is never stored as an answer row',
  );

  // Memory: the row is not a message row, so the request built from the log
  // carries the user's message, the answer and the tool digest — never the
  // working notes.
  ok(core.isMessageRow(workRows[0]) === false, 'core isMessageRow ignores a work row');
  const req = core.planRequest(log, Number.POSITIVE_INFINITY);
  ok(
    req.turns.every((t) => !t.text.includes('Let me read the file.')),
    'the working notes do not reach the model: ' + JSON.stringify(req.turns),
  );
  ok(
    req.turns.some((t) => t.role === 'user' && t.text.includes('inspect the sample')),
    'the user message stays in the request',
  );
  ok(
    req.turns.some((t) => t.role === 'assistant' && t.text.includes('Final answer here.')),
    'the final answer stays in the request',
  );
  ok(
    req.turns.some((t) => t.text.includes('sample.txt')),
    'the tool digest stays in the request',
  );

  // ---- Run 2 in the same chat: the request carries no working notes.
  from = posts.length;
  await setScript([{ text: 'Second answer.' }], []);
  host.receive({ type: 'ask', text: 'and now?' });
  const done2 = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'second run finish',
    from,
    60_000,
  );
  assert.equal(done2.type, 'done', JSON.stringify(done2));
  await settle();
  const log2 = storedLog();
  ok(
    log2.filter((e) => e.k === 'msg' && e.cls === 'work').length === 1,
    'the second run made no new work row (it only answered)',
  );
  ok(
    log2.filter((e) => e.k === 'msg' && e.cls === 'bot').map((e) => e.text).join('|')
      === 'Final answer here.|Second answer.',
    'both answers are bot rows, in order',
  );
  // The second request was built from the log plus run 1: check the model saw
  // the first answer and not the narration by reading the turns core builds
  // from the log as it stood before the second task.
  const beforeSecond = core.planRequest(log2.slice(0, -1), Number.POSITIVE_INFINITY);
  ok(
    beforeSecond.turns.every((t) => !t.text.includes('Let me read the file.')),
    'the second request has no working notes from the first run',
  );

  // ---- History: the saved chat keeps the work row; resume sends it with html.
  await host.panel().disposeAsync();
  await settle(250);
  const sessions = readState()['plato.chatSessions'] ?? [];
  const saved = sessions.find((s) => Array.isArray(s.log)
    && s.log.some((e) => e.k === 'msg' && e.cls === 'work'));
  ok(saved !== undefined, 'the archived chat keeps its work row in History');

  const host2 = await startHost();
  // The History list counts conversation messages, not working notes.
  from = posts.length;
  host2.receive({ type: 'openHistory' });
  const hist = await waitPost((m) => m.type === 'history', 'history list', from);
  const row = hist.chats.find((c) => c.id === saved.id);
  ok(row !== undefined && row.count === 4, 'History counts the 4 messages, not the work row: '
    + JSON.stringify(row));

  from = posts.length;
  host2.receive({ type: 'resumeChat', id: saved.id });
  const restored = await waitPost((m) => m.type === 'restore', 'restore after resume', from);
  const rWork = restored.log.filter((e) => e.k === 'msg' && e.cls === 'work');
  ok(
    rWork.length === 1
      && rWork[0].text === 'Let me read the file.'
      && typeof rWork[0].html === 'string'
      && rWork[0].html.includes('<p>Let me read the file.</p>'),
    'resume replays the work row with rendered markdown: ' + JSON.stringify(rWork),
  );
  ok(
    rWork[0].ms === workRows[0].ms && typeof rWork[0].ms === 'number',
    'resume replay carries the same note time ms: ' + JSON.stringify(rWork[0].ms),
  );
  ok(
    restored.log.some((e) => e.k === 'msg' && e.cls === 'bot' && e.text === 'Final answer here.'),
    'resume replays the final answer as a bot row',
  );

  // ---- Dead answer (D49jc): a repeated-line reply is working notes, never
  // the answer, and the run ends as stuck with the closing note.
  from = posts.length;
  host2.receive({ type: 'slash-run', id: 'new' });
  await waitPost(
    (m) => m.type === 'restore' && Array.isArray(m.log) && m.log.length === 0,
    'new chat',
    from,
  );
  const stuckBefore = readRunEvents()
    .filter((e) => e.type === 'run-completed' && e.reason === 'stuck').length;
  const dead = Array(10).fill('Let me read.').join('\n');
  from = posts.length;
  await setScript([{ text: dead }, { text: dead }, { text: 'never asked.' }], []);
  host2.receive({ type: 'ask', text: 'do the stuck thing' });
  const done3 = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    'stuck run finish',
    from,
    60_000,
  );
  ok(done3.type === 'done', 'the stuck run ends cleanly, not as a host error');
  ok(
    String(done3.text.note).includes('Stopped — the reply repeated itself and made no tool call.'),
    'the done line carries the stuck note: ' + JSON.stringify(done3.text.note),
  );
  ok(done3.text.tools === 0, 'no tool call was made: ' + done3.text.tools);
  await settle();
  const deadWork = posts.slice(from).filter((m) => m.type === 'work');
  ok(
    deadWork.length === 2 && deadWork.every((m) => String(m.text).includes('Let me read.')),
    'both dead replies fold into working notes: ' + deadWork.length,
  );
  ok(
    !posts.slice(from).some((m) => m.type === 'error'),
    'no error line was posted for the dead answer',
  );
  const stuckAfter = readRunEvents()
    .filter((e) => e.type === 'run-completed' && e.reason === 'stuck').length;
  ok(stuckAfter === stuckBefore + 1, 'the run record says stuck, never complete');
  const log3 = storedLog();
  const dw = log3.filter((e) => e.k === 'msg' && e.cls === 'work');
  ok(
    dw.length === 2 && dw.every((e) => e.text === dead),
    'the two dead replies are stored as work rows: ' + dw.length,
  );
  ok(
    log3.indexOf(dw[1]) === log3.indexOf(dw[0]) + 1,
    'and they are consecutive, so the page draws them as one block',
  );
  ok(
    !log3.some((e) => e.k === 'msg' && e.cls === 'bot'),
    'the dead reply is not left as the answer message',
  );
} catch (error) {
  failure = error;
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log('work notes: ' + checks + ' checks passed');
process.exit(0);
