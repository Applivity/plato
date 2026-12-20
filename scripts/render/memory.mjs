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
const SHORT_DESC = 'Plato keeps a short note and a small part of what it read or ran. Chats stay small. If Plato needs more detail later, it reads the file or runs the command again.';
const FULL_DESC = 'Plato keeps everything it read or ran in full. Later, Plato can use exact details without reading or running again. Chats become larger. This full record stays on this computer, inside this chat, and can include anything a file or command returned.';
const FOOTER = 'This choice applies to new chats. You can change this in any chat.';
const CONFIRM = 'Switch this chat to short notes? Plato will delete the full results saved here. New messages will keep short notes only. Your code and changes are not affected.';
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
  check('Full results description is exact', card.cards[1].desc === FULL_DESC, card.cards[1].desc);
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
  const pinned = await p.evaluate(() => ({
    pinned: document.querySelector('.ring-wrap').classList.contains('pinned'),
    controlsShown: getComputedStyle(document.getElementById('ctxb-memory-controls')).display !== 'none',
    title: document.querySelector('#ctxb-memory-controls h4').textContent,
  }));
  check('clicking the ring pins the popover', pinned.pinned, pinned);
  check('pinned popover shows the Plato Memory control', pinned.controlsShown && pinned.title === 'Plato Memory', pinned);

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

await finish('memory');
