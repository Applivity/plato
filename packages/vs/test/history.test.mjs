/**
 * M3b checkpoint 2b host test: History, session resume, title generation,
 * and folding, through the EXISTING IDE host and the unchanged chat HTML.
 *
 * What it proves:
 *   - an idle /compact folds the oldest turns into a summary row, TELLS the
 *     user how many messages it accounted for, and removes nothing (D49aa);
 *   - the first completed run of an untitled conversation generates a title
 *     with the same model, persists it, and tells the page;
 *   - a rename wins, and a later run never overwrites it;
 *   - History lists the live conversation first, then saved chats and runs;
 *   - resuming a saved chat restores its log and its title, and is refused
 *     while a run is active;
 *   - closing the panel archives the conversation, so History fills without
 *     an explicit New Chat — and a resumed conversation updates its stored
 *     entry in place instead of adding a second one.
 *
 * It does NOT prove WebView2 rendering. The real Visual Studio window and its
 * screenshots are the other witness.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chatValue } from './chat-state.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'plato-vs-history-home-'));
const ROOT = mkdtempSync(join(tmpdir(), 'plato-vs-history-root-'));
const STATE = join(HOME, 'state');
process.env['HOME'] = HOME;
process.env['USERPROFILE'] = HOME;

const require = createRequire(import.meta.url);

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port =
        typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const port = await freePort();
const stub = spawn(
  process.execPath,
  [join(REPO, 'scripts/field/stub-model.mjs')],
  {
    // D44d amended: the fold is measured against a window. The stub advertises
    // a small one so the fixture can be a few thousand tokens, not a million.
    env: {
      ...process.env,
      PLATO_STUB_PORT: String(port),
      PLATO_STUB_CONTEXT: '16384',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

let stubStderr = '';
stub.stderr.on('data', (chunk) => {
  stubStderr += String(chunk);
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error(`stub did not start. stderr: ${stubStderr}`)),
    15_000,
  );
  stub.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening')) {
      clearTimeout(timer);
      resolve();
    }
  });
  stub.once('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`stub exited ${code}. stderr: ${stubStderr}`));
  });
});

async function setScript(steps, observers = []) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/__script`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ steps, observers }),
    });
  } catch (error) {
    // A bare "fetch failed" says nothing about which side went away. This one
    // failed twice on Windows with the stub's stderr empty, so the cause, the
    // address and the child's state are attached to the throw instead.
    error.message += ` — ${JSON.stringify({
      cause: error.cause?.code ?? error.cause?.message,
      address: error.cause?.address,
      port: error.cause?.port,
      stubExit: stub.exitCode,
      stubSignal: stub.signalCode,
      stubStderr,
    })}`;
    throw error;
  }
  assert.equal(response.status, 200, 'the stub accepted the script');
}

const settings = {
  'plato.connections': [
    {
      id: 'stub',
      kind: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      models: ['stub-model'],
      // Read before any run refreshes the pool from /models; the stub
      // advertises the same number.
      pool: [{ id: 'stub-model', maxContext: 16384 }],
    },
  ],
  'plato.model': 'stub:stub-model',
  'plato.reasoning': 'off',
  'plato.orchestration': 'solo',
  'plato.compaction.threshold': 0.8,
  'plato.secrets.protect': [],
  'plato.secrets.allow': [],
  'plato.search.respectGitignore': false,
};

/* ---- the state a user already has: a live log, and one saved chat -------- */

// D44d amended: `/compact` folds what is older than a quarter of the window
// (4,096 of 16,384 tokens), not what is older than twelve rows. The seed is
// 30 messages of 800 characters — 6,000 tokens — so there is something older
// than the keep budget and the fold is a real one.
const padded = (s) => s + ' ' + 'x'.repeat(800 - s.length - 1);
const seedLog = [
  // D49dn: a file this chat read, so the post-fold request has something to
  // restate. The test writes the file just before starting the host.
  { k: 'tool', tool: 'read_file', phase: 'done', digest: 'note.txt', ok: true },
];
for (let i = 1; i <= 15; i += 1) {
  seedLog.push({ k: 'msg', cls: 'you', who: 'You', text: padded(`Question ${i}`) });
  seedLog.push({ k: 'msg', cls: 'bot', who: 'Plato', text: padded(`Answer ${i}`) });
}
const saved = {
  id: 'saved-1',
  title: 'Older conversation',
  ts: '2026-10-20T10:00:00.000Z',
  log: [
    { k: 'msg', cls: 'you', who: 'You', text: 'Old question' },
    { k: 'msg', cls: 'bot', who: 'Plato', text: 'Old answer' },
  ],
};
mkdirSync(STATE, { recursive: true });
writeFileSync(
  join(STATE, 'workspace-state.json'),
  JSON.stringify({
    'plato.chatMode': 'edit',
    'plato.chatLog': seedLog,
    'plato.chatTitle': '',
    'plato.chatSessions': [saved],
  }),
  'utf8',
);

const posts = [];
const waiters = [];
let disposed = false;

const transport = {
  html: '',
  setHtml(html) {
    transport.html = html;
  },
  post(message) {
    posts.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.predicate(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  },
  reveal() {},
  disposed() {
    disposed = true;
  },
  async request() {
    return undefined;
  },
};

const { start } = require('../dist/plato-host.cjs');

function waitPost(predicate, label, from = 0, timeoutMs = 60_000) {
  for (let i = from; i < posts.length; i += 1) {
    if (predicate(posts[i])) return Promise.resolve(posts[i]);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const recent = posts
        .slice(from)
        .slice(-12)
        .map((p) => p?.type ?? '?')
        .join(', ');
      reject(new Error(`timeout waiting for ${label}. recent posts: ${recent}`));
    }, timeoutMs);
    waiters.push({
      predicate,
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

function stateFile() {
  return JSON.parse(readFileSync(join(STATE, 'workspace-state.json'), 'utf8'));
}

async function waitState(predicate, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (predicate(stateFile())) return stateFile();
    } catch {
      // The shim writes atomically; a read can still land mid-move.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timeout waiting for workspaceState: ${label}`);
}

async function runToEnd(host, task, from) {
  host.receive({ type: 'ask', text: task });
  const done = await waitPost(
    (m) => m.type === 'done' || m.type === 'error',
    `"${task}" to finish`,
    from,
    90_000,
  );
  assert.equal(done.type, 'done', JSON.stringify(done));
  return done;
}

let failure = null;
try {
  writeFileSync(join(ROOT, 'note.txt'), 'a stable note\n', 'utf8');

  const host = start({
    root: ROOT,
    stateDir: STATE,
    settings,
    secrets: { 'plato.providers.stub.apiKey': 'test-key' },
    transport,
  });

  await host.execute('plato.openChat');
  assert.ok(transport.html.includes('<title>Plato</title>'), 'chat HTML');
  host.receive({ type: 'ready' });
  // D49dm: the view preference travels with the page. The default hides the
  // rows above the newest summary.
  const prefs = await waitPost(
    (m) => m.type === 'chat-prefs',
    'the chat view preference',
  );
  assert.equal(prefs.hideBeforeSummary, true, 'earlier turns are hidden by default');
  const restore = await waitPost((m) => m.type === 'restore', 'restore');
  assert.equal(restore.log.length, seedLog.length, 'the saved log is restored');
  assert.equal(restore.title, '', 'an untitled conversation starts with no title');

  /* ================================================================== */
  /* 1. /compact folds older turns without removing them                */
  /* ================================================================== */
  // D44d amended: the fold keeps the newest messages that fit a quarter of the
  // window and summarises everything older. The count is measured, so it is read
  // from the notice rather than assumed.
  let mark = posts.length;
  // D49do: the text after /compact is the user's focus for the summary.
  host.receive({
    type: 'slash-run',
    id: 'compact',
    text: 'keep the release date',
  });
  const foldNotice = await waitPost(
    (m) =>
      m.type === 'notice' &&
      m.text ===
        'Summary added for 10 earlier messages, as you asked. Nothing was removed from the transcript.',
    'the fold notice',
    mark,
  );
  // 4,096 tokens of budget, 200-token messages: the newest 20 are kept, so 10
  // of the 30 seeded messages are covered. A row count would say 18.
  assert.equal(
    foldNotice.text,
    'Summary added for 10 earlier messages, as you asked. Nothing was removed from the transcript.',
    'the fold names the user as the cause and says nothing was removed',
  );
  // The focus reached the summariser's own request, not only the host.
  const foldLog = await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
  const foldRequest = (foldLog.log ?? []).find((t) =>
    (t.userTexts ?? []).some((x) => x.includes('Summarise the following conversation')),
  );
  assert.ok(foldRequest, 'the fold asked the model to summarise');
  assert.ok(
    foldRequest.userTexts.some((x) => x.includes('keep the release date')),
    'the /compact text reached the summary prompt',
  );

  const folded = await waitState(
    (s) => (chatValue(s, 'log') || []).some((e) => e.k === 'compact'),
    'the summary row in the log',
  );
  const foldedLog = chatValue(folded, 'log');
  assert.equal(
    foldedLog.length,
    seedLog.length + 1,
    'the fold ADDS a row; it never shrinks the transcript',
  );
  for (const row of seedLog) {
    if (row.k !== 'msg') continue;
    assert.ok(
      foldedLog.some((e) => e.k === 'msg' && e.text === row.text),
      `the fold kept "${row.text}"`,
    );
  }
  const foldRestore = await waitPost(
    (m) =>
      m.type === 'restore' &&
      Array.isArray(m.log) &&
      m.log.some((e) => e.k === 'compact'),
    'the re-rendered log after the fold',
    mark,
  );
  assert.equal(foldRestore.log.length, foldedLog.length);

  /* ================================================================== */
  /* 2. The first completed run generates a title                       */
  /* ================================================================== */
  await setScript([{ text: 'Answer after the fold.' }]);
  mark = posts.length;
  await runToEnd(host, 'First task after the fold.', mark);
  // D49dn: after a summary, the request restates the current state of the work
  // the summary cannot show — read fresh at run start.
  const afterFoldLog = await (await fetch(`http://127.0.0.1:${port}/__log`)).json();
  const reinjected = (afterFoldLog.log ?? []).find((t) =>
    (t.userTexts ?? []).some((x) => x.includes('[recent work')),
  );
  assert.ok(reinjected, 'a request after the fold carried the recent-work block');
  assert.ok(
    reinjected.userTexts.some((x) => x.includes('a stable note')),
    'the block carried the CURRENT content of the file the chat read',
  );
  const titlePost = await waitPost(
    (m) => m.type === 'title' && m.text === 'Field test run',
    'the generated title',
    mark,
    30_000,
  );
  assert.equal(titlePost.text, 'Field test run', 'the title comes from the model');
  await waitState(
    (s) => chatValue(s, 'title') === 'Field test run',
    'the generated title persisted',
  );

  /* ================================================================== */
  /* 3. A rename wins, and a later run does not overwrite it            */
  /* ================================================================== */
  mark = posts.length;
  host.receive({ type: 'rename', value: 'Release run' });
  await waitPost(
    (m) => m.type === 'title' && m.text === 'Release run',
    'the renamed title',
    mark,
  );
  await waitState((s) => chatValue(s, 'title') === 'Release run', 'the rename persisted');

  await setScript([{ text: 'Second answer.' }]);
  mark = posts.length;
  await runToEnd(host, 'Second task.', mark);
  await settle();
  assert.equal(
    posts.filter((m, i) => i >= mark && m.type === 'title').length,
    0,
    'a later run does not overwrite a title the user set',
  );
  assert.equal(chatValue(stateFile(), 'title'), 'Release run');

  /* ================================================================== */
  /* 4. History lists the live chat first, then the saved chat and runs */
  /* ================================================================== */
  mark = posts.length;
  host.receive({ type: 'openHistory' });
  const history = await waitPost((m) => m.type === 'history', 'the history payload', mark);
  assert.equal(history.chats[0].current, true, 'the live chat comes first');
  assert.equal(history.chats[0].title, 'Release run');
  const older = history.chats.find((c) => c.id === 'saved-1');
  assert.ok(older, 'the saved chat is listed');
  assert.equal(older.title, 'Older conversation');
  assert.equal(older.count, 2, 'the saved chat reports its message count');
  assert.ok(Array.isArray(history.runs) && history.runs.length > 0, 'runs are listed');
  const firstRun = history.runs.find((r) => r.task === 'First task after the fold.');
  assert.ok(firstRun, 'the first run is in the list');
  assert.equal(typeof firstRun.turns, 'number', 'a run reports its turns');

  /* ================================================================== */
  /* 4b. Search across chats and run records (D49cd)                    */
  /* ================================================================== */
  // A fixture transcript, so the per-run cap and the notice scope are provable
  // without depending on what earlier sections happened to run.
  const key = createHash('sha1').update(ROOT).digest('hex').slice(0, 8);
  const runsDir = join(HOME, '.plato', 'runs', key);
  mkdirSync(runsDir, { recursive: true });
  const fixture = [
    {
      kind: 'header',
      schemaVersion: 1,
      runId: 'fixture',
      startedAt: '2026-11-11T09:00:00.000Z',
      task: 'Fixture task about needles',
      root: ROOT,
      mode: 'auto',
    },
    ...[1, 2, 3, 4, 5].map((i) => ({
      type: 'text',
      runId: 'fixture',
      text: `needle line ${i} with context around it`,
    })),
    { type: 'notice', runId: 'fixture', text: 'a notice mentioning needle once' },
  ];
  const fixtureFile = '2099-01-01T00-00-00-000Z-fixture.jsonl';
  writeFileSync(
    join(runsDir, fixtureFile),
    fixture.map((e) => JSON.stringify(e)).join('\n') + '\n',
    'utf8',
  );

  const search = async (query) => {
    const at = posts.length;
    host.receive({ type: 'historySearch', query });
    return await waitPost(
      (m) => m.type === 'historySearchResults' && m.query === query,
      `search results for "${query}"`,
      at,
    );
  };

  // A run hit: at most three matches for one file, each snippet carries the
  // term and the indexes point at it.
  const runHits = await search('needle');
  const fixtureHits = runHits.results.filter((r) => r.file === fixtureFile);
  assert.equal(fixtureHits.length, 3, 'at most three matches per run file');
  for (const hit of fixtureHits) {
    assert.equal(hit.kind, 'run', 'the hit says it is a run record');
    assert.equal(hit.title, 'Fixture task about needles', 'the row names the task');
    assert.ok(
      hit.snippet.slice(hit.start, hit.end).toLowerCase() === 'needle',
      'the snippet carries the matched term and the indexes point at it',
    );
  }

  // The notice text is in scope: with the task and five text lines capped at
  // three, a query that only a notice contains must still find it.
  const noticeHit = await search('notice mentioning');
  assert.equal(noticeHit.results.length, 1, 'a notice is searched and returned');
  assert.equal(noticeHit.results[0].kind, 'run');
  assert.ok(
    noticeHit.results[0].snippet.includes('a notice mentioning needle once'),
    'the snippet is the notice text',
  );

  // A chat hit: the live conversation is searchable and marked current.
  const liveHit = await search('Question 3');
  const current = liveHit.results.find((r) => r.kind === 'chat' && r.current === true);
  assert.ok(current, 'the live chat is a searchable chat');
  assert.ok(
    current.snippet.slice(current.start, current.end) === 'Question 3',
    'the live chat snippet carries the term',
  );

  // A saved chat hit names its id, so the row can resume it.
  const savedHit = await search('Old answer');
  const savedRow = savedHit.results.find((r) => r.id === 'saved-1');
  assert.ok(savedRow, 'a saved chat is a search hit by message text');
  assert.equal(savedRow.title, 'Older conversation');
  assert.ok(
    savedRow.snippet.slice(savedRow.start, savedRow.end) === 'Old answer',
    'the saved chat snippet carries the term',
  );

  // Case-insensitive substring, and no match says empty rather than guessing.
  const upper = await search('NEEDLE');
  assert.ok(upper.results.length > 0, 'matching is case-insensitive');
  const none = await search('zzz-no-such-thing');
  assert.deepEqual(none.results, [], 'no match returns no rows');
  assert.equal(none.truncated, false, 'and does not claim a cap was hit');

  // The 40-result cap, and the line that admits it. Fourteen extra files at
  // three matches each would be 42 rows.
  for (let i = 0; i < 14; i += 1) {
    const rows = [
      {
        kind: 'header',
        schemaVersion: 1,
        runId: `cap-${i}`,
        startedAt: `2099-02-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
        task: `cap needle ${i}`,
        root: ROOT,
        mode: 'auto',
      },
      { type: 'text', runId: `cap-${i}`, text: `cap needle one ${i}` },
      { type: 'text', runId: `cap-${i}`, text: `cap needle two ${i}` },
    ];
    writeFileSync(
      join(runsDir, `2099-02-${String(i + 1).padStart(2, '0')}T00-00-00-000Z-cap-${i}.jsonl`),
      rows.map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    );
  }
  const capped = await search('cap needle');
  assert.equal(capped.results.length, 40, 'at most 40 results come back');
  assert.equal(capped.truncated, true, 'and the reply admits the cap was hit');

  // The newest-200 scan limit: the only hit is in file 201, so it is not seen,
  // and the reply says the scan was capped rather than pretending it is empty.
  for (let i = 0; i < 201; i += 1) {
    const rows = [
      {
        kind: 'header',
        schemaVersion: 1,
        runId: `scan-${i}`,
        startedAt: '2098-01-01T00:00:00.000Z',
        task: i === 200 ? 'deepneedle is here' : `scan filler ${i}`,
        root: ROOT,
        mode: 'auto',
      },
    ];
    writeFileSync(
      join(runsDir, `2098-01-${String(201 - i).padStart(3, '0')}T00-00-00-000Z-scan-${i}.jsonl`),
      rows.map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    );
  }
  const scanCapped = await search('deepneedle');
  assert.deepEqual(scanCapped.results, [], 'the 201st file is outside the scan');
  assert.equal(scanCapped.scanCapped, true, 'and the reply says the scan was capped');

  /* ================================================================== */
  /* 5. Resuming a saved chat restores its log and its title            */
  /* ================================================================== */
  mark = posts.length;
  host.receive({ type: 'resumeChat', id: 'saved-1' });
  const resumed = await waitPost(
    (m) => m.type === 'restore' && m.title === 'Older conversation',
    'the resumed conversation',
    mark,
  );
  assert.equal(resumed.log.length, 2, 'the saved log replaced the live one');
  assert.equal(resumed.log[0].text, 'Old question');
  assert.equal(resumed.log[1].text, 'Old answer');
  await waitState(
    (s) => chatValue(s, 'title') === 'Older conversation',
    'the resumed title persisted',
  );
  const afterResume = await waitState(
    (s) => (chatValue(s, 'log') || []).length === 2,
    'the resumed log persisted',
  );
  assert.equal(chatValue(afterResume, 'log')[0].text, 'Old question');

  /* ================================================================== */
  /* 6. A resume is refused while a run is active                       */
  /* ================================================================== */
  await setScript([
    { calls: [{ tool: 'read_file', args: { path: 'note.txt' } }], delayMs: 2_000 },
    { text: 'Finished after the resume attempt.' },
  ]);
  mark = posts.length;
  host.receive({ type: 'ask', text: 'Read note.txt slowly.' });
  // The run is `running` once preparation ends; a 2s model step keeps it live.
  await new Promise((resolve) => setTimeout(resolve, 700));
  host.receive({ type: 'resumeChat', id: 'saved-1' });
  await waitPost(
    (m) =>
      m.type === 'notice' &&
      m.text ===
        'A run is active — wait for it to finish before opening another conversation.',
    'the active-run refusal',
    mark,
  );
  await waitPost((m) => m.type === 'done', 'the slow run to finish', mark);
  assert.equal(
    posts.filter(
      (m, i) => i >= mark && m.type === 'restore' && m.title === 'Older conversation',
    ).length,
    0,
    'the refused resume did not replace the live conversation',
  );

  /* ================================================================== */
  /* 7. Closing the panel archives the conversation                     */
  /* ================================================================== */
  const beforeClose = stateFile();
  assert.equal(
    (beforeClose['plato.chatSessions'] || []).length,
    1,
    'one saved chat before the close',
  );
  const panel = host.panel();
  panel.dispose();
  // One conversation is one History item: the resume linked this tab to
  // `saved-1`, so the close updates that entry — same id, fresh time, the
  // resumed log plus the new turn — rather than adding a second row.
  const closed = await waitState(
    (s) => {
      const list = s['plato.chatSessions'] || [];
      return (
        list.length === 1 &&
        list[0].id === 'saved-1' &&
        (list[0].log || []).length > saved.log.length
      );
    },
    'the conversation archived in place on close',
    20_000,
  );
  const archived = closed['plato.chatSessions'][0];
  assert.equal(archived.id, 'saved-1', 'the resumed chat keeps its id');
  assert.equal(archived.title, 'Older conversation', 'the stored title is kept');
  assert.notEqual(archived.ts, saved.ts, 'the close moves the entry to now');
  assert.ok(!Number.isNaN(Date.parse(archived.ts)), 'the new time is a timestamp');
  assert.ok(
    archived.log.some((e) => e.k === 'msg' && e.text === 'Read note.txt slowly.'),
    'the entry holds the new turn',
  );
  assert.ok(
    archived.log.some((e) => e.k === 'msg' && e.text === 'Old question'),
    'and still holds the resumed conversation',
  );
  await settle();
  assert.equal(disposed, true, 'the panel reported disposal');

  /* ================================================================== */
  /* 8. Deleting a saved chat removes it, and History is re-sent        */
  /* ================================================================== */
  mark = posts.length;
  host.receive({ type: 'deleteChat', id: 'saved-1' });
  const historyAfterDelete = await waitPost(
    (m) => m.type === 'history' && !m.chats.some((c) => c.id === 'saved-1'),
    'History without the deleted chat',
    mark,
  );
  assert.ok(historyAfterDelete, 'the History payload no longer lists the chat');
  const afterDelete = await waitState(
    (s) => !(s['plato.chatSessions'] || []).some((x) => x.id === 'saved-1'),
    'the deleted chat is gone from storage',
  );
  assert.equal(
    (afterDelete['plato.chatSessions'] || []).length,
    0,
    'it was the only stored conversation, so the list is now empty',
  );
  // Deleting the CURRENT chat is covered by chatdelete.test.mjs: it discards
  // the live conversation rather than archiving it, so it does not belong in
  // this suite's archive-on-close story.

  /* ================================================================== */
  /* 9. The view preference toggles without a reload (D49dm)            */
  /* ================================================================== */
  mark = posts.length;
  host.receive({ type: 'set-hide-before-summary', value: false });
  const prefOff = await waitPost(
    (m) => m.type === 'chat-prefs' && m.hideBeforeSummary === false,
    'the toggled preference',
    mark,
  );
  assert.equal(prefOff.hideBeforeSummary, false);
  const settingsNow = JSON.parse(
    readFileSync(join(STATE, 'settings.json'), 'utf8'),
  );
  assert.equal(
    settingsNow['plato.chat.hideBeforeSummary'],
    false,
    'the toggle is written to the setting, and only to the setting',
  );

  console.log('PASS M3b checkpoint 2b history, resume, title and folding');
  console.log(`  posts: ${posts.length}`);
  console.log(`  runs: ${join(STATE, 'workspace-state.json')}`);
} catch (error) {
  failure = error;
} finally {
  stub.kill('SIGTERM');
}

if (failure !== null) {
  console.error('FAIL M3b checkpoint 2b history, resume, title and folding');
  console.error(failure instanceof Error ? failure.stack : failure);
  console.error(
    'last posts: ' +
      JSON.stringify(
        posts.slice(-14).map((p) => ({
          type: p?.type,
          text: typeof p?.text === 'object' ? p.text : p?.text,
        })),
      ),
  );
  console.error(`stub stderr: ${stubStderr}`);
  process.exitCode = 1;
}
