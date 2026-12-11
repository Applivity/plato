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
      /VS Code asks once for permission to use Copilot, on your first message\./.test(text),
    text,
  );
  checkPageClean(p, 'contradictory payload');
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

await finish('copilot card');
