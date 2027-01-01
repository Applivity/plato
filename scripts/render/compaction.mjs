/**
 * D49it: the Context (compaction) settings section.
 *
 * The founder found the compaction text cryptic and the two browser checkboxes
 * wrong. The section now uses Plato's own toggle switch (beh(), the same
 * control as the Others switch) inside a .duo box, with plain copy and the
 * explanation behind the '?' button:
 *   - intro and slider label are plain words;
 *   - both preferences are .sw switches, not native checkboxes;
 *   - the hover tips carry the drafted sentences;
 *   - clicking each switch posts its own setting;
 *   - the short label never wraps, even at 300px.
 */
import { check, page, openAll, finish, checkPageClean, S } from './plib.mjs';

const posted = (p) => p.evaluate(() => window.__posted.slice());
const clearPosted = (p) => p.evaluate(() => { window.__posted.length = 0; });

const COMPACTION = {
  compaction: { mode: 'auto', threshold: 0.8, idle: false, hideBeforeSummary: true },
};

const INTRO = "Plato summarises older messages automatically when the conversation reaches this share of the model's context window. You can also summarise at any time with /compact.";
const IDLE_HELP = 'After an hour with no activity, once the chat holds at least 200,000 tokens, Plato summarises the earlier messages. Off by default.';
const HIDE_HELP = 'Once Plato has summarised a chat, the messages before the summary are hidden and the summary line stays in their place. Nothing is deleted. Click Show earlier messages on that line to read them in this chat; after a reload they are hidden again.';

const readSection = (p) => p.evaluate(() => {
  const sec = [...document.querySelectorAll('#sbody .sec')]
    .find((s) => (s.getAttribute('data-sec') || '') === 'context');
  if (!sec) return null;
  const sw = [...sec.querySelectorAll('.beh')].map((b) => {
    const help = b.querySelector('.help');
    let tip = null;
    if (help) {
      help.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      const t = [...document.querySelectorAll('div')]
        .find((d) => d.style.position === 'fixed' && d.style.zIndex === '9999');
      tip = t && t.style.display === 'block' ? t.textContent : null;
      help.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    }
    const input = b.querySelector('.sw input');
    const txt = b.querySelector('.swtxt');
    return {
      text: txt ? txt.textContent : null,
      tip,
      checked: input ? input.checked : null,
      inSw: !!input && !!input.closest('.sw'),
      lines: txt ? txt.getClientRects().length : 0,
    };
  });
  return {
    intro: (sec.querySelector('.secbody > .shelp') || {}).textContent || null,
    thresholdLabel: (sec.querySelector('.row label') || {}).textContent || null,
    live: (sec.querySelector('.liveval') || {}).textContent || null,
    inDuo: !!sec.querySelector('.secbody > .duo'),
    rawBoxes: [...sec.querySelectorAll('input[type=checkbox]')]
      .filter((i) => !i.closest('.sw')).length,
    switches: sw,
  };
});

// A. The section renders with switches and plain copy.
{
  const p = await page(720, S(COMPACTION));
  await openAll(p);
  const s = await readSection(p);
  check('the Context section exists', s !== null, s);
  check('the intro explains automatic summarising and /compact', s.intro === INTRO, s.intro);
  check('the slider label is plain', s.thresholdLabel === 'Summarise at', s.thresholdLabel);
  check('the slider still shows the stored value', s.live === '80% of context', s.live);
  check('the controls sit in a .duo box', s.inDuo === true, s.inDuo);
  check('no native checkbox remains', s.rawBoxes === 0 && s.switches.length === 2, s);
  check('both preferences are .sw switches',
    s.switches.every((x) => x.inSw === true), s.switches);
  check('the idle switch is labelled and off',
    s.switches[0].text === 'Compact while idle' && s.switches[0].checked === false,
    s.switches[0]);
  check('the hide switch is labelled and on',
    s.switches[1].text === 'Hide earlier messages' && s.switches[1].checked === true,
    s.switches[1]);
  check('the idle help is the plain drafted sentence', s.switches[0].tip === IDLE_HELP, s.switches[0].tip);
  check('the hide help says what the user sees, nothing is deleted, and the reload', s.switches[1].tip === HIDE_HELP, s.switches[1].tip);
  checkPageClean(p, 'rendered');
  await p.close();
}

// B. Each switch posts its own setting.
{
  const p = await page(720, S(COMPACTION));
  await openAll(p);
  await clearPosted(p);
  await p.evaluate(() => {
    const sec = [...document.querySelectorAll('#sbody .sec')]
      .find((s) => s.getAttribute('data-sec') === 'context');
    const inputs = [...sec.querySelectorAll('.beh .sw input')];
    inputs[0].click();
    inputs[1].click();
  });
  await p.waitForTimeout(150);
  const all = await posted(p);
  check('the idle switch posts set-compaction-idle true',
    all.some((m) => m.type === 'set-compaction-idle' && m.value === true), all);
  check('the hide switch posts set-hide-before-summary false',
    all.some((m) => m.type === 'set-hide-before-summary' && m.value === false), all);
  checkPageClean(p, 'toggle');
  await p.close();
}

// C. A re-render from the stored values shows the switches as stored.
{
  const p = await page(720, S({ compaction: { mode: 'auto', threshold: 0.65, idle: true, hideBeforeSummary: false } }));
  await openAll(p);
  const s = await readSection(p);
  check('the idle switch follows the stored value', s.switches[0].checked === true, s.switches[0]);
  check('the hide switch follows the stored value', s.switches[1].checked === false, s.switches[1]);
  check('the slider follows the stored value', s.live === '65% of context', s.live);
  checkPageClean(p, 'stored values');
  await p.close();
}

// D. The short label stays on one line at the narrowest column.
{
  const p = await page(300, S(COMPACTION));
  await openAll(p);
  const s = await readSection(p);
  check('the hide label does not wrap at 300px',
    s.switches[1].lines === 1, s.switches[1]);
  const overflow = await p.evaluate(() => {
    const b = document.getElementById('sbody');
    return b.scrollWidth - b.clientWidth;
  });
  check('nothing overflows sideways', overflow <= 2, overflow);
  checkPageClean(p, 'narrow');
  await p.close();
}

// E. D49kz: the ring popover's Compact button is labelled with a word and
//    relies on the native title only (no custom #ctxb-tt bubble).
{
  const p = await page(720, S(COMPACTION));
  const r = await p.evaluate(() => {
    const b = document.getElementById('ctxb-cnow');
    return {
      text: b ? b.textContent.trim() : null,
      hasSvg: b ? !!b.querySelector('svg') : false,
      title: b ? b.getAttribute('title') : null,
      tt: document.getElementById('ctxb-tt') !== null,
      htmlHasTt: document.documentElement.innerHTML.includes('ctxb-tt'),
    };
  });
  check('the Compact button shows the word Compact beside its icon',
    r.text === 'Compact' && r.hasSvg === true, r);
  check('it keeps the native title Compact now', r.title === 'Compact now', r);
  check('no custom tooltip bubble exists for it', r.tt === false && r.htmlHasTt === false, r);
  // D49ld: the Context block above the Compaction controls reads the plain
  // labels, with the limits below the hairline.
  const labels = await p.evaluate(() => {
    const b = document.getElementById('contextBreakdown');
    const out = [];
    for (const k of b.children) {
      if (k.id === 'ctxb-compaction') break;
      if (k.classList.contains('row')) out.push((k.querySelector('.lbl') || {}).textContent || '');
      else if (k.classList.contains('ctxsep')) out.push('---');
    }
    return out;
  });
  check('the Context block labels are the plain words with one divider',
    labels.join('|') === 'next message|base prompt|tool definitions|tool results|summary|your messages|Plato’s replies|---|context window|last request (actual)',
    labels);
  checkPageClean(p, 'compact label');
  await p.close();
}

await finish('compaction settings');
