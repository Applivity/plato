import { check, page, openAll, finish, checkPageClean, S } from './plib.mjs';

/**
 * D49ko (founder decision 2026-12-31): Full results is Plato's default memory
 * behaviour and Short notes is hidden from users. Only the UI went away.
 *
 *   - the chat popover has no Plato Memory label, help, This-chat toggle or
 *     pending line, and the in-page confirmation dialog is gone; the popover
 *     text never mentions Plato Memory / Short notes / Full results;
 *   - the raw-history overflow warning still shows from the memory payload;
 *   - the Settings page has no Plato Memory section and no memory-default
 *     cards, and the other sections still render;
 *   - the page never posts set-memory-default or set-memory-mode.
 */

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const MEM_IDS = [
  'ctxb-memory-label',
  'ctxb-memory-controls',
  'ctxb-mem-info',
  'ctxb-mem-short',
  'ctxb-mem-full',
  'ctxb-mem-pending',
  'memoryConfirm',
  'memoryCancel',
  'memorySwitch',
];

const OVERFLOW = "Full results in this chat are about 19554 tokens, which is 7554 tokens more than this model's 12000-token context window. Plato sends them without cutting them; the model may reject the request. Compact this chat to summarize earlier messages.";

/* 1. The chat popover: no Plato Memory UI; the overflow warning still shows. */
{
  const p = await page(900, S({ open: false }));
  await p.hover('.ring-wrap');
  await p.waitForTimeout(150);
  const pop = await p.evaluate((ids) => {
    const b = document.getElementById('contextBreakdown');
    return {
      display: getComputedStyle(b).display,
      present: ids.filter((id) => document.getElementById(id) !== null),
      text: b ? b.textContent : '',
      bodyText: document.body.textContent,
    };
  }, MEM_IDS);
  check('the popover opens on hover', pop.display !== 'none', pop.display);
  check('no Plato Memory element exists in the page', pop.present.length === 0, pop.present);
  check(
    'the popover never mentions Plato Memory, Short notes or Full results',
    !/Plato Memory/.test(pop.text) && !/Short notes/.test(pop.text) && !/Full results/.test(pop.text),
    pop.text.slice(0, 240),
  );
  check('and the page body mentions no Plato Memory label',
    !/Plato Memory:/.test(pop.bodyText), pop.bodyText.slice(0, 200));

  // The memory payload is still read for the raw-history overflow warning.
  await post(p, {
    type: 'memory',
    mode: 'full',
    pending: null,
    working: false,
    hasRaw: true,
    overflow: OVERFLOW,
    defaultMode: 'full',
  });
  await p.waitForTimeout(120);
  const over = await p.evaluate(() => {
    const o = document.getElementById('ctxb-overflow');
    return { hidden: o.hidden, text: o.textContent, shown: getComputedStyle(o).display !== 'none' };
  });
  check('the raw-history overflow warning still shows in the popover',
    over.hidden === false && over.shown === true && over.text === OVERFLOW, over);

  await post(p, {
    type: 'memory',
    mode: 'full',
    pending: null,
    working: false,
    hasRaw: true,
    overflow: null,
    defaultMode: 'full',
  });
  await p.waitForTimeout(100);
  const cleared = await p.evaluate(() => document.getElementById('ctxb-overflow').hidden);
  check('and hides again when there is no overflow', cleared === true, cleared);

  const posted = await p.evaluate(() => window.__posted.map((m) => m.type));
  check(
    'the chat page never posts set-memory-default or set-memory-mode',
    !posted.includes('set-memory-default') && !posted.includes('set-memory-mode'),
    posted,
  );
  checkPageClean(p, 'popover');
  await p.close();
}

/* 2. Settings: no Plato Memory section, no default cards, no dialog. */
{
  const p = await page(900, S({ open: true, memory: { defaultMode: 'short' } }));
  await openAll(p);
  const s = await p.evaluate((ids) => {
    const titles = [...document.querySelectorAll('#sbody details.sec summary')]
      .map((x) => x.textContent.trim());
    return {
      titles,
      memSection: document.querySelector('#sbody [data-sec="memory"]') !== null,
      memCards: document.querySelectorAll('#memory-default-short, #memory-default-full').length,
      present: ids.filter((id) => document.getElementById(id) !== null),
      text: document.getElementById('sbody').textContent,
    };
  }, MEM_IDS);
  check('the Settings page has no Plato Memory section',
    s.memSection === false && !s.titles.some((t) => /Plato Memory/.test(t)), s.titles);
  check('no memory-default cards exist', s.memCards === 0, s.memCards);
  check('the confirmation dialog is gone', s.present.length === 0, s.present);
  check('Settings text mentions no Plato Memory, Short notes or Full results',
    !/Plato Memory|Short notes|Full results/.test(s.text), s.text.slice(0, 240));
  check(
    'the other Settings sections still render',
    ['Providers', 'Context', 'Protected files', 'MCP servers', 'Others']
      .every((t) => s.titles.some((x) => x.startsWith(t))),
    s.titles,
  );
  const posted = await p.evaluate(() => window.__posted.map((m) => m.type));
  check(
    'the Settings page posts no memory messages',
    !posted.includes('set-memory-default') && !posted.includes('set-memory-mode'),
    posted,
  );
  checkPageClean(p, 'settings');
  await p.close();
}

console.log('');
await finish('memory');
