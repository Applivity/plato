/**
 * 2026-12-18: the context ring and its popover across a conversation's life.
 *
 * Real DOM cases:
 *   - a restore carries the snapshot, so a reopened chat keeps its ring and
 *     the popover's exact wording;
 *   - a context event that omits lastInputTokens keeps the last request on
 *     screen; context-compacted keeps it too; an explicit null clears it;
 *   - a model change re-sizes the ring from the new window, and an unknown
 *     window goes back to "?";
 *   - New Chat / restore without a snapshot clears to the initial unknown
 *     state; a restore snapshot lacking lastInputTokens clears that row too;
 *   - a fold restore shows the smaller total while keeping the last request.
 */
import { check, page, finish, checkPageClean, S } from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const ring = (p) => p.evaluate(() => {
  const r = document.getElementById('contextRing');
  const txt = (id) => document.getElementById(id).textContent;
  return {
    label: r.querySelector('.label').textContent,
    unknown: r.classList.contains('unknown'),
    warn: r.classList.contains('warn'),
    crit: r.classList.contains('crit'),
    total: txt('ctxb-total'),
    system: txt('ctxb-system'),
    user: txt('ctxb-user'),
    assistant: txt('ctxb-assistant'),
    tool: txt('ctxb-tool'),
    max: txt('ctxb-max'),
    last: txt('ctxb-last'),
    note: txt('ctxb-note'),
    nextNote: txt('ctxb-next-note'),
  };
});

const snap = (over = {}) => ({
  maxContext: 200000,
  total: 50000,
  system: 1000,
  user: 20000,
  assistant: 10000,
  tool: 19000,
  lastInputTokens: 48000,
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

/* 1. restore snapshot + wording */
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
  check('a restored snapshot draws its percentage', r.label === '25%' && !r.unknown, r);
  check(
    'the popover shows total, max and last request',
    r.total === '50.0k' && r.max === '200.0k' && r.last === '48.0k',
    r,
  );
  check(
    'the breakdown buckets are shown',
    r.system === '1.0k' &&
      r.user === '20.0k' &&
      r.assistant === '10.0k' &&
      r.tool === '19.0k',
    r,
  );
  check(
    'the note says the ring is for the next request',
    r.note === 'estimate, ~4 chars/token · the ring is for the next request',
    r.note,
  );
  check(
    'a plain note explains why the figure can drop after a turn',
    r.nextNote ===
      'Earlier tool output is summarised between runs, so a drop after a turn is expected.',
    r.nextNote,
  );
  checkPageClean(p, 'restore snapshot');
  await p.close();
}

/* 2. last-request retention and explicit clearing */
{
  const p = await page(900, S({ open: false }));
  await post(p, { type: 'context', ...snap() });
  await p.waitForTimeout(80);
  await post(p, {
    type: 'context',
    maxContext: 200000,
    total: 60000,
    system: 1000,
    user: 30000,
    assistant: 10000,
    tool: 19000,
    // lastInputTokens omitted: same-conversation event keeps the figure
  });
  await p.waitForTimeout(80);
  let r = await ring(p);
  check('a context event with no lastInputTokens updates the ring', r.label === '30%', r);
  check(
    'and keeps the previous last-request figure on screen',
    r.last === '48.0k',
    r,
  );

  await post(p, {
    type: 'context-compacted',
    afterTokens: 12000,
    beforeTokens: 60000,
    summaryTokens: 800,
    keptMessages: 2,
  });
  await p.waitForTimeout(80);
  r = await ring(p);
  check(
    'context-compacted lowers the total and keeps the last request',
    r.label === '6%' && r.last === '48.0k',
    r,
  );

  await post(p, {
    type: 'context',
    maxContext: 200000,
    total: 20000,
    system: 1000,
    user: 9000,
    assistant: 5000,
    tool: 5000,
    lastInputTokens: 21000,
  });
  await p.waitForTimeout(80);
  r = await ring(p);
  check('a new measured last request replaces the old one', r.last === '21.0k', r);

  await post(p, {
    type: 'context',
    maxContext: 200000,
    total: 0,
    system: 0,
    user: 0,
    assistant: 0,
    tool: 0,
    lastInputTokens: null,
  });
  await p.waitForTimeout(80);
  r = await ring(p);
  check(
    'an explicit null clears the last request and shows 0%',
    r.last === '--' && r.label === '0%',
    r,
  );
  checkPageClean(p, 'last-request retention');
  await p.close();
}

/* 3. model change re-sizes the ring */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [],
    hasConnections: true,
    model: 'm1',
    context: snap(),
  });
  await post(p, models(ITEMS, 'm1'));
  await p.waitForTimeout(120);
  let r = await ring(p);
  check('the restored model keeps the 25% ring', r.label === '25%', r);

  await post(p, models(ITEMS, 'm2'));
  await p.waitForTimeout(120);
  r = await ring(p);
  check(
    'switching to a 100k model re-sizes the ring to 50%',
    r.label === '50%' && r.max === '100.0k',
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
  checkPageClean(p, 'model change');
  await p.close();
}

/* 4. New Chat / restore without a snapshot / restore with no last request */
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

  // A restore without a context snapshot (empty fresh chat).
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
    'restore with no snapshot clears the ring to unknown',
    r.unknown === true && r.label === '?' && r.total === '--' && r.last === '--',
    r,
  );
  check(
    'and clears max as well as the last request',
    r.max === '--' && r.system === '--' && r.tool === '--',
    r,
  );

  // A restore snapshot that has no lastInputTokens clears the previous number.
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
      system: 1000,
      user: 4000,
      assistant: 3000,
      tool: 2000,
    },
  });
  await p.waitForTimeout(100);
  r = await ring(p);
  check(
    'a restore snapshot without lastInputTokens clears the last request',
    r.label === '5%' && r.last === '--',
    r,
  );

  // The host's explicit clear (legacy chat with messages but no snapshot).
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

/* 5. a fold restore lowers the total and keeps the last request */
{
  const p = await page(900, S({ open: false }));
  await post(p, {
    type: 'restore',
    log: [
      { k: 'msg', cls: 'you', who: 'You', text: 'First question.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'First answer.' },
    ],
    hasConnections: true,
    model: 'm1',
    context: snap(),
  });
  await p.waitForTimeout(100);
  let r = await ring(p);
  check('before the fold the ring is 25%', r.label === '25%', r);

  await post(p, {
    type: 'restore',
    log: [
      { k: 'compact', text: 'Short summary.' },
      { k: 'msg', cls: 'you', who: 'You', text: 'First question.' },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'First answer.' },
    ],
    hasConnections: true,
    model: 'm1',
    context: snap({ total: 12000, system: 0, user: 5000, assistant: 5000, tool: 2000 }),
  });
  await p.waitForTimeout(100);
  r = await ring(p);
  check(
    'a fold restore shows the smaller total on the ring',
    r.label === '6%' && r.total === '12.0k',
    r,
  );
  check(
    'and keeps the last-request figure',
    r.last === '48.0k',
    r,
  );
  checkPageClean(p, 'fold restore');
  await p.close();
}

await finish('context');
