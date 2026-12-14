/**
 * The GitHub Copilot card renders ONE state (2026-12-11, second round).
 *
 * The founder's window showed "Connected" and "You are not signed in to GitHub
 * Copilot in this window." at the same time: the page combined three booleans
 * (models, stored connection, session) itself, and the silent session lookup
 * disagreed with the models Copilot was actually serving. The host now derives
 * `copilot.status` — ready / not-started / signed-out — and the page renders
 * only that. These checks post the exact payloads that produced the defect.
 */
import { check, page, checkPageClean, finish, S } from './plib.mjs';

const MODELS = [
  { id: 'gpt-4o-mini', name: 'GPT-4o mini', family: 'gpt-4o-mini', maxInputTokens: 128000 },
  { id: 'copilot-utility', name: 'Utility', family: 'utility', maxInputTokens: 128000 },
];

const copilot = (over) => ({
  experimental: true,
  hostAvailable: true,
  status: 'signed-out',
  githubSignedIn: false,
  signedIn: false,
  connected: false,
  waiting: false,
  extension: { present: true, active: true },
  models: [],
  excluded: [],
  ...(over || {}),
});

const settings = (cop) => S({ open: true, copilot: cop });

const cardText = (p) => p.evaluate(() => {
  const c = [...document.querySelectorAll('.conn')]
    .find((x) => (x.textContent || '').includes('GitHub Copilot'));
  return c ? (c.textContent || '').replace(/\s+/g, ' ').trim() : null;
});

const buttons = (p) => p.evaluate(() => {
  const c = [...document.querySelectorAll('.conn')]
    .find((x) => (x.textContent || '').includes('GitHub Copilot'));
  return c ? [...c.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) : [];
});

const chip = (p) => p.evaluate(() => {
  const c = [...document.querySelectorAll('.conn')]
    .find((x) => (x.textContent || '').includes('GitHub Copilot'));
  const s = c && c.querySelector('.cstat');
  return s ? (s.textContent || '').trim() : null;
});

/* ---- the exact contradictory payload: models served, session lookup says no */

{
  const p = await page(620, settings(copilot({
    status: 'ready',
    githubSignedIn: false,
    signedIn: true,
    connected: true,
    models: MODELS,
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  const state = await chip(p);
  check('contradictory payload: the card is drawn', typeof text === 'string', text);
  check(
    'contradictory payload: no signed-out sentence',
    text !== null && !/not signed in/i.test(text),
    text,
  );
  check(
    'contradictory payload: no Sign in button',
    !btns.some((b) => /sign in/i.test(b)),
    btns,
  );
  check('contradictory payload: the chip says Connected', state === 'Connected', state);
  check(
    'contradictory payload: the card says it is ready',
    text !== null && /Ready/.test(text),
    text,
  );
  check(
    'contradictory payload: the one-time consent sentence is shown',
    text !== null &&
      /VS Code asks once for permission to use Copilot — when Plato checks the models, or on your first message\./.test(text),
    text,
  );
  checkPageClean(p, 'contradictory payload');
  await p.close();
}

/* ------------------------ not-offered models: collapsed line and disclosure */

const LONG_REFUSAL =
  'This model is unavailable because the platform explains the reason at length, with enough detail that the sentence runs well past one hundred and twenty characters in total.';
const TRUNCATED = LONG_REFUSAL.slice(0, 120).trimEnd() + '\u2026';

const EXCLUDED = (n) => Array.from({ length: n }, (_, i) => {
  if (i === 0) {
    // Mapped: the label says it; no detail.
    return { id: 'gpt-5.6-luna', reason: 'Reserved by VS Code for its own use' };
  }
  if (i === 1) {
    // Unmapped but short: the payload sends the same text again, and the page
    // must not draw it twice.
    return {
      id: 'model-1',
      reason: 'Auto mode needs a prompt or a command to route a request.',
      detail: 'Auto mode needs a prompt or a command to route a request.',
    };
  }
  // Unmapped and long: the reason is cut, the detail carries the full text.
  return { id: 'model-' + i, reason: TRUNCATED, detail: LONG_REFUSAL };
});

const readyWith = (excluded, over) => settings(copilot({
  status: 'ready',
  githubSignedIn: true,
  signedIn: true,
  connected: true,
  models: MODELS,
  excluded,
  ...(over || {}),
}));

const exclusionState = (p) => p.evaluate(() => {
  const c = [...document.querySelectorAll('.conn')]
    .find((x) => (x.textContent || '').includes('GitHub Copilot'));
  const t = c && c.querySelector('.excluded-toggle');
  const list = c && c.querySelector('.excluded-list');
  const rows = list ? [...list.querySelectorAll('.excluded-row')].map((r) => ({
    id: (r.querySelector('.excluded-id') || {}).textContent,
    reason: (r.querySelector('.excluded-reason') || {}).textContent,
    detail: r.querySelector('.excluded-detail')
      ? r.querySelector('.excluded-detail').textContent
      : null,
    padTop: getComputedStyle(r).paddingTop,
    padBottom: getComputedStyle(r).paddingBottom,
    marginTop: getComputedStyle(r).marginTop,
    idMb: r.querySelector('.excluded-id')
      ? getComputedStyle(r.querySelector('.excluded-id')).marginBottom
      : null,
    reasonMt: r.querySelector('.excluded-reason')
      ? getComputedStyle(r.querySelector('.excluded-reason')).marginTop
      : null,
  })) : [];
  const style = list ? getComputedStyle(list) : null;
  return {
    label: t ? t.textContent : null,
    expanded: t ? t.getAttribute('aria-expanded') : null,
    hidden: list ? list.hidden : null,
    rows,
    maxHeight: style ? style.maxHeight : null,
    overflowY: style ? style.overflowY : null,
    scrollHeight: list ? list.scrollHeight : 0,
    clientHeight: list ? list.clientHeight : 0,
  };
});

{
  const p = await page(620, readyWith(EXCLUDED(3)));
  const before = await exclusionState(p);
  check(
    'not offered: collapsed line counts three models',
    before.label === '3 models are not available for agent runs',
    before.label,
  );
  check('not offered: collapsed by default', before.expanded === 'false' && before.hidden === true, before);
  await p.evaluate(() => {
    const c = [...document.querySelectorAll('.conn')]
      .find((x) => (x.textContent || '').includes('GitHub Copilot'));
    c.querySelector('.excluded-toggle').click();
  });
  await p.waitForTimeout(120);
  const after = await exclusionState(p);
  check('not offered: a click expands it', after.expanded === 'true' && after.hidden === false, after);
  check('not offered: every row is shown', after.rows.length === 3, after.rows.length);
  check(
    'not offered: the row names id and short reason',
    after.rows[0].id === 'gpt-5.6-luna' &&
      after.rows[0].reason === 'Reserved by VS Code for its own use',
    after.rows[0],
  );
  check(
    'not offered: a mapped refusal draws NO detail row',
    after.rows[0].detail === null,
    after.rows[0],
  );
  check(
    'not offered: a short fallback is not repeated',
    after.rows[1].reason === 'Auto mode needs a prompt or a command to route a request.' &&
      after.rows[1].detail === null,
    after.rows[1],
  );
  check(
    'not offered: a truncated reason keeps the full sentence beneath it',
    after.rows[2].reason === TRUNCATED && after.rows[2].detail === LONG_REFUSAL,
    after.rows[2],
  );
  check(
    'not offered: rows breathe — 8px padding, 10px gap, 2px/4px inside',
    after.rows[0].padTop === '8px' && after.rows[0].padBottom === '8px' &&
      after.rows[1].marginTop === '10px' &&
      after.rows[0].idMb === '2px' && after.rows[0].reasonMt === '4px',
    {
      pad: after.rows[0].padTop,
      gap: after.rows[1].marginTop,
      idMb: after.rows[0].idMb,
      reasonMt: after.rows[0].reasonMt,
    },
  );
  checkPageClean(p, 'not offered (3)');
  await p.close();
}

{
  const p = await page(620, readyWith(EXCLUDED(7)));
  await p.evaluate(() => {
    const c = [...document.querySelectorAll('.conn')]
      .find((x) => (x.textContent || '').includes('GitHub Copilot'));
    c.querySelector('.excluded-toggle').click();
  });
  await p.waitForTimeout(120);
  const seven = await exclusionState(p);
  check('not offered: seven rows are drawn', seven.rows.length === 7, seven.rows.length);
  check(
    'not offered: the list is capped at 240 px',
    seven.maxHeight === '240px',
    seven.maxHeight,
  );
  check(
    'not offered: the list scrolls when it exceeds five rows',
    seven.overflowY === 'auto' && seven.scrollHeight > seven.clientHeight,
    { h: seven.scrollHeight, c: seven.clientHeight },
  );
  check(
    'not offered: the header sits outside the scroller',
    await p.evaluate(() => {
      const c = [...document.querySelectorAll('.conn')]
        .find((x) => (x.textContent || '').includes('GitHub Copilot'));
      const t = c.querySelector('.excluded-toggle');
      const l = c.querySelector('.excluded-list');
      return !!t && !!l && !l.contains(t);
    }),
  );
  checkPageClean(p, 'not offered (7)');
  await p.close();
}

/* --------------------------------- SIGNING IN: the attempt, not the old state */

{
  const p = await page(620, settings(copilot({
    status: 'signing-in',
    signingIn: true,
    githubSignedIn: false,
    signedIn: false,
    connected: false,
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  const state = await chip(p);
  const live = await p.evaluate(() => {
    const c = [...document.querySelectorAll('.conn')]
      .find((x) => (x.textContent || '').includes('GitHub Copilot'));
    const n = c && c.querySelector('.note[aria-live]');
    return n ? { live: n.getAttribute('aria-live'), role: n.getAttribute('role'), spin: !!n.querySelector('.spin') } : null;
  });
  check('signing in: the attempt is named', text !== null && /Signing in with GitHub/.test(text), text);
  check('signing in: no signed-out sentence', text !== null && !/not signed in/i.test(text), text);
  check('signing in: no buttons', btns.length === 0, btns);
  check('signing in: the chip says Signing in', state === 'Signing in', state);
  check(
    'signing in: the spinner is announced',
    live !== null && live.live === 'polite' && live.role === 'status' && live.spin,
    live,
  );
  checkPageClean(p, 'signing in');
  await p.close();
}

/* -------------------------------- signed out: the sentence and the one action */

{
  const p = await page(620, settings(copilot({
    status: 'signed-out',
    githubSignedIn: false,
    signedIn: false,
    connected: false,
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  const state = await chip(p);
  check(
    'signed out: the sentence is shown',
    text !== null && /You are not signed in to GitHub Copilot/.test(text),
    text,
  );
  check('signed out: Sign in is offered', btns.some((b) => /sign in/i.test(b)), btns);
  check('signed out: the chip says Signed out', state === 'Signed out', state);
  checkPageClean(p, 'signed out');
  await p.close();
}

/* ---- no models and an UNKNOWN session (failed lookup): installed, not signed out */

{
  const p = await page(620, settings(copilot({
    status: 'not-started',
    githubSignedIn: false,
    signedIn: false,
    connected: false,
    extension: { present: true, active: false },
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  const state = await chip(p);
  check(
    'unknown session: no signed-out sentence',
    text !== null && !/not signed in/i.test(text),
    text,
  );
  check(
    'unknown session: no Sign in button',
    !btns.some((b) => /sign in/i.test(b)),
    btns,
  );
  check(
    'unknown session: the card names the missing step',
    text !== null && /installed but has not started/.test(text),
    text,
  );
  check(
    'unknown session: Open Copilot Chat is offered',
    btns.some((b) => /open copilot chat/i.test(b)),
    btns,
  );
  check('unknown session: the chip says Signed in', state === 'Signed in', state);
  checkPageClean(p, 'unknown session');
  await p.close();
}

/* --------------- Visual Studio: cop.host === 'vs' omits VS Code-only parts */

{
  const p = await page(620, settings(copilot({
    host: 'vs',
    status: 'ready',
    githubSignedIn: true,
    signedIn: true,
    connected: true,
    models: MODELS,
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  check(
    'VS ready: the card shows ready with the models',
    text !== null && /Ready/.test(text) && /Models — 2 available/.test(text),
    text,
  );
  check(
    'VS ready: no consent sentence (probe showed no dialog)',
    text !== null && !/asks once for permission/.test(text),
    text,
  );
  check('VS ready: no VS Code wording', text !== null && !/VS Code/.test(text), text);
  check('VS ready: no buttons', btns.length === 0, btns);
  checkPageClean(p, 'VS ready');
  await p.close();
}

{
  const p = await page(620, settings(copilot({
    host: 'vs',
    status: 'signed-out',
    githubSignedIn: false,
    signedIn: false,
    connected: false,
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  check(
    'VS signed out: the state is shown',
    text !== null && /You are not signed in to GitHub Copilot/.test(text),
    text,
  );
  check(
    'VS signed out: no Sign in button without a known route',
    !btns.some((b) => /sign in/i.test(b)),
    btns,
  );
  checkPageClean(p, 'VS signed out');
  await p.close();
}

{
  const p = await page(620, settings(copilot({
    host: 'vs',
    status: 'not-started',
    githubSignedIn: true,
    signedIn: false,
    connected: false,
    extension: { present: true, active: false },
  })));
  const text = await cardText(p);
  const btns = await buttons(p);
  check(
    'VS not-started: no installed-but-not-started sentence',
    text !== null && !/installed but has not started/.test(text),
    text,
  );
  check(
    'VS not-started: no browser-window sentence or VS Code wording',
    text !== null && !/browser opened|VS Code/.test(text),
    text,
  );
  check(
    'VS not-started: Check again is offered and Reload is not',
    btns.includes('Check again') && !btns.some((b) => /reload/i.test(b)),
    btns,
  );
  checkPageClean(p, 'VS not-started');
  await p.close();
}

await finish('copilot card');
