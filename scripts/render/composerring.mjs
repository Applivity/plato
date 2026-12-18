/**
 * 2026-12-18: the composer's scrollbar, ring and capped auto-grow.
 *
 * A long draft scrolls inside #q. The #q scrollbar is a deterministic 8px lane
 * and the ring sits left of it with the text clear of both, at the normal
 * composer size and in the short-pane rule (max-height: 300px). The box starts
 * at its rows="3" height, grows with typed, pasted, deleted and restored text,
 * stops at the CSS cap (about 13 lines, or less in a short pane), and then
 * scrolls.
 *
 * Real DOM checks:
 *   - empty box is 3 lines; typed 10 lines grows by about 7 lines;
 *   - a pasted 100-line block stops at the cap (275px at 800/600px, less at
 *     short viewports) with an 8px scrollbar and does not auto-grow further;
 *   - ring, scrollbar and text content do not intersect; the ring stays at the
 *     top-right and clickable (pins its panel);
 *   - deleting back to one line returns to 3 lines;
 *   - a programmatic send clear and a refused-draft restore refit the box;
 *   - cap is viewport-aware at 800/600/460/307px, the log stays pinned when it
 *     was at the bottom, and the controls stay in view;
 *   - at 300px the box stays 36px fixed (and 52px with the park hint), never
 *     grows with long text, and returns to the cap when the pane is taller.
 */
import { check, page, finish, checkPageClean, S } from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const lines = (n) => Array.from({ length: n }, (_, i) =>
  'Line ' + (i + 1) + ': the draft keeps going so the composer must scroll.')
  .join('\n');
const LONG = lines(100);
const SELECT_ALL = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
const PASTE = process.platform === 'darwin' ? 'Meta+V' : 'Control+V';

const SNAP = {
  maxContext: 200000,
  total: 50000,
  system: 1000,
  user: 20000,
  assistant: 10000,
  tool: 19000,
  lastInputTokens: 48000,
};

const LOG = Array.from({ length: 12 }, (_, i) => ({
  k: 'msg',
  cls: i % 2 ? 'bot' : 'you',
  who: i % 2 ? 'Plato' : 'You',
  text: 'Conversation entry ' + (i + 1) + ' ' + 'detail '.repeat(24),
}));

const measure = (p) => p.evaluate(() => {
  const q = document.getElementById('q');
  const log = document.getElementById('log');
  const wrap = document.querySelector('.textarea-wrap');
  const ringWrap = document.querySelector('.ring-wrap');
  const footer = document.querySelector('footer');
  const bar = document.querySelector('.composer-bar');
  const qr = q.getBoundingClientRect();
  const wr = wrap.getBoundingClientRect();
  const rr = ringWrap.getBoundingClientRect();
  const fr = footer.getBoundingClientRect();
  const br = bar.getBoundingClientRect();
  const lr = log.getBoundingClientRect();
  const cs = getComputedStyle(q);
  const bL = parseFloat(cs.borderLeftWidth);
  const bR = parseFloat(cs.borderRightWidth);
  const bT = parseFloat(cs.borderTopWidth);
  const bB = parseFloat(cs.borderBottomWidth);
  const pL = parseFloat(cs.paddingLeft);
  const pR = parseFloat(cs.paddingRight);
  const pT = parseFloat(cs.paddingTop);
  const pB = parseFloat(cs.paddingBottom);
  const lh = parseFloat(cs.lineHeight);
  // clientWidth excludes the scrollbar and the borders; the remaining strip
  // on the right is the scrollbar lane.
  const sbW = q.offsetWidth - q.clientWidth - bL - bR;
  const sb = {
    left: qr.right - bR - sbW,
    right: qr.right - bR,
    top: qr.top + bT,
    bottom: qr.bottom - bB,
    width: sbW,
  };
  const content = {
    left: qr.left + bL + pL,
    right: qr.left + bL + q.clientWidth - pR,
    top: qr.top + bT + pT,
    bottom: qr.bottom - bB - pB,
  };
  const overlap = (a, b) => a.left < b.right && b.left < a.right
    && a.top < b.bottom && b.top < a.bottom;
  const cx = rr.left + rr.width / 2;
  const cy = rr.top + rr.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  return {
    q: { left: qr.left, top: qr.top, right: qr.right, bottom: qr.bottom,
         width: qr.width, height: qr.height },
    wrap: { left: wr.left, top: wr.top, right: wr.right, bottom: wr.bottom },
    ring: { left: rr.left, top: rr.top, right: rr.right, bottom: rr.bottom,
            width: rr.width, height: rr.height },
    sb,
    content,
    lineHeight: lh,
    box3: 3 * lh + pT + pB + bT + bB,
    box10: 10 * lh + pT + pB + bT + bB,
    cap: parseFloat(cs.maxHeight),
    styleHeight: q.style.height,
    value: q.value,
    valueLines: q.value === '' ? 0 : q.value.split('\n').length,
    overflow: q.scrollHeight > q.clientHeight,
    ringHitsScrollbar: sbW > 0 && overlap(rr, sb),
    ringHitsContent: overlap(rr, content),
    sbHitsContent: sbW > 0 && overlap(sb, content),
    hitInsideRing: !!(hit && hit.closest && hit.closest('.ring-wrap')),
    center: { x: cx, y: cy },
    pinned: ringWrap.classList.contains('pinned'),
    panelShown: getComputedStyle(document.getElementById('contextBreakdown')).display !== 'none',
    logGeometry: {
      height: lr.height,
      gap: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight),
      scrollable: log.scrollHeight > log.clientHeight,
    },
    footerBottom: fr.bottom,
    barBottom: br.bottom,
    innerHeight: window.innerHeight,
  };
});

async function openScene(width, height, withMessages) {
  const p = await page(width, S({ open: false }));
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.setViewportSize({ width, height });
  await p.waitForTimeout(200);
  await post(p, {
    type: 'restore',
    log: withMessages ? LOG : [],
    hasConnections: true,
    model: 'm1',
    title: 'Composer check',
    context: SNAP,
  });
  await p.waitForTimeout(140);
  if (withMessages) {
    await p.evaluate(() => {
      const log = document.getElementById('log');
      log.scrollTop = log.scrollHeight;
    });
    await p.waitForTimeout(80);
  }
  return p;
}

function assertLanes(tag, m) {
  check(tag + ': the text content box is clear of the scrollbar',
    !m.sbHitsContent && m.content.right <= m.sb.left + 0.5,
    { content: m.content, sb: m.sb });
  check(tag + ': the ring and the scrollbar do not intersect',
    m.ringHitsScrollbar === false && m.ring.right <= m.sb.left - 1,
    { ring: m.ring, sb: m.sb, gap: m.sb.left - m.ring.right });
  check(tag + ': the text content box is clear of the ring',
    m.ringHitsContent === false && m.content.right <= m.ring.left - 2,
    { content: m.content, ring: m.ring,
      gap: m.ring.left - m.content.right });
  check(tag + ': the ring is still at the top-right corner',
    m.ring.width >= 24 && m.ring.height >= 24
      && m.ring.top >= m.q.top && m.ring.top - m.q.top <= 12
      && m.wrap.right - m.ring.right >= 0
      && m.wrap.right - m.ring.right <= 20
      && m.ring.right <= m.q.right,
    { ring: m.ring, q: m.q, wrap: m.wrap });
  check(tag + ': the ring is on top at its centre and tappable',
    m.hitInsideRing === true, m);
}

/* 1. normal viewport: grow, cap with paste, shrink, programmatic paths */
{
  const p = await openScene(760, 800, true);
  const empty = await measure(p);
  check('the empty composer is 3 lines tall',
    Math.abs(empty.q.height - empty.box3) <= 1.5 && empty.overflow === false,
    { height: empty.q.height, box3: empty.box3 });
  check('no scrollbar is drawn before the text overflows',
    empty.sb.width === 0, empty.sb);

  // Typed text: 10 lines = 3 initial + 7 grown lines.
  await p.fill('#q', lines(10));
  await p.waitForTimeout(160);
  const typed = await measure(p);
  const growth = typed.q.height - empty.q.height;
  check('typed 10 lines grow the box by about 7 lines',
    Math.abs(typed.q.height - typed.box10) <= 1.5
      && growth >= typed.lineHeight * 6.5
      && growth <= typed.lineHeight * 7.5,
    { height: typed.q.height, box10: typed.box10, growth,
      lineHeight: typed.lineHeight });
  check('the grown box has no scrollbar and still holds the text',
    typed.overflow === false && typed.sb.width === 0,
    { overflow: typed.overflow, sb: typed.sb });
  assertLanes('normal grown', typed);
  await p.screenshot({ path: '/tmp/plato-composer-ring-normal.png' });

  // Pasted block: 100 lines stops at the cap and scrolls.
  await p.focus('#q');
  await p.keyboard.press(SELECT_ALL);
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(100);
  const cleared = await measure(p);
  check('select-all + Backspace returns the box to 3 lines',
    Math.abs(cleared.q.height - cleared.box3) <= 1.5 && cleared.value === '',
    { height: cleared.q.height, box3: cleared.box3 });
  await p.evaluate((text) => navigator.clipboard.writeText(text), LONG);
  await p.keyboard.press(PASTE);
  await p.waitForTimeout(240);
  const pasted = await measure(p);
  check('a pasted 100-line block arrives in the composer',
    pasted.valueLines === 100, pasted.valueLines);
  check('the pasted block stops at the 13-line cap (275px)',
    Math.abs(pasted.q.height - 275) <= 1.5 && pasted.cap === 275,
    { height: pasted.q.height, cap: pasted.cap });
  check('past the cap the composer overflows with an 8px scrollbar',
    pasted.overflow === true && pasted.sb.width > 0 && pasted.sb.width <= 10,
    { overflow: pasted.overflow, sb: pasted.sb });
  assertLanes('normal capped', pasted);
  check('the log stays pinned to its newest message as the box grows',
    pasted.logGeometry.scrollable === true
      && pasted.logGeometry.gap <= 1,
    pasted.logGeometry);
  check('the log was scrollable for the pin check', pasted.logGeometry.scrollable === true,
    pasted.logGeometry);
  check('the composer and controls stay inside the pane at the cap',
    pasted.footerBottom <= pasted.innerHeight + 0.5
      && pasted.barBottom <= pasted.innerHeight + 0.5,
    { footerBottom: pasted.footerBottom, barBottom: pasted.barBottom,
      innerHeight: pasted.innerHeight });
  await p.screenshot({ path: '/tmp/plato-composer-ring-capped.png' });

  // Clicking the ring still works while capped and scrolling.
  await p.mouse.click(pasted.center.x, pasted.center.y);
  await p.waitForTimeout(120);
  const pinned = await measure(p);
  check('a click on the ring pins its panel at the cap',
    pinned.pinned === true && pinned.panelShown === true, pinned);
  await p.mouse.click(pasted.center.x, pasted.center.y);
  await p.waitForTimeout(120);
  const unpinned = await measure(p);
  check('a second click unpins it', unpinned.pinned === false, unpinned);

  // Deleting back to one line returns to the 3-line height.
  await p.focus('#q');
  await p.keyboard.press(SELECT_ALL);
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(80);
  await p.keyboard.type('One line');
  await p.waitForTimeout(120);
  const one = await measure(p);
  check('deleting back to one line returns the box to 3 lines',
    one.value === 'One line'
      && Math.abs(one.q.height - one.box3) <= 1.5
      && one.overflow === false
      && one.sb.width === 0,
    { height: one.q.height, box3: one.box3, sb: one.sb });

  // Programmatic clears/restores: send clears the box; a refused send puts
  // the draft back. Both must refit without a typing event.
  await p.fill('#q', lines(10));
  await p.waitForTimeout(120);
  const beforeSend = await measure(p);
  const draft = beforeSend.value;
  await p.click('#go');
  await p.waitForTimeout(160);
  const sent = await measure(p);
  check('a send clears the box programmatically and returns it to 3 lines',
    sent.value === '' && Math.abs(sent.q.height - sent.box3) <= 1.5,
    { value: sent.value, height: sent.q.height, box3: sent.box3 });
  await post(p, { type: 'refused' });
  await p.waitForTimeout(180);
  const restored = await measure(p);
  check('a refused send restores the draft and grows the box again',
    restored.value === draft
      && Math.abs(restored.q.height - beforeSend.q.height) <= 1.5,
    { lines: restored.valueLines, height: restored.q.height,
      want: beforeSend.q.height });

  // Viewport-aware cap at the four real heights, then the 300px boundary.
  await p.fill('#q', LONG);
  await p.waitForTimeout(160);
  const capAt = [
    [800, 275], [600, 275], [460, 260], [307, 107],
  ];
  for (const [h, want] of capAt) {
    await p.setViewportSize({ width: 760, height: h });
    await p.waitForTimeout(160);
    const m = await measure(p);
    check('at ' + h + 'px the cap is ' + want + 'px',
      Math.abs(m.q.height - want) <= 1.5 && Math.abs(m.cap - want) <= 1.5,
      { height: m.q.height, cap: m.cap });
    check('at ' + h + 'px the composer overflows with the thin scrollbar',
      m.overflow === true && m.sb.width > 0 && m.sb.width <= 10,
      { overflow: m.overflow, sb: m.sb });
    check('at ' + h + 'px the transcript keeps room and the controls stay in view',
      m.logGeometry.height >= 50
        && m.footerBottom <= m.innerHeight + 0.5
        && m.barBottom <= m.innerHeight + 0.5,
      { log: m.logGeometry.height, footerBottom: m.footerBottom,
        innerHeight: m.innerHeight });
    check('at ' + h + 'px the log stays pinned to the newest message',
      m.logGeometry.gap <= 1, m.logGeometry);
  }
  await p.setViewportSize({ width: 760, height: 300 });
  await p.waitForTimeout(160);
  const shortCross = await measure(p);
  check('crossing to 300px clears the inline height and shows the fixed 36px box',
    shortCross.q.height === 36 && shortCross.styleHeight === '',
    { height: shortCross.q.height, styleHeight: shortCross.styleHeight });
  await p.setViewportSize({ width: 760, height: 800 });
  await p.waitForTimeout(160);
  const backCross = await measure(p);
  check('crossing back to 800px restores the capped grown box',
    Math.abs(backCross.q.height - 275) <= 1.5
      && backCross.overflow === true && backCross.sb.width > 0,
    { height: backCross.q.height, overflow: backCross.overflow, sb: backCross.sb });
  assertLanes('back at 800 capped', backCross);
  checkPageClean(p, 'composer grow/cap');
  await p.close();
}

/* 2. short pane (300px): fixed 36px box (52px with the park hint), lanes clear */
{
  const p = await openScene(760, 300, false);
  const empty = await measure(p);
  check('at 300px the empty composer is the fixed 36px short-pane box',
    empty.q.height === 36 && empty.styleHeight === '',
    { height: empty.q.height, styleHeight: empty.styleHeight });

  // The park hint keeps its 52px height in the short pane.
  await post(p, {
    type: 'pause-state',
    text: { parked: true, note: 'Keep the change small.', by: 'Aristotle' },
  });
  await p.waitForTimeout(140);
  const hinted = await measure(p);
  check('at 300px the park hint box is 52px',
    hinted.q.height === 52 && hinted.value === '',
    { height: hinted.q.height, value: hinted.value });
  await post(p, { type: 'pause-state', text: { parked: false } });
  await p.waitForTimeout(140);

  await p.fill('#q', LONG);
  await p.waitForTimeout(180);
  const short = await measure(p);
  check('at 300px long text never grows the box: it stays 36px and scrolls',
    short.q.height === 36 && short.valueLines === 100
      && short.overflow === true && short.sb.width > 0 && short.sb.width <= 10,
    { height: short.q.height, overflow: short.overflow, sb: short.sb });
  assertLanes('short pane', short);

  await p.mouse.click(short.center.x, short.center.y);
  await p.waitForTimeout(120);
  const pinned = await measure(p);
  check('at 300px a click on the ring pins its panel',
    pinned.pinned === true && pinned.panelShown === true, pinned);
  await p.mouse.click(short.center.x, short.center.y);
  await p.waitForTimeout(120);
  const unpinned = await measure(p);
  check('at 300px a second click unpins it', unpinned.pinned === false, unpinned);
  // Move the pointer off the ring and drop focus so the hover/focus popover
  // closes and the screenshot shows the lanes themselves.
  await p.mouse.move(300, 120);
  await p.evaluate(() => {
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
  });
  await p.waitForTimeout(140);
  const closed = await measure(p);
  check('at 300px the ring popover closes once the pointer and focus leave',
    closed.panelShown === false, closed.panelShown);
  await p.screenshot({ path: '/tmp/plato-composer-ring-short.png' });

  checkPageClean(p, 'short pane');
  await p.close();
}

await finish('composerring');
