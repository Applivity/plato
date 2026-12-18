/**
 * 2026-12-18: session-approval explanation, run status and the page heartbeat.
 *
 *   - live and replayed tool rows carry `approvalNote` behind a "?" help
 *     button whose accessible name is "Why Plato did not ask"; the summary
 *     button has no such button, and clicking the help does not close the
 *     chain;
 *   - the status bar says what is being done only while a call is requested
 *     or allowed, and returns to "Plato is thinking" on done/denied/declined
 *     and on a turn boundary;
 *   - the page posts a heartbeat while busy and stays quiet while idle.
 */
import {
  check,
  page,
  finish,
  checkPageClean,
  S,
  TOOL_WORDS_MSG,
  toolWordsForView,
} from './plib.mjs';

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const NOTE = 'You allowed every edit this session, so Plato did not ask.';

const openPage = async () => {
  const p = await page(760, S({ open: false }));
  await post(p, TOOL_WORDS_MSG);
  return p;
};

const openChain = (p) => p.evaluate(() => {
  const btn = document.querySelector('.msg.tool-summary');
  if (btn) btn.click();
});
const chain = (p) => p.evaluate(() => {
  const btn = document.querySelector('.msg.tool-summary');
  const det = document.querySelector('.tool-detail');
  if (!btn || !det) return null;
  const rows = [...det.querySelectorAll('.tool-row')].map((r) => {
    const help = r.querySelector('button.help');
    return {
      text: r.textContent,
      helpLabel: help ? help.getAttribute('aria-label') : null,
      helpTitle: help ? help.textContent : null,
    };
  });
  return {
    summaryText: btn.textContent,
    summaryHelp: btn.querySelectorAll('button.help').length,
    expanded: btn.getAttribute('aria-expanded'),
    hidden: det.hidden,
    rows,
  };
});
const status = (p) => p.evaluate(() => {
  const t = document.querySelector('#statusbar .stext');
  return t ? t.textContent : null;
});

/* 1. live tool rows */
{
  const p = await openPage();
  await post(p, { type: 'md', text: '<p>Checking files.</p>' });
  await post(p, { type: 'turn' });
  await post(p, {
    type: 'tool', tool: 'write_file', phase: 'done', ok: true,
    digest: 'session-a.txt', ms: 80,
  });
  await post(p, {
    type: 'tool', tool: 'write_file', phase: 'done', ok: true,
    digest: 'session-b.txt', ms: 140, approvalNote: NOTE,
  });
  await p.waitForTimeout(650);
  await openChain(p);
  await p.waitForTimeout(80);
  let c = await chain(p);
  check('the live chain has both rows', c !== null && c.rows.length === 2, c);
  check(
    'the summary button carries no help button',
    c.summaryHelp === 0 &&
      c.summaryText === '2 calls · 2 files written · 220ms',
    c,
  );
  check(
    'the card-answered row has no help button',
    c.rows[0].helpLabel === null,
    c.rows[0],
  );
  check(
    'the auto-approved row has the "Why Plato did not ask" help button',
    c.rows[1].helpLabel === 'Why Plato did not ask' && c.rows[1].helpTitle === '?',
    c.rows[1],
  );

  const tip = await p.evaluate(() => {
    const help = document.querySelectorAll('.tool-row')[1].querySelector('button.help');
    help.focus();
    const t = document.getElementById('tooltip') || document.querySelector('.help-tip');
    const all = [...document.querySelectorAll('div')].filter((d) =>
      d.style.display === 'block' && d.textContent ===
        'You allowed every edit this session, so Plato did not ask.');
    return all.length > 0;
  });
  check('focusing the help shows the explanation text', tip === true, tip);

  await p.evaluate(() => {
    document.querySelectorAll('.tool-row')[1].querySelector('button.help').click();
  });
  await p.waitForTimeout(80);
  c = await chain(p);
  check(
    'clicking the help does not toggle the chain shut',
    c.expanded === 'true' && c.hidden === false,
    c,
  );
  checkPageClean(p, 'live approval note');
  await p.close();
}

/* 2. replay from the stored log */
{
  const p = await openPage();
  await post(p, {
    type: 'restore',
    log: [
      { k: 'msg', cls: 'you', who: 'You', text: 'Write a and b.' },
      {
        k: 'tool', tool: 'write_file', phase: 'done', ok: true,
        digest: 'session-a.txt', ms: 80,
      },
      {
        k: 'tool', tool: 'write_file', phase: 'done', ok: true,
        digest: 'session-b.txt', ms: 140, approvalNote: NOTE,
      },
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'Done.' },
    ],
    hasConnections: true,
    model: 'm1',
  });
  await p.waitForTimeout(120);
  await openChain(p);
  await p.waitForTimeout(80);
  const c = await chain(p);
  check('the replayed chain has both rows', c !== null && c.rows.length === 2, c);
  check(
    'replay keeps the help only on the row that had a note',
    c.rows[0].helpLabel === null &&
      c.rows[1].helpLabel === 'Why Plato did not ask',
    c.rows,
  );
  check(
    'the replayed summary button has no help button',
    c.summaryHelp === 0,
    c,
  );
  const tipText = await p.evaluate(() => {
    const help = document.querySelectorAll('.tool-row')[1].querySelector('button.help');
    help.focus();
    return [...document.querySelectorAll('div')].filter((d) =>
      d.style.display === 'block' && d.textContent.includes('You allowed every edit this session'),
    ).length;
  });
  check('focusing the replayed help shows the explanation', tipText > 0, tipText);
  checkPageClean(p, 'replay approval note');
  await p.close();
}

/* 3. status words follow the call phase */
{
  const words = toolWordsForView();
  const p = await openPage();
  await post(p, { type: 'queue-run', text: 'Run a command.' });
  await p.waitForTimeout(60);
  check('a queued run starts thinking', (await status(p)) === 'Plato is thinking', await status(p));

  await post(p, { type: 'tool', tool: 'shell', phase: 'requested' });
  await p.waitForTimeout(60);
  check(
    'a requested call shows its doing-words',
    (await status(p)) === words.shell.doing,
    await status(p),
  );
  await post(p, { type: 'tool', tool: 'shell', phase: 'allowed' });
  await p.waitForTimeout(60);
  check(
    'an allowed call keeps its doing-words',
    (await status(p)) === words.shell.doing,
    await status(p),
  );
  await post(p, { type: 'tool', tool: 'shell', phase: 'done', ok: true, digest: 'true', ms: 10 });
  await p.waitForTimeout(60);
  check(
    'a finished call returns to "Plato is thinking"',
    (await status(p)) === 'Plato is thinking',
    await status(p),
  );

  await post(p, { type: 'tool', tool: 'write_file', phase: 'requested' });
  await p.waitForTimeout(60);
  await post(p, { type: 'tool', tool: 'write_file', phase: 'denied', digest: 'x.txt' });
  await p.waitForTimeout(60);
  check(
    'a denied call returns to "Plato is thinking"',
    (await status(p)) === 'Plato is thinking',
    await status(p),
  );

  await post(p, { type: 'tool', tool: 'shell', phase: 'requested' });
  await p.waitForTimeout(60);
  await post(p, { type: 'tool', tool: 'shell', phase: 'declined', digest: 'rm' });
  await p.waitForTimeout(60);
  check(
    'a declined call returns to "Plato is thinking"',
    (await status(p)) === 'Plato is thinking',
    await status(p),
  );

  await post(p, { type: 'md', text: '<p>Working.</p>' });
  await p.waitForTimeout(60);
  check('streaming says writing', (await status(p)) === 'writing', await status(p));
  await post(p, { type: 'turn' });
  await p.waitForTimeout(60);
  check(
    'a turn boundary returns to "Plato is thinking"',
    (await status(p)) === 'Plato is thinking',
    await status(p),
  );
  checkPageClean(p, 'status words');
  await p.close();
}

/* 4. heartbeat while busy only */
{
  const p = await openPage();
  await p.waitForTimeout(2200);
  let beats = await p.evaluate(() => window.__posted.filter((m) => m.type === 'hb').length);
  check('an idle page posts no heartbeat', beats === 0, beats);
  await post(p, { type: 'queue-run', text: 'Stay busy.' });
  await p.waitForTimeout(2300);
  const posted = await p.evaluate(() => window.__posted.filter((m) => m.type === 'hb'));
  check(
    'a busy page posts heartbeats with a timestamp',
    posted.length >= 1 && posted.every((m) => typeof m.t === 'number' && m.t > 0),
    posted,
  );
  checkPageClean(p, 'heartbeat');
  await p.close();
}

await finish('toolnote');
