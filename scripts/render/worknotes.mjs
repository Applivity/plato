import { check, page, finish, checkPageClean, TOOL_WORDS_MSG } from './plib.mjs';

/**
 * D49je / D49jv / D49ki: Thoughts.
 *
 * The model's narration from a turn that also calls tools is muted and folded
 * into one quiet block instead of standing as an answer:
 *   - consecutive work rows are ONE block; the header reads "Thought" for one
 *     line and "Thoughts" for more, followed by the summed thinking time like
 *     a tool row ("Thought · 1.2s", "Thoughts · 3.4s"), with no line count;
 *     a note without a time (an old stored row) turns the time off;
 *   - it must not read like the tool chain (a muted monospace line with a
 *     chevron): the block has a 2px accent left rule and a three-dot glyph
 *     beside muted proportional small text (not italic, no background tint),
 *     while the tool chain keeps its look;
 *   - a click opens the same rendered markdown, muted and smaller than the
 *     answer; a second click closes it again;
 *   - live: the newest block is OPEN while the run works and collapses when
 *     the next element arrives (tool chain, notice, answer, card); each added
 *     note updates the header time; a block the user toggled by hand is left
 *     as they left it;
 *   - replay (reload / History) shows every block collapsed and the same
 *     times; an old log without any work rows renders exactly as before.
 */

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const replay = async (p, log) => {
  await post(p, { type: 'restore', log, hasConnections: true, title: '' });
  await p.waitForTimeout(260);
};

const clickHead = (p, i) => p.evaluate((n) => {
  const heads = document.querySelectorAll('.work-block .msg.work-summary');
  if (heads[n]) { heads[n].click(); }
}, i);

const scene = (p) => p.evaluate(() => {
  const blocks = [...document.querySelectorAll('.work-block')].map((w) => {
    const head = w.querySelector('.msg.work-summary');
    const body = w.querySelector('.work-body');
    const glyph = head ? head.querySelector('.think-glyph') : null;
    const glyphSvg = glyph ? glyph.querySelector('svg') : null;
    const glyphBox = glyph ? glyph.getBoundingClientRect() : null;
    const notes = [...w.querySelectorAll('.work-note')];
    const cs = head ? getComputedStyle(head) : null;
    const ws = getComputedStyle(w);
    return {
      headTag: head ? head.tagName : '',
      headText: head ? head.textContent : '',
      headTitle: head ? head.title : '',
      expanded: head ? head.getAttribute('aria-expanded') : '',
      hidden: body ? body.hidden : null,
      open: w.classList.contains('open'),
      notes: notes.map((n) => n.innerHTML),
      noteSize: notes[0] ? getComputedStyle(notes[0]).fontSize : '',
      noteColor: notes[0] ? getComputedStyle(notes[0]).color : '',
      headSize: cs ? cs.fontSize : '',
      headColor: cs ? cs.color : '',
      headStyle: cs ? cs.fontStyle : '',
      headFamily: cs ? cs.fontFamily : '',
      hasChev: head ? head.querySelector('.chev') !== null : false,
      glyph: glyphBox ? { w: glyphBox.width, h: glyphBox.height } : null,
      glyphSvg: glyphSvg ? getComputedStyle(glyphSvg).display : null,
      card: {
        borderLeftWidth: ws.borderLeftWidth,
        borderLeftColor: ws.borderLeftColor,
        background: ws.backgroundColor,
        paddingLeft: ws.paddingLeft,
      },
    };
  });
  const tool = document.querySelector('.msg.tool-summary');
  const tcs = tool ? getComputedStyle(tool) : null;
  const tws = tool && tool.parentElement ? getComputedStyle(tool.parentElement) : null;
  const answer = document.querySelector('.msg.bot:not(.work-note)');
  const fin = document.querySelector('.msg.fin');
  const order = [...document.getElementById('log').children].map((c) => {
    if (c.classList.contains('work-block')) return 'work';
    if (c.classList.contains('tool-chain')) return 'tools';
    if (c.classList.contains('msg')) {
      return [...c.classList].filter((x) => x !== 'msg').join('.');
    }
    return c.tagName;
  });
  return {
    blocks,
    order,
    tool: tool ? {
      text: tool.textContent,
      family: tcs.fontFamily,
      style: tcs.fontStyle,
      size: tcs.fontSize,
      borderLeftWidth: tws ? tws.borderLeftWidth : '',
      background: tws ? tws.backgroundColor : '',
    } : null,
    answer: answer ? answer.textContent : '',
    answerSize: answer ? getComputedStyle(answer).fontSize : '',
    answerColor: answer ? getComputedStyle(answer).color : '',
    fin: fin ? fin.textContent : '',
  };
});

const transparent = (bg) =>
  bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent' || /,\s*0\)$/.test(bg);

/* A. Reload / History replay: consecutive work rows are one collapsed block,
      the header says Thought / Thoughts and the summed time. */
{
  const p = await page(760);
  await post(p, TOOL_WORDS_MSG);
  await replay(p, [
    { k: 'msg', cls: 'you', who: 'You', text: 'fix the test' },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Let me read the file.', ms: 600,
      html: '<p>Let me read the file.</p>' },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Let me check the **other** file.', ms: 600,
      html: '<p>Let me check the <strong>other</strong> file.</p>' },
    { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'src/app.ts', ms: 20 },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'One more look.', ms: 1200,
      html: '<p>One more look.</p>' },
    { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'src/util.ts', ms: 20 },
    { k: 'msg', cls: 'bot', who: 'Plato', text: 'Done.', html: '<p>Done.</p>' },
  ]);
  const a = await scene(p);

  check('two blocks: the two consecutive notes share the first, the note after the tool is its own',
    a.blocks.length === 2, a.blocks);
  check('a multi-line block reads "Thoughts · <summed time>"',
    a.blocks[0] && a.blocks[0].headText === 'Thoughts \u00b7 1.2s', a.blocks[0]);
  check('a one-line block reads "Thought · <time>"',
    a.blocks[1] && a.blocks[1].headText === 'Thought \u00b7 1.2s', a.blocks[1]);
  check('the header carries no line or lines count',
    a.blocks.every((b) => !/\blines?\b/i.test(b.headText)), a.blocks.map((b) => b.headText));
  check('the header is a real button, closed by default on replay, and says so',
    a.blocks[0].headTag === 'BUTTON' && a.blocks[0].expanded === 'false'
      && a.blocks[0].hidden === true && a.blocks[0].headTitle === 'Show thoughts',
    a.blocks[0]);
  check('every replayed block starts closed, and nothing is behind the header',
    a.blocks.every((b) => b.hidden === true && b.open === false), a.blocks);
  check('each block holds its own notes',
    a.blocks[0].notes.length === 2 && a.blocks[1].notes.length === 1, a.blocks);
  check('the header is muted and smaller than the answer prose',
    a.blocks[0].headSize === '11.5px'
      && parseFloat(a.blocks[0].headSize) < parseFloat(a.answerSize || '13px')
      && a.blocks[0].headColor !== a.answerColor,
    { head: a.blocks[0].headSize, headColor: a.blocks[0].headColor,
      answer: a.answerSize, answerColor: a.answerColor });
  check('the notes are muted and smaller than the answer',
    parseFloat(a.blocks[0].noteSize) < parseFloat(a.answerSize || '13px')
      && a.blocks[0].noteColor !== a.answerColor,
    { note: a.blocks[0].noteSize, noteColor: a.blocks[0].noteColor,
      answer: a.answerSize, answerColor: a.answerColor });

  // D49jv/D49ki: Thoughts must not read like the tool chain — and no tint,
  // no italics.
  check('the tool chain keeps its muted monospace single line',
    a.tool !== null && a.tool.style === 'normal' && a.tool.size === '10.5px'
      && /monospace/i.test(a.tool.family) && transparent(a.tool.background)
      && a.tool.borderLeftWidth === '0px',
    a.tool);
  check('the Thoughts header is proportional text, not italic, not monospace',
    a.blocks[0].headStyle === 'normal'
      && !/monospace/i.test(a.blocks[0].headFamily)
      && a.blocks[0].headFamily !== a.tool.family
      && a.blocks[0].headSize !== a.tool.size,
    { headStyle: a.blocks[0].headStyle, headFamily: a.blocks[0].headFamily,
      toolFamily: a.tool.family, headSize: a.blocks[0].headSize, toolSize: a.tool.size });
  check('the Thoughts block has the accent left rule and NO background tint',
    a.blocks[0].card.borderLeftWidth === '2px'
      && transparent(a.blocks[0].card.background)
      && parseFloat(a.blocks[0].card.paddingLeft) >= 8,
    a.blocks[0].card);
  check('the header carries its own three-dot glyph, not the tool chain\'s chevron',
    a.blocks[0].glyph !== null && a.blocks[0].glyph.w >= 12 && a.blocks[0].glyph.h >= 12
      && a.blocks[0].glyphSvg === 'block' && a.blocks[0].hasChev === false,
    { glyph: a.blocks[0].glyph, svg: a.blocks[0].glyphSvg, chev: a.blocks[0].hasChev });
  check('the final answer is still a normal answer, in order after the blocks and tool lines',
    a.answer.includes('Done.')
      && a.order.join(',') === 'you,work,tools,work,tools,bot',
    a.order);

  // Open the first block.
  await p.click('.work-block .msg.work-summary');
  await p.waitForTimeout(160);
  const b = await scene(p);
  check('a click opens the first block and says so',
    b.blocks[0].hidden === false && b.blocks[0].expanded === 'true' && b.blocks[0].open === true
      && b.blocks[0].headTitle === 'Hide thoughts',
    b.blocks[0]);
  check('the second block stays closed',
    b.blocks[1].hidden === true && b.blocks[1].expanded === 'false', b.blocks[1]);
  check('the open block shows the same rendered markdown',
    b.blocks[0].notes[0] === '<p>Let me read the file.</p>'
      && b.blocks[0].notes[1] === '<p>Let me check the <strong>other</strong> file.</p>',
    b.blocks[0].notes);

  await p.click('.work-block .msg.work-summary');
  await p.waitForTimeout(160);
  const c = await scene(p);
  check('a second click closes it again',
    c.blocks[0].hidden === true && c.blocks[0].expanded === 'false' && c.blocks[0].open === false,
    c.blocks[0]);
  checkPageClean(p, 'replay');
  await p.close();
}

/* A2. Untimed rows (old logs): no time — just Thought / Thoughts. */
{
  const p = await page(760);
  await replay(p, [
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Old note one.',
      html: '<p>Old note one.</p>' },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Old note two.',
      html: '<p>Old note two.</p>' },
    { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'a.ts', ms: 20 },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Old single note.',
      html: '<p>Old single note.</p>' },
  ]);
  const a = await scene(p);
  check('untimed rows show no time: a multi-line block reads "Thoughts"',
    a.blocks.length === 2 && a.blocks[0].headText === 'Thoughts', a.blocks);
  check('and a single untimed row reads "Thought"',
    a.blocks[1] && a.blocks[1].headText === 'Thought', a.blocks[1]);
  checkPageClean(p, 'untimed');
  await p.close();
}

/* B. Live: the newest block opens while the run works, its header time is the
      sum of its notes and updates with each note, and it collapses on the next element. */
{
  const p = await page(760);
  await post(p, TOOL_WORDS_MSG);
  await post(p, { type: 'md', text: '<p>Let me read the file.</p>' });
  await p.waitForTimeout(80);
  const live = await p.evaluate(() => {
    const s = document.getElementById('streaming');
    return s ? { text: s.textContent, bot: s.classList.contains('bot') } : null;
  });
  check('while the turn streams, the text shows as it did before',
    live !== null && live.bot && live.text.includes('Let me read the file.'), live);

  await post(p, { type: 'work', text: 'Let me read the file.',
    html: '<p>Let me read the file.</p>', ms: 1000 });
  await p.waitForTimeout(120);
  const s1 = await scene(p);
  const streamLeft = await p.evaluate(() => document.getElementById('streaming') !== null);
  check('when the turn ends, the streamed block is gone and an OPEN Thoughts block takes its place',
    !streamLeft && s1.blocks.length === 1 && s1.blocks[0].hidden === false
      && s1.blocks[0].expanded === 'true' && s1.blocks[0].open === true
      && s1.blocks[0].headText === 'Thought \u00b7 1.0s',
    { streamLeft, blocks: s1.blocks });
  check('the live block shows its note as it is written',
    s1.blocks[0].notes[0] === '<p>Let me read the file.</p>', s1.blocks[0].notes);
  check('no ordinary answer is left behind',
    s1.answer === null || s1.answer === '', s1.answer);

  // A second note joins the same block, still open; the header sums the times.
  await post(p, { type: 'work', text: 'And one more line.',
    html: '<p>And one more line.</p>', ms: 2400 });
  await p.waitForTimeout(100);
  const s2 = await scene(p);
  check('a second consecutive note joins the same block and the header sums the times',
    s2.blocks.length === 1 && s2.blocks[0].hidden === false
      && s2.blocks[0].headText === 'Thoughts \u00b7 3.4s'
      && s2.blocks[0].notes.length === 2,
    s2.blocks);

  // A tool call, flushed after its quiet delay, is the next element: the
  // newest block closes.
  await post(p, { type: 'tool', phase: 'done', ok: true, tool: 'read_file', digest: 'a.ts', ms: 10 });
  await p.waitForTimeout(720);
  const s3a = await scene(p);
  check('the tool chain arriving closes the newest Thoughts block',
    s3a.blocks.length === 1 && s3a.blocks[0].hidden === true
      && s3a.blocks[0].expanded === 'false' && s3a.order.join(',') === 'work,tools',
    { order: s3a.order, block: s3a.blocks[0] });

  await post(p, { type: 'work', text: 'After the tool.', html: '<p>After the tool.</p>', ms: 500 });
  await p.waitForTimeout(100);
  const s3 = await scene(p);
  check('the next note starts a new block, OPEN as the newest, with its own time (ms below a second)',
    s3.blocks.length === 2 && s3.blocks[0].hidden === true
      && s3.blocks[1].hidden === false && s3.blocks[1].expanded === 'true'
      && s3.blocks[1].headText === 'Thought \u00b7 500ms'
      && s3.order.join(',') === 'work,tools,work',
    { order: s3.order, blocks: s3.blocks });

  // The user opens the EARLIER block by hand: it stays as they left it.
  await clickHead(p, 0);
  await p.waitForTimeout(140);
  const manual = await scene(p);
  check('an earlier block opened by hand stays open, and the live block is still open beside it',
    manual.blocks[0].hidden === false && manual.blocks[1].hidden === false,
    manual.blocks);

  // The final answer streams: the live block collapses, the user's block stays.
  await post(p, { type: 'md', text: '<p>Final answer.</p>' });
  await post(p, { type: 'turn' });
  await post(p, { type: 'done', text: { secs: 2, tools: 1, tok: '1.2k tok' } });
  await p.waitForTimeout(160);
  const s4 = await scene(p);
  check('the answer arriving closes the newest block but leaves the user-opened one open',
    s4.blocks[1].hidden === true && s4.blocks[1].expanded === 'false'
      && s4.blocks[0].hidden === false,
    s4.blocks);
  check('the final answer stays a normal answer and is not inside a Thoughts block',
    s4.answer.includes('Final answer.'), s4.answer);
  check('the answer lands after the last Thoughts block',
    s4.order.indexOf('bot') > s4.order.lastIndexOf('work'), s4.order);
  check('the done line is unchanged and closes the transcript',
    s4.order.includes('fin') && s4.fin.startsWith('\u2713 done in 2s'),
    { order: s4.order, fin: s4.fin });

  // Clicking a block still toggles it by hand.
  await clickHead(p, 1);
  await p.waitForTimeout(140);
  const open = await scene(p);
  check('a click opens the closed block and shows its own rendered note',
    open.blocks[1].hidden === false && open.blocks[1].expanded === 'true'
      && open.blocks[1].notes[0] === '<p>After the tool.</p>',
    open.blocks[1]);
  await clickHead(p, 1);
  await p.waitForTimeout(140);
  const closed = await scene(p);
  check('a second click closes it again',
    closed.blocks[1].hidden === true && closed.blocks[1].expanded === 'false'
      && closed.blocks[0].hidden === false,
    closed.blocks);
  checkPageClean(p, 'live');
  await p.close();
}

/* C. A live block the user closed by hand stays closed; an untimed note turns
      the block time off; a notice closes the live one. */
{
  const p = await page(760);
  await post(p, TOOL_WORDS_MSG);
  await post(p, { type: 'work', text: 'First thought.', html: '<p>First thought.</p>' });
  await p.waitForTimeout(100);
  const a = await scene(p);
  check('an untimed live note shows just "Thought" with no time',
    a.blocks.length === 1 && a.blocks[0].hidden === false
      && a.blocks[0].headText === 'Thought', a.blocks[0]);
  await p.click('.work-block .msg.work-summary');
  await p.waitForTimeout(120);
  await post(p, { type: 'tool', phase: 'done', ok: true, tool: 'read_file', digest: 'b.ts', ms: 10 });
  await p.waitForTimeout(720);
  const b = await scene(p);
  check('a live block the user closed by hand stays closed when the tool chain arrives',
    b.blocks[0].hidden === true && b.blocks[0].open === false, b.blocks[0]);

  // A new live block opens; a timed note then an untimed one: any untimed note
  // turns the whole block's time off.
  await post(p, { type: 'work', text: 'Second thought.', html: '<p>Second thought.</p>', ms: 400 });
  await p.waitForTimeout(100);
  const c1 = await scene(p);
  check('the next live note opens its block with its time',
    c1.blocks.length === 2 && c1.blocks[1].hidden === false
      && c1.blocks[1].headText === 'Thought \u00b7 400ms', c1.blocks);
  await post(p, { type: 'work', text: 'Third thought.', html: '<p>Third thought.</p>' });
  await p.waitForTimeout(100);
  const c2 = await scene(p);
  check('joining an untimed note turns the block time off: just "Thoughts"',
    c2.blocks.length === 2 && c2.blocks[1].headText === 'Thoughts'
      && c2.blocks[1].expanded === 'true',
    c2.blocks);
  await post(p, { type: 'notice', text: 'A notice from Plato.' });
  await p.waitForTimeout(160);
  const d = await scene(p);
  check('a notice arriving closes the newest live block',
    d.blocks[1].hidden === true && d.blocks[1].expanded === 'false'
      && d.order.join(',') === 'work,tools,work,sys',
    { order: d.order, block: d.blocks[1] });
  checkPageClean(p, 'hand-toggle');
  await p.close();
}

/* D. An old log with no work rows renders exactly as before. */
{
  const p = await page(760);
  await replay(p, [
    { k: 'msg', cls: 'you', who: 'You', text: 'hello' },
    { k: 'msg', cls: 'bot', who: 'Plato', text: 'Hi there.', html: '<p>Hi there.</p>' },
  ]);
  const c = await p.evaluate(() => ({
    blocks: document.querySelectorAll('.work-block').length,
    bots: [...document.querySelectorAll('.msg.bot')].map((e) => e.textContent),
  }));
  check('an old log makes no Thoughts block and keeps its bot rows', c.blocks === 0
    && c.bots.some((t) => t.includes('Hi there.')), c);
  checkPageClean(p, 'old log');
  await p.close();
}

console.log('');
await finish('worknotes');
