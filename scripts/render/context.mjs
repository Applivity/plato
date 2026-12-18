/**
 * 2026-12-19: the retained context ring and its popover across a
 * conversation's life.
 *
 * Real DOM cases:
 *   - a restore carries the retained breakdown; the popover shows retained,
 *     base prompt, tool definitions, receipts + excerpts, summary (hidden when
 *     zero), user, assistant, max and last request, the new next-message note
 *     and the last-run peak line;
 *   - a context event that omits lastInputTokens keeps the last request;
 *     a running context says "This run reached ...", an idle one "Last run
 *     reached ...", and an explicit null clears it;
 *   - context-compacted's live afterTokens NEVER drives the ring;
 *   - a model change re-sizes the ring from the new window; an unknown window
 *     goes back to "?" while the retained total stays a number;
 *   - New Chat / restore without context clears to the unknown state;
 *   - a tool row carrying an excerpt renders its digest only, never the excerpt;
 *   - a fold restore shows the smaller total while keeping the last request.
 */
import { check, page, finish, checkPageClean, S } from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const ring = (p) => p.evaluate(() => {
  const r = document.getElementById('contextRing');
  const txt = (id) => document.getElementById(id).textContent;
  const note = document.getElementById('ctxb-next-note');
  const summaryRow = document.getElementById('ctxb-summary-row');
  return {
    label: r.querySelector('.label').textContent,
    unknown: r.classList.contains('unknown'),
    warn: r.classList.contains('warn'),
    crit: r.classList.contains('crit'),
    total: txt('ctxb-total'),
    base: txt('ctxb-base'),
    tooldefs: txt('ctxb-tooldefs'),
    receipts: txt('ctxb-receipts'),
    summary: txt('ctxb-summary'),
    user: txt('ctxb-user'),
    assistant: txt('ctxb-assistant'),
    max: txt('ctxb-max'),
    last: txt('ctxb-last'),
    note: txt('ctxb-note'),
    nextNote: note.textContent,
    nextNoteHidden: note.hidden,
    summaryHidden: summaryRow.hidden,
  };
});

const snap = (over = {}) => ({
  maxContext: 200000,
  total: 50000,
  overhead: 4365,
  basePrompt: 2205,
  toolDefs: 2160,
  receipts: 20000,
  summary: 1000,
  user: 15000,
  assistant: 9635,
  threshold: 0.8,
  lastInputTokens: 48000,
  peak: 90000,
  running: false,
  ...over,
});

const models = (items, effectiveModel) => ({
  type: 'models',
  items,
  effectiveModel,
  compaction: { mode: 'auto', threshold: 0.8 },
  hasConnections: true,
});

const ITEMS = [
  { value: 'm1', label: 'Model One', maxContext: 200000 },
  { value: 'm2', label: 'Model Two', maxContext: 100000 },
  { value: 'm3', label: 'Model Three', maxContext: null },
];

/* 1. restore snapshot + retained breakdown + wording */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    title: 'Context check',
    context: snap(),
  });
  await p.waitForTimeout(120);
  const r = await ring(p);
  check('a restored snapshot draws its retained percentage', r.label === '25%' && !r.unknown, r);
  check(
    'the popover shows retained, max and last request',
    r.total === '50.0k' && r.max === '200.0k' && r.last === '48.0k',
    r,
  );
  check(
    'the meaningful breakdown is shown',
    r.base === '2.2k' &&
      r.tooldefs === '2.2k' &&
      r.receipts === '20.0k' &&
      r.summary === '1.0k' &&
      r.user === '15.0k' &&
      r.assistant === '9.6k',
    r,
  );
  check('the summary row is visible when a summary exists', r.summaryHidden === false, r);
  check(
    'the note says the ring is what the next message carries and bulk output is re-read',
    r.note ===
      'estimate, ~4 chars/token · the ring is what the next message carries; bulk tool output is re-read when needed',
    r.note,
  );
  check(
    'the old drop-after-a-turn note is gone',
    !r.note.includes('Earlier tool output is summarised'),
    r.note,
  );
  check(
    'an idle conversation says how far the last run reached',
    r.nextNote === 'Last run reached 45% · compacts at 80%' && !r.nextNoteHidden,
    r,
  );
  checkPageClean(p, 'restore snapshot');
  await p.close();
}

/* 2. running peak line, last-request retention, live compact event ignored */
{
  const p = await page(900, S({ open: false }));
  await post(p, { type: 'context', ...snap() });
  await p.waitForTimeout(80);
  await post(p, {
    type: 'context',
    ...snap({
      total: 60000,
      peak: 60000,
      running: true,
      summary: 0,
      lastInputTokens: undefined,
    }),
  });
  // Remove lastInputTokens to model an event that omits it.
  await p.waitForTimeout(80);
  let r = await ring(p);
  check('a running context grows the ring', r.label === '30%', r);
  check(
    'a context event with no lastInputTokens keeps the previous last request',
    r.last === '48.0k',
    r,
  );
  check(
    'while running the note says this run reached a percentage',
    r.nextNote === 'This run reached 30% · compacts at 80%' && !r.nextNoteHidden,
    r,
  );
  check('a zero summary hides the summary row', r.summaryHidden === true, r);

  await post(p, {
    type: 'context-compacted',
    beforeTokens: 60000,
    afterTokens: 12000,
    summaryTokens: 800,
    keptMessages: 2,
  });
  await p.waitForTimeout(80);
  r = await ring(p);
  check(
    'context-compacted afterTokens never drives the retained ring',
    r.label === '30%' && r.total === '60.0k' && r.last === '48.0k',
    r,
  );

  await post(p, {
    type: 'context',
    ...snap({
      maxContext: 200000,
      total: 32000,
      peak: 70000,
      running: true,
      lastInputTokens: 21000,
      summary: 1000,
    }),
  });
  await p.waitForTimeout(80);
  r = await ring(p);
  check(
    'the host-followed retained context updates the ring and keeps the last request',
    r.label === '16%' && r.total === '32.0k' && r.last === '21.0k',
    r,
  );
  check(
    'the running peak line updates separately',
    r.nextNote === 'This run reached 35% · compacts at 80%',
    r,
  );

  await post(p, {
    type: 'context',
    ...snap({
      total: 0,
      overhead: 0,
      basePrompt: 0,
      toolDefs: 0,
      receipts: 0,
      summary: 0,
      user: 0,
      assistant: 0,
      lastInputTokens: null,
      peak: null,
      running: false,
    }),
  });
  await p.waitForTimeout(80);
  r = await ring(p);
  check(
    'an explicit null clears the last request and the empty chat shows 0%',
    r.last === '--' && r.label === '0%' && r.total === '0',
    r,
  );
  check('no peak means no peak line', r.nextNoteHidden === true, r);
  checkPageClean(p, 'running and compaction');
  await p.close();
}

/* 3. model change re-sizes the ring; unknown window is the only ? */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    context: snap({ peak: 100000 }),
  });
  await post(p, models(ITEMS, 'm1'));
  await p.waitForTimeout(120);
  let r = await ring(p);
  check('the restored model keeps the 25% ring', r.label === '25%', r);
  check('the last-run peak uses its window', r.nextNote === 'Last run reached 50% · compacts at 80%', r);

  await post(p, models(ITEMS, 'm2'));
  await p.waitForTimeout(120);
  r = await ring(p);
  check(
    'switching to a 100k model re-sizes the ring to 50%',
    r.label === '50%' && r.max === '100.0k',
    r,
  );
  check(
    'the peak line re-sizes too',
    r.nextNote === 'Last run reached 100% · compacts at 80%',
    r,
  );

  await post(p, models(ITEMS, 'm3'));
  await p.waitForTimeout(120);
  r = await ring(p);
  check(
    'switching to a model with no advertised window shows unknown',
    r.unknown === true && r.label === '?' && r.max === '--',
    r,
  );
  check(
    'retained total stays a number while the window is unknown',
    r.total === '50.0k' && r.nextNoteHidden === true,
    r,
  );
  checkPageClean(p, 'model change');
  await p.close();
}

/* 4. New Chat / restore without context / restore clears missing fields */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    context: snap(),
  });
  await p.waitForTimeout(100);
  let r = await ring(p);
  check('snapshot loaded before the clear cases', r.label === '25%', r);

  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    title: '',
  });
  await p.waitForTimeout(120);
  r = await ring(p);
  check(
    'restore with no context clears the ring to unknown and all rows to --',
    r.unknown === true &&
      r.label === '?' &&
      r.total === '--' &&
      r.base === '--' &&
      r.tooldefs === '--' &&
      r.receipts === '--' &&
      r.user === '--' &&
      r.assistant === '--' &&
      r.max === '--' &&
      r.last === '--',
    r,
  );
  check(
    'and hides the summary row and peak line',
    r.summaryHidden === true && r.nextNoteHidden === true,
    r,
  );

  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    context: snap(),
  });
  await p.waitForTimeout(100);
  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    context: {
      maxContext: 200000,
      total: 10000,
      overhead: 4365,
      basePrompt: 2205,
      toolDefs: 2160,
      receipts: 2000,
      summary: 0,
      user: 2000,
      assistant: 1635,
    },
  });
  await p.waitForTimeout(100);
  r = await ring(p);
  check(
    'a restore without lastInputTokens or peak clears both',
    r.label === '5%' && r.last === '--' && r.nextNoteHidden === true,
    r,
  );

  await post(p, { type: 'context', clear: true });
  await p.waitForTimeout(100);
  r = await ring(p);
  check(
    'an explicit context clear returns to the unknown state',
    r.unknown === true && r.label === '?' && r.total === '--' && r.last === '--',
    r,
  );
  checkPageClean(p, 'new chat and clears');
  await p.close();
}

/* 5. tool excerpt never shown; fold restore lowers total and keeps last request */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [
      {
        k: 'tool',
        tool: 'read_file',
        phase: 'done',
        ok: true,
        digest: 'read_file src/a.ts',
        callId: 'c1',
        excerpt: 'SECRET_EXCERPT_TEXT',
      },
      { k: 'msg', cls: 'you', who: 'You', text: 'First question.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'First answer.' },
    ],
    hasConnections: true,
    model: 'm1',
    context: snap(),
  });
  await p.waitForTimeout(100);
  const bodyText = await p.evaluate(() => document.body.innerText);
  check('a tool row is rendered without its excerpt', !bodyText.includes('SECRET_EXCERPT_TEXT'));

  await post(p, {
    type: 'restore',
    log: [
      { k: 'compact', text: 'Short summary.' },
      { k: 'msg', cls: 'you', who: 'You', text: 'First question.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'First answer.' },
    ],
    hasConnections: true,
    model: 'm1',
    context: snap({
      total: 12000,
      receipts: 2000,
      user: 5000,
      assistant: 635,
      summary: 0,
      peak: 60000,
    }),
  });
  await p.waitForTimeout(100);
  let r = await ring(p);
  check(
    'a fold restore shows the smaller total on the ring',
    r.label === '6%' && r.total === '12.0k',
    r,
  );
  check('and keeps the last-request figure', r.last === '48.0k', r);
  check(
    'the post-fold idle peak line says last run',
    r.nextNote === 'Last run reached 30% · compacts at 80%',
    r,
  );
  checkPageClean(p, 'tool excerpt and fold restore');
  await p.close();
}

/* 6. a trim note surfaces retained-memory loss */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [
      {
        k: 'trim',
        dropped: 1,
        lostSummary: false,
        lostRetained: true,
        tools: 1,
        messages: 0,
      },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Still here.' },
    ],
    hasConnections: true,
    model: 'm1',
    context: snap(),
  });
  await p.waitForTimeout(120);
  const bodyText = await p.evaluate(() => document.body.innerText);
  check(
    'a trim that lost retained rows says the next message lost part of the conversation',
    bodyText.includes(
      'removed part of the conversation the next message would have carried',
    ),
    bodyText.slice(0, 400),
  );
  checkPageClean(p, 'trim retained loss');
  await p.close();
}

await finish('context');
