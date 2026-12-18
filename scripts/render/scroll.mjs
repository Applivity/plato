/**
 * 2026-12-18: two scroll defects the founder hit in Visual Studio.
 *
 * 1. A settings write's flash banner scrolled the settings page back to the
 *    top. The flash now lives in its own non-scrolling bar (#settingsFlash),
 *    and a re-render always restores the reader's scroll position.
 * 2. After Settings closed, the hidden Role measurement mirror stayed on body
 *    and a later resize re-measured the detached boxes, leaving a tall body
 *    element and an outer page scrollbar. The mirror is disposable now, and
 *    html/body cannot scroll at all — only #log and the page bodies do.
 */
import { check, page, finish, checkPageClean, academyS } from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);
const DUO = () => academyS('duo', 1);

/* 1. settings flash: scroll retained, flash visible in its own bar */
{
  const p = await page(700, DUO());
  await p.setViewportSize({ width: 700, height: 420 });
  await p.waitForTimeout(200);
  const before = await p.evaluate(() => {
    const sb = document.getElementById('sbody');
    sb.scrollTop = 180;
    return {
      top: sb.scrollTop,
      scrollHeight: sb.scrollHeight,
      clientHeight: sb.clientHeight,
    };
  });
  check(
    'settings body scrolls at a short height',
    before.top > 0 && before.scrollHeight > before.clientHeight,
    before,
  );
  const payload = DUO();
  payload.flash = 'Orchestration: duo — applies from the next run.';
  await post(p, payload);
  await p.waitForTimeout(220);
  const after = await p.evaluate(() => {
    const sb = document.getElementById('sbody');
    const fb = document.getElementById('settingsFlash');
    const r = fb.getBoundingClientRect();
    return {
      top: sb.scrollTop,
      hidden: fb.hidden,
      text: fb.textContent,
      inViewport: r.top >= 0 && r.bottom <= innerHeight && r.height > 0,
      inPage: fb.parentElement === document.getElementById('settingsPage'),
    };
  });
  check(
    'a mode-change flash keeps the settings scroll position',
    after.top === before.top,
    { before, after },
  );
  check(
    'the flash is drawn in #settingsFlash, outside #sbody, and is in view',
    after.hidden === false &&
      after.inViewport &&
      after.inPage &&
      /Orchestration: duo/.test(after.text),
    after,
  );
  await post(p, DUO());
  await p.waitForTimeout(220);
  const cleared = await p.evaluate(() => ({
    top: document.getElementById('sbody').scrollTop,
    hidden: document.getElementById('settingsFlash').hidden,
  }));
  check(
    'a payload with no flash hides the bar and keeps the scroll',
    cleared.hidden === true && cleared.top === before.top,
    cleared,
  );
  checkPageClean(p, 'settings flash');
  await p.close();
}

/* 2. no outer scrollbar after Settings -> chat (the mirror leak) */
{
  const p = await page(760, DUO());
  await p.setViewportSize({ width: 760, height: 520 });
  await p.waitForTimeout(300);
  const openState = await p.evaluate(() => {
    const r = document.querySelector('#sbody textarea.rolearea');
    return {
      roleFitted: r ? parseFloat(r.style.height) > 0 : false,
      mirrors: [...document.body.children]
        .filter((c) => getComputedStyle(c).position === 'absolute').length,
    };
  });
  check(
    'the open Settings page still fits the Role box to its text',
    openState.roleFitted === true,
    openState,
  );
  check(
    'the Role mirror does not stay on body after measuring',
    openState.mirrors === 0,
    openState,
  );

  await p.evaluate(() => document.getElementById('sback').click());
  await p.waitForTimeout(120);
  const log = [];
  for (let i = 0; i < 12; i += 1) {
    log.push({ k: 'msg', cls: 'you', who: 'You', text: 'Question ' + i });
    log.push({
      k: 'msg',
      cls: 'bot',
      who: 'Plato',
      text: 'Answer ' + i + ' ' + 'word '.repeat(40),
    });
  }
  await post(p, {
    type: 'restore',
    copilotAvailable: false,
    log,
    tabId: 't1',
    hasConnections: true,
    model: 'anthropic:claude-sonnet-4-5',
    title: 'Scroll check',
    mode: 'edit',
    queue: [],
    queueHeld: false,
  });
  await p.waitForTimeout(120);
  // The 1px resize used to re-measure the detached role boxes at width 0.
  await p.setViewportSize({ width: 761, height: 520 });
  await p.waitForTimeout(160);
  const chat = await p.evaluate(() => {
    const de = document.documentElement;
    const logEl = document.getElementById('log');
    const abs = [...document.body.children]
      .filter((c) => getComputedStyle(c).position === 'absolute')
      .map((c) => ({
        id: c.id || c.tagName,
        w: Math.round(c.getBoundingClientRect().width),
        h: Math.round(c.getBoundingClientRect().height),
      }));
    window.scrollTo(0, 400);
    const scrolled = window.scrollY + de.scrollTop + document.body.scrollTop;
    logEl.scrollTop = 40;
    return {
      docScrollHeight: de.scrollHeight,
      innerHeight,
      abs,
      scrolled,
      bodyOverflow: getComputedStyle(document.body).overflow,
      logScrollTop: logEl.scrollTop,
      logScrolls: logEl.scrollHeight > logEl.clientHeight,
    };
  });
  check('no absolute mirror is left on body', chat.abs.length === 0, chat.abs);
  check(
    'the page does not exceed the viewport',
    chat.docScrollHeight <= chat.innerHeight,
    chat,
  );
  check(
    'the page cannot scroll',
    chat.scrolled === 0 && chat.bodyOverflow === 'hidden',
    chat,
  );
  check(
    '#log still scrolls on its own',
    chat.logScrolls === true && chat.logScrollTop > 0,
    chat,
  );
  checkPageClean(p, 'chat after settings');
  await p.close();
}

await finish('scroll');
