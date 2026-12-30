import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, page, finish, checkPageClean } from './plib.mjs';
import * as core from '../../packages/core/dist/src/index.js';
import { buildPromptView } from '../../packages/vscode/out/promptView.js';

/**
 * D49jj: the read-only Worker prompt view and the former-default notice card.
 *
 * The view opens from /system-prompt and the Settings → Workers row. It shows
 * every part of the worker prompt in send order — core prompt, bundled
 * guidance with its version, the user's files with counts (absent named as
 * absent), the host paragraphs — with the total size and a soft warning past
 * ~6k tokens, and nothing in it is editable. One real payload is built with
 * core's buildWorkerRole and the host's builder so the page is checked against
 * what the host actually sends.
 */

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

/* A real view: global + project PLATO.md, AGENTS.md, one duplicate, one copy. */
const root = mkdtempSync(join(tmpdir(), 'plato-rv-root-'));
const home = mkdtempSync(join(tmpdir(), 'plato-rv-home-'));
writeFileSync(join(home, 'PLATO.md'), 'Global rule: use tabs.\n', 'utf8');
writeFileSync(join(root, 'PLATO.md'), 'Project rule: pnpm test.\n', 'utf8');
writeFileSync(join(root, 'AGENTS.md'), 'Agents rule.\n', 'utf8');
const env = { platform: 'darwin', shell: '/bin/bash -c', root };
const team = { mode: 'duo', watchers: ['Aristotle'] };
const role = await core.buildWorkerRole({ root, globalConfigDir: home, modeRequest: true, team, env });
const view = buildPromptView({
  role,
  globalText: 'Global rule: use tabs.\n',
  projectText: 'Project rule: pnpm test.\n',
  agentTexts: { 'AGENTS.md': 'Agents rule.\n' },
  modeText: core.modeParagraph(true),
  teamText: core.teamParagraph(team),
  envText: core.environmentParagraph(env),
});

const scene = (p) => p.evaluate(() => {
  const body = document.getElementById('pbody');
  const secs = [...body.querySelectorAll('.psec')].map((s) => ({
    title: ((s.querySelector('h3') || {}).childNodes[0] || {}).textContent || '',
    sub: (s.querySelector('.psub') || {}).textContent || '',
    rows: [...s.querySelectorAll('.prow')].map((r) => ({
      name: (r.querySelector('.pname') || {}).textContent || '',
      state: (r.querySelector('.pstate') || {}).textContent || '',
      former: r.classList.contains('former'),
      button: r.querySelector('button') ? r.querySelector('button').textContent : null,
    })),
    details: [...s.querySelectorAll('details.pdetails')].map((d) => ({
      open: d.open,
      summary: (d.querySelector('summary') || {}).textContent || '',
      text: (d.querySelector('pre') || {}).textContent || '',
    })),
    actions: [...s.querySelectorAll('.pacts button')].map((b) => b.textContent),
  }));
  const total = body.querySelector('.ptotal');
  return {
    shown: document.body.classList.contains('show-prompt'),
    hiddenChat: getComputedStyle(document.getElementById('log')).display,
    pageDisplay: getComputedStyle(document.getElementById('promptPage')).display,
    secs,
    total: total ? total.textContent : '',
    warn: (body.querySelector('.pwarn') || {}).textContent || '',
    editable: body.querySelectorAll('input, textarea, select, [contenteditable="true"]').length,
    overflow: body.scrollWidth - body.clientWidth,
  };
});

/* 1. The view renders read-only, in order, with counts and the total. */
{
  const p = await page(760);
  await post(p, { type: 'system-prompt', view });
  await p.waitForTimeout(200);
  const a = await scene(p);
  check('the prompt page takes the window', a.shown && a.pageDisplay === 'flex' && a.hiddenChat === 'none',
    { shown: a.shown, page: a.pageDisplay, log: a.hiddenChat });
  check('four sections in send order',
    a.secs.map((s) => s.title).join('|')
      === '1 · Core prompt|2 · Built-in guidance|3 · Your files|Host paragraphs',
    a.secs.map((s) => s.title));
  check('the core prompt and bundled guidance name their size and the version badge',
    a.secs[0].sub.includes('No file can change it')
      && a.secs[1].title.includes('Built-in guidance')
      && a.secs[1].sub.includes('cannot replace it'),
    [a.secs[0].sub, a.secs[1].sub]);
  const badge = await p.evaluate(() => (document.querySelectorAll('.pbadge')[1] || {}).textContent || '');
  check('the bundled guidance carries its version',
    badge === 'Version ' + core.BUNDLED_GUIDANCE_VERSION, badge);
  check('the user files list both PLATO.md files then the agents candidates',
    a.secs[2].rows.map((r) => r.name).join('|')
      === '~/.plato/PLATO.md|PLATO.md|AGENTS.md|.github/AGENTS.md|CLAUDE.md|.claude/CLAUDE.md',
    a.secs[2].rows.map((r) => r.name));
  check('present files show a character count, absent files are named absent',
    a.secs[2].rows[0].state === '23 characters — added'
      && a.secs[2].rows[3].state === 'Not found — nothing added.',
    a.secs[2].rows.map((r) => r.state));
  check('the host paragraphs are Mode, Team and Environment',
    a.secs[3].rows.map((r) => r.name).join('|') === 'Mode|Team|Environment',
    a.secs[3].rows.map((r) => r.name));
  check('nothing in the view is an editable control', a.editable === 0, a.editable);
  check('the text sits behind closed details toggles, not dumped on the page',
    a.secs[0].details.length === 1 && a.secs[0].details[0].open === false
      && a.secs[0].details[0].text === core.CORE_FIXED_PROMPT
      && a.secs[1].details[0].text === core.DEFAULT_PLATO_BODY,
    a.secs[0].details.map((d) => d.summary));
  check('the view offers Edit my PLATO.md',
    a.secs[2].actions.length === 1 && a.secs[2].actions[0] === 'Edit my PLATO.md',
    a.secs[2].actions);
  check('the total instruction size is shown with no warning under the limit',
    a.total.includes('Total instructions:')
      && a.total.includes(view.total.chars.toLocaleString('en-US') + ' characters')
      && a.total.includes(view.total.tokens.toLocaleString('en-US') + ' tokens')
      && a.warn === '',
    a.total);
  check('the page does not scroll sideways', a.overflow <= 0, a.overflow);

  await p.click('.pacts button');
  await p.waitForTimeout(100);
  const posted = await p.evaluate(() => window.__posted.filter((m) => m.type === 'plato-edit'));
  check('Edit my PLATO.md posts plato-edit', posted.length === 1, posted);

  await p.click('#pback');
  await p.waitForTimeout(100);
  const closed = await p.evaluate(() => ({
    shown: document.body.classList.contains('show-prompt'),
    posted: window.__posted.some((m) => m.type === 'prompt-closed'),
  }));
  check('Back to chat closes the view and tells the host',
    !closed.shown && closed.posted, closed);
  checkPageClean(p, 'view');
  await p.close();
}

/* 2. A former-default copy: warned row with Reset; large files warn on size. */
{
  const p = await page(760);
  const copyView = JSON.parse(JSON.stringify(view));
  copyView.sections[2].rows[1] = {
    name: 'PLATO.md',
    state: 'A copy of a built-in Plato prompt — not sent.',
    tone: 'former',
    action: { label: 'Reset to built-in', message: { type: 'plato-copy-reset', which: 'project' } },
  };
  copyView.total = { chars: 24000, tokens: 6300, warn: 'These instructions take about 6,300 tokens — more than 6,000. Long instructions can crowd out your task; trim your files if you can.' };
  await post(p, { type: 'system-prompt', view: copyView });
  await p.waitForTimeout(200);
  const b = await scene(p);
  check('a former-default file shows the warning row and a Reset button',
    b.secs[2].rows[1].former && b.secs[2].rows[1].button === 'Reset to built-in',
    b.secs[2].rows[1]);
  check('the size warning is shown under the total', b.warn.includes('more than 6,000'), b.warn);
  await p.click('.prow.former button');
  await p.waitForTimeout(100);
  const resetPost = await p.evaluate(() => window.__posted.find((m) => m.type === 'plato-copy-reset'));
  check('the row Reset posts plato-copy-reset for that file',
    resetPost && resetPost.which === 'project', resetPost);
  checkPageClean(p, 'former');
  await p.close();
}

/* 3. The notice card in the chat: sentence, buttons, dismiss, replay. */
{
  const p = await page(760);
  const notice = {
    type: 'prompt-copy',
    which: 'project',
    text: core.formerDefaultNotice({ source: 'disk', path: 'PLATO.md', sha256: '' }),
    editLabel: 'Edit PLATO.md',
  };
  await post(p, notice);
  await p.waitForTimeout(150);
  const card = (q) => q.evaluate(() => {
    const c = document.querySelector('.prompt-copy-card');
    return c ? {
      text: (c.querySelector('p') || {}).textContent || '',
      buttons: [...c.querySelectorAll('.actions button')].map((b) => b.textContent),
      answered: c.classList.contains('answered'),
    } : null;
  });
  const c1 = await card(p);
  check('the notice card shows core\'s sentence with Reset, Edit and Not now',
    c1 && c1.text === notice.text
      && c1.buttons.join('|') === 'Reset to built-in|Edit PLATO.md|Not now'
      && !c1.answered,
    c1);
  await p.click('.prompt-copy-card .actions button:nth-child(3)');
  await p.waitForTimeout(120);
  const c2 = await card(p);
  const dismissed = await p.evaluate(() => window.__posted.find((m) => m.type === 'plato-copy-dismiss'));
  check('Not now posts plato-copy-dismiss for the file and closes the actions',
    dismissed && dismissed.which === 'project' && c2.answered
      && c2.buttons.length === 0,
    { dismissed, c2 });

  // Replay: the card is rebuilt from the log, and a done row closes it.
  await p.evaluate((n) => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'restore', hasConnections: true, title: '',
    log: [
      { k: 'msg', cls: 'you', who: 'You', text: 'hi' },
      { k: 'prompt-copy-open', which: n.which, text: n.text, editLabel: n.editLabel },
    ],
  } })), notice);
  await p.waitForTimeout(220);
  const c3 = await card(p);
  check('reload rebuilds the notice card from the log', c3 && c3.text === notice.text && !c3.answered, c3);
  await p.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'restore', hasConnections: true, title: '',
    log: [
      { k: 'msg', cls: 'you', who: 'You', text: 'hi' },
      { k: 'prompt-copy-open', which: 'project', text: 'x', editLabel: 'Edit PLATO.md' },
      { k: 'prompt-copy-done' },
    ],
  } })));
  await p.waitForTimeout(220);
  const c4 = await card(p);
  check('a card that was answered replays without its actions', c4 && c4.answered && c4.buttons.length === 0, c4);
  checkPageClean(p, 'notice');
  await p.close();
}

console.log('');
await finish('promptview');
