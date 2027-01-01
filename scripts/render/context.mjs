/**
 * 2026-12-19: the retained context ring and its popover across a
 * conversation's life.
 *
 * Real DOM cases:
 *   - a restore carries the retained breakdown; the popover shows next
 *     message, base prompt, tool definitions, tool results, summary (hidden
 *     when zero), your messages, Plato’s replies, then a hairline, then
 *     context window and last request (actual). D49km: the estimate note
 *     is gone, and the second note is live-only — while a run is in progress
 *     it says "This run is using N% of the window · Plato compacts at 80%",
 *     and it is hidden when idle;
 *   - a context event that omits lastInputTokens keeps the last request;
 *     an explicit null clears it;
 *   - D49km: the 36px ring's percentage is readable and never overflows the
 *     inner circle — "4%", "44%", "100%" (.long), "?" and "--" measured;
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
  const label = r.querySelector('.label');
  const track = r.querySelector('.track');
  const box = label.getBBox();
  const stroke = parseFloat(getComputedStyle(track).strokeWidth);
  const radius = Number(track.getAttribute('r'));
  const cx = Number(label.getAttribute('x'));
  const cy = Number(label.getAttribute('y'));
  const dx = Math.max(Math.abs(box.x - cx), Math.abs(box.x + box.width - cx));
  const dy = Math.max(Math.abs(box.y - cy), Math.abs(box.y + box.height - cy));
  const rr = r.getBoundingClientRect();
  return {
    label: label.textContent,
    labelLong: label.classList.contains('long'),
    labelFont: parseFloat(getComputedStyle(label).fontSize),
    labelBox: { w: Math.round(box.width * 10) / 10, h: Math.round(box.height * 10) / 10 },
    innerRadius: Math.round((radius - stroke / 2) * 100) / 100,
    // distance from the ring centre to the farthest corner of the label box
    corner: Math.round(Math.sqrt(dx * dx + dy * dy) * 100) / 100,
    ringSize: { w: Math.round(rr.width), h: Math.round(rr.height) },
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
    hasEstimateNote: document.getElementById('ctxb-note') !== null,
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
    'the popover shows next message, context window and last request (actual)',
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
    'D49km: the cryptic estimate note is removed outright',
    r.hasEstimateNote === false
      && !(await p.evaluate(() => document.body.innerText)).includes('estimate, ~4 chars/token'),
    r.hasEstimateNote,
  );
  check(
    'an idle conversation hides the live-only note (even with a last-run peak)',
    r.nextNoteHidden === true && r.nextNote === '',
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
    'while running the note says how much of the window this run is using',
    r.nextNote === 'This run is using 30% of the window · Plato compacts at 80%' && !r.nextNoteHidden,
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
    r.nextNote === 'This run is using 35% of the window · Plato compacts at 80%',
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
  check('idle: the live-only note stays hidden', r.nextNoteHidden === true, r);

  // A live run fills the window: the note appears and re-sizes with the model.
  await post(p, { type: 'context', ...snap({ peak: 100000, running: true }) });
  await p.waitForTimeout(100);
  r = await ring(p);
  check('running: the live line uses the model window',
    r.nextNote === 'This run is using 50% of the window · Plato compacts at 80%' && !r.nextNoteHidden,
    r);

  await post(p, models(ITEMS, 'm2'));
  await p.waitForTimeout(120);
  r = await ring(p);
  check(
    'switching to a 100k model re-sizes the ring to 50%',
    r.label === '50%' && r.max === '100.0k' && r.labelLong === false,
    r,
  );
  check(
    'the live line re-sizes too',
    r.nextNote === 'This run is using 100% of the window · Plato compacts at 80%',
    r.nextNote,
  );

  await post(p, models(ITEMS, 'm3'));
  await p.waitForTimeout(120);
  r = await ring(p);
  check(
    'switching to a model with no advertised window shows unknown',
    r.unknown === true && r.label === '?' && r.max === '--' && r.labelLong === false,
    r,
  );
  check(
    'retained total stays a number while the window is unknown, and the live line hides',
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
    'idle after a fold: the live-only note stays hidden',
    r.nextNoteHidden === true && r.nextNote === '',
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

/* 7. D49km: the ring percentage is readable and never overflows the inner circle */
{
  // The initial markup state shows "--" before any context arrives.
  {
    const p = await page(900, S({ open: false }));
    await p.waitForTimeout(80);
    const r = await ring(p);
    check('the ring is the enlarged 36px box', r.ringSize.w === 36 && r.ringSize.h === 36, r.ringSize);
    check('"--" fits inside the inner circle',
      r.label === '--' && !r.labelLong && r.corner <= r.innerRadius,
      { label: r.label, corner: r.corner, inner: r.innerRadius });
    checkPageClean(p, 'ring initial');
    await p.close();
  }
  const p = await page(900, S({ open: false }));
  const cases = [];
  // 4% — a one-digit value at the normal size.
  await post(p, { type: 'context', ...snap({ total: 8000, maxContext: 200000, running: false }) });
  await p.waitForTimeout(80);
  cases.push({ want: '4%', ...(await ring(p)) });
  // 44% — two digits at the normal size.
  await post(p, { type: 'context', ...snap({ total: 88000, maxContext: 200000, running: false }) });
  await p.waitForTimeout(80);
  cases.push({ want: '44%', ...(await ring(p)) });
  // 100% — four characters, the .long size.
  await post(p, { type: 'context', ...snap({ total: 200000, maxContext: 200000, running: false }) });
  await p.waitForTimeout(80);
  cases.push({ want: '100%', ...(await ring(p)) });
  // ? — the unknown state.
  await post(p, { type: 'context', clear: true });
  await p.waitForTimeout(80);
  cases.push({ want: '?', ...(await ring(p)) });

  const four = cases.find((c) => c.want === '4%');
  const two = cases.find((c) => c.want === '44%');
  const three = cases.find((c) => c.want === '100%');
  const q = cases.find((c) => c.want === '?');
  check('the ring is 36px and one- and two-digit percentages are set at 11px',
    four.ringSize.w === 36 && four.label === '4%' && two.label === '44%'
      && four.labelFont === 11 && two.labelFont === 11 && !four.labelLong && !two.labelLong,
    { four: { label: four.label, font: four.labelFont }, two: { label: two.label, font: two.labelFont } });
  check('"100%" takes the .long size (9px) so four characters fit',
    three.label === '100%' && three.labelLong === true && three.labelFont === 9,
    { label: three.label, long: three.labelLong, font: three.labelFont });
  check('"?" is the unknown label at the normal size',
    q.label === '?' && q.unknown === true && !q.labelLong, q);
  for (const c of cases) {
    check(`"${c.want}" fits inside the inner circle (${c.innerRadius}px radius)`,
      c.corner <= c.innerRadius,
      { label: c.want, corner: c.corner, innerRadius: c.innerRadius,
        box: c.labelBox, font: c.labelFont });
    check(`"${c.want}" label box is narrower than the inner diameter`,
      c.labelBox.w <= 2 * c.innerRadius,
      { label: c.want, w: c.labelBox.w, innerDiameter: 2 * c.innerRadius });
  }
  console.log('  ring label measurements (inner radius ' + four.innerRadius + 'px): '
    + cases.map((c) => `${c.want} → ${c.labelBox.w}×${c.labelBox.h}px corner ${c.corner}/${c.innerRadius} @${c.labelFont}px`).join('; '));
  checkPageClean(p, 'ring label fit');
  await p.close();
}

/* 9. D49ld: plain labels, and one hairline between the summed rows and the
      two limits (context window, last request (actual)). */
{
  const p = await page(900, S({ open: false }));
  await p.waitForTimeout(80);
  // Pin the panel so the rows and the hairline are laid out and measurable.
  await p.evaluate(() => {
    document.querySelector('.ring-wrap').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await p.waitForTimeout(120);
  const r = await p.evaluate(() => {
    const b = document.getElementById('contextBreakdown');
    const seq = [];
    let sepCount = 0;
    let sepStyle = null;
    for (const k of b.children) {
      if (k.id === 'ctxb-next-note' || k.id === 'ctxb-compaction') break;
      if (k.classList.contains('ctxsep')) {
        sepCount++;
        const cs = getComputedStyle(k);
        const rect = k.getBoundingClientRect();
        sepStyle = { height: rect.height, bg: cs.backgroundColor, margin: cs.marginTop + ' ' + cs.marginBottom };
        seq.push({ kind: 'sep' });
      } else if (k.classList.contains('row')) {
        seq.push({
          kind: 'row',
          label: (k.querySelector('.lbl') || {}).textContent || '',
          id: (k.querySelector('.val') || {}).id || '',
        });
      }
    }
    return { seq, sepCount, sepStyle };
  });
  const want = [
    ['row', 'next message', 'ctxb-total'],
    ['row', 'base prompt', 'ctxb-base'],
    ['row', 'tool definitions', 'ctxb-tooldefs'],
    ['row', 'tool results', 'ctxb-receipts'],
    ['row', 'summary', 'ctxb-summary'],
    ['row', 'your messages', 'ctxb-user'],
    ['row', 'Plato’s replies', 'ctxb-assistant'],
    ['sep', '', ''],
    ['row', 'context window', 'ctxb-max'],
    ['row', 'last request (actual)', 'ctxb-last'],
  ];
  const got = r.seq.map((x) => [x.kind, x.label || '', x.id || '']);
  check('the Context block rows read the plain new labels in order',
    JSON.stringify(got) === JSON.stringify(want), got);
  check('one hairline separates Plato’s replies from context window',
    r.sepCount === 1 && got[7][0] === 'sep' && got[8][1] === 'context window', r);
  check('there is no divider between context window and last request (actual)',
    got[8][0] === 'row' && got[9][0] === 'row' && got[9][1] === 'last request (actual)', got);
  check('the hairline is a 1px line',
    r.sepStyle && r.sepStyle.height === 1 && r.sepStyle.bg !== 'rgba(0, 0, 0, 0)', r.sepStyle);
  const oldWords = await p.evaluate(() => {
    const t = document.getElementById('contextBreakdown').innerText;
    return ['retained', 'receipts + excerpts', 'assistant', 'max', 'last request\n']
      .filter((w) => new RegExp('(^|\\n)' + w.replace(/[+]/g, '\\+') + '($|\\n|\\s)', 'm').test(t));
  });
  check('none of the old labels remain', oldWords.length === 0, oldWords);
  checkPageClean(p, 'context labels');
  await p.close();
}

/* 8. D49kz: the Compact button in the pinned popover carries a visible word
      beside the icon, keeps its native title, and has no custom bubble. */
{
  const p = await page(900, S({ open: false }));
  await p.waitForTimeout(80);
  // Open the pinned panel so the compaction controls are on screen.
  await p.evaluate(() => {
    const ringWrap = document.querySelector('.ring-wrap');
    ringWrap.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await p.waitForTimeout(120);
  const btn = await p.evaluate(() => {
    const b = document.getElementById('ctxb-cnow');
    if (!b) return null;
    const style = getComputedStyle(b);
    // Hover the button: nothing custom may appear.
    b.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    b.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
    const bubble = document.getElementById('ctxb-tt');
    b.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    return {
      text: b.textContent.trim(),
      hasSvg: !!b.querySelector('svg'),
      title: b.getAttribute('title'),
      aria: b.getAttribute('aria-label'),
      bubble: bubble !== null,
      htmlHasTt: document.documentElement.innerHTML.includes('ctxb-tt'),
      width: b.getBoundingClientRect().width,
      height: b.getBoundingClientRect().height,
      display: style.display,
      visible: b.offsetParent !== null,
    };
  });
  check('the Compact button is drawn in the pinned popover',
    btn !== null && btn.visible === true && btn.display.includes('flex'), btn);
  check('it shows the word Compact beside the icon',
    btn && btn.hasSvg === true && btn.text === 'Compact', btn);
  check('it keeps the native title and aria-label',
    btn && btn.title === 'Compact now' && btn.aria === 'Compact now', btn);
  check('the custom tooltip element and class are gone',
    btn && btn.bubble === false && btn.htmlHasTt === false, btn);
  check('the wider button still fits its row',
    btn && btn.height === 24 && btn.width >= 56 && btn.width <= 120, btn);
  // The click still asks the host to compact.
  await p.evaluate(() => window.__posted.length = 0);
  await p.evaluate(() => document.getElementById('ctxb-cnow').click());
  await p.waitForTimeout(80);
  const posted = await p.evaluate(() => window.__posted.slice());
  check('clicking Compact still posts request-compact',
    posted.some((m) => m.type === 'request-compact'), posted);
  checkPageClean(p, 'compact button');
  await p.close();
}

await finish('context');
