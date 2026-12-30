/**
 * 2026-12-19: Plato Memory settings and in-chat control, in the real page.
 *
 * Real DOM cases:
 *   - Settings renders the Plato Memory card with the exact title, help, two
 *     options and footer copy; the default card reflects the host payload and
 *     clicking an option posts set-memory-default without touching the chat;
 *   - the context popover shows the current label and overflow warning, and
 *     pinned shows the per-chat Short notes / Full results control;
 *   - a pending switch while working shows "Applies after this reply.";
 *   - Short -> Full and Full with no saved raw switch immediately; Full with
 *     saved raw opens the confirmation modal with the exact copy, Cancel
 *     focused by default, Escape/backdrop/Cancel close it, and Switch posts
 *     set-memory-mode short.
 */
import { check, page, finish, checkPageClean, S } from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const posted = (p) => p.evaluate(() => window.__posted.slice());
const clearPosted = (p) => p.evaluate(() => { window.__posted.length = 0; });

const HELP = 'Choose how much Plato keeps from the files it reads and the commands it runs.';
const SHORT_SUMMARY = 'Plato keeps a short note and a small preview of what it read or ran.';
const SHORT_GOOD_TIP = 'Chats stay small and light; fewer tokens can lower API cost.';
const SHORT_GOOD_SETTING = 'Chats stay small and light. They use fewer tokens, which can lower API cost and leave more room for longer conversations. A good fit for everyday work.';
const SHORT_KEEP_TIP = 'Plato reads the file or runs the command again when it needs more detail. This keeps the chat lean.';
const SHORT_KEEP_SETTING = 'When Plato needs more detail later, it reads the file or runs the command again. This small extra step keeps the chat lean.';
const FULL_SUMMARY = 'Plato keeps everything it read or ran in full.';
const FULL_GOOD_TIP = 'Later messages can reuse exact details without reading or running again. This saves time and gives more precise answers.';
const FULL_GOOD_SETTING = 'Later messages can use exact details without reading or running again. This saves time and can give more precise answers for long or detailed tasks.';
const FULL_KEEP_TIP = 'Chats grow larger and use more tokens, so API cost can be higher. The record stays on this computer, inside this chat, and can include anything a file or command returned.';
const FULL_KEEP_SETTING = 'Chats grow larger and use more tokens, which can raise API cost and leave less room for new messages. The full record stays on this computer, inside this chat, and can include anything a file or command returned. You can compact the chat or switch to short notes at any time.';
const SHORT_DESC = SHORT_SUMMARY;
const SHORT_POINTS = [`Good: ${SHORT_GOOD_SETTING}`, `Keep in mind: ${SHORT_KEEP_SETTING}`];
const FULL_DESC = FULL_SUMMARY;
const FULL_POINTS = [`Good: ${FULL_GOOD_SETTING}`, `Keep in mind: ${FULL_KEEP_SETTING}`];
const ABOUT_TIP = 'Plato reads files and runs commands to help you. Plato Memory controls how much of that work stays in this chat.\n\nWith Short notes, Plato keeps a short note of each step. With Full results, Plato keeps the exact details for later messages.\n\nThis choice applies to this chat only.';
const SHORT_TIP = `${SHORT_SUMMARY}\n\nGood: ${SHORT_GOOD_TIP}\n\nKeep in mind: ${SHORT_KEEP_TIP}`;
const FULL_TIP = `${FULL_SUMMARY}\n\nGood: ${FULL_GOOD_TIP}\n\nKeep in mind: ${FULL_KEEP_TIP}`;
const FOOTER = 'This choice applies to new chats. You can change this in any chat.';
// D49io: the copy audit removed the reassurance tail; the page string is now
// the two sentences alone (test/memory-webview.test.mjs asserts the tail is gone).
const CONFIRM = 'Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only.';
const OVERFLOW = 'Full results in this chat are about 19554 tokens, which is 7554 tokens more than this model\'s 12000-token context window. Plato sends them without cutting them; the model may reject the request. Compact this chat to summarize earlier messages.';

/* 1. Settings card copy, selection, default click */
{
  const p = await page(900, S({ open: true, memory: { defaultMode: 'short' } }));
  await p.evaluate(() => {
    for (const d of document.querySelectorAll('details.sec')) d.open = true;
  });
  await p.waitForTimeout(160);
  const card = await p.evaluate(() => {
    const sec = document.querySelector('#sbody details.sec[data-sec="memory"]');
    if (!sec) return null;
    const cards = [...sec.querySelectorAll('.mcard')].map((c) => ({
      id: c.id,
      cls: c.className,
      role: c.getAttribute('role'),
      checked: c.getAttribute('aria-checked'),
      title: (c.querySelector('.mtitle') || {}).textContent,
      desc: (c.querySelector('.mdesc') || {}).textContent,
      points: [...c.querySelectorAll('.mpoint')].map((x) => x.textContent),
    }));
    const helps = [...sec.querySelectorAll('.shelp')].map((x) => x.textContent);
    return {
      title: (sec.querySelector('summary') || {}).textContent,
      helps,
      cards,
    };
  });
  check('Settings has a Plato Memory section', card !== null, card);
  check('section title is Plato Memory', card.title === 'Plato Memory', card.title);
  check('help copy is exact', card.helps[0] === HELP, card.helps);
  check('the two options carry the exact titles', card.cards.length === 2 && card.cards[0].title === 'Short notes (default)' && card.cards[1].title === 'Full results', card.cards);
  check('Short notes description is exact', card.cards[0].desc === SHORT_DESC, card.cards[0].desc);
  check('Short notes shows its advantages and trade-off', JSON.stringify(card.cards[0].points) === JSON.stringify(SHORT_POINTS), card.cards[0].points);
  check('Full results description is exact', card.cards[1].desc === FULL_DESC, card.cards[1].desc);
  check('Full results shows its advantages and trade-off', JSON.stringify(card.cards[1].points) === JSON.stringify(FULL_POINTS), card.cards[1].points);
  await p.screenshot({ path: '/tmp/plato-memory-settings-900.png' });
  check('Short notes is selected by default', card.cards[0].checked === 'true' && card.cards[0].cls.includes('on') && card.cards[1].checked === 'false', card.cards);
  check('footer copy is exact', card.helps[1] === FOOTER, card.helps);
  check('cards are keyboard-reachable radios', card.cards.every((c) => c.role === 'radio'), card.cards);

  await clearPosted(p);
  await p.click('#memory-default-full');
  await p.waitForTimeout(80);
  check('clicking Full results posts set-memory-default full', (await posted(p)).some((m) => m.type === 'set-memory-default' && m.value === 'full'), await posted(p));
  check('the Settings card click posts no per-chat mode change', !(await posted(p)).some((m) => m.type === 'set-memory-mode'), await posted(p));

  await post(p, { type: 'settings', ...S({ open: true, memory: { defaultMode: 'full' } }) });
  await p.waitForTimeout(250);
  const now = await p.evaluate(() => {
    const sec = document.querySelector('#sbody details.sec[data-sec="memory"]');
    return [...sec.querySelectorAll('.mcard')].map((c) => ({ id: c.id, checked: c.getAttribute('aria-checked'), on: c.classList.contains('on') }));
  });
  check('the full default is reflected after the host payload', now[1].checked === 'true' && now[1].on && now[0].checked === 'false', now);

  await clearPosted(p);
  await p.focus('#memory-default-short');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(80);
  check('Enter on the Short notes card posts set-memory-default short', (await posted(p)).some((m) => m.type === 'set-memory-default' && m.value === 'short'), await posted(p));
  checkPageClean(p, 'settings memory card');
  await p.close();
}

/* 2. Popover label, overflow on hover, pinned controls, immediate switches */
{
  const p = await page(900, S({ open: false }));
  await post(p, { type: 'memory', mode: 'short', pending: null, working: false, hasRaw: false, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(80);
  const label0 = await p.textContent('#ctxb-memory-label');
  check('popover says Plato Memory: Short notes', label0 === 'Plato Memory: Short notes', label0);

  await post(p, {
    type: 'memory',
    mode: 'full',
    pending: null,
    working: false,
    hasRaw: true,
    overflow: OVERFLOW,
    defaultMode: 'short',
  });
  await p.waitForTimeout(120);
  await p.hover('.ring-wrap');
  await p.waitForTimeout(120);
  const hover = await p.evaluate(() => {
    const bd = document.getElementById('contextBreakdown');
    const over = document.getElementById('ctxb-overflow');
    const ctrls = document.getElementById('ctxb-memory-controls');
    return {
      bdShown: getComputedStyle(bd).display !== 'none',
      label: document.getElementById('ctxb-memory-label').textContent,
      overflowShown: getComputedStyle(over).display !== 'none' && !over.hidden,
      overflowText: over.textContent,
      controlsShown: getComputedStyle(ctrls).display !== 'none',
      fullOn: document.getElementById('ctxb-mem-full').classList.contains('on'),
      fullPressed: document.getElementById('ctxb-mem-full').getAttribute('aria-pressed'),
      shortPressed: document.getElementById('ctxb-mem-short').getAttribute('aria-pressed'),
    };
  });
  check('hovering the ring shows the popover', hover.bdShown, hover);
  check('popover says Plato Memory: Full results', hover.label === 'Plato Memory: Full results', hover.label);
  check('full-mode overflow warning is visible in the popover', hover.overflowShown && hover.overflowText === OVERFLOW, hover);
  check('memory controls are hidden on hover like compaction controls', !hover.controlsShown, hover);
  check('the Full results option is selected', hover.fullOn && hover.fullPressed === 'true' && hover.shortPressed === 'false', hover);

  await p.click('#contextRing');
  await p.waitForTimeout(120);
  const pinned = await p.evaluate(() => {
    const about = document.getElementById('ctxb-mem-info');
    const optionInfos = ['ctxb-mem-short-info', 'ctxb-mem-full-info']
      .map((id) => document.getElementById(id) !== null);
    return {
      pinned: document.querySelector('.ring-wrap').classList.contains('pinned'),
      controlsShown: getComputedStyle(document.getElementById('ctxb-memory-controls')).display !== 'none',
      title: document.querySelector('#ctxb-memory-controls h4 span').textContent,
      optionInfos,
      about: about ? {
        text: about.textContent,
        aria: about.getAttribute('aria-label'),
        cls: about.className,
        w: about.getBoundingClientRect().width,
        h: about.getBoundingClientRect().height,
      } : null,
    };
  });
  check('clicking the ring pins the popover', pinned.pinned, pinned);
  check('pinned popover shows the Plato Memory control', pinned.controlsShown && pinned.title === 'Plato Memory', pinned);
  check('the heading has a round ? button like the rest of Plato',
    pinned.about && pinned.about.text === '?' && pinned.about.cls.split(/\s+/).includes('help')
      && pinned.about.w === 16 && pinned.about.h === 16,
    pinned.about);
  check('the heading ? button names what it explains', pinned.about && pinned.about.aria === 'About Plato Memory', pinned.about);
  check('the switch options have no separate info buttons', pinned.optionInfos.every((x) => x === false), pinned.optionInfos);
  const fit = await p.evaluate(() => ['ctxb-mem-short', 'ctxb-mem-full'].map((id) => {
    const b = document.getElementById(id);
    return { id, scrollWidth: b.scrollWidth, clientWidth: b.clientWidth, height: b.getBoundingClientRect().height };
  }));
  check('both mode labels fit on one line', fit.every((b) => b.scrollWidth <= b.clientWidth && b.height <= 28), fit);

  for (const [id, text, shot] of [
    ['ctxb-mem-info', ABOUT_TIP, '/tmp/plato-memory-tip-about.png'],
    ['ctxb-mem-short', SHORT_TIP, '/tmp/plato-memory-tip-short.png'],
    ['ctxb-mem-full', FULL_TIP, '/tmp/plato-memory-tip-full.png'],
  ]) {
    await p.hover('#' + id);
    await p.waitForTimeout(120);
    const tip = await p.evaluate(() => {
      const t = document.getElementById('helpTip');
      return t ? { display: t.style.display, text: t.textContent, left: t.getBoundingClientRect().left, right: t.getBoundingClientRect().right, vw: window.innerWidth } : null;
    });
    check(`hovering #${id} shows its tooltip`, tip && tip.display === 'block' && tip.text === text, tip);
    check(`the #${id} tooltip stays in the viewport`, tip && tip.left >= 0 && tip.right <= tip.vw, tip);
    await p.screenshot({ path: shot });
  }

  /* Visual Studio light theme: --vscode-editorWidget-foreground is empty, so
     the tooltip must fall back to --vscode-editor-foreground, not #cccccc. */
  await p.mouse.move(5, 5);
  await p.waitForTimeout(60);
  await p.evaluate(() => {
    document.documentElement.style.setProperty('--vscode-editorWidget-background', '#f0f0f0');
    document.documentElement.style.setProperty('--vscode-editor-foreground', '#1e1e1e');
  });
  await p.hover('#ctxb-mem-info');
  await p.waitForTimeout(120);
  const vsLight = await p.evaluate(() => {
    const t = document.getElementById('helpTip');
    const cs = t ? getComputedStyle(t) : null;
    return t && cs ? { display: t.style.display, color: cs.color, bg: cs.backgroundColor } : null;
  });
  check('VS light theme tooltip text uses editor-foreground',
    vsLight && vsLight.display === 'block' && vsLight.color === 'rgb(30, 30, 30)', vsLight);
  check('VS light theme tooltip background stays editorWidget-background',
    vsLight && vsLight.bg === 'rgb(240, 240, 240)', vsLight);
  await p.screenshot({ path: '/tmp/plato-memory-tip-vs-light.png' });
  await p.evaluate(() => {
    document.documentElement.style.removeProperty('--vscode-editorWidget-background');
    document.documentElement.style.removeProperty('--vscode-editor-foreground');
  });
  await p.waitForTimeout(100);
  const darkBack = await p.evaluate(() => {
    const t = document.getElementById('helpTip');
    const cs = t ? getComputedStyle(t) : null;
    return t && cs ? { display: t.style.display, color: cs.color, bg: cs.backgroundColor } : null;
  });
  check('dark-theme tooltip fallback still uses #cccccc on #252526',
    darkBack && darkBack.color === 'rgb(204, 204, 204)' && darkBack.bg === 'rgb(37, 37, 38)', darkBack);

  await p.mouse.move(5, 5);
  await p.waitForTimeout(80);
  check('moving off the switch hides the tooltip', await p.evaluate(() => document.getElementById('helpTip').style.display === 'none'));

  await p.focus('#ctxb-mem-short');
  await p.waitForTimeout(80);
  const focusedTip = await p.evaluate(() => {
    const t = document.getElementById('helpTip');
    return { display: t.style.display, text: t.textContent };
  });
  check('focusing a switch option shows its tooltip for keyboard users', focusedTip.display === 'block' && focusedTip.text === SHORT_TIP, focusedTip);
  await p.evaluate(() => document.activeElement && document.activeElement.blur());
  await p.waitForTimeout(80);
  check('blurring the switch option hides the tooltip', await p.evaluate(() => document.getElementById('helpTip').style.display === 'none'));

  /* pending while working shows Applies after this reply. */
  await post(p, { type: 'memory', mode: 'full', pending: 'short', working: true, hasRaw: true, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(100);
  const pend = await p.evaluate(() => {
    const el = document.getElementById('ctxb-mem-pending');
    return { hidden: el.hidden, text: el.textContent, shown: getComputedStyle(el).display !== 'none' };
  });
  check('pending switch while working shows Applies after this reply.', !pend.hidden && pend.shown && pend.text === 'Applies after this reply.', pend);

  await post(p, { type: 'memory', mode: 'full', pending: 'short', working: false, hasRaw: true, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(100);
  check('the pending line leaves once not working', await p.evaluate(() => document.getElementById('ctxb-mem-pending').hidden));
  await post(p, { type: 'memory', mode: 'full', pending: 'full', working: true, hasRaw: true, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(100);
  check('a pending line never shows when pending equals the active mode', await p.evaluate(() => document.getElementById('ctxb-mem-pending').hidden));

  /* Short -> Full no raw posts immediately, no modal. */
  await post(p, { type: 'memory', mode: 'short', pending: null, working: false, hasRaw: false, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(80);
  await clearPosted(p);
  await p.click('#ctxb-mem-full');
  await p.waitForTimeout(80);
  check('Short -> Full posts set-memory-mode full immediately', (await posted(p)).some((m) => m.type === 'set-memory-mode' && m.value === 'full'), await posted(p));
  check('Short -> Full opens no confirmation', await p.evaluate(() => document.getElementById('memoryConfirm').hidden));

  /* Clicking the current mode is a no-op. */
  await clearPosted(p);
  await p.click('#ctxb-mem-short');
  await p.waitForTimeout(60);
  check('clicking the current Short notes mode posts nothing', (await posted(p)).length === 0, await posted(p));

  /* Full with no saved raw switches to short without confirmation. */
  await post(p, { type: 'memory', mode: 'full', pending: null, working: false, hasRaw: false, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(80);
  await clearPosted(p);
  await p.click('#ctxb-mem-short');
  await p.waitForTimeout(80);
  check('Full -> Short with no saved raw posts without confirmation', (await posted(p)).some((m) => m.type === 'set-memory-mode' && m.value === 'short'), await posted(p));
  check('and no modal opened', await p.evaluate(() => document.getElementById('memoryConfirm').hidden));
  checkPageClean(p, 'popover memory controls');
  await p.close();
}

async function ensurePinned(p) {
  const pinned = await p.evaluate(() => document.querySelector('.ring-wrap').classList.contains('pinned'));
  if (!pinned) {
    await p.click('#contextRing');
    await p.waitForTimeout(80);
  }
}

/* 3. Full -> Short confirmation modal with saved raw */
{
  const p = await page(900, S({ open: false }));
  await post(p, { type: 'memory', mode: 'full', pending: null, working: false, hasRaw: true, overflow: null, defaultMode: 'short' });
  await p.waitForTimeout(80);
  await p.click('#contextRing');
  await p.waitForTimeout(80);
  await clearPosted(p);
  await p.click('#ctxb-mem-short');
  await p.waitForTimeout(100);
  const modal = await p.evaluate(() => {
    const box = document.getElementById('memoryConfirm');
    return {
      hidden: box.hidden,
      shown: getComputedStyle(box).display !== 'none',
      text: document.getElementById('memoryConfirmText').textContent,
      cancel: document.getElementById('memoryCancel').textContent,
      confirm: document.getElementById('memorySwitch').textContent,
      active: document.activeElement ? document.activeElement.id : '',
      role: (box.querySelector('.mem-dialog') || {}).getAttribute
        ? box.querySelector('.mem-dialog').getAttribute('role')
        : '',
    };
  });
  check('Full -> Short with saved raw opens the confirmation', !modal.hidden && modal.shown, modal);
  check('confirmation copy is exact', modal.text === CONFIRM, modal.text);
  check('buttons are Cancel and Switch to short notes', modal.cancel === 'Cancel' && modal.confirm === 'Switch to short notes', modal);
  check('Cancel has focus by default', modal.active === 'memoryCancel', modal.active);
  check('dialog is an alertdialog', modal.role === 'alertdialog', modal.role);
  check('opening the confirmation posts nothing yet', (await posted(p)).length === 0, await posted(p));

  await p.click('#memoryCancel');
  await p.waitForTimeout(80);
  check('Cancel closes the modal without posting', await p.evaluate(() => document.getElementById('memoryConfirm').hidden) && (await posted(p)).length === 0, await posted(p));

  await ensurePinned(p);
  await p.click('#ctxb-mem-short');
  await p.waitForTimeout(80);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(80);
  check('Escape closes the confirmation without posting', await p.evaluate(() => document.getElementById('memoryConfirm').hidden) && (await posted(p)).length === 0, await posted(p));

  await ensurePinned(p);
  await p.click('#ctxb-mem-short');
  await p.waitForTimeout(80);
  await p.evaluate(() => document.getElementById('memoryConfirm').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await p.waitForTimeout(80);
  check('backdrop mousedown closes the confirmation without posting', await p.evaluate(() => document.getElementById('memoryConfirm').hidden) && (await posted(p)).length === 0, await posted(p));

  await ensurePinned(p);
  await p.click('#ctxb-mem-short');
  await p.waitForTimeout(80);
  await p.click('#memorySwitch');
  await p.waitForTimeout(100);
  check('Switch to short notes closes the modal', await p.evaluate(() => document.getElementById('memoryConfirm').hidden));
  check('Switch to short notes posts set-memory-mode short', (await posted(p)).some((m) => m.type === 'set-memory-mode' && m.value === 'short'), await posted(p));
  checkPageClean(p, 'memory confirmation');
  await p.close();
}

/* 4. Narrow panel: cards stack and the popover tooltip stays inside */
{
  const p = await page(420, S({ open: true, memory: { defaultMode: 'short' } }));
  await p.evaluate(() => {
    for (const d of document.querySelectorAll('details.sec')) d.open = true;
  });
  await p.waitForTimeout(160);
  const narrow = await p.evaluate(() => {
    const sec = document.querySelector('#sbody details.sec[data-sec="memory"]');
    const cards = [...sec.querySelectorAll('.mcard')].map((c) => {
      const r = c.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, title: c.querySelector('.mtitle').textContent };
    });
    return {
      cards,
      vw: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      pointsVisible: [...sec.querySelectorAll('.mpoint')].every((x) => x.getBoundingClientRect().height > 0),
    };
  });
  check('at narrow width the two cards stack', narrow.cards.length === 2 && narrow.cards[0].bottom <= narrow.cards[1].top + 1, narrow.cards);
  check('at narrow width the cards stay inside the panel', narrow.cards.every((c) => c.left >= 0 && c.right <= narrow.vw), narrow);
  check('at narrow width the page does not scroll sideways', !narrow.overflow, narrow);
  check('at narrow width the advantages and trade-offs are visible', narrow.pointsVisible, narrow);
  await p.screenshot({ path: '/tmp/plato-memory-settings-420.png' });
  checkPageClean(p, 'narrow memory settings');
  await p.close();

  const q = await page(420, S({ open: false }));
  await post(q, { type: 'memory', mode: 'short', pending: null, working: false, hasRaw: false, overflow: null, defaultMode: 'short' });
  await q.click('#contextRing');
  await q.waitForTimeout(100);
  await q.hover('#ctxb-mem-short');
  await q.waitForTimeout(120);
  const tip = await q.evaluate(() => {
    const t = document.getElementById('helpTip');
    const r = t ? t.getBoundingClientRect() : null;
    return { display: t.style.display, text: t.textContent, left: r.left, right: r.right, vw: window.innerWidth };
  });
  check('at narrow width the Short notes tooltip stays inside the panel', tip.display === 'block' && tip.text === SHORT_TIP && tip.left >= 0 && tip.right <= tip.vw, tip);
  await q.screenshot({ path: '/tmp/plato-memory-tip-narrow.png' });
  checkPageClean(q, 'narrow memory popover');
  await q.close();
}

await finish('memory');
