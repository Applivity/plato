import { check, finish, page, checkPageClean } from './plib.mjs';

/**
 * 2026-12-07: quote a selection from a chat message.
 *
 * Selecting text inside a `.msg` row offers a real Quote button. Taking it
 * draws a chip above the composer; the next message carries a labelled quote
 * block (`[quoted from Plato, …]` then `> ` lines) in the text the host
 * stores. A selection inside a card offers nothing. Escape dismisses the
 * affordance and clears the highlight.
 */
const post = (p, msg) => p.evaluate(
  (m) => window.dispatchEvent(new MessageEvent('message', { data: m })),
  msg,
);

const select = (p, selector, needle) => p.evaluate(({ sel, text }) => {
  const root = document.querySelector(sel);
  if (!root) return false;
  // Walk text nodes: a message body is a span, a card body may be a plain div.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = null;
  let at = -1;
  while ((node = walker.nextNode())) {
    at = String(node.nodeValue).indexOf(text);
    if (at >= 0) break;
  }
  if (!node || at < 0) return false;
  const r = document.createRange();
  r.setStart(node, at);
  r.setEnd(node, at + text.length);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  return true;
}, { sel: selector, text: needle });

const buttonState = (p) => p.evaluate(() => {
  const b = document.getElementById('quoteBtn');
  return b ? { hidden: b.hidden, text: b.textContent, top: b.style.top, left: b.style.left } : null;
});

{
  const p = await page(760);
  await post(p, {
    type: 'restore',
    log: [
      { k: 'msg', cls: 'bot', who: 'Plato', text: 'The retry waits because the provider cut the stream.', t: Date.now() },
      { k: 'msg', cls: 'you', who: 'You', text: 'A person message about the plan.', t: Date.now() },
    ],
  });
  await p.waitForTimeout(150);

  await select(p, '.msg.bot', 'provider cut the stream');
  await p.waitForTimeout(180);
  const shown = await buttonState(p);
  check('selecting text in a message offers the Quote button',
    shown !== null && shown.hidden === false, shown);
  check('the affordance is a real button named Quote',
    shown && shown.text === 'Quote', shown);
  check('it is anchored near the selection',
    shown && shown.top !== '' && shown.left !== '', shown);

  // Cards are not messages: a selection inside one offers nothing.
  await p.evaluate(() => {
    const card = document.createElement('div');
    card.className = 'card';
    const h = document.createElement('h3');
    h.textContent = 'An approval card';
    card.appendChild(h);
    const body = document.createElement('div');
    body.textContent = 'Card body text that could be selected';
    card.appendChild(body);
    document.getElementById('log').appendChild(card);
  });
  await select(p, '.card', 'Card body text');
  await p.waitForTimeout(180);
  const inCard = await buttonState(p);
  check('a selection inside a card offers nothing',
    inCard === null || inCard.hidden === true, inCard);

  // Taking the quote: a chip stands for it, the highlight clears.
  await select(p, '.msg.bot', 'provider cut the stream');
  await p.waitForTimeout(180);
  await p.evaluate(() => document.getElementById('quoteBtn').click());
  await p.waitForTimeout(150);
  const quoted = await p.evaluate(() => {
    const chip = document.querySelector('#quoteRow .attach-chip[data-kind="quote"]');
    return {
      chip: chip ? (chip.querySelector('.ac-name') || {}).textContent : null,
      title: chip ? chip.title : '',
      hidden: document.getElementById('quoteRow').hidden,
      selection: String((window.getSelection() || {}).toString ? window.getSelection().toString() : ''),
    };
  });
  check('the quote becomes a chip above the composer',
    quoted && typeof quoted.chip === 'string' && quoted.chip.startsWith('provider cut the stream'), quoted);
  check('the chip shows about sixty characters of the excerpt, not the source',
    quoted && quoted.chip.length <= 61 && !quoted.chip.startsWith('quoted from'), quoted);
  check('the chip title carries the author and the full excerpt',
    quoted && quoted.title.includes('Plato') && quoted.title.includes('provider cut the stream'), quoted);
  check('and the highlight is cleared', quoted.selection === '', quoted);

  // Escape dismisses a fresh affordance and clears the highlight.
  await select(p, '.msg.you', 'person message');
  await p.waitForTimeout(180);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(120);
  const dismissed = await buttonState(p);
  check('Escape dismisses the affordance and clears the selection',
    (dismissed === null || dismissed.hidden === true) &&
    (await p.evaluate(() => window.getSelection().toString())) === '',
    dismissed);

  // Sending carries the labelled quote block in the text the host stores.
  await p.evaluate(() => {
    const q = document.getElementById('q');
    q.value = 'What does that mean?';
    q.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await p.evaluate(() => document.getElementById('go').click());
  await p.waitForTimeout(200);
  const sent = await p.evaluate(() => {
    const asks = window.__posted.filter((m) => m.type === 'ask');
    const last = asks.length ? asks[asks.length - 1] : null;
    const rows = document.querySelectorAll('.msg.you');
    const row = rows[rows.length - 1];
    const block = row ? row.querySelector('.msg-quote') : null;
    return {
      text: last ? last.text : null,
      quotes: last && Array.isArray(last.quotes) ? last.quotes : null,
      words: row ? String((row.children[row.children.length - 1] || {}).textContent || '') : '',
      author: block ? (block.querySelector('.mq-author') || {}).textContent : null,
      quoteText: block ? (block.querySelector('.mq-text') || {}).textContent : null,
      chips: document.querySelectorAll('#quoteRow .attach-chip').length,
    };
  });
  check('the ask text is the person\u2019s own words only',
    sent.text === 'What does that mean?', sent);
  check('the quotes travel as their own field',
    sent.quotes && sent.quotes.length === 1 && sent.quotes[0].from === 'Plato', sent);
  check('and the excerpt is on that field, not in the text',
    sent.quotes && sent.quotes[0].text.includes('provider cut the stream'), sent);
  check('the row draws the quote as an inset with its author',
    sent.author === 'Plato' && /provider cut the stream/.test(String(sent.quoteText)), sent);
  check('and the person\u2019s words sit below it',
    sent.words.includes('What does that mean?'), sent);
  check('the quote chip clears with the send', sent.chips === 0, sent);

  // A replay draws the SAME structure from the stored fields.
  await post(p, {
    type: 'restore',
    log: [{
      k: 'msg', cls: 'you', who: 'You', text: 'What does that mean?', t: Date.now(),
      quotes: [{ from: 'Plato', at: '8:05 PM', text: 'provider cut the stream', shortened: false }],
    }],
  });
  await p.waitForTimeout(150);
  const replayed = await p.evaluate(() => {
    const row = document.querySelector('.msg.you');
    const block = row ? row.querySelector('.msg-quote') : null;
    return {
      author: block ? (block.querySelector('.mq-author') || {}).textContent : null,
      quoteText: block ? (block.querySelector('.mq-text') || {}).textContent : null,
      text: row ? row.textContent : '',
    };
  });
  check('a reload draws the same inset from the stored fields',
    replayed.author === 'Plato' && /provider cut the stream/.test(String(replayed.quoteText)), replayed);
  check('and the words are still the person\u2019s own',
    replayed.text.includes('What does that mean?'), replayed);

  // A long selection is capped at 40 lines and the block says it was cut.
  await post(p, {
    type: 'restore',
    log: [{
      k: 'msg', cls: 'bot', who: 'Plato',
      text: Array.from({ length: 60 }, (_, i) => 'line ' + (i + 1)).join('\n'),
      t: Date.now(),
    }],
  });
  await p.waitForTimeout(150);
  await p.evaluate(() => {
    const row = document.querySelector('.msg.bot');
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let node = null;
    while ((node = walker.nextNode())) { if (node.nodeValue.includes('line 1')) break; }
    const r = document.createRange();
    r.selectNodeContents(node);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await p.waitForTimeout(300);
  const longReady = await p.evaluate(() => {
    const b = document.getElementById('quoteBtn');
    return b ? { hidden: b.hidden, text: b.textContent } : null;
  });
  check('a long selection also offers Quote', longReady && longReady.hidden === false, longReady);
  await p.evaluate(() => document.getElementById('quoteBtn').click());
  const longChip = await p.evaluate(() => document.querySelectorAll('#quoteRow .attach-chip').length);
  check('taking it draws one chip', longChip === 1, { longChip });
  await p.evaluate(() => {
    const q = document.getElementById('q');
    q.value = 'Read the rest?';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('go').click();
  });
  await p.waitForTimeout(200);
  const capped = await p.evaluate(() => {
    const sent = window.__posted.filter((m) => m.type === 'ask' || m.type === 'guidance');
    const text = sent.length ? sent[sent.length - 1].text : '';
    const rows = document.querySelectorAll('.msg.you');
    return {
      kind: sent.length ? sent[sent.length - 1].type : null,
      shortened: text.includes('> \u2026 [quote shortened]'),
      quotedLines: text.split('\n').filter((l) => l.startsWith('> ')).length,
      posts: sent.map((m) => ({ kind: m.type, head: String(m.text || '').slice(0, 24) })),
      lastRow: rows.length ? String(rows[rows.length - 1].textContent).slice(0, 40) : '',
      head: JSON.stringify(text.slice(0, 80)),
      parts: text.split('\n').length,
      chips: document.querySelectorAll('#quoteRow .attach-chip').length,
    };
  });
  check('a long quote says it was shortened', capped.shortened, capped);
  check('and stops at forty quoted lines', capped.quotedLines <= 41, capped);

  // A quote staged mid-run travels with the guidance message, not silently.
  await p.evaluate(() => {
    const card = document.querySelector('.card');
    if (card) card.remove();
  });
  await select(p, '.msg.bot', 'line 2');
  await p.waitForTimeout(180);
  await p.evaluate(() => document.getElementById('quoteBtn').click());
  await p.evaluate(() => {
    const q = document.getElementById('q');
    q.value = 'Please continue.';
    q.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await p.keyboard.press('Enter');
  await p.waitForTimeout(200);
  const guide = await p.evaluate(() => {
    const sends = window.__posted.filter((m) => m.type === 'guidance');
    return {
      text: sends.length ? sends[sends.length - 1].text : null,
      chips: document.querySelectorAll('#quoteRow .attach-chip').length,
    };
  });
  check('a quote staged mid-run rides the guidance message',
    guide.text && guide.text.startsWith('[quoted from Plato') && guide.text.includes('> line 2'), guide);
  check('and the quote chip clears with the guidance', guide.chips === 0, guide);

  checkPageClean(p, 'quoted selection');
  await p.close();
}

console.log('');
await finish('quoted selection');
