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
import { check, page, finish, checkPageClean, academyS, S } from './plib.mjs';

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
  payload.flash = 'Orchestration: Duo — applies from the next message.';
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
      /Orchestration: Duo — applies from the next message\./.test(after.text),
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

/* 3. very short panes (2026-12-18): the composer stays inside the viewport */
const SHORT_LOG = [];
for (let i = 0; i < 6; i += 1) {
  SHORT_LOG.push({ k: 'msg', cls: 'you', who: 'You', text: 'Question ' + i });
  SHORT_LOG.push({
    k: 'msg',
    cls: 'bot',
    who: 'Plato',
    text: 'Answer ' + i + ' ' + 'word '.repeat(20),
  });
}

const typeInComposer = async (p, text) => {
  await p.evaluate((v) => {
    const q = document.getElementById('q');
    q.value = v;
    q.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  await p.waitForTimeout(80);
};

const controlReport = (p, ids) => p.evaluate((list) => {
  const de = document.documentElement;
  const logEl = document.getElementById('log');
  window.scrollTo(0, 300);
  const scrolled = window.scrollY + de.scrollTop + document.body.scrollTop;
  const controls = {};
  for (const id of list) {
    const el = document.getElementById(id);
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const inside = cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight;
    const hit = inside ? document.elementFromPoint(cx, cy) : null;
    controls[id] = {
      hidden: el.hidden || getComputedStyle(el).display === 'none',
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      w: Math.round(r.width),
      h: Math.round(r.height),
      disabled: Boolean(el.disabled),
      hitSelf: hit !== null && (hit === el || el.contains(hit)),
      hitId: hit ? (hit.id || hit.tagName) : null,
    };
  }
  logEl.scrollTop = 30;
  return {
    innerW: innerWidth,
    innerH: innerHeight,
    docSH: de.scrollHeight,
    docSW: de.scrollWidth,
    scrolled,
    logH: logEl.clientHeight,
    logScrolls: logEl.scrollHeight > logEl.clientHeight,
    logTop: logEl.scrollTop,
    hstatus: getComputedStyle(document.querySelector('.hstatus')).display,
    controls,
  };
}, ids);

const inside = (r, rep) =>
  !r.hidden &&
  r.top >= 0 &&
  r.bottom <= rep.innerH &&
  r.left >= 0 &&
  r.right <= rep.innerW &&
  r.w > 0 &&
  r.h > 0 &&
  r.hitSelf === true;

const openShortChat = async (w, h) => {
  const p = await page(w, S({ open: false }));
  await p.setViewportSize({ width: w, height: h });
  await post(p, {
    type: 'restore',
    log: SHORT_LOG,
    hasConnections: true,
    model: 'anthropic:claude-sonnet-4-5',
    title: 'Short pane',
    mode: 'edit',
  });
  await p.waitForTimeout(120);
  return p;
};

for (const [w, h] of [[346, 247], [760, 247], [300, 220]]) {
  const tag = w + 'x' + h;

  // Idle, with text so Send is active and the composer is populated.
  {
    const p = await openShortChat(w, h);
    await typeInComposer(p, 'Send this');
    const rep = await controlReport(p, ['q', 'go', 'modeBtn', 'cmds', 'clip']);
    check(
      tag + ' idle: the page has no outer scrollbar',
      rep.docSH <= rep.innerH && rep.scrolled === 0 && rep.docSW <= rep.innerW,
      rep,
    );
    for (const id of ['q', 'go', 'modeBtn', 'cmds', 'clip']) {
      check(
        tag + ' idle: #' + id + ' is inside the viewport and clickable',
        inside(rep.controls[id], rep),
        rep.controls[id],
      );
    }
    check(
      tag + ' idle: Send is enabled and keeps a usable hit size',
      rep.controls.go.disabled === false && rep.controls.go.h >= 28,
      rep.controls.go,
    );
    check(
      tag + ' idle: the icon controls keep at least 24px hit height',
      rep.controls.cmds.h >= 24 &&
        rep.controls.clip.h >= 24 &&
        rep.controls.modeBtn.h >= 24,
      rep.controls,
    );
    check(
      tag + ' idle: the transcript scrolls inside its own log',
      rep.logScrolls === true && rep.logTop > 0 && rep.logH >= 40,
      { logH: rep.logH, scrolls: rep.logScrolls, top: rep.logTop },
    );
    check(
      tag + ' idle: the status row gives way in a very short pane',
      rep.hstatus === 'none',
      rep.hstatus,
    );
    checkPageClean(p, tag + ' idle short pane');
    await p.close();
  }

  // Busy with the status bar visible: Pause and Stop, then Send after typing.
  {
    const p = await openShortChat(w, h);
    await post(p, { type: 'queue-run', text: 'Work on it.' });
    await p.waitForTimeout(120);
    let rep = await controlReport(p, ['q', 'pp', 'cx', 'modeBtn', 'cmds', 'clip', 'statusbar']);
    check(
      tag + ' busy: the page has no outer scrollbar',
      rep.docSH <= rep.innerH && rep.scrolled === 0 && rep.docSW <= rep.innerW,
      rep,
    );
    check(
      tag + ' busy: the status bar is visible inside the viewport',
      inside(rep.controls.statusbar, rep),
      rep.controls.statusbar,
    );
    for (const id of ['q', 'pp', 'cx', 'modeBtn', 'cmds', 'clip']) {
      check(
        tag + ' busy: #' + id + ' is inside the viewport and clickable',
        inside(rep.controls[id], rep),
        rep.controls[id],
      );
    }
    check(
      tag + ' busy: Pause and Stop keep a usable hit size',
      rep.controls.pp.h >= 28 && rep.controls.cx.h >= 28,
      { pp: rep.controls.pp, cx: rep.controls.cx },
    );
    check(
      tag + ' busy: the transcript scrolls inside its own log',
      rep.logScrolls === true && rep.logTop > 0 && rep.logH >= 30,
      { logH: rep.logH, scrolls: rep.logScrolls, top: rep.logTop },
    );

    await typeInComposer(p, 'follow up');
    rep = await controlReport(p, ['q', 'go', 'cx', 'modeBtn', 'cmds', 'clip', 'statusbar']);
    check(
      tag + ' busy+text: Send is inside the viewport and clickable beside Stop',
      inside(rep.controls.go, rep) &&
        rep.controls.go.disabled === false &&
        inside(rep.controls.cx, rep),
      { go: rep.controls.go, cx: rep.controls.cx },
    );
    check(
      tag + ' busy+text: still no outer scrollbar',
      rep.docSH <= rep.innerH && rep.scrolled === 0 && rep.docSW <= rep.innerW,
      rep,
    );
    checkPageClean(p, tag + ' busy short pane');
    await p.close();
  }
}

/* 4. normal heights are pixel-identical to before the compact rules */
{
  const p = await openShortChat(760, 520);
  const normal = await p.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const header = document.querySelector('header');
    const footer = document.querySelector('footer');
    const q = document.getElementById('q');
    const bar = document.querySelector('.composer-bar');
    return {
      headerPadTop: cs(header).paddingTop,
      headerPadBottom: cs(header).paddingBottom,
      headerH: Math.round(header.getBoundingClientRect().height),
      footerPadTop: cs(footer).paddingTop,
      footerPadBottom: cs(footer).paddingBottom,
      footerH: Math.round(footer.getBoundingClientRect().height),
      qMinH: cs(q).minHeight,
      qH: Math.round(q.getBoundingClientRect().height),
      barMinH: cs(bar).minHeight,
      barPadTop: cs(bar).paddingTop,
      barPadBottom: cs(bar).paddingBottom,
      flexWrap: cs(bar).flexWrap,
      hstatus: cs(document.querySelector('.hstatus')).display,
    };
  });
  check(
    'a normal 520px pane keeps the original header and footer metrics',
    normal.headerPadTop === '8px' &&
      normal.headerPadBottom === '7px' &&
      normal.headerH === 73 &&
      normal.footerPadTop === '8px' &&
      normal.footerPadBottom === '8px' &&
      normal.footerH === 137,
    normal,
  );
  check(
    'a normal 520px pane keeps the original composer box and toolbar',
    normal.qMinH === '56px' &&
      normal.qH === 79 &&
      normal.barMinH === '36px' &&
      normal.barPadTop === '6px' &&
      normal.barPadBottom === '4px' &&
      normal.flexWrap === 'nowrap' &&
      normal.hstatus === 'flex',
    normal,
  );

  // The compact rules start exactly at 300px and not above it.
  const at = async (height) => {
    await p.setViewportSize({ width: 760, height });
    await p.waitForTimeout(80);
    return await p.evaluate(() => ({
      headerPadTop: getComputedStyle(document.querySelector('header')).paddingTop,
      qMinH: getComputedStyle(document.getElementById('q')).minHeight,
    }));
  };
  const at300 = await at(300);
  const at301 = await at(301);
  check(
    '300px height uses the compact paddings and one-line box',
    at300.headerPadTop === '4px' && at300.qMinH === '36px',
    at300,
  );
  check(
    '301px height keeps the normal paddings and box',
    at301.headerPadTop === '8px' && at301.qMinH === '56px',
    at301,
  );
  checkPageClean(p, 'normal height boundary');
  await p.close();
}

await finish('scroll');
