import { check, page, finish, checkPageClean, TOOL_WORDS_MSG } from './plib.mjs';

/**
 * D49je: working notes.
 *
 * The model's narration from a turn that also calls tools is muted and
 * collapsed into a Working notes block instead of standing as an answer:
 *   - consecutive work rows are ONE block, collapsed by default, with a plain
 *     muted header ("Working notes · N lines") and a drawn chevron;
 *   - a click opens the same rendered markdown, muted and smaller than the
 *     answer; a second click closes it again;
 *   - a tool row between two work rows ends the block: the tool line comes
 *     first, then the next block;
 *   - live: text streams as before, and when the turn ends in tool calls the
 *     streamed text folds into the block instead of staying as an answer; the
 *     final answer still streams and stays as the answer;
 *   - reload / History: the same restore path replays collapsed blocks; an old
 *     log without any work rows renders exactly as before.
 */

const post = (p, msg) => p.evaluate((x) => window.dispatchEvent(
  new MessageEvent('message', { data: x }),
), msg);

const replay = async (p, log) => {
  await post(p, { type: 'restore', log, hasConnections: true, title: '' });
  await p.waitForTimeout(260);
};

const scene = (p) => p.evaluate(() => {
  const blocks = [...document.querySelectorAll('.work-block')].map((w) => {
    const head = w.querySelector('.msg.work-summary');
    const body = w.querySelector('.work-body');
    const chev = head ? head.querySelector('.chev') : null;
    const svg = chev ? chev.querySelector('svg') : null;
    const box = chev ? chev.getBoundingClientRect() : null;
    const notes = [...w.querySelectorAll('.work-note')];
    const cs = head ? getComputedStyle(head) : null;
    return {
      headTag: head ? head.tagName : '',
      headText: head ? head.textContent : '',
      expanded: head ? head.getAttribute('aria-expanded') : '',
      hidden: body ? body.hidden : null,
      open: w.classList.contains('open'),
      notes: notes.map((n) => n.innerHTML),
      noteSize: notes[0] ? getComputedStyle(notes[0]).fontSize : '',
      noteColor: notes[0] ? getComputedStyle(notes[0]).color : '',
      headSize: cs ? cs.fontSize : '',
      headColor: cs ? cs.color : '',
      chev: box ? { w: box.width, h: box.height } : null,
      turn: svg ? getComputedStyle(svg).transform : null,
    };
  });
  const answer = document.querySelector('.msg.bot:not(.work-note)');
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
    answer: answer ? answer.textContent : '',
    answerSize: answer ? getComputedStyle(answer).fontSize : '',
    answerColor: answer ? getComputedStyle(answer).color : '',
  };
});

/* A. Reload / History replay: consecutive work rows are one collapsed block. */
{
  const p = await page(760);
  await post(p, TOOL_WORDS_MSG);
  await replay(p, [
    { k: 'msg', cls: 'you', who: 'You', text: 'fix the test' },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Let me read the file.',
      html: '<p>Let me read the file.</p>' },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'Let me check the **other** file.',
      html: '<p>Let me check the <strong>other</strong> file.</p>' },
    { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'src/app.ts', ms: 20 },
    { k: 'msg', cls: 'work', who: 'Plato', text: 'One more look.',
      html: '<p>One more look.</p>' },
    { k: 'tool', tool: 'read_file', phase: 'done', ok: true, digest: 'src/util.ts', ms: 20 },
    { k: 'msg', cls: 'bot', who: 'Plato', text: 'Done.', html: '<p>Done.</p>' },
  ]);
  const a = await scene(p);

  check('two blocks: the two consecutive notes share the first, the note after the tool is its own',
    a.blocks.length === 2, a.blocks);
  check('the first block counts the lines of both notes',
    a.blocks[0] && a.blocks[0].headText === 'Working notes \u00b7 2 lines', a.blocks[0]);
  check('the second block counts its own line',
    a.blocks[1] && a.blocks[1].headText === 'Working notes \u00b7 1 line', a.blocks[1]);
  check('the header is a real button, closed by default, and says so',
    a.blocks[0].headTag === 'BUTTON' && a.blocks[0].expanded === 'false' && a.blocks[0].hidden === true,
    a.blocks[0]);
  check('both blocks start closed, and nothing is behind the header',
    a.blocks.every((b) => b.hidden === true && b.open === false), a.blocks);
  check('each block holds its own notes',
    a.blocks[0].notes.length === 2 && a.blocks[1].notes.length === 1, a.blocks);
  check('the header is muted and smaller than the answer prose',
    a.blocks[0].headSize === '10.5px'
      && parseFloat(a.blocks[0].headSize) < parseFloat(a.answerSize || '13px')
      && a.blocks[0].headColor !== a.answerColor,
    { head: a.blocks[0].headSize, headColor: a.blocks[0].headColor,
      answer: a.answerSize, answerColor: a.answerColor });
  check('the notes are muted and smaller than the answer',
    parseFloat(a.blocks[0].noteSize) < parseFloat(a.answerSize || '13px')
      && a.blocks[0].noteColor !== a.answerColor,
    { note: a.blocks[0].noteSize, noteColor: a.blocks[0].noteColor,
      answer: a.answerSize, answerColor: a.answerColor });
  check('the header carries a chevron a reader can see, unturned',
    a.blocks[0].chev !== null && a.blocks[0].chev.w >= 12 && a.blocks[0].chev.h >= 12
      && a.blocks[0].turn === 'none',
    { chev: a.blocks[0].chev, turn: a.blocks[0].turn });
  check('the final answer is still a normal answer, in order after the blocks and tool lines',
    a.answer.includes('Done.')
      && a.order.join(',') === 'you,work,tools,work,tools,bot',
    a.order);

  // Open the first block.
  await p.click('.work-block .msg.work-summary');
  await p.waitForTimeout(160);
  const b = await scene(p);
  check('a click opens the first block and says so',
    b.blocks[0].hidden === false && b.blocks[0].expanded === 'true' && b.blocks[0].open === true,
    b.blocks[0]);
  check('the second block stays closed',
    b.blocks[1].hidden === true && b.blocks[1].expanded === 'false', b.blocks[1]);
  check('the open block shows the same rendered markdown',
    b.blocks[0].notes[0] === '<p>Let me read the file.</p>'
      && b.blocks[0].notes[1] === '<p>Let me check the <strong>other</strong> file.</p>',
    b.blocks[0].notes);
  check('and the same arrow turns to point down',
    b.blocks[0].turn !== null && b.blocks[0].turn !== 'none' && /matrix/.test(b.blocks[0].turn),
    b.blocks[0].turn);

  await p.click('.work-block .msg.work-summary');
  await p.waitForTimeout(160);
  const c = await scene(p);
  check('a second click closes it again',
    c.blocks[0].hidden === true && c.blocks[0].expanded === 'false' && c.blocks[0].open === false,
    c.blocks[0]);
  checkPageClean(p, 'replay');
  await p.close();
}

/* B. Live: the streamed narration collapses when the turn ends in tool calls. */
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
    html: '<p>Let me read the file.</p>' });
  await p.waitForTimeout(120);
  const s1 = await scene(p);
  const streamLeft = await p.evaluate(() => document.getElementById('streaming') !== null);
  check('when the turn ends, the streamed block is gone and a closed block took its place',
    !streamLeft && s1.blocks.length === 1 && s1.blocks[0].hidden === true
      && s1.blocks[0].headText === 'Working notes \u00b7 1 line',
    { streamLeft, blocks: s1.blocks });
  check('no ordinary answer is left behind',
    s1.answer === null || s1.answer === '', s1.answer);

  // A second note before any tool call joins the same block.
  await post(p, { type: 'work', text: 'And one more line.',
    html: '<p>And one more line.</p>' });
  await p.waitForTimeout(100);
  const s2 = await scene(p);
  check('a second consecutive note joins the same block',
    s2.blocks.length === 1
      && s2.blocks[0].headText === 'Working notes \u00b7 2 lines',
    s2.blocks);

  // A tool call, flushed after its quiet delay, ends the run.
  await post(p, { type: 'tool', phase: 'done', ok: true, tool: 'read_file', digest: 'a.ts', ms: 10 });
  await p.waitForTimeout(720);
  await post(p, { type: 'work', text: 'After the tool.', html: '<p>After the tool.</p>' });
  await p.waitForTimeout(100);
  const s3 = await scene(p);
  check('a tool call between notes closes the block and the next note starts a new one',
    s3.blocks.length === 2 && s3.blocks[1].headText === 'Working notes \u00b7 1 line'
      && s3.order.join(',') === 'work,tools,work',
    { order: s3.order, blocks: s3.blocks.map((b) => b.headText) });

  // The final answer streams and stays as the answer.
  await post(p, { type: 'md', text: '<p>Final answer.</p>' });
  await post(p, { type: 'turn' });
  await post(p, { type: 'done', text: { secs: 2, tools: 1, tok: '1.2k tok' } });
  await p.waitForTimeout(160);
  const s4 = await scene(p);
  check('the final answer stays a normal answer and is not inside a working block',
    s4.answer.includes('Final answer.') && s4.blocks.every((b) => b.hidden === true),
    { answer: s4.answer, order: s4.order });
  check('the answer lands after the last working block',
    s4.order.indexOf('bot') > s4.order.indexOf('work'), s4.order);

  // Expanding a live block shows its rendered notes too.
  await p.click('.work-block .msg.work-summary');
  await p.waitForTimeout(140);
  const open = await scene(p);
  check('a live block opens to its rendered notes',
    open.blocks[0].notes[0] === '<p>Let me read the file.</p>'
      && open.blocks[0].notes[1] === '<p>And one more line.</p>',
    open.blocks[0].notes);
  checkPageClean(p, 'live');
  await p.close();
}

/* C. An old log with no working rows renders exactly as before. */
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
  check('an old log makes no working block and keeps its bot rows', c.blocks === 0
    && c.bots.some((t) => t.includes('Hi there.')), c);
  checkPageClean(p, 'old log');
  await p.close();
}

console.log('');
await finish('worknotes');
